/* CatchFish OJ · 液态玻璃渲染器 v3.3 —— 「单画布 instanced」架构（20261129j）
 *   ⚠ 20261129e = 首个可用版：修复 initGL 里 `tex is not defined`
 *     （strict 模式下给未声明变量赋值 → initGL 抛错 → 玻璃从未启动过）。
 *   v3.2 = 质感升级（后被推翻：自造的 tint/白纱/柔光层 = 用户说的"叠了一层光影"）。
 *   v3.3 = 回到**纯 demo 数学**（自造层全部归零），并补齐 demo 的三个关键特征：
 *     ① mipmap 雾化 —— ★ demo 玻璃内部的"磨砂"根本不是 shader 里的模糊，
 *        而是 Three.js 默认 minFilter=LinearMipmapLinear + 自动生成 mipmap：
 *        壁纸 2560px 采样到 ~1440px 时 GPU 自动切 mip1 → 内部天然发软。
 *        v3.2 显式用 LINEAR（无 mipmap）→ 内部与背景严丝合缝 → 玻璃感消失。
 *        现在优先用 WebGL2（NPOT 也能 generateMipmap），退化到 WebGL1 时
 *        用半分辨率纹理近似同样的雾化。
 *     ② 列表条目 / chip 也纳入玻璃 —— demo 里最像玻璃的是那排细长玻璃条
 *        （44px 高、20px 折射带几乎占满整条 → 整条都在明显掰弯）；
 *        OJ 对应物：.section__list__item / .group-list__item / .chip-list__item。
 *     ③ demo 同款 1px 白包边 + 投影（outline 实现，跟随圆角，失败随类消失）。
 *   ⚠ 20261129g = 修 collect() 去重：同一元素命中多个选择器会被重复画。
 *   ⚠ 20261129h = 补 1px 包边；站点壁纸切到洛谷原图（tid1 背景已指向
 *     cdn.luogu.com.cn 的 luogu4-bg-l.jpg —— 之前存的是同图的重度压缩 webp，
 *     细线全糊，折射没东西可掰）。
 *
 * v3.1 新增（诊断版）：
 *   · 右下角角标变成「状态指示器」：启动中 / 等壁纸 N/80 / 就绪（N FPS · M 块玻璃）/
 *     停用（红色，直接报出原因，8 秒后撤走）—— 不用开 DevTools 就能看到玻璃死活；
 *   · ?glassbg=<url> 强制指定壁纸（写 localStorage 跨页生效，?glassbg=0 清除），
 *     并同步把页面背景换成同一张图 —— 匿名页面也能完整测试玻璃管线；
 *   · __cfGlassState() 一把抓状态；boot/probe 全程 try/catch，任何异常都落到 fail。
 *
 * ============================ 这一版到底改了什么 ============================
 *
 * v2 的架构是「每个玻璃元素里插一张 2D canvas」：一个共享 WebGL 上下文离屏渲染，
 * 再 drawImage 拷贝进元素自己的画布。它有三笔 unavoidable 的开销：
 *
 *   ① 滚动时每个可见元素都要走一遍「GL 渲染 → drawImage 拷贝」，
 *      N 个元素 = N 次 GL 调用 + N 次 2D 拷贝，还穿插着 canvas 样式写入，
 *      读写交错 → 每帧强制 reflow；
 *   ② 每个元素一张同尺寸的 2D 画布，显存和合成层开销随元素数线性涨；
 *   ③ 长卡片要拆「视口窗口」算偏移，逻辑复杂且容易错位。
 *
 * v3 换成用户验收过的 demo（WebGL Liquid Glass · 终极对齐版）的架构：
 *
 *   · 全屏只有 **一张** fixed 画布（pointer-events:none），挂在壁纸之上、
 *     所有内容之下（z-index:-1，树序在 body::before 之后 → 恰好压住壁纸）；
 *   · 所有玻璃元素是同一个 quad 的实例，每帧读一遍 getBoundingClientRect
 *     （只读不写 → 一帧只有一次 layout），填进一个动态顶点缓冲；
 *   · **每帧只发 1 次 draw call**，无论页面上有多少玻璃元素；
 *   · 场景没变（无滚动/无动画/无换页）就整帧跳过重绘，
 *     preserveDrawingBuffer:true 让上一帧留在屏上 —— 静止时 GPU 开销为零。
 *
 * 这就是 demo 里那个「100 行列表 + 8 张卡片照样跑满 FPS」的秘密：
 * 不是 shader 更快，是把 N 次绘制合成了一次，且把「每帧」变成了「仅在脏时」。
 *
 * ============================ 折射数学（逐行对齐 demo） ============================
 *
 * 片元着色器与 demo 的 fragmentShader 逐行一致（只加了 premultiply 和页面饱和度补偿）：
 *
 *   · SDF 圆角矩形裁剪 + smoothstep(-1,0,d) 抗锯齿；
 *   · 法线取「元素中心指向像素」的径向方向 p/len；
 *   · 折射带 band=20px：edgeFactor = smoothstep(-band, 0, d)，
 *     位移 = 法线 * edgeFactor * 16px（采样点向**外**拉 —— demo 原样）；
 *   · background-size:cover 的还原公式 —— demo 修复过的那版：
 *       screenAspect > texAspect → y 压缩 texAspect/screenAspect
 *       否则                     → x 压缩 screenAspect/texAspect
 *     推导过，与 body::before{size:cover; position:center} 逐像素一致；
 *   · 贴边提亮 1.15、顶部高光 0.5、内缘光环 0.15 —— demo 原数值。
 *
 * 与 demo 的差异（都是本站必须的适配，不改观感）：
 *   ① demo 用 Three.js r128（600KB+ CDN），v3 用原生 WebGL 手写 instanced
 *      quad（每元素 4 顶点 + 共享索引），数学完全等价，加载零额外依赖；
 *   ② demo 的壁纸是固定 1920×1080 的图；本站壁纸是 acrylic 插件挂到 body::before
 *      的那张（带 Access-Control-Allow-Origin:*），启动时探测并按原图分辨率建纹理，
 *      cover 映射在 shader 里按视口实时算 —— 换壁纸/换窗口都不用重建纹理；
 *   ③ 页面背景自己带 filter: saturate(1.1)（acrylic），玻璃画的是原图，
 *      不补偿的话卡片内部会显出一块偏色矩形（v2 踩过的坑，measurePageSat
 *      原样保留，shader 里做同值补偿）；
 *   ④ 小元素（按钮）的折射带按短边 35% 收缩，避免 24px 的按钮整块变成"边缘"；
 *      大元素（≥57px 短边）用的就是 demo 的 20/16 原值。
 *
 * ============================ 兼容契约（与 v2 一致，调用方无感） ============================
 *
 *   · 选择器沿用 v2 的 KINDS：.cf-side / .cf-bar / .slideout-panel .section / 按钮；
 *   · 主题开关照旧读 window.CfTheme{glassSide,glassBar,glassLocal}，每次 collect 重读；
 *   · 照旧给元素加 .cf-glass / .cf-glass-on —— plan3.css 靠这两个类摘底色，
 *     v3 不再往元素里插 canvas，mount 只加类；sweep 只摘类；
 *   · 失败兜底照旧：html.cf-glass-fail + data-glass-fail="原因"，元素退回 CSS 白底；
 *   · 调试钩子照旧：__cfGlassStats / __cfGlassKinds / __cfGlassTune /
 *     __cfGlassTheme / __cfGlassWallpaper（语义不变，stats 字段略有增删）；
 *   · FPS 角标（demo 同款）默认开启：localStorage['cf-glass-fps']='0' 或
 *     URL 加 ?glassfps=0 可关。
 */
