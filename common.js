/* common.js — 小蓝页共享输入增强：文本域自动增高 + 字数计数
 * 用法：
 *   <textarea class="edit-textarea auto-grow" ...></textarea>
 *   <input class="edit-input" id="x" maxlength="200" />
 *   <span class="char-count" data-for="x"></span>
 * 无需手动调用，脚本在 DOM 就绪后自动初始化页面内所有 .auto-grow 与带 maxlength 的字段。
 */
/* ===== 页间导航加载动画：主页↔辅页 切换时盖白 + 蓝色进度条 ===== */
(function () {
  'use strict';
  var KEY = 'xl_nav_loader';
  var MIN_MS = 650; // 最短展示时长，避免极快导航时一闪而过、体感“没了”
  function el() { return document.getElementById('xl-loader'); }
  function build() {
    var n = document.createElement('div');
    n.id = 'xl-loader';
    n.className = 'xl-loader xl-nav';
    n.innerHTML =
      '<div class="xl-loader-inner">' +
        '<div class="xl-loader-text">正在加载资源</div>' +
        '<div class="xl-loader-pct">0%</div>' +
        '<div class="xl-loader-bar"><div class="xl-loader-fill"></div></div>' +
      '</div>';
    (document.body || document.documentElement).appendChild(n);
    return n;
  }
  function show() {
    var n = el();
    if (!n) n = build();
    n.classList.remove('xl-hidden');
    return n;
  }
  function hide() {
    var n = el();
    if (!n) return;
    n.classList.add('xl-hidden');
    setTimeout(function () { if (n && n.parentNode) n.parentNode.removeChild(n); }, 650);
  }
  function animate() {
    var n = show();
    var fill = n.querySelector('.xl-loader-fill');
    var pct = n.querySelector('.xl-loader-pct');
    var p = 0;
    var t0 = Date.now();
    fill.style.width = '0%';
    pct.textContent = '0%';
    var timer = setInterval(function () {
      p += Math.random() * 11 + 5;
      if (p > 92) p = 92;
      fill.style.width = p + '%';
      pct.textContent = Math.round(p) + '%';
    }, 170);
    function finish() {
      clearInterval(timer);
      fill.style.width = '100%';
      pct.textContent = '100%';
      var elapsed = Date.now() - t0;
      // 至少展示 MIN_MS，保证可见；不论 load 是否已触发
      setTimeout(hide, Math.max(280, MIN_MS - elapsed));
    }
    if (document.readyState === 'complete') finish();
    else {
      window.addEventListener('load', finish);
      // 兜底：DOM 已就绪即收尾，避免长时间等图片/iframe 卡在 92%；绝对上限再加一道保险
      if (document.readyState !== 'loading') setTimeout(finish, 900);
      setTimeout(finish, 1800);
    }
  }
  // 暴露给键盘快捷键等「程序化站内跳转」：出发页立即盖白 + 目标页据此播放导航加载动画
  // （点击 <a> 由下方 click 监听处理；location.href 直接跳转不会触发 click，故需此出口）
  window.__xlNavStart = function () {
    try { sessionStorage.setItem(KEY, '1'); } catch (e2) {}
    show();
  };
  // 出发页：点击站内链接 → 立即盖白 + 记录标记，目标页据此播放动画
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#' || href.charAt(0) === '?') return;
    if (a.target === '_blank' || a.hasAttribute('download')) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; // 新标签/修饰键不视为站内跳转
    // 仅站内 / 相对路径链接
    if (/^(https?:)?\/\//i.test(href) && href.indexOf(location.host) === -1) return;
    try { sessionStorage.setItem(KEY, '1'); } catch (e2) {}
    show();
    // 若导航未真正发生（同页/被拦截），看守狗收掉白屏
    setTimeout(function () { if (el()) hide(); }, 1600);
  }, true);
  // 目标页：从站内导航过来则播放动画
  try {
    if (sessionStorage.getItem(KEY) === '1') {
      sessionStorage.removeItem(KEY);
      // 若开场 boot loader 仍在（站间跳转/首次加载重叠），跳过导航进度条，避免双层白屏叠加闪烁
      if (document.documentElement.classList.contains('xl-booting')) return;
      animate();
    }
  } catch (e) {}
})();

(function () {
  'use strict';

  function autoGrow(el) {
    if (!el.offsetParent) return; // 隐藏时不计算，避免高度被压成 0
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }

  function getCounter(field) {
    if (!field.id) return null;
    return document.querySelector('.char-count[data-for="' + CSS.escape(field.id) + '"]');
  }

  function updateCounter(field) {
    var c = getCounter(field);
    if (!c) return;
    var max = parseInt(field.getAttribute('maxlength') || '0', 10);
    var len = (field.value || '').length;
    c.textContent = len + ' / ' + max;
    if (len > max) c.classList.add('over');
    else c.classList.remove('over');
  }

  function init() {
    document.querySelectorAll('textarea.auto-grow').forEach(function (t) {
      autoGrow(t);
      t.addEventListener('input', function () { autoGrow(t); updateCounter(t); });
      updateCounter(t);
    });
    document.querySelectorAll('input[maxlength], textarea[maxlength]').forEach(function (f) {
      if (!getCounter(f)) return;
      f.addEventListener('input', function () { updateCounter(f); });
      updateCounter(f);
    });
  }

  if (document.readyState !== 'loading') init();
  else document.addEventListener('DOMContentLoaded', init);
})();

/* common.js — 流畅动画：滚动揭示 + 图片淡入
 * 与 common.css 配套：仅用透明度过渡（opacity-only），避免与悬浮位移冲突；
 * 排除弹层（.modal / .settings-panel 等）内部元素，避免永久隐藏。
 */
(function () {
  'use strict';
  var d = document;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var SKIP = '.modal-overlay,.settings-overlay,.modal,.settings-panel,.pop-menu,.user-popup,.dropdown,.modal-card,.tab-pane';

  function tag() {
    var sel = '.section-card,.prod-card,.feature-card,.card,.post,.user-card,.product-card,.notice-item,.comment-item';
    d.querySelectorAll(sel).forEach(function (el) {
      if (el.closest && el.closest(SKIP)) return;            // 弹层内部不揭示
      if (el.classList.contains('xl-reveal') || el.classList.contains('in')) return;
      el.classList.add('xl-reveal');
    });
  }
  tag();

  if (reduce) {
    d.querySelectorAll('.xl-reveal,.section-card,.prod-card,.feature-card').forEach(function (e) { e.classList.add('in'); });
    return;
  }

  var els = d.querySelectorAll('.xl-reveal,.section-card,.prod-card,.feature-card');
  if (!('IntersectionObserver' in window) || !els.length) {
    els.forEach(function (e) { e.classList.add('in'); });
    return;
  }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
    });
  }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' });
  els.forEach(function (e) { io.observe(e); });

  // 图片淡入
  d.querySelectorAll('img').forEach(function (img) {
    if (img.complete) img.classList.add('loaded');
    else img.addEventListener('load', function () { img.classList.add('loaded'); });
  });
})();

/* ============ 按钮图标：用图片图标（<img class="ico">）替代文字/emoji ============ */
// 2026-09-08 移除：旧的 <img class="ico"> 注入与下方「小蓝条显示模式」IIFE 的 injectIcons()
// 重复工作，会让 .bar-text 内残留 <img>（在 tile 模式显示为「文字左边的小图标」）。
// 现在顶栏所有 .bar-btn 的图标统一由 injectIcons()（统一 SVG 风格）注入。
// 浮动的「发送」按钮仍用 send.svg 兜底（避免 video 控件/动态创建按钮拿不到 SVG）：

/* ============ 帖子附件渲染（视频/音频/图片/其他），video-only 自动预览 ============ */
window.XLMedia = (function () {
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function humanSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }
  function url(key) { return '/api/file?key=' + encodeURIComponent(key); }

  function isVideoOnly(files, hasText) {
    return !!(files && files.length === 1 && /^video\//.test(files[0].type || '') && !hasText);
  }

  function build(files, opts) {
    opts = opts || {};
    if (!files || !files.length) return '';
    if (opts.videoOnly) {
      var f = files[0];
      return '<div class="att att-video-only">' +
        '<video class="att-video-auto" src="' + url(f.key) + '" autoplay muted loop playsinline controls preload="metadata"></video>' +
        '</div>';
    }
    var tiles = files.map(function (f) {
      var u = url(f.key);
      var t = f.type || '';
      if (/^image\//.test(t)) {
        return '<a class="att-tile att-img" href="' + u + '" target="_blank" rel="noopener">' +
          '<img src="' + u + '" alt="' + esc(f.name) + '" loading="lazy" onerror="this.parentNode.style.display=\'none\'"></a>';
      }
      if (/^video\//.test(t)) {
        return '<video class="att-tile att-video" src="' + u + '" controls playsinline preload="metadata"></video>';
      }
      if (/^audio\//.test(t)) {
        return '<div class="att-tile att-audio"><audio controls src="' + u + '"></audio></div>';
      }
      var ext = (String(f.name).split('.').pop() || 'FILE').toUpperCase().slice(0, 5);
      return '<a class="att-tile att-file" href="' + u + '" download="' + esc(f.name) + '">' +
        '<span class="att-ext">' + esc(ext) + '</span>' +
        '<span class="att-meta"><span class="att-name">' + esc(f.name) + '</span>' +
        '<span class="att-size">' + humanSize(f.size) + '</span></span></a>';
    }).join('');
    return '<div class="att att-grid count-' + Math.min(files.length, 4) + '">' + tiles + '</div>';
  }

  return { url: url, isVideoOnly: isVideoOnly, build: build };
})();

