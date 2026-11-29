# AI 拍摄策划 API（V1）

所有 `/api/v1/projects/{business_id}/shoot-plan` 接口需要 Access Token，并从令牌取得 `orgid` 与用户业务 UUID；项目、标签、参考图都在同一空间和创建者范围内校验。公开问卷接口不需要登录，只凭高熵随机令牌访问。

## 1. 策划读写

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/v1/projects/{business_id}/shoot-plan` | 读取策划；尚未生成时返回 `revision: 0` 和空结构。 |
| `PATCH` | `/api/v1/projects/{business_id}/shoot-plan` | 保存问卷、策划、标签和参考图完整快照。 |
| `POST` | `/api/v1/projects/{business_id}/shoot-plan/generate` | 按项目拍摄信息与问卷生成策划。 |
| `POST` | `/api/v1/projects/{business_id}/shoot-plan/references` | 按当前标签和人数重新匹配参考图，不保存。 |
| `POST` | `/api/v1/projects/{business_id}/shoot-plan/share` | 生成或轮换客户问卷链接。 |
| `DELETE` | `/api/v1/projects/{business_id}/shoot-plan/share` | 停用客户问卷链接。 |

`PATCH` 请求示例：

```json
{
  "revision": 3,
  "questionnaire": {
    "people": "一家三口 + 爷爷奶奶",
    "people_count": 5,
    "baby_age": "2岁",
    "baby_gender": "boy",
    "location": "海边",
    "time": "29号下午",
    "styles": ["documentary", "relaxed"],
    "dislikes": "过度摆拍",
    "focus": ["宝宝跑动", "牵手", "全家合照"],
    "props": "泡泡、草帽",
    "notes": "宝宝怕生"
  },
  "plan": {
    "summary": "海边 · 下午 · 5 人 · 纪实：以自然互动为主。",
    "shot_sizes": [
      { "key": "wide", "count": 3, "note": "用海岸线和天空交代环境" },
      { "key": "full", "count": 4, "note": "拍全身和完整动作" },
      { "key": "medium", "count": 5, "note": "腰以上，侧重表情互动" },
      { "key": "close", "count": 2, "note": "胸口以上，抓眼神" },
      { "key": "detail", "count": 2, "note": "小手、脚丫、牵手" }
    ],
    "compositions": [{ "name": "引导线", "note": "利用海岸线" }],
    "lighting": { "direction": "侧逆光", "mood": "柔和通透", "tips": ["避开正午顶光"] },
    "actions": [{ "group": "亲子互动", "ideas": ["牵手慢慢走"] }]
  },
  "tags": [{ "name": "海边", "category": "scene", "source": "ai" }],
  "references": [{ "inspiration_id": "<UUID>", "reason": "命中「海边、亲子」，适合参考光线。", "tag_names": ["海边", "亲子"] }]
}
```

- `revision` 必须等于当前最新修订号；旧值返回 HTTP 409。新记录首次保存使用 `0`。
- 标签名称 1 至 64 字符，分类只能是 `scene/people/shot/style/light/prop`，来源只能是 `ai/manual`，最多 40 个。服务端按名称复用或创建当前用户标签，返回的 `tag_id` 用于跳转图库筛选；客户端传入的 `tag_id` 会被忽略。
- 参考图最多 12 张，必须属于当前用户；已删除或无权访问的图片在读取时自动从列表移除。
- 策划文本字段有独立长度上限：概述 2000、景别说明/构图说明/光线提示/动作引导 300、构图和分组名称 64。景别 key 固定为 `wide/full/medium/close/detail`，单档张数 0 至 200。

`POST .../generate` 请求：

```json
{
  "revision": 0,
  "locale": "zh-CN",
  "questionnaire": { "people": "一家三口", "people_count": 3 }
}
```

- `locale` 只接受 `zh-CN` 或 `en-US`，只影响生成文本，不改变权限。
- 服务端先构造规则基线（场景、时间、人数、风格、道具），再按配置尝试 AI 增强；AI 未配置、超时或返回无效 JSON 时仍保存规则结果。
- `generated_by` 为 `rules` 或 `ai`；`ai_fallback: true` 表示尝试过 AI 但已回退规则。
- 生成会覆盖问卷、标签和参考图，不修改项目正文、复盘、档期、封面或附件。

`POST .../references` 请求：

```json
{ "tags": [{ "name": "海边", "category": "scene", "source": "ai" }], "people_count": 5, "locale": "zh-CN" }
```

返回 `data.items`，每项含 `inspiration_id`、`reason`、`tag_names` 和缩略图字段。客户在问卷“不喜欢”中明确提到的风格或问题标签会用于排除匹配结果。

## 2. 客户问卷分享

`POST .../share` 请求 `{ "revision": 3 }`，响应：

```json
{ "token": "<一次性明文令牌>", "path": "/q/<token>", "revision": 4 }
```

- 数据库只保存令牌的 SHA-256 摘要；明文只在本次响应返回，重新生成会立即让旧链接失效。
- 创建分享会把修订号加一；`revision` 与客户端当前值不一致时返回 409。
- `DELETE .../share` 同样提交 `{ "revision": 4 }`，成功后返回 `{ "enabled": false, "revision": 5 }`。

## 3. 公开问卷

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/v1/shoot-plans/questionnaire/{token}` | 读取项目标题、拍摄信息和已填问卷。 |
| `POST` | `/api/v1/shoot-plans/questionnaire/{token}` | 客户提交问卷。 |