(function () {
  'use strict';

  /* 2026-12-04：防止同一页面里脚本被加载两遍。
     /set_theme/dark 这类路由会 302 跳回首页，某些情况下浏览器/pjax 会把
     跳转前后两份 HTML 都渲染，glass.js 因此执行两次：第二次的 cleanupOld()
     会清掉第一次的 canvas，自己又卡在 boot 的壁纸等待循环 → ready:false、
     玻璃整个失效（暗黑模式切过去"玻璃没启动"就是这个）。
     用 window 标记挡住第二份实例；正常 pjax 换页不会重新下载脚本，不影响。 */
  if (window.__cfGlassBooted) return;
  window.__cfGlassBooted = true;

  /* ------------------------------------------------------------------ *
   * 参数表 —— 选择器与 v2 完全一致（站点覆盖不变）
   *   key    对应主题开关 glassSide / glassBar / glassLocal
   *   band   折射带宽度上限 px（demo: 20）；实际 = min(band, 短边*0.35)
   *   off    位移上限 px（demo: 16）；实际 = band * off/bandK，保持 0.8 比例
   * ------------------------------------------------------------------ */
  var KINDS = [
    { key: 'side', sel: '.cf-side',               band: 20, off: 16 },
    { key: 'bar',  sel: '.cf-bar',                band: 20, off: 16 },
    /* 2026-12-04：顶栏拆成左右两个胶囊，右胶囊（域切换+用户菜单）也要玻璃 */
    { key: 'bar',  sel: '.nav__list--secondary',  band: 20, off: 16 },
    { key: 'card', sel: '.slideout-panel .section, .slideout-panel .st-panel', band: 22, off: 16 },
    { key: 'btn',  sel: '.slideout-panel .btn',      band: 20, off: 16 },
    { key: 'btn',  sel: '.slideout-panel button.btn', band: 20, off: 16 },
    { key: 'btn',  sel: '.slideout-panel .button',   band: 20, off: 16 },
    /* Add-on buttons use several class conventions; route native buttons and button-like links through the same glass renderer. */
    { key: 'btn',  sel: '.slideout-panel button, .slideout-panel a[class*="btn"], .slideout-panel a[class*="button"]', band: 20, off: 16 },
    /* ⚠ 20261129l：不再把 .section__list__item / .group-list__item /
       .chip-list__item 当成独立玻璃块。用户明确要求：比赛列表这种卡片
       只要"外围一圈"折射即可，里面每一场不要各自再套一块玻璃
       （之前每行各折射一次，观感过碎）。 */
  ];

  var KIND_FLAG = { side: 'glassSide', bar: 'glassBar', card: 'glassLocal', btn: 'glassLocal' };
  var NARROW_SKIP = { side: 1, bar: 1 };

  /* 空元素跳过（v2 的教训：<input type=submit> 插画布不报错也不渲染，
     反而被 .cf-glass-on 摘了底色 → 按钮整个消失。v3 不插画布，
     但按钮这类空元素同样不该吃玻璃 —— 继续跳过，保留 plan3.css 的基础描边。 */
  var VOID = { INPUT: 1, SELECT: 1, TEXTAREA: 1, IMG: 1, BR: 1, HR: 1 };

  var MARK = 'cf-glass';
  var MARK_ON = 'cf-glass-on';
  var FALLBACK = 'cf-glass-fail';
  var CANVAS_ID = 'cf-glass-canvas';
  var FPS_ID = 'cf-glass-fps';
  var MAX_INSTANCES = 512;          /* 顶点缓冲按此数预留（4 顶点 × 9 float） */
  var FLOATS_PER_VERT = 9;

  /* ---- demo 的验收常数 ---- */
  var BAND = 20.0;                  /* 折射带宽度 px */
  var OFFSET = 16.0;                /* 最大位移 px */
  var EDGE_BRIGHTEN = 1.10;         /* 贴边提亮（原 1.15，用户反馈边缘过亮 → 略降） */
  var TOP_HI = 0.40;                /* 顶部高光强度（原 0.5 → 略降） */
  var GLOW = 0.10;                  /* 内缘光环强度（原 0.15 → 略降） */
  var MAX_DPR = 2;                  /* demo: Math.min(devicePixelRatio, 2) */

  /* ---- 玻璃体感层（v3.2）----
     demo 的观感一半来自那张高对比照片；本站壁纸是淡彩线稿，
     纯 demo 参数（内部=原图、白高光贴在白底上）等于隐形。
     这五层让玻璃在浅色壁纸上"是一块东西"而不是一个洞，
     全部走 uniform，__cfGlassPreset('demo') 可一键还原纯 demo。 */
  /* ---- 质感参数：默认 = **纯 demo**（用户验收过的原版数学）----
     demo 的观感来自「折射 + 亮边 + CSS 包边」，没有任何白纱/压暗/柔光叠加 ——
     那些自造层在浅色壁纸上就变成"叠了一层光影"，正是被否掉的原因。
     所以默认全部归零；需要加"玻璃体感"时用 __cfGlassPreset('light'|'strong')。 */
  var TUNE = {
    auto: false,      /* true = 按壁纸亮度/对比度自动校准（会加自造层，默认关） */
    surface: 0,       /* 内部白纱 */
    tint: 0,          /* 内部压暗 */
    sheen: 0,         /* 斜向柔光 */
    inner: 0,         /* 内壁倒角 */
    edgeLight: 0,     /* 折射带不对称受光 */
    vibrancy: 1,      /* 提艳 */
    rim: 0,           /* 全周亮边（demo 没有，靠 CSS 包边 + 贴边提亮） */
    ca: 0,            /* 色散 */
    frost: 0,         /* 雾化混合比：默认 0 = 玻璃内部就是清晰原图（demo 洛谷版无雾化）；
                         之前 0.22 把线稿糊成灰蒙蒙，正是"和效果图不符"的元凶 */
    bandScale: 1.0,   /* 折射带放大倍数 */
    offScale: 1.0,    /* 位移放大倍数 */
  };

  var canvas, gl, prog, uni, tex, frostTex;
  var vbo, ibo, iboLen = 0;
  var verts = null;                 /* 动态顶点数据 Float32Array */
  var targets = [];                 /* { el, kind, rect, radius, band, off, visible } */
  var liveCount = 0;
  var ready = false;
  var dirty = true;
  var DOCMODE = false;              /* 壁纸不是 fixed 时的近似滚动补偿 */
  var PAGE_SAT = 1;                 /* 页面背景自己的 saturate()，shader 里补偿 */
  var dpr = 1;
  var lastW = 0, lastH = 0;
  var wpImg = null;
  var stats = { draws: 0, targets: 0, live: 0, fps: 0 };
  var fps = { el: null, frames: 0, last: 0, show: true };
  var mo = null;

  function log() {
    if (window.console && console.debug) {
      console.debug.apply(console, ['[cf-glass]'].concat([].slice.call(arguments)));
    }
  }
  function vp() {
    return { w: document.documentElement.clientWidth || window.innerWidth,
             h: document.documentElement.clientHeight || window.innerHeight };
  }

  /* ---------------- 1. 找壁纸（v2 原样保留） ----------------
     壁纸是 acrylic 插件**页面加载后**挂到 body::before 上的，
     本脚本是服务端注入的 <script>，DOMContentLoaded 那一刻它还不存在 —— 必须能等。

     调试/演示用覆盖：URL 带 ?glassbg=<url> 时强制用它当壁纸（并写进 localStorage
     跨页生效，?glassbg=0 清除）；localStorage['cf-glass-bg'] 里存着的值同样生效。
     覆盖生效时 start() 会把页面背景也换成同一张图，保证玻璃采样和页面显示一致。 */
  var BG_LS = 'cf-glass-bg';
  function bgOverride() {
    var m = /[?&]glassbg=([^&]+)/.exec(location.search);
    if (m) {
      var v = '';
      try { v = decodeURIComponent(m[1]); } catch (e) { v = m[1]; }
      try {
        if (!v || v === '0') localStorage.removeItem(BG_LS);
        else localStorage.setItem(BG_LS, v);
      } catch (e) {}
      return (v && v !== '0') ? v : null;
    }
    try { return localStorage.getItem(BG_LS) || null; } catch (e) { return null; }
  }
  function injectBgStyle(url) {
    var id = 'cf-glass-bg-style';
    var st = document.getElementById(id);
    if (!st) { st = document.createElement('style'); st.id = id; document.head.appendChild(st); }
    var u = String(url).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    /* 2026-12-04：壁纸挂 html（根元素），不能挂 body ——
       body 自身背景会盖住 body 内 z-index:-1 的玻璃 canvas（画了但看不见）。
       根元素背景才是画布背景，在负 z-index 后代之下。 */
    st.textContent =
      'html{background-image:url("' + u + '")!important;' +
      'background-size:cover!important;background-position:center center!important;' +
      'background-repeat:no-repeat!important;background-attachment:fixed!important}' +
      'body{background-image:none!important}';
  }
  function wallpaper() {
    var ov = bgOverride();
    if (ov) return { url: ov, fixed: true };
    var probes = [
      /* 2026-12-04：theme 插件现在把壁纸挂在 **html（根元素）** 上 ——
         根元素背景是画布背景，绘制在所有负 z-index 后代之下，玻璃 canvas
         （body 内 z-index:-1）才能压在壁纸之上。之前壁纸挂 body，body 自身
         背景会盖住负 z-index 的 canvas → 玻璃画了但整块不可见。
         所以探测顺序：先 html，再 html::before，再 body 系列。 */
      [document.documentElement, null], [document.documentElement, '::before'],
      [document.body, '::before'], [document.body, null],
      [document.body, '::after'], [document.documentElement, '::after'],
    ];
    for (var i = 0; i < probes.length; i++) {
      var s;
      try { s = getComputedStyle(probes[i][0], probes[i][1]); } catch (e) { continue; }
      if (!s || !s.backgroundImage || s.backgroundImage === 'none') continue;
      var m = s.backgroundImage.match(/url\((['"]?)(.*?)\1\)/);
      if (m && m[2] && m[2].indexOf('data:') !== 0) {
        var fixed = /fixed/.test(s.backgroundAttachment || '') || /fixed/.test(s.position || '');
        return { url: m[2], fixed: fixed };
      }
    }
    var vars = ['--acrylic-wallpaper', '--body-background', '--wallpaper', '--bg-image'];
    for (var v = 0; v < vars.length; v++) {
      var val = getComputedStyle(document.documentElement).getPropertyValue(vars[v])
        || getComputedStyle(document.body).getPropertyValue(vars[v]);
      var mm = val && val.match(/url\((['"]?)(.*?)\1\)/);
      if (mm && mm[2]) return { url: mm[2], fixed: true };
    }
    return null;
  }

  /* 页面背景自己的滤镜强度。v3 画的是原始壁纸像素，页面显示的是
     saturate(1.1) 之后的 —— 不补偿就会出现"卡片内部是一块异色矩形"。 */
  function measurePageSat() {
    try {
      var f = getComputedStyle(document.body, '::before').filter || '';
      var m = f.match(/saturate\(\s*([\d.]+)/);
      if (m) PAGE_SAT = parseFloat(m[1]) || 1;
      var b = f.match(/blur\(\s*([\d.]+)px/);
      if (b && parseFloat(b[1]) >= 0.5) {
        log('⚠ 页面背景带 blur(' + b[1] + 'px)：玻璃不做模糊补偿，观感会略有差异');
      }
    } catch (e) { /* 拿不到就退回默认 1 */ }
    return PAGE_SAT;
  }

  function loadImage(url) {
    return new Promise(function (res, rej) {
      var im = new Image();
      /* 2026-12-04：同域壁纸（本站 /theme/bg/N → 302 /storage）绝对不能设
         crossOrigin='anonymous'。那张图响应链没有 CORS 头，设了之后 Chrome/Edge
         会出现"数据已到(naturalWidth>0)但 complete=false、onload 永不触发"的
         挂起状态 → start() 卡在 loadImage().then()，ready 永远 false，玻璃整个
         不启动（切到 theme--dark / 内链壁纸主题时就是这个问题）。
         同域图本来就能直接当 WebGL 纹理，不需要 CORS；只有跨源外链才设。 */
      var sameOrigin = false;
      try {
        var u = new URL(url, location.href);
        sameOrigin = u.origin === location.origin;
      } catch (e) {
        sameOrigin = /^(https?:)?\/\//.test(url) ? false : true;  /* 相对路径视为同域 */
      }
      if (!sameOrigin) im.crossOrigin = 'anonymous';
      var settled = false;
      im.onload = function () { if (!settled) { settled = true; res(im); } };
      im.onerror = function () { if (!settled) { settled = true; rej(new Error('wallpaper load failed')); } };
      im.src = url;
      /* 兜底：万一同域图也因奇怪的重定向挂起，数据已到就直接用 */
      setTimeout(function () {
        if (!settled && im.naturalWidth > 0) { settled = true; res(im); }
      }, 1500);
    });
  }

  /* ---------------- 2. 主题开关 / 环境（v2 原样保留） ---------------- */
  function kindOn(kind) {
    var t = window.CfTheme;
    if (!t) return true;
    var f = KIND_FLAG[kind];
    if (!f) return true;
    return t[f] !== false;
  }
  function isNarrow() {
    return !!(window.matchMedia && window.matchMedia('(max-width: 600px)').matches);
  }
  /* 元素真实圆角 —— SDF 形状必须和 CSS 画出来的形状一致。
     按钮的 999px 会被 min(短边/2) 收成胶囊，与 demo 读 getComputedStyle 的做法一致。 */
  function cssRadius(el) {
    var s = getComputedStyle(el);
    var r = 0;
    ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius']
      .forEach(function (k) { r = Math.max(r, parseFloat(s[k]) || 0); });
    return r;
  }

  /* ---------------- 3. WebGL ---------------- */
  var VS = [
    'attribute vec2 aWorld;',    /* 元素角点，视口中心为原点，y 向上，CSS px（demo 同） */
    'attribute vec2 aUv;',       /* 元素内 0..1，v=1 在顶部 */
    'attribute vec2 aSize;',     /* 元素 CSS 尺寸 */
    'attribute vec3 aParams;',   /* x: 圆角, y: 折射带, z: 位移 */
    'uniform vec2 uResolution;', /* 视口 CSS px */
    'uniform vec2 uScroll;',     /* DOCMODE 才非零：滚动补偿 */
    'varying vec2 vUv;',
    'varying vec2 vSize;',
    'varying vec2 vScreenUv;',
    'varying vec3 vParams;',
    'void main(){',
    '  vUv = aUv;',
    '  vSize = aSize;',
    '  vParams = aParams;',
    /* 与 demo 的 vScreenUv 完全一致：屏幕坐标（左上原点）归一化到 0..1 */
    '  vScreenUv = vec2(aWorld.x / uResolution.x + 0.5, -aWorld.y / uResolution.y + 0.5) + uScroll / uResolution;',
    '  gl_Position = vec4(aWorld.x / uResolution.x * 2.0, aWorld.y / uResolution.y * 2.0, 0.0, 1.0);',
    '}',
  ].join('\n');

  var FS = [
    /* 部分老移动 GPU 的片元着色器不支持 highp —— 编译失败会直接 fail 兜底，
       这里做个标准回退，能上 highp 就上 */
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'uniform sampler2D uTex;',
    'uniform sampler2D uFrostTex;',   /* 半分辨率雾化版（显式雾化，与屏幕无关） */
    'uniform vec2 uResolution;',
    'uniform vec2 uTexResolution;',
    'uniform float uSat;',        /* 页面 saturate() 补偿 */
    'uniform float uVibrancy;',   /* 玻璃额外提艳（乘在 uSat 上） */
    'uniform float uBrighten;',   /* demo: 1.15 */
    'uniform float uTopHi;',      /* demo: 0.5 */
    'uniform float uGlow;',       /* demo: 0.15 */
    'uniform float uSurface;',    /* 内部白纱 0..1 */
    'uniform float uSheen;',      /* 斜向柔光 0..1 */
    'uniform float uInner;',      /* 内壁倒角 0..1 */
    'uniform float uRim;',        /* 全周细亮边 0..1 */
    'uniform float uCA;',         /* 边缘色散强度（×位移量） */
    'uniform float uTint;',       /* 内部压暗 0..1（浅色壁纸的存在感） */
    'uniform float uEdgeLight;',  /* 折射带不对称受光（上亮下暗） */
    'uniform float uFrost;',      /* 雾化混合比 0..1（显式雾化，不依赖 mipmap LOD） */
    'varying vec2 vUv;',
    'varying vec2 vSize;',
    'varying vec2 vScreenUv;',
    'varying vec3 vParams;',

    /* demo: sdRoundedBox */
    'float sdRoundedBox(vec2 p, vec2 b, float r) {',
    '  vec2 q = abs(p) - b + r;',
    '  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;',
    '}',

    /* CSS filter: saturate() 的矩阵（feColorMatrix 常数），补偿页面自己的滤镜 */
    'vec3 satFix(vec3 c, float s) {',
    '  float inv = 1.0 - s;',
    '  return clamp(vec3(',
    '    (0.213 * inv + s) * c.r + 0.715 * inv * c.g + 0.072 * inv * c.b,',
    '    0.213 * inv * c.r + (0.715 * inv + s) * c.g + 0.072 * inv * c.b,',
    '    0.213 * inv * c.r + 0.715 * inv * c.g + (0.072 * inv + s) * c.b), 0.0, 1.0);',
    '}',

    /* ==== demo 修复过的 cover 还原公式，抽成函数供色散多次采样 ==== */
    'vec2 coverMap(vec2 uv) {',
    '  float screenAspect = uResolution.x / uResolution.y;',
    '  float texAspect = uTexResolution.x / uTexResolution.y;',
    '  vec2 c = uv;',
    '  if (screenAspect > texAspect) {',
    '    float scale = texAspect / screenAspect;',
    '    c.y = (c.y - 0.5) * scale + 0.5;',
    '  } else {',
    '    float scale = screenAspect / texAspect;',
    '    c.x = (c.x - 0.5) * scale + 0.5;',
    '  }',
    '  return clamp(c, 0.001, 0.999);',
    '}',

    'void main() {',
    '  vec2 p = (vUv - 0.5) * vSize;',
    '  float d = sdRoundedBox(p, vSize * 0.5, vParams.x);',
    '  float depth = max(-d, 0.0);',                       /* 距边的深度（内部为正） */
    '  float alpha = 1.0 - smoothstep(-1.0, 0.0, d);',
    '  if (alpha <= 0.0) discard;',

    '  float len = length(p);',
    '  vec2 normal = len > 0.001 ? p / len : vec2(0.0);',

    /* 折射（demo 原样，band/offset 参数化以适配小元素） */
    '  float edgeFactor = smoothstep(-vParams.y, 0.0, d);',
    '  vec2 offset = vec2(normal.x, -normal.y) * edgeFactor * vParams.z / uResolution;',
    '  vec2 refractUv = vScreenUv + offset;',

    /* 采样：锐利原图 + 显式雾化纹理按固定比例混合。
       ★ 为什么不用 mipmap 的隐式 LOD：LOD = f(视口尺寸, devicePixelRatio, 纹理尺寸)，
         同一份代码在 dpr=1 的预览和 dpr=1.5 的实机上雾化程度完全不同
         （实机 canvas 缓冲放大 → 采样变锐；反之整块糊成灰白）。
         显式混合 = 任何屏幕上一致，预览即所得。 */
    '  vec3 color = texture2D(uTex, coverMap(refractUv)).rgb;',
    '  if (uFrost > 0.001) {',
    '    color = mix(color, texture2D(uFrostTex, coverMap(refractUv)).rgb, uFrost);',
    '  }',
    /* 边缘色散：R/B 通道沿位移方向错开采样 —— 低对比壁纸上"透镜感"的最大来源 */
    '  if (uCA > 0.001) {',
    '    vec2 du = offset * uCA;',
    '    color.r = texture2D(uTex, coverMap(refractUv - du)).r;',
    '    color.b = texture2D(uTex, coverMap(refractUv + du)).b;',
    '  }',

    /* 页面滤镜补偿 × 玻璃 vibrancy：玻璃整体比页面背景更艳一点，
       这是 AndroidLiquidGlass 的 saturation 1.5 的角色 */
    '  color = satFix(color, uSat * uVibrancy);',

    /* 贴边提亮（demo 原样） */
    '  color = mix(color, color * uBrighten, edgeFactor);',

    /* 折射带不对称受光：上缘亮、下缘暗 —— 玻璃板"有厚度"的直接信号 */
    '  float lit = dot(normal, vec2(0.0, 1.0));',
    '  color *= 1.0 + uEdgeLight * edgeFactor * lit;',

    /* ---- 内壁倒角（玻璃厚度）---- 倒角宽度 = min(2.2×折射带, 短边 35%)，
       1~5px 处再补一条暗线，与外圈亮线构成"亮-暗-亮"三明治切口 ---- */
    '  float innerW = min(vParams.y * 2.2, 0.35 * min(vSize.x, vSize.y));',
    '  float eLine = (1.0 - smoothstep(1.0, 5.0, depth)) * smoothstep(0.0, 1.0, depth);',
    '  float bevel = 1.0 - smoothstep(0.0, max(innerW, 4.0), depth);',
    '  float side = clamp(dot(normal, normalize(vec2(0.45, 0.55))), -1.0, 1.0);',
    '  color *= 1.0 - uInner * (0.10 * eLine + 0.05 * bevel * (1.0 + 0.75 * side));',

    /* ---- 内部白纱 + 轻微压暗（玻璃体感）：只在折射带以内起效，与边缘平滑衔接。
       浅色壁纸上白纱几乎不可见（被白色裁剪），压暗才是存在感的主要来源 ——
       这就是 Apple 浅色模式玻璃用暗 scrim 的原因。 ---- */
    '  float innerW_ = 1.0 - edgeFactor;',
    '  color = mix(color, vec3(1.0), uSurface * innerW_);',
    '  color *= 1.0 - uTint * innerW_;',

    /* ---- 斜向柔光：左上亮右下暗（乘法，纯白区域也能压出层次）---- */
    '  float sh = clamp(1.0 - (vUv.x * 0.45 + vUv.y * 0.55), 0.0, 1.0);',
    '  color *= 1.0 + uSheen * (sh - 0.5) * 0.18;',

    /* 高光与边缘光（demo 原样） */
    '  float topHighlight = smoothstep(2.0, 0.0, vSize.y * (1.0 - vUv.y)) * smoothstep(0.8, 1.0, vUv.y);',
    /* 底边高光：demo 只给了顶部，但顶栏/卡片是"四边包边"的玻璃板，
       只有顶边亮、底边暗会被看成"上下两层"。给底边补一条对称的高光，
       强度略低于顶边（顶边受光更强），让四边 catch-light 连贯。 */
    '  float bottomHighlight = smoothstep(2.0, 0.0, vSize.y * vUv.y) * smoothstep(0.8, 1.0, 1.0 - vUv.y);',
    '  float innerGlow = smoothstep(-1.0, 0.0, d) * smoothstep(0.0, 2.0, -d);',
    '  color += vec3(1.0) * topHighlight * uTopHi;',
    '  color += vec3(1.0) * bottomHighlight * uTopHi * 0.72;',
    '  color += vec3(1.0) * innerGlow * uGlow;',

    /* 全周细亮边：贴边 1.2px 的 catch-light，玻璃切口的观感 */
    '  float rimLine = 1.0 - smoothstep(0.0, 1.2, depth);',
    '  color += vec3(1.0) * rimLine * uRim;',

    /* premultiplied 输出：上下文按 premultipliedAlpha:true 建，边缘 AA 无白晕 */
    '  gl_FragColor = vec4(color * alpha, alpha);',
    '}',
  ].join('\n');

  function sh(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s));
    }
    return s;
  }

  function initGL() {
    /* ★ WebGL2 优先 —— 关键不是为了新特性，而是为了 **mipmap**：
         Three.js 默认 minFilter=LinearMipmapLinear + 自动生成 mipmap。
         壁纸 2560px 采样到 ~1440px（1.8 texel/px）时 GPU 自动切到 mip1（半分辨率），
         于是"玻璃里的图案"整体被雾化 —— 这正是 demo 里那种磨砂玻璃质感的真正来源，
         不是 shader 里的任何模糊。WebGL1 对 NPOT 纹理不能生成 mipmap，
         所以优先 WebGL2；退化路径用半分辨率纹理近似同样的雾化。 */
    var opts = {
      alpha: true, premultipliedAlpha: true, antialias: false,
      depth: false, stencil: false,
      /* v3 会「脏才重绘」：合成器可能把 drawing buffer 清掉，
         必须 preserve 才能省掉静止帧的重绘 */
      preserveDrawingBuffer: true,
    };
    var g2 = null;
    try { g2 = canvas.getContext('webgl2', opts); } catch (e) { g2 = null; }
    gl = g2 || canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl');
    if (!gl) throw new Error('no webgl');
    gl.__gl2 = !!g2;

    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog));
    }
    gl.useProgram(prog);

    uni = {};
    ['uResolution', 'uScroll', 'uTex', 'uFrostTex', 'uTexResolution', 'uSat', 'uVibrancy',
     'uBrighten', 'uTopHi', 'uGlow', 'uSurface', 'uSheen', 'uInner', 'uRim', 'uCA',
     'uTint', 'uEdgeLight', 'uFrost']
      .forEach(function (k) { uni[k] = gl.getUniformLocation(prog, k); });

    /* 顶点布局：9 float/顶点 = aWorld(2) aUv(2) aSize(2) aParams(3) */
    vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    var STRIDE = FLOATS_PER_VERT * 4;
    [['aWorld', 2, 0], ['aUv', 2, 8], ['aSize', 2, 16], ['aParams', 3, 24]]
      .forEach(function (a) {
        var loc = gl.getAttribLocation(prog, a[0]);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, a[1], gl.FLOAT, false, STRIDE, a[2]);
      });

    /* 索引缓冲：每元素一个 quad [TL,TR,BR / TL,BR,BL]，一次性建满 MAX_INSTANCES */
    var idx = new Uint16Array(MAX_INSTANCES * 6);
    for (var i = 0; i < MAX_INSTANCES; i++) {
      var b = i * 4, o = i * 6;
      idx[o] = b; idx[o + 1] = b + 1; idx[o + 2] = b + 2;
      idx[o + 3] = b; idx[o + 4] = b + 2; idx[o + 5] = b + 3;
    }
    ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    iboLen = MAX_INSTANCES * 6;

    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);   /* premultiplied 合成 */

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);  /* uv.y=0 = 图像顶部（demo flipY:false） */
    gl.uniform1i(uni.uTex, 0);
    gl.uniform1i(uni.uFrostTex, 1);
    gl.uniform1f(uni.uSat, PAGE_SAT);
    applyTuneUniforms();

    tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    /* 雾化版纹理（unit 1）：半分辨率，任何屏幕尺寸下雾化程度一致 */
    frostTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frostTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      fail('context lost');
    });
  }

  function uploadTexture() {
    var w = wpImg.naturalWidth, h = wpImg.naturalHeight;
    var src = wpImg;
    /* 超过 GPU 纹理上限的图（4K/8K 壁纸）在部分 GPU 上 texImage2D 会静默失败，
       玻璃采样到未初始化纹理 → 整块黑。先缩到上限内。 */
    var max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if (w > max || h > max) {
      var s = Math.min(max / w, max / h);
      var c = document.createElement('canvas');
      c.width = Math.round(w * s); c.height = Math.round(h * s);
      c.getContext('2d').drawImage(wpImg, 0, 0, c.width, c.height);
      src = c; w = c.width; h = c.height;
      log('⚠ 壁纸超过 GPU 纹理上限，已缩放到 ' + w + 'x' + h);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    /* 原图分辨率进 shader，cover 映射在那里按视口现算 —— resize 不用重建 */
    gl.uniform2f(uni.uTexResolution, w, h);

    /* 雾化版：半分辨率纹理（等价 mip1 的柔度），在 shader 里按固定比例混合。
       显式做 = 与视口尺寸 / devicePixelRatio 完全无关，预览即所得。 */
    try {
      var fc = document.createElement('canvas');
      fc.width = Math.max(1, Math.round(w / 2));
      fc.height = Math.max(1, Math.round(h / 2));
      var fctx = fc.getContext('2d');
      fctx.imageSmoothingEnabled = true;
      fctx.imageSmoothingQuality = 'high';
      fctx.drawImage(src, 0, 0, fc.width, fc.height);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, frostTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fc);
      gl.activeTexture(gl.TEXTURE0);
    } catch (e) { log('⚠ 雾化纹理构建失败'); }

    autoCalibrate();
    dirty = true;
  }

  /* ---- 按壁纸亮度 + 对比度自动校准体感层 ----
     暗色照片：白高光可见 → 贴近 demo 参数（白纱提亮，几乎不压暗）；
     亮色壁纸：加白被裁剪 → 改用轻微压暗 + 更强的边缘对比（Apple 浅色模式玻璃思路）；
     低对比（均匀图案）：折射位移加倍加大 —— 图案本身"掰了看不出来"，
       只有用更大的位移和色散才能让边缘的弯曲肉眼可见。
     中间亮度线性插值。用户手动 tune/preset 会关掉 auto。 */
  function autoCalibrate() {
    if (!TUNE.auto || !wpImg) return;
    try {
      var c = document.createElement('canvas');
      c.width = 32; c.height = 32;
      var ctx = c.getContext('2d');
      ctx.drawImage(wpImg, 0, 0, 32, 32);
      var d = ctx.getImageData(0, 0, 32, 32).data;
      var n = d.length / 4;
      var sum = 0, sum2 = 0;
      for (var i = 0; i < n; i++) {
        var L = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
        sum += L; sum2 += L * L;
      }
      var mean = sum / n;
      var sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));   /* 亮度标准差 = 对比度 */
      var t = Math.max(0, Math.min(1, (mean - 0.55) / 0.30));    /* 0=暗壁纸 → 1=亮壁纸 */
      var u = Math.max(0, Math.min(1, (0.13 - sd) / 0.09));      /* 0=高对比 → 1=均匀图案 */
      var DARK = { surface: .10, tint: .02, sheen: .55, inner: .45, edgeLight: .25, vibrancy: 1.15, rim: .45, frost: .32 };
      var BRIGHT = { surface: .05, tint: .15, sheen: 1.05, inner: .75, edgeLight: .50, vibrancy: 1.45, rim: .85, frost: .16 };
      for (var k in DARK) TUNE[k] = DARK[k] + (BRIGHT[k] - DARK[k]) * t;
      TUNE.ca = 0.20 + 0.20 * t + 0.25 * u * t;
      TUNE.bandScale = 1 + 1.3 * u * t;
      TUNE.offScale = 1 + 1.8 * u * t;
      applyTuneUniforms();
      /* 带宽/位移变了 → 所有元素的折射参数重算 */
      for (var j = 0; j < targets.length; j++) {
        if (targets[j].rect) refreshParams(targets[j], { w: targets[j].rect.w, h: targets[j].rect.h });
      }
      dirty = true;
      log('auto-calibrate: L=' + mean.toFixed(2), 'sd=' + sd.toFixed(2),
        '→ tint', TUNE.tint.toFixed(2), 'band×', TUNE.bandScale.toFixed(2), 'off×', TUNE.offScale.toFixed(2), 'ca', TUNE.ca.toFixed(2));
    } catch (e) { /* 画布被污染等 → 保留当前 TUNE */ }
  }

  /* 暗色模式：玻璃板整体压暗。
     暗色下 Hydro 的文字是浅色，而本站壁纸是亮的 —— 玻璃接管后卡片底色被摘掉、
     直接透出亮壁纸 → 浅色字压在亮底上根本看不清（用户说"暗黑模式一坨"）。
     uTint 压的是玻璃内部（远离折射带的部分），边缘折射亮边不受影响 ——
     正好是暗色玻璃该有的样子：板面沉下去、边缘还亮着。
     只在暗色模式生效，亮色保持纯 demo 观感（用户验收过的）。 */
  function applySchemeTint() {
    var scheme = (window.CfTheme && window.CfTheme.colorScheme) || 'light';
    if (scheme === 'dark') {
      if (!TUNE.schemeTintApplied) {
        TUNE.schemeTintApplied = true;
        TUNE.baseTint = TUNE.tint;
        TUNE.tint = Math.max(TUNE.tint, 0.34);
      }
    } else if (TUNE.schemeTintApplied) {
      TUNE.schemeTintApplied = false;
      TUNE.tint = TUNE.baseTint || 0;
    }
  }

  /* 把 TUNE（体感层）+ demo 常数推进 uniform。initGL 末尾和每次调参后都走这里。 */
  function applyTuneUniforms() {
    if (!gl || !prog || !uni) return;
    applySchemeTint();
    gl.useProgram(prog);
    gl.uniform1f(uni.uVibrancy, TUNE.vibrancy);
    gl.uniform1f(uni.uSurface, TUNE.surface);
    gl.uniform1f(uni.uSheen, TUNE.sheen);
    gl.uniform1f(uni.uInner, TUNE.inner);
    gl.uniform1f(uni.uRim, TUNE.rim);
    gl.uniform1f(uni.uCA, TUNE.ca);
    gl.uniform1f(uni.uTint, TUNE.tint);
    gl.uniform1f(uni.uEdgeLight, TUNE.edgeLight);
    gl.uniform1f(uni.uFrost, TUNE.frost);
    gl.uniform1f(uni.uBrighten, EDGE_BRIGHTEN);
    gl.uniform1f(uni.uTopHi, TOP_HI);
    gl.uniform1f(uni.uGlow, GLOW);
    dirty = true;
  }

  /* ---------------- 4. 目标收集 ---------------- */
  function collect() {
    var found = [];
    var narrow = isNarrow();
    /* 主题设置/广场这类"表单页"不参与玻璃：卡片透明后表单文字直接压在
       壁纸上（浅蓝底 + 浅色字）根本看不清，可读性优先。 */
    var formPage = /^\/theme\//.test(location.pathname);
    /* 游戏页使用自己的牌桌/卡牌视觉；LiquidGlass 不应重绘游戏页面。 */
    var gamesPage = /(?:^|\/)games(?:\/|$)/.test(location.pathname);
    if (gamesPage) return found;
    /* pjax 从别的页面跳过来时，卡片上还留着 .cf-glass 类 → 会被摘掉底色变透明。
       这里主动摘干净，让表单页回到不透明卡片。 */
    if (formPage) {
      Array.prototype.forEach.call(
        document.querySelectorAll('.slideout-panel .section.cf-glass, .slideout-panel .btn.cf-glass, .slideout-panel button.cf-glass, .slideout-panel .button.cf-glass, .slideout-panel a[class*="btn"].cf-glass, .slideout-panel a[class*="button"].cf-glass'),
        function (el) { el.classList.remove(MARK); el.classList.remove(MARK_ON); },
      );
    }
    KINDS.forEach(function (k) {
      if (!kindOn(k.key)) return;
      if (narrow && NARROW_SKIP[k.key]) return;
      if (formPage && k.key !== 'side' && k.key !== 'bar') return;
      Array.prototype.forEach.call(document.querySelectorAll(k.sel), function (el) {
        if (el.__cfGlass) { if (!el.__cfGlass.dead) found.push(el.__cfGlass); return; }
        if (VOID[el.tagName]) return;
        if (el.tagName === 'A' && el.classList.contains('cf-si')) return;
        var t = { el: el, kind: k, rect: null, radius: -1, band: 0, off: 0, visible: false };
        el.__cfGlass = t;
        found.push(t);
      });
    });
    /* ★ 去重：一个元素命中多个选择器（.btn 与 button.btn）时只留一份。
       v2 是覆盖式重绘，重复目标无害；v3 是多实例叠加渲染，
       重复目标 = 同一块玻璃画两遍 = 白纱/亮边/tint 全部翻倍（"就加了一层高光"的元凶之一）。 */
    var out = [];
    for (var i = 0; i < found.length; i++) {
      if (out.indexOf(found[i]) < 0) out.push(found[i]);
    }
    if (out.length > MAX_INSTANCES) out.length = MAX_INSTANCES;
    return out;
  }

  /* v3 的 mount 只加类（plan3.css 靠类摘底色），不再往元素里插 canvas ——
     元素的 DOM/定位完全不动，v2 那个 position:relative 也不需要了。 */
  function mount(t) {
    var el = t.el;
    if (!el.parentNode) return false;
    var cs;
    try { cs = getComputedStyle(el); } catch (e) { return false; }
    if (cs.display === 'none') return false;
    if (!el.classList.contains(MARK)) {
      el.classList.add(MARK);
      el.classList.add(MARK_ON);
    }
    return true;
  }

  /* /cfai 等会把 body 克隆进聊天气泡 —— 克隆出来的元素带着 .cf-glass 类，
     但不在目标表里，玻璃不会画它们 → 摘类，退回 CSS 底色。
     顺手清掉 v2 遗留的元素内画布（pjax 缓存页可能还带着）。 */
  function sweep() {
    var live = [];
    for (var i = 0; i < targets.length; i++) live.push(targets[i].el);
    var all = document.querySelectorAll('.' + MARK);
    for (var j = 0; j < all.length; j++) {
      var el = all[j];
      if (live.indexOf(el) >= 0) continue;
      el.classList.remove(MARK);
      el.classList.remove(MARK_ON);
      if (el.__cfGlass) { el.__cfGlass.dead = true; }
      var c = el.querySelector(':scope > canvas.cf-glass__cv');
      if (c && c.parentNode) c.parentNode.removeChild(c);
    }
  }

  function refreshList() {
    if (!ready) return;
    if (canvas && !canvas.isConnected && document.body) document.body.appendChild(canvas);
    targets = collect();
    for (var i = 0; i < targets.length; i++) {
      /* mount 失败（display:none / 无父节点）只从本轮目标里摘掉，
         绝不标 dead —— 弹层、收起的侧栏稍后显示时还能回来；
         dead 只给 sweep 里"已从 DOM 消失"的元素用（v2 同语义）。 */
      if (!mount(targets[i])) targets.splice(i--, 1);
    }
    sweep();
    stats.targets = targets.length;
    /* 顶点缓冲按需扩容（元素数变了就重建 —— 换页才是低频事件） */
    var need = Math.max(1, targets.length) * 4 * FLOATS_PER_VERT;
    if (!verts || verts.length < need) {
      verts = new Float32Array(Math.max(need, MAX_INSTANCES * 4 * FLOATS_PER_VERT));
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, verts.length * 4, gl.DYNAMIC_DRAW);
    }
    dirty = true;
  }

  /* ---------------- 5. 每帧同步 + 绘制 ---------------- */
  function fillVerts(v) {
    var o = 0, n = 0;
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      if (!t.visible || !t.rect) {
        /* 不可见 → 4 顶点塌成一个点，零面积三角形不出片元 */
        for (var k = 0; k < 4; k++) {
          var z = o + k * FLOATS_PER_VERT;
          verts[z] = 0; verts[z + 1] = 0; verts[z + 2] = 0; verts[z + 3] = 0;
          verts[z + 4] = 0; verts[z + 5] = 0; verts[z + 6] = 0; verts[z + 7] = 0; verts[z + 8] = 0;
        }
        o += 4 * FLOATS_PER_VERT;
        continue;
      }
      var r = t.rect;
      var cx = r.l + r.w / 2 - v.w / 2;
      var cy = -(r.t + r.h / 2 - v.h / 2);
      var hw = r.w / 2, hh = r.h / 2;
      var pr = t.radius, pb = t.band, po = t.off;
      /* 四角：TL(uv 0,1) TR(1,1) BR(1,0) BL(0,0)，索引按 TL,TR,BR/TL,BR,BL 取。
         手工展开写顶点，滚动热路径里不做小数组分配。 */
      var z2 = o;
      /* TL */
      verts[z2] = cx - hw; verts[z2 + 1] = cy + hh;
      verts[z2 + 2] = 0; verts[z2 + 3] = 1;
      verts[z2 + 4] = r.w; verts[z2 + 5] = r.h;
      verts[z2 + 6] = pr; verts[z2 + 7] = pb; verts[z2 + 8] = po;
      z2 += FLOATS_PER_VERT;
      /* TR */
      verts[z2] = cx + hw; verts[z2 + 1] = cy + hh;
      verts[z2 + 2] = 1; verts[z2 + 3] = 1;
      verts[z2 + 4] = r.w; verts[z2 + 5] = r.h;
      verts[z2 + 6] = pr; verts[z2 + 7] = pb; verts[z2 + 8] = po;
      z2 += FLOATS_PER_VERT;
      /* BR */
      verts[z2] = cx + hw; verts[z2 + 1] = cy - hh;
      verts[z2 + 2] = 1; verts[z2 + 3] = 0;
      verts[z2 + 4] = r.w; verts[z2 + 5] = r.h;
      verts[z2 + 6] = pr; verts[z2 + 7] = pb; verts[z2 + 8] = po;
      z2 += FLOATS_PER_VERT;
      /* BL */
      verts[z2] = cx - hw; verts[z2 + 1] = cy - hh;
      verts[z2 + 2] = 0; verts[z2 + 3] = 0;
      verts[z2 + 4] = r.w; verts[z2 + 5] = r.h;
      verts[z2 + 6] = pr; verts[z2 + 7] = pb; verts[z2 + 8] = po;
      o += 4 * FLOATS_PER_VERT;
      n++;
    }
    liveCount = n;
    stats.live = n;
  }

  function draw(v) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!targets.length) { stats.draws++; return; }
    gl.useProgram(prog);
    gl.uniform2f(uni.uResolution, v.w, v.h);
    gl.uniform2f(uni.uScroll, DOCMODE ? (window.pageXOffset || 0) : 0,
                            DOCMODE ? (window.pageYOffset || 0) : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frostTex);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts.subarray(0, targets.length * 4 * FLOATS_PER_VERT));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    /* 画全部 quad：不可见的已经塌成零面积三角形，GPU 上不出片元；
       索引按元素在缓冲里的实际槽位取 —— 所以这里必须是 targets.length 而不是 liveCount */
    gl.drawElements(gl.TRIANGLES, targets.length * 6, gl.UNSIGNED_SHORT, 0);
    stats.draws++;
  }

  /* 元素参数（圆角/折射带）只在尺寸变化时重算 —— getComputedStyle 有开销。
     band/off 先按 kind 配置，再卡一道「短边 35%」上限：
     24px 的按钮要是整条都变成"边缘"，两侧采样会互相拉扯糊成彩条；
     大元素（≥57px 短边）拿到的就是 demo 的 20/16 原值。 */
  function refreshParams(t, r) {
    var k = t.kind;
    var short = Math.min(r.w, r.h);
    var R = cssRadius(t.el);
    t.radius = Math.max(0, Math.min(R, short / 2));
    var kb = (k.band != null ? k.band : BAND) * (TUNE.bandScale || 1);
    var ko = (k.off != null ? k.off : OFFSET) * (TUNE.offScale || 1);
    /* 上限用短边一半（不是 0.35）：demo 的列表行 44px 高、折射带 20px，
       整条都在折射区里 —— 那正是 demo 里玻璃条"整条在掰"的观感来源。
       0.35 会把行内折射带压到 15px，反而削弱它。 */
    t.band = Math.min(kb, short * 0.5);
    t.off = t.band * (ko / kb);
  }

  function frame() {
    requestAnimationFrame(frame);
    if (!ready) return;

    /* FPS 角标（demo 同款） */
    fps.frames++;
    var now = performance.now();
    if (fps.last && now - fps.last >= 1000) {
      var f = Math.round(fps.frames * 1000 / (now - fps.last));
      stats.fps = f;
      if (fps.el) {
        fps.el.textContent = f + ' FPS · ' + targets.length + ' 块' + (TUNE.auto ? ' · 自动' : ' · 手动');
        fps.el.style.color = f < 50 ? '#ff6b6b' : '#4ecdc4';
      }
      fps.frames = 0;
    }
    if (!fps.last) fps.last = now;

    var v = vp();
    var dprNow = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    /* 视口尺寸**或 devicePixelRatio** 变化都要重建画布缓冲 ——
       Windows 缩放/浏览器缩放/跨屏拖动都会改 dpr，漏掉的话整块玻璃会被拉伸变糊。 */
    if (v.w !== lastW || v.h !== lastH || dprNow !== dpr) {
      lastW = v.w; lastH = v.h;
      dpr = dprNow;
      canvas.width = Math.round(v.w * dpr);
      canvas.height = Math.round(v.h * dpr);
      canvas.style.width = v.w + 'px';
      canvas.style.height = v.h + 'px';
      dirty = true;
    }

    /* 只读不写地扫一遍矩形：一帧只触发一次 layout。
       矩形变了（滚动/hover 展开/换页动画）→ 标脏；没变 → 整帧跳过重绘。 */
    var changed = false;
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i];
      var r;
      try { r = t.el.getBoundingClientRect(); } catch (e) { t.visible = false; continue; }
      var vis = r.width >= 6 && r.height >= 6
        && r.right > -60 && r.bottom > -60
        && r.left < v.w + 60 && r.top < v.h + 60;
      var l = Math.round(r.left * 10) / 10, tp = Math.round(r.top * 10) / 10;
      var w = Math.round(r.width * 10) / 10, h = Math.round(r.height * 10) / 10;
      var old = t.rect;
      var sizeChanged = !old || old.w !== w || old.h !== h;
      if (!old || old.l !== l || old.t !== tp || sizeChanged) changed = true;
      if (sizeChanged || t.radius < 0) refreshParams(t, { w: r.width, h: r.height });
      t.rect = { l: l, t: tp, w: w, h: h };
      t.visible = vis;
    }
    if (changed) dirty = true;
    if (DOCMODE) dirty = true;    /* 文档模式壁纸跟着文档滚，滚动会变采样，保守重绘 */

    if (dirty) {
      dirty = false;
      fillVerts(v);
      draw(v);
    }
  }

  /* ---------------- 6. 线上调参钩子（语义与 v2 一致） ---------------- */
  window.__cfGlassStats = stats;
  /* 一把抓的状态总览：__cfGlassState()
     { ready, fail, targets, live, docmode, sat, override, draws, fps } */
  window.__cfGlassState = function () {
    return {
      ready: ready,
      fail: document.documentElement.getAttribute('data-glass-fail') || null,
      targets: targets.length,
      live: liveCount,
      docmode: DOCMODE,
      sat: PAGE_SAT,
      override: bgOverride(),
      draws: stats.draws,
      fps: stats.fps,
      dpr: dpr,
      vp: vp(),
    };
  };
  window.__cfGlassKinds = KINDS;
  window.__cfGlassCanvas = function () { return canvas; };
  window.__cfGlassTheme = function (patch) {
    if (patch) window.CfTheme = Object.assign({}, window.CfTheme || {}, patch);
    refreshList();
    return window.CfTheme;
  };
  window.__cfGlassTheme.kinds = function () {
    var o = {};
    KINDS.forEach(function (k) { o[k.key] = kindOn(k.key); });
    return o;
  };
  /* __cfGlassTune 两种用法：
     · __cfGlassTune('card', { band: 24, off: 18 })   → 按类改折射带/位移
     · __cfGlassTune(null,   { surface: .15, vibrancy: 1.4 }) → 改全局体感层
     改完即脏重绘，刷新还原。 */
  window.__cfGlassTune = function (key, patch) {
    var n = 0;
    if (key) {
      KINDS.forEach(function (k) {
        if (k.key !== key) return;
        if (patch && patch.band != null) k.band = patch.band;
        if (patch && patch.off != null) k.off = patch.off;
        n++;
      });
      for (var i = 0; i < targets.length; i++) {
        var t = targets[i];
        if (t.kind.key === key && t.rect) refreshParams(t, { w: t.rect.w, h: t.rect.h });
      }
    } else if (patch) {
      for (var p in patch) {
        if (Object.prototype.hasOwnProperty.call(TUNE, p) && patch[p] != null) TUNE[p] = patch[p];
      }
      TUNE.auto = false;          /* 手动调过就不再自动校准 */
      applyTuneUniforms();
      n = 1;
    }
    dirty = true;
    return n;
  };
  /* 质感预设：
     'demo'   = 纯 demo 数学（默认，与用户验收的原版完全一致）
     'auto'   = 按壁纸亮度/对比度自动加"玻璃体感层"
     'light'  / 'strong' = 手动档位（会关闭 auto） */
  var PRESETS = {
    auto:   null,   /* 特殊：恢复自动校准 */
    demo:   { surface: 0, sheen: 0, inner: 0, vibrancy: 1, rim: 0, ca: 0, tint: 0, edgeLight: 0,
              bandScale: 1, offScale: 1, frost: 0 },
    light:  { surface: 0.05, sheen: 0.85, inner: 0.65, vibrancy: 1.30, rim: 0.70, ca: 0.25, tint: 0.10, edgeLight: 0.35,
              bandScale: 1, offScale: 1, frost: 0.30 },
    strong: { surface: 0.06, sheen: 1.10, inner: 0.80, vibrancy: 1.50, rim: 0.90, ca: 0.45, tint: 0.16, edgeLight: 0.55,
              bandScale: 1.4, offScale: 1.6, frost: 0.40 },
  };
  window.__cfGlassPreset = function (name) {
    if (name === 'auto') {
      TUNE.auto = true;
      autoCalibrate();
      return 'auto';
    }
    var p = PRESETS[name];
    if (!p) return Object.keys(PRESETS);
    for (var k in p) TUNE[k] = p[k];
    TUNE.auto = false;              /* 手动档位关闭自动校准 */
    applyTuneUniforms();
    return JSON.parse(JSON.stringify(TUNE));
  };
  window.__cfGlassWallpaper = function (url) {
    return loadImage(url).then(function (im) {
      wpImg = im;
      uploadTexture();
      return wpImg.naturalWidth + 'x' + wpImg.naturalHeight;
    });
  };

  /* ---------------- 7. 生命周期 ---------------- */
  function cleanupOld() {
    /* 清掉 v1（html2canvas）时代残留的东西 */
    var old = document.getElementById('cf-refract');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    /* 用户要求移除 FPS 角标：清掉 pjax 缓存页里可能残留的旧角标 */
    var fb = document.getElementById(FPS_ID);
    if (fb && fb.parentNode) fb.parentNode.removeChild(fb);
    fps.el = null;
    document.documentElement.classList.remove('cf-refract-on');
  }

  function initCanvas() {
    canvas = document.getElementById(CANVAS_ID);
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = CANVAS_ID;
    }
    /* 关键三件事：
       · fixed + inset 0：和壁纸同参照系（视口）；
       · z-index:-1：盖住 body::before（同为 -1，树序在它之后），
         同时压在一切正文（正常流 → 更高层）之下；
       · pointer-events:none：整张画布对交互完全隐形。 */
    canvas.style.cssText =
      'position:fixed;left:0;top:0;width:100vw;height:100vh;' +
      'pointer-events:none;z-index:-1;display:block;';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    injectSlabCss();
  }

  /* demo 的玻璃元素自带 1px 白色包边 + 投影 —— "玻璃板"的轮廓定义。
     plan3.css 出于旧考虑把 border 摘成了 0，这里用 outline 补回
     （outline 独立于 border、跟随圆角、不会和 plan3 的规则打架），
     玻璃失败时随 .cf-glass 类一起消失。
     另外：新纳入的列表条目 / chip 在 plan3.css 里没有"摘底色"规则，
     必须在这里摘掉它们自己的白底和 backdrop-filter，否则玻璃透不出来。 */
  function injectSlabCss() {
    var id = 'cf-glass-slab';
    var st = document.getElementById(id);
    if (!st) {
      st = document.createElement('style');
      st.id = id;
      document.head.appendChild(st);
    }
    st.textContent =
      '.cf-glass{outline:1px solid rgba(255,255,255,.10);outline-offset:-1px;' +
      'box-shadow:0 8px 32px rgba(0,0,0,.3)!important}' +
      /* Hydro 主程序(hydro entry.js)会在 .main 里插一张全屏装饰 canvas
         （id 形如 c_n19 / c_n24，position:fixed / opacity:.5 / z-index:-1）。
         它虽然 DOM 树序在玻璃 canvas 之前，但处在 .main 自身的层叠上下文里，
         实际绘制会压到玻璃 canvas 之上：顶栏里出现一条水平深线（那张画布的
         绘制边界），且线上/线下高光不一致。把它降到玻璃 canvas 之下即可，
         装饰本身保留（壁纸线稿照常可见）。A/B 实测 z-index:-2 与 opacity:0
         的顶栏表现完全一致，说明这一条就是根因。 */
      /* ⚠ 2026-12-04 实测修正：这张 canvas 的父节点是 .main 里的 DIV，
         它自己创建层叠上下文，z-index:-2 只在那个上下文内有效，逃不出来，
         实际仍绘制在玻璃 canvas(BODY 直属 z:-1)之上 —— 就是用户说的
         "顶层只有透明没折射、滚动才露出第二层折射"的根因。必须直接隐藏。 */
      'canvas[id^="c_n"]{display:none!important}' +
      'html.cf-glass-fail .cf-glass{outline:none}';
  }

  function initFps() {
    try {
      fps.show = !(window.localStorage && localStorage.getItem('cf-glass-fps') === '0')
        && !/[?&]glassfps=0/.test(location.search);
    } catch (e) { fps.show = true; }
    if (!fps.show) return;
    var d = document.createElement('div');
    d.id = FPS_ID;
    d.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483000;' +
      'padding:8px 14px;border-radius:12px;background:rgba(0,0,0,.6);' +
      'border:1px solid rgba(255,255,255,.2);' +
      'font:600 13px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;' +
      'color:#f6c344;pointer-events:none;transition:opacity .4s;';
    d.textContent = '玻璃: 启动中…';
    document.body.appendChild(d);
    fps.el = d;
  }
  function badge(text, color) {
    if (!fps.el) return;
    fps.el.textContent = text;
    if (color) fps.el.style.color = color;
  }

  function fail(reason) {
    ready = false;
    dirty = false;
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
    /* 摘掉所有玻璃类，元素退回 plan3.css 的 CSS 底色（白纱 + 描边兜底） */
    document.querySelectorAll('.' + MARK).forEach(function (el) {
      el.classList.remove(MARK);
      el.classList.remove(MARK_ON);
    });
    document.documentElement.classList.add(FALLBACK);
    document.documentElement.setAttribute('data-glass-fail', reason);
    /* 角标变红、报出原因，8 秒后再撤 —— 截图/肉眼都能直接看到失败原因 */
    badge('玻璃已停用: ' + reason, '#ff6b6b');
    setTimeout(function () {
      if (fps.el && fps.el.parentNode) fps.el.parentNode.removeChild(fps.el);
      fps.el = null;
    }, 8000);
    try { console.warn('[cf-glass] disabled:', reason); } catch (e) {}
  }

  function bindEvents() {
    /* 滚动/resize 都由 frame 的矩形轮询兜住（壁纸 fixed，矩形不变就不用重绘），
       这里只挂 DOM 结构类的事件：换页 → 重新收集 */
    document.addEventListener('pjax-end', function () { setTimeout(refreshList, 60); });
    mo = new MutationObserver(function () {
      clearTimeout(mo.t);
      mo.t = setTimeout(refreshList, 300);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    setInterval(refreshList, 4000);
    (function watchNarrow() {
      if (!window.matchMedia) return;
      var mq = window.matchMedia('(max-width: 600px)');
      var last = mq.matches;
      var on = function () {
        if (mq.matches === last) return;
        last = mq.matches;
        refreshList();
      };
      if (mq.addEventListener) mq.addEventListener('change', on);
      else if (mq.addListener) mq.addListener(on);
    })();
    /* 主题换壁纸（acrylic 动态换背景时）：
       __cfGlassWallpaper 只换玻璃纹理 —— 页面背景要同步换，两边才对得上 */
  }

  function boot() {
    try {
      cleanupOld();
      /* 用户要求移除右下角 FPS 角标：不再初始化。frame() 里对 fps.el 有判空，安全。 */
      /* 等 .cf-side / .cf-bar 出现（Sidebar 插件的 DOM 也是注入的） */
      if (!document.querySelector('.cf-side') && !document.querySelector('.cf-bar')) {
        if ((boot.n = (boot.n || 0) + 1) < 40) return setTimeout(boot, 60);
        return badge('玻璃: 未找到侧栏 DOM', '#ff6b6b');
      }
      /* 等壁纸挂上（acrylic 是页面加载后 JS 挂的） */
      var tries = 0;
      (function findWallpaper() {
        var wp;
        try { wp = wallpaper(); } catch (e) { return fail('probe: ' + e.message); }
        if (wp) return start(wp);
        badge('玻璃: 等壁纸出现 ' + tries + '/80…');
        if (++tries > 80) return fail('no wallpaper');       /* 80 × 150ms ≈ 12s */
        setTimeout(findWallpaper, 150);
      })();
    } catch (e) { fail('boot: ' + e.message); }
  }

  function start(wp) {
    try {
      DOCMODE = !wp.fixed;
      if (DOCMODE) log('⚠ 壁纸不是 fixed 定位：滚动采样走近似补偿');
      /* 覆盖壁纸时把页面背景也换成同一张，玻璃采样与肉眼所见保持一致 */
      if (bgOverride()) injectBgStyle(wp.url);
      measurePageSat();
      initCanvas();
      initGL();
    } catch (e) { return fail('gl: ' + e.message); }
    loadImage(wp.url).then(function (im) {
      wpImg = im;
      uploadTexture();
      ready = true;
      refreshList();
      requestAnimationFrame(frame);
      bindEvents();
      badge('玻璃: 就绪', '#4ecdc4');
      log('ready: ' + targets.length + ' targets, tex ' +
        wpImg.naturalWidth + 'x' + wpImg.naturalHeight,
        DOCMODE ? '(document mode)' : '(fixed mode)',
        'sat', PAGE_SAT);
    }).catch(function (e) { fail('img: ' + e.message); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 120); });
  } else setTimeout(boot, 120);
})();
