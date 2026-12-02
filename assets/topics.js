/* topics.js — #话题/标签 前端解析层
 *
 * 用途：把正文里的 #话题 转成可点击链接，点击跳到站内搜索页按话题筛选。
 * 设计原则：
 *  1) 纯前端增量增强，不依赖后端索引；没有 topics 数据的旧帖也能正常显示。
 *  2) 只遍历文本节点，跳过 pre/code/a/script/style 等，避免破坏代码和已有链接。
 *  3) 复用 common.css 已备好的 .topic-link / .topic-bar / .topic-chip / .topic-filter 样式。
 *  4) 幂等：重复调用不会重复包裹。
 */
(function () {
  'use strict';
  var SEL = '.post-body, .post-content, .article-body, .xl-post-body, [data-xl-post-body]';
  var SKIP = { PRE: 1, CODE: 1, A: 1, SCRIPT: 1, STYLE: 1, TEXTAREA: 1 };
  // 话题：# 后跟中文/字母/数字/下划线，2-24 字符。排除纯数字（避免 #1 这类编号误判）。
  var RE = /(^|[\s(（【\[])#([\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_\-]{1,23})(?=$|[\s)）】\]，,。.!！？?、:：])/g;

  function searchBase() {
    // 优先跟随当前页 common.js 的相对前缀，保证子路径部署可用
    var sc = document.querySelector('script[src*="common.js"]');
    var m = sc ? (sc.getAttribute('src') || '').match(/^((?:\.\.\/)*)/) : null;
    var pre = m ? m[1] : '';
    return pre + 'globalsearch/';
  }

  function linkFor(topic) {
    var a = document.createElement('a');
    a.className = 'topic-link';
    a.href = searchBase() + '?q=' + encodeURIComponent('#' + topic);
    a.textContent = '#' + topic;
    a.setAttribute('data-topic', topic);
    a.title = '查看话题：#' + topic;
    return a;
  }

  function parseNode(textNode) {
    var text = textNode.nodeValue;
    if (!text || text.indexOf('#') < 0) return;
    RE.lastIndex = 0;
    var m, frag = null, last = 0;
    while ((m = RE.exec(text)) !== null) {
      var start = m.index + m[1].length;
      if (frag === null) frag = document.createDocumentFragment();
      if (start > last) frag.appendChild(document.createTextNode(text.slice(last, start)));
      frag.appendChild(linkFor(m[2]));
      last = start + m[0].length - m[1].length;
    }
    if (frag === null) return;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    if (textNode.parentNode) textNode.parentNode.replaceChild(frag, textNode);
  }

  function parse(root) {
    var scope = root || document;
    var walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue || n.nodeValue.indexOf('#') < 0) return NodeFilter.FILTER_REJECT;
        var p = n.parentElement;
        // 跳过已处理过的链接内部、以及代码/脚本等
        while (p && p !== scope) {
          if (SKIP[p.tagName] || p.classList.contains('topic-link')) return NodeFilter.FILTER_REJECT;
          p = p.parentElement;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var nodes = [], n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(parseNode);
  }

  // 收集当前页出现的话题，渲染成筛选条（可选挂载点 .topic-bar）
  function renderBar(mount) {
    var host = mount || document.querySelector('.topic-bar');
    if (!host || host.getAttribute('data-topic-ready') === '1') return;
    var found = {};
    var links = document.querySelectorAll('.topic-link[data-topic]');
    for (var i = 0; i < links.length; i++) found[links[i].getAttribute('data-topic')] = 1;
    var keys = Object.keys(found);
    if (!keys.length) { host.textContent = ''; return; }
    host.innerHTML = '';
    keys.forEach(function (t) {
      var chip = document.createElement('a');
      chip.className = 'topic-chip';
      chip.href = searchBase() + '?q=' + encodeURIComponent('#' + t);
      chip.textContent = '#' + t;
      host.appendChild(chip);
    });
    host.setAttribute('data-topic-ready', '1');
  }

  function init() {
    parse(document);
    renderBar();
  }

  window.XL_TOPICS = { parse: parse, renderBar: renderBar, init: init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
