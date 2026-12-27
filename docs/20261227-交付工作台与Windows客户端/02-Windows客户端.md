# Windows 客户端与本地原片整理

## 目标和技术选择

Windows 端承载完整业务站，启动进入交付，登录或会话恢复后回到交付列表。线上 Web 发布即更新业务页面，标题栏与系统能力随安装包更新。使用 Tauri 2、Evergreen WebView2 和 NSIS 当前用户安装模式。WebView2 缺失时由微软引导程序联网补装。

原生宿主、Wails 与 Tauri 在 Windows 均可使用 WebView2。现有 Rust、MSVC 和 NSIS 工具能直接构建 Tauri，且其命令权限可区分本地和线上页面。Electron 需额外分发与维护浏览器内核。此次未比较渲染速度。Tauri 多视图 API 需要启用 unstable，已锁定依赖，升级需重新测试窗口缩放与权限分离。

## 接口和实现

- `frontend/apps/pc` 在单个无边框窗口中分开承载本地标题栏与远程业务内容。标题栏含品牌、返回、刷新、交付、最小化、最大化和关闭。支持双击空白区切换、拖动、窗口尺寸记忆、Alt+左、Alt+Home 和 F5。品牌复用 Android 母版，操作图标由 Element Plus 官方图标渲染，许可随包保存。
- 业务视图只允许固定 HTTPS 业务站和内置重试页，普通 HTTPS 外链交给系统浏览器。标题栏只能调用固定窗口操作，业务站只同步明暗与语言两个布尔值。WebView2 通过 IPC 上报来源站点，原片命令另行核验当前主视图的 `/delivery/tasks/{UUID}` 路由和扫描会话。公开选片页不能使用该能力。
- `frontend/packages/platform-adapters/windows.ts` 仅封装扫描、复制、进度和取消。来源和目标各自使用原生目录选择器。网页提交选片文件名，宿主只返回同主名候选的相对路径、格式与大小。复制只接受本次扫描的候选下标。宿主不会把用户图片内容传回网页，不提供通用文件读写。
- `DeliveryLocalCopy.vue` 和 `delivery/localMatch.ts` 先按组和主名匹配，再分别处理 JPG 与 RAW。结果有歧义时用户指定文件或跳过。展示缺失、预计文件数与总大小。复制保留相对目录，排除重解析点、重叠目录及扫描后变化的源文件。分块写临时文件后不覆盖地提交，失败和取消可重试，已存在同名文件跳过。
- 使用 rfd 打开系统文件夹选择器、tempfile 保证临时文件可靠清理、unicode-normalization 匹配不同字符规范、open 处理系统浏览器链接。webview2-com 和 windows-core 监听导航失败，serde 与 uuid 处理命令边界。无需运行常驻本地服务。

## 验证

1. `cargo fmt --check`、`cargo clippy --release --locked --features custom-protocol --all-targets -- -D warnings` 通过。执行 `cargo test --release --locked --features custom-protocol`，4 项通过，覆盖来源和路径、同名保护、取消、扫描后变化以及 257 MiB 原片复制。Web 本地匹配和平台适配测试 9 项通过。
2. `cargo tauri build --ci --bundles nsis` 与 `./build.ps1 -UseBuilt` 完成 x64 安装器及 SHA-256 生成。确认测试前没有现有安装，隔离目录中完成静默安装、覆盖安装和卸载，安装后主程序与编译结果的 SHA-256 一致。卸载后主程序与系统卸载项均不存在。
3. 安装版正常联网进入线上登录页，全程未向线上提交表单。实际验证标题栏交付入口、深浅主题同步、最小化、最大化、还原、关闭。冷启动断网使用独立进程模拟，显示内置重试页，重试仍离线时可再次操作。已缓存 Web 的情况下可进入业务页自身的重试界面。
4. 使用独立的回环测试壳和本机 Vite，代理到隔离 API 与测试库。通过合成注册、登录表单回到交付列表，创建任务后模拟 HTML5 拖放上传 JPG，页面显示图片。调用实际原生扫描与复制命令，经两次 Windows 选择器选择测试源和目标，复制 JPG 与 CR3 共 2 个合成文件，0 失败、0 跳过，目标与源逐个 SHA-256 一致。该实验使用了测试专属源地址和命令调用，未替代安装版的线上认证验收。

## 已知限制

安装包为 1.0.0 x64 未签名测试版，可能触发 Windows 安全提示。没有在缺少 WebView2 的全新系统、Windows 10 或 ARM64 设备验证。不包含线上登录态、真实拍摄素材、完整多显示器拖动和外部浏览器联动测试。浏览器版和安卓端继续使用原有的本地 ZIP 导出流程。
