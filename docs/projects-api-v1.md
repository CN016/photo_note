# 项目文档 API（V1）

所有 `/api/v1/projects` 接口需要 Access Token，并以令牌中的用户业务 UUID 限定项目、灵感图和附件范围。项目正文是 `document_schema_version: 1` 的 ProseMirror JSON；服务端不接收或执行自由 HTML。

## 项目列表与正文

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/v1/projects?page=1&page_size=20&q=关键词&shot_status=in_progress` | 分页搜索项目标题和正文；每页最多 100 条。支持旧 `status` 与拍摄完成 `shot_status` 筛选，两者不可同时提交。 |
| `POST` | `/api/v1/projects` | 创建项目和第一份正文快照。 |
| `GET` | `/api/v1/projects/{business_id}` | 读取当前用户未删除项目。 |
| `PATCH` | `/api/v1/projects/{business_id}` | 保存标题、封面、正文和资源关联。 |
| `DELETE` | `/api/v1/projects/{business_id}` | 软删除项目；正文和关联关系继续保留，对应灵感图被删除时仅解除软删除项目的引用并保留历史正文。 |

创建和更新都提交完整快照：

```json
{
  "title": "项目标题",
  "cover_emoji": "✨",
  "cover_image_key": "",
  "cover_file_name": "",
  "default_read_only": false,
  "document_schema_version": 1,
  "document": { "type": "doc", "content": [{ "type": "paragraph" }] },
  "revision": 1
}
```

`default_read_only` 表示默认打开阅读模式，用户可切换编辑；它不改变访问权限。创建时省略默认为 `false`，更新时省略保留原值，以兼容旧客户端；详情和列表会返回该字段。

拍摄信息位于 `shooting` 对象，除既有的 `start_at/end_at/location/person/kind` 外，新客户端还会提交 `content`（可自定义拍摄内容，最多 120 字符）与 `location_lat/location_lng`（用户主动获取的 WGS84 坐标，可同时为空）。新客户端同时提交 `"shooting_schema_version": 2`；旧客户端省略该字段时，更新接口保留数据库中已有的 `content` 与定位坐标，避免旧页面自动保存误清空新数据，新客户端传 2 时可显式清空。坐标必须同时提供且分别在 `[-90, 90]` 与 `[-180, 180]` 范围内；拍摄内容与坐标不参与档期指纹计算，不会触发无关的档期同步。

图片封面要求 `cover_emoji` 为空；emoji 封面要求 `cover_image_key` 为空。创建请求忽略 `revision`，服务端从 1 开始。更新必须传入最近一次读取或保存返回的修订号；旧修订会收到 HTTP 409，客户端应重新加载后再编辑。

列表响应使用小写 JSON 字段 `data.items`、`data.page`、`data.page_size` 和 `data.total`，每个项目项包含业务 ID、标题、封面信息、策划执行状态、拍摄信息、拍摄完成字段、修订号和更新时间，不加载正文 JSON。搜索文本对标题与正文文字执行 Unicode NFKC 规范化、小写转换和空白折叠，再以一元/二元 Unicode 字符 n-gram GIN 索引筛选候选，并使用 `strpos` 核对连续子串。单个汉字查询同样可命中；不检索附件二进制内容，也不执行 OCR。

列表筛选兼容两套状态：

- `status`：旧的策划执行状态，取值 `unfinished`、`executed`、`completed`，保留给旧客户端使用。
- `shot_status`：拍摄完成三态，取值 `unfinished`、`in_progress`、`completed`；新客户端在 `status` 为空时固定发送 `shot_status` 参数（空值表示全部），以启用新筛选与统计路径。
- 两个参数不能同时提交，同时提交返回 HTTP 400。

响应在 `status_counts` 之外增加 `shot_status_counts`，其 `unfinished/in_progress/completed` 计数覆盖同一搜索条件下的全部项目，不受当前状态筛选影响。项目摘要与详情新增 `shot_override`、`shot_status`、`shot_done`、`shot_total` 四个拍摄完成字段，与旧 `status` 独立保存。

分页响应的 `data` 示例：

```json
{
  "items": [],
  "page": 1,
  "page_size": 20,
  "total": 0
}
```

文档资源节点示例：

```json
{
  "type": "inspirationImage",
  "attrs": { "src": "inspiration://<business_id>", "width": 100, "layout": "original", "shotCompleted": false }
}
```

```json
{
  "type": "projectAttachment",
  "attrs": {
    "storekey": "local_20261020_<uuid>.pdf",
    "fileName": "参考资料.pdf",
    "contentType": "application/pdf",
    "fileSize": 1024,
    "width": 100,
    "layout": "original",
    "shotCompleted": false
  }
}
```

## 项目拍摄完成三态（后端 4.17.0）

拍摄完成用于项目列表左下方状态、筛选和脚本预览的逐张打勾，与项目编辑中的“策划/执行/复盘”旧 `status` 完全独立。迁移 `backend/migrations/000035_project_shot_progress.sql` 为 `projects` 增加以下字段并建立 `(user_id, shot_status)` 部分索引：

| 字段 | 含义 |
| --- | --- |
| `shot_override` | 项目卡片手动“全部完成”勾选；勾选时不改写正文中的逐张完成标记。 |
| `shot_status` | 拍摄完成三态：`unfinished`、`in_progress`、`completed`。 |
| `shot_total` | 正文中可进入脚本的图片总数，包含重复引用与嵌套节点。 |
| `shot_done` | 有效完成数；手动全部完成时等于 `shot_total`，否则为逐张实际完成数。 |

统计规则与前端 `extractProjectImages` 一致：

- 递归遍历正文 `content`，只统计有效的 `inspirationImage`（`attrs.src` 为 `inspiration://` 加非空业务 ID）和图片类型的 `projectAttachment`（`attrs.contentType` 以 `image/` 开头且 `storekey` 非空）；PDF、Office 等附件不计数。
- 单张实际完成标记保存在图片节点的 `attrs.shotCompleted`，缺省或非布尔值按未完成计。
- 没有手动全部完成时：没有任何照片完成或脚本为空返回 `unfinished`；部分完成返回 `in_progress`；全部完成返回 `completed`。
- `shot_override=true` 时：状态固定为 `completed`，`shot_done=shot_total`；取消勾选后按正文实际完成数重算。

