/* ============================================================
   DeckStage 3D 交互教材与空间可视化内核（/_deckstage/deck-3d.js）

   融合开源 3D 交互教材（Atlas of Physics / Immersive Math / AlgeBench）
   与声明式 3D 演示（threejs-slides）核心范式：
   - 离线自包含：自动按需加载同目录 lib/three.min.js，不依赖外网 CDN
   - 纸感立体着色（Facing Tri-Tone Shader）与工作室光影，自适应深浅主题
   - 保持帧缓冲（preserveDrawingBuffer: true），完美兼容稿库离屏缩略图与导出 PPTX
   - 双屏/访客/平板实时同步：配合外层 data-sync，自动同步相机旋转、拆解爆炸、高亮部件与参数滑杆
   - 3D → 2D 屏幕空间精准投影标签：中英文、数学符号与矢量箭头清晰锐利，不发虚、不裁切
   - 联动 2D 实时教材曲线图（切线斜率、积分面积、游标同步）

   内置 8 类 3D 教材与演示场景（data-3d="<场景名>"）：
     1. kinematics   物理力学教材：自由落体 vs 平抛对照、频闪小球、速度矢量分解、联动 y-t/v-t 曲线
     2. vectors      线性代数教材：空间基向量、向量合成与叉积法向量、张成平行四边形、矩阵变换网格
     3. surface      高等数学/AI 教材：三维函数曲面（梯度下降轨迹与负梯度切矢量 / 波动干涉 / 鞍点）
     4. architecture 工程架构分层爆炸图：多层立体架构板、层间脉冲流、点击或按钮弹簧阻尼爆炸拆解
     5. orbit        核心生态与原子轨道：中心核、多倾角轨道环、卫星节点与连接键、分步聚焦
     6. morph        粒子流形演化：星系 / 球面 / 环面 / 双螺旋 / 晶格平滑粒子变形
     7. globe        空间点阵地球与拓扑飞线：斐波那契球面、大气光晕、多节点脉冲大圆弧
     8. bars3d       立体数据柱状对比：刻度网格底座、咨询级单项聚焦高亮、悬浮数值标签
   ============================================================ */
