# 01 根因分析与 Web 恢复机制

## 步骤目标

定位“灵感库暂时没有加载出来”和“图片暂不可用”的触发路径，修复前端瞬时失败不可恢复的问题，并为 Android 旧壳的 4 线程代理提供 Web 侧并发保护。

## 现象与链路

- 截图一：日历与已有图片骨架仍在，但列表区域出现“灵感库暂时没有加载出来。重试”，同时保留 63 张图片；说明列表刷新请求失败而页面不自动恢复。
- 截图二：63 张图片中部分已加载、部分显示“图片暂不可用”；说明缩略图请求失败后组件进入永久失败态，缓存中的负结果也只在 10 秒后过期，组件本身不会再次请求。
- 两条链路都依赖 `api/client.ts` 的 GET/二进制请求和 Android 本机回环代理；代理固定 4 线程，长请求会占满线程。

## 前端实际改动

### 1. 统一的瞬时重试

`frontend/apps/web/src/api/client.ts`：

- `request` 对 GET/HEAD 的 `fetch` 网络错误、408/429/5xx、JSON 响应体中途读取失败最多重试 3 次，间隔 350ms / 900ms / 1800ms。
- `requestBlob` 对缩略图/原图/交付图片的 `fetch` 网络错误、408/429/5xx、`response.blob()` 中断最多重试 3 次。
- `deliveryPublicBlob`（客户公开分享文件）同样支持瞬时重试。
- 401 仍只做一次 Refresh Token 刷新；POST/PATCH/DELETE 等有副作用请求和上传流程不自动重放。
- 每次重试前检查 `sessionStamp()`；空间切换后旧请求不再向新空间重放；`pendingRequests` 不把退避等待算作在途，保证空间切换可以及时排空。
- 新增 `isTransientRequestError`（`api/types.ts`）：仅 `network`、408、429、5xx 视为可重试，404/403/400 与业务错误不重试。

### 2. 图片下载并发闸门

新增 `frontend/apps/web/src/api/imageNetwork.ts`：

- 全局共享图片并发闸门；Android（`isAndroid()` 为真）最多 2 路，其他浏览器 4 路。
- `thumbnail`、`download`、`managementImage`、`deliveryFile`、`deliveryPublicFile` 都经闸门；异常或同步抛错必须释放槽位。
- `images/detailImages.ts`：详情原图预取队列并发从固定 2 改为动态 `isAndroid() ? 1 : 2`。
- `views/InspirationUploadPage.vue`：Android 上传并发从 5 降为 2；其他平台保持 5。

这样 Android 旧壳的 4 个代理线程中，图片下载最多占 2 个、上传最多占 2 个，列表/日历/静态资源至少有独立响应通道；新壳 1.5.7 线程池扩容后仍沿用同一 Web 策略。

### 3. 失败自动恢复

- `components/InspirationThumbnail.vue`：失败时记录是否瞬时可重试；瞬时失败按 3s、6s、12s、24s（上限 30s）退避重试；`window.online` 与 `visibilitychange` 回到前台立即重试；切换记录/卸载时清除定时器；404、损坏文件、解码失败不自动重放。
- `components/AuthenticatedImageThumbnail.vue`：同样支持瞬时失败自动恢复与 online/可见性重试。
- `views/GalleryPage.vue`：记录最近失败页码 `errorPage`；瞬时失败按 3s 起指数退避自动重拉；手动重试与自动重试都重拉失败的那一页；online/回到前台立即重试；卸载时清理定时器和监听。

## 涉及文件

- `frontend/apps/web/src/api/types.ts`（新增 `isTransientRequestError`）
- `frontend/apps/web/src/api/client.ts`
- `frontend/apps/web/src/api/imageNetwork.ts`（新增）
- `frontend/apps/web/src/images/detailImages.ts`
- `frontend/apps/web/src/images/detailPreloadQueue.ts`
- `frontend/apps/web/src/components/InspirationThumbnail.vue`
- `frontend/apps/web/src/components/AuthenticatedImageThumbnail.vue`
- `frontend/apps/web/src/views/GalleryPage.vue`
- `frontend/apps/web/src/views/InspirationUploadPage.vue`
- 测试：新增 `api/client.retry.test.ts`、`api/imageNetwork.test.ts`，更新 `images/detailPreloadQueue.test.ts`

## 验证方式与结果

- 定向测试（含新增重试/限流/队列测试、会话隔离、上传测试等）：通过。
- 全量 Vitest：**100 个文件、538 项通过、0 失败**。
- `vue-tsc --noEmit`：通过（exit 0）。

## 已知风险与限制

- 旧 Android 1.5.6 壳仍有固定 4 线程代理；Web 并发闸门与重试是热更新可用的缓解，不能改变已安装壳的线程模型，只有 1.5.7 原生壳消除根因。
- 重试只覆盖幂等 GET/HEAD 与 blob 下载；POST/PATCH/DELETE 不自动重放，避免重复创建/删除。
- 浏览器重试等待最长约 3 秒后仍失败会显示不可用/错误，但组件会继续在后台按退避与 online 事件恢复。
- 未连接真实生产后端/账号进行灵感库整页回归，详见交付批次的未验证项。
