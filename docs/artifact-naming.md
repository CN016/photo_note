# 交付产物命名规范

## 1. 目的与适用范围

本规范统一 `artifacts/` 下最终部署包的命名，确保每个平台、每个批次都能从文件名直接确认版本，避免同名覆盖、旧包误用和部署时版本不可追溯。

适用于后端 Docker 镜像包、业务前端 Web 包、Android 签名 Web 热更新包，以及其他平台/用途的衍生交付包。源码目录、构建缓存和工具链中间输出不适用本规范。

## 2. 批次目录

- 每一批交付使用独立目录：`artifacts/YYYYMMDD-HHmmss/`，时间为北京时间（Asia/Shanghai）。
- 同一批修改涉及的平台放在同一目录；不同批次或交付后的修订必须新建时间目录，不覆盖旧包。
- 秒级重名时等待下一秒，不复用已有目录。

## 3. 固定主包名与版本号

| 用途 | 文件名格式 | 版本来源 | 示例 |
| --- | --- | --- | --- |
| 后端 API 镜像 | `backend-<后端版本>-linux-amd64.tar.gz` | `backend/internal/version/version.go` 的 `version.Current` | `backend-4.15.1-linux-amd64.tar.gz` |
| 业务前端 Web | `frontend-<前端版本>.zip` | 构建时的 `PHOTO_NINI_WEB_VERSION` | `frontend-2026.11.30-r14.zip` |
| Android Web 热更新 | `frontend-android-web-update-<前端版本>.zip` | 与业务 Web 同一发布批次 | `frontend-android-web-update-2026.11.30-r14.zip` |
| 独立官网 | `website-<官网版本>.zip` | 官网构建版本 | `website-2026.11.30.zip` |
| Android 安装包 | `lightnote-<版本>-<ABI>-<签名类型>.apk` | 壳版本、ABI、调试/正式签名 | `lightnote-1.5.3-arm64-release.apk` |

规则：

- `<版本>` 不得省略，每批必须更新；不能复用旧版本号或使用 `latest`、`final`、`最终版` 等无法确认版本的名称。
- 后端版本使用 `MAJOR.MINOR.PATCH` 语义化版本，按后端改动递增；同一批多个提交只递增一次。
- 前端版本使用实际构建版本（当前格式 `YYYY.MM.DD-rN`），发布号（release）记录在 `README.md`、`manifest.json` 和 `web-release.json` 中。
- Android 热更新与业务 Web 使用同一前端版本，但作为独立衍生包单独命名。
- 文件名只使用小写字母、数字、连字符和点，不使用空格、中文、斜杠或凭据信息。
- 独立官网及其他平台安装包继续按平台/用途、版本、架构和签名状态命名；不同站点静态文件不得混装成无法区分部署目标的包。

## 4. 批次目录必含文件

```text
artifacts/YYYYMMDD-HHmmss/
├── backend-<版本>-linux-amd64.tar.gz
├── frontend-<版本>.zip
├── frontend-android-web-update-<版本>.zip
├── README.md
├── SHA256SUMS.txt
└── manifest.json（可选，建议提供）
```

- `README.md` 必须记录本批改动、各平台版本/发布号、对应源码提交、压缩包名称、部署位置与顺序、所需数据库迁移、实际验证结果及未验证项，并逐一列出未涉及的平台。
- `SHA256SUMS.txt` 记录本批所有实际交付文件的 SHA-256，校验摘要必须与实际文件一致。
- `manifest.json` 建议至少包含批次目录、创建时间、后端版本、前端版本、发布号、源码提交、迁移列表、产物文件名/大小/哈希和平台交付状态。
- 签名私钥、真实用户数据、生产凭据和本机私有配置不得进入任何交付包或清单。

## 5. 发布与校验

- 每个交付包必须实际存在，压缩文件完整性检查通过，SHA-256 与清单一致。
- Docker 包必须验证可导入及标签；平台安装包必须区分调试/正式签名、架构和实际测试覆盖。
- 构建、打包、上传、部署和线上验收分别记录，不得相互替代。
- 仅修改规范、文档等且不影响运行或部署的批次，仍需建立时间目录并在 `README.md` 中记录“无平台需要发布”及原因，不制造空安装包。

## 6. 历史例外

`artifacts/20261130-045451/` 是按旧约定生成的最后一批，文件名仍是 `backend.tar.gz`、`frontend.zip`、`frontend-android-web-update.zip`；该批不重命名、不重新打包，版本记录在批次 `README.md` 和 `manifest.json` 中。自下一批开始执行本规范。

## 7. 变更记录

- 2026-11-30：初始版本，要求后端/前端主包带实际版本号；详细背景见 `docs/20261130-产物命名带版本号.md` 和 `docs/20261130-产物命名规范文档.md`。