公开响应示例：

```json
{
  "title": "海边家庭纪实",
  "shooting": { "start_at": "2026-11-29T06:00:00Z", "end_at": "2026-11-29T08:00:00Z", "location": "海边", "person": "一家三口 + 爷爷奶奶", "kind": "photo" },
  "questionnaire": { "people": "一家三口 + 爷爷奶奶", "people_count": 5, "styles": ["documentary"] },
  "submitted": false
}
```

- 令牌长度 20 至 128，无效、停用或项目已删除统一返回 404，不暴露资源是否存在。
- 公开响应不包含策划正文、参考图、用户 UUID、手机号、封面或附件。
- 客户提交会保存问卷、按规则计算标签和参考图、把修订号加一并标记 `questionnaire_status=submitted`；不会自动调用外部 AI，避免公开令牌被反复触发付费请求。
- 目前未对公开提交增加独立 IP 频率限制；令牌是高熵秘密，摄影师可随时停用。后续如需多端高频使用，应在统一配置中增加限额并通过 Redis 实现。

## 4. 系统配置

AI 拍摄策划复用现有文本 AI 接入配置，全部通过统一配置服务读取，可在平台管理控制台的“系统配置”中修改：

| 配置键 | 说明 |
| --- | --- |
| `projects.ai.endpoint` | OpenAI 兼容的 HTTPS chat/completions 地址，复盘分析与拍摄策划共用。 |
| `projects.ai.model` | 默认模型；拍摄策划未单独配置模型时复用。 |
| `projects.ai.api_key` | 私有密钥，控制台只显示是否已配置。 |
| `projects.ai.timeout_seconds` | 5 至 60 秒超时。 |
| `projects.ai.max_concurrent` | 当前进程 1 至 8 个并发请求。 |
| `projects.ai.shoot_plan_enabled` | 是否允许 AI 增强拍摄策划；`false` 时只返回规则基线。 |
| `projects.ai.shoot_plan_model` | 可选专用模型；空字符串表示复用 `projects.ai.model`。 |

管理控制台通过现有 `GET/POST/PATCH /api/v1/atelier-7f3c9a2e/configs` 接口读写这些配置；秘密键不会回传明文。修改后在下次请求生效，无需重启 API。

## 5. 数据与迁移

- `backend/migrations/000031_project_shoot_plans.sql` 创建 `project_shoot_plans`，包含 `orgid/user_id/project_id` 唯一约束、问卷令牌摘要唯一索引和中文表/字段注释，无外键。
- `backend/migrations/000032_shoot_plan_ai_config.sql` 增加 AI 拍摄策划开关、专用模型并更新共享配置说明。
- 服务启动只检查表结构，不自动迁移；部署前先备份数据库并按顺序执行尚未应用的迁移。

## 6. 已知限制

- 参考图保存在拍摄策划附属表，不写入 `project_inspiration_usages`；删除灵感图不会因本策划引用而被阻止，读取时会自动移除失效参考图。
- 客户问卷提交不会触发 AI 生成，摄影师需要在拍摄策划页主动点击生成。
- 规则标签使用中文词表以匹配现有灵感库自动标签，英文界面下标签数据仍可能显示中文名词。
