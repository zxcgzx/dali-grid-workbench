# 在线批注接口

批注使用独立的 Sites Worker 路由与 D1 绑定 `REVIEW_DB`，不会转发到建模、MATLAB 或求解服务。SQL 迁移位于 `drizzle/`，由 Sites 发布流程应用；请求处理不执行 DDL。已有 `0000_review_comments` 不变，`0001_review_access_links` 追加链接授权和审计表，保留原批注数据。

## 无需账号的链接授权

审阅者打开管理员分享的专用链接即可使用批注，不需要输入邮箱、密码或登录账号。授权凭证是由密码学随机源生成的 32 字节令牌，编码为 64 位十六进制字符串。

分享链接使用 `#review-access=<token>`。浏览器读取片段后移除地址栏片段，仅在当前标签页 sessionStorage 保存凭证；API 请求以 `Authorization: Bearer <token>` 发送。服务器不会从 URL 查询、Cookie、Sites 身份头或请求正文接受授权，凭证不放入请求 URL、源码、日志或共享缓存。

管理员凭证仅以 SHA-256 摘要配置在服务端运行环境 `REVIEW_ADMIN_TOKEN_SHA256`；摘要计算的是原始令牌 UTF-8 字节，不是 JSON 字符串。管理员身份固定为 `{id:'review-owner',name:'管理员'}`。缺少管理员摘要时停止授予所有批注权限，不提供首个访问者自动认领或公共初始化端点。

其他令牌仅以 SHA-256 摘要保存在 `review_access_links`。每次请求查询活动链接；撤销、角色调整和轮换立即作用于后续请求。链接的持久身份为 `review-link:<id>`，轮换不改变身份或已有批注归属。每位审阅者应使用单独的链接；同一个链接在不同设备上是同一个审阅身份。

| 权限 | 查看批注 | 新建 | 编辑和删除 | 修改状态 | 管理链接 |
| --- | --- | --- | --- | --- | --- |
| admin | 是 | 是 | 全部 | 全部 | 是 |
| reviewer | 是 | 是 | 当前链接创建的批注 | 全部 | 否 |
| viewer | 是 | 否 | 否 | 否 | 否 |
| 无有效链接 | 否 | 否 | 否 | 否 | 否 |

所有响应使用 `Cache-Control: private, no-store` 和 `Vary: Authorization`，不提供跨站 CORS。普通网站保持公开可浏览；私人批注需要有效审阅凭证。

## 请求约束

POST、PATCH、DELETE 必须同时包含同源 `Origin`、`X-Review-Request: 1`、`Content-Type: application/json`，且不能带 `Sec-Fetch-Site: cross-site`。请求体最多 32 KiB，批注文本最多 4000 个 JavaScript 字符，空白文本无效。

`anchor` 只接受 `{selector, tag, text, label, x, y}`。selector 最多 2048 字符，tag 40，text 240，label 100，x/y 是 0–1 有限数值。服务器只保存数据，不执行选择器或文字。

`context` 只接受 page、tab、dispatchRequestView、dispatchModelView、dispatchModelSection、resultScope、resultId、questionId、specHash、period、scenario、benchmarkBrowseId、tableKind、tablePage、tableQuery、chartGen、mapState、selection、generatorPage、matrixPage、resultLinePage、resultBusPage、resultLineQuery、resultBusQuery。页码和时段是非负整数；selection 是字符串或 null。上下文最多 12 KiB。

`dispatchRequestView` 仅允许在 `page: "request"` 时出现，严格限定为 `map | summary`。前端保存当前实际显示的视图，定位先恢复对应页签；其他页面或枚举以外的值返回 400。旧首页批注缺少该字段时按原有 `summary` 视图匹配，不改写历史记录或数据库结构。

`dispatchModelView` 与 `dispatchModelSection` 仅允许在 `page: "model"` 时出现，分别严格限定为 `process | constraints` 和 `objective | constraints | variables`；其他页面或枚举以外的值返回 400。它们只保存左右模型子视图，不包含需求正文、模型数据或服务配置。前端定位先恢复子视图，再匹配元素指纹，避免相同文字出现在其他子页时误定位。旧批注未保存这两个字段时按 `process / objective` 初始视图匹配，不修改历史记录，也不需要新增数据库迁移。

