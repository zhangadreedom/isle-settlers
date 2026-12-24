# Isle Settlers

六边形岛屿上"开拓、交易、建造"的回合制桌游 Web 版：2–6 人联机对战（含公开房间大厅、换座踢人与同房再来一局）、AI 对手（含主动报价交易）、对局回放与赛后统计复盘图表、航海扩展（群岛与迷雾探索，2–6 人）、城邦与铁卫大型扩展（商品、三系科技与大都会、实体铁卫与黑帆入侵）、DIY 变体房规与自定义地图工坊（支持 `IM1` 短码分享及 1:1 激光切割/PnP SVG 图纸导出）、Web Audio 合成桌游音效与类 3D 画风。名称、地图与美术均为原创。

- **在线即点即玩（免安装静态试玩版）**：[https://zhangadreedom.github.io/isle-settlers/](https://zhangadreedom.github.io/isle-settlers/)
- 技术栈与架构决策：[`docs/adr/0001-tech-stack.md`](docs/adr/0001-tech-stack.md)
- 规则实现说明：[`docs/rules.md`](docs/rules.md)

## 仓库结构

```
crates/
  isle-core/   规则引擎（Rust，零依赖）：编译期拓扑表、Copy 状态、规则、合法走法
  isle-proto/  按玩家投影的视图（PlayerView）与线上类型；生成前端 TS 类型
  isle-ai/     AI 对手：ISMCTS（困难）、GreedyBot（普通）、随机基线；确定化与评估函数
  isle-sim/    自对弈与引擎基准 CLI
  isle-wasm/   WebAssembly 绑定：浏览器内对局托管（MatchHost / LocalMatch）
  isle-server/ 联机服务器（axum + WebSocket）：房间、邀请链接、断线重连、托管、持久化
web/           Vite + SolidJS + Three.js 前端（src/generated/proto.ts 为生成文件）
docs/          架构决策与规则说明
scripts/       构建脚本
```

## 环境要求

- Rust stable（`rust-toolchain.toml` 会自动安装 `wasm32-unknown-unknown` 目标）
- Node 22+ 与 pnpm 10
- 与 `crates/isle-wasm` 中版本一致的 wasm-bindgen CLI：

```bash
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

## 常用命令

安装前端依赖：

```bash
pnpm install
```

启动前端开发服务器（先构建 WASM）。`/api` 会被代理到 `localhost:8080`：

```bash
pnpm dev
```

另开一个终端启动联机服务器，单机模式不需要它：

```bash
cargo run -p isle-server
```

生产构建，输出到 `web/dist`：

```bash
pnpm build
```

运行全部 Rust 测试：

```bash
cargo test --workspace
```

引擎基准（加权随机 bot 自对弈）：

```bash
cargo run --release -p isle-sim -- --games 40000
```

带每步不变量检查的自对弈（`--players 2-6`，5–6 人使用扩展岛屿）：

```bash
cargo run --release -p isle-sim -- --games 5000 --check
```

```bash
cargo run --release -p isle-sim -- --games 3000 --players 6 --check
```

航海扩展（群岛或迷雾地图，2–4 人）加 `--scenario archipelago` 或 `--scenario fog`，结果里会多出人均登岛奖励、终局船数与翻开的迷雾格数：

```bash
cargo run --release -p isle-sim -- --games 1000 --scenario archipelago --players 4 --bot greedy --check
cargo run --release -p isle-sim -- --games 1000 --scenario fog --players 4 --bot greedy --check
```

确定性指纹：对一批固定种子的对局取哈希，应输出 `b862d3b3842bae2d`。修改引擎时用它确认基础局的行为没有变（已存档的房间和回放依赖这一点）：

```bash
cargo run --release -p isle-ai --example fingerprint
```

AI 强度对比：`--rotate` 每局轮换座位，按 bot 统计胜率并给出 95% 置信区间。`mcts:N/key=value/...` 可以调整搜索参数，比如 `mcts:1000/r=0/c=0.3`，键名见 `MctsConfig::set`：

```bash
cargo run --release -p isle-sim -- --games 400 --rotate --bots mcts,greedy,greedy,greedy
```

修改 Rust 线上类型后重新生成前端 TS 类型（不同步时测试会失败）：

```bash
ISLE_UPDATE_TS=1 cargo test -p isle-proto --features ts --test typescript
```

端到端测试：通过真实界面以人类身份完整打一局。第一次运行前先装好 Chromium，并启动 `pnpm preview`：

```bash
pnpm --filter @isle/web exec playwright install chromium
```

```bash
node web/e2e/play-through.cjs
```

CI 会在每个 PR 和默认分支上自动跑 `web/e2e` 下的脚本：经典、群岛、迷雾各打一整局，再加上场景、联机（开账号）和嵌入版测试，截图保存在该次运行的产物里。没有显卡的机器（比如 CI）画一帧要两秒左右，设置 `E2E_SOFTWARE_GL=1` 后脚本只在截图时才真正绘制 3D 画面，其余逻辑不变。

`E2E_PLAYERS=6` 改为 6 人局（扩展岛屿与特殊建造阶段）。`E2E_SCENARIO=archipelago` 改玩航海群岛：开局优先选海边，在海岸边选择修路还是造船，造船、移船、把海盗移到海上，选金矿资源，并检查至少造过一艘船（联机测试 `online.cjs` 同样支持这个变量，并检查客人在等待房间看到了航海标签）。脚本在终局后还会检查回放：下载回放文件、打开回放、拖动进度条、切换视角、播放，然后从大厅重新载入下载的文件，并从大厅的“本机回放”列表打开这一局。

已结束的本机对局会自动保存在浏览器，最多保留最近 20 局。刷新后可在大厅展开「本机回放」，按人数、赢家、地图种子或日期查找。记录不上传，也不会跨浏览器或站点同步；禁用浏览器存储时仍可在结算页直接观看回放。

测试嵌入版时，把 `E2E_URL` 指向静态托管的 `web/dist-embed`（可放在子路径下），并设置 `E2E_EMBED=1`。脚本会检查联机和回放下载入口未显示，仍会从开局打到结算并验证内置回放。可加 `E2E_AI=困难` 测试困难 AI。

也可以用自带静态服务器的嵌入版专用测试：它把 `web/dist-embed` 挂在子路径 `/sub/` 下，禁用 localStorage 模拟沙箱，用困难 AI 打完一局 2 人局并检查回放；出现页面错误、触发下载、请求越出子路径或文件缺失、出现联机或下载入口、渲染器不是 WebGL2、没有加载 Worker 或 WASM 时判失败（先运行 `pnpm build:embed`，`E2E_AI`、`E2E_PLAYERS` 同上）：

```bash
node web/e2e/embed.cjs
```

在浏览器 URL 后加 `?renderer=webgl` 可以强制使用 WebGL2；加 `?debug` 会暴露测试钩子 `window.__isle`。

只要单机版、不需要服务器时，可以构建一个可放在静态托管或沙箱网页里的版本（资源用相对路径，隐藏联机和下载按钮，固定使用 WebGL2），输出到 `web/dist-embed`。从仓库根目录运行；与 `pnpm build` 一样，Windows（PowerShell/CMD）、Linux 和 macOS 使用同一个命令，不需要 Bash，且会先构建 WASM：

```bash
pnpm build:embed
```

## 联机对战

服务器只有一个二进制，同时提供前端静态文件（默认 `web/dist`）和 `/api/ws` 游戏协议：

```bash
pnpm build
```

```bash
cargo run --release -p isle-server -- --addr 0.0.0.0:8080 --data-dir data
```

浏览器打开 `http://localhost:8080`，选"联机对战 → 创建房间"，把邀请链接发给朋友即可。每局结束后服务器会保存回放，结算界面可以观看、下载回放或复制分享链接（`#/replay/ID`，接口为 `GET /api/replays/{id}`）；本地对局的回放可以下载成文件，之后在大厅"打开回放文件"，或直接从大厅"本机回放"列表打开。服务器参数：

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--addr` | `0.0.0.0:$PORT`（`PORT` 默认 8080） | 监听地址 |
| `--static-dir` | `web/dist`（存在时） | 前端构建产物 |
| `--data-dir` | `$ISLE_DATA_DIR`，否则不持久化 | 房间存档目录，重启后通过重放恢复对局；回放存在其中的 `replays/` 子目录（不设时只在内存里保留最近 256 局） |
| `--bot-delay` | `1.0` | AI 出手间隔的倍率，0 表示立即出手 |
| `--autopilot-secs` | `30` | 玩家掉线多久后由 AI 代打 |
| `--no-accounts` | 有 `--data-dir` 时开启账号 | 关闭账号功能 |
| `--session-days` | `30` | 登录有效天数（1–366） |
| `--placement-games` | `5` | 定级赛局数：打满之前没有段位，也不上排行榜（0–100） |
| `--max-rooms` | `1000` | 全服同时开着的房间数上限 |
| `--rooms-per-ip` | `10` | 每个地址可以连续新建的房间数，用完后每 30 秒恢复 1 个，0 表示不限。快速匹配需要新开房间时也算（IPv6 按 /64 计） |
| `--client-ip-header` | 无 | 放在反向代理后面时，从这个请求头取客户端地址用于登录和建房限流（如 `X-Forwarded-For`，取最后一个地址）。只在代理会覆盖或追加这个头时设置，否则客户端可以伪造 |

每个座位的操作（出牌、交易、改房间设置，不含聊天）先给 60 次，之后每秒恢复 4 次，正常玩碰不到。同一个交易报价只能回应一次：拒绝后不能再改，接受后可以在成交前撤销一次。

### 账号

服务器带 `--data-dir` 时提供可选账号（存在 `accounts.sqlite3` 里，密码用 Argon2id 哈希）。不登录也能玩；登录后：

- 用户名就是你在房间里的名字，座位旁有 ✓ 标记，别人改昵称冒充不了；
- 座位绑定账号，在另一台设备（或清空浏览器后）登录并打开邀请链接，就能回到自己的座位。

用户名为字母、数字、`_`、`-`，不区分大小写，最长 32 位；密码至少 12 个字符。注册、登录和改密码每个地址先给 10 次，之后每 6 秒恢复一次（IPv6 按 /64 计）。接口（请求体和返回值的类型见 `crates/isle-proto/src/account.rs`，前端类型在 `web/src/generated/proto.ts`）：

| 请求 | 说明 |
|---|---|
| `POST /api/accounts` `{username, password}` | 注册并登录，返回 `{account, token, expiresAt}` |
| `POST /api/sessions` `{username, password}` | 登录，返回同上 |
| `GET /api/session` | 当前登录信息，需要 `Authorization: Bearer <token>` |
| `DELETE /api/session` | 退出登录 |
| `DELETE /api/sessions` | 退出所有设备 |
| `POST /api/password` `{currentPassword, newPassword}` | 修改密码，需要登录。所有设备的登录都会失效，返回本机的新登录信息 |

失败时返回 `{error}`，错误码列在 `ApiError` 的注释里。`GET /api/health` 的 `accounts` 字段表示服务器是否开启了账号。

登录后在账号栏点「修改密码」即可改。改密码或退出所有设备后，别的设备要重新登录；已经坐下的那一局仍可凭座位凭证打完。

### 管理命令

服务器没有邮箱找回，忘记密码由开服的人重置。管理命令直接改数据目录，服务器开着也能用，不开放任何网络接口：

```bash
isle-server admin --data-dir data list
```

用 Docker 部署时在容器里运行（数据目录已经配好）：

```bash
docker exec 容器名 isle-server admin list
```

| 命令 | 说明 |
|---|---|
| `list [文字]` | 列出账号，可按名字筛选 |
| `show 名字` | 单个账号和最近 20 局排位（含对局 ID） |
| `ban 名字` / `unban 名字` | 停用账号：立即退出所有设备、不能再登录、不上排行榜。正在打的那一局可以打完，但不计分。停用不影响对方以游客身份或新账号来玩 |
| `rename 旧名 新名` | 改用户名，之后用新名登录。已经开着的房间仍显示旧名 |
| `reset-password 名字` | 换成随机密码并显示一次，所有设备退出登录 |
| `remove-match 对局ID [--yes]` | 删掉一局排位，并按剩下的对局重算所有人的分数 |
| `remove-daily 日期 名字 [--yes]` | 删掉每日挑战里的一条成绩 |

两个删除命令不加 `--yes` 时只显示会删什么；删掉后无法恢复。请用运行服务器的那个系统用户执行，免得留下服务器写不了的文件。

### 排位

创建房间时选「排位」或「休闲」（开局前房主可以改）。排位房间里至少有两名登录玩家时，终局后为这些玩家计算排位分，AI 和游客不计；名次按“赢家第一，其余按分数，同分并列”。结算界面显示每人的分数变化，大厅的「排行榜」页有自己的排位、最近的排位对局（可以直接打开回放）和排行榜。

- 算法是 Weng-Lin 贝叶斯评分（Plackett-Luce 模型，OpenSkill 用的就是它），专为多人自由混战设计，支持并列名次。
- 显示的排位分是保守估计：`1000 + 25 × (μ − 3σ)`。所有人从 1000 起步，打得越多、系统越有把握，分数越可信，运气好的新人也不会一两局就冲到榜首。
- 前 5 局是定级赛，期间分数照常变化，但没有段位，也不上排行榜。
- 段位：青铜（<1100）、白银（1100）、黄金（1250）、铂金（1400）、钻石（1550）、大师（1700+）。

| 请求 | 说明 |
|---|---|
| `GET /api/leaderboard?limit=50&offset=0` | 已定级玩家，按排位分从高到低 |
| `GET /api/players/{username}` | 玩家的排位分、段位、名次和最近 20 局排位对局 |

排位数据和账号存在同一个数据库里；旧版本的数据库在启动时自动升级。管理命令用到的两张表是附加的，数据库版本号没有变，退回 v1.3.0 仍能打开，只是旧版不认停用标记。

也可以用 Docker 部署：

```bash
docker build -t isle-settlers .
```

```bash
docker run -p 8080:8080 -v isle-data:/data isle-settlers
```

联机端到端测试：两个相互隔离的浏览器分别扮演房主和客人，建房、加入、聊天、交易、刷新重连，一直打到终局。服务器开了账号时（带 `--data-dir`），房主还会注册、退出、输错密码、重新登录、刷新后保持登录、修改密码，并用第三个浏览器登录同一账号、从邀请链接回到房主的座位；客人在邀请页注册，两人打一局排位赛，检查房主切换排位/休闲、双方结算时的分数变化，以及大厅排行榜页里的这局对局和它的回放。需要先启动服务器：

```bash
node web/e2e/online.cjs
```

## 当前进度

- [x] P0：规则引擎、基线 bot、自对弈基准、WASM 绑定、3D 棋盘骨架
- [x] P1：浏览器内人机对局（大厅、点击建造、交易、发展卡、弃牌与强盗、动画、观战模式、嵌入单人版 `build:embed`）
- [x] P2：联机对战（WebSocket 服务器、房间与邀请链接、断线重连、掉线托管、聊天、持久化、Docker）
- [x] P3：困难 AI（确定化 + ISMCTS + 评估函数，锦标赛调参；浏览器端跑在 Web Worker 里）
- [x] P4：5–6 人扩展 ✅、回放与本机回放列表 ✅、账号与排位系统 ✅、航海扩展（2–6 人群岛与迷雾探索）✅、城邦与铁卫大型扩展（商品、三系科技与大都会、实体铁卫与黑帆入侵）✅、DIY 变体房规（友好强盗、双人搭档回合、自定义胜利分）✅、AI 主动交易与联机回合倒计时 ✅
- [x] v0.3 体验与 DIY 工坊：Web Audio 零资产合成桌游音效 ✅、3D 港口高对比标识/黑帆战舰/悬停概率探针 ✅、公开房间列表 `/api/rooms` + 踢人换座 + 同房再来一局 + 准备室与移动端未读聊天 ✅、DIY 六边形地图工坊（`IM1` 短码 + 1:1 激光切割/PnP SVG 图纸导出）✅、赛后骰子分布/胜分走势/经济明细 SVG 复盘图表与分剧本规则速查卡 ✅
- [x] v1.0 终章正式版：「渔场与丰年」新扩展（沿海渔场、内陆丰饶湖、5 档海鱼奇策与破旧皮靴）✅、36 张均衡点数牌房规 ✅、1:1 流形闭合 `.stl` 3D 打印磁吸地形块导出 + 晴日/黄昏/星夜三档光影主题 ✅、每日同图挑战赛与 AI 开局选点参谋 ✅、PWA 离线安装支持与 GitHub Actions CI/Docker 全自动流水线 ✅
- [x] v1.1 进阶扩展包：「骆驼商队与黄金河」扩展（绿洲驼商穿村加分与双倍路长、黄金河架桥与首富奖惩）✅、3 分钟交互式新手实战教程 + 色盲高对比几何纹章与全键盘快捷键 ✅、中/英双语实时切换 + 5 种 AI 性格画像（均衡/修路/筑城/铁卫/皇商）✅、全服防作弊 `/api/daily` 每日挑战竞速榜 + `.github/workflows/release.yml` 跨平台自动发版流水线 ✅
- [x] v1.2 远洋任务与智能复盘：「远洋盟约」第七剧本（围剿海盗巢穴、远洋渔运与香料盟约三大任务链 + 轮空补偿金币，2–6 人）✅、一键快速匹配 `/api/matchmake` + 联机 AI 性格按座自选 + 牌桌快捷互动气泡 ✅、WASM 赛后实时胜率波动曲线与 Top 3「胜负手」定位回放教练 ✅
- [x] v1.3 3D 牌桌与新手体验：30 件手工雕刻 3D 棋子/地形/港口模型（meshopt 压包约 2.2 MB）+ 仪式感牌桌道具、3D 骰子与「生态群岛」远景 ✅、「四岛争霸 · 十字海疆」第八剧本 + 实时 3D 地图工坊 ✅、大厅重做（渐进展开、新手引导卡、统一设置面板）+ 1 分钟零基础规则指南与目标分/胜分明细 ✅、全界面中/英双语实时切换 ✅、每日挑战服务端防作弊校验 ✅、GitHub Pages 静态 3D 网页试玩 ✅
- [x] v1.4 联机开服准备：网页修改密码 + 开服者管理命令 `isle-server admin`（重置密码、停用、改名、删成绩）✅、建房限流（`--rooms-per-ip` / `--max-rooms`）与操作频率、交易回应限制 ✅、修复有人接受报价后困难 AI 出错（联机降级、网页单机中断）✅、`BoardRenderer.ts` 拆分为 19 个模块 + 六组浏览器端到端测试进 CI ✅
