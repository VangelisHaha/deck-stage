---
name: deck-html
description: 写技术分享演示稿与 3D 交互教材，用 DeckStage 放映。用户说“做一份演示稿/PPT/课件”“做一份 3D 教材/三维可视化讲义”“搭个分享稿”“新建 slides”“加一页”“改台词”“拆分大稿子”“加动画/动效/3D 模型”“页面要调本机接口/发消息按钮”“导出 PPTX/ZIP”“演讲者视图”“体检一下这份稿子”“check deck”“用 DeckStage 放映”时使用。稿子只写内容（页面、台词、样式、声明式 data-3d 场景），放映内核（双屏同步、3D 教材引擎、台词计时、素材装载、灯箱、动效、离线导出）由 DeckStage 提供。
---

# deck-html

写一份达到**发布会水准的技术演示稿**或**出版级 3D 交互教材**。**稿子只写内容，放映与离线 3D 引擎由 DeckStage 提供。**

无构建、无 npm、不依赖外网 CDN。一份稿子就是一个目录：

```
<稿子目录>/
├── index.html        页面：这份稿子的样式 + 全部 <section class="slide">
├── notes.js          台词（与每页 data-t 一一对应）
├── deck.config.js    可选：台阶条、背景光斑、导出元信息、渐变文字降级
└── assets/           图片素材
```

`index.html` 固定引用两行内核，其余全是内容（若页面包含 `data-3d="..."` 三维区块，内核会自动按需加载离线 `/_deckstage/deck-3d.js` 与 `lib/three.min.js`）：

```html
<link rel="stylesheet" href="/_deckstage/deck.css">   <!-- head 里，在稿子自己的样式之前 -->
...
<script src="notes.js"></script>
<script src="/_deckstage/deck.js"></script>           <!-- body 末尾，在稿子自己的脚本之前 -->
```

`/_deckstage/` 由 DeckStage 的内置服务提供，所以稿子要用 DeckStage 放映（双击 `index.html` 打不开）。要发给没装 DeckStage 的人，在稿库里「导出 ZIP」，包里会自动附带能直接双击用浏览器离线打开的版本（含 3D 引擎）。

## 能力清单

这个 skill 不只是“生成几页 HTML”，而是把演示稿与教材写成一套可操控的现场体验：

- **放映骨架**：固定 1600×900 等比画布、双屏、演讲者控台、台词计时、拼音目录、10 款投屏光标、黑屏、手机遥控、平板 HDMI 双屏。
- **离线 3D 交互教材与空间引擎（核心亮点）**：内置 8 类零配置三维场景（`kinematics` 物理抛体与矢量分解 + 联动切线/积分曲线、`vectors` 线代空间基与外积张成、`surface` 损失曲面与负梯度轨迹/波动场、`architecture` 系统架构分层爆炸图、`orbit` 核心生态与分子轨道、`morph` 粒子流形变形、`globe` 跨区点阵地球飞线、`bars3d` 立体柱状图），并支持 `Deck3D.register` 自定义三维教具。外层加 `data-sync` 即可实现演讲者拖拽旋转、拆解、滑杆调参与观众屏/访客端毫秒级同步。详见 `references/3d-textbook.md`。
- **高定视觉组件**：精细高光卡片、Bento 网格、`.tb-split` 教材双栏、`.tb-eq` 衬线公式块、`.tb-data` 等宽实验表、流程图、内联 SVG、图片灯箱。
- **动效编排**：逐条入场（`data-seq`）、左滑、缩放、逐字打字（`data-type`）、数字滚动（`data-count`），以及 `deck:slide` 专属动效。
- **页面交互与访客互动**：选项卡、折叠面板、模拟终端、内嵌网页（`iframe` 自动同步点击/输入/滚动）以及 `data-interaction` 扫码现场投票、评分、提问。
- **交付**：严格体检脚本、稿库高清缩略图预览（含 3D 静态关键帧）、自包含离线 ZIP、高清 PPTX。

推荐先运行 `scripts/deckstage capabilities` 或 `scripts/deckstage 3d` 查看能力，再决定页面编排。

## 视觉主题与写作风格预设

### 五套高定视觉主题（告别廉价 AI 灰框）

新建稿子时，根据场景与教室光线选择（或组合）以下视觉预设：

