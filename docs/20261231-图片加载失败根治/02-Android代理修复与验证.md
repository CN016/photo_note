# 02 Android 代理修复与验证

## 步骤目标

从 Android 原生壳本机回环代理的线程模型消除请求饥饿，重新构建 1.5.7 三 ABI 调试 APK，并尽可能完成静态与编译验证。

## 实际改动

### LocalWebServer 线程模型

`frontend/apps/android/native/app/src/main/java/love/imcn016/photo/LocalWebServer.java`：

- 原 `ThreadPoolExecutor(4, 4, 0, SECONDS, ArrayBlockingQueue(32))` 改为 `ThreadPoolExecutor(8, 32, 60, SECONDS, SynchronousQueue)`。
- 新增守护线程工厂 `web-request-N`；构造时启用 `allowCoreThreadTimeOut(true)`，空闲线程 60 秒回收。
- 监听 backlog 从 32 提至 128。
- 保持仅监听 `127.0.0.1`、来源/Cookie/Bootstrap 校验、API 白名单与 HTTPS 上游、禁止重定向、上传下载流式转发等安全边界不变。

设计原因：每个代理请求都会阻塞等待远端或浏览器 I/O；固定 4 线程会被大图下载/上传占满。可伸缩线程池在常态维持少量线程、突发时扩展到 32 线程，超过容量仍由 accept 关闭连接但概率大幅降低；Web 侧并发闸门进一步限制旧壳和新壳的图片/上传压力。

### 并发用例

`frontend/apps/android/native/app/src/androidTest/java/love/imcn016/photo/WebUpdateInstrumentedTest.java`：

- TLS 测试服务器 backlog 提到 64。
- 新增 `localServerKeepsControlRequestsResponsiveDuringSlowTransfers`：8 个 `/api/v1/slow` 并发请求先到达并挂起，此时请求 `/api/v1/test` 必须在 5 秒内返回 200；旧固定 4 线程模型会在 8 个慢请求到达前被阻塞而失败。
- 新增 `requestStatus` 辅助方法。该用例已通过 androidTest 编译，但本机无设备/模拟器未运行。

### 版本

`frontend/apps/android/package.json`：

- `version`：`1.5.6` → `1.5.7`
- `androidVersionCode`：`21` → `22`
- `webMinShellCode` 保持 `17`

## 构建与静态验证

环境：Dragonwell JDK 21.0.10、本地 Gradle 9.5.0（`.build-tools/gradle-9.5.0`）、Android SDK 37.2、Build Tools 36.0.0、Node v24.22.3、pnpm 11.28.5。

Gradle 命令（离线）：

```powershell
gradle :app:compileDebugJavaWithJavac :app:compileDebugAndroidTestJavaWithJavac --offline --console=plain
gradle :app:assembleDebug :app:lintDebug --offline --console=plain
```

结果：

- 两条命令均 `BUILD SUCCESSFUL`。
- lint：**0 errors / 8 warnings**（既有图标、SharedPreferences、UnusedResources、ObsoleteSdkInt 等 warning）。
- 生成 `app-arm64-v8a-debug.apk`、`app-armeabi-v7a-debug.apk`、`app-x86_64-debug.apk`，已复制为 `frontend/apps/android/artifacts/lightnote-1.5.7-<abi>-debug.apk` 与 `.sha256`。
- `apksigner verify --verbose --print-certs`：三个包均 `Verification successful`，APK Signature Scheme v2；证书 `CN=Android Debug, O=Android, C=US`，证书 SHA-256 `729a077e35db1165b8507d56b56d7622b1edcd2c64f7613d33cbe51cd4026aad`。
- `zipalign -c -P 16 -v 4`：通过（exit 0）。
- `aapt2 dump badging`：versionName `1.5.7`、versionCode `22`、minSdk `28`、targetSdk `36`，每个包仅含对应 ABI。
- APK 内嵌浏览器资源：`assets/browser/` 374 个文件，与 Android 目标构建的 370 个站点文件逐文件哈希一致，另有 4 个桥接/迁移/清单文件。
- 内嵌 `update-config.json`：`enabled=true`、`url=https://photo.016imcn.love/android-updates/latest.json`、`apiOrigin=https://photo.016imcn.love/backendApi`、`release=1798697524676`、`version=2026.12.31-r80`、`shellCode=22`、`bridgeVersion=1`。

## 未验证与限制

- 本机无 Android 模拟器/真机（`adb devices` 为空，无 AVD），未执行 `connectedDebugAndroidTest`、未安装启动 1.5.7、未做真机图片加载回归。
- 三个 APK 均为调试签名测试包；不能覆盖正式签名安装包。ARM64/ARMv7 只做了静态校验。
- 并发用例只通过编译；线程池行为的运行时证据需在设备上运行该 instrumentation 测试补充。
