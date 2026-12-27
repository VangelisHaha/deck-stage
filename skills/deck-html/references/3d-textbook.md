# 3D 交互教材与空间可视化指南

DeckStage 内核内置了离线自包含的三维交互教材与空间演示引擎（`/_deckstage/deck-3d.js` + `/_deckstage/lib/three.min.js`）。它汲取了 GitHub 开源 3D 教材与演示项目的核心设计范式：

- **Atlas 纸感立体教材范式**（参考 `nathanliow/atlas-of-physics`）：左页呈现概念推导、数学公式、对比表格与联动切线/积分曲线，右页放置三阶连续法线着色的三维实验模型；悬停点亮、点击或滑杆实时拆解矢量分量与几何结构。
- **空间线性代数与连续场范式**（参考 `Immersive Linear Algebra` / `AlgeBench`）：把基向量、外积法向量、平行四边形张成面积、非凸损失曲面与负梯度轨迹直接变成可拖拽旋转的立体教具。
- **声明式 3D 舞台叙事范式**（参考 `Parag08/threejs-slides`）：零构建、零外网 CDN 依赖，一个 `data-3d` 属性即可挂载三维场景，并遵循「运动承载语义、图文互不打架、单焦点高亮」的视觉准则。

---

## 1. 快速上手（零配置、自动双屏同步、离线可导出）

稿子无需手动引入外部 Three.js CDN（离屏缩略图会拦截外网请求，外网 CDN 会导致预览失败）。当页面存在 `[data-3d]` 元素时，`/_deckstage/deck.js` 会**自动按需加载**本地 `/_deckstage/deck-3d.js` 与 `three.min.js`：

```html
<section class="slide theme-paper" data-t="抛体运动正交分解">
  <div class="kicker an d1">Chapter 1.6 <span class="ch">· 抛体运动</span></div>
  <h2 class="t an d1">平抛运动竖直方向仍是自由落体，<em>水平方向保持匀速</em></h2>
  <div class="body">
    <!-- 外层加 data-sync：演讲者旋转 3D 视角、点拆解、拖滑杆，观众大屏与访客手机端实时同步 -->
    <div class="tb-split an d2" data-sync>
      <div class="tb-sheet">
        <p class="tb-lede">水平初速度不会改变重力加速度。任意时刻平抛小球与自由落体小球<b>严格处于同一高度</b>。</p>
        <div class="tb-eq">
          y(t) = v<sub>y0</sub>t − ½gt²,&nbsp;&nbsp; x(t) = v<sub>x0</sub>t
          <small>点击右侧「拆解速度分量」或拖动 t/T 滑杆观察切线斜率变化</small>
        </div>
        <div class="tb-charts" data-3d-chart="kinematics"></div>
      </div>
      <div data-3d="kinematics" data-params='{"vy0":8.4,"vx0":5.2,"decompose":true}'></div>
    </div>
  </div>
</section>
```

### 核心保障
1. **双屏 / 访客 / 平板 HDMI 同步**：务必在 `.tb-split` 或 `[data-3d]` 外层加上 `data-sync`。讲者在演讲者视图拖拽旋转相机、点击部件或拖动参数滑杆时，状态通过内部锚点自动同步到所有观众屏幕。
2. **稿库缩略图与 PPTX 导出不黑屏**：引擎默认开启 `preserveDrawingBuffer: true`，并在 `body.exporting` 模式下自动冻结到高辨识度静态关键帧，`导出 PPTX` 与稿库预览均能截取高清三维画面。
3. **ZIP 离线浏览器包自包含**：导出 ZIP 时，若检测到稿子使用了 `data-3d`，DeckStage 会自动将 `deck-3d.js` 与 `lib/three.min.js` 一并打入 `_deckstage/`，双击 `浏览器打开.html` 断网也能完整交互。

---

## 2. 内置 8 类 3D 教材与空间场景速查

在元素上写 `data-3d="<场景名>"`，通过单引号包裹的合法 JSON `data-params='{...}'` 传参。加 `data-controls="false"` 可隐藏底部交互控制条，加 `data-orbit="false"` 可禁用鼠标拖拽旋转（适合封面背景）。

