# Web 界面改版

## 目标

把项目照片浏览放在首位：灵感库更密、更聚焦图片；项目列表只保留名称与必要信息并用颜色区分拍摄完成三态；点进项目先看到照片网格与左文右图脚本；项目脚本预览专注照片本身，支持双击完成和全屏查看。

## 灵感库

- `galleryGridLayout.ts` 默认列数从 4 改为 5；双指缩放继续经 `ContentZoom` 调整列数，并吸附到 1/2/3/4/5/10/15/20/25/30 档。
- 标题缩小为桌面 `clamp(24px, 2.8vw, 30px)`、移动端 27px；搜索筛选面板整体收紧：条件标签移动端 38×36、桌面 40×38，输入框移动端 36px、桌面 38px，间距、内边距和圆角同步缩小。移动端主容器宽度改为 `calc(100% - 12px)`，网格间距 3px。
- 移除图片下方备注文字 `gallery-image-note`；同时移除缩略图上的锚点文字叠层（不再向 `InspirationThumbnail` 传 `show-anchors`），列表只呈现图片本身。锚点数据与详情页锚点叠层不受影响。
- 涉及：`frontend/apps/web/src/views/GalleryPage.vue`、`galleryGridLayout.ts`、`galleryGridLayout.test.ts`、`components/GallerySearchPanel.vue`、`refined-ui.css`。

## 灵感图片详情

- `EditorPage.vue` 在只读详情态增加 `.editor-detail-layout.detail-script-layout` 两列网格：左侧描述卡 `0.4fr`、右侧图片区 `0.6fr`；移动端保持左右并排并预留顶部栏空间，顶部返回/更多按钮不遮挡内容。
- 左侧白卡继续承载原描述编辑（点击即可编辑，失焦保存），新增可点击的锚点列表（序号、标题、描述），点击调用原 `editAnchor` 继续编辑锚点；标题使用“锚点/Anchors”，下方保留“单击图片添加锚点，双指放大查看全图”提示。
- 右侧图片沿用原画布、锚点叠层、移动/编辑能力；详情画布固定 4:5 并改为浅色表面，隐藏原深色背景。编辑模式不套用两列布局。
- 涉及：`frontend/apps/web/src/views/EditorPage.vue`（含原锚点/备注逻辑复用）。

## 项目列表

- 卡片移除 `ProjectCoverImage`、封面尺寸样式与封面 emoji 展示，只保留标题、地点副标题、时间/人物摘要、进度条与计数。
- 左下角改为 `.project-shot-status` 按钮：未完成红色 `var(--danger)`、进行中黄色 `var(--warning)`、已完成绿色 `var(--success)` 并显示勾选图标；三态均带文字，不只依赖颜色。
- 点击状态按钮调用 `api.setProjectShotCompletion`：勾选时项目与全部脚本照片显示已完成（`shot_override=true`），取消时由服务端按实际完成数重算；成功后重新加载列表和计数，409 提示 `projects.shotConflict`。
- 顶部筛选改为全部/未完成/进行中/已完成，使用新 `shot_status` 接口与 `shot_status_counts`；搜索图标、加号新建保留。
- 右下角保留“脚本浏览”链接；三点菜单保留脚本与删除；新建项目后进入 `/projects/:id/edit`。
- 涉及：`frontend/apps/web/src/views/ProjectsPage.vue`、`api/client.ts`、`api/types.ts`、`projects.zh-CN.json`、`projects.en-US.json`、`projects/projectListPresentation.test.ts`。

## 项目落地页

- 新路由 `/projects/:id` 指向 `ProjectPreviewPage.vue`（`project-preview`，`meta.standalone: true`）；完整编辑器迁移到 `/projects/:id/edit`（仍为 `project-editor`）。
- 默认展示：顶部返回、脚本浏览、编辑策划按钮；项目标题与一行精简时间/地点/人物；照片网格（桌面 6 列、移动 5 列）；左文右图脚本卡片列表（`ScriptCard variant="project"`，桌面 `.36/.64`、移动 `.38/.62`，左侧文字比例更小）。
- 照片网格使用 `ScriptPhotoTile`，显示序号与完成勾选；点击进入 `ScriptPhotoLightbox` 全屏预览。卡片不显示封面图；完整富文本与策划/执行/复盘仍在“编辑策划”中。
- “编辑策划”进入 `/projects/:id/edit?from=preview`；编辑器返回按钮在来源为预览时显示“返回项目/Back to shoot plan”，优先 `router.back()` 回项目页，否则替换为项目页。灵感库与拍摄计划中的旧链接改为 `/projects/:id/edit`；`ProjectPreviewPage.goBack` 对来源做安全校验。
- 涉及：`frontend/apps/web/src/views/ProjectPreviewPage.vue`、`router.ts`、`motion/routeMotion.ts`、`ProjectEditorPage.vue`、`GalleryPage.vue`、`ShootPlanPage.vue`、`i18n/project-preview.*.json`、`i18n/index.ts`。

## 项目脚本预览

- `/scripts?project=<id>` 的策划模式不再渲染完整脚本卡片，改为照片网格：
  - `ScriptPhotoGrid`：`1 张` 单列大图；`2 张` 单列一上一下；`4 张` 两列 2×2。布局是显示密度档位，全部照片连续排列，不是分页。
  - `ScriptPhotoTile`：使用 `InspirationThumbnail` / `ScriptAttachmentImage`，显示序号与已完成勾选，图片为主。