| 预设名 | 视觉特征 | 适用场景 |
|---|---|---|
| **Studio Obsidian（黑曜发布会，默认）** | 深邃微光黑 `#0D0F14` + 电光蓝 `#5B8CFF` / 信号橙 `#FF5526` + 顶部微高光毛玻璃卡 | 技术发布会、架构分享、产品路演、暗光会议室 |
| **Atlas Paper（纸感立体教材）** | 暖白纸张 `#F8F7F3` + 炭墨正文 + 钴蓝 `#2563EB` / 朱砂红 `#E11D48` 矢量（可直接加 `.slide.theme-paper`） | 数学/物理/算法带教教材、原理推导、日间明亮教室 |
| **Nebula Spatial（深空流形）** | 星云夜色 `#070B14` + 青碧 `#3FD9A8` + 珊瑚橙 `#FF7A59` + `morph`/`globe` 粒子场 | AI 大模型、数据流演进、前沿技术展望 |
| **Editorial Ink（学术刊物）** | 宣纸米白 `#F4F1EA` + 靛青衬线标题 + 精细分割线 | 工程复盘报告、研究综述、季度经营分析 |
| **Emerald Lab（量化实验室）** | 深林炭黑 `#091110` + 薄荷绿 `#34D399` + 琥珀黄 `#FBBF24` | 性能压测、金融量化建模、可观测性指标汇报 |

### 写作口吻预设

- **技术发布会**：结论先行（Action Title）、短句、强视觉锚点、少解释，多用立体架构图与核心指标。
- **交互式教材 / 带教课**：概念定义 → 数学/工程公式（`.tb-eq`） → 可调参 3D 实验台（`.tb-split` + `data-3d`） → 边界对照表（`.tb-data`）。
- **现场工作坊**：每隔几页安排参数实验、投票或提问，台词写清讲者演示动作（如 `> 拖动夹角 θ 滑杆到 90°`）。
- **产品故事 / 工程复盘 / 妮蔻分身 / 自定义**：默认跟随参考稿风格，并在稿子 `AGENTS.md` 记录一句风格决策。

## 审美红线（必须遵守，严禁产出丑稿）

1. **标题必须是结论句（Action Title）**：每页 `h2.t` 用一句话写出这页的核心判断（≤ 18 字为佳，如「异步批处理将 P99 延迟压降了 62%」），严禁只写「系统背景」「方案对比」这类无信息量标签。
2. **版式节奏必须交替（Vary the Rhythm）**：**严禁连续 3 页使用「三等分均布卡片 + 底部口号条」**。必须在主次 Bento 网格、`.tb-split` 左文右 3D 教材、大数字指标墙、对比表格、流程图之间有节奏切换。
3. **咨询级单焦点高亮（One Highlight Rule）**：一页的并列卡片或柱状图中，**只给最关键的 1 项加 `.hot` 或 `"highlight": true`**，其余保持克制中性色，绝不搞五颜六色的彩虹卡片。
4. **图文与 3D 绝不打架**：文字不能横跨在复杂的 3D 网格或线条之上；重型 3D 模型一律走 `.tb-split` 左右分栏；封面背景 3D 必须降暗（`opacity: .5` + 径向遮罩）且设 `data-controls="false" data-orbit="false"`。
5. **严禁留半屏空虚线占位框交差**：除非用户明确要求给后续截图预留 `.imgslot` 槽位，否则没有配图时应直接使用 `data-3d` 立体场景、内联 SVG 架构图或数据表填满视觉重心，绝不留一个空洞的占位框。
6. **运动承载语义（Motion Carries Meaning）**：用 3D 是为了讲清空间层次、力的分解、向量变换、曲面寻优或拓扑连接，不要在纯文字金句页强塞喧宾夺主的三维旋转物。

## DeckStage 提供什么（稿子不用写）

| 能力 | 稿子要做的 |
|---|---|
| 固定画布等比缩放、翻页、页码、圆点、进度条 | 每页一个 `<section class="slide" data-t="唯一名字">` |
| 演讲者窗口：台词、计时、上下页监视器、目录、光点划线 | 台词写在 `notes.js`，key = `data-t` |
| 离线 3D 交互教材与立体场景 | `<div data-3d="场景名" data-params='{...}'></div>`，见 `references/3d-textbook.md` |
| 页内交互 & 3D 视角/拆解/滑杆双屏同步 | 可交互区块外层加 `data-sync` |
| 素材自动装载（图在就显示，不在留蓝图槽位） | 图位写 `.imgslot[data-src]` / `[data-avatar]` |
| 图片灯箱（点图放大，观众屏同步） | 无 |
| 入场动画 `.an` + `.d1`~`.d16` 及动效引擎 | 加类名或 `data-seq` / `data-type` / `data-count`，见 `references/effects.md` |
| 访客扫码投票、提问、评分 | 使用 `data-interaction` 声明 |
| 页脚台阶条（讲到第几段） | `deck.config.js` 的 `rail` |
| 导出 PPTX、离线 ZIP（自动附带 3D 运行时）、稿库预览 | 渐变文字登记 `gradientText` |