/* ============ 流量埋点：页面加载后上报一次 PV/UV ============ */
(function () {
  function getVid() {
    try {
      var v = localStorage.getItem('xl_vid');
      if (!v) {
        v = 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
        localStorage.setItem('xl_vid', v);
      }
      return v;
    } catch (e) {
      return '';
    }
  }
  function shouldTrack() {
    var p = location.pathname || '';
    // 不统计看板页自身与接口，避免自干扰
    if (/^\/stats\//.test(p) || /^\/api\//.test(p)) return false;
    return true;
  }
  function send() {
    if (!shouldTrack()) return;
    var payload = JSON.stringify({
      path: (location.pathname || '/') + (location.search || ''),
      title: document.title || '',
      ref: document.referrer || '',
      vid: getVid(),
      hour: new Date().getHours() // 访客本地小时（0-23），用于时段分布
    });
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/track', new Blob([payload], { type: 'application/json' }));
      } else {
        fetch('/api/track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true
        }).catch(function () {});
      }
    } catch (e) { /* 埋点失败不影响页面 */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(send, 0); });
  else setTimeout(send, 0);
})();

/* ============ 访客态导航门控：未登录仅显示 搜索/产品/订阅和博客/登录 ============ */
/* 登录后才出现的按钮槽位：notice(消息中心) / redeem(兑换码) / support(支持与付款)。
   登录态以 cookie gh_user= 或 window.JW_AUTH 判定；SSO 登录会重载页面，重载后自然显示。
   门控函数给这些按钮打 .xl-login-only，并给 <html> 加 .xl-guest（CSS 隐藏）。 */