- 单击照片延迟 300ms 打开 `ScriptPhotoLightbox`：全屏加载原图/项目图片附件，支持双指缩放与单指平移（pointer events）、桌面滚轮缩放、Escape/关闭按钮关闭，锁定页面滚动并释放对象 URL。项目照片读取失败保留占位，不阻断其他位置。
- 同一张照片 320ms 内二次点击视为双击，切换完成状态：调用 `PATCH /projects/:id/shot-progress`，提交 `revision`、文档 `path` 与 `completed`；成功时更新本地修订号、三态、计数和该张标记，标记完成时弹出 `HeartBurst` 爱心反馈约 1.5 秒，取消完成不弹爱心；失败提示 `scripts.photoSaveError`。
- 手动全部完成覆盖态下双击单张：前端先把本地所有照片实际标记设为已完成，再设置目标状态并清除覆盖，与服务端返回保持一致，取消一张得到“进行中”而非“未完成”。
- 灵感库脚本模式继续使用原 `ScriptCard` 列表；项目脚本入口、返回来源与布局控件中英文文案补全。
- 涉及：`views/ScriptBrowserPage.vue`、`components/ScriptPhotoGrid.vue`、`ScriptPhotoTile.vue`、`ScriptPhotoLightbox.vue`、`HeartBurst.vue`、`ScriptCard.vue`、`scripts/projectScriptData.ts`、`scripts/projectImages.ts`、`projects/projectExtensions.ts`、`scripts/scriptBrowser.test.ts`、`i18n/scripts.*.json`。

## 文档与类型兼容

- `projectImages.ts` 提取结果新增 `nodePath`（正文 `content` 下标路径）与 `shotCompleted`；`inspirationImage` 与 `projectAttachment` 两个 Tiptap 扩展增加 `shotCompleted` 属性（默认 false）；旧文档读取时缺省为未完成。
- 新增 `scripts.projectScriptData.ts` 按正文顺序准备图片、并行读取灵感图详情并保留失败占位。
- 新增 `projectPreview` 中英文命名空间并注册；`scripts` 与 `projects` 中英文键集合保持一致；`components.d.ts` 已更新为新组件声明。
- 涉及：`projects/projectExtensions.ts`、`scripts/projectImages.ts`、`projects/documentCompatibility.test.ts`、`i18n/index.ts`、`components.d.ts`、`projects/projectPreview.test.ts`。

## 验证与实际结果

- `vue-tsc --noEmit` 通过。
- `vitest run -- --pool=forks --maxWorkers=2`：62 个测试文件、254 项测试全部通过；基线为 61 个文件、251 项。本机直接使用默认线程池时 vitest 在加载 `vite.config.ts` 时报 `import.meta.dirname` 未定义的配置错误，改用 forks 池后退出码为 0。
- Chrome CDP + Vite 开发服务器 + 本地模拟 API 验证：
  - 430×932 灵感库 5 列、6 张图片、无备注文字、无可见锚点叠层，标题 27px、输入框 36px，无横向溢出；360×780 深色同样 5 列；1440×1000 桌面 5 列。
  - 430×932 灵感详情左右列宽 168px/252px，顶部栏不遮挡描述卡，锚点列表 2 项且标题为“锚点”；1440×1000 列宽约 451px/677px。
  - 项目列表 3 张卡片均无图片封面与 emoji，三态颜色分别为红/黄/绿；筛选“未完成”只保留对应项目；勾选项目 2 后显示已完成 2/2 且计数更新；再次点击取消后回到未完成 0/2；脚本链接正确。
  - 脚本预览默认“1 张”，可切换“2 张”“4 张”；4 张布局为 2×2；真实鼠标事件单击打开灯箱，滚轮使缩放从 1 变为 1.34986，拖动产生平移，Escape 关闭并恢复 body 滚动；双击第二张后 1/4→2/4 并出现“已完成”爱心，再次双击无爱心回到 1/4；项目 3 覆盖态双击第一张后覆盖清除并变为进行中 2/3，其余照片实际已完成。
  - 项目落地页 1440×1000 照片 6 列、4 张照片、4 张脚本卡片；430×932 与 360×780 照片 5 列、顶部按钮均在视口内、无横向溢出；点击“编辑策划”进入 `/projects/project-1/edit?from=preview`，返回按钮显示“返回项目”并回到项目页。
  - 深色模式检查灵感详情、项目落地页、脚本 4 张布局与灵感库；英文检查项目落地页和脚本布局按钮，无溢出。

## 已知限制与未验证项

- 真实触屏双指缩放/平移未在手机或 Android WebView 真机验证；本批用鼠标滚轮缩放与按住拖动平移验证了同一套 lightbox 变换逻辑，灵感库两指缩放手势沿用既有 `ContentZoom` 实现。
- 脚本网格的 1/2/4 是单屏显示密度，所有照片连续排列，不提供每页固定 1/2/4 张的分页。
- 灵感库网格不再显示锚点文字，只在图片详情和脚本卡片右侧保留带锚点的图片。
- 浏览器验证使用本地模拟 API 与样例图片，未在前端连接真实后端的完整链路上验收。
- 未验证真实 Android/iOS WebView 的安全区、横屏、系统字体放大与弱网图片加载。