## 批注路由

- `GET /api/review/session`：返回 `{authenticated,user,role,permissions:{read,create,manage},available}`。user 为 `{id,name}` 或 null，没有邮箱和登录地址。没有有效令牌时返回 200、权限为 false；D1 或管理员配置缺失时 available 为 false。
- `GET /api/review/comments?cursor=0`：返回 `{comments,nextCursor,serverTime}`，按 ID 升序每页最多 200 条；nextCursor 是最后 ID 的字符串，无下一页时为 null。只返回未删除批注。
- `POST /api/review/comments`：请求 `{clientId,text,pageKey,pageLabel,anchor,context}`；clientId 必须为 UUID。成功返回 201 `{comment}`；同一身份相同 clientId 和相同初始内容的重试返回已有记录。不同初始内容重用该标识返回 409。
- `PATCH /api/review/comments/:id`：请求 `{version,text?,status?}`；status 为 `pending` 或 `resolved`。返回 `{comment}`。
- `DELETE /api/review/comments/:id`：请求 `{version}`。软删除并返回 `{ok:true}`，删除记录不会在列表重新出现，编号不会重用。

批注对象为 `{id,number,text,status,pageKey,pageLabel,anchor,context,authorId,authorName,createdAt,updatedAt,version,permissions:{edit,delete,resolve}}`。number 与不可重用的 ID 一致。

## 管理员链接路由

- `GET /api/review/links`：获取 `{links:[{id,name,role,version,createdAt,updatedAt}]}`，最多 200 条活动链接。列表从不返回明文令牌或摘要。
- `POST /api/review/links`：请求 `{name?,role}`；name 省略或空字符串时为“审阅成员”，长度最多 80；role 只允许 reviewer/viewer。新增返回 201 `{link,accessToken}`。明文令牌仅在本次创建响应中返回。
- `PATCH /api/review/links/:id`：请求 `{version,name?,role?}`，至少更新一个字段，返回 `{link}`。
- `DELETE /api/review/links/:id`：请求 `{version}`，立即撤销权限并返回 `{ok:true}`。
- `POST /api/review/links/:id/rotate`：请求 `{version}`，生成新的 256-bit 令牌并返回 `{link,accessToken}`。旧令牌立即失效；新令牌只在该次响应返回。若原分享链接遗失，管理员通过轮换获得可再次分享的链接。

link 对象统一为 `{id,name,role,version,createdAt,updatedAt}`。管理员不能通过上述路由创建新的 admin 凭证。原 `/api/review/members` 路由已移除；原成员表只为历史数据保留，不参与授权。

## 并发、审计和错误

编辑、状态修改、删除以及链接修改/撤销/轮换都通过版本条件更新。批注冲突返回 409 `{error,code:'version_conflict',comment}`，其中 comment 是最新可见记录，已删除则为 null。链接冲突返回同类型错误及可见的最新 link；不返回任何令牌。前端保留正在编辑的文字，不可静默覆盖。

其他错误返回 `{error,code}`，包括 401 review_access_required、403 access_denied/read_only/invalid_origin、404 not_found、413 body_too_large、415 invalid_content_type、503 service_unavailable。数据库内部错误和 SQL 不会出现在响应中。

批注成功操作写入 `review_audit`；链接创建、修改、轮换和撤销写入 `review_link_audit`。数据更新与审计通过 D1 batch 原子执行；每次操作有独立随机标识，失败的竞争操作不会产生虚假成功审计。审计记录不包含令牌或摘要。

浏览器可以轮询完整分页列表完成多设备同步。服务端数据是唯一已保存状态；刷新不会依赖设备本地批注副本，其他设备使用同一有效审阅链接即可访问。离线文件不具备 D1 连接，应引导用户使用在线网站。
