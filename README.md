# 用量罗盘 · Usage Compass

> 一个常驻 Windows 桌面的小挂件：把这台电脑上所有 AI 工具的 **Token 消耗 / API 费用 / 使用时长** 摊在一张卡片上。数据全在本地，不需要登录，不上传任何东西。

[![License: MIT](https://img.shields.io/badge/license-MIT-c15f3c.svg)](LICENSE)
[![Windows](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-2f6f5e.svg)](#下载--安装)
[![Electron](https://img.shields.io/badge/Electron-43-b0842f.svg)](package.json)

![桌面效果](docs/screenshots/desktop.webp)

| 仙侠 | 科幻 | 西幻 |
| --- | --- | --- |
| ![仙侠](docs/screenshots/skin-xianxia.webp) | ![科幻](docs/screenshots/skin-scifi.webp) | ![西幻](docs/screenshots/skin-fantasy.webp) |

## 它能做什么

- **一块卡片看全机**：今日 / 本周 / 累计的 token、≈ 花费、调用次数、使用时长，一眼看完。
- **三种时长口径**：使用时间（真有动作）、软件打开时间（进程活着）、AI 学习时间（浏览器/前台窗口里的 AI 内容）。
- **点哪都能下钻**：日期柱、工具占比、模型行、活跃时段、这一小时、AI 学习条目、数据来源、价目胶囊——都能点开看明细。
- **多套皮肤 + 自由外观**：纸感（Claude 风）/ 科幻 / 仙侠 / 西幻；字体、主色、纸面颜色、字号、深浅色随意组合。
- **费用按官方 API 价算**：每 45 分钟核对 DeepSeek 官方价 / OpenRouter / 汇率；调价只影响生效之后的用量，历史不重算。
- **自动发现新工具**：本机装了哪些 AI 工具、哪些有本地 token、哪些只有时间，一眼分清；新目录会被嗅探出来。

## 下载 / 安装

到 [Releases](https://github.com/qingquan3456429656-code/usage-compass/releases) 下载，两种随便挑一个：

| 版本 | 文件 | 适合谁 |
| --- | --- | --- |
| **安装版**（推荐） | `UsageCompass-Setup-1.1.3.exe` | 想装进「开始菜单」、以后能正常卸载 |
| 小条（收起后） | 无外边框、高度按内容自适应，只显示 Token / 花费 / 时长 |
| 便携版 | `UsageCompass-1.1.3-portable.exe` | 不想安装，双击就能用；放 U 盘也能带走 |

安装版：双击 → 选安装位置 → 完成后桌面/开始菜单有「用量罗盘」。卸载在 Windows「应用和功能」里。
便携版：双击直接运行，**不需要装 Node.js 或任何运行库**；想开机自启就把 exe 快捷方式放进 `shell:startup`。

第一次运行 Windows 可能提示「未知发布者」（没有买代码签名证书）——点「更多信息 → 仍要运行」即可。

系统要求：Windows 10 / 11，x64。窗口默认在右上角，托盘有图标，`Alt+Shift+U` 随时显示/隐藏。

## 隐私

- 只读取本机已有的数据：DSH / OpenCode / Codex 的本地账本与会话日志、Trae / Qoder / WorkBuddy 的本地日志、Edge / Chrome 的本地历史数据库。
- 不登录、不上传、不调用任何 AI 接口；挂件本身 **0 token**。
- 联网只有三件事：DeepSeek 官方价目页、OpenRouter 价目、USD→CNY 汇率，全部直连、匿名 GET。
- 所有缓存与设置都在 `%APPDATA%\usage-compass\`，删掉这个目录就等于恢复出厂。

---

## 性能与 GPU（重要）


先纠正一个旧说法：这台机器 **GPU 是正常的**。之前看到「GPU 起不来」是查询方式造成的误判——`app.getGPUInfo('basic')` 只返回占位值（`gl=(gl=none,angle=none)`、所有适配器 inactive、`skia=None`），用 `app.getGPUInfo('complete')` 才能拿到真实信息：`gl=(egl-angle,d3d11)`、NVIDIA RTX 5070 Ti、`skia=GaneshGL`、`DirectComposition=true`；`chrome://gpu` 里 `gpu_compositing`、`video_decode` 也都是 enabled。

真正费 CPU 的不是「没有 GPU」，而是 **透明置顶窗口的合成成本**：每一帧 640×432 视频要缩进 300px 高的横带、叠渐变遮罩、再和桌面做窗口级透明混合。实测 15 秒里 `gpu-process ≈1.6s`、`renderer ≈1.5s`（合计约 20% 单核）。游戏用独占交换链，不和桌面逐帧 alpha 合成，所以「跑 3A 没事」和这里不矛盾。

实测（窗口展开、视频播放，20 秒进程树 CPU）：

| 场景 | CPU |
| --- | --- |
| 视频 + 音乐 | ~4.4s（约 22% 单核） |
| 关「氛围动画」（只剩静态帧） | ~2.3s（约 12%） |
| 纸感皮肤（无视频） | ~2s |

想更省电：`⋯` → 关掉「氛围动画」（保留静帧背景）；或把视频降到更低分辨率/帧率——改 `tools/gen-ambient-art.py` 顶部的 `W,H,FPS,SECS` 重跑即可。

## 氛围动画（预渲染）

- 三个非纸感皮肤各有一段 **8 秒无缝循环**的 H.264：`assets/ambient-{scifi,xianxia,fantasy}.mp4`（640×432@24fps，0.6–1.3MB），画面取自公有领域素材：JWST「宇宙悬崖」星云、《千里江山图》局部、弗里德里希《橡树林中的修道院》（出处见 `assets/CREDITS.md`）。
- 由 `tools/gen-ambient-art.py` 离线合成：按皮肤调色 → 正弦推拉/横移（首尾天然相接）→ 程序化雾带 + 星尘/金尘/余烬 + 暗角 + 胶片颗粒。
- 视频层在卡片顶部（`top:56px; height:300px`）、`z-index:0`，标题栏保持纸面干净，内容在上层；`.ambient-scrim` 负责文字可读性，`.ambient-fade` 渐隐到卡片底色。纸感皮肤不播放视频。
- 同目录 `ambient-{skin}-still.webp` 是静态帧，`⋯` 菜单里关掉「氛围动画」时只显示它。
- 重新生成：`python tools/gen-ambient-art.py scifi xianxia fantasy`（Pillow + ffmpeg，素材放 `%TEMP%\art\`）。

## 粒子浮云

卡片背景里有一层很淡的浮云（6 团柔光）+ 细碎的悬浮微粒，纯 CSS 绘制：用 `steps()` 把每帧位移拆成极慢的分段（60–150 秒走一小段），所以不是逐帧重绘，开销可以忽略（实测挂件整体 20 秒 ≈4.3s CPU，含视频与音效）。

- 四种皮肤各有配色：纸感偏暖白 + 一丝陶土；科幻是青/紫星云；仙侠是玉白 + 淡金尘；西幻是紫雾 + 金色余烬。
- 跟「氛围动画」开关联动：`⋯` 里关掉氛围动画，浮云和视频一起停。
- 浮云在内容下层（`z-index:0`），不挡字、不挡点击。

## 自己的音乐 / 自己的视频

`⋯` 菜单里两个下拉框：

- **背景音乐**：默认「跟随皮肤（内置）」，下面会列出你自己放进 `music` 文件夹的曲子。
  - 点 `＋` 选本机音频（mp3 / m4a / aac / ogg / wav / flac / opus，可多选），会自动**复制**到音乐文件夹，原文件不受影响；
  - 点 `📂` 直接打开音乐文件夹，也可以自己往里拖文件；
  - 选中的曲子会循环播放，换皮肤不会换歌；选「跟随皮肤」则回到内置的三首环境曲。
- **氛围视频**：同理，`＋` 选 mp4 / webm / mov / m4v / mkv，复制到 `videos` 文件夹并立即循环播放（静音、铺在标题下方那条）；`📂` 打开文件夹。

文件位置：`%APPDATA%\usage-compass\data\music\` 和 `...\data\videos\`（在 `⋯` 里也能通过「打开数据文件夹」进到 data）。重名会自动加 `-2`、`-3`，不会覆盖。单个文件上限 160MB，读进内存后以 blob 播放，不占临时文件。选择记在 localStorage，下次启动继续用。

## 背景音乐（本地合成）

- 三个非纸感皮肤各有一段 48 秒循环：`assets/bgm-{scifi,xianxia,fantasy}.m4a`（约 690KB，AAC 112k）。仙侠＝五声音阶拨弦 + drone；科幻＝深空 pad + 脉冲 + 钟声泛音；西幻＝竖琴琶音 + 弦垫 + 远钟。
- 全部由 `tools/gen-ambient-music.py` 用 numpy 合成，没有采样、没有版权问题；末尾 4 秒交叉淡化保证循环无接缝。
- `⋯` 菜单里可开关「背景音乐」（默认开，音量 0.32）。主进程加了 `--autoplay-policy=no-user-gesture-required`，启动就响，不用先点窗口。切皮肤自动换曲，纸感皮肤静音。
- 重新生成：`python tools/gen-ambient-music.py`（numpy + ffmpeg）。

## 现在能读到谁

| 工具 | 本机数据来源 | 说明 |
| --- | --- | --- |
| DeepSeek Harness | `%USERPROFILE%\.dsh\storages\cost-meter\ledger.json` ＋ `%USERPROFILE%\.dsh\sessions\**\session.v4.jsonl.zstd` | token 复用 cost-meter 账本，不重复计费；会话日志是多帧 zstd，循环解压算活跃区间 |
| OpenCode | `%USERPROFILE%\.local\share\opencode\opencode.db`（SQLite） | assistant 消息的 `data.tokens` / `data.model` / `time_created`；按 mtime 增量读 |
| Codex CLI | `%USERPROFILE%\.codex\sessions\**\rollout-*.jsonl` | `token_count` 的 `last_token_usage` 是每轮增量；input 扣掉 cached，不重复算；模型名按事件顺序取自 `thread_settings_applied` / `token_usage_record` / `turn_context`（新版事件类型在顶层 `type`，旧版在 `payload.type`），读不到才标「未知模型」，不再填默认值 |
| Claude Code | `%USERPROFILE%\.claude\projects\**\*.jsonl` | 逐条消息的 `message.usage`，按消息 id 去重 |
| Antigravity | `%USERPROFILE%\.gemini\antigravity\conversations\*.db`（SQLite） | `gen_metadata` 的 protobuf：输入/输出/缓存读 token、模型、执行 id；用 `steps` 里同执行的最大时间戳定日期，活跃区间用 `steps` 的真实时间戳（间隔 >5 分钟才断开） |
| Command Code | `%USERPROFILE%\.commandcode\projects\**\*.jsonl` | 每条带 `usage` 的消息：input 已含缓存读，扣掉后分开计；费用直接按它自己记录的 `costUsd` 折算人民币展示（没有记录的才退回 API 估算） |

**装了但本地不记 token 的**（会列出来，标「不记本地用量」）：Qoder、WorkBuddy、Trae CN、Claude 桌面版、Gemini 桌面版、GitHub Copilot CLI、CodeBuddy、Ollama、OpenCode 桌面版、ChatGPT 桌面版、豆包、Kimi、ComfyUI… 这些把用量记在服务器，本地读不到就是读不到，不瞎估。

- **WorkBuddy**（手机+电脑同步）：本地 `workbuddy.db` 有会话起止时间，按「对话记录」粗算时间；没有 token 字段。
- **Qoder / Trae 的「使用时长」能读到**：Qoder 从 `logs\sessions\**\segments\*.jsonl` 的毫秒时间戳算（日志里的 token 字段实测全是 0）；Trae 本地只剩启动日志，从安装后开始用前台窗口计时，token 一律标「本地未记录」。

## 自动发现新工具

内置两层识别：

1. **名录**：`lib/ai-catalog.js` 收录约 **155 个** AI 软件/平台（ChatGPT、Claude、Gemini、Copilot、DeepSeek、豆包、Kimi、通义、文心、智谱、Cursor、Windsurf、Trae、Qoder、Kiro、Cline、Roo、Continue、Claude Code、Codex、Ollama、LM Studio、ComfyUI、即梦、可灵、剪映、Suno、ElevenLabs、OpenRouter、HuggingFace、硅基流动、火山方舟…），每条带进程名、安装目录、网页域名三个指纹。
2. **目录指纹**：`lib/discovery.js` 的 `KNOWN` 再补 30 条带解析器的工具，负责真正把用量读出来。

识别方式：

- **进程**：前台窗口的进程名命中名录 → 记「AI 软件打开/使用时长」，没 token 就标「本地未记录」。
- **目录**：扫描 `%USERPROFILE%`、`%APPDATA%`、`%LOCALAPPDATA%`、`Programs` 下的安装目录，命中名字就列进「这台电脑上的 AI」。
- **网页**：浏览器历史里命中名录域名（`chatgpt.com`、`claude.ai`、`gemini.google.com`、`kimi.com`…）→ 记 AI 学习时间，并显示平台名。
- 对没写解析器的目录会尝试通用嗅探：在 ≤4MB 的 json/jsonl 里找 usage 对象，认得出来就计入；认不出来只在「认不出的目录」里列名字，不假装统计。
- 想加自己的软件：写 `%APPDATA%\usage-compass\data\watch.json` 的 `{"apps":[{"id":"x","label":"X","match":"x.exe"}]}`，或直接改名录后重启。

## 更新：先下 5 MB，不用重装

安装版启动后会自动检查新版本，优先走**轻量更新**：

- 只替换程序代码、界面和依赖（约 **5 MB**），不动 Electron 运行环境；**后台静默下载**，不打断你；托盘提示「已就绪」，**退出程序时自动换到新版**，下次打开就是新版本；
- 托盘菜单点「检查更新」可手动触发（手动检查会给明确提示）；
- 只有在更新内容涉及运行环境/依赖时，才会退回完整安装包（约 100 MB）；新用户下载的仍是完整安装包。

轻量更新的载荷是 `UsageCompass-<版本>-app.tar.gz` + `payload.json`（都在 Release 里），解压后替换 `resources\app`，旧目录保留到新版本成功启动后再删除；换目录失败会自动回滚到旧版。

## 怎么用

- 开机自动启动（启动文件夹有快捷方式）。手动开：双击桌面「用量罗盘」。
- 拖动标题栏移动；`顶` 切换置顶；`－/＋` 收起展开；`×` 退出。
- **托盘**：任务栏通知区有个罗盘小图标。点一下 = 显示/隐藏；右键菜单还有「展开卡片 / 始终置顶 / 回到右上角 / 刷新数据 / 打开数据文件夹 / 退出」。
- **全局快捷键 `Alt+Shift+U`**：任何窗口在前台都能显示/隐藏挂件。被全屏窗口盖住、拖到屏幕外时，用它或托盘「回到右上角」把人找回来。
- **双击标题栏空白处** = 展开/收起（不用去点小按钮）。小条模式下长按「＋」0.45 秒 = 展开并打开样式菜单。
- **右上角 ⛶ 放大**：窗口从 360 拉宽到 880，右边常驻「整月日历 + 月汇总」，左边照旧是今日/累计/图表；再点一次收回。三档形态并存——小条（－）、标准卡、宽视图，按需选。
- **时长口径切换**：累计大数下面有「使用时间 / 打开时间」开关。使用时间＝有实际动作（发消息、工具调用），间隔 >5 分钟断开；打开时间＝AI 软件进程开着，**同一时刻只算一次**（Trae 和 DSH 同时开 1 小时只记 1 小时，不会记成 2 小时），锁屏或 5 分钟没动不算。切完立刻刷新，只改显示不改数据。分软件列表里每一项是它自己开着的时间，加起来会比「累计打开」大，这是正常的；某个软件的日志缺一段时会退回它自己单开的时长，所以累计不会低于它自己的数字。
- **点数字看明细**：今日 Token / 花费 / 累计时长 / 今日时长 / 本周 点一下都会从底部弹出明细面板——分工具、分软件、分模型、近 7 天对比一次看全，✕ 或点遮罩关掉。
- **几乎每块都能点开**：模型行的任意一行 → 该模型累计/调用/近 14 天；活跃时段柱子 → 那个时段在近 14 天里的分布；「今天的节奏」柱子 → 那个小时用在哪；AI 学习条目 → 标题/来源/停留时长；数据来源里「不记 token」的工具行 → 它为什么没有 token；右下角「价目」胶囊 → 价目簿与峰谷规则。
- **说明和备注默认收起**：右上角 ⋯ 里勾「显示说明文字」才出现口径说明，平时不占地方。
- **右上角 ⋯ 布局**：想清静就关掉不需要的块（工具占比 / 近14天 / 活跃时段 / 节奏 / AI 学习 / 模型 / 工具列表），「精简」一键只剩核心；选择记在本地，下次打开保持。
- **导出**：宽视图右侧有「导出本月 CSV / 导出 Markdown / 导出全部历史 CSV」；文件落在桌面 \`用量罗盘导出\\\` 文件夹，导出后会直接帮你打开文件位置。CSV 每行一天（token、各项明细、费用、调用、时长、AI 学习、工具拆分），Markdown 是给人看的月报。
- **右下角斜纹手柄**按住左右拖 → 调窗口宽度（320–560px，双击回 360px）。内容比窗口高时整页可滚动。
- **累计 Token / 累计花费 / 累计时长**三栏常驻在今日数字下方，不随视图变化（按工具筛选时显示那个工具的累计）。
- **📅 日历**：点右上角日历按钮，从**装机日 2026-10-08** 排到今天；有记录的日子带蓝点，点任意一天看当天明细，可翻月，Esc 关闭，看久了点「回到今天」。
- **点日期柱** → 看那一天的全部明细；**点工具名或数据源里的已接入行** → 只看这一类；顶部「回到今天」复位。
- 「近 14 天」「今天的节奏」都跟随当前选择：选了某天就显示那天的，选了某工具就只算那个工具。
- **模型列表、工具列表**内容多了各自内部滚动（滚轮可用），不再截断。
- 数据每 15 秒刷新一次（采集器间隔），右下角显示更新时间；旁边「价目 hh:mm」是最近一次核对官方价的时间，悬停能看峰谷规则和最近的调价。
- **软件打开时长**：每 60 秒抓一次进程列表，AI 软件（Trae / Qoder / WorkBuddy / Cursor / ComfyUI / Ollama / LM Studio / Cherry Studio / Chatbox / CodeBuddy…）只要进程开着就累加，电脑锁屏或 5 分钟没人动不算；这是「开着的时间」，和「前台在用」是两回事。
- **自己加软件**：在 `%APPDATA%\usage-compass\data\watch.json` 写一行就会开始监控，不用改代码：
  ```json
  { "apps": [ { "id": "workbuddy", "label": "WorkBuddy", "match": "workbuddy" } ] }
  ```
  `match` 是进程名（不带 .exe，不区分大小写，可以是正则）。存盘后 60 秒内生效。
- **AI 学习**：挂件会每 60 秒看一眼前台窗口标题，遇到 AI 相关的内容（B 站 AI 视频、AI 公众号、ComfyUI、AIGC 绘图/视频工具…）就累加时长；点「AI 学习」里的条目可以看标题和时间。

## 界面：Claude 风

- 默认是「纸感」浅色：米白底、陶土橙强调色、衬线大数字（Iowan / Palatino / Georgia，中文回退宋体），细节用 1px 细线和很轻的纸感阴影。右上角 ⋯ →「外观」可切**深色**，选择记在本地，下次启动直接生效（页面加载前就应用，不会先闪一下白）。
- **动效**：卡片入场、分区逐块淡入、按钮悬停上浮、按压回弹、柱子长高、数值变化时轻轻跳一下、底部明细面板从下往上滑、日历/菜单弹出缩放；指针在卡片上移动会带一团很淡的暖光（深色下更明显）。
- **音效（不用音频文件，WebAudio 现场合成）**：水滴式空灵音——正弦上滑 + 一点高频“溅” + 短混响，点击按钮/日期柱/图例/日历格子是不同的清脆音高，打开明细、关闭面板、切换主题各有自己的音型；⋯ 里「交互音效」可关，也会记住。另有翻月、选日期、切皮肤、导出、悬停几种更细的音型。
- 系统开了「减少动态效果」时，动画自动降级，不影响使用。
- 布局开关、说明文字、口径开关都在右上角 ⋯ 里；所有选择都存在本机 localStorage，不联网。

## 字体与主色（可与任何皮肤组合）

`⋯` 菜单 →「字体」：默认（跟随皮肤）/ 衬线（Palatino·Georgia·宋体）/ 等宽（Cascadia·Consolas）/ 楷体（KaiTi·STKaiti）。换字体只改 `--sans`/`--serif` 两个变量，数字、标题、正文一起变，四种皮肤都能用。

同一菜单 →「字体」下方还有一行**自定义字体**：输入任意本机已装字体名（例如「微软雅黑」「霞鹜文楷」）点「应用」即可，找不到就回退到系统字体。存 `dsh-usage-hud:fontname`。

同一菜单 →「主色」：默认（跟随皮肤）/ 陶土 / 玉青 / 雾紫 / 鎏金 / 湖蓝 / 绯红，外加一个取色器可自定义任意 hex。主色只覆盖 `--accent` 系变量（强调色、进度条、今日柱、开关），背景和氛围图不动，所以换色不会破坏画面层次。

- 字体和主色是两条正交的轴，能和皮肤、深浅色任意组合（例如「仙侠 + 等宽 + 湖蓝」）。
- 纸面本身也能改：纸感皮肤下「底色」行末尾有取色器，挑任意颜色会把纸面/卡片/内嵌块一起按比例染色（`dsh-usage-hud:papercolor`）；点任一预设色会清掉自定义纸面。
- 选择存 localStorage：`dsh-usage-hud:font`、`dsh-usage-hud:tint`、`dsh-usage-hud:tintcolor`，`<head>` 里在任何 CSS 之前套用，重启不闪。
- 深色皮肤下建议选中低饱和的玉青 / 雾紫 / 鎏金，高饱和的绯红只在浅色纸感下更稳。

### 字号

`⋯` →「字号」四档：小（0.9）/ 标准（1.0）/ 大（1.08）/ 特大（1.16）。用的是 Electron 的页面缩放，不是改 CSS 字号，所以布局、图表、间距等比放大，窗口高度会自动补偿（1.16 时窗口 CSS 高度还会变大，保证内容不被切）。选择存在 `window-state.json` 的 `zoom` 字段里，重启保持。

### 纸感专属底色

`⋯` →「底色 · 纸感专属」：自动 / 冷灰 / 灰绿 / 豆沙。只对「纸感」皮肤生效（浅色和深色各有一套配色），用来调纸面的冷暖，不动强调色和氛围图。其它皮肤不受影响；存 `dsh-usage-hud:tone`。

### 小条模式的长按快捷

收起成小条后，头部只剩「＋ / ×」。**长按「＋」约 0.55 秒**：先展开，再自动打开右上角 `⋯` 的样式菜单，不用再点两下（普通点击仍然只是展开）。

## 风格：纸感 / 科幻 / 仙侠 / 西幻

右上角 ⋯ →「风格」四选一，选完立刻换肤并记住，下次启动直接生效：

| 风格 | 气质 | 装饰（不挡数据） |
| --- | --- | --- |
| 纸感（默认） | 米白纸面、陶土橙、衬线数字 | 无；可再切深浅色 |
| 科幻 | 深空蓝黑、青色霓虹、金色数字，**毛玻璃虚化** | 透视网格 + 右上同心圆轨道；粒子青紫上浮，偶尔划过一道流光 |
| 仙侠 | 米纸 + 玉青 + 金，半透明 | 远山剪影 + 月轮；金玉粒子缓慢上浮摆动 |
| 西幻 | 深紫夜空 + 古金，半透明 | 城堡剪影 + 星野；静态星星明暗闪烁 |

- 装饰全部画在卡片最底层（`z-index:0`，`pointer-events:none`），文字和图表始终在上层。
- **动效不做实时渲染**：背景是离线烘好的 8 秒 H.264 循环（公有领域画作/星云），播放时由系统视频解码器逐帧贴到透明窗口顶部；页面里只剩几个 `transform/opacity` 小层动画，用 `steps()` 分帧推进，不逐帧重画。
- 实测（展开 360×972、仙侠皮肤，视频+音乐在播）：20 秒总 CPU ≈4.4 秒（约 22% 单核），其中视频约 2 秒、音频可忽略；关掉「氛围动画」后回落到 ≈2.3 秒。渲染进程内存 ~354MB（视频缓冲）。
- 想换画面：准备好 3:2 的静图放 `%TEMP%\art\`，跑 `tools/gen-ambient-art.py`；想换曲子改 `tools/gen-ambient-music.py` 里的音阶/和弦再跑。
- 非「纸感」风格下不再显示深浅色切换（风格自带明暗），切回纸感后原来的深浅设置仍然生效。
- 系统开启「减少动态效果」时粒子只画一帧，不做动画。

## 指标口径

- **Token**：输入 + 输出 + 缓存读 + 缓存写 + 推理，全部算“消耗量”。
- **金额**：`≈¥` = 当天用量 × **当天生效的官方单价**（`data/prices.json` 里的价目簿，人民币，汇率自动更新，当前 1 美元 ≈ ¥6.683）。DeepSeek 有峰谷价（UTC 周一至周五 01:00–04:00、06:00–10:00 高峰翻倍，其余半价，中国法定节假日全天按非高峰），按每天真实落在高峰的 token 比例折算；账本里记录的「实际扣费」只在悬停提示里作参考。
- **使用时长**：不是“窗口开着多久”，而是**真正在干活的时间**——把每个会话的活跃事件按“间隔超过 5 分钟就断开”合成区间；同一工具内先并集，跨工具再并集，最后按天切，所以并发会话不会重复计时。单工具的当天时长按它占当天 token 的比例分摊。
- **AI 学习时长**：只统计**前台**窗口标题里出现 AI 相关字眼的时间（视频、公众号、AIGC 工具都算）；每 60 秒采样一次，连续同一窗口按秒累加；空闲超过 3 分钟不算；**不截图**，只把标题、秒数、次数写进 `data/learning.json`。
- **AI 软件前台时长**：只要前台窗口是这个 AI 软件的进程就算（Trae CN / Qoder CN / WorkBuddy / Cursor / LM Studio / Ollama …）。
- **软件打开时长**：进程开着就算，60 秒累加一次；休眠、锁屏、5 分钟没动电脑不算。历史部分由各软件自己的日志补录（见下），补不了的只能从上线后开始算。
- **打开时间补录（2026-11-27 起）**：
- **2026-11-29 修正**：以前把每个软件的打开时长直接相加，几个软件叠着开会出现「一天 33 小时」；现在改成按时间区间求并集（同一时刻只算一次），并在数据里保留每个软件的原始区间。Ollama、AI 桌面版这类没有历史日志的软件，从这次更新起才计入打开时间。
  - Trae：读 `%APPDATA%\Trae CN\logs\<启动时间>\main.log` 里的时间戳，相邻超过 5 分钟算断开；
  - Qoder：读 `.qoder-cn\logs\sessions\...\segments\*.jsonl` 的 `ts`；
  - WorkBuddy：读 `workbuddy.db` 的会话起止（手机上的对话也在里面）；
  - DeepSeek Harness：没有窗口日志，用**会话活跃区间**当「打开」的下限（开着会话就一定开着软件），标「≈」；
  - 其它软件（Cursor / Ollama / Cherry Studio…）本地没有可靠的开关记录，从现在开始实时记，不补历史，也不编数。
- **对话记录时长**（WorkBuddy）：读 `workbuddy.db` 的会话起止时间推算；跨 4 小时的会话只算开头和结尾各 15 分钟（避免把几天都算成在使用）。正文在云端，所以标「粗算」。
- **历史范围**：从**装机日 2026-10-08**（注册表 `InstallDate`）排到今天。功能上线之前漏掉的时间已一次性补录：Qoder 日志 116 分钟、Edge/Chrome 历史里 AI 相关访问 1143 分钟、WorkBuddy 对话 172 分钟、**Trae 打开时间 1955 分钟**（32.6 小时）；打开时间合计约 **124 小时**（含 DSH 会话下限）。Trae/Qoder 本地没有 token 数，用量只能按时间看。

## 手动补录云端账号（手机端 / 网页版）

WorkBuddy、Qoder、Trae 这些工具的**手机端、网页版**用量只存在它们自己的云端，本机日志里没有。挂件能读到多少写多少，读不到的不编——想把它算进来，点挂件右上角 `⋯` → **手动补录（手机 / 云端）**，选工具、填积分或分钟、点保存即可；也可以直接编辑 `%APPDATA%\usage-compass\data\manual.json`：

```json
{
  "workbuddy": { "credits": 1200, "note": "手机端 11 月" },
  "qoder": { "seconds": 3600, "note": "网页版" }
}
```

- `credits`：积分；`seconds`：时长（秒）；`note`：界面里显示的说明；`cnyPerCredit`：想自定义单价时填。
- 这笔会加进累计积分/累计费用/累计时长，并在「数据来源 → 手动补录」里列出来；不写就不会出现。
- 为什么不能自动：桌面上这些客户端只在发送请求时向服务器要用量，**不把手机端的用量落盘**；Trae/Qoder 连单次积分都不入库，只剩时间戳。

## 积分：按官方套餐折算成钱

有些工具不按 token 计费，而是扣「积分」（WorkBuddy / CodeBuddy 这类）。挂件会读本地能拿到的积分，再按官方套餐折算：

- 数据来源：WorkBuddy 的 `workbuddy.db` → `session_usage.credit_json`（每次请求的积分），按会话最后活动日归到那一天；本机 6 个会话共 **158.99 积分**。
- 折算规则：标准版 ¥99 / 2,000 积分 → **≈¥0.0495/积分**（套餐可在 `data/plans.json` 里改）。

  ```json
  { "workbuddy": { "plan": "标准版", "cny": 99, "credits": 2000 } }
  ```

- 界面上：累计花费会写「含积分 159 ≈¥7.87」；「这台电脑上的 AI」里 WorkBuddy 一行显示「积分 159 · ≈¥7.87」；悬停能看到「API 估算 + 积分折算」的拆分。
- Qoder / Trae 本地没有积分字段（在云端），只能统计时长，界面标「只有时长 · 不记 token」。
- 积分和 API 标价分开写、最后相加：**API 标价**按 token×官方单价，**积分折算**按套餐单价。

## 价目：跟官方保持一致，只影响调价之后的用量

价目簿在 `lib/pricebook.js`，存到 `data/prices.json`（`version: 2`），里面每个模型是一条 `history`：

```json
{ "from": "2026-10-01", "base": { "input": 0.15, "cacheRead": 0.003, "output": 0.6 },
  "peak": { "input": 0.3, "cacheRead": 0.006, "output": 1.2 }, "source": "DeepSeek 官方" }
```

- 算某一天的金额时，取 `from <= 那天` 的最后一条 —— 所以调价后历史天数不会被重算，新用量按新价。
- 每次核对：价格没变只更新核对时间；变了就追加一条「从今天起」的历史，并在右下角「价目」的悬停提示里列出最近几次调价。
- 数据来源：DeepSeek 官方价目页（USD/百万 token，含峰谷）→ OpenRouter（补非 DeepSeek 模型）→ `open.er-api.com`（USD→CNY 汇率）。全部直连，不走代理。
- 核对失败不会把已有价目弄坏：沿用上一次的价，界面显示「价目 离线/缓存」。
- 测试脚本在 `C:\Users\34564\AppData\Local\Temp\price-test.cjs`，可验证「涨价只影响之后」和峰谷 2 倍关系。

## 文件

- 程序：本仓库目录
  - `main.js` 窗口/托盘/自启/窗口状态；`preload.js` 桥；`aggregator.js` 采集器；`renderer/index.html` 界面（单文件，无前端构建）
  - `lib/pricebook.js` 价目簿（官方价 + 生效日期 + 峰谷 + 汇率自动核对）；`lib/credits.js` 积分套餐折算（WorkBuddy/CodeBuddy 的积分→人民币，可用 `data/plans.json` 覆盖）；`lib/discovery.js` 工具指纹与通用嗅探；`lib/learning.js` + `lib/foreground.ps1` AI 学习识别（前台窗口标题关键词语义，含 AI 软件进程计时）；`lib/history.js` 浏览器历史补录（Edge/Chrome，需先复制 DB 再读）；`lib/qoderlog.js` Qoder 会话日志时间线；`lib/install.js` 取 Windows 装机日。旧的 `lib/pricing.js` 已停用，保留只为兼容老缓存。
  - `assets/ambient-{scifi,xianxia,fantasy}.mp4` 预渲染氛围视频 + `-still.webp` 静态帧 + `bgm-*.m4a` 背景音乐；`assets/CREDITS.md` 素材出处；`tools/gen-ambient-art.py`、`tools/gen-ambient-music.py` 生成脚本
- 运行时数据：`%APPDATA%\usage-compass\`
  - `data/snapshot.json` 最新快照（挂件读它）
  - `data/prices.json` 当前价目簿（每个模型带生效历史）
  - `data/plans.json`（可选）积分套餐自定义，如 `{"workbuddy":{"plan":"标准版","cny":99,"credits":2000}}`
  - `data/dsh-spans.json`、`data/codex-cache.json`、`data/discovery.json` 增量缓存
  - `data/learning.json` AI 学习记录（按天：秒数 + 每条窗口标题的次数/最后时间 + AI 软件前台时长 + 软件打开时长 + 对话记录推算）
  - `data/watch.json`（可选）自己追加要监控的软件进程
  - `data/qoder-cache.json` Qoder 日志增量缓存（避免每次重读 6.6MB）
  - `window-state.json` 窗口位置/高度/置顶/收起
  - `lifecycle.log` 启动与退出日志（排错看这里）

## 排错

- 窗口不见了：删 `window-state.json` 再启动，回到右上角默认位置。
- 数字不更新：看 `lifecycle.log` 里有没有 `aggregator exit`（采集进程退出后主进程 3 秒会重启它）。
- 某个工具一直「不记本地用量」：说明它确实没把 token 写到本地；确认后可把它的目录加进 `lib/discovery.js` 的已知指纹，让它至少在列表里显示正确名字。
- 彻底关：任务管理器结束 `electron.exe`（限定 `usage-compass` 路径），或删启动文件夹快捷方式。

## 自己构建

```bash
# 需要 Node.js 20+（只在开发/打包时需要，最终用户不需要）
npm install
npm start                 # 本地运行
npm run dist              # 生成 dist/UsageCompass-1.1.3-portable.exe
```

说明：

- 打包用 `electron-builder`。国内网络如果卡在下载 Electron / NSIS，可先设置镜像：

  ```bash
  set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
  ```

- 界面是单文件 `renderer/index.html`（原生 DOM + CSS，无前端构建），改完直接刷新窗口即可。
- 采集器 `aggregator.js` 用 Electron 自带的 Node 运行（`ELECTRON_RUN_AS_NODE=1`），所以打包后不依赖用户机器上的 Node。
- 图标：`build/icon.ico`（由 `build/icon.png` 多尺寸导出）。

## 目录结构

```
usage-compass/
├─ main.js              # 主进程：窗口 / 托盘 / 快捷键 / 采集器守护 / 导出
├─ preload.js           # contextBridge：snapshot、窗口控制、媒体接口
├─ aggregator.js        # 采集器：账本 + 会话日志 + OpenCode/Codex/Trae/Qoder/WorkBuddy + 浏览器历史
├─ renderer/index.html  # 界面（单文件，无构建）
├─ lib/                 # pricebook / discovery / learning / history / applog / qoderlog / workbuddy / install
├─ assets/              # 预渲染氛围视频、静态帧、BGM、托盘图标、素材出处
├─ build/               # 应用图标（打包用）
├─ tools/               # 离线生成氛围视频 / BGM 的脚本（开发用）
└─ docs/screenshots/     # README 截图
```

## 许可证

[MIT](LICENSE)。

氛围动画素材来自公有领域：《千里江山图》（Wikimedia Commons）、JWST「宇宙悬崖」星云（NASA/ESA/CSA）、弗里德里希《橡树林中的修道院》（Google Art Project）；音乐由脚本本地合成。详见 `assets/CREDITS.md`。
