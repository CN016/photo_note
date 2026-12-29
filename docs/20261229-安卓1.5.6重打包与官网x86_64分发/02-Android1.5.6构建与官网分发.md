# Android 1.5.6 构建与官网分发

## 本步骤目标

重新构建 Android 1.5.6 三种 ABI 安装包，并让官网分发 x86_64 模拟器包、修正 Android 设备架构推荐逻辑。

## 安卓壳版本与构建

- `frontend/apps/android/package.json`：`version` 从 `1.5.5` 升至 `1.5.6`，`androidVersionCode` 从 `20` 升至 `21`，`webMinShellCode` 保持 `17`。
- 为避免混入并行进行中的 r65/r66 Web 改动，Android 构建使用 `git archive 810ff20` 生成的干净源码树，在其中的 `frontend/apps/android/package.json` 仅修改上述两个版本字段。`810ff20` 是此前已交付的 Web r64 源码提交；本机最终 HEAD 已包含后续 r65/r66 Web 提交，但 Android 原生壳源码未变化。
- 构建环境：Node.js 22.22.2、pnpm 10.18.3、JDK 21（Dragonwell 21.0.10）、Android SDK Platform 37.2、Build Tools 36.0.0、Gradle 9.5.0。Gradle 包装器因网络无法下载发行包，从本地 `.build-tools/gradle-9.5.0` 预置；依赖使用本地完整缓存后以 `--offline` 执行 `:app:assembleDebug :app:lintDebug`。
- 构建时公开配置：`VITE_API_BASE_URL=https://photo.016imcn.love/backendApi`、`VITE_SITE_URL=https://www.016imcn.love`、APK 更新清单 `https://www.016imcn.love/releases/android/release.json`、下载页 `https://www.016imcn.love/download/`；内嵌 Web 版本 `2026.12.29-r64`、发布号 `1798555230000`、备注“r64：移除重复的清除条件入口”。
- Web 更新包签名私钥从本机外部用户目录读取，未写入仓库、日志或产物；APK 内置对应公钥。原生检查器配置写入 `assets/apk-update-config.json`。
- 产物：`lightnote-1.5.6-arm64-v8a-debug.apk`（132,642,591 字节，SHA-256 `db4ca2bc8c8131d4ca5ad5a5c04eda6d89108b65707ce80f373a09350cd6021d`）、`lightnote-1.5.6-armeabi-v7a-debug.apk`（127,446,749 字节，SHA-256 `c602cb5224d4b82f1a8f8d8316390dd7d31b2664d2a7e964cb8a2d68ce548351`）、`lightnote-1.5.6-x86_64-debug.apk`（139,435,912 字节，SHA-256 `7749896b7bfa5df31b7bcec1439c08f5b56652e80fa9d23b13c6f7331ac45aa2`）。

## 官网改动

- `website/scripts/android-downloads.ts`：构建时校验并复制 `arm64-v8a`、`armeabi-v7a`、`x86_64` 三种 APK；预览服务器允许并返回这三种包的 MIME，缺失文件返回 404。
- `website/src/App.vue`：下载列表包含三种架构；Android UA 含 `x86_64`/`x64` 时优先推荐 `x86_64`，含 `aarch64`/`arm64`/`armv8` 时推荐 `arm64-v8a`，含 `armv7`/`armeabi`/`armv6` 时推荐 `armeabi-v7a`，精简 UA 无架构信息默认 ARM64；`i[3-6]86` 不显示推荐。
- `website/src/i18n/download.zh-CN.json` 与 `download.en-US.json` 同时新增 `download.abi.x86_64`：中文“x86_64（模拟器）”、英文“x86_64 (emulator)”。
- `website/scripts/check-downloads.mjs`：安卓清单断言更新为三个 variants。
- `website/README.md` 与 `frontend/apps/android/README.md`：说明官网自 1.5.6 起分发三种 ABI，x86_64 用于模拟器。

## 验证结果

- Web 构建：`vue-tsc --noEmit && vite build` 通过，375 个浏览器资源条目，内嵌 `web-release.json` 为 r64 / 发布号 `1798555230000`。
- Gradle：`assembleDebug`、`lintDebug` 成功；lint **0 errors / 8 warnings**（均为既有警告）。
- 三个 APK 通过 `apksigner`（APK Signature Scheme v2，Debug 证书 SHA-256 `729a077e35db1165b8507d56b56d7622b1edcd2c64f7613d33cbe51cd4026aad`）与 `zipalign -c -P 16 -v 4` 校验。
- `aapt2 dump badging` 确认三个包均为 versionName `1.5.6`、versionCode `21`、minSdk `28`、targetSdk `36`，且各自只声明一个 native-code ABI；包内 `lib/` 仅含对应 ABI 的 13 个条目。
- 官网 `pnpm build`（typecheck、check:i18n、check:config、vite build）通过；`release.json` 为 `1.5.6` / `21` / `debug`，包含三个 variants。

## 已知限制

- ARM64/ARMv7 包在本机 x86_64 模拟器上无法运行，只完成静态校验；详见 `03-模拟器验证与交付.md`。
- 本地 Gradle 初次联网下载依赖超时，因此使用已有完整缓存离线构建；产物版本、签名与资源均已逐项校验。