| 场景名 (`data-3d`) | 适用教学 / 分享主题 | 关键 `data-params` 参数 | 推荐版式 |
|---|---|---|---|
| `kinematics` | **物理力学教材**：自由落体与平抛对比、频闪残影、速度矢量正交分解、联动 `y-t`/`v-t` 切线斜率与积分面积曲线 | `vy0`（竖直初速，默认 `8.4`）、`vx0`（水平初速，默认 `5.2`）、`decompose`（`true`/`false`）、`progress`（`0.04~0.96`） | `.slide.theme-paper` + `.tb-split` + `[data-3d-chart="kinematics"]` |
| `vectors` | **线性代数与几何教材**：三维直角坐标系、向量 $\vec{u},\vec{v}$ 张成平行四边形面积、外积法向量 $\vec{u}\times\vec{v}$、正交投影 | `angle`（夹角默认 `68`）、`elev`（仰角默认 `24`）、`showCross`（默认 `true`） | `.tb-split`（深浅主题皆宜） |
| `surface` | **高等数学 / 深度学习教材**：非凸损失曲面与 $-\nabla L(\theta)$ 梯度下降寻优轨迹、二维波动干涉场、双曲抛物面鞍点 | `fn`（`"loss"` \| `"ripple"` \| `"saddle"`）、`stepK`（梯度迭代进度 `0.05~1.0`） | `.tb-split` |
| `architecture` | **系统工程与技术架构**：多层圆角立体架构板、层间脉冲数据流、点击或按钮触发弹簧阻尼爆炸拆解与单层聚光 | `layers`（`[{"name":"接入层","sub":"网关与鉴权"}, ...]`）、`explode`（`0` 或 `1`）、`focus`（`0~N`）、`kicker` | `.tb-split` |
| `orbit` | **核心生态 / 原子分子轨道**：中心发光核 + 多倾角空间轨道环 + 卫星节点与耦合键，支持点击单点聚焦 | `center`（中心名）、`items`（卫星名称数组，建议 ≤7 个）、`kicker` | `.tb-split` |
| `morph` | **流形演化 / 封面与幕间**：数千枚着色器粒子在星系、双螺旋、超环面、斐波那契球、三维晶格间平滑变形 | `shapes`（如 `["galaxy","helix","torus","sphere","cube"]`）、`count`（默认 `3600`）、`dist` | `.cover` 背景层或 `.tb-split` |
| `globe` | **跨区域架构 / 全球节点拓扑**：斐波那契点阵球体 + 经纬度坐标标记 + 贝塞尔飞行脉冲光弧 | `points`（`[{"lat":22.3,"lng":114.17,"label":"香港 HK"}, ...]`，首项为中心枢纽）、`radius` | `.tb-split` |
| `bars3d` | **立体量化对比**：刻度网格底座上的三维圆角柱图，内置咨询级单焦点高亮法则 | `data`（`[{"label":"旧方案","value":32},{"label":"新架构","value":94,"highlight":true}]`）、`unit` | `.tb-split` 或居中全宽 |

---

## 3. 教材双栏组件类（内置于 `deck-3d.js`，直接可用）

- `.slide.theme-paper`：将该页切换为 **Atlas 纸感立体教材主题**（暖白纸张底 `#F8F7F3` + 炭黑墨字 + 钴蓝/朱砂红/青碧学术三色，适合白天教室、原理推导与公式图表页；可与深色封面混排，也可整份稿子在 `:root` 采用纸感配色）。
- `.tb-split`：左文右图黄金比例双栏（`0.86fr : 1.14fr`），保证文字与 3D 画面互不遮挡。
- `.tb-sheet`：左栏教材正文容器，垂直居中排布段落、公式与表格。
- `.tb-lede`：教材导语段落（`18px`，重点词 `<b>` 自动提亮）。
- `.tb-eq`：数学/物理公式块（经典衬线斜体 + 左侧主题色竖线 + `<small>` 物理意义注解）。
- `.tb-data`：等宽对齐的学术实验/指标对照表（自动开启 `tabular-nums` 数字对齐）。

---

## 4. 编写自定义 3D 教材模型（`Deck3D.register`）

当内置 8 类场景不够表达特定学科模型（如电磁场高斯面、二叉树旋转、化学分子键、机械齿轮）时，可在 `<script src="/_deckstage/deck.js"></script>` 之后加载 `/_deckstage/deck-3d.js` 并注册自定义场景：

```html
<script src="/_deckstage/deck-3d.js"></script>
<script>
window.Deck3D.register('custom-pendulum', function (ctx) {
  var THREE = ctx.THREE, H = ctx.helpers, theme = ctx.theme;
  var root = new THREE.Group();
  H.makeFloorGrid(root, 6, 12, -1.6);

  var pivot = H.V(0, 1.8, 0);
  var bob = new THREE.Mesh(new THREE.SphereGeometry(0.28, 28, 28), H.triMat(theme.accent));
  var rod = H.makeLine(root, [pivot, [0, 0, 0]], theme.ink, false, 0.8);
  var tension = H.makeArrow(root, theme.accent3, { overlay: true });
  root.add(bob);

  var lbl = ctx.addLabel('<span class="vec">T</span> 张力', 'math accent3');
  if (ctx.state.params.theta === undefined) ctx.state.params.theta = 32;
  ctx.setCorner('tl', 'FIG 4.1 · 单摆受力分析');
  ctx.setControls([
    { type: 'slider', key: 'theta', label: '摆角 θ', min: -50, max: 50, step: 1, fmt: function(v){ return v + '°'; } }
  ]);

  return {
    object: root,
    defaultCam: { az: 16, el: 12, dist: 7.5, target: [0, 0.2, 0] },
    update: function () {
      var a = THREE.MathUtils.degToRad(Number(ctx.state.params.theta || 0));
      var L = 2.4;
      var pos = H.V(Math.sin(a) * L, 1.8 - Math.cos(a) * L, 0);
      bob.position.copy(pos);
      H.updateLine(rod, [pivot, pos]);
      var dir = pivot.clone().sub(pos).normalize().multiplyScalar(1.1);
      H.setArrow(tension, pos, dir);
      lbl.place(pos.clone().add(dir).add(H.V(0.2, 0.1, 0)), true);
    }
  };
});
</script>
```

### 自定义 3D 审美三原则
1. **用 `H.triMat(color)` 代替廉价高光塑料材质**：三阶连续法线材质在深色和纸感浅色背景下都具有干净的出版级立体层次。
2. **文字标签一律走 `ctx.addLabel(text, cls)`**：不要把中文或公式画进模糊的 WebGL 贴图；屏幕空间 HTML 投影标签在任何缩放倍率下都清晰锐利，且绝不会被几何体穿模裁切。
3. **尊重 `exporting` 参数**：`update(t, dt, exporting)` 中当 `exporting === true` 时应输出一个极具代表性的确定性静态姿态，保证缩略图和导出 PPTX 美观清晰。