## CLI 快速流程

```bash
deckstage doctor
deckstage new "分享标题"
deckstage check <稿子目录>
deckstage strict <稿子目录>
deckstage open <稿子目录>
deckstage capabilities
deckstage 3d
deckstage styles
```

## 新建一份稿子

```bash
<SKILL_DIR>/scripts/new_deck.sh "稿子标题"                # 默认建在 ~/Documents/DeckStage/<标题>/（推荐）
<SKILL_DIR>/scripts/new_deck.sh <目标目录> "稿子标题"      # 用户指定了位置时
```

然后：

1. 先规划全稿叙事弧线与每页版式节奏（避免连续同构布局），确定视觉主题（黑曜发布会 / 纸感 3D 教材等）。
2. 改 `index.html` 的 `<style>` 与各页 `<section class="slide" data-t="...">`，合理编排 `data-3d` 立体场景或 SVG 图表。
3. 每页在 `notes.js` 里配一条同名台词（含 `sec` 时长与 `> ` 现场操控 3D/翻页动作提示）。
4. 跑严格体检，通过后执行 `<SKILL_DIR>/scripts/open_in_deckstage.sh <稿子目录>`，告知用户已在 DeckStage 稿库选中。

## 体检

**每次改完都要跑，0 error 才算完。** 单文件稿、拆分稿都用同一个脚本：

```bash
python3 <SKILL_DIR>/scripts/check_deck.py <稿子目录>
python3 <SKILL_DIR>/scripts/check_deck.py <稿子目录> --strict   # warn 也计入失败（推荐新稿使用）
```

会挡住的（error）：内核没引用、本地文件缺失、加载顺序错、`data-t` 缺失或重复、台词与 `data-t` 对不上、渐变文字没登记导出降级、`.dN` 越界、`rail.map` 指向不存在的页、include 片段不存在、`data-params` JSON 语法错误。

只提示的（warn）：素材文件不在、写死的 `<img src>`、幻灯里带 `id=`、台词缺 `sec`、`gradientText` 登记多余、可点击内容或可交互 `data-3d` 区块没标 `data-sync`。

## 硬约束

1. **渐变文字必须登记降级**：用了 `background-clip:text` 必须在 `deck.config.js` 的 `gradientText` 配纯色兜底，否则导出 PPTX 空白。
2. **不引外网 CDN 脚本/图片**：Three.js 已内置于 `/_deckstage/`，外网 CDN 在稿库离屏预览时会被安全策略拦截。
3. **图位走 `.imgslot[data-src]`，不要写死 `<img src>`**。
4. **页码、页脚、圆点不要手写**，内核按 `data-t` 自动注入。
5. **改文案要同步改台词**。
6. **点击、滑杆或可拖拽旋转的 `data-3d` 区块外层要加 `data-sync`**，保证演讲者控台与观众大屏、访客手机端一致。
7. **嵌入网页要有降级态**；文案结构性大改先给方案。

## 按场景读文档

| 场景 | 读 |
|---|---|
| **3D 交互教材、立体架构爆炸图、物理/数学/线代/曲面场景与自定义 3D** | `references/3d-textbook.md` |
| 新建稿子、改文案、加页删页、数据口径、分享前脱敏 | `references/workflow.md` |
| 页面结构、版式审美、动画编排、幕间页、台阶条、台词格式 | `references/authoring.md` |
| 逐条出现、打字、数字滚动；自己写专属动效的规则 | `references/effects.md` |
| 页数多，要按幕拆成多个文件 | `references/split-deck.md` |
| 内核的钩子、事件、配置字段、已踩过的雷 | `references/kernel.md` |
| 和 DeckStage 互动；本机后台服务；`data-sync`；远端稿库 | `references/deckstage.md`，服务模板 `assets/optional/local_service.py` |