(function () {
  function xlHasLogin() {
    try {
      if (/(?:^|;\s*)gh_user=/.test(document.cookie)) return true;
      if (window.JW_AUTH && window.JW_AUTH.user) return true;
      return false;
    } catch (e) { return false; }
  }
  var LOGIN_ONLY = { notice: 1, redeem: 1, support: 1 };
  function slotOf(b) {
    var tag = b.tagName ? b.tagName.toLowerCase() : '';
    var cls = b.className || '';
    var id = b.id || '';
    var href = (b.getAttribute && b.getAttribute('href')) || b.href || '';
    var txt = ((b.getAttribute && b.getAttribute('data-zh')) || b.textContent || '').trim();
    if (/(^|\s)bar-avatar(\s|$)/.test(cls)) return 'login';
    if (id === 'loginBtn' || id === 'logoutBtn') return 'login';
    if (id === 'noticeBtn' || id === 'noticeBadge' || /\/notice\//.test(href) || /消息中心|通知中心|通知/.test(txt)) return 'notice';
    if (id === 'redeemBtn' || /\/redeem\//.test(href) || /兑换码|兑换/.test(txt)) return 'redeem';
    if (/\/groups\//.test(href) || /群组/.test(txt)) return 'groups';
    if (id === 'subBlogBtn' || /\/sub-blog\//.test(href) || /订阅和博客/.test(txt)) return 'subBlog';
    if (id === 'supportPayBtn' || /\/support\//.test(href) || /支持与付款/.test(txt)) return 'support';
    if (/\/products\.html/.test(href) || /产品/.test(txt)) return 'products';
    return 'other';
  }
  window.__xlHasLogin = xlHasLogin;
  window.__xlApplyNavGate = function () {
    try {
      var guest = !xlHasLogin();
      document.documentElement.classList.toggle('xl-guest', guest);
      var bars = document.querySelectorAll('.bar-right');
      bars.forEach(function (bar) {
        bar.querySelectorAll('.bar-btn, .xl-search').forEach(function (b) {
          if (LOGIN_ONLY[slotOf(b)]) b.classList.add('xl-login-only');
        });
      });
    } catch (e) {}
  };
  // 兜底：DOM 就绪与资源加载完各再跑一次，覆盖动态注入的 bar
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', window.__xlApplyNavGate);
  else window.__xlApplyNavGate();
  window.addEventListener('load', window.__xlApplyNavGate);
})();

/* ============ 顶栏搜索框 + 群组入口（注入到每个页面的 .bar-right；私信入口已并入通知中心） ============ */
(function () {
  function isSearchPage() { return /\/search\//.test(location.pathname); }
  function injectBarExtras(bar) {
    if (!bar) return;
    try {
      // 「订阅和博客」落地页自身不再注入该按钮（避免自链）；其余页一律注入
      if (!/sub-blog/.test(location.pathname) && !bar.querySelector('#subBlogBtn')) {
        var sc = document.querySelector('script[src*="common.js"]');
        var src = sc ? (sc.getAttribute('src') || '') : '';
        var mm = src.match(/^((?:\.\.\/)*)/);
        var pre = mm ? mm[1] : '';
        var sb = document.createElement('a');
        sb.className = 'bar-btn'; sb.id = 'subBlogBtn';
        sb.href = pre + 'sub-blog/';
        sb.setAttribute('data-zh', '订阅和博客'); sb.setAttribute('data-en', 'Subscribe & Blog');
        sb.textContent = '订阅和博客';
        var notice = bar.querySelector('#noticeBtn');
        if (notice) bar.insertBefore(sb, notice.nextSibling); else bar.appendChild(sb);
      }
      // 「支持与付款」：支持页自身不重复注入
      if (!/support/.test(location.pathname) && !bar.querySelector('#supportPayBtn')) {
        var sc2 = document.querySelector('script[src*="common.js"]');
        var src2 = sc2 ? (sc2.getAttribute('src') || '') : '';
        var mm2 = src2.match(/^((?:\.\.\/)*)/);
        var pre2 = mm2 ? mm2[1] : '';
        var sp = document.createElement('a');
        sp.className = 'bar-btn'; sp.id = 'supportPayBtn';
        sp.href = pre2 + 'support/';
        sp.setAttribute('data-zh', '支持与付款'); sp.setAttribute('data-en', 'Support & Payment');
        sp.textContent = '支持与付款';
        var prod = bar.querySelector('a[href*="products.html"]');
        if (prod) bar.insertBefore(sp, prod);
        else { var sbx = bar.querySelector('#subBlogBtn'); if (sbx) bar.insertBefore(sp, sbx.nextSibling); else bar.appendChild(sp); }
      }
    } catch (e) {}
  }
  function inject() {
    if (isSearchPage()) return;
    var bars = document.querySelectorAll('.bar-right');
    if (!bars.length) return;
    bars.forEach(function (bar) {
      if (!bar || bar.querySelector('.xl-search') || bar.querySelector('.xl-dm')) return;
      var form = document.createElement('form');
      form.className = 'xl-search';
      form.setAttribute('action', (typeof sitePrefix === 'function' ? sitePrefix() : '') + 'search/');
      form.method = 'get';
      var inp = document.createElement('input');
      inp.type = 'search'; inp.name = 'q'; inp.className = 'xl-search-input';
      inp.placeholder = '搜索'; inp.setAttribute('aria-label', '搜索'); inp.maxLength = 80;
      // 放大镜按钮始终存在：仅图标模式下由 CSS 显示并收起输入框，其余模式隐藏（display:none）
      var toggle = document.createElement('button');
      toggle.type = 'button'; toggle.className = 'xl-search-toggle';
      toggle.setAttribute('aria-label', '搜索');
      toggle.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>';
      form.appendChild(toggle);
      form.appendChild(inp);
      toggle.addEventListener('click', function (e) {
        e.preventDefault();
        var open = inp.classList.toggle('open');
        if (open) { try { inp.focus(); } catch (err) {} }
        else { inp.value = ''; if (window.__xlCloseSearch) window.__xlCloseSearch(form); }
      });

      var notice = bar.querySelector('#noticeBtn');
      var login = bar.querySelector('#loginBtn') || bar.querySelector('#logoutBtn');
      // 搜索栏放在「消息中心」按钮的左侧
      var formRef = notice || login;
      if (formRef) { bar.insertBefore(form, formRef); }
      else { bar.appendChild(form); }
      // 注：群组入口不再全局注入；已在「通知中心」(notice/index.html) 顶栏显式放置
      injectBarExtras(bar);
      if (window.__xlApplyNavGate) window.__xlApplyNavGate();
    });
    if (window.__xlApplySearchBox) window.__xlApplySearchBox();
    // 实时刷新：后台轮询通知徽标（免 VAPID，纯前端轮询）
    // 优化：未登录访客无需刷新徽标；页面隐藏时暂停轮询；间隔拉长到 90s，省 Functions 费用与访客带宽
    if (!window.__xlRealtimeStarted) {
      window.__xlRealtimeStarted = true;
      var xlPollTimer = null;
      function xlPollOnce() {
        try { if (window.JW_REFRESH_BADGE && window.JW_REFRESH_BADGE()) {} } catch (e) {}
      }
      function xlStartPoll() {
        if (xlPollTimer) return;
        if (!window.JW_AUTH) return;            // 未登录：不轮询
        if (document.hidden) return;           // 页面隐藏：不轮询
        xlPollTimer = setInterval(xlPollOnce, 90000);
      }
      function xlStopPoll() {
        if (xlPollTimer) { clearInterval(xlPollTimer); xlPollTimer = null; }
      }
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) xlStopPoll(); else xlStartPoll();
      });
      xlStartPoll();
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inject);
  else inject();
})();

/* ============ 顶栏 / 主页「实时下拉快搜」（B 档：用户 + 产品；分组、高亮、键盘选择） ============ */
(function () {
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function hl(text, q) {
    text = String(text == null ? '' : text);
    q = (q || '').trim();
    if (!q) return esc(text);
    try {
      var re = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
      return esc(text).replace(re, '<span class="xsp-hl">$1</span>');
    } catch (e) { return esc(text); }
  }
  function initialAvatar(login) {
    var ch = (login || '?').charAt(0).toUpperCase();
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#28599c"/><stop offset="1" stop-color="#0078d4"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#g)"/><text x="32" y="42" font-size="30" font-family="Arial,sans-serif" fill="#fff" text-anchor="middle">' + ch + '</text></svg>';
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  }
  window.xlInitialAvatar = initialAvatar; // 供行内 onerror 使用
  // 依据当前页引用 common.js 的相对前缀，构造跨深度的站内相对链接
  function sitePrefix() {
    var sc = document.querySelector('script[src*="common.js"]');
    var m = sc ? (sc.getAttribute('src') || '').match(/^((?:\.\.\/)*)/) : null;
    return m ? m[1] : '';
  }

  var _timers = new WeakMap();
  // 同时只允许一个搜索浮层展开：顶栏搜索与首页 hero 搜索互斥，
  // 否则两个面板会叠在一起，看起来像"多出一堆无关结果"。
  var _openPanel = null;
  function wireQuickSearch(form, input) {
    if (!form || !input || form.__qsWired) return;
    form.__qsWired = true;
    var pre = sitePrefix();
    var panel = document.createElement('div');
    panel.className = 'xl-search-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'listbox');
    form.appendChild(panel);
    var active = -1;
    var items = [];
    var seq = 0;        // 请求序号：丢弃过期响应，避免旧查询结果覆盖新查询
    var lastQ = '';     // 当前面板内容对应的查询词

    function clearActive() {
      var els = panel.querySelectorAll('.xsp-row');
      for (var i = 0; i < els.length; i++) els[i].classList.remove('xsp-active');
    }
    function setActive(i) {
      var els = panel.querySelectorAll('.xsp-row');
      if (!els.length) return;
      if (i < 0) i = els.length - 1;
      if (i >= els.length) i = 0;
      clearActive();
      els[i].classList.add('xsp-active');
      active = i;
    }
    function close() {
      panel.hidden = true; active = -1; clearActive();
      if (_openPanel === panel) _openPanel = null;
    }
    function openPanel() {
      if (_openPanel && _openPanel !== panel) { _openPanel.hidden = true; }
      _openPanel = panel;
      panel.hidden = false;
    }

    function render(d, q) {
      items = [];
      panel.innerHTML = '';
      lastQ = q;
      var users = d.users || [];
      var products = d.products || [];
      if (!users.length && !products.length) {
        panel.innerHTML = '<div class="xsp-empty">没有找到与「' + esc(q) + '」相关的结果。</div>';
        active = -1; return;
      }
      function row(href, inner) {
        var a = document.createElement('a');
        a.className = 'xsp-row'; a.href = href; a.setAttribute('role', 'option');
        a.innerHTML = inner;
        a.addEventListener('mousedown', function (e) { e.preventDefault(); });
        items.push({ href: href });
        return a;
      }
      if (users.length) {
        var sh = document.createElement('div'); sh.className = 'xsp-sec'; sh.textContent = '用户'; panel.appendChild(sh);
        users.forEach(function (u) {
          // 安全：login 可能来自邮箱登录（含引号/括号），先序列化为 JS 字符串字面量再放进内联事件，避免属性逃逸。
          var safelogin = JSON.stringify(String(u.login || '')).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          panel.appendChild(row(pre + 'personal_profile/?user=' + encodeURIComponent(u.login),
            '<img src="https://mc-creator-jerry-webpage.pages.dev/api/avatar?login=' + encodeURIComponent(u.login) + '" alt="" loading="lazy" onerror="this.onerror=null;this.src=window.xlInitialAvatar(' + safelogin + ')">' +
            '<div class="xsp-main"><div class="xsp-t">@' + hl(u.login, q) + '</div>' +
            '<div class="xsp-sub">' + hl((u.name !== u.login ? u.name : '') + (u.bio ? ' · ' + u.bio : ''), q) + '</div></div>'));
        });
      }
      if (products.length) {
        var ph = document.createElement('div'); ph.className = 'xsp-sec'; ph.textContent = '产品'; panel.appendChild(ph);
        products.forEach(function (p) {
          var raw = p.url || ('/products/' + p.id + '/');
          var abs = /^https?:\/\//i.test(raw); // 外链产品（如各分站）直接用绝对地址，站内产品走相对前缀
          // 图标：优先用与首页卡片同一套的 SVG（p.img，站内相对路径需补前缀），无图时回落 emoji
          var ico;
          if (p.img) {
            var isrc = /^https?:\/\//i.test(p.img) ? p.img : pre + p.img.replace(/^\//, '');
            var shapeCls = (p.shape === 'round') ? ' xsp-prod-ico-round' : ((p.shape === 'sq') ? ' xsp-prod-ico-sq' : '');
            ico = '<div class="xsp-prod-ico xsp-prod-ico-img' + shapeCls + '"><img src="' + esc(isrc) + '" alt="" loading="lazy"></div>';
          } else {
            ico = '<div class="xsp-prod-ico">' + esc(p.icon || '') + '</div>';
          }
          var el = row(abs ? raw : pre + raw.replace(/^\//, ''),
            ico +
            '<div class="xsp-main"><div class="xsp-t">' + hl(p.name, q) + '</div>' +
            '<div class="xsp-sub">' + hl(p.desc, q) + '</div></div>');
          if (abs) { el.target = '_blank'; el.rel = 'noopener'; }
          panel.appendChild(el);
        });
      }
      var foot = document.createElement('a');
      foot.className = 'xsp-foot'; foot.href = pre + 'search/?q=' + encodeURIComponent(q);
      foot.textContent = '查看全部结果 →';
      panel.appendChild(foot);
    }

    function search(q) {
      q = (q || '').trim();
      if (!q) { close(); return; }
      openPanel();
      panel.innerHTML = '<div class="xsp-loading">搜索中……</div>';
      active = -1;
      var my = ++seq;
      fetch('/api/search?q=' + encodeURIComponent(q))
        .then(function (r) { return r.ok ? r.json() : { users: [], products: [] }; })
        .then(function (d) { if (!panel.hidden && my === seq) render(d, q); })
        .catch(function () { if (!panel.hidden && my === seq) panel.innerHTML = '<div class="xsp-empty">搜索失败，请重试。</div>'; });
    }

    input.addEventListener('input', function () {
      var q = input.value;
      var t = _timers.get(input); if (t) clearTimeout(t);
      _timers.set(input, setTimeout(function () { search(q); }, 250));
    });
    input.addEventListener('focus', function () {
      // 打开本面板（同时收起另一个搜索框的面板）；若输入值已变化则重新搜索
      if (input.value.trim()) { openPanel(); if (input.value.trim() !== lastQ) search(input.value); }
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (panel.hidden) search(input.value); else setActive(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
      else if (e.key === 'Escape') { if (!panel.hidden) close(); input.blur(); }
      else if (e.key === 'Enter') {
        // 一律进入搜索专用详情页（不论是否用方向键选中了某条结果）
        e.preventDefault();
        var qv = input.value.trim();
        location.href = (pre || '') + 'search/' + (qv ? ('?q=' + encodeURIComponent(qv)) : '');
      }
    });
    document.addEventListener('click', function (e) {
      if (!panel.hidden && !form.contains(e.target)) close();
    });
  }

  window.__xlFocusSearch = function () {
    var inp = document.querySelector('.xl-search-input') || document.querySelector('.home-search-input');
    if (!inp) return;
    // 仅图标模式下若输入框收起，先展开再聚焦
    if (inp.classList.contains('xl-search-input') && document.body.classList.contains('xl-sb-icon') && !inp.classList.contains('open')) {
      inp.classList.add('open');
    }
    inp.focus();
    try { inp.scrollIntoView({ block: 'center' }); } catch (e) {}
  };

  // 搜索框位置 / 仅图标模式：根据 xl_searchbox 给 <body> 加 xl-sb-* class（CSS 控制布局）
  function applySearchBoxMode() {
    var m = 'right';
    try { m = localStorage.getItem('xl_searchbox') || 'right'; } catch (e) {}
    if (m !== 'icon' && m !== 'left' && m !== 'center' && m !== 'right') m = 'right';
    document.body.classList.remove('xl-sb-icon', 'xl-sb-left', 'xl-sb-center', 'xl-sb-right');
    document.body.classList.add('xl-sb-' + m);
  }
  window.__xlApplySearchBox = applySearchBoxMode;

  function init() {
    applySearchBoxMode();
    document.querySelectorAll('.xl-search').forEach(function (f) {
      var inp = f.querySelector('input');
      if (inp) wireQuickSearch(f, inp);
    });
    var homeForm = document.querySelector('form.home-search');
    if (homeForm) {
      var hInp = homeForm.querySelector('.home-search-input');
      if (hInp) wireQuickSearch(homeForm, hInp);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

/* ============ 小蓝条显示模式：注入图标到顶栏按钮（.bar-icon + .bar-text），并按 xl_barmode 应用 body 类 ============ */
(function () {
  // 按钮 → SVG 路径（viewBox 0 0 24 24，stroke=currentColor）。匹配按 id 优先，其次 data-zh/文本，最后 href 正则。
  var ICON_MAP = [
    { keys: ['消息中心', '通知中心', '通知'], href: /\/notice\//, svg: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9z"/><path d="M10 21a2 2 0 0 0 4 0"/>' },
    { keys: ['产品'], href: /products/, svg: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>' },
    { keys: ['兑换码', '兑换'], href: /\/redeem\//, svg: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M13 7v10"/><path d="M7 11h2"/><path d="M7 13h2"/>' },
    { keys: ['帮助中心', '帮助'], href: /helpcenter/, svg: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><circle cx="12" cy="17" r=".8" fill="currentColor"/>' },
    { keys: ['登录'], id: 'loginBtn', svg: '<circle cx="12" cy="7" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7"/>' },
    { keys: ['退出'], id: 'logoutBtn', svg: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>' },
    { keys: ['订阅和博客'], id: 'subBlogBtn', svg: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>' },
    { keys: ['支持与付款', '支持与价格'], id: 'supportPayBtn', svg: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1L12 21l7.7-7.6 1.1-1a5.5 5.5 0 0 0 0-7.8z"/>' },
    { keys: ['主页', '首页'], href: /(index\.html|\/(index)?$)/, svg: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>' },
    { keys: ['群组'], href: /\/groups\//, svg: '<circle cx="9" cy="9" r="3.5"/><circle cx="17" cy="10" r="2.5"/><path d="M3 19c0-3 2.7-5 6-5s6 2 6 5"/><path d="M15 19c.5-2 2.5-3.5 5-3.5"/>' },
    { keys: ['个人主页', '我的主页', '个人'], href: /(personal_profile|home\.html)/, svg: '<circle cx="12" cy="7" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7"/>' },
    { keys: ['搜索'], href: /\/search\//, svg: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>' }
  ];

  function pickIcon(btn) {
    var id = btn.id || '';
    var href = btn.getAttribute('href') || '';
    var txt = (btn.getAttribute('data-zh') || btn.textContent || '').trim();
    for (var i = 0; i < ICON_MAP.length; i++) {
      var m = ICON_MAP[i];
      if (m.id && id && id === m.id) return m.svg;
      if (m.keys && m.keys.length) {
        for (var k = 0; k < m.keys.length; k++) { if (txt.indexOf(m.keys[k]) !== -1) return m.svg; }
      }
      if (m.href && m.href.test(href)) return m.svg;
    }
    return null;
  }

  function injectIcons() {
    var btns = document.querySelectorAll('.bar-right .bar-btn');
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      if (btn.querySelector(':scope > .bar-icon')) continue;
      var svg = pickIcon(btn);
      if (!svg) continue;
      // 1) 把现有所有子节点（文本 + 徽标）包进 .bar-text；
      //    徽标（未读小红点）单独提到按钮直接子节点，避免「仅图标」模式被 sr-only 一起裁掉。
      var textSpan = document.createElement('span');
      textSpan.className = 'bar-text';
      // 把双语属性下沉到文字层：注入后 .bar-btn 有了子元素，applyLang 会跳过它，
      // 只有 .bar-text 带 data-zh/data-en 才能在切语言时继续被翻译。
      var zh = btn.getAttribute('data-zh'), en = btn.getAttribute('data-en');
      if (zh) textSpan.setAttribute('data-zh', zh);
      if (en) textSpan.setAttribute('data-en', en);
      while (btn.firstChild) textSpan.appendChild(btn.firstChild);
      var badge = textSpan.querySelector('.badge');
      if (badge) btn.appendChild(badge);
      btn.appendChild(textSpan);
      // 2) 前置 .bar-icon（tile 模式 flex-column：图标在上、文字在下；long/icon 模式图标不显示）
      var iconSpan = document.createElement('span');
      iconSpan.className = 'bar-icon';
      iconSpan.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + svg + '</svg>';
      btn.insertBefore(iconSpan, btn.firstChild);
      // 标记「图标已注入」：icon 模式下 .bar-text 仅在带此类的按钮上 sr-only 隐藏；
      // 若某按钮因任何原因漏注图标，文字仍可见，按钮永远不会变成空白方块。
      btn.classList.add('xl-has-icon');
    }
  }

  function applyBarMode() {
    // 默认改为「图标加小文字」(tile)；新访客进来直接看到 tile，老用户保留自己存过的偏好。
    var m = 'tile';
    try { m = localStorage.getItem('xl_barmode') || 'tile'; } catch (e) {}
    if (m !== 'tile' && m !== 'icon' && m !== 'long') m = 'tile';
    document.body.classList.remove('xl-bar-tile', 'xl-bar-long', 'xl-bar-icon');
    document.body.classList.add('xl-bar-' + m);
  }
  // 暴露给设置页等需要主动重应用的场景
  window.__xlApplyBarMode = applyBarMode;
  window.__xlInjectBarIcons = injectIcons;

  function run() { applyBarMode(); injectIcons(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();

/* ============ 顶栏标准导航按钮兜底：保证每页小蓝条都含 消息中心/产品 ============ */
/* 旧页面静态 HTML 的 .bar-right 不一致（有的缺 消息中心、有的缺 产品），统一在此兜底补齐全站；
   以「解析后绝对 href + 文本别名」判断是否已存在，避免重复注入（根页 href 写作 "notice/" 无前导斜杠，
   必须用 b.href 解析后再匹配）。登录/个人主页由 auth.js 按登录态处理。 */
(function () {
  function prefix() {
    var sc = document.querySelector('script[src*="common.js"]');
    var src = sc ? (sc.getAttribute('src') || '') : '';
    var mm = src.match(/^((?:\.\.\/)*)/);
    return mm ? mm[1] : '';
  }
  // 按「解析后的绝对 href」+「按钮文字/别名」双重判定：
  // 兼容根页写成 "notice/"/"post/"（无前导斜杠）的相对 href —— 用 b.href 拿解析后的绝对 URL 才能匹配 /\/notice\//。
  // 作用域限定在当前 bar 内，避免跨 bar 误判或漏补。
  function hasBtn(bar, keys, re) {
    var btns = bar.querySelectorAll('.bar-btn');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      var h = b.href || b.getAttribute('href') || '';
      if (re.test(h)) return true;
      var t = (b.getAttribute('data-zh') || b.textContent || '').trim();
      for (var k = 0; k < keys.length; k++) { if (t.indexOf(keys[k]) !== -1) return true; }
    }
    return false;
  }
  function addBtn(href, zh, en) {
    var a = document.createElement('a');
    a.className = 'bar-btn';
    a.href = href;
    a.setAttribute('data-zh', zh);
    a.setAttribute('data-en', en);
    a.textContent = zh;
    return a;
  }
  function run() {
    var bars = document.querySelectorAll('.bar-right');
    if (!bars.length) return;
    var pre = prefix();
    bars.forEach(function (bar) {
      var ref = bar.querySelector('#loginBtn') || bar.querySelector('#logoutBtn');
      if (!hasBtn(bar, ['消息中心', '通知中心', '通知'], /\/notice\//)) bar.insertBefore(addBtn(pre + 'notice/', '消息中心', 'Messages'), ref);
      if (!hasBtn(bar, ['兑换码', '兑换'], /\/redeem\//)) bar.insertBefore(addBtn(pre + 'redeem/', '兑换码', 'Redeem'), ref);
      if (!hasBtn(bar, ['产品'], /products/)) bar.insertBefore(addBtn(pre + 'products.html', '产品', 'Products'), ref);
    });
    // 补完图标，与既有注入逻辑一致（已注图标者会被守卫跳过）
    if (window.__xlInjectBarIcons) window.__xlInjectBarIcons();
    if (window.__xlApplyNavGate) window.__xlApplyNavGate();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();

/* ============ 顶栏按钮顺序归一化：保证全站 .bar-right 顺序一致 ============ */
/* 各页静态 HTML 的按钮顺序 + 上方注入 IIFE（搜索/订阅和博客/支持与付款/兜底补 消息中心·产品）
   的插入锚点不同，导致部分页面顺序错乱。本步把所有已知按钮按唯一规范序列重排，
   与「是否登录 / 是否含上下文按钮（群组）」无关，全站一致。登录/头像恒在最右。 */
(function () {
  function bText(b) { return (b.getAttribute('data-zh') || b.textContent || '').trim(); }
  function slotOf(b) {
    var tag = b.tagName ? b.tagName.toLowerCase() : '';
    var cls = b.className || '';
    var id = b.id || '';
    var href = (b.getAttribute && b.getAttribute('href')) || b.href || '';
    var txt = bText(b);
    if (tag === 'form' && /(^|\s)xl-search(\s|$)/.test(cls)) return 'search';
    if (/(^|\s)bar-avatar(\s|$)/.test(cls)) return 'login';
    if (id === 'loginBtn' || id === 'logoutBtn') return 'login';
    if (id === 'noticeBtn' || id === 'noticeBadge' || /\/notice\//.test(href) || /消息中心|通知中心|通知/.test(txt)) return 'notice';
    if (id === 'redeemBtn' || /\/redeem\//.test(href) || /兑换码|兑换/.test(txt)) return 'redeem';
    if (/\/groups\//.test(href) || /群组/.test(txt)) return 'groups';
    if (id === 'subBlogBtn' || /\/sub-blog\//.test(href) || /订阅和博客/.test(txt)) return 'subBlog';
    if (id === 'supportPayBtn' || /\/support\//.test(href) || /支持与付款/.test(txt)) return 'support';
    if (/\/home\.html$/.test(href) || /个人主页/.test(txt)) return 'home';
    if (/\/products\.html/.test(href) || /产品/.test(txt)) return 'products';
    return 'other';
  }
  // 规范顺序（左→右）：搜索 → 消息中心 → 兑换码 → 订阅和博客 → 支持与付款 → 群组 → 产品 → 其它 → 登录/头像
  // 2026-09-22 按 Jerry 要求移除 legacy「个人主页」(home) 槽位：顶栏从「搜索框」起头；个人主页入口已由 auth.js 改为最右头像，home.html 仅 301 跳板。群组入口保留。
  // 2026-09-26 按 Jerry 要求在「消息中心」与「订阅和博客」之间新增「兑换码」槽位（redeem/）。
  var SEQ = ['search', 'notice', 'redeem', 'subBlog', 'support', 'groups', 'products', 'other', 'login'];
  function isBarEl(n) {
    if (n.nodeType !== 1) return false;
    var cls = n.className || '';
    var t = n.tagName ? n.tagName.toLowerCase() : '';
    return /(^|\s)(bar-btn|xl-search|bar-avatar)(\s|$)/.test(cls) || n.id === 'loginBtn' || n.id === 'logoutBtn' || t === 'form';
  }
  function run() {
    var bars = document.querySelectorAll('.bar-right');
    for (var bi = 0; bi < bars.length; bi++) {
      var bar = bars[bi];
      var kids = [];
      var cn = bar.childNodes;
      for (var i = 0; i < cn.length; i++) { if (isBarEl(cn[i])) kids.push(cn[i]); }
      if (!kids.length) continue;
      var bySlot = {};
      for (var k = 0; k < kids.length; k++) {
        var s = slotOf(kids[k]);
        (bySlot[s] = bySlot[s] || []).push(kids[k]);
      }
      // 按规范序列重新追加（appendChild 会移动节点，保持原有内部结构不变）
      for (var si = 0; si < SEQ.length; si++) {
        var arr = bySlot[SEQ[si]];
        if (arr) for (var a = 0; a < arr.length; a++) bar.appendChild(arr[a]);
      }
    }
    if (window.__xlApplyNavGate) window.__xlApplyNavGate();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
  window.__xlNormalizeBar = run;
})();

/* ============ 横竖屏切换：加载动画 + 按钮位移到对应位置 ============ */
/* 触发条件：移动端 orientationchange 事件；桌面浏览器无该事件，则用 matchMedia('(orientation: portrait)') 的 change
 事件兜底。期间给 body 加 .xl-orient-anim，由 common.css 中的覆盖层 + 按钮位移动画完成「加载 + 移动」视觉效果。 */
(function () {
  var ANIM_MS = 460;
  function trigger() {
    try {
      document.body.classList.add('xl-orient-anim');
      void document.body.offsetWidth; // 强制回流，确保 animation 立即生效
      setTimeout(function () { document.body.classList.remove('xl-orient-anim'); }, ANIM_MS + 40);
    } catch (e) {}
  }
  try { window.addEventListener('orientationchange', trigger); } catch (e) {}
  try {
    var mq = window.matchMedia('(orientation: portrait)');
    var last = mq.matches ? 'p' : 'l';
    var handler = function () {
      var cur = mq.matches ? 'p' : 'l';
      if (cur !== last) { last = cur; trigger(); }
    };
    if (mq.addEventListener) mq.addEventListener('change', handler);
    else if (mq.addListener) mq.addListener(handler); // 旧 Safari/Webkit 兼容
  } catch (e) {}
})();

/* ============ 竖屏底部导航条：视觉视口（地址栏）感知 ============ */
/* 移动端 WebKit 在地址栏收起/展开时 layout viewport 高度变化，position:fixed;bottom:0 会贴到
   layout viewport 底（页面底）而非视觉视口底（屏幕底）。地址栏高度 = window.visualViewport.offsetBottom，
   直接并入 pinBarRight()/pinFloat() 的 inline bottom（!important），使底部条始终贴屏幕最底。
   具体实现见下方浮动按钮 IIFE 内的 vbOffset()/syncVB()。桌面 Chrome 的 offsetBottom 恒为 0，无副作用。 */

/* ============ 键盘快捷键（单一来源 XL_KEYS）：N 通知中心 / S 搜索 / U 登录·用户 / H 帮助中心 / P 产品 / B 订阅和博客 / V 订阅和博客 / Z 支持与付款 / L 语言 / O 设置 / M 切换深浅色 / I 自定义背景 / F 主页 / E 编辑当前页面布局(站主)；另：↑/↓ 双击=回顶/到底 ============ */
/* 说明：key=按键（小写，用于 keydown 匹配）；nav=目标路径；re=按钮 href 匹配（用于 Alt 键提示徽标，已兼容相对链接）；login=true 走 loginOrMine()，theme=true 走 window.__xlToggleTheme() */
/* 快捷键总览：N 消息中心 · S 搜索 · U 我的 · H 帮助 · P 产品 · B/V 订阅和博客 · Z 支持与付款 · L 语言 · O 设置 · F 主页 · M 主题 · I 背景 · E 编辑布局 */
(function () {
  var XL_KEYS = [
    { key: 'n', nav: '/notice/',          re: /\/notice\//,            login: false },
    { key: 's', focusSearch: true },
    { key: '/', focusSearch: true },
    { key: 'u', nav: '/personal_profile/', login: true },
    { key: 'h', nav: '/helpcenter/',      re: /\/helpcenter\//,         login: false },
    { key: 'p', nav: '/products.html',    re: /\/products\.html/,       login: false },
    { key: 'b', nav: '/sub-blog/',       re: /\/sub-blog\//,          login: false },
    { key: 'v', nav: '/sub-blog/',       re: /\/sub-blog\//,          login: false },
    { key: 'z', nav: '/support/',         re: /\/support\//,            login: false },
    { key: 'l', nav: '/language',         re: /\blanguage\b/,          login: false },
    { key: 'o', nav: '/settings/homepage.html', re: /\bsettings\b/,     login: false },
    { key: 'f', nav: '/',                 re: /\/(index\.html)?$/,     login: false },
    { key: 'm', theme: true },
    { key: 'i', bg: true },
    { key: 'e', edit: true } // 编辑当前页面布局（仅站主，权限在 keydown 内校验）
  ];
  window.__xlKeys = XL_KEYS; // 暴露给 Alt 键提示 IIFE 复用，避免键位漂移
  function typing(e) {
    var t = e.target;
    return !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')));
  }
  function go(path) {
    if (location.pathname === path) return; // 已在目标页则不跳转（避免无谓刷新）
    try { sessionStorage.setItem('__xl_intra', '1'); } catch (e) {} // 站内跳转不重播开场动画
    if (window.__xlNavStart) window.__xlNavStart(); // 出发页盖白 + 目标页播放导航加载动画
    location.href = path;
  }
  function loginOrMine() {
    var auth = window.JW_AUTH;
    if (auth && auth.user) { go('/personal_profile/'); return; }
    var lb = document.getElementById('loginBtn');
    if (lb) { lb.click(); return; }
    go('/'); // 兜底：无登录入口则回首页
  }
  // 编辑当前页面布局：仅站主（与浮动「更改布局」按钮同源权限）
  function isOwner() {
    var a = window.JW_AUTH;
    return !!(a && a.user && (a.user.isAdmin || a.user.login === 'MC-Creator-Jerry'));
  }
  function xlToast(msg) {
    try {
      var t = document.createElement('div');
      t.textContent = msg;
      t.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:rgba(32,40,54,.95);color:#fff;padding:10px 16px;border-radius:8px;font-size:.9rem;z-index:9999;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:90vw;';
      document.body.appendChild(t);
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2200);
    } catch (e) {}
  }
  function editCurrentPage() {
    if (document.body.classList.contains('xl-editmode')) return; // 已在编辑模式
    if (!isOwner()) return; // 非站主：静默，不弹任何提示（当作没有这个功能）
    if (window.XLEdit) window.XLEdit.open();
  }
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;             // 不干扰组合键（如 Ctrl/Cmd+S 保存）；Alt 交由键提示 IIFE 处理
    if (typing(e)) return;                                       // 输入框内不触发
    if (document.body.classList.contains('xl-editmode')) return; // 站主编辑模式内不触发
    if (e.repeat) return;                                        // 长按自动重复不重复触发（如按住 M 反复切主题）
    var k = (e.key || '').toLowerCase();
    for (var i = 0; i < XL_KEYS.length; i++) {
      if (k === XL_KEYS[i].key) {
        e.preventDefault();
        if (XL_KEYS[i].login) loginOrMine();
        else if (XL_KEYS[i].theme) { if (window.__xlToggleTheme) window.__xlToggleTheme(); }
        else if (XL_KEYS[i].bg) { if (window.__xlOpenBg) window.__xlOpenBg(); }
        else if (XL_KEYS[i].edit) { if (isOwner()) editCurrentPage(); }
        else if (XL_KEYS[i].focusSearch) { if (window.__xlFocusSearch) window.__xlFocusSearch(); }
        else go(XL_KEYS[i].nav);
        return;
      }
    }
  });
  // 上/下方向键「双击」：回到顶部 / 滚动到底部（单击保留浏览器原生逐行滚动）
  var XL_DBL = 400;
  var _lastUp = 0, _lastDown = 0;
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (typing(e)) return;
    if (document.body.classList.contains('xl-editmode')) return;
    if (e.repeat) return;                                        // 长按方向键不触发双击（避免按住 ↑ 直接跳顶）
    var now = Date.now();
    if (e.key === 'ArrowUp') {
      if (now - _lastUp < XL_DBL) {
        e.preventDefault();
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (err) { window.scrollTo(0, 0); }
        _lastUp = 0;
      } else { _lastUp = now; }
    } else if (e.key === 'ArrowDown') {
      if (now - _lastDown < XL_DBL) {
        e.preventDefault();
        var sh = document.documentElement.scrollHeight || document.body.scrollHeight || 0;
        try { window.scrollTo({ top: sh, behavior: 'smooth' }); } catch (err) { window.scrollTo(0, sh); }
        _lastDown = 0;
      } else { _lastDown = now; }
    }
  });
})();

/* ============ Alt 键提示（类 Office keytip）：按 Alt 显示/隐藏顶栏按钮对应快捷键，再按一次或 Esc 隐藏 ============ */
(function () {
  var STYLE = '.bar-btn,.xl-search,.fab,.bar-avatar{position:relative}.xl-keycap{position:absolute;top:100%;left:50%;transform:translateX(-50%);margin-top:5px;background:#0078D4;color:#fff;font:600 11px/1.3 system-ui,"Segoe UI",sans-serif;padding:1px 7px;border-radius:4px;box-shadow:0 1px 4px rgba(0,0,0,.35);pointer-events:none;z-index:60;display:none;white-space:nowrap}body.xl-keytips .xl-keycap{display:block}';
  function ensureStyle() {
    if (document.getElementById('xl-keytip-css')) return;
    var s = document.createElement('style');
    s.id = 'xl-keytip-css';
    s.textContent = STYLE;
    document.head.appendChild(s);
  }
  function keyForButton(btn) {
    var keys = window.__xlKeys || [];
    for (var i = 0; i < keys.length; i++) {
      var kk = keys[i];
      if (kk.theme) {
        if (btn.id === 'themeToggle') return kk.key.toUpperCase();
      } else if (kk.bg) {
        if (btn.id === 'bgToggle') return kk.key.toUpperCase();
      } else if (kk.login) {
        if (btn.id === 'loginBtn' || btn.id === 'logoutBtn' || btn.id === 'userAvatarBtn') return kk.key.toUpperCase();
      } else if (kk.edit) {
        if (btn.id === 'editLayoutBtn') return kk.key.toUpperCase();
      } else if (kk.re) {
        var href = btn.getAttribute('href') || '';
        if (href && href.charAt(0) !== '/' && href.charAt(0) !== '#') href = '/' + href; // 兼容根目录相对链接（如 notice/、products.html）
        if (kk.re.test(href)) return kk.key.toUpperCase();
      }
    }
    return null;
  }
  function buildKeytips() {
    // 不做 once 守卫：头像按钮(#userAvatarBtn)由 auth.js 动态注入，每次按 Alt 重新扫描可确保抓到
    ensureStyle();
    var targets = [];
    document.querySelectorAll('.bar-right .bar-btn').forEach(function (b) { targets.push(b); });
    document.querySelectorAll('.bar-right .bar-avatar').forEach(function (b) { targets.push(b); }); // 登录后头像按钮(U)
    document.querySelectorAll('.xl-search').forEach(function (f) { targets.push(f); }); // 搜索框也提示 S
    document.querySelectorAll('a.fab, button.fab').forEach(function (f) { targets.push(f); }); // 浮动按钮：语言(L)/设置(O)/主题(M)
    var editFab = document.getElementById('editLayoutBtn');
    if (editFab) targets.push(editFab); // 站主浮动按钮：编辑当前页面布局(E)
    document.querySelectorAll('a.site-name, a[data-zh="主页"]').forEach(function (f) { targets.push(f); }); // 主页(F)：站名 logo + 面包屑「主页」超链接
    targets.forEach(function (el) {
      var key = el.classList.contains('xl-search') ? 'S' : keyForButton(el);
      if (!key) return;
      if (el.querySelector('.xl-keycap')) return;
      var cap = document.createElement('span');
      cap.className = 'xl-keycap';
      cap.textContent = key;
      el.appendChild(cap);
    });
  }
  function toggleKeytips() {
    buildKeytips();
    document.body.classList.toggle('xl-keytips');
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Alt' || e.code === 'AltLeft' || e.code === 'AltRight') {
      if (e.repeat) return;            // 长按不重复切换
      e.preventDefault();              // 阻止浏览器菜单聚焦
      toggleKeytips();
    } else if (e.key === 'Escape') {
      if (document.body.classList.contains('xl-keytips')) document.body.classList.remove('xl-keytips');
    }
  });
})();

/* ============ 浮动按钮：深浅色切换（所有访客）+ 站主「更改当前页面布局」 ============ */
(function () {
  'use strict';
  var OWNER = 'MC-Creator-Jerry';
  var SUN = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8L6 18M18 6l1.8-1.8"/></svg>';
  var MOON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  var EDIT = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
  var BG_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="M21 15l-5-5L5 21"/></svg>';
  var HELP = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><circle cx="12" cy="17" r=".8" fill="currentColor"/></svg>';
  var SUBSCRIBE_ICON = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>';
  var BLOG_ICON = '<text x="12" y="17" font-size="15" font-weight="700" text-anchor="middle" font-family="Arial,sans-serif" fill="currentColor" stroke="none">B</text>';
  var SUPPORT_ICON = '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1L12 21l7.7-7.6 1.1-1a5.5 5.5 0 0 0 0-7.8z"/>';

  function getTheme() { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }
  function setTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('xl_theme', t); } catch (e) {}
    if (themeBtn) themeBtn.innerHTML = t === 'dark' ? MOON : SUN;
  }
  // 暴露给键盘快捷键 IIFE：M=切换深浅色
  window.__xlToggleTheme = function () {
    setTheme(getTheme() === 'dark' ? 'light' : 'dark');
  };

  function fabBtn(id, cls, title, svg, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'fab ' + cls;
    b.id = id;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = svg;
    b.addEventListener('click', onClick);
    return b;
  }

  var themeBtn = null;
  var bgBtn = null;
  var bgPanel = null;

  function readBg() {
    try { var s = localStorage.getItem('xl_bg'); return s ? JSON.parse(s) : null; } catch (e) { return null; }
  }
  function toHex(c) {
    if (/^#[0-9a-fA-F]{6}$/.test(c || '')) return c;
    if (/^#[0-9a-fA-F]{3}$/.test(c || '')) return '#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
    return '#f4f6f9';
  }
  function applyBg(o) {
    o = o || {};
    if (!o.color && !o.image) { resetBg(); return; }
    try { localStorage.setItem('xl_bg', JSON.stringify({ color: o.color || '', image: o.image || '' })); } catch (e) {}
    if (o.color) document.documentElement.style.setProperty('--xl-bg-color', o.color);
    else document.documentElement.style.removeProperty('--xl-bg-color');
    if (o.image) document.documentElement.style.setProperty('--xl-bg-image', 'url("' + String(o.image).replace(/"/g, '\\"') + '")');
    else document.documentElement.style.removeProperty('--xl-bg-image');
    document.documentElement.classList.add('xl-has-bg');
  }
  function resetBg() {
    try { localStorage.removeItem('xl_bg'); } catch (e) {}
    document.documentElement.style.removeProperty('--xl-bg-color');
    document.documentElement.style.removeProperty('--xl-bg-image');
    document.documentElement.classList.remove('xl-has-bg');
  }
  function setPanelLang(p) {
    var en = false;
    try { en = (localStorage.getItem('xl_lang') || 'zh') === 'en'; } catch (e) {}
    p.querySelectorAll('[data-zh]').forEach(function (el) {
      var t = en ? (el.getAttribute('data-en') || el.getAttribute('data-zh')) : el.getAttribute('data-zh');
      if (t != null) el.textContent = t;
    });
  }
  function buildBgPanel() {
    if (bgPanel) return bgPanel;
    var p = document.createElement('div');
    p.className = 'xl-bg-panel';
    p.setAttribute('role', 'dialog');
    p.style.display = 'none';
    p.innerHTML =
      '<h4 data-zh="自定义背景" data-en="Custom Background">自定义背景</h4>' +
      '<div class="row"><label data-zh="颜色" data-en="Color">颜色</label><input type="color" id="xlBgColor"></div>' +
      '<div class="row"><label data-zh="图片" data-en="Image">图片</label><input type="text" id="xlBgImage" data-ph-zh="背景图 URL（https://…）" data-ph-en="Background image URL"></div>' +
      '<div class="actions"><button type="button" id="xlBgApply" class="primary" data-zh="应用" data-en="Apply">应用</button><button type="button" id="xlBgReset" data-zh="恢复默认" data-en="Reset">恢复默认</button></div>' +
      '<div class="hint" data-zh="仅本机浏览器生效，刷新后保留。" data-en="Saved on this browser; persists after refresh.">仅本机浏览器生效，刷新后保留。</div>';
    document.body.appendChild(p);
    var colorIn = p.querySelector('#xlBgColor');
    var imgIn = p.querySelector('#xlBgImage');
    p.querySelector('#xlBgApply').addEventListener('click', function () {
      applyBg({ color: colorIn.value || '', image: imgIn.value.trim() || '' });
      closeBgPanel();
    });
    p.querySelector('#xlBgReset').addEventListener('click', function () { resetBg(); closeBgPanel(); });
    colorIn.addEventListener('input', function () {
      applyBg({ color: colorIn.value || '', image: imgIn.value.trim() || '' });
    });
    bgPanel = p;
    return p;
  }
  function openBgPanel() {
    var p = buildBgPanel();
    var cur = readBg();
    p.querySelector('#xlBgColor').value = (cur && cur.color) ? toHex(cur.color) : '#f4f6f9';
    p.querySelector('#xlBgImage').value = (cur && cur.image) ? cur.image : '';
    setPanelLang(p);
    var en = (localStorage.getItem('xl_lang') || 'zh') === 'en';
    p.querySelector('#xlBgImage').setAttribute('placeholder', en ? p.querySelector('#xlBgImage').getAttribute('data-ph-en') : p.querySelector('#xlBgImage').getAttribute('data-ph-zh'));
    p.style.display = 'block';
  }
  function closeBgPanel() { if (bgPanel) bgPanel.style.display = 'none'; }
  function toggleBgPanel() { if (bgPanel && bgPanel.style.display === 'block') closeBgPanel(); else openBgPanel(); }
  window.__xlOpenBg = toggleBgPanel;

  // 把浮动按钮强制提升为 body 直接子元素，并用 inline style 兜底，
  // 避免某些页面把它嵌在 main/content 里，或 CSS 媒体查询未命中导致随滚动消失。
  function pinFloat() {
    var fa = ensureFloatActions();
    if (fa.parentNode !== document.body) {
      try { document.body.appendChild(fa); } catch (e) {}
    }
    var landscape = false;
    try { landscape = window.matchMedia('(orientation: landscape)').matches; } catch (e) {}
    var small = false;
    try { small = window.innerWidth <= 560; } catch (e) {}
    // 用 !important 内联样式兜底，确保任何 CSS 规则都无法把它推到页面底部
    var off = vbOffset();
    var right = landscape ? (small ? '12px' : '20px') : '12px';
    var bottom = landscape
      ? (small ? 'calc(12px + env(safe-area-inset-bottom, 0px) + ' + off + 'px)' : 'calc(20px + env(safe-area-inset-bottom, 0px) + ' + off + 'px)')
      : 'calc(86px + env(safe-area-inset-bottom, 0px) + ' + off + 'px)';
    var z = landscape ? '150' : '1000';
    fa.style.setProperty('position', 'fixed', 'important');
    fa.style.setProperty('top', 'auto', 'important');
    fa.style.setProperty('left', 'auto', 'important');
    fa.style.setProperty('right', right, 'important');
    fa.style.setProperty('bottom', bottom, 'important');
    fa.style.setProperty('z-index', z, 'important');
  }

  // 底部蓝条同样强制钉在屏幕底部：竖屏时移到 body 并内联 fixed 兜底，
  // 防止它嵌在 .topbar 里受包含块影响而退化为文档流（要滚到底才看到）。
  // 横屏/桌面则还原回 .topbar 内，保持顶部右侧布局。
  function pinBarRight() {
    var bar = document.querySelector('.bar-right');
    if (!bar) return;
    var portrait = false;
    try { portrait = window.matchMedia('(orientation: portrait)').matches; } catch (e) {}
    if (portrait) {
      if (bar.parentNode !== document.body) {
        try { bar.__origParent = bar.parentNode; bar.__origNext = bar.nextSibling; document.body.appendChild(bar); } catch (e) {}
      }
      bar.style.setProperty('position', 'fixed', 'important');
      bar.style.setProperty('top', 'auto', 'important');
      bar.style.setProperty('bottom', 'calc(env(safe-area-inset-bottom, 0px) + ' + vbOffset() + 'px)', 'important');
      bar.style.setProperty('left', '0px', 'important');
      bar.style.setProperty('right', '0px', 'important');
      bar.style.setProperty('width', '100%', 'important');
      bar.style.setProperty('z-index', '1000', 'important');
    } else {
      if (bar.parentNode === document.body && bar.__origParent && bar.__origParent.parentNode) {
        try {
          if (bar.__origNext && bar.__origNext.parentNode === bar.__origParent) bar.__origParent.insertBefore(bar, bar.__origNext);
          else bar.__origParent.appendChild(bar);
        } catch (e) { try { bar.__origParent.appendChild(bar); } catch (_) {} }
      }
      ['position', 'top', 'bottom', 'left', 'right', 'width', 'z-index'].forEach(function (p) {
        bar.style.removeProperty(p);
      });
    }
  }

  // 视觉视口（地址栏）感知：把地址栏高度并入底部固定条 bottom，使其始终贴屏幕底
  function vbOffset() {
    var vv = window.visualViewport;
    var o = 0;
    try { if (vv) o = vv.offsetBottom || 0; } catch (e) {}
    return o;
  }
  function syncVB() {
    var off = vbOffset();
    document.documentElement.style.setProperty('--vb-bottom', off + 'px');
    try { pinBarRight(); } catch (e) {}
    try { pinFloat(); } catch (e) {}
  }
  (function attachVB() {
    var vv = window.visualViewport;
    if (vv) {
      var ticking = false;
      function onVV() {
        if (ticking) return;
        ticking = true;
        (window.requestAnimationFrame || function (f) { setTimeout(f, 16); })(function () { syncVB(); ticking = false; });
      }
      // resize 覆盖地址栏展开/折叠；scroll 覆盖页面滚动导致的视觉视口位移
      vv.addEventListener('resize', onVV, { passive: true });
      vv.addEventListener('scroll', onVV, { passive: true });
    }
    // 兜底：部分浏览器 window resize 也可能反映地址栏变化（schedulePin 也会再 pin 一次）
    try { window.addEventListener('resize', function () { syncVB(); }, { passive: true }); } catch (e) {}
    syncVB();
  })();

  function ensureFloatActions() {
    var fa = document.querySelector('.float-actions');
    if (!fa) {
      fa = document.createElement('div');
      fa.className = 'float-actions';
      document.body.appendChild(fa);
    }
    return fa;
  }

  function injectFloat() {
    // 预载编辑栏脚本：无论是否有浮动按钮，都让其应用已保存的页面覆盖
    loadEditbar();

    var fa = ensureFloatActions();
    var lang = fa.querySelector('#langBtn') || fa.querySelector('a[href$="language.html"]');

    // 1) 深浅色切换：先插入到「语言」按钮左侧（必须已成为 fa 的子节点，后面自定义背景才能以它为参照）
    if (!fa.querySelector('#themeToggle')) {
      themeBtn = fabBtn('themeToggle', 'xl-theme', '切换深浅色', getTheme() === 'dark' ? MOON : SUN, function () {
        setTheme(getTheme() === 'dark' ? 'light' : 'dark');
      });
    } else {
      themeBtn = fa.querySelector('#themeToggle');
    }
    if (lang) fa.insertBefore(themeBtn, lang);
    else if (themeBtn.parentNode !== fa) fa.appendChild(themeBtn);

    // 0) 自定义背景：再插到深浅色切换左侧
    if (!fa.querySelector('#bgToggle')) {
      bgBtn = fabBtn('bgToggle', 'xl-bg', '自定义背景', BG_ICON, function () { toggleBgPanel(); });
    } else {
      bgBtn = fa.querySelector('#bgToggle');
    }
    fa.insertBefore(bgBtn, themeBtn);

    // 订阅 / 博客 / 支持入口已统一移到顶栏，此处不再注入浮动链接

    // 帮助中心：做成小浮动按钮，浮在浮动簇右端（回到顶部按钮下方，已从小蓝条移除入口）
    if (!fa.querySelector('#helpBtn')) {
      var helpA = document.createElement('a');
      helpA.className = 'fab xl-help-fab';
      helpA.id = 'helpBtn';
      helpA.href = scriptPrefix() + 'helpcenter/';
      helpA.target = '_blank';
      helpA.rel = 'noopener';
      helpA.title = '帮助中心';
      helpA.setAttribute('aria-label', '帮助中心');
      helpA.innerHTML = HELP;
      fa.appendChild(helpA);
    }

    // 2) 动态加载编辑栏脚本（仅站主会用，但全站预载以便随时可用）
    loadEditbar();

    // 3) 站主：在主题按钮左侧插入「更改当前页面布局」
    maybeInjectLayoutBtn();

    // 3.5) 全站统一浮动按钮顺序（编辑→背景→主题→语言→设置→帮助→回到顶部）
    normalizeFloatOrder();

    // 4) 强制钉在 body 并兜底固定位置，防止横屏下随滚动消失
    pinFloat();
    pinBarRight();
  }

  // 浮动按钮统一先后顺序（所有页面一致，视觉从左到右）：
  //   编辑(管理员/黑) → 自定义背景 → 深浅色 → 语言 → 设置 → 帮助(?) → 回到顶部(↑)
  // 各页静态 HTML 与动态注入的相对位置可能略有差异，这里在注入后强制重排一次；
  // 依序 appendChild 把匹配节点移到末尾，最终整体顺序即 = 数组顺序。
  function normalizeFloatOrder() {
    var fa = document.querySelector('.float-actions');
    if (!fa) return;
    var SEL = [
      '#editLayoutBtn, .xl-edit-fab',   // 更改页面布局（仅站主可见，黑色）
      '#bgToggle, .xl-bg',              // 自定义背景
      '#themeToggle, .xl-theme',        // 深浅色
      '#langBtn, a[href$="language.html"]', // 语言
      '#settingsBtn, a[href*="homepage.html"]', // 设置
      '#helpBtn, .xl-help-fab',         // 帮助中心（绝对定位在簇上方）
      '#toTopBtn, .xl-toplink'          // 回到顶部（绝对定位在最上）
    ];
    for (var i = 0; i < SEL.length; i++) {
      var el = fa.querySelector(SEL[i]);
      if (el) fa.appendChild(el);
    }
  }

  // 依据当前页引用 common.js 的相对前缀（如 "../../"）推断站内相对路径前缀
  function scriptPrefix() {
    var sc = document.querySelector('script[src*="common.js"]');
    var src = sc ? (sc.getAttribute('src') || '') : '';
    var m = src.match(/^((?:\.\.\/)*)/);
    return m ? m[1] : '';
  }

  function loadEditbar() {
    if (window.XLEdit) return;
    // 注意：脚本引用带 ?v= 版本号，src 不再以 "common.js" 结尾，必须用 *=
    //  editbar.js 版本号必须与本文件（common.js?v=20260922a）同步 bump：
    //    改 editbar.js 后务必同时改这里，否则访客端仍加载旧版编辑栏。
    var s = document.createElement('script');
    s.src = scriptPrefix() + 'editbar.js?v=20261027a';
    s.async = true;
    document.head.appendChild(s);
  }

  function maybeInjectLayoutBtn() {
    var fa = ensureFloatActions();
    if (fa.querySelector('#editLayoutBtn')) return;
    var auth = window.JW_AUTH;
    var ok = auth && auth.user && (auth.user.isAdmin || auth.user.login === OWNER);
    if (!ok) return;
    var btn = fabBtn('editLayoutBtn', 'xl-edit-fab', '更改当前页面布局', EDIT, function () {
      if (window.XLEdit) window.XLEdit.open();
    });
    // 顺序固定为「编辑 → 背景 → 主题」（编辑在最左、背景在编辑与主题之间）
    var ref = fa.querySelector('#bgToggle') || fa.querySelector('#themeToggle') || fa.querySelector('#langBtn');
    if (ref) fa.insertBefore(btn, ref);
    else fa.appendChild(btn);
    normalizeFloatOrder(); // 登录后补插的编辑按钮也要归位到最左
    pinFloat();
  }

  // 登录态变化（auth.js 在解析完成后回调）-> 站主时补插布局按钮
  var prev = window.onAuthState;
  window.onAuthState = function (auth) {
    if (typeof prev === 'function') { try { prev(auth); } catch (e) {} }
    maybeInjectLayoutBtn();
  };
  // 若 auth 已就绪（脚本加载顺序导致），立即判断一次
  if (window.JW_AUTH && window.JW_AUTH.user) maybeInjectLayoutBtn();

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectFloat);
  else injectFloat();

  // 方向/尺寸变化时重新兜底固定位置
  var pinTimer = null;
  function schedulePin() {
    if (pinTimer) clearTimeout(pinTimer);
    pinTimer = setTimeout(function () { pinFloat(); pinBarRight(); }, 80);
  }
  try { window.addEventListener('resize', schedulePin); } catch (e) {}
  try { window.addEventListener('orientationchange', schedulePin); } catch (e) {}
  try { window.matchMedia('(orientation: landscape)').addEventListener('change', schedulePin); } catch (e) {}
})();

/* ============ 回到顶部浮动按钮：滑到页面下部时显示，点击平滑回顶 ============ */
(function () {
  'use strict';
  var ARROW = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" stroke="none"><text x="12" y="17" font-size="18" font-weight="700" text-anchor="middle" font-family="Arial,sans-serif">↑</text></svg>';

  function ensureFA() {
    var fa = document.querySelector('.float-actions');
    if (!fa) { fa = document.createElement('div'); fa.className = 'float-actions'; document.body.appendChild(fa); }
    return fa;
  }
  function build() {
    var fa = ensureFA();
    if (fa.querySelector('#toTopBtn')) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'fab xl-toplink';
    b.id = 'toTopBtn';
    b.title = '回到顶部';
    b.setAttribute('aria-label', '回到顶部');
    b.innerHTML = ARROW;
    b.addEventListener('click', function () {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    });
    fa.appendChild(b);
  }
  function onScroll() {
    var btn = document.getElementById('toTopBtn');
    if (!btn) return;
    var y = window.pageYOffset || document.documentElement.scrollTop || 0;
    var show = y > Math.max(360, window.innerHeight * 0.5); // 滑过屏幕一半（至少 360px）即视为「页面的下面」
    if (show) btn.classList.add('show'); else btn.classList.remove('show');
  }
  function init() {
    build();
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

/* ============ 联系/建议表单（form.contact-form 或 #contactForm）：POST /api/contact ============ */
/* 后端：存 KV + 给访客发自动回复 + 把建议转发到站长邮箱。任何含该表单的页面都会被自动接线。 */
/* 扩展：分类选「Bug」时显示「是 Bug（提交并抽奖）/ 不是 Bug（仅留言）」分流，见下方 bug 分支。 */
(function () {
  function lang() { try { return localStorage.getItem('xl_lang') === 'en' ? 'en' : 'zh'; } catch (e) { return 'zh'; } }
  function T(zh, en) { return lang() === 'en' ? en : zh; }
  function hasLogin() { try { return /(?:^|;\s*)gh_user=/.test(document.cookie); } catch (e) { return false; } }
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) { alert(msg); return; }
    el.textContent = msg;
    el.classList.add('xl-toast', 'show');
    clearTimeout(window.__xlToastT);
    window.__xlToastT = setTimeout(function () { el.classList.remove('show'); }, 2800);
  }
  function wire(form) {
    if (!form || form.__xlWired) return;
    form.__xlWired = true;
    var nameEl = form.querySelector('[name="name"]');
    var emailEl = form.querySelector('[name="email"]');
    var msgEl = form.querySelector('[name="msg"]');
    var catEl = form.querySelector('[name="category"]');
    var btn = document.getElementById('contactSendBtn') || form.querySelector('button');
    if (!btn || !nameEl || !emailEl || !msgEl) return;
    btn.removeAttribute('onclick'); // 去掉占位 alert('功能开发中')
    form.addEventListener('submit', function (e) { e.preventDefault(); });

    function payload() {
      var name = (nameEl.value || '').trim();
      var email = (emailEl.value || '').trim();
      var msg = (msgEl.value || '').trim();
      if (!name || !email || !msg) { alert(T('请填写姓名、邮箱和留言内容。', 'Please fill in name, email and message.')); return null; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { alert(T('请填写正确的邮箱地址。', 'Please enter a valid email address.')); return null; }
      return { name: name, email: email, msg: msg, category: catEl ? (catEl.value || '') : '', page: location.pathname + location.search };
    }

    // 主发送按钮（非 Bug 分类使用）
    var sending = false;
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      if (sending) return;
      var p = payload();
      if (!p) return;
      sending = true;
      var old = btn.textContent; btn.disabled = true; btn.textContent = T('发送中…', 'Sending…');
      fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }).then(function (r) {
        return r.json().then(function (j) { return { status: r.status, j: j }; }, function () { return { status: r.status, j: {} }; });
      }).then(function (res) {
        if (res.status === 200 && res.j && res.j.ok) {
          alert(T('已发送！确认信已发往你的邮箱。', 'Sent! A confirmation email is on its way.'));
          form.reset();
        } else if (res.status === 429) {
          alert(T('提交太频繁，请稍后再试。', 'Too many submissions, please try again later.'));
        } else {
          alert(T('发送失败，请稍后再试。', 'Failed to send, please try again later.'));
        }
      }).catch(function () {
        alert(T('网络错误，请稍后再试。', 'Network error, please try again later.'));
      }).then(function () {
        sending = false; btn.disabled = false; btn.textContent = old;
      });
    });

    // ---- Bug 分类：是 Bug / 不是 Bug 分流 + 抽奖 ----
    var triage = document.getElementById('bugTriage');
    var yesBtn = document.getElementById('bugYesBtn');
    var noBtn = document.getElementById('bugNoBtn');
    var loginHint = document.getElementById('bugTrialLogin');
    function syncBugUI() {
      if (!triage || !catEl) return;
      var isBug = catEl.value === 'Bug';
      if (isBug) {
        if (btn) btn.hidden = true;
        triage.hidden = false;
        if (loginHint) loginHint.hidden = hasLogin();
      } else {
        if (btn) btn.hidden = false;
        triage.hidden = true;
      }
    }
    if (catEl) catEl.addEventListener('change', syncBugUI);
    syncBugUI();

    function postBug(isBug) {
      var p = payload();
      if (!p) return;
      if (!hasLogin()) {
        if (window.JW_LOGIN) window.JW_LOGIN();
        else toast(T('请先登录后再举报 Bug。', 'Please log in first.'));
        return;
      }
      var b = isBug ? yesBtn : noBtn;
      var old = b ? b.textContent : '';
      if (b) b.disabled = true;
      fetch('/api/bug-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: p.name, email: p.email, msg: p.msg, page: p.page, isBug: isBug })
      }).then(function (r) {
        return r.json().then(function (j) { return { status: r.status, j: j }; }, function () { return { status: r.status, j: {} }; });
      }).then(function (res) {
        if (res.status === 401 || (res.j && res.j.error === 'login_required')) {
          if (window.JW_LOGIN) window.JW_LOGIN();
          else toast(T('请先登录后再举报 Bug。', 'Please log in first.'));
          return;
        }
        if (res.status === 429) { toast(T('提交太频繁，请稍后再试。', 'Too many submissions, please try again later.')); return; }
        if (!(res.status === 200 && res.j && res.j.ok)) { toast(T('发送失败，请稍后再试。', 'Failed to send, please try again later.')); return; }
        var j = res.j;
        if (isBug) {
          if (j.already_today) {
            toast(j.win ? T(' 你今天已抽中 1 小时小蓝页·1级成员！', ' You already won 1-hour Level-1 Member today!') : T('你今天已抽过啦，明天再来~', 'You already drew today, come back tomorrow~'));
          } else if (j.win) {
            toast(j.alreadyMember ? T(' 你已抽中！会员时间 +12 小时', ' You won! +12h membership') : T(' 抽中！已获得 1 小时小蓝页·1级成员', ' You won! 1-hour Level-1 Member granted'));
          } else {
            toast(T('未抽中，明天再来~ 已记录你的 Bug 反馈', 'No luck this time, come back tomorrow~ Bug noted'));
          }
        } else {
          toast(T('已收到，谢谢反馈 ', 'Received, thanks for the feedback '));
        }
        form.reset();
        syncBugUI();
      }).catch(function () {
        toast(T('网络错误，请稍后再试。', 'Network error, please try again later.'));
      }).then(function () { if (b) { b.disabled = false; b.textContent = old; } });
    }
    if (yesBtn) yesBtn.addEventListener('click', function (e) { e.preventDefault(); postBug(true); });
    if (noBtn) noBtn.addEventListener('click', function (e) { e.preventDefault(); postBug(false); });
  }
  function init() {
    var forms = document.querySelectorAll('form.contact-form, #contactForm');
    for (var i = 0; i < forms.length; i++) wire(forms[i]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

/* ===== 项目卡片「新上线」自动判定 =====
 * 规则：后端 /api/project-first 自动记录每个项目第一次出现的时间（系统视角的首次上传时间）；
 *       距今年限 <= 30 天的卡片显示「 新上线」徽章（.prod-tag[data-auto-new]），超过则移除徽章。
 *       HTML 可用 data-proj-since="YYYY-MM-DD" 指定已知的真实首次上传时间（优先于系统记录）。
 * 无需手动调用，DOM 就绪后自动初始化。
 */
(function () {
  'use strict';
  var WINDOW_MS = 30 * 24 * 3600 * 1000;

  function applyJudgement(cards, firstMap) {
    var now = Date.now();
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      var tag = c.querySelector('.prod-tag[data-auto-new]');
      if (!tag) continue;
      var key = c.getAttribute('data-proj');
      var since = c.getAttribute('data-proj-since');
      var ts = since ? Date.parse(since + 'T00:00:00')
                     : (key && typeof firstMap[key] === 'number' ? firstMap[key] : null);
      if (ts && (now - ts) <= WINDOW_MS) {
        tag.hidden = false;                                  // 新上线：显示徽章
      } else if (tag.parentNode) {
        tag.parentNode.removeChild(tag);                     // 超过 30 天：摘掉徽章
      }
    }
  }

  function init() {
    refresh();
  }

  // 可被外部重复调用（产品卡由 products.js 异步渲染后，需要再判定一次徽章）
  function refresh() {
    var cards = document.querySelectorAll('.prod-card[data-proj]');
    if (!cards.length) return;
    var keys = [];
    for (var i = 0; i < cards.length; i++) {
      var k = cards[i].getAttribute('data-proj');
      if (k && keys.indexOf(k) < 0) keys.push(k);
    }
    // 接口失败/无 KV：只按 data-proj-since 判定，拿不到时间的一律不显示徽章（宁缺毋滥）
    fetch('/api/project-first?keys=' + encodeURIComponent(keys.join(',')))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        applyJudgement(cards, (d && d.ok && d.first) || {});
      })
      .catch(function () { applyJudgement(cards, {}); });
  }
  window.__xlRefreshNewBadge = refresh;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