(function () {
  'use strict';

  if (window.Deck3D) return;

  var SCRIPT_SRC = (document.currentScript && document.currentScript.src) || '';
  var BASE = SCRIPT_SRC ? SCRIPT_SRC.replace(/[^/]*$/, '') : '/_deckstage/';
  var registry = new Map();
  var instances = [];
  var threePromise = null;
  var readyResolve = null;
  var readyPromise = new Promise(function (r) { readyResolve = r; });

  /* ---------- 注入 3D 教材与组件基础样式 ---------- */
  (function injectStyle() {
    if (document.getElementById('deck-3d-style')) return;
    var st = document.createElement('style');
    st.id = 'deck-3d-style';
    st.textContent = [
      '.deck-3d{position:relative;width:100%;height:100%;min-height:280px;border-radius:18px;overflow:hidden;',
      '  border:1px solid var(--line2,rgba(170,170,184,.24));',
      '  background:var(--d3-bg,radial-gradient(120% 100% at 50% 0%,rgba(255,255,255,.045),rgba(0,0,0,.18)));',
      '  box-shadow:inset 0 1px 0 rgba(255,255,255,.06);user-select:none;-webkit-user-select:none;}',
      '.deck-3d.theme-paper,.theme-paper .deck-3d{',
      '  --d3-bg:linear-gradient(180deg,#FFFFFF 0%,#F5F4F0 100%);',
      '  border-color:rgba(24,24,27,.12);box-shadow:0 12px 32px rgba(15,15,18,.06),inset 0 1px 0 #fff;}',
      '.deck-3d.borderless{border:0;border-radius:0;background:transparent;box-shadow:none;}',
      '.d3-canvas{width:100%;height:100%;display:block;cursor:grab;touch-action:none;}',
      '.d3-canvas.dragging{cursor:grabbing;}',
      '.d3-canvas.pointing{cursor:pointer;}',
      '.d3-labels{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:3;}',
      '.d3-lbl{position:absolute;transform:translate(-50%,-50%);white-space:nowrap;pointer-events:none;',
      '  font:600 13px/1.25 var(--font,-apple-system,sans-serif);color:var(--ink,#fff);',
      '  padding:3px 8px;border-radius:6px;background:var(--d3-lbl-bg,rgba(14,15,20,.72));',
      '  border:1px solid var(--line,rgba(255,255,255,.12));backdrop-filter:blur(6px);',
      '  transition:opacity .2s,transform .2s,border-color .2s;}',
      '.theme-paper .d3-lbl,.deck-3d.theme-paper .d3-lbl{',
      '  --d3-lbl-bg:rgba(255,255,255,.88);color:#18181B;border-color:rgba(24,24,27,.14);box-shadow:0 2px 8px rgba(0,0,0,.06);}',
      '.d3-lbl.math{font:italic 600 16.5px/1.15 Georgia,"Times New Roman","Songti SC",serif;padding:3px 8px;letter-spacing:.01em;}',
      '.vec{display:inline-block;position:relative;font-style:italic;font-weight:700;padding:1px 1px 0;}',
      '.vec::before{content:"";position:absolute;left:0;right:0;top:1px;height:1.5px;background:currentColor;border-radius:1px;}',
      '.d3-lbl.accent{color:var(--accent,#5B8CFF);border-color:var(--accent,#5B8CFF);}',
      '.d3-lbl.accent2{color:var(--accent2,#FFC94D);border-color:var(--accent2,#FFC94D);}',
      '.d3-lbl.accent3{color:var(--accent3,#3FD9A8);border-color:var(--accent3,#3FD9A8);}',
      '.d3-lbl.muted{font:500 11px/1 var(--mono,monospace);opacity:.72;background:transparent;border:0;backdrop-filter:none;padding:0;}',
      '.d3-corner{position:absolute;z-index:4;pointer-events:none;font:500 11.5px/1.4 var(--mono,monospace);color:var(--ink4,#8E8EA0);letter-spacing:.04em;}',
      '.d3-corner.tl{top:14px;left:18px;}',
      '.d3-corner.tr{top:14px;right:18px;font:italic 600 14.5px/1.3 Georgia,"Songti SC",serif;color:var(--ink2,#E4E4EC);text-align:right;}',
      '.theme-paper .d3-corner.tr,.deck-3d.theme-paper .d3-corner.tr{color:#27272A;}',
      '.d3-hud{position:absolute;left:14px;right:14px;bottom:12px;z-index:5;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;pointer-events:none;}',
      '.exporting .d3-hud{opacity:.92;}',
      '.d3-group{display:inline-flex;flex-wrap:wrap;align-items:center;gap:6px;pointer-events:auto;',
      '  padding:4px 6px;border-radius:10px;background:var(--d3-hud-bg,rgba(14,15,20,.76));',
      '  border:1px solid var(--line,rgba(255,255,255,.12));backdrop-filter:blur(10px);}',
      '.theme-paper .d3-group,.deck-3d.theme-paper .d3-group{--d3-hud-bg:rgba(255,255,255,.88);border-color:rgba(24,24,27,.12);box-shadow:0 4px 14px rgba(0,0,0,.05);}',
      '.d3-btn{height:26px;padding:0 10px;border-radius:7px;border:1px solid transparent;background:transparent;',
      '  color:var(--ink3,#A1A1B5);font:600 11.5px/1 var(--font,-apple-system,sans-serif);cursor:pointer;transition:all .16s;white-space:nowrap;}',
      '.theme-paper .d3-btn,.deck-3d.theme-paper .d3-btn{color:#52525B;}',
      '.d3-btn:hover{color:var(--ink,#fff);background:rgba(128,128,140,.14);}',
      '.theme-paper .d3-btn:hover,.deck-3d.theme-paper .d3-btn:hover{color:#18181B;}',
      '.d3-btn.on{color:var(--ink,#fff);background:var(--accent-dim,rgba(91,140,255,.2));border-color:var(--accent,#5B8CFF);}',
      '.theme-paper .d3-btn.on,.deck-3d.theme-paper .d3-btn.on{color:var(--accent,#2563EB);background:rgba(37,99,235,.10);}',
      '.d3-slider{display:inline-flex;align-items:center;gap:7px;padding:0 6px;font:500 11px/1 var(--mono,monospace);color:var(--ink3,#A1A1B5);}',
      '.theme-paper .d3-slider,.deck-3d.theme-paper .d3-slider{color:#52525B;}',
      '.d3-slider input[type=range]{width:78px;height:4px;accent-color:var(--accent,#5B8CFF);cursor:pointer;}',
      '.d3-slider b{font-weight:700;color:var(--ink,#fff);min-width:34px;text-align:right;font-variant-numeric:tabular-nums;}',
      '.theme-paper .d3-slider b,.deck-3d.theme-paper .d3-slider b{color:#18181B;}',
      /* 3D 交互教材标准双栏版式（Atlas Textbook Split） */
      '.tb-split{display:grid;grid-template-columns:minmax(380px,.86fr) 1.14fr;gap:28px;flex:1;min-height:0;align-items:stretch;}',
      '.tb-sheet{display:flex;flex-direction:column;gap:14px;min-width:0;justify-content:center;}',
      '.tb-lede{font-size:18px;line-height:1.65;color:var(--ink2,#E8E8EE);}',
      '.tb-lede b{color:var(--ink,#fff);font-weight:700;}',
      '.tb-eq{font:italic 500 24px/1.35 "Times New Roman",Georgia,"Songti SC",serif;color:var(--ink,#fff);',
      '  padding:10px 18px;border-left:3px solid var(--accent,#5B8CFF);background:var(--accent-dim,rgba(91,140,255,.10));border-radius:0 10px 10px 0;}',
      '.tb-eq small{display:block;margin-top:4px;font:500 12px/1.4 var(--mono,monospace);color:var(--ink3,#A1A1B5);font-style:normal;}',
      '.tb-data{width:100%;border-collapse:collapse;font:13.5px/1.45 var(--mono,monospace);font-variant-numeric:tabular-nums;}',
      '.tb-data th{text-align:left;font-weight:600;color:var(--ink4,#77778A);padding:6px 10px 7px 0;border-bottom:1px solid var(--line2,rgba(170,170,184,.26));}',
      '.tb-data td{padding:7px 10px 7px 0;border-bottom:1px solid var(--line,rgba(170,170,184,.14));color:var(--ink2,#E8E8EE);}',
      '.tb-data td b{color:var(--accent,#5B8CFF);}',
      '.tb-charts{display:grid;gap:8px;margin-top:4px;}',
      '.tb-chart-svg{width:100%;height:auto;display:block;border-radius:10px;background:rgba(128,128,140,.06);border:1px solid var(--line,rgba(170,170,184,.14));padding:6px 8px;}',
      /* Atlas Paper 纸感立体教材预设主题 */
      '.slide.theme-paper{background:#F8F7F3;color:#27272A;',
      '  --bg0:#F8F7F3;--ink:#18181B;--ink2:#27272A;--ink3:#52525B;--ink4:#71717A;--ink5:#A1A1AA;',
      '  --line:rgba(24,24,27,.10);--line2:rgba(24,24,27,.20);',
      '  --accent:#2563EB;--accent2:#E11D48;--accent3:#0D9488;',
      '  --accent-dim:rgba(37,99,235,.09);--accent2-dim:rgba(225,29,72,.09);--accent3-dim:rgba(13,148,136,.09);}'
    ].join('\n');
    document.head.appendChild(st);
  })();

  /* ---------- 按需加载本地 Three.js ---------- */
  function loadThree() {
    if (window.THREE) return Promise.resolve(window.THREE);
    if (threePromise) return threePromise;
    threePromise = new Promise(function (resolve, reject) {
      var sc = document.createElement('script');
      sc.src = BASE + 'lib/three.min.js';
      sc.onload = function () {
        if (window.THREE) resolve(window.THREE);
        else reject(new Error('Three.js 未暴露全局对象'));
      };
      sc.onerror = function () { reject(new Error('无法加载 ' + sc.src)); };
      document.head.appendChild(sc);
    });
    return threePromise;
  }

  /* ---------- 主题调色板解析 ---------- */
  function readTheme(el) {
    var scope = el.closest('.slide') || document.documentElement;
    var cs = getComputedStyle(scope);
    var v = function (k, fb) { return (cs.getPropertyValue(k) || '').trim() || fb; };
    var isPaper = el.classList.contains('theme-paper') || (scope && scope.classList && scope.classList.contains('theme-paper'));
    var bgHex = isPaper ? '#F7F6F2' : v('--bg0', '#101014');
    var THREE = window.THREE;
    var toCol = function (str, fb) {
      try { return new THREE.Color(str || fb); } catch (e) { return new THREE.Color(fb); }
    };
    var bg = toCol(bgHex, isPaper ? '#F7F6F2' : '#101014');
    var hsl = { h: 0, s: 0, l: 0 };
    bg.getHSL(hsl);
    var light = isPaper || hsl.l > 0.55;
    return {
      isLight: light,
      bgHex: bgHex,
      bg: bg,
      ink: toCol(v('--ink', light ? '#18181B' : '#F8FAFC'), light ? '#18181B' : '#F8FAFC'),
      muted: toCol(v('--ink4', light ? '#71717A' : '#64748B'), light ? '#71717A' : '#64748B'),
      accent: toCol(v('--accent', light ? '#2563EB' : '#5B8CFF'), '#5B8CFF'),
      accent2: toCol(v('--accent2', light ? '#E11D48' : '#FF6B4A'), '#FF6B4A'),
      accent3: toCol(v('--accent3', light ? '#0D9488' : '#3FD9A8'), '#3FD9A8'),
      gridMain: light ? '#CBD5E1' : '#334155',
      gridSub: light ? '#E2E8F0' : '#1E293B'
    };
  }

  /* ---------- Atlas 纸感/工作室连续三阶法线着色材质 ---------- */
  var SHADE_VERT = [
    'varying vec3 vWN;',
    'varying vec3 vVN;',
    'varying vec3 vVP;',
    'void main(){',
    '  vec3 n = normal;',
    '  vWN = normalize(mat3(modelMatrix) * n);',
    '  vVN = normalize(normalMatrix * n);',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    '  vVP = -mv.xyz;',
    '  gl_Position = projectionMatrix * mv;',
    '}'
  ].join('\n');

  var SHADE_FRAG = [
    'uniform vec3 uTop;',
    'uniform vec3 uLight;',
    'uniform vec3 uDark;',
    'uniform vec3 uRim;',
    'uniform float uOpacity;',
    'uniform float uLit;',
    'varying vec3 vWN;',
    'varying vec3 vVN;',
    'varying vec3 vVP;',
    'void main(){',
    '  vec3 n = normalize(vWN);',
    '  vec3 vn = normalize(vVN);',
    '  vec3 v = normalize(vVP);',
    '  float side = clamp(dot(normalize(vec3(-0.52, 0.2, 0.83)), normalize(vec3(n.x, 0.08, n.z) + 1e-5)) * 0.5 + 0.5, 0.0, 1.0);',
    '  vec3 c = mix(uDark, uLight, side);',
    '  c = mix(c, uTop, smoothstep(0.45, 0.95, n.y));',
    '  c = mix(c, uDark * 0.92, smoothstep(-0.35, -0.95, n.y));',
    '  float fres = pow(1.0 - clamp(dot(vn, v), 0.0, 1.0), 2.4);',
    '  c += uRim * fres * (0.24 + uLit * 0.45);',
    '  c = mix(c, uTop * 1.12, uLit * 0.32);',
    '  gl_FragColor = vec4(c, uOpacity);',
    '}'
  ].join('\n');

  function makeTriMat(THREE, baseColor, isLight, opts) {
    opts = opts || {};
    var c = baseColor instanceof THREE.Color ? baseColor.clone() : new THREE.Color(baseColor);
    var top = c.clone().lerp(new THREE.Color('#FFFFFF'), isLight ? 0.38 : 0.28);
    var light = c.clone().lerp(new THREE.Color('#FFFFFF'), isLight ? 0.14 : 0.08);
    var dark = c.clone().lerp(new THREE.Color(isLight ? '#1E293B' : '#06080F'), isLight ? 0.26 : 0.42);
    var rim = isLight ? c.clone().lerp(new THREE.Color('#0F172A'), 0.35) : top.clone();
    var opacity = opts.opacity != null ? opts.opacity : 1;
    return new THREE.ShaderMaterial({
      vertexShader: SHADE_VERT,
      fragmentShader: SHADE_FRAG,
      transparent: opacity < 1 || !!opts.depthOff,
      depthWrite: opacity >= 1 && !opts.depthOff,
      depthTest: !opts.depthOff,
      side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
      uniforms: {
        uTop: { value: top },
        uLight: { value: light },
        uDark: { value: dark },
        uRim: { value: rim },
        uOpacity: { value: opacity },
        uLit: { value: opts.lit || 0 }
      }
    });
  }

  /* ---------- 常用 3D 几何构建器（箭头、圆角板、虚线、坐标轴） ---------- */
  function createHelpers(THREE, theme) {
    var UP = new THREE.Vector3(0, 1, 0);

    function roundedPlateGeo(w, h, d, r) {
      r = Math.min(r || 0.14, w * 0.4, d * 0.4);
      var hw = w / 2, hd = d / 2;
      var shape = new THREE.Shape();
      shape.moveTo(-hw + r, -hd);
      shape.lineTo(hw - r, -hd);
      shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
      shape.lineTo(hw, hd - r);
      shape.quadraticCurveTo(hw, hd, hw - r, hd);
      shape.lineTo(-hw + r, hd);
      shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
      shape.lineTo(-hw, -hd + r);
      shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
      var geo = new THREE.ExtrudeGeometry(shape, {
        depth: h,
        bevelEnabled: true,
        bevelSegments: 3,
        steps: 1,
        bevelSize: Math.min(0.03, h * 0.25),
        bevelThickness: Math.min(0.03, h * 0.25)
      });
      geo.rotateX(-Math.PI / 2);
      geo.center();
      return geo;
    }

    function makeArrow(parent, color, opts) {
      opts = opts || {};
      var r = opts.r || 0.045;
      var head = opts.head || 0.22;
      var headR = opts.headR || (r * 2.5);
      var g = new THREE.Group();
      var mat = makeTriMat(THREE, color, theme.isLight, { depthOff: !!opts.overlay, opacity: opts.opacity != null ? opts.opacity : 1 });
      var shaft = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 20), mat);
      var tip = new THREE.Mesh(new THREE.ConeGeometry(headR, head, 24), mat);
      if (opts.overlay) { shaft.renderOrder = 12; tip.renderOrder = 12; }
      g.add(shaft);
      g.add(tip);
      g.userData.arrow = { shaft: shaft, tip: tip, head: head, mat: mat };
      if (parent) parent.add(g);
      return g;
    }

    function setArrow(a, from, vec) {
      var len = vec.length();
      var info = a.userData.arrow;
      a.visible = len > 0.03;
      if (!a.visible) return;
      var hl = Math.min(info.head, len * 0.48);
      var sl = Math.max(len - hl, 0.001);
      a.position.copy(from);
      a.quaternion.setFromUnitVectors(UP, vec.clone().normalize());
      info.shaft.scale.set(1, sl, 1);
      info.shaft.position.y = sl / 2;
      info.tip.scale.set(1, hl / info.head, 1);
      info.tip.position.y = sl + hl / 2;
    }

    function makeLine(parent, pts, color, dashed, opacity) {
      var flat = [];
      pts.forEach(function (p) { flat.push(p.x != null ? p.x : p[0], p.y != null ? p.y : p[1], p.z != null ? p.z : p[2]); });
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(flat, 3));
      var mat = dashed
        ? new THREE.LineDashedMaterial({ color: color, dashSize: 0.14, gapSize: 0.1, transparent: opacity != null && opacity < 1, opacity: opacity != null ? opacity : 0.85 })
        : new THREE.LineBasicMaterial({ color: color, transparent: opacity != null && opacity < 1, opacity: opacity != null ? opacity : 0.85 });
      var line = new THREE.Line(geo, mat);
      if (dashed) line.computeLineDistances();
      if (parent) parent.add(line);
      return line;
    }

    function updateLine(line, pts) {
      var flat = [];
      pts.forEach(function (p) { flat.push(p.x != null ? p.x : p[0], p.y != null ? p.y : p[1], p.z != null ? p.z : p[2]); });
      line.geometry.setAttribute('position', new THREE.Float32BufferAttribute(flat, 3));
      line.geometry.attributes.position.needsUpdate = true;
      if (line.material && line.material.isLineDashedMaterial) line.computeLineDistances();
    }

    function makeFloorGrid(parent, size, divisions, y) {
      var grid = new THREE.GridHelper(size || 8, divisions || 16, theme.gridMain, theme.gridSub);
      grid.position.y = y != null ? y : 0;
      if (Array.isArray(grid.material)) {
        grid.material.forEach(function (m) { m.transparent = true; m.opacity = theme.isLight ? 0.65 : 0.42; });
      } else {
        grid.material.transparent = true;
        grid.material.opacity = theme.isLight ? 0.65 : 0.42;
      }
      if (parent) parent.add(grid);
      return grid;
    }

    return {
      V: function (x, y, z) { return new THREE.Vector3(x || 0, y || 0, z || 0); },
      triMat: function (col, opts) { return makeTriMat(THREE, col, theme.isLight, opts); },
      roundedPlateGeo: roundedPlateGeo,
      makeArrow: makeArrow,
      setArrow: setArrow,
      makeLine: makeLine,
      updateLine: updateLine,
      makeFloorGrid: makeFloorGrid
    };
  }

  /* ============================================================
     内置场景 1：kinematics（3D 物理力学教材：自由落体 vs 平抛运动 + 矢量分解 + 联动曲线）
     致敬 nathanliow/atlas-of-physics
     ============================================================ */
  registry.set('kinematics', function (ctx) {
    var THREE = ctx.THREE, H = ctx.helpers, theme = ctx.theme, P = ctx.params;
    var root = new THREE.Group();
    var G = 9.8;
    var vy0 = Number(P.vy0 || 8.4);
    var vx0 = Number(P.vx0 || 5.2);
    var T = (2 * vy0) / G;
    var Hmax = (vy0 * vy0) / (2 * G);
    var scale = 0.72; // 物理米 → 世界单位缩放
    var originX = -2.6;

    // 地面刻度尺与标尺立柱
    H.makeFloorGrid(root, 10, 20, 0);
    var staff = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, Hmax * scale + 0.5, 12), H.triMat(theme.muted));
    staff.position.set(originX - 0.55, (Hmax * scale + 0.5) / 2, 0);
    root.add(staff);
    for (var m = 0; m <= Math.floor(Hmax); m++) {
      H.makeLine(root, [[originX - 0.65, m * scale, 0], [originX - 0.45, m * scale, 0]], theme.gridMain, false, 0.9);
    }

    // 抛物线轨迹虚线
    var trajPts = [];
    for (var k = 0; k <= 48; k++) {
      var tk = (k / 48) * T;
      var xk = originX + vx0 * tk * scale;
      var yk = Math.max(0, (vy0 * tk - 0.5 * G * tk * tk) * scale);
      trajPts.push([xk, yk, 0]);
    }
    H.makeLine(root, trajPts, theme.accent, true, 0.6);

    // 频闪残影小球（Strobe photographs）与等高水平参照线
    var strobeCount = 7;
    for (var s = 0; s <= strobeCount; s++) {
      var ts = (s / strobeCount) * T;
      var ys = Math.max(0, (vy0 * ts - 0.5 * G * ts * ts) * scale);
      var xs = originX + vx0 * ts * scale;
      var ghost1 = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 16), H.triMat(theme.ink, { opacity: 0.2 }));
      ghost1.position.set(originX, ys, 0);
      var ghost2 = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 16), H.triMat(theme.accent, { opacity: 0.24 }));
      ghost2.position.set(xs, ys, 0);
      var shadowDot = new THREE.Mesh(new THREE.CircleGeometry(0.08, 16), new THREE.MeshBasicMaterial({ color: theme.muted, transparent: true, opacity: 0.35 }));
      shadowDot.rotation.x = -Math.PI / 2;
      shadowDot.position.set(xs, 0.005, 0);
      root.add(ghost1, ghost2, shadowDot);
    }

    // 自由落体球（左）与平抛球（右）+ 地面投影阴影 + 等高连接虚线
    var ballFree = new THREE.Mesh(new THREE.SphereGeometry(0.2, 28, 28), H.triMat(theme.isLight ? '#475569' : '#CBD5E1'));
    var ballProj = new THREE.Mesh(new THREE.SphereGeometry(0.22, 28, 28), H.triMat(theme.accent));
    var floorShadow = new THREE.Mesh(new THREE.CircleGeometry(0.2, 24), new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: theme.isLight ? 0.16 : 0.36 }));
    floorShadow.rotation.x = -Math.PI / 2;
    var levelLine = H.makeLine(root, [[originX, 0, 0], [originX, 0, 0]], theme.accent3, true, 0.75);
    var dropLine = H.makeLine(root, [[originX, 0, 0], [originX, 0, 0]], theme.muted, true, 0.55);
    root.add(ballFree, ballProj, floorShadow);

    // 矢量实心箭头：总速度 v、水平分量 vx、竖直分量 vy、重力加速度 g
    var vScale = 0.17;
    var vArrow = H.makeArrow(root, theme.accent, { r: 0.042, head: 0.22, overlay: true });
    var vxArrow = H.makeArrow(root, theme.accent3, { r: 0.034, head: 0.18, overlay: true });
    var vyArrow = H.makeArrow(root, theme.accent, { r: 0.034, head: 0.18, overlay: true });
    var gArrow = H.makeArrow(root, theme.accent2, { r: 0.036, head: 0.19, overlay: true });
    var freeGArrow = H.makeArrow(root, theme.accent2, { r: 0.032, head: 0.17, overlay: true });

    // 3D 屏幕投影标签
    var lblV = ctx.addLabel('<span class="vec">v</span>', 'math accent');
    var lblVx = ctx.addLabel('<span class="vec">v</span><sub>x</sub> (匀速)', 'math accent3');
    var lblVy = ctx.addLabel('<span class="vec">v</span><sub>y</sub>', 'math accent');
    var lblG = ctx.addLabel('<span class="vec">g</span> = −9.8 m/s²', 'math accent2');
    var lblFree = ctx.addLabel('自由竖直上抛', 'muted');

    ctx.setCorner('tl', 'FIG 1.6 · 抛体运动与正交分解');
    ctx.setCorner('tr', '同高度、同加速度');

    var state = ctx.state;
    if (state.params.decompose === undefined) state.params.decompose = P.decompose !== false ? 1 : 0;
    if (state.params.progress === undefined) state.params.progress = P.progress != null ? Number(P.progress) : 0.34;
    if (state.params.playing === undefined) state.params.playing = P.playing ? 1 : 0;

    ctx.setControls([
      { type: 'toggle', key: 'playing', labelOn: '⏸ 暂停演化', labelOff: '▶ 动态演示' },
      { type: 'toggle', key: 'decompose', labelOn: '✓ 已拆解 vx + vy', labelOff: '拆解速度分量' },
      { type: 'slider', key: 'progress', label: 't/T', min: 0.04, max: 0.96, step: 0.01, fmt: function (v) { return (v * T).toFixed(2) + 's'; } },
      { type: 'cam', label: '正视', cam: { az: 0, el: 6, dist: 9.8, target: [0.3, 1.5, 0] } },
      { type: 'cam', label: '立体轴测', cam: { az: 22, el: 15, dist: 10.2, target: [0.3, 1.5, 0] } }
    ]);

    function updateLinkedCharts(tNow, yNow, vyNow) {
      var scope = ctx.el.closest('.slide') || document;
      var charts = scope.querySelectorAll('[data-3d-chart="kinematics"]');
      if (!charts.length) return;
      var sig = tNow.toFixed(2) + '|' + yNow.toFixed(2) + '|' + vyNow.toFixed(1) + '|' + (theme.isLight ? 'L' : 'D');
      charts.forEach(function (box) {
        if (box.__d3ChartSig === sig) return;
        box.__d3ChartSig = sig;
        var W = 400, Hc = 160, L = 42, R = 14, Tp = 26, Bt = 22;
        var pw = W - L - R, ph = Hc - Tp - Bt;
        var sx = function (tv) { return L + (tv / T) * pw; };
        var syY = function (yv) { return Tp + (1 - (yv / (Hmax * 1.12))) * (ph * 0.44); };
        var syV = function (vv) { return Tp + ph * 0.56 + (1 - (vv + vy0) / (2 * vy0)) * (ph * 0.42); };
        var yPts = [], vPts = [], areaPts = [];
        for (var i = 0; i <= 40; i++) {
          var ti = (i / 40) * T;
          var yi = Math.max(0, vy0 * ti - 0.5 * G * ti * ti);
          var vi = vy0 - G * ti;
          yPts.push((i ? 'L' : 'M') + sx(ti).toFixed(1) + ',' + syY(yi).toFixed(1));
          vPts.push((i ? 'L' : 'M') + sx(ti).toFixed(1) + ',' + syV(vi).toFixed(1));
        }
        var stepsA = 24;
        var vZeroY = syV(0);
        areaPts.push('M' + sx(0).toFixed(1) + ',' + vZeroY.toFixed(1));
        for (var j = 0; j <= stepsA; j++) {
          var tj = (j / stepsA) * tNow;
          areaPts.push('L' + sx(tj).toFixed(1) + ',' + syV(vy0 - G * tj).toFixed(1));
        }
        areaPts.push('L' + sx(tNow).toFixed(1) + ',' + vZeroY.toFixed(1) + 'Z');

        // y(t) 切线（斜率 = vy）
        var dtTan = T * 0.14;
        var tA = Math.max(0, tNow - dtTan), tB = Math.min(T, tNow + dtTan);
        var yA = yNow + vyNow * (tA - tNow), yB = yNow + vyNow * (tB - tNow);
        var strokeMain = theme.isLight ? '#2563EB' : '#5B8CFF';
        var strokeSec = theme.isLight ? '#E11D48' : '#FF6B4A';
        var strokeAxis = theme.isLight ? 'rgba(24,24,27,.22)' : 'rgba(255,255,255,.18)';
        var txtCol = theme.isLight ? '#52525B' : '#94A3B8';
        box.innerHTML = '<svg class="tb-chart-svg" viewBox="0 0 ' + W + ' ' + Hc + '">'
          + '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + syY(0).toFixed(1) + '" y2="' + syY(0).toFixed(1) + '" stroke="' + strokeAxis + '" stroke-dasharray="3 3"/>'
          + '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + vZeroY.toFixed(1) + '" y2="' + vZeroY.toFixed(1) + '" stroke="' + strokeAxis + '" stroke-dasharray="3 3"/>'
          + '<path d="' + yPts.join('') + '" fill="none" stroke="' + strokeMain + '" stroke-width="2"/>'
          + '<line x1="' + sx(tA).toFixed(1) + '" y1="' + syY(yA).toFixed(1) + '" x2="' + sx(tB).toFixed(1) + '" y2="' + syY(yB).toFixed(1) + '" stroke="' + strokeSec + '" stroke-width="1.6"/>'
          + '<circle cx="' + sx(tNow).toFixed(1) + '" cy="' + syY(yNow).toFixed(1) + '" r="4" fill="' + strokeSec + '"/>'
          + '<path d="' + areaPts.join('') + '" fill="rgba(63,217,168,0.22)" stroke="none"/>'
          + '<path d="' + vPts.join('') + '" fill="none" stroke="#3FD9A8" stroke-width="2"/>'
          + '<circle cx="' + sx(tNow).toFixed(1) + '" cy="' + syV(vyNow).toFixed(1) + '" r="4" fill="#3FD9A8"/>'
          + '<text x="' + (L - 6) + '" y="' + (Tp + 14) + '" fill="' + txtCol + '" font-size="10.5" font-family="monospace" text-anchor="end">y(m)</text>'
          + '<text x="' + (L + 6) + '" y="14" fill="' + strokeSec + '" font-size="10.5" font-family="monospace">切线斜率 vᵧ = ' + vyNow.toFixed(1) + ' m/s</text>'
          + '<text x="' + (L - 6) + '" y="' + (Tp + ph * 0.65).toFixed(1) + '" fill="' + txtCol + '" font-size="10.5" font-family="monospace" text-anchor="end">vᵧ</text>'
          + '<text x="' + (L + 6) + '" y="' + (Hc - 8) + '" fill="#3FD9A8" font-size="10.5" font-family="monospace">阴影积分面积 Δy = ' + yNow.toFixed(2) + ' m</text>'
          + '<text x="' + (W - R) + '" y="' + (Hc - 8) + '" fill="' + txtCol + '" font-size="10.5" font-family="monospace" text-anchor="end">t = ' + tNow.toFixed(2) + ' s</text>'
          + '</svg>';
      });
    }

    return {
      object: root,
      defaultCam: { az: P.az != null ? P.az : 18, el: P.el != null ? P.el : 13, dist: P.dist != null ? P.dist : 10.0, target: [0.25, 1.45, 0] },
      update: function (_t, dt, exporting) {
        if (!exporting && state.params.playing && !ctx.isMirror()) {
          var nextP = Number(state.params.progress || 0.34) + dt * 0.22;
          if (nextP > 0.96) nextP = 0.04;
          ctx.setParam('progress', Number(nextP.toFixed(3)), true);
        }
        var prog = Number(state.params.progress != null ? state.params.progress : 0.34);
        var tNow = prog * T;
        var yPhys = Math.max(0, vy0 * tNow - 0.5 * G * tNow * tNow);
        var vyPhys = vy0 - G * tNow;
        var xWorld = originX + vx0 * tNow * scale;
        var yWorld = yPhys * scale;

        ballFree.position.set(originX, yWorld, 0);
        ballProj.position.set(xWorld, yWorld, 0);
        floorShadow.position.set(xWorld, 0.006, 0);
        var sFactor = Math.max(0.45, 1 - yWorld * 0.12);
        floorShadow.scale.set(sFactor, sFactor, 1);

        H.updateLine(levelLine, [[originX, yWorld, 0], [xWorld, yWorld, 0]]);
        H.updateLine(dropLine, [[xWorld, 0, 0], [xWorld, yWorld, 0]]);

        var pPos = ballProj.position;
        var vVec = H.V(vx0 * vScale, vyPhys * vScale, 0);
        var vxVec = H.V(vx0 * vScale, 0, 0);
        var vyVec = H.V(0, vyPhys * vScale, 0);
        var gVec = H.V(0, -G * vScale * 0.68, 0);

        var decomp = !!Number(state.params.decompose);
        H.setArrow(vArrow, pPos, vVec);
        vArrow.userData.arrow.mat.uniforms.uOpacity.value = decomp ? 0.42 : 1.0;
        vxArrow.visible = decomp;
        vyArrow.visible = decomp && Math.abs(vyPhys) > 0.25;
        if (decomp) {
          H.setArrow(vxArrow, pPos, vxVec);
          H.setArrow(vyArrow, pPos, vyVec);
        }
        H.setArrow(gArrow, pPos.clone().add(H.V(0.18, 0, 0)), gVec);
        H.setArrow(freeGArrow, ballFree.position.clone().add(H.V(-0.18, 0, 0)), gVec);

        lblV.place(pPos.clone().add(vVec).add(H.V(0.16, 0.14, 0)), true);
        lblVx.place(pPos.clone().add(vxVec).add(H.V(0.28, -0.18, 0)), decomp);
        lblVy.place(pPos.clone().add(vyVec).add(H.V(-0.26, vyPhys >= 0 ? 0.16 : -0.16, 0)), decomp && Math.abs(vyPhys) > 0.5);
        lblG.place(pPos.clone().add(gVec).add(H.V(0.65, -0.12, 0)), true);
        lblFree.place(H.V(originX + 0.15, Hmax * scale + 0.42, 0), true);

        updateLinkedCharts(tNow, yPhys, vyPhys);
      }
    };
  });

  /* ============================================================
     内置场景 2：vectors（3D 线性代数教材：空间基底、向量叉积、张成面积与线性变换）
     致敬 Immersive Linear Algebra & AlgeBench
     ============================================================ */
  registry.set('vectors', function (ctx) {
    var THREE = ctx.THREE, H = ctx.helpers, theme = ctx.theme, P = ctx.params;
    var root = new THREE.Group();
    H.makeFloorGrid(root, 7, 14, 0);

    // 三轴参考线
    var O = H.V(0, 0, 0);
    H.makeLine(root, [[-3.2, 0, 0], [3.4, 0, 0]], theme.gridMain, false, 0.85);
    H.makeLine(root, [[0, 0, 0], [0, 3.2, 0]], theme.gridMain, false, 0.85);
    H.makeLine(root, [[0, 0, -3.2], [0, 0, 3.4]], theme.gridMain, false, 0.85);

    var lblX = ctx.addLabel('x', 'math muted');
    var lblY = ctx.addLabel('y', 'math muted');
    var lblZ = ctx.addLabel('z', 'math muted');

    var arrowA = H.makeArrow(root, theme.accent, { r: 0.048, head: 0.24, overlay: true });
    var arrowB = H.makeArrow(root, theme.accent3, { r: 0.048, head: 0.24, overlay: true });
    var arrowCross = H.makeArrow(root, theme.accent2, { r: 0.052, head: 0.25, overlay: true });
    var dropA = H.makeLine(root, [[0, 0, 0], [0, 0, 0]], theme.accent, true, 0.55);
    var sumA = H.makeLine(root, [[0, 0, 0], [0, 0, 0]], theme.accent3, true, 0.55);
    var sumB = H.makeLine(root, [[0, 0, 0], [0, 0, 0]], theme.accent, true, 0.55);

    // 张成平行四边形半透明面
    var quadGeo = new THREE.BufferGeometry();
    quadGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(18), 3));
    var quadMat = new THREE.MeshBasicMaterial({
      color: theme.accent,
      transparent: true,
      opacity: theme.isLight ? 0.16 : 0.20,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    var quadMesh = new THREE.Mesh(quadGeo, quadMat);
    root.add(quadMesh);

    var lblA = ctx.addLabel('<span class="vec">u</span>', 'math accent');
    var lblB = ctx.addLabel('<span class="vec">v</span>', 'math accent3');
    var lblC = ctx.addLabel('<span class="vec">u</span> × <span class="vec">v</span>', 'math accent2');

    var state = ctx.state;
    if (state.params.angle === undefined) state.params.angle = Number(P.angle || 68);
    if (state.params.elev === undefined) state.params.elev = Number(P.elev || 24);
    if (state.params.showCross === undefined) state.params.showCross = P.showCross !== false ? 1 : 0;

    ctx.setCorner('tl', 'FIG 2.1 · 空间向量张成与外积法向量');
    ctx.setControls([
      { type: 'slider', key: 'angle', label: '夹角 θ', min: 15, max: 155, step: 1, fmt: function (v) { return Math.round(v) + '°'; } },
      { type: 'slider', key: 'elev', label: '仰角 φ', min: 0, max: 55, step: 1, fmt: function (v) { return Math.round(v) + '°'; } },
      { type: 'toggle', key: 'showCross', labelOn: '✓ 显示外积 u×v', labelOff: '显示外积 u×v' },
      { type: 'cam', label: '轴测', cam: { az: 34, el: 22, dist: 8.6, target: [0.3, 0.9, 0.2] } },
      { type: 'cam', label: '俯视投影', cam: { az: 0, el: 76, dist: 9.2, target: [0.3, 0.4, 0.3] } }
    ]);

    return {
      object: root,
      defaultCam: { az: 34, el: 22, dist: 8.6, target: [0.3, 0.9, 0.2] },
      update: function () {
        var th = THREE.MathUtils.degToRad(Number(state.params.angle || 68));
        var ph = THREE.MathUtils.degToRad(Number(state.params.elev || 24));
        var lenA = 2.15, lenB = 1.95;
        var vecA = H.V(lenA * Math.cos(ph), lenA * Math.sin(ph), 0.25);
        var vecB = H.V(lenB * Math.cos(th), 0.22, lenB * Math.sin(th));
        var cross = new THREE.Vector3().crossVectors(vecB, vecA).multiplyScalar(0.52);
        var sum = vecA.clone().add(vecB);

        H.setArrow(arrowA, O, vecA);
        H.setArrow(arrowB, O, vecB);
        var showC = !!Number(state.params.showCross);
        arrowCross.visible = showC && cross.length() > 0.05;
        if (showC) H.setArrow(arrowCross, O, cross);

        H.updateLine(dropA, [[vecA.x, vecA.y, vecA.z], [vecA.x, 0, vecA.z], [0, 0, 0]]);
        H.updateLine(sumA, [vecA, sum]);
        H.updateLine(sumB, [vecB, sum]);

        var pos = quadGeo.attributes.position.array;
        var verts = [O, vecA, sum, O, sum, vecB];
        verts.forEach(function (v, idx) {
          pos[idx * 3] = v.x; pos[idx * 3 + 1] = v.y; pos[idx * 3 + 2] = v.z;
        });
        quadGeo.attributes.position.needsUpdate = true;
        quadGeo.computeVertexNormals();

        var areaVal = new THREE.Vector3().crossVectors(vecA, vecB).length();
        ctx.setCorner('tr', '|u × v| = ' + areaVal.toFixed(2));

        lblX.place(H.V(3.55, 0, 0), true);
        lblY.place(H.V(0, 3.35, 0), true);
        lblZ.place(H.V(0, 0, 3.55), true);
        lblA.place(vecA.clone().add(H.V(0.18, 0.16, 0)), true);
        lblB.place(vecB.clone().add(H.V(0.14, 0.16, 0.16)), true);
        lblC.place(cross.clone().add(H.V(0.16, 0.18, 0)), showC && cross.length() > 0.08);
      }
    };
  });

  /* ============================================================
     内置场景 3：surface（3D 高等数学与 AI 梯度下降曲面教材）
     支持 mode: "loss"（梯度下降） | "ripple"（干涉波场） | "saddle"（马鞍面）
     ============================================================ */
  registry.set('surface', function (ctx) {
    var THREE = ctx.THREE, H = ctx.helpers, theme = ctx.theme, P = ctx.params;
    var root = new THREE.Group();
    H.makeFloorGrid(root, 6.4, 16, -0.95);

    var seg = 56, span = 5.2;
    var geo = new THREE.PlaneGeometry(span, span, seg, seg);
    geo.rotateX(-Math.PI / 2);
    var count = geo.attributes.position.count;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));

    var surfMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: theme.isLight ? 0.88 : 0.84,
      side: THREE.DoubleSide
    });
    var wireMat = new THREE.MeshBasicMaterial({
      color: theme.isLight ? '#1E293B' : '#E2E8F0',
      wireframe: true,
      transparent: true,
      opacity: theme.isLight ? 0.12 : 0.10
    });
    var mesh = new THREE.Mesh(geo, surfMat);
    var wire = new THREE.Mesh(geo, wireMat);
    root.add(mesh, wire);

    // 梯度下降探针小球、轨迹与负梯度切向量箭头
    var ball = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 24), H.triMat(theme.accent2));
    var gradArrow = H.makeArrow(root, theme.accent2, { r: 0.038, head: 0.2, overlay: true });
    var pathLine = H.makeLine(root, [[0, 0, 0], [0, 0, 0]], theme.accent2, false, 0.92);
    root.add(ball);

    var lblBall = ctx.addLabel('−∇L(θ)', 'math accent2');
    var lblMin = ctx.addLabel('全局最优 θ*', 'accent3');

    var state = ctx.state;
    if (!state.params.fn) state.params.fn = P.fn || 'loss';
    if (state.params.stepK === undefined) state.params.stepK = P.stepK != null ? Number(P.stepK) : 0.58;

    function evalFn(x, z, mode, phase) {
      if (mode === 'saddle') return 0.22 * (x * x - z * z);
      if (mode === 'ripple') {
        var r = Math.sqrt(x * x + z * z) * 2.3 + 1e-4;
        return 1.18 * (Math.sin(r - phase) / (1 + r * 0.36)) + 0.1;
      }
      // loss: 非凸损失曲面 + 全局极小谷底在 (0.95, 0.75)
      var dx = x - 0.95, dz = z - 0.75;
      var bowl = 0.22 * (x * x + z * z);
      var well = -1.28 * Math.exp(-(dx * dx + dz * dz) * 0.92);
      var bump = 0.52 * Math.exp(-((x + 0.85) * (x + 0.85) + (z + 0.65) * (z + 0.65)) * 1.2);
      return bowl + well + bump + 0.35;
    }

    var cLow = theme.accent3.clone();
    var cMid = theme.accent.clone();
    var cHigh = theme.accent2.clone();
    var tmpCol = new THREE.Color();

    function rebuildSurface(mode, phase) {
      var pos = geo.attributes.position;
      var col = geo.attributes.color;
      for (var i = 0; i < pos.count; i++) {
        var x = pos.getX(i), z = pos.getZ(i);
        var y = evalFn(x, z, mode, phase);
        pos.setY(i, y);
        var t = Math.max(0, Math.min(1, (y + 0.85) / 2.25));
        if (t < 0.5) tmpCol.copy(cLow).lerp(cMid, t * 2);
        else tmpCol.copy(cMid).lerp(cHigh, (t - 0.5) * 2);
        col.setXYZ(i, tmpCol.r, tmpCol.g, tmpCol.b);
      }
      pos.needsUpdate = true;
      col.needsUpdate = true;
      geo.computeVertexNormals();
    }

    ctx.setCorner('tl', 'FIG 3.2 · 连续三维场与梯度几何');
    ctx.setControls([
      { type: 'choice', key: 'fn', options: [['loss', '损失曲面'], ['ripple', '波动干涉'], ['saddle', '鞍点流形']] },
      { type: 'slider', key: 'stepK', label: '迭代步', min: 0.05, max: 1.0, step: 0.01, fmt: function (v) { return Math.round(v * 40) + ' ep'; } },
      { type: 'cam', label: '等轴视角', cam: { az: 38, el: 27, dist: 8.6, target: [0, 0.1, 0] } }
    ]);

    var lastMode = '';
    return {
      object: root,
      defaultCam: { az: 38, el: 27, dist: 8.6, target: [0, 0.1, 0] },
      update: function (t, _dt, exporting) {
        var mode = state.params.fn || 'loss';
        var phase = exporting ? 0.6 : t * 1.8;
        if (mode !== lastMode || mode === 'ripple') {
          rebuildSurface(mode, mode === 'ripple' ? phase : 0);
          lastMode = mode;
        }
        if (mode === 'loss') {
          // 计算从 (-1.55, -1.25) 沿负梯度滑向全局极小点的轨迹
          var px = -1.55, pz = -1.25, lr = 0.16, eps = 0.03;
          var maxSteps = Math.max(2, Math.round(Number(state.params.stepK || 0.58) * 36));
          var pts = [];
          var gx = 0, gz = 0;
          for (var s = 0; s <= maxSteps; s++) {
            var py = evalFn(px, pz, 'loss', 0) + 0.06;
            pts.push(H.V(px, py, pz));
            gx = (evalFn(px + eps, pz, 'loss', 0) - evalFn(px - eps, pz, 'loss', 0)) / (2 * eps);
            gz = (evalFn(px, pz + eps, 'loss', 0) - evalFn(px, pz - eps, 'loss', 0)) / (2 * eps);
            if (s < maxSteps) { px -= lr * gx; pz -= lr * gz; }
          }
          var curPt = pts[pts.length - 1];
          ball.visible = true;
          pathLine.visible = true;
          ball.position.copy(curPt).add(H.V(0, 0.08, 0));
          H.updateLine(pathLine, pts);
          var gVec = H.V(-gx * 0.85, -(gx * gx + gz * gz) * 0.45, -gz * 0.85);
          H.setArrow(gradArrow, ball.position, gVec);
          lblBall.place(ball.position.clone().add(H.V(0.25, 0.34, 0)), true);
          var minY = evalFn(0.95, 0.75, 'loss', 0);
          lblMin.place(H.V(0.95, minY - 0.25, 0.75), true);
          ctx.setCorner('tr', 'L(θ) = ' + (curPt.y - 0.06).toFixed(3));
        } else {
          ball.visible = false;
          gradArrow.visible = false;
          pathLine.visible = false;
          lblBall.place(H.V(0, 0, 0), false);
          lblMin.place(H.V(0, 0, 0), false);
          ctx.setCorner('tr', mode === 'saddle' ? 'z = x² − y²（鞍点）' : 'z = sin(kr) / (1 + αr)');
        }
      }
    };
  });

  /* ============================================================
     内置场景 4：architecture（3D 系统架构立体分层与弹簧爆炸拆解图）
     技术架构分享与系统带教专用
     ============================================================ */
  registry.set('architecture', function (ctx) {
    var THREE = ctx.THREE, H = ctx.helpers, theme = ctx.theme, P = ctx.params;
    var root = new THREE.Group();
    var rawLayers = Array.isArray(P.layers) && P.layers.length ? P.layers : [
      { name: '交互入口层', sub: '演讲者视图 · 手机遥控 · 访客同屏' },
      { name: '状态同步内核', sub: 'BroadcastChannel · data-sync · 光标笔迹' },
      { name: '3D 教材渲染层', sub: 'WebGL 三阶着色 · 屏幕空间矢量投影' },
      { name: '离线交付底座', sub: '零依赖 ZIP 包 · 高清 PPTX 导出' }
    ];
    var colors = [theme.accent, theme.accent3, theme.accent2, theme.isLight ? new THREE.Color('#6366F1') : new THREE.Color('#A78BFA')];
    var plates = [];
    var labels = [];
    var n = rawLayers.length;

    rawLayers.forEach(function (item, idx) {
      var title = typeof item === 'string' ? item : item.name;
      var sub = typeof item === 'object' && item.sub ? item.sub : '';
      var col = item.color ? new THREE.Color(item.color) : colors[idx % colors.length];
      var w = 3.9 - idx * 0.14;
      var d = 2.55 - idx * 0.08;
      var g = new THREE.Group();
      var mat = H.triMat(col, { opacity: 0.94 });
      var slab = new THREE.Mesh(H.roundedPlateGeo(w, 0.22, d, 0.2), mat);
      g.add(slab);

      // 板面内部微缩模块积木，增强精密工业感
      var chipCount = 3;
      for (var c = 0; c < chipCount; c++) {
        var cw = (w - 0.7) / chipCount;
        var chip = new THREE.Mesh(
          H.roundedPlateGeo(cw - 0.12, 0.09, d * 0.48, 0.08),
          H.triMat(col.clone().lerp(new THREE.Color('#FFFFFF'), 0.22), { opacity: 0.92 })
        );
        chip.position.set(-((chipCount - 1) * cw) / 2 + c * cw, 0.15, -0.18);
        g.add(chip);
      }

      var baseY = ((n - 1) / 2 - idx) * 0.68;
      g.position.y = baseY;
      g.userData = { idx: idx, baseY: baseY, mat: mat, pickIndex: idx + 1 };
      root.add(g);
      plates.push(g);
      labels.push({
        lbl: ctx.addLabel('0' + (idx + 1) + ' · ' + title, idx === 0 ? 'accent' : ''),
        title: title,
        sub: sub,
        w: w
      });
    });

    // 层间垂直数据流光柱与脉冲粒子
    var pillarCoords = [[-1.1, -0.6], [1.1, -0.6], [-1.1, 0.6], [1.1, 0.6]];
    var pulses = [];
    pillarCoords.forEach(function (xz, pi) {
      var line = H.makeLine(root, [[xz[0], -1.8, xz[1]], [xz[0], 1.8, xz[1]]], theme.accent, true, 0.35);
      var dot = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 12), new THREE.MeshBasicMaterial({ color: pi % 2 ? theme.accent3 : theme.accent }));
      dot.position.set(xz[0], 0, xz[1]);
      root.add(dot);
      pulses.push({ dot: dot, line: line, xz: xz, phase: pi * 0.27 });
    });

    var state = ctx.state;
    if (state.params.explode === undefined) state.params.explode = P.explode ? 1 : 0;
    if (state.params.focus === undefined) state.params.focus = P.focus != null ? Number(P.focus) : 0;

    var curExplode = Number(state.params.explode);
    var velExplode = 0;

    ctx.setCorner('tl', P.kicker || 'ARCHITECTURE · 立体分层拓扑');
    var focusOpts = [['0', '全部层级']].concat(rawLayers.map(function (it, i) {
      return [String(i + 1), 'L' + (i + 1)];
    }));
    ctx.setControls([
      { type: 'toggle', key: 'explode', labelOn: '✓ 爆炸拆解态', labelOff: '爆炸拆解视图' },
      { type: 'choice', key: 'focus', options: focusOpts },
      { type: 'cam', label: '等轴立体', cam: { az: 34, el: 23, dist: 9.2, target: [0.75, -0.05, 0] } },
      { type: 'cam', label: '剖面平视', cam: { az: 6, el: 6, dist: 9.0, target: [0.75, -0.05, 0] } }
    ]);

    return {
      object: root,
      defaultCam: { az: 34, el: 23, dist: 9.2, target: [0.75, -0.05, 0] },
      onPick: function (hit) {
        var cur = Number(state.params.focus || 0);
        ctx.setParam('focus', cur === hit ? 0 : hit);
        if (!Number(state.params.explode)) ctx.setParam('explode', 1);
      },
      onStep: function (stepIdx) {
        ctx.setParam('focus', stepIdx > 0 && stepIdx <= n ? stepIdx : 0);
        if (stepIdx > 0) ctx.setParam('explode', 1);
      },
      update: function (t, dt, exporting) {
        var targetEx = Number(state.params.explode) ? 1 : 0;
        if (exporting) {
          curExplode = targetEx;
        } else {
          velExplode += (-(curExplode - targetEx) * 72 - velExplode * 16) * Math.min(dt, 0.05);
          curExplode += velExplode * Math.min(dt, 0.05);
        }
        var focus = Number(state.params.focus || 0);
        var spread = 0.68 + curExplode * 0.52;
        var topY = ((n - 1) / 2) * spread;

        plates.forEach(function (g, idx) {
          var y = ((n - 1) / 2 - idx) * spread;
          g.position.y = y;
          var isFocused = focus === 0 || focus === idx + 1;
          var lit = focus === idx + 1 ? 0.95 : 0;
          g.traverse(function (m) {
            if (m.isMesh && m.material && m.material.uniforms) {
              m.material.uniforms.uLit.value = lit;
              m.material.uniforms.uOpacity.value = isFocused ? 0.95 : 0.26;
            }
          });
          var lObj = labels[idx];
          lObj.lbl.el.className = 'd3-lbl' + (focus === idx + 1 ? ' accent' : '');
          lObj.lbl.el.style.opacity = isFocused ? '1' : '0.35';
          lObj.lbl.place(H.V(lObj.w / 2 + 0.25, y + 0.05, 0), true, 'left');
        });

        pulses.forEach(function (p) {
          H.updateLine(p.line, [[p.xz[0], -topY, p.xz[1]], [p.xz[0], topY, p.xz[1]]]);
          var u = exporting ? ((p.phase + 0.35) % 1) : ((t * 0.45 + p.phase) % 1);
          p.dot.position.y = -topY + u * (topY * 2);
        });

        var activeMeta = focus > 0 && labels[focus - 1] ? (labels[focus - 1].title + (labels[focus - 1].sub ? ' · ' + labels[focus - 1].sub : '')) : '';
        ctx.setCorner('tr', focus > 0 ? activeMeta : (targetEx ? '已拆解 · 点击任意层板聚焦' : '点击层板可拆解聚焦'));
      }
    };
  });

  /* ============================================================
     内置场景 5：orbit（3D 核心生态 / 原子分子轨道模型）
     ============================================================ */
  registry.set('orbit', function (ctx) {
    var THREE = ctx.THREE, H = ctx.helpers, theme = ctx.theme, P = ctx.params;
    var root = new THREE.Group();
    var items = Array.isArray(P.items) && P.items.length ? P.items : ['感知采集', '推理引擎', '知识图谱', '执行沙箱', '双屏呈现'];
    var centerText = P.center || '核心中枢';

    var core = new THREE.Mesh(new THREE.SphereGeometry(0.62, 32, 32), H.triMat(theme.accent, { lit: 0.35 }));
    root.add(core);
    var lblCore = ctx.addLabel(centerText, 'accent');

    var sats = [];
    items.forEach(function (name, i) {
      var tiltX = (i % 3 - 1) * 0.36;
      var tiltZ = ((i + 1) % 3 - 1) * 0.28;
      var radius = 2.25 + (i % 2) * 0.32;
      var ringGeo = new THREE.TorusGeometry(radius, 0.014, 12, 84);
      var ringMat = new THREE.MeshBasicMaterial({ color: theme.gridMain, transparent: true, opacity: theme.isLight ? 0.55 : 0.36 });
      var ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2 + tiltX;
      ring.rotation.y = tiltZ;
      root.add(ring);

      var col = [theme.accent3, theme.accent2, theme.accent][i % 3];
      var sat = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 24), H.triMat(col));
      sat.userData.pickIndex = i + 1;
      var bond = H.makeLine(root, [[0, 0, 0], [1, 0, 0]], col, true, 0.45);
      root.add(sat);
      sats.push({
        mesh: sat,
        bond: bond,
        lbl: ctx.addLabel(name, ''),
        radius: radius,
        tiltX: tiltX,
        tiltZ: tiltZ,
        baseAngle: (i / items.length) * Math.PI * 2
      });
    });

    var state = ctx.state;
    if (state.params.focus === undefined) state.params.focus = 0;

    ctx.setCorner('tl', P.kicker || 'ORBIT · 核心拓扑与轨道耦合');
    var opts = [['0', '全局协同']].concat(items.map(function (nm, i) { return [String(i + 1), nm]; }));
    ctx.setControls([
      { type: 'choice', key: 'focus', options: opts }
    ]);

    return {
      object: root,
      defaultCam: { az: 24, el: 20, dist: 7.8, target: [0, 0, 0] },
      onPick: function (hit) {
        var cur = Number(state.params.focus || 0);
        ctx.setParam('focus', cur === hit ? 0 : hit);
      },
      onStep: function (s) { ctx.setParam('focus', s); },
      update: function (t, _dt, exporting) {
        var spin = exporting ? 0.4 : t * 0.32;
        var focus = Number(state.params.focus || 0);
        lblCore.place(H.V(0, 0.92, 0), true);

        sats.forEach(function (s, idx) {
          var ang = s.baseAngle + spin * (idx % 2 ? 0.85 : 1.1);
          var p = H.V(Math.cos(ang) * s.radius, 0, Math.sin(ang) * s.radius);
          p.applyEuler(new THREE.Euler(s.tiltX, s.tiltZ, 0));
          s.mesh.position.copy(p);
          H.updateLine(s.bond, [[0, 0, 0], p]);
          var active = focus === 0 || focus === idx + 1;
          s.mesh.material.uniforms.uLit.value = focus === idx + 1 ? 1 : 0;
          s.mesh.material.uniforms.uOpacity.value = active ? 1 : 0.25;
          s.mesh.scale.setScalar(focus === idx + 1 ? 1.28 : 1);
          s.lbl.el.className = 'd3-lbl' + (focus === idx + 1 ? ' accent2' : '');
          s.lbl.el.style.opacity = active ? '1' : '0.32';
          s.lbl.place(p.clone().add(H.V(0, 0.38, 0)), true);
        });
      }
    };
  });

  /* ============================================================
     内置场景 6：morph（3D 粒子流形演化：星系 / 球体 / 环面 / 双螺旋 / 晶格）
     致敬 Parag08/threejs-slides
     ============================================================ */
  registry.set('morph', function (ctx) {
    var THREE = ctx.THREE, theme = ctx.theme, P = ctx.params;
    var root = new THREE.Group();
    var N = Math.min(5000, Number(P.count || 3600));
    var shapes = Array.isArray(P.shapes) && P.shapes.length ? P.shapes : ['galaxy', 'helix', 'torus', 'sphere'];

    function seeded(seed) {
      var s = seed >>> 0 || 1;
      return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    }

    function makeShape(kind) {
      var rnd = seeded(42);
      var arr = new Float32Array(N * 3);
      var golden = Math.PI * (3 - Math.sqrt(5));
      for (var i = 0; i < N; i++) {
        var x = 0, y = 0, z = 0;
        if (kind === 'sphere') {
          var sy = 1 - (i / (N - 1)) * 2;
          var sr = Math.sqrt(Math.max(0, 1 - sy * sy));
          var sth = golden * i;
          var rad = 2.15 + (rnd() - 0.5) * 0.08;
          x = Math.cos(sth) * sr * rad; y = sy * rad; z = Math.sin(sth) * sr * rad;
        } else if (kind === 'torus') {
          var u = rnd() * Math.PI * 2, v = rnd() * Math.PI * 2;
          var R = 1.95, r = 0.68;
          x = (R + r * Math.cos(v)) * Math.cos(u);
          y = r * Math.sin(v);
          z = (R + r * Math.cos(v)) * Math.sin(u);
        } else if (kind === 'helix') {
          var strand = i % 3;
          var ht = rnd();
          var ang = ht * Math.PI * 5.5;
          y = (ht - 0.5) * 4.4;
          if (strand < 2) {
            var off = strand * Math.PI;
            x = Math.cos(ang + off) * 1.35 + (rnd() - 0.5) * 0.08;
            z = Math.sin(ang + off) * 1.35 + (rnd() - 0.5) * 0.08;
          } else {
            var rung = Math.floor(ht * 18) / 18;
            var ra = rung * Math.PI * 5.5;
            var lerpK = rnd() * 2 - 1;
            x = Math.cos(ra) * 1.35 * lerpK;
            y = (rung - 0.5) * 4.4;
            z = Math.sin(ra) * 1.35 * lerpK;
          }
        } else if (kind === 'cube') {
          var side = Math.cbrt(N);
          var ix = (i % side) / side - 0.5;
          var iy = (Math.floor(i / side) % side) / side - 0.5;
          var iz = (Math.floor(i / (side * side)) % side) / side - 0.5;
          x = ix * 3.2; y = iy * 3.2; z = iz * 3.2;
        } else {
          // galaxy
          var arm = i % 4;
          var gr = Math.pow(rnd(), 0.68) * 2.9;
          var ga = (arm / 4) * Math.PI * 2 + gr * 1.35 + (rnd() - 0.5) * 0.42;
          x = Math.cos(ga) * gr;
          z = Math.sin(ga) * gr;
          y = (rnd() - 0.5) * 0.42 * (1 - gr / 3.4);
        }
        arr[i * 3] = x; arr[i * 3 + 1] = y; arr[i * 3 + 2] = z;
      }
      return arr;
    }

    var targets = shapes.map(makeShape);
    var curPos = new Float32Array(targets[0]);
    var colors = new Float32Array(N * 3);
    var pal = [theme.accent, theme.accent2, theme.accent3];
    for (var i = 0; i < N; i++) {
      var c = pal[i % 3];
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(curPos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    // 生成柔和圆形发光粒子贴图
    var spriteCanvas = document.createElement('canvas');
    spriteCanvas.width = spriteCanvas.height = 64;
    var sg = spriteCanvas.getContext('2d');
    var grd = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.38, 'rgba(255,255,255,0.62)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    sg.fillStyle = grd;
    sg.fillRect(0, 0, 64, 64);
    var tex = new THREE.CanvasTexture(spriteCanvas);

    var mat = new THREE.PointsMaterial({
      size: P.size || 0.095,
      map: tex,
      vertexColors: true,
      transparent: true,
      opacity: theme.isLight ? 0.85 : 0.92,
      depthWrite: false,
      blending: theme.isLight ? THREE.NormalBlending : THREE.AdditiveBlending
    });
    var pts = new THREE.Points(geo, mat);
    root.add(pts);

    var shapeNames = { galaxy: '星系流形', helix: '双螺旋结构', torus: '超环面拓扑', sphere: '斐波那契球', cube: '三维晶格' };
    var state = ctx.state;
    if (!state.params.shape) state.params.shape = shapes[0];

    if (P.controls !== false) {
      ctx.setControls([
        {
          type: 'choice',
          key: 'shape',
          options: shapes.map(function (s) { return [s, shapeNames[s] || s]; })
        }
      ]);
    }

    return {
      object: root,
      defaultCam: { az: 20, el: 18, dist: P.dist || 7.2, target: [0, 0, 0] },
      onStep: function (s) {
        var nextShape = shapes[Math.min(shapes.length - 1, Math.max(0, s))];
        ctx.setParam('shape', nextShape);
      },
      update: function (t, dt, exporting) {
        var idx = Math.max(0, shapes.indexOf(state.params.shape));
        var dst = targets[idx] || targets[0];
        var alpha = exporting ? 1 : (1 - Math.exp(-dt * 5.2));
        var pos = geo.attributes.position.array;
        for (var k = 0; k < pos.length; k++) {
          pos[k] += (dst[k] - pos[k]) * alpha;
        }
        geo.attributes.position.needsUpdate = true;
        pts.rotation.y = exporting ? 0.45 : t * 0.16;
      }
    };
  });

  /* ============================================================
     内置场景 7：globe（3D 点阵地球与多节点大圆飞线）
     ============================================================ */
  registry.set('globe', function (ctx) {
    var THREE = ctx.THREE, H = ctx.helpers, theme = ctx.theme, P = ctx.params;
    var root = new THREE.Group();
    var R = Number(P.radius || 2.05);

    // 球体底座与斐波那契点阵
    var sphere = new THREE.Mesh(
      new THREE.SphereGeometry(R * 0.985, 36, 36),
      H.triMat(theme.isLight ? '#E2E8F0' : '#151C2C', { opacity: 0.95 })
    );
    root.add(sphere);

    var dotCount = 1800;
    var dotPos = new Float32Array(dotCount * 3);
    var golden = Math.PI * (3 - Math.sqrt(5));
    for (var i = 0; i < dotCount; i++) {
      var y = 1 - (i / (dotCount - 1)) * 2;
      var rr = Math.sqrt(1 - y * y);
      var th = golden * i;
      dotPos[i * 3] = Math.cos(th) * rr * R;
      dotPos[i * 3 + 1] = y * R;
      dotPos[i * 3 + 2] = Math.sin(th) * rr * R;
    }
    var dotGeo = new THREE.BufferGeometry();
    dotGeo.setAttribute('position', new THREE.BufferAttribute(dotPos, 3));
    var dots = new THREE.Points(dotGeo, new THREE.PointsMaterial({
      size: 0.032,
      color: theme.isLight ? '#64748B' : '#60A5FA',
      transparent: true,
      opacity: 0.65
    }));
    root.add(dots);

    function latLngToVec3(lat, lng, rad) {
      var phi = THREE.MathUtils.degToRad(90 - lat);
      var theta = THREE.MathUtils.degToRad(lng + 180);
      return H.V(
        -rad * Math.sin(phi) * Math.cos(theta),
        rad * Math.cos(phi),
        rad * Math.sin(phi) * Math.sin(theta)
      );
    }

    var points = Array.isArray(P.points) && P.points.length ? P.points : [
      { lat: 22.3, lng: 114.17, label: '香港 HK' },
      { lat: 43.23, lng: 76.88, label: '阿拉木图 KAZ' },
      { lat: 3.14, lng: 101.68, label: '吉隆坡 MY' },
      { lat: 1.35, lng: 103.82, label: '新加坡 SG' },
      { lat: 39.9, lng: 116.4, label: '北京 BJ' }
    ];

    var nodeLabels = [];
    var nodeVecs = points.map(function (pt, idx) {
      var v = latLngToVec3(pt.lat, pt.lng, R * 1.01);
      var marker = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 16), new THREE.MeshBasicMaterial({ color: idx === 0 ? theme.accent2 : theme.accent3 }));
      marker.position.copy(v);
      root.add(marker);
      nodeLabels.push({ v: v, lbl: ctx.addLabel(pt.label, idx === 0 ? 'accent2' : '') });
      return v;
    });

    var pulses = [];
    for (var a = 1; a < nodeVecs.length; a++) {
      var p0 = nodeVecs[0], p1 = nodeVecs[a];
      var mid = p0.clone().add(p1).multiplyScalar(0.5).normalize().multiplyScalar(R * 1.34);
      var curve = new THREE.QuadraticBezierCurve3(p0, mid, p1);
      var cPts = curve.getPoints(36);
      H.makeLine(root, cPts, a % 2 ? theme.accent2 : theme.accent3, false, 0.78);
      var pulse = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 12), new THREE.MeshBasicMaterial({ color: '#FFFFFF' }));
      root.add(pulse);
      pulses.push({ curve: curve, mesh: pulse, offset: a * 0.23 });
    }

    ctx.setCorner('tl', P.kicker || 'GLOBAL TOPOLOGY · 跨区域节点互联');

    return {
      object: root,
      defaultCam: { az: -28, el: 18, dist: 6.4, target: [0, 0, 0] },
      update: function (t, _dt, exporting) {
        root.rotation.y = exporting ? -1.45 : (-1.45 + Math.sin(t * 0.25) * 0.28);
        root.updateMatrixWorld();
        pulses.forEach(function (p) {
          var u = exporting ? 0.55 : ((t * 0.42 + p.offset) % 1);
          p.mesh.position.copy(p.curve.getPoint(u));
        });
        var camDir = ctx.camera.position.clone().normalize();
        nodeLabels.forEach(function (nl) {
          var worldV = nl.v.clone().applyMatrix4(root.matrixWorld);
          var facing = worldV.clone().normalize().dot(camDir) > 0.15;
          nl.lbl.place(worldV.clone().multiplyScalar(1.08), facing);
        });
      }
    };
  });

  /* ============================================================
     内置场景 8：bars3d（3D 立体柱状对比图 · 咨询级单项高亮法则）
     ============================================================ */
  registry.set('bars3d', function (ctx) {
    var THREE = ctx.THREE, H = ctx.helpers, theme = ctx.theme, P = ctx.params;
    var root = new THREE.Group();
    var data = Array.isArray(P.data) && P.data.length ? P.data : [
      { label: '传统 PPTX', value: 28 },
      { label: '静态 HTML', value: 62 },
      { label: 'DeckStage 3D', value: 96, highlight: true }
    ];
    var unit = P.unit || '';
    var maxVal = Math.max.apply(null, data.map(function (d) { return Number(d.value) || 1; })) || 1;
    var anyHi = data.some(function (d) { return !!d.highlight; });

    H.makeFloorGrid(root, 7.2, 14, 0);
    var gap = Math.min(1.35, 5.2 / Math.max(1, data.length));
    var bars = [];

    data.forEach(function (d, i) {
      var h = Math.max(0.12, (Number(d.value) / maxVal) * 2.85);
      var x = (i - (data.length - 1) / 2) * gap;
      var hi = anyHi ? !!d.highlight : i === data.length - 1;
      var col = hi ? theme.accent : (theme.isLight ? new THREE.Color('#94A3B8') : new THREE.Color('#475569'));
      var mat = H.triMat(col, { lit: hi ? 0.35 : 0 });
      var mesh = new THREE.Mesh(H.roundedPlateGeo(gap * 0.56, 1, gap * 0.56, 0.1), mat);
      mesh.position.set(x, h / 2, 0);
      mesh.scale.y = h;
      root.add(mesh);
      bars.push({
        mesh: mesh,
        targetH: h,
        x: x,
        hi: hi,
        valLbl: ctx.addLabel(d.value + unit, hi ? 'accent' : ''),
        catLbl: ctx.addLabel(d.label, 'muted')
      });
    });

    var enteredAt = performance.now();
    return {
      object: root,
      defaultCam: { az: 24, el: 19, dist: 8.2, target: [0, 1.1, 0] },
      onEnter: function () { enteredAt = performance.now(); },
      update: function (_t, _dt, exporting) {
        var elapsed = exporting ? 1 : Math.min(1, (performance.now() - enteredAt) / 900);
        var ease = 1 - Math.pow(1 - elapsed, 3);
        bars.forEach(function (b) {
          var ch = Math.max(0.05, b.targetH * ease);
          b.mesh.scale.y = ch;
          b.mesh.position.y = ch / 2;
          b.valLbl.place(H.V(b.x, ch + 0.28, 0), true);
          b.catLbl.place(H.V(b.x, -0.26, gap * 0.42), true);
        });
      }
    };
  });

  /* ============================================================
     容器挂载与双屏状态同步控制器
     ============================================================ */
  function parseJSON(raw) {
    if (!raw) return {};
    try { return JSON.parse(raw); } catch (e) { return {}; }
  }

  function isMirrorDoc() {
    return document.documentElement.hasAttribute('data-mirror')
      || /[?&]visitor\b/.test(location.search)
      || !!(document.body && document.body.classList.contains('stage-audience'));
  }

  function mountOne(el) {
    if (el.__deck3d) return el.__deck3d;
    var THREE = window.THREE;
    var sceneName = el.getAttribute('data-3d') || el.getAttribute('data-scene') || 'architecture';
    var factory = registry.get(sceneName) || registry.get('architecture');
    var params = parseJSON(el.getAttribute('data-params'));
    var theme = readTheme(el);

    // 准备内部 DOM 结构：Canvas + 悬浮投影标签层 + 角落题注 + 交互控制栏 + data-sync 状态锚点
    var canvas = document.createElement('canvas');
    canvas.className = 'd3-canvas';
    var labelLayer = document.createElement('div');
    labelLayer.className = 'd3-labels';
    var cornerTL = document.createElement('div');
    cornerTL.className = 'd3-corner tl';
    var cornerTR = document.createElement('div');
    cornerTR.className = 'd3-corner tr';
    var hud = document.createElement('div');
    hud.className = 'd3-hud';
    var syncNode = el.querySelector('.d3-sync-state');
    if (!syncNode) {
      syncNode = document.createElement('i');
      syncNode.className = 'd3-sync-state';
      syncNode.hidden = true;
      el.appendChild(syncNode);
    }
    el.classList.add('deck-3d');
    el.append(canvas, labelLayer, cornerTL, cornerTR, hud);

    var renderer = null;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: canvas,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true
      });
    } catch (err) {
      cornerTL.textContent = '3D 预览不可用（当前环境未开启 WebGL）';
      return null;
    }
    renderer.setClearColor(0x000000, 0);

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(28, 16 / 9, 0.1, 200);
    var helpers = createHelpers(THREE, theme);

    var state = {
      cam: { az: 28, el: 18, dist: 9, target: [0, 0, 0] },
      params: {}
    };
    var curCam = { az: 28, el: 18, dist: 9, target: [0, 0, 0] };
    var labels = [];
    var hudUpdaters = [];
    var dirty = true;
    var lastSyncWrite = 0;

    function addLabel(htmlText, cls) {
      var d = document.createElement('div');
      d.className = 'd3-lbl' + (cls ? ' ' + cls : '');
      d.innerHTML = htmlText;
      d.style.display = 'none';
      labelLayer.appendChild(d);
      var item = {
        el: d,
        world: new THREE.Vector3(),
        visible: false,
        align: 'center',
        place: function (vec3, show, align) {
          this.world.copy(vec3);
          this.visible = show !== false;
          this.align = align || 'center';
        }
      };
      labels.push(item);
      return item;
    }

    function writeSync(force) {
      if (isMirrorDoc()) return;
      var now = performance.now();
      if (!force && now - lastSyncWrite < 45) return;
      lastSyncWrite = now;
      var payload = JSON.stringify({
        cam: {
          az: Number(state.cam.az.toFixed(1)),
          el: Number(state.cam.el.toFixed(1)),
          dist: Number(state.cam.dist.toFixed(2)),
          target: state.cam.target
        },
        params: state.params
      });
      if (syncNode.getAttribute('data-s') !== payload) {
        syncNode.setAttribute('data-s', payload);
      }
    }

    function refreshHud() {
      hudUpdaters.forEach(function (fn) { fn(); });
    }

    function setParam(key, val, silentHud) {
      state.params[key] = val;
      dirty = true;
      if (!silentHud) refreshHud();
      writeSync(false);
    }

    function setControls(defs) {
      hud.textContent = '';
      hudUpdaters.length = 0;
      if (!defs || !defs.length || el.getAttribute('data-controls') === 'false') return;
      var leftGrp = document.createElement('div');
      leftGrp.className = 'd3-group';
      var rightGrp = document.createElement('div');
      rightGrp.className = 'd3-group';

      defs.forEach(function (def) {
        if (def.type === 'toggle') {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'd3-btn';
          b.onclick = function (e) {
            e.stopPropagation();
            setParam(def.key, Number(state.params[def.key]) ? 0 : 1);
          };
          hudUpdaters.push(function () {
            var on = !!Number(state.params[def.key]);
            b.classList.toggle('on', on);
            b.textContent = on ? def.labelOn : def.labelOff;
          });
          leftGrp.appendChild(b);
        } else if (def.type === 'choice') {
          def.options.forEach(function (opt) {
            var cb = document.createElement('button');
            cb.type = 'button';
            cb.className = 'd3-btn';
            cb.textContent = opt[1];
            cb.onclick = function (e) {
              e.stopPropagation();
              setParam(def.key, isNaN( Number(opt[0]) ) ? opt[0] : Number(opt[0]));
            };
            hudUpdaters.push(function () {
              cb.classList.toggle('on', String(state.params[def.key]) === String(opt[0]));
            });
            leftGrp.appendChild(cb);
          });
        } else if (def.type === 'slider') {
          var wrap = document.createElement('label');
          wrap.className = 'd3-slider';
          var sp = document.createElement('span');
          sp.textContent = def.label;
          var inp = document.createElement('input');
          inp.type = 'range';
          inp.min = String(def.min);
          inp.max = String(def.max);
          inp.step = String(def.step || 0.01);
          inp.value = String(state.params[def.key]);
          var valEl = document.createElement('b');
          inp.addEventListener('input', function (e) {
            e.stopPropagation();
            setParam(def.key, Number(inp.value));
          });
          inp.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
          inp.addEventListener('click', function (e) { e.stopPropagation(); });
          hudUpdaters.push(function () {
            var v = Number(state.params[def.key]);
            if (document.activeElement !== inp) inp.value = String(v);
            valEl.textContent = def.fmt ? def.fmt(v) : String(v);
          });
          wrap.append(sp, inp, valEl);
          leftGrp.appendChild(wrap);
        } else if (def.type === 'cam') {
          var camBtn = document.createElement('button');
          camBtn.type = 'button';
          camBtn.className = 'd3-btn';
          camBtn.textContent = def.label;
          camBtn.onclick = function (e) {
            e.stopPropagation();
            Object.assign(state.cam, def.cam);
            dirty = true;
            writeSync(true);
          };
          rightGrp.appendChild(camBtn);
        }
      });

      if (leftGrp.children.length) hud.appendChild(leftGrp);
      if (rightGrp.children.length) hud.appendChild(rightGrp);
      refreshHud();
    }

    var ctx = {
      THREE: THREE,
      el: el,
      scene: scene,
      camera: camera,
      renderer: renderer,
      theme: theme,
      params: params,
      helpers: helpers,
      state: state,
      addLabel: addLabel,
      setParam: setParam,
      setControls: setControls,
      isMirror: isMirrorDoc,
      setCorner: function (pos, txt) {
        if (pos === 'tl') cornerTL.textContent = txt || '';
        else cornerTR.textContent = txt || '';
      }
    };

    var inst = factory(ctx);
    scene.add(inst.object);
    if (inst.defaultCam) {
      Object.assign(state.cam, inst.defaultCam);
      Object.assign(curCam, inst.defaultCam);
      curCam.target = state.cam.target.slice();
    }

    function applySyncPayload(raw) {
      if (!raw) return;
      try {
        var parsed = JSON.parse(raw);
        if (parsed.cam) Object.assign(state.cam, parsed.cam);
        if (parsed.params) Object.assign(state.params, parsed.params);
        refreshHud();
        dirty = true;
      } catch (e) {}
    }

    // 挂载前若已收到镜像状态（如 Three.js 异步加载期间到达），先立即对齐初始相机与参数
    if (isMirrorDoc()) {
      var initialSync = el.getAttribute('data-3d-s') || syncNode.getAttribute('data-s');
      if (initialSync) applySyncPayload(initialSync);
    }

    // 监听观众屏 / 访客屏镜像同步属性变化（支持宿主 data-3d-s 与内部 .d3-sync-state data-s）
    var syncObserver = new MutationObserver(function (records) {
      if (!isMirrorDoc()) return;
      for (var i = records.length - 1; i >= 0; i--) {
        var r = records[i];
        var raw = r.target === el ? el.getAttribute('data-3d-s') : syncNode.getAttribute('data-s');
        if (raw) {
          applySyncPayload(raw);
          break;
        }
      }
    });
    syncObserver.observe(syncNode, { attributes: true, attributeFilter: ['data-s'] });
    syncObserver.observe(el, { attributes: true, attributeFilter: ['data-3d-s'] });

    // 鼠标拖拽旋转视角 & 点击 Raycaster 拾取部件
    var drag = null;
    var raycaster = new THREE.Raycaster();
    var ndc = new THREE.Vector2();

    function pickAt(clientX, clientY) {
      if (!inst.onPick) return 0;
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return 0;
      var nx = (clientX - rect.left) / rect.width;
      var ny = (clientY - rect.top) / rect.height;
      ndc.set(nx * 2 - 1, -(ny * 2 - 1));
      raycaster.setFromCamera(ndc, camera);
      var targets = [];
      inst.object.traverse(function (o) { if (o.isMesh) targets.push(o); });
      var hits = raycaster.intersectObjects(targets, false);
      for (var i = 0; i < hits.length; i++) {
        var p = hits[i].object;
        while (p) {
          if (p.userData && p.userData.pickIndex) return p.userData.pickIndex;
          p = p.parent;
        }
      }
      return 0;
    }

    if (el.getAttribute('data-orbit') !== 'false') {
      canvas.addEventListener('pointerdown', function (e) {
        if (isMirrorDoc() || e.button !== 0) return;
        e.stopPropagation();
        drag = { x: e.clientX, y: e.clientY, az: state.cam.az, el: state.cam.el, moved: false };
        canvas.classList.add('dragging');
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      });
      canvas.addEventListener('pointermove', function (e) {
        if (isMirrorDoc()) return;
        if (!drag) {
          if (inst.onPick) canvas.classList.toggle('pointing', pickAt(e.clientX, e.clientY) > 0);
          return;
        }
        var dx = e.clientX - drag.x;
        var dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        state.cam.az = drag.az - dx * 0.42;
        state.cam.el = Math.max(-25, Math.min(82, drag.el + dy * 0.34));
        dirty = true;
        writeSync(false);
      });
      var endDrag = function (e) {
        if (!drag) return;
        var wasMoved = drag.moved;
        drag = null;
        canvas.classList.remove('dragging');
        if (!wasMoved && inst.onPick && e && e.type === 'pointerup') {
          var hit = pickAt(e.clientX, e.clientY);
          inst.onPick(hit);
        }
        writeSync(true);
      };
      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', endDrag);
      canvas.addEventListener('click', function (e) { e.stopPropagation(); });
      canvas.addEventListener('wheel', function (e) {
        if (isMirrorDoc()) return;
        e.preventDefault();
        e.stopPropagation();
        state.cam.dist = Math.max(3.5, Math.min(24, state.cam.dist + (e.deltaY > 0 ? 0.55 : -0.55)));
        dirty = true;
        writeSync(false);
      }, { passive: false });
    }

    var lastW = 0, lastH = 0;
    var projVec = new THREE.Vector3();

    function applyCamera(dt, instant) {
      var k = instant ? 1 : (1 - Math.exp(-dt * 9));
      curCam.az += (state.cam.az - curCam.az) * k;
      curCam.el += (state.cam.el - curCam.el) * k;
      curCam.dist += (state.cam.dist - curCam.dist) * k;
      for (var i = 0; i < 3; i++) curCam.target[i] += (state.cam.target[i] - curCam.target[i]) * k;

      var a = THREE.MathUtils.degToRad(curCam.az);
      var e = THREE.MathUtils.degToRad(curCam.el);
      camera.position.set(
        curCam.target[0] + curCam.dist * Math.sin(a) * Math.cos(e),
        curCam.target[1] + curCam.dist * Math.sin(e),
        curCam.target[2] + curCam.dist * Math.cos(a) * Math.cos(e)
      );
      camera.lookAt(curCam.target[0], curCam.target[1], curCam.target[2]);
      camera.updateMatrixWorld();
    }

    function renderFrame(nowMs, dt, forceExport) {
      var w = el.clientWidth || 720;
      var h = el.clientHeight || 460;
      if (w !== lastW || h !== lastH) {
        lastW = w; lastH = h;
        var dpr = Math.min(window.devicePixelRatio || 1, 2);
        renderer.setPixelRatio(dpr);
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
      }
      var exporting = forceExport || document.body.classList.contains('exporting');
      applyCamera(dt, exporting);
      if (inst.update) inst.update(nowMs * 0.001, dt, exporting);
      renderer.render(scene, camera);

      // 更新 3D → 2D 屏幕空间 HTML 标签
      labels.forEach(function (item) {
        if (!item.visible) { item.el.style.display = 'none'; return; }
        projVec.copy(item.world).project(camera);
        if (projVec.z > 1) { item.el.style.display = 'none'; return; }
        var sx = (projVec.x * 0.5 + 0.5) * w;
        var sy = (-projVec.y * 0.5 + 0.5) * h;
        if (sx < -40 || sx > w + 40 || sy < -20 || sy > h + 20) {
          item.el.style.display = 'none';
          return;
        }
        item.el.style.display = '';
        var elW = item.el.offsetWidth || 64;
        if (item.align === 'left') {
          sx = Math.max(12, Math.min(Math.max(12, w - elW - 12), sx));
        } else {
          var half = Math.min(w * 0.45, elW * 0.5 + 10);
          sx = Math.max(half, Math.min(w - half, sx));
        }
        sy = Math.max(38, Math.min(h - 54, sy));
        item.el.style.left = sx.toFixed(1) + 'px';
        item.el.style.top = sy.toFixed(1) + 'px';
        item.el.style.transform = item.align === 'left' ? 'translate(0,-50%)' : 'translate(-50%,-50%)';
      });
      dirty = false;
    }

    var controller = {
      el: el,
      canvas: canvas,
      renderStatic: function () { renderFrame(1200, 0.016, true); },
      renderTick: function (now, dt) { renderFrame(now, dt, false); },
      step: function (n) { if (inst.onStep) inst.onStep(n); dirty = true; writeSync(true); },
      enter: function () { if (inst.onEnter) inst.onEnter(); dirty = true; },
      isActive: function () {
        var sl = el.closest('.slide');
        return !sl || sl.classList.contains('on');
      },
      isDirty: function () { return dirty; }
    };

    // 初次挂载立即渲染一帧静态终态，确保演讲者窗口缩略图克隆、离屏预览与导出立即可见
    controller.renderStatic();
    el.__deck3d = controller;
    instances.push(controller);
    return controller;
  }

  /* ---------- 全局帧循环：仅激活页运行，后台幻灯 0 GPU 占用 ---------- */
  var loopStarted = false;
  var lastTime = performance.now();
  function startLoop() {
    if (loopStarted) return;
    loopStarted = true;
    function tick(now) {
      var dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      var exporting = document.body.classList.contains('exporting');
      for (var i = 0; i < instances.length; i++) {
        var inst = instances[i];
        if (exporting) {
          if (inst.isDirty() || inst.isActive()) inst.renderStatic();
        } else if (inst.isActive() || inst.isDirty()) {
          inst.renderTick(now, dt);
        }
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function mountAll() {
    var nodes = Array.prototype.slice.call(document.querySelectorAll('[data-3d], [data-scene]'))
      .filter(function (n) { return !n.closest('.mini'); });
    if (!nodes.length) {
      readyResolve(true);
      return Promise.resolve(true);
    }
    return loadThree().then(function () {
      nodes.forEach(mountOne);
      startLoop();
      readyResolve(true);
      return true;
    }).catch(function (err) {
      console.warn('[Deck3D]', err);
      readyResolve(false);
      return false;
    });
  }

  document.addEventListener('deck:slide', function (e) {
    var sl = e.detail && e.detail.slide;
    if (!sl) return;
    instances.forEach(function (inst) {
      if (sl.contains(inst.el)) inst.enter();
    });
  });

  window.Deck3D = {
    register: function (name, factory) { registry.set(name, factory); },
    mountAll: mountAll,
    getInstance: function (el) { return el && el.__deck3d; },
    ready: readyPromise
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountAll);
  } else {
    mountAll();
  }
})();