迁移会按照上述规则从现有正文回填统计列；没有可统计图片的旧项目保持 `0/0` 未完成，需在新客户端保存正文或调用完成接口后同步。旧客户端保存完整正文时不会写回 `shotCompleted`，可能使实际完成数回到未完成，建议与支持该字段的 Web/安卓版本配套发布。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `PATCH` | `/api/v1/projects/{business_id}/shot-progress` | 切换单张脚本图片的实际完成标记；请求体 `{ "revision": 3, "path": [3], "completed": true }`。`path` 为从正文根节点开始、沿 `content` 数组的节点下标路径，必须指向上述有效图片节点。 |
| `PATCH` | `/api/v1/projects/{business_id}/shot-completion` | 设置或取消项目级全部完成；请求体 `{ "revision": 3, "completed": true }`。勾选只写项目级覆盖，不批量改写正文；取消后按实际完成数重算。 |

两个接口成功时返回 HTTP 200，`data` 仅包含完成状态，不返回完整正文：

```json
{
  "revision": 4,
  "shot_override": false,
  "shot_status": "in_progress",
  "shot_done": 2,
  "shot_total": 4
}
```

- 每次写入成功后 `revision` 递增；请求必须提交最近一次读取或完成操作返回的 `revision`，不一致返回 HTTP 409，客户端应重新读取项目后再操作。
- 若项目处于手动全部完成状态，`shot-progress` 会先把所有有效图片实际标记为已完成，再切换目标照片并清除 `shot_override`，因此从“已完成”取消某一张会得到 `in_progress` 而不是 `unfinished`。`shot-completion` 不修改正文完成标记。
- `completed` 必须明确为布尔值；缺失、`revision` 非正、`path` 为空或超长、路径越界或指向非图片节点返回 HTTP 422（`validation_failed`，`details.field` 标明字段）；请求 JSON 或业务 UUID 格式无效返回 HTTP 400；项目不存在或已软删除返回 HTTP 404；缺失或过期会话返回 HTTP 401。所有读写都以会话中的用户与空间限定项目范围。
- 完成状态更新不修改项目 `updated_at`，避免打勾操作改变项目列表的编辑时间排序。

