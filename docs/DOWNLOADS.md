# V1.0 完整包下载

完整发行包独立保存在 R2 对象存储，通过现有网站的 HTTPS 路由下载，不嵌入 Worker 脚本。网站首页、计算过程和批注数据保持独立。

## 配置

保留 `.openai/hosting.json` 中的站点标识和 `REVIEW_DB`，将 R2 绑定声明为 `RELEASES_BUCKET`。平台部署时供应存储资源。通过托管环境变量配置两个独立随机密钥，均不写入源代码、版本包或浏览器脚本：

- `RELEASE_DOWNLOAD_KEY`：64 位十六进制随机值，用于持链接下载，无需额外登录。
- `RELEASE_UPLOAD_TOKEN`：独立上传密钥，仅发布者持有。上传完成后可移除此环境变量并重新部署，关闭上传入口。

固定对象键为 `releases/V1.0/Dali-Grid-V1.0.zip`。下载页为 `/downloads/<RELEASE_DOWNLOAD_KEY>/`，文件路径为该目录下的 `Dali-Grid-V1.0.zip`。无效链接不能读取对象，也没有列举文件的入口。有效链接可转发，应仅分享给需要完整版本包的人。

## 发布文件

在已提交、已构建的源码中运行 `python3 scripts/package-release.py <输出路径>`。通过 `PUT /api/releases/v1.0` 上传 ZIP 原始字节，携带 `Authorization: Bearer <RELEASE_UPLOAD_TOKEN>`、`Content-Type: application/zip`、`Content-Length`、`X-Release-SHA256` 和 `X-Release-Commit`。

上传和下载均使用流式传输。R2 检查 SHA-256，下载响应提供固定文件名、准确长度和单区间续传支持。发布者必须再从线上完整下载，核对 SHA-256、ZIP CRC 和包内 `SHA256SUMS.txt`，确认 `打开平台.html`、启动脚本、源码与运行数据均在包中。

下载不依赖 MATLAB、COPT 或 Render 建模服务。包内不包含个人批注、审阅链接、管理凭据、上传密钥或下载密钥。
