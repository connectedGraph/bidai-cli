<div align="center">
  <img src="assets/icon.png" width="96" alt="笔袋 App 图标">
  <pre>
 ____ ___ ____    _    ___    ____ _     ___ 
| __ )_ _|  _ \  / \  |_ _|  / ___| |   |_ _|
|  _ \| || | | |/ _ \  | |  | |   | |    | | 
| |_) | || |_| / ___ \ | |  | |___| |___ | | 
|____/___|____/_/   \_\___|  \____|_____|___|
</pre>
</div>

<p align="center"><b>笔袋 App 非官方命令行工具 · Node.js SDK · 本地 HTTP Server</b></p>

<p align="center">
  <code>MIT License</code> · <code>Node.js ≥ 20</code> · <code>TypeScript</code> · <code>非官方项目</code>
</p>

---

笔袋 App（[gaojiua.com](https://gaojiua.com)）的**非官方**命令行工具、Node.js SDK 与本地 HTTP Server。覆盖 App 内的网盘、学习资源（学科网试卷与教辅）、社区论坛与消息。

基于 TypeScript + Node.js（ESM）构建，核心 `BidaiClient` 与 CLI / HTTP Server 完全解耦，方便脚本、Agent 或独立服务直接调用。

> 本项目为非官方社区项目，与笔袋 App 及其运营方没有关联。请先阅读下方[免责声明](#免责声明)，并在遵守法律法规与平台用户协议的前提下使用。
>
> 页首图标版权归笔袋 App 所有，此处仅用于标识本项目所对接的服务。

---

## 免责声明

1. 本项目是个人出于学习与研究目的编写的非官方工具，不隶属于笔袋 App 及其运营方，未获得其授权、认可或背书。
2. 项目中的接口信息来自对公开前端产物的静态分析与个人账号的正常使用测试，仅用于学习交流、个人自动化与互操作性研究。
3. 使用者应自行确认其使用行为符合笔袋用户协议、平台规则、相关法律法规及所在地区的规定。禁止将本项目用于批量抓取、商业牟利、侵犯他人权利、绕过平台付费机制或干扰服务正常运行。
4. 本项目按「原样」提供，不附带任何明示或暗示的担保。作者不对因使用或无法使用本项目而产生的账号限制、数据丢失、法律纠纷、经济损失或其他任何后果承担责任。
5. 若权利人认为本项目的内容侵犯其合法权益，请通过仓库 Issues 联系作者，作者将在核实后及时修改或删除相关内容。

---

## 一、认证与请求签名协议（已从前端静态提取）

1. **认证方式**：无 OAuth2，仅手机号 + 短信验证码换取 7 天有效的 Bearer token（对应 `.gaojiua.com` 域 Cookie `bidai-token`）。
   - `POST https://api.gaojiua.com/release/api/user/token/code/` `{ "phone_number": "1xxxxxxxxxx" }`
   - `POST https://api.gaojiua.com/release/api/user/token/` `{ "phone_number": "1xxxxxxxxxx", "password": "<验证码>" }`
2. **双域名自动路由**：
   - 路径以 `/api/async/` 开头 → `https://api.gaojiua.com/arelease`
   - 其余路径 → `https://api.gaojiua.com/release`
3. **固定业务头 + HMAC-SHA1 请求签名**（从 `cloud-spa.js` `rA()` 提取，已内置于 `src/signer.ts`）：
   - 固定头：`AppFingerprint: bidai`、`PlatformName: H5`、`SoftVersion: 8000`、`AppVersion: 8000`
   - 签名头：`nonce`（32 位 UUID v4）、`ts`（秒级时间戳）、`sign`（`HMAC-SHA1(ts + nonce + urlPathWithSortedQuery + bodyStr, SIGN_KEYS[ts % 5])`）
   - Query 参数按前端 `qe()` 规则做字典序排序后拼接参与签名。

### 凭证保存（三种方式）

```bash
# 1. 短信验证码登录（token 写入 ~/.config/bidai-cli/config.json，权限 0600）
bidai auth send-code --phone 138xxxxxxxx
bidai auth login --phone 138xxxxxxxx --code 123456

# 2. 直接粘贴浏览器 Cookie 中的 bidai-token（也支持整条 Cookie 串）
bidai auth token '<bidai-token>'

# 3. 临时环境变量或命令行参数
export BIDAI_TOKEN='...'
bidai --token '...' ls
```

---

## 二、安装与开发

要求 Node.js >= 20 与 pnpm。

```bash
bash install.sh     # 安装依赖 + 编译 TypeScript + 软链到 ~/.local/bin/bidai
pnpm test           # 编译并运行单元测试
```

---

## 三、CLI 命令

```bash
# 认证
bidai auth status
bidai auth logout

# 浏览与搜索（根目录 parent_id = -1）
bidai ls                            # 根目录
bidai ls 12345 -p 1 -n 50           # 指定目录
bidai ls --json                     # 输出原始 JSON（含 file_url 等字段）
bidai search 高数
bidai recent
bidai trash

# 文件操作
bidai mkdir 复习资料 --parent -1
bidai rename 12345 新名字.pdf
bidai mv <targetFolderId> <id1> <id2>
bidai cp <targetFolderId> <id1> <id2>
bidai rm <id1> <id2>                # 移入回收站
bidai recover <id1> <id2>           # 从回收站恢复
bidai destroy <id1>                 # 永久删除
bidai destroy --all                 # 清空回收站

# 下载、预览、上传
bidai dl <fileId> --url <file_url> -o ./out.pdf
bidai dl <fileId> --url <file_url> --url-only
bidai preview <file_url> -p 1 -n 3
bidai upload ./讲义.pdf --parent -1            # 自动秒传或腾讯云 COS 分片直传 + 凭证续期
bidai upload ./讲义.pdf --for-print

# 共享空间
bidai share ls
bidai share create <folderId> --title "高数笔记" --desc "期末复习" --tag 大学 --tag 高数
bidai share rm <shareId>
bidai share search <keyword>                    # 搜别人的共享空间
bidai share info <shareId>
bidai share files <shareId> [parentId]          # 浏览共享空间里的文件
bidai share import <shareId> <fileIds...>       # 导入自己网盘（免 VIP，dán下载分享文件走这条）

# 学习资源 / 试卷（学科网）
bidai res search 数学 -n 10              # 搜索试卷
bidai res books 数学 -n 10               # 搜索教辅书籍
bidai res topics --stage 4               # 按学段列专题（2 小学 / 4 高中 …）
bidai res preview <fileId> -o ./pics     # 下载试卷预览图（无需 VIP）
bidai res save <fileId> --ext pdf        # 转存自己网盘（需学科网 VIP）
bidai res dl <fileId>                    # 下载原件（需学科网 VIP）

# 社区论坛
bidai forum hot                  # 热门帖
bidai forum list --hashtag 101   # 话题流；不带 --hashtag 就是全站
bidai forum detail <topicId>       # 正文/图片/链接/话题/互动一次看全；--json 看原始
bidai forum tags                 # 热门话题标签
bidai forum search-tag 高考      # 搜标签
bidai forum articles -n 10       # 站内资讯 / 招生简章
bidai forum reply <topicId> 四点起，这么厉害      # 发评论（已实测）
bidai forum post 内容 --scene-item university   # 发主帖（已实测，middle/university）
bidai forum mood <topicId> 234 [--del]           # 加/取消表情
bidai forum rate <topicId> 5                     # 评分
bidai forum follow <topicId> [--off]             # 收藏/取消收藏帖子
bidai forum follow-tag <hashtagId> [--off]       # 关注/取关话题标签
bidai forum rm <topicId> --yes                   # 删自己的帖（不可恢复）

# 消息
bidai msg list -n 20
bidai msg count
bidai msg notice
bidai msg read <ids...>
bidai msg clean --yes            # 不可恢复，必须显式确认

# 打印队列
bidai queue                      # 列表
bidai queue add <fileId>
bidai queue rm <queueId...>      # 注意是队列项 id，不是文件 id

# 万能透传（自动路由 release/arelease 并签名）
bidai raw GET /api/cloud/file/list/ --params parent_id=-1 --params page=1 --params page_size=20
bidai raw POST /api/cloud/file/rename/ --data '{"file_id":123,"new_name":"a.pdf"}'
```

---

## 四、HTTP Server 模式与 SDK 复用

`BidaiClient` 与 CLI 解耦，既可通过 `bidai serve` 直接启动本地 HTTP API 服务，也可以在自己的 Node.js/TS 服务中引入 `createBidaiServer` / `routeBidaiRequest`：

```bash
# 启动本地 HTTP Server（默认 127.0.0.1:8787）
bidai serve --host 127.0.0.1 --port 8787 --api-key my-secret

# 调用示例
curl http://127.0.0.1:8787/health
curl -H "Authorization: Bearer my-secret" "http://127.0.0.1:8787/api/files?parent_id=-1"
curl -X POST -H "Authorization: Bearer my-secret" -H "Content-Type: application/json" \
  -d '{"local_path":"/abs/path/a.pdf","parent_id":-1}' \
  http://127.0.0.1:8787/api/files/upload
```

已内置 HTTP 路由：
- `GET /health`
- `GET /api/auth/status`
- `GET /api/files`、`GET /api/files/search`、`GET /api/files/recent`、`GET /api/files/trash`
- `POST /api/files/mkdir`、`rename`、`move`、`copy`、`delete`、`recover`、`destroy`
- `GET /api/files/download-url`、`GET /api/files/preview`
- `POST /api/files/upload`
- `GET /api/shares`、`POST /api/shares`、`POST /api/shares/delete`
- `POST /api/raw`

---

## 五、已静态提取的接口契约清单

| 功能 | 方法 | Base | 路径 | 参数 / 请求体 |
| :-- | :-- | :-- | :-- | :-- |
| 发验证码 | POST | sync | `/api/user/token/code/` | `{ phone_number }` |
| 登录 | POST | sync | `/api/user/token/` | `{ phone_number, password }` |
| 用户信息 | GET | sync | `/api/user/info/` | - |
| 目录列表 | GET | sync | `/api/cloud/file/list/` | `?page=&page_size=&parent_id=`（根 `-1`） |
| 搜索 | GET | sync | `/api/cloud/file/search/` | `?keyword=&page=&page_size=` |
| 最近文件 | GET | sync | `/api/cloud/file/list-recent/` | `?page=&page_size=` |
| 回收站 | GET | sync | `/api/cloud/file/list-trash/` | `?page=&page_size=` |
| 新建文件夹 | POST | async | `/api/async/cloud/file/create/` | `{ file_type: 1, name, parent_id, file_path: [] }` |
| 重命名 | POST | sync | `/api/cloud/file/rename/` | `{ file_id, new_name }` |
| 移动 | POST | sync | `/api/cloud/file/move/` | `{ file_id_list, target_parent_id }` |
| 复制 | POST | sync | `/api/cloud/file/copy/` | `{ file_id_list, target_parent_id }` |
| 移入回收站 | POST | sync | `/api/cloud/file/delete/` | `{ file_id_list }` |
| 恢复 | POST | sync | `/api/cloud/file/recover/` | `{ file_id_list }` |
| 永久删除/清空 | POST | sync | `/api/cloud/file/destroy/` | `{ file_id_list }` 或 `{ remove_all: true }` |
| 预下载 | GET | sync | `/api/cloud/file/pre-download/` | `?file_id=&file_url=` → `data.signed_file_url` |
| 文档预览 | GET | sync | `/api/cloud/doc/preview/` | `?page=&page_size=&url=` → `data.urls` |
| 上传预创建 | POST | async | `/api/async/cloud/file/pre-create/` | `{ md5, size, name, extension, file_path, parent_id?, for_print? }` |
| 秒传确认 | POST | async | `/api/async/cloud/file/create/` | `{ md5, extension, file_type: 0, name, file_path, check_bytes, req_id, parent_id? }` |
| 续期凭证 | POST | async | `/api/async/cloud/file/renew-upload/` | `{ upload_key }` |
| 上传状态 | GET | async | `/api/async/cloud/file/upload-status/` | `?upload_key=` |
| 完成上传 | POST | async | `/api/async/cloud/file/complete-upload/` | `{ upload_key }` |
| 共享空间列表 | GET | sync | `/api/cloud/share/list/` | `?page=&page_size=` |
| 创建共享空间 | POST | async | `/api/async/cloud/share/create-by-folder/` | `{ file_id, title, desc, tags }` |
| 更新共享空间 | POST | async | `/api/async/cloud/share/update/` | `{ share_id, title, desc, tags }` |
| 取消共享空间 | POST | async | `/api/async/cloud/share/delete/` | `{ share_id_list }` |
| 加入 / 退出共享 | GET | async | `/api/async/cloud/share/star/`、`unstar/` | `?share_id=` |
| 点赞 | POST | async | `/api/async/cloud/share/upvote/` | `{ share_id, upvote_type, cancel }` |
| 共享搜索 | GET | sync | `/api/cloud/share/search/` | `?keyword=&page=&page_size=` |
| 共享详情 | GET | sync | `/api/cloud/share/info/` | `?share_id=` → 根目录用 `data.share_file_id` |
| 共享文件列表 | GET | sync | `/api/cloud/share/file/list/` | `?share_id=&parent_id=`（`parent_id` **不能**传 -1） |
| 共享导入 | POST | sync | `/api/cloud/share/import/` | 顶层 `{ share_id, target_parent_id, file_id_list }` |
| 学习资源搜索 | GET | sync | `/api/cloud/xkw/search/` | `?keyword=&page=&page_size=` → `data.items` |
| 教辅书籍搜索 | GET | sync | `/api/cloud/xkw/books/` | `?keyword=&page=&page_size=` → `data.list` |
| 资源专题 | GET | sync | `/api/cloud/xkw/parent-topic-list/` | `?stage_id=&page=&page_size=` |
| 试卷预览 | GET | sync | `/api/cloud/xkw/file-preview/` | `?file_id=` → `data.urls`（jpg，无需 VIP） |
| 试卷下载 | GET | sync | `/api/cloud/xkw/file-download/` | `?file_id=`（需学科网 VIP） |
| 转存到网盘 | POST | sync | `/api/cloud/xkw/file-pan-save/` | 顶层 `{ file_id, file_extension }`（需学科网 VIP） |
| 热门帖 | GET | sync | `/api/forum/topic/hot/` | - → `topics` |
| 帖子流 | GET | sync | `/api/forum/topic/list/` | `?scene=0&scene_item=<hashtagId>`（必填，全站传 0） |
| 帖子详情 | GET | sync | `/api/forum/topic/detail/` | `?topic=<id>&last_comment=0` |
| 发评论/主帖 | POST | sync | `/api/forum/topic/create/` | `{ f_topic?, content, resource: [], scene: 0, scene_item: "middle"\|"university", extra_data: {} }` → `{code:SUCCESS, topic:<id>, status:"right"}` |
| 帖子表情 | POST | sync | `/api/forum/topic/mood/` | `{ topic, mood: 234, action: "add"\|"del" }` |
| 帖子评分 | POST | sync | `/api/forum/rate/` | `{ data: { topic_id, rate } }` |
| 删帖 | POST | sync | `/api/forum/topic/delete/` | 顶层 `{ topic }`（其他字段名一律「参数错误」） |
| 收藏帖子 | POST | sync | `/api/user/follower/topic/` | 顶层 `{ topic_id, option: "follow"\|"unfollow" }` |
| 关注话题 | POST | sync | `/api/user/follower/hashtag/` | 顶层 `{ hashtag_id, option: "follow"\|"unfollow" }` → `data.is_followed` |
| 加入打印队列 | POST | sync | `/api/cloud/file/queue/add/` | 顶层 `{ file_id }`（**单个**，传 list 会「文件不存在」） |
| 移出打印队列 | POST | sync | `/api/cloud/file/queue/remove/` | `{ queue_id_list }` |
| 热门话题 | GET | sync | `/api/forum/hot_hashtag/` | - → `data` |
| 话题搜索 | GET | sync | `/api/forum/hashtag/search/` | `?word=` |
| 站内资讯 | GET | sync | `/api/user/articlenew/` | 裸数组 |
| 消息列表 | GET | sync | `/api/user/message/` | `?page=&page_size=` |
| 未读数 | GET | sync | `/api/user/message/count/` | → `{ data:number, counts:{} }` |
| 标记已读 | POST | sync | `/api/user/message/consume/` | 顶层 `{ message_id: number[] }` |
| 清空消息 | POST | sync | `/api/user/message/clean/` | `{}` |
| 系统通知 | GET | sync | `/api/user/notice/` | 裸数组 |
| 打印队列 | GET | sync | `/api/cloud/file/queue/list/` | - → `data[{ id, file }]` |

> 说明：以上契约全部从线上前端产物静态提取，2026-11-29 已用真实账号完成端到端实测，见下一节。

### POST body 的三种形态（很重要，写新接口必看）

服务端对 body 包不包 `data` 并不统一，实测结论：

| 形态 | 例子 | 怎么判断 |
| :-- | :-- | :-- |
| 顶层字段 | `/api/cloud/share/import/`、`/api/cloud/xkw/file-pan-save/`、`/api/user/message/consume/` | 传 `{ data: {...} }` 会报 422「body.data.xxx missing」 |
| 包 `data` | `/api/forum/block_hot_topic/`、`/api/forum/heat_topic/`、`/api/user/follower/*` | 传顶层字段会报 422「body.data.xxx missing」 |
| 无 body | `/api/user/message/clean/`、`/api/async/cloud/share/star/` | GET 或空 POST |

注意 422 的报错文本 **不可靠**：它总是写 `body.data.xxx`，哪怕服务端实际要的是顶层字段。
遇到 422 就把「顶层」和 `{ data: ... }` 两种都试一遍（`bidai raw` 正好用来做这个）。

---

## 六、端到端实测记录（2026-11-29）

用真实账号跑通，测试产生的文件已全部永久删除，原有数据未动。

| 链路 | 结果 |
| :-- | :-- |
| `auth send-code` → `auth login` → `auth status` | ✅ token 落盘 0600，`/api/user/info/` 在线校验通过 |
| `ls` / `ls <folder>` / `search` / `recent` / `trash` | ✅ 分页与字段正常 |
| `dl`（pre-download → 落盘） | ✅ 3.7 MB PDF，字节数与该文件 `size` 完全一致 |
| `upload`（COS 直传） | ✅ 45 B 文本，服务端 `md5` 与本地一致 |
| `mkdir` / `rename` / `cp` / `mv` / `rm` / `destroy --all` | ✅ 全通，回收站与永久删除均验证 |
| `preview` | ✅ 返回 CDN 的 jpg 分页地址 |
| `serve` | ✅ `/health`、`/api/files`、无 key 返回 401 |
| `res search` / `res books` / `res topics` | ✅ 500 / 20034 / 500 条，分页字段正确 |
| `res preview` | ✅ 下载 2 页 jpg，文件非空 |
| `res dl` / `res save` | ⚠️ 接口通，但这号不是学科网 VIP，返回「无法下载/转存」 |
| `forum hot` / `list` / `detail` / `tags` / `search-tag` / `articles` | ✅ 均返回真实数据 |
| `msg list` / `count` / `notice` / `read` | ✅ 已读标记生效（真发了一条约会） |
| `queue` | ✅ 3 条待打印记录 |
| `share search` / `info` / `files` | ✅ 搜索、详情、逐层浏览正常 |
| `share import` | ✅ 把共享空间的 1MB PDF 导入根目录，记录与字节数对得上，测完已删 |
| `forum reply` | ✅ 在帖子 9083149 下真发出一条评论，详情页与 API 都能读到 |
| `forum mood` | ✅ 加/取消表情都验证过（`add` / `del`） |
| `forum post` | ✅ 在「大学」发帖成功（topic 9083163），返回 `{code:SUCCESS, topic, status:"right"}` |
| `forum follow` / `follow-tag` | ✅ 收藏帖子、关注话题 62，往返（follow→unfollow）后状态复原 |
| `forum detail` | ✅ 能读全：正文、`resource` 图片 URL、`extra_data.drive` 链接、`hash_tag` 话题、表情/评论/浏览数 |
| `forum rm` | ✅ 删掉自己发的 9083163，之后 detail 返回「该内容已被删除」，列表里消失 |
| `queue add` / `queue rm` | ✅ 加入再移除自己的 PDF，队列回到原 5 条 |

实测踩到的四个坑（已处理或已绕开）：

1. **下载必须传 `file_url`，只给 `fileId` 不够。** `pre-download` 的入参是 `file_id + file_url`，
   所以先 `bidai ls --json` 拿到条目的 `file_url`（形如 `https://cloud.gaojiua.com/data/xxx.pdf`），
   再 `bidai dl <fileId> --url '<file_url>' -o out.pdf`。
2. **`-1`（根目录）曾被 commander 当成短选项。** `bidai mv -1 <id>` 已修复；旧版本可用 `bidai mv -- -1 <id>`。
3. **分享文件不能走 `pre-download`。** 拿共享条目的 `file_url` 去请求会报「用户文件信息不匹配」。
   正确姿势是 `bidai share import <shareId> <fileIds...>` 先导进自己网盘（免 VIP），再正常 `dl`。
4. **共享空间的根目录不是 -1。** `share/file/list` 的 `parent_id` 要用 `share/info` 里的
   `share_file_id`，传 -1 报「不存在的parent」。CLI 已自动取。

未测：`share create/rm`（会产生对外可见的共享空间）、`upload --for-print`（会真实下发云打印）、
`msg clean`（会清空你所有消息）、`share create-link`（会创建对外分享链接）。
这几条要等你确认后再跑。

---

## 七、页面 chunk 的正确抓法（之前踩过的坑）

h5 是 uni-app 滚动部署，主包 `index.js` 里的 `t.u()` chunk hash 表**和线上实际产物对不上**：

- `https://gaojiua.com/h5/static/js/6389.3ee4faa7.js` 这类路径会返回 **200 + text/html + 471 字节**
  （腾讯云 COS 的 404 回落到 SPA 的 index.html，只是状态码被当成 200 吐出来），
  很容易误判成"chunk 全挂了 / 被限速"。实际不是限速：主包 412 KB 一次就能下完。
- 正确做法是用浏览器跑一遍页面，抓 `response.url()` 里的 `/static/js/*.js`，拿到的 hash 才是真的。
  实测首页一次就加载 20 个 chunk，其中 `forum-processes-processesDetail.<hash>.js`、
  `pages-tabbar-forum.<hash>.js` 都能直接下载（3.6 MB / 84 个）。
- 拿到 chunk 后直接 grep 组件源码，比 422 猜参数可靠得多：例如评论的 body 和
  `uni.$http.addOrDeleteMood({topic, mood, action})` 都是从 chunk 里读出来的。

登录态注入：主站读 `localStorage.vuex.token`（不是 cookie；cookie `bidai-token` 只对网盘 SPA 生效）。
首次访问时 `vuex` 还没建，要先加载一次页面、写入 token 再 `reload`。

---

## 八、目录结构

```text
Bidai-cli/
├── package.json
├── tsconfig.json
├── install.sh
├── README.md
├── src/
│   ├── index.ts      # SDK 导出入口
│   ├── types.ts      # 类型定义
│   ├── config.ts     # ~/.config/bidai-cli/config.json 管理
│   ├── signer.ts     # HMAC-SHA1 请求签名 + qe() 字典序 query
│   ├── client.ts     # BidaiClient 核心接口（网盘 / 认证 / 上传）
│   ├── upload.ts     # 秒传 + cos-nodejs-sdk-v5 分片直传 + 续期
│   ├── server.ts     # HTTP Server 层（createBidaiServer / routeBidaiRequest）
│   ├── xkw.ts        # 学习资源 / 试卷（学科网）
│   ├── forum.ts      # 社区论坛（帖子 / 话题 / 资讯）
│   ├── message.ts    # 消息 / 通知
│   ├── pan-extras.ts # 打印队列 + 共享空间搜索 / 浏览 / 导入
│   ├── api-helpers.ts# 包络解包与错误归一
│   └── cli.ts        # CLI 命令行入口（含 bidai serve）
├── scripts/
│   └── probe-api.mjs # 只读接口探测器（用真 token 跑，看 422 缺什么字段）
└── test/
    ├── core.test.ts
    └── modules.test.ts
```

## 九、许可证

MIT License，见 [LICENSE](LICENSE)。
