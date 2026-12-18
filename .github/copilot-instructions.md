# Isle Settlers 项目级协作指令

## 项目架构概览

- `crates/isle-core`：Rust 核心桌游规则状态机与 AI（支持经典、5–6 人扩展、航海、城邦与铁卫、商队与桥梁、渔场与丰年、远洋盟约等剧本），游戏业务规则见 `docs/rules.md`。
- `crates/isle-server` / `crates/isle-wasm`：联机服务端与前端本地/推演共用的 WASM 引擎。
- `web/`：SolidJS + Three.js（WebGPU 优先，`?renderer=webgl` WebGL2 回退，以及 `pnpm build:embed` 单文件离线包）3D 棋盘客户端，核心渲染器位于 `web/src/board/BoardRenderer.ts` 与 `web/src/board/models.ts`。

## Blender 3D 微雕建模与 GLB 管线规则（必读）

凡涉及 Blender 3D 棋子、六边形地形、海港、扩展道具建模、动画设计、材质精修、超清微距渲染或 `pieces.glb` / `tiles.glb` 压包接入任务时，**动手前必须先完整阅读并严格遵守以下两份规范**：

1. **本项目 3D 规格与历史审阅复盘**：`docs/blender-3d-rules.md`（含 `01–26` 全部用户修改意见复盘、六边形 `R=0.97` 与 `r < 0.255` 数字牌净空、`Slot 0 = Mat_Piece_Tintable` 玩家染色、`COLOR_0`/UV 顶点色烘焙、`glow`/`coolglow`/`veil` 分层及 `<= 2.5 MB` 压包要求）。
2. **跨项目通用 Blender 微雕技能**：`C:/Users/zhang/.agents/skills/blender-3d-miniature/SKILL.md`（若在当前环境中可见，直接按其八大铁律执行：拒绝几何拼接与光秃平板、有机生物单一连续流形网格与解剖细节、自然山体连续凹麓破框融合、严禁石膏白膜感并采用多层冷暖金属或环氧树脂碎浪海面、全帧 BVH 零穿模与真实出入水/抛物线瀑布物理、霸气船首像与多尾浮雕战旗、活物空间奔跑 vs 固定灯塔 `0°` 稳固旋转光束、无降噪 `BLENDER_EEVEE` `2560×1920` 正反微距图 + `1600×1200 @ 24fps` 循环 MP4 审阅流）。

关键工程约束：
- 并行子会话一律使用 `"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" --background` 无头模式，严禁争抢用户交互中的 GUI Blender MCP 端口（`localhost:9876`）。
- Blender Python 构建脚本必须按职责拆分为 `< 180` 行的独立模块文件，避免单轮超长输出触发模型流超时。
- 修改前端渲染或模型包后，必须同时验证 `pnpm build` 与 `pnpm build:embed` 通过。
