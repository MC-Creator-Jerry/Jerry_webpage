/* ============================================================
   小蓝页 · 终末地风格加载动画引导脚本
   - 白底蓝字「小蓝页」淡入
   - 1 秒内随机出现 4~8 个蓝色方块
   - 随后方块撤离、画面全白、揭晓网站内容（整段 ≤ 2s）
   - 站内链接跳转（主页→附页等）不重播动画
   - 尊重 prefers-reduced-motion；任何异常都会兜底揭晓内容
   ============================================================ */
(function () {
  // 尽早恢复用户保存的深浅色偏好：在首帧绘制前同步设置，杜绝刷新/跳转闪烁与偏好丢失
  try {
    var __t = localStorage.getItem('xl_theme');
    if (__t === 'dark' || __t === 'light') document.documentElement.setAttribute('data-theme', __t);
  } catch (e) {}
  // 尽早恢复用户保存的自定义背景：首帧前同步设置 CSS 变量，杜绝刷新/跳转闪烁
  try {
    var __bg = localStorage.getItem('xl_bg');
    if (__bg) {
      var __o = JSON.parse(__bg);
      if (__o && (__o.color || __o.image)) {
        if (__o.color) document.documentElement.style.setProperty('--xl-bg-color', __o.color);
        if (__o.image) document.documentElement.style.setProperty('--xl-bg-image', 'url("' + String(__o.image).replace(/"/g, '\\"') + '")');
        document.documentElement.classList.add('xl-has-bg');
      }
    }
  } catch (e) {}

  var doc = document;
  var HOLD = false;       // 页面要求等数据渲染完成后再揭晓
  var revealed = false;   // safeReveal 幂等保护

  // 从 cookie 读取登录账号（callback.js 写入 gh_user）
  function getLoginFromCookie() {
    try {
      var m = document.cookie.match(/(?:^|; )gh_user=([^;]+)/);
      if (m) return decodeURIComponent(m[1]);
    } catch (e) {}
    return null;
  }

  // 加载层欢迎词：直接读 auth.js 写入的客户端登录态缓存，不再打 /api/me
  function refreshLoaderLogin() {
    try {
      var r = sessionStorage.getItem('__xl_me');
      if (r) {
        var o = JSON.parse(r);
        if (o && o.data && o.data.login) {
          var txt = doc.querySelector('.xl-load-text');
          if (txt) txt.innerHTML = buildLoaderText(o.data.login);
        }
      }
    } catch (e) {}
  }

  // 加载动画三行字：未登录保持原样，登录后改为「欢迎回来\n【用户名】」
  function buildLoaderText(login) {
    if (login) {
      var esc = String(login).replace(/[&<>"]/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
      });
      return '<span class="xl-line">欢迎回来</span><span class="xl-line">【' + esc + '】</span>';
    }
    return '<span class="xl-line">欢迎来到</span><span class="xl-line">小蓝页</span><span class="xl-line">Jerry&#39;s Webpage</span>';
  }

  function safeReveal() {
    if (revealed) return;
    revealed = true;
    var loader = doc.getElementById('xlLoader');
    if (loader) {
      // 揭晓前把进度条补满到 100%，保证视觉收尾连贯
      var pf = loader.querySelector('.xl-prog-v-fill');
      var pp = loader.querySelector('.xl-prog-v-pct');
      if (pf) pf.style.height = '100%';
      if (pp) pp.textContent = '100%';
    }
    // 露出正文
    doc.documentElement.classList.remove('xl-booting');
    // 正文轻微入场（从下往上淡入 + 极轻微缩放）
    doc.documentElement.classList.add('xl-entered');
    // 整块加载层（白底 + 蓝色长方块 + 「小蓝页」文字）一起淡出 —— 三者同时消失
    if (loader && loader.parentNode) {
      loader.classList.add('xl-hide');
      setTimeout(function () {
        if (loader && loader.parentNode) loader.parentNode.removeChild(loader);
      }, 420);
    }
  }
  // 供页面在“数据渲染完成”后主动揭晓（与 HOLD 配合）
  window.__xlReveal = safeReveal;

  // 登录态确认后由 auth.js 调用：把加载层欢迎词刷新为「欢迎回来\n【用户名】」
  // 解决回归——boot.js 在加载瞬间已用 cookie/sessionStorage 定稿文字，auth.js 异步 /api/me
  // 确认登录后原先不回写，导致新标签/会话清空时仍显示「欢迎来到小蓝页」。
  window.__xlSetLoginText = function (login) {
    try {
      var txt = doc.querySelector('.xl-load-text');
      if (txt) txt.innerHTML = buildLoaderText(login);
    } catch (e) {}
  };

  // 兜底（绝对上限，run() 永不清除）：任何路径（含 HOLD / reduced / run 异常）都保证 ≤3.2s 揭晓，
  // 避免内容被永久隐藏在加载层之下。2026-09-19 修复：旧逻辑 clearTimeout 后若 run() 在重建前抛错会卡死。
  setTimeout(safeReveal, 3200);

  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // 跳过开场动画：GitHub 镜像页（github.io）会立即跨源跳到 CF 主站，播开场动画只会「闪一下」再跳走；
  // 从自有站点（CF 主站 / GH 镜像）跳来时也跳过，避免站间切换重复播 2 秒开场，体感更连贯。
  // 注：sessionStorage 是按源隔离的，跨站时 __xl_intra 传不过来，故这里用 hostname/referrer 兜住跨站场景。
  var skipIntro = false;
  try {
    if (location.hostname.indexOf('github.io') !== -1) skipIntro = true;
    else {
      var _ref = document.referrer || '';
      if (_ref) {
        var _rh = '';
        try { _rh = new URL(_ref).hostname; } catch (e2) {}
        if (_rh === 'mc-creator-jerry-webpage.pages.dev' || _rh === 'mc-creator-jerry.github.io') skipIntro = true;
      }
    }
  } catch (e) {}

  // 判断是否「站内跳转」（跳过开场动画）：主信号是 __xl_intra（同源链接点击或程序化跳转前已置位，
  // 且经 location.replace 同源跳转会保留）。
  // 仅在 navType 明确为 reload / back_forward（刷新、前进后退）时排除，确保这些场景仍照常播放开场动画；
  // 若性能条目暂时缺失（navType 为 ''），仍按 __xl_intra 判定为站内跳转，避免目标页重播开场动画
  //（即修复「加载动画完成后又刷新加载页」的回归：2026-09-05 把 navType 默认改 '' 后，
  //  站内跳转在性能条目未就绪时会被误判为非站内而重播动画）。
  var intra = false;
  try {
    var nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
    var navType = nav.type || '';
    intra = (sessionStorage.getItem('__xl_intra') === '1') && navType !== 'reload' && navType !== 'back_forward';
    sessionStorage.removeItem('__xl_intra'); // 读取即消费，避免影响后续刷新
  } catch (e) {}

  // 标记加载中，隐藏真实内容（先加类，首帧即生效，避免闪烁）
  // 站内跳转 / 跨站跳过开场时不遮挡正文：过渡交给 common.js 的导航加载动画，正文本就已在目标页就绪
  if (!intra && !skipIntro) doc.documentElement.classList.add('xl-booting');

  // 同源链接点击：标记「本站内跳转」，目标页据此不重播开场动画
  // 关键修复：仅对「真实站内跳转」置位；被其它处理器拦截 / 弹窗 / 自链接 / 修饰键 / download 等情况不置位，
  // 且若点击后本页并未真正离开（标记未被目标页消费），1.2s 内自愈清除，避免污染下一次加载。
  // （历史 bug：标记被误置且未消费，导致后续刷新 / 加载直接走到“已完成”的收尾态，跳过开场动画。）
  doc.addEventListener('click', function (e) {
    try {
      var a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (!a) return;
      var href = a.getAttribute('href');
      if (!href || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey || e.button || e.defaultPrevented) return;
      if (/^#/.test(href) || /^javascript:/i.test(href) || /^mailto:/i.test(href) || /^\?/.test(href)) return;
      if (a.hasAttribute('download')) return;
      if (!(a.href && a.href.indexOf(location.origin) === 0)) return;
      if (a.href === location.href) return; // 自链接（指向当前页）会触发刷新，不应跳过开场动画
      sessionStorage.setItem('__xl_intra', '1');
      var _cur = location.href;
      setTimeout(function () {
        try { if (location.href === _cur) sessionStorage.removeItem('__xl_intra'); } catch (e2) {}
      }, 1200);
    } catch (e) {}
  });

  function buildLoader() {
    var loader = doc.getElementById('xlLoader');
    if (loader) return loader;
    loader = doc.createElement('div');
    loader.id = 'xlLoader';
    loader.className = 'xl-loader';
    loader.innerHTML =
      '<div class="xl-intro">' +
        '<div class="xl-glow">' +
          '<i class="xl-spark s1"></i><i class="xl-spark s2"></i><i class="xl-spark s3"></i><i class="xl-spark s4"></i>' +
        '</div>' +
        '<div class="xl-intro-title"><span class="t1">Jerry\'s webpage</span><span class="t2">小蓝页</span></div>' +
        '<div class="xl-prog-v"><div class="xl-prog-v-fill"></div><div class="xl-prog-v-dot"></div></div>' +
        '<div class="xl-prog-v-pct">0%</div>' +
      '</div>' +
      // 居中的「正在加载中」放在 .xl-intro 之外，避免阶段二右滑时被一起带走
      '<div class="xl-loading-label">正在加载中</div>' +
      '<div class="xl-sqs"></div>' +
      '<div class="xl-load-text">' + buildLoaderText(getLoginFromCookie()) + '</div>';
    doc.body.appendChild(loader);
    return loader;
  }

  function run() {
    HOLD = !!window.__xlHoldReveal;
    // 无障碍：reduced-motion 用户直接揭晓；跨站（镜像页 / 从自有站点跳来）同样跳过开场动画，直接揭晓
    if (reduced || skipIntro) { safeReveal(); return; }
    // 站内跳转：内容已在目标页就绪，不重播开场动画、不盖加载层。
    // 2026-09-19 修复：原 reduced||intra 合并分支在「reduced + HOLD 页」时会直接 return 且不揭晓，
    // 导致加载层（白底 + 蓝方块）永久残留，刷新后卡在加载页。
    if (intra) { return; }

    var loader = buildLoader();
    refreshLoaderLogin(); // 若 cookie 不可读，通过 /api/me 更新为欢迎回来
    requestAnimationFrame(function () { loader.classList.add('xl-show'); });

    // 整段序列兜底：比正常流程略长，保证异常时也能揭晓（HOLD 时给页面更多渲染时间）
    setTimeout(safeReveal, HOLD ? 2600 : 2400);

    // ---- 阶段一：左上角标题 + 左侧竖直进度条（从上往下）----
    var intro = loader.querySelector('.xl-intro');
    var fill = intro.querySelector('.xl-prog-v-fill');
    var pct = intro.querySelector('.xl-prog-v-pct');
    var dot = intro.querySelector('.xl-prog-v-dot');
    var PROG_MS = 700;
    var t0 = (performance && performance.now) ? performance.now() : Date.now();
    (function tick() {
      var n = (performance && performance.now) ? performance.now() : Date.now();
      var p = Math.min(100, Math.round((n - t0) / PROG_MS * 100));
      if (fill) fill.style.height = p + '%';
      if (pct) pct.textContent = p + '%';
      if (dot) dot.style.top = p + '%';
      if (p < 100) requestAnimationFrame(tick);
      else phaseSlide();
    })();

    // ---- 阶段二：整个面板往右滑 ----
    function phaseSlide() {
      intro.classList.add('xl-slide');
      setTimeout(phasePrev, 320);
    }

    // ---- 阶段三：衔接「之前的」终末地动画（蓝字 + 随机方块 + 白 → 揭晓）----
    function phasePrev() {
      // 进度条阶段不显示三行字，进入阶段三（方块）才淡入
      loader.classList.add('xl-msg');
      var sqs = loader.querySelector('.xl-sqs');
      var count = 4 + Math.floor(Math.random() * 5); // 4~8 个
      var squares = [];
      var vw = window.innerWidth, vh = window.innerHeight;

      for (var i = 0; i < count; i++) {
        (function (i) {
          var s = doc.createElement('div');
          s.className = 'xl-sq';
          // 相对大的长方形方块：宽高独立随机，形成矩形块
          var pad = 16; // 边距，确保方块不出屏幕
          var w = 60 + Math.random() * 120;   // 60~180
          var h = 34 + Math.random() * 80;    // 34~114
          if (w > vw - pad * 2) w = Math.max(20, vw - pad * 2);
          if (h > vh - pad * 2) h = Math.max(20, vh - pad * 2);
          s.style.width = w + 'px';
          s.style.height = h + 'px';
          // 限制在屏幕内（含边距），避免贴边或出屏
          var availW = Math.max(0, vw - w - pad * 2);
          var availH = Math.max(0, vh - h - pad * 2);
          s.style.left = (pad + Math.random() * availW) + 'px';
          s.style.top = (pad + Math.random() * availH) + 'px';
          // 随机赋予花纹 / 半透明（部分）
          var r = Math.random();
          if (r < 0.34) s.classList.add('pat');        // 约 1/3 带花纹
          else if (r < 0.62) s.classList.add('dim');   // 约 1/4 半透明
          sqs.appendChild(s);
          squares.push(s);
          setTimeout(function () { s.classList.add('xl-in'); }, 180 + i * 70);
        })(i);
      }

      // 长方块保持显示，直到整块加载层淡出时与白底、「小蓝页」文字同时消失
      // HOLD 时不在此自动揭晓，交由页面在列表渲染完成后调用 window.__xlReveal()
      // 优化：HOLD 机制无页面启用（全仓库无 __xlHoldReveal 设置），850ms 固定停留让快网白等。
      // 改为方块入场后短暂停留即揭晓；2400/3200ms 兜底保持不变，慢网/异常仍安全。
      if (!HOLD) setTimeout(safeReveal, 180);
    }
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }
})();
