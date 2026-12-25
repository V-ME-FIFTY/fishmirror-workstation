# 鱼镜 FishMirror (`V-ME-FIFTY/fishmirror-workstation`)

AI 长篇小说双轨批产工作站：集成了**轨道 A（七猫全勤全自动批产工厂）**、**轨道 B（番茄精品号人机协作与 TTS/签约体检台）**、三栏长篇写作台与 AI 视频分镜工坊，支持网页 / 本地批产引擎 / PC 桌面版 (.exe) / 安卓手机版 (.apk)。

## 快速启动本地双轨批产引擎（推荐，零依赖秒启）

需要 **Node.js 22.5+ / 26+**（直接使用内置 `node:sqlite` 与原生 `fetch`，无需安装第三方依赖）：

```bash
npm run start:engine
```

启动后浏览器打开 `http://127.0.0.1:3777`，切到顶部 **「双轨工厂」** 即可使用多书 SQLite 库、后台连续批产队列、结构化状态账本（`world_state.json`）、4 道自动质检门禁与全勤排期看板。

### 默认模型网关配置

- 默认接入 **本地 Antigravity 网关**（`http://127.0.0.1:8080/v1/chat/completions`，免密 OpenAI 兼容接口）。
- 支持按阶段分级路由（`strong` 开书/精修、`body` 批产正文、`fast` 摘要/状态账本与质检），也可随时在页面或环境变量切换 **DeepSeek / Gemini / OpenAI 兼容接口**：
  - `FISHMIRROR_PORT`（默认 `3777`）
  - `FISHMIRROR_GATEWAY_URL`（默认 `http://127.0.0.1:8080/v1/chat/completions`）
  - `FISHMIRROR_API_KEYS`（逗号分隔，多 Key 自动轮询；本地免密网关可留空）
  - `FISHMIRROR_MODEL_STRONG` / `FISHMIRROR_MODEL_BODY` / `FISHMIRROR_MODEL_FAST`
  - `FISHMIRROR_MOCK_LLM=1`（开启离线确定性模拟引擎，便于零成本跑通全链路测试）

## 双轨核心工作流

1. **轨道 A（七猫全勤全自动）**
   - 一键开书（角色卡 + 世界观 + 100 章卷纲 + 前 30 章四幕细纲 + 开篇章节）
   - 后台队列连续批产 1~50 章，每章自动更新 `world_state.json`
   - **18 万字收尾锁**：全书净字数达到 18 万字自动切入 `ending_arc` 模式，收束全部未回收伏笔，21~23 万字完整完本防烂尾
   - 4 道自动质检（去 Markdown 与 2150~2600 净字数、AI 套话密度 + 8-gram 查重、敏感词预审、LLM Critic 剧情体检），不达标自动带缺陷重写（最多 2 次）
   - 14 天存稿池与全勤日历（<7 天标红报警，月请假上限 1 天）
2. **轨道 B（番茄精品号人机精修）**
   - 作者主导选题与样章笔风，AI 提供 3 套差异化细纲 + 可控局部扩写（绝不自动发布）
   - 严苛 AI 味门禁（≤1 次/千字）+ **TTS 听书友好体检**（针对番茄听书+阅读收益门槛）
   - 2 万 / 5 万 / 8 万字签约节点与第 20~25 章首测高潮体检（内部 ≥85 分才建议申签）

## 定时草稿箱排期发布脚本

先在「双轨工厂」生成排期计划 `data/exports/<bookId>/schedule-plan.json`，然后：

```bash
# 先干跑校验每章净字数与排期表
node scripts/schedule-publish.mjs --plan data/exports/<bookId>/schedule-plan.json --dry-run

# 实际启动持久化浏览器 Profile 填入定时草稿箱（需本机安装 playwright）
node scripts/schedule-publish.mjs --plan data/exports/<bookId>/schedule-plan.json
```

七猫与番茄分别使用独立持久化浏览器目录 `data/profiles/qimao` 与 `data/profiles/fanqie`，互不串号。

## 测试与多端打包

- **运行自动化测试**：`npm test`
- **同步网页入口**：`npm run sync:www`（将 `www/index.txt` 同步至 `www/index.html`）
- **云端自动编译**：推送到 `main` 分支后，在 GitHub Actions 下载 `fishmirror-windows-exe` 与 `fishmirror-android-apk`
- **本地 PC 编译**：`npm install && npm run build:win`（或 `npm run build:mac`）
- **本地 Android 编译**：`npm install && npx cap add android && npm run cap:sync && cd android && ./gradlew assembleDebug`