正文静态图片必须引用当前用户的灵感图；服务端在保存事务中同步 `project_inspiration_usages`。删除灵感图时，服务端在同一事务中从当前用户所有有效策划正文移除指向该图的 `inspirationImage` 节点，重算执行/拍摄状态并递增项目 `revision`；空引用容器补空段落。软删除项目只解除引用并保留历史正文；其他成员或其他用户的异常引用仍返回 HTTP 409，避免越权改写他人策划。

## 封面与附件

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/v1/projects/cover-upload` | multipart 上传 `file`；服务端验证、压缩图片并返回私有 `storekey/file_name/file_size/content_type`。 |
| `POST` | `/api/v1/files` | 使用现有鉴权上传入口上传正文视频、GIF、Office 和 PDF 文件。 |
| `GET` | `/api/v1/projects/{business_id}/attachments/content?storekey=...` | 仅当当前项目已登记该 storekey 时以内联流返回附件。 |

附件正文支持 PDF、DOC/DOCX、XLS/XLSX、JPEG/PNG/WebP、GIF 及 MP4/WebM/Ogg 视频。服务端核对扩展名、文件头、实际文件大小并记录 `project_attachments`。封面也写入该表；一个 storekey 同时用于封面和正文时用途为 `both`。上传文件只在保存正文或封面引用后登记。移除引用会移除项目附件记录，但不会删除底层文件。

浏览器预览使用 `@zrimo/viewer` 的本地 Office/PDF/图像查看器；视频通过 Video.js 播放，GIF 由浏览器图片元素内嵌展示。查看器不上传文件到第三方服务。密码保护文件不支持，复杂旧版 Office 对象可能降低保真度，视频实际可播放编码取决于浏览器/WebView。应用构建时从依赖复制查看器 worker、WASM 和字体资源。

服务启动前由 schema 检查确认 `projects`、`project_inspiration_usages`、`project_attachments` 已通过 `backend/migrations/000020_project_documents.sql` 创建。V1 文件存储仍不提供全局文件清单或文件删除接口。


## 灵感图关联策划列表（后端 4.7.0）

`GET /api/v1/inspirations/:business_id/projects?page=1&page_size=20`

- 使用已认证会话中的用户和空间，先验证图片归属；不能通过请求参数指定其他用户或空间。
- 仅查询已保存正文的引用关系，排除软删除策划，同一策划多次引用只返回一条。
- 使用现有分页校验及封套：`data.items`、`data.page`、`data.page_size`、`data.total`。
- 每项仅包含 `business_id`、`title`、`updated_at`；按 `updated_at DESC, business_id ASC` 稳定排序。
- 无引用返回空数组；图片不存在或无权读取返回现有 404 语义，缺失会话返回 401，UUID 或分页非法返回 400。
- 沿用现有引用表、组织及用户索引，不新增数据库迁移。联查各表显式限定 `orgid`、`user_id`，组织管理员也不能借此入口枚举其他创建者的私有策划。

## AI 拍摄策划与客户问卷

项目级拍摄策划附属数据、AI 生成、标签匹配和公开客户问卷见 [shoot-plan-api-v1.md](shoot-plan-api-v1.md)。该能力新增 `project_shoot_plans` 表（`000031`）与 AI 拍摄策划系统配置（`000032`），不改变现有项目正文、复盘和档期接口。
