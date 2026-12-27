import { connect } from 'cloudflare:sockets';
// Keep the existing Pages Functions API alive after a static-only rebuild.
// API requests are proxied to the last known-good immutable deployment.
const BACKEND = 'https://79137f8d.mc-creator-jerry-webpage.pages.dev';
const BACKEND_ORIGIN = new URL(BACKEND).origin;
const PROXY_PREFIXES = ['/api/', '/img/'];
const CONTACT_ORIGIN = 'https://jerrycontact.pages.dev';
// 允许携带凭证跨域读取本域 API 的来源白名单。绝不能回显任意 Origin：
// xl_pwd_session 是 SameSite=None，任意 Origin 反射 + allow-credentials 会让恶意站点读到私信/资料。
const CORS_ALLOW = [
  CONTACT_ORIGIN, 'https://jerrybookstation.pages.dev', 'https://jerrymusic.pages.dev',
  'https://jerryteahouse.pages.dev', 'https://jerrypianyu.pages.dev',
  'https://mc-creator-jerry-webpage.pages.dev', 'https://jerrynews.pages.dev'
];
function allowedCorsOrigin(origin) {
  return CORS_ALLOW.indexOf(String(origin || '')) !== -1 ? origin : '';
}

// 展示层身份口径：A=Admin（管理员）、U=User（普通成员）、V=Viewer（审核）。
// 只改对外展示的 UID，不改 KV 里的 uid:<login> 序号与账号数据。
// jerryjwx@163.com 是主账号的邮箱身份（合并到 A0000000001）；
// jerryprdservice@163.com 是 Jerry 的第二个账号，对外 UID 为 A0000000002。
const UID_OVERRIDES = {
  'jerryjwx@163.com': 'A0000000001',
  'jerryprdservice@163.com': 'A0000000002'
};
const OWNER_LOGINS = new Set(['mc-creator-jerry', 'jerryjwx@163.com', 'jerryprdservice@163.com']);

// 产品版本展示层覆盖：旧不可变后端的 product:cleanopt 仍指向 12-11 旧版，
// 但 2026.1207.2020 已正式发布（GitHub Release + 小蓝页镜像 zip 均在线）。
// 只覆盖对外展示字段，不改旧后端数据；管理员在产品页保存后会自动写回新版本。
const PRODUCT_OVERRIDES = {
  cleanopt: {
    version: '2026.1207.2020',
    downloadUrl: 'https://github.com/MC-Creator-Jerry/CleanOpt/releases/download/v2026.1207.2020/install_CleanOpt_2026.1207.2020.zip',
    history: { version: '2026.1207.2020', date: '2026-12-07', notes: 'P0-P6 竞品差距项全部补齐：垃圾扫描单次枚举、缓存计数与自定义规则修复、计划任务参数修正、lint.ps1 质量门禁与单元测试；登录弹窗与两页底部品牌图统一。' }
  }
};

// ——— 站内私信（im）：发件者 -> 服务器 KV -> 收件者 ———
// 会话 key 用双方登录名排序拼接，保证两人共享同一条 thread。
const IM_THREAD_PREFIX = 'im:thread:';
const IM_INDEX_PREFIX = 'im:index:';
const IM_GROUP_PREFIX = 'im:group:';
const IM_GROUP_INDEX_PREFIX = 'im:group-index:';
const IM_GROUP_THREAD_PREFIX = 'im:thread:g:';
const IM_GROUPS_ALL = 'im:groups:all';
const IM_PRESENCE_PREFIX = 'im:presence:';
const IM_FILE_PREFIX = 'im:file:';
const IM_NOTICE_PREFIX = 'im:notice:';
const IM_CALL_PREFIX = 'im:call:';
// 双向好友：关系 key 双方登录名排序规范化；申请 key 用 from>to 方向。
const FRIEND_PREFIX = 'friend:';        // friend:<a|b>  -> { since, by }
const FRIENDREQ_PREFIX = 'friendreq:';  // friendreq:<from|to> -> { since }
const FRIENDREQ_INDEX_PREFIX = 'friendreq-in:'; // friendreq-in:<to> -> [from,...]
function imCallKey(a, b) { return IM_CALL_PREFIX + [String(a).toLowerCase(), String(b).toLowerCase()].sort().join('|'); }
// 通知：给某个登录写一条事件（新私信 / 群聊 @我），保留最近 60 条。
async function imPushNotice(env, toLogin, notice) {
  const login = String(toLogin || '').trim().toLowerCase();
  if (!login) return;
  const key = IM_NOTICE_PREFIX + login;
  const list = (await env.USER_PREFS.get(key, 'json')) || [];
  list.unshift(Object.assign({ id: 'nt-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), ts: Date.now(), read: false }, notice));
  await env.USER_PREFS.put(key, JSON.stringify(list.slice(0, 60)), { expirationTtl: 2592000 });
}
function imThreadKey(a, b) {
  return IM_THREAD_PREFIX + [String(a).toLowerCase(), String(b).toLowerCase()].sort().join('|');
}
function imGroupThreadKey(id) { return IM_GROUP_THREAD_PREFIX + String(id).toLowerCase(); }
function imJson(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}
// 身份只认后端 Cookie：把浏览器带来的 Cookie 转发给旧 /api/me 校验，
// 绝不接受前端传来的 login（防止冒充他人）。
async function imMe(request, env) {
  const cookie = await authoritativeLegacyCookie(request, env);
  if (!cookie) return null;
  try {
    const res = await fetch(BACKEND + '/api/me', {
      headers: { 'Cookie': cookie }, redirect: 'manual'
    });
    if (!res.ok) return null;
    const d = await res.json();
    return d && d.login ? d : null;
  } catch (e) { return null; }
}
async function handleIm(request, env, url, me) {
  const path = url.pathname;
  const method = request.method;
  const meLogin = String(me.login).toLowerCase();

  if (path === '/api/im/me' && method === 'GET') {
    return imJson({ ok: true, login: me.login, uid: me.uid || '' });
  }

  // 通知：新私信 / 群聊 @我。前端通知页拉这里，替代原来的写死演示数据。
  if (path === '/api/im/notices' && method === 'GET') {
    const key = IM_NOTICE_PREFIX + meLogin;
    const list = (await env.USER_PREFS.get(key, 'json')) || [];
    return imJson({ ok: true, notices: list });
  }
  if (path === '/api/im/notices/read' && method === 'POST') {
    const key = IM_NOTICE_PREFIX + meLogin;
    const list = (await env.USER_PREFS.get(key, 'json')) || [];
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const id = String(body.id || '');
    list.forEach((n) => { if (!id || n.id === id) n.read = true; });
    await env.USER_PREFS.put(key, JSON.stringify(list), { expirationTtl: 2592000 });
    return imJson({ ok: true });
  }
  if (path === '/api/im/notices/clear' && method === 'POST') {
    await env.USER_PREFS.delete(IM_NOTICE_PREFIX + meLogin);
    return imJson({ ok: true });
  }

  // ——— 通话信令：SDP offer/answer 经 KV 中转，双方轮询同一个会话键 ———
  // 会话 key 用双方登录名排序，保证主叫/被叫看到同一条记录。TTL 10 分钟自动过期。
  if (path === '/api/im/call' && method === 'GET') {
    const peer = (url.searchParams.get('with') || '').trim().toLowerCase();
    if (!peer) return imJson({ ok: false, error: '缺少通话对象' }, 400);
    const call = await env.USER_PREFS.get(imCallKey(meLogin, peer), 'json');
    return imJson({ ok: true, call: call || null });
  }
  if (path === '/api/im/call/invite' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const to = String(body.to || '').trim().toLowerCase();
    const mode = body.mode === 'video' ? 'video' : 'voice';
    const offer = String(body.offer || '').slice(0, 60000);
    if (!to || to === meLogin) return imJson({ ok: false, error: '无效的通话对象' }, 400);
    if (!offer) return imJson({ ok: false, error: '缺少呼叫信令' }, 400);
    const call = {
      id: 'call-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      from: meLogin, to: to, mode: mode, status: 'ringing',
      offer: offer, answer: '', fromName: String(body.fromName || me.login).slice(0, 80),
      ts: Date.now()
    };
    await env.USER_PREFS.put(imCallKey(meLogin, to), JSON.stringify(call), { expirationTtl: 600 });
    // 给被叫落一条来电通知
    await imPushNotice(env, to, { type: 'call', from: meLogin, fromName: call.fromName, peer: meLogin, mode: mode, callId: call.id });
    return imJson({ ok: true, call: call });
  }
  if (path === '/api/im/call/answer' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const to = String(body.to || '').trim().toLowerCase();
    const answer = String(body.answer || '').slice(0, 60000);
    if (!to || !answer) return imJson({ ok: false, error: '参数不完整' }, 400);
    const key = imCallKey(meLogin, to);
    const call = await env.USER_PREFS.get(key, 'json');
    if (!call || call.status !== 'ringing') return imJson({ ok: false, error: '通话已结束或不存在' }, 409);
    call.answer = answer; call.status = 'active'; call.ts = Date.now();
    await env.USER_PREFS.put(key, JSON.stringify(call), { expirationTtl: 600 });
    return imJson({ ok: true, call: call });
  }
  if (path === '/api/im/call/hangup' && method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const to = String(body.to || '').trim().toLowerCase();
    if (!to) return imJson({ ok: true });
    const key = imCallKey(meLogin, to);
    const call = await env.USER_PREFS.get(key, 'json');
    if (call) {
      call.status = 'ended'; call.ts = Date.now();
      await env.USER_PREFS.put(key, JSON.stringify(call), { expirationTtl: 60 });
    }
    return imJson({ ok: true });
  }

  // P1 在线状态 / 正在输入：浏览器心跳写 KV（90 秒自动过期），对方轮询读取。
  // typing 只存“我正在跟谁打字”，读取时只对当前登录者可见。
  if (path === '/api/im/presence' && method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const typing = String(body.typing || '').trim().toLowerCase().slice(0, 120);
    const value = { ts: Date.now(), typing: typing && typing !== meLogin ? typing : '' };
    await env.USER_PREFS.put(IM_PRESENCE_PREFIX + meLogin, JSON.stringify(value), { expirationTtl: 90 });
    return imJson({ ok: true });
  }

  if (path === '/api/im/presence' && method === 'GET') {
    const raw = (url.searchParams.get('peers') || url.searchParams.get('who') || '').trim();
    const peers = Array.from(new Set(raw.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))).slice(0, 20);
    const now = Date.now();
    const presence = {};
    for (const peer of peers) {
      const s = await env.USER_PREFS.get(IM_PRESENCE_PREFIX + peer, 'json');
      const fresh = !!s && (now - s.ts) < 30000;
      presence[peer] = {
        online: fresh,
        typingToMe: fresh && s.typing === meLogin,
        lastSeen: s ? s.ts : 0
      };
    }
    return imJson({ ok: true, presence: presence });
  }

  // 群聊列表 / 搜索（?search=关键词）：搜索返回公开群，列表只返回自己所在的群。
  if (path === '/api/im/groups' && method === 'GET') {
    // P6 ?id=xxx 返回群成员列表（仅群成员可见）
    const gid = (url.searchParams.get('id') || '').trim().toLowerCase();
    if (gid) {
      const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + gid, 'json');
      if (!g || !(g.members || []).includes(meLogin)) return imJson({ ok: false, error: '你不在该群聊中' }, 403);
      return imJson({ ok: true, group: { id: g.id, name: g.name, owner: g.owner, members: g.members || [], memberCount: (g.members || []).length } });
    }
    const q = (url.searchParams.get('search') || '').trim().toLowerCase();
    if (q) {
      const allIds = (await env.USER_PREFS.get(IM_GROUPS_ALL, 'json')) || [];
      const groups = [];
      for (const id of allIds) {
        const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + id, 'json');
        if (!g) continue;
        if (String(g.name || '').toLowerCase().indexOf(q) < 0) continue;
        groups.push({ id: g.id, name: g.name, memberCount: (g.members || []).length, joined: (g.members || []).includes(meLogin) });
      }
      return imJson({ ok: true, groups: groups.slice(0, 30) });
    }
    const ids = (await env.USER_PREFS.get(IM_GROUP_INDEX_PREFIX + meLogin, 'json')) || [];
    const groups = [];
    for (const id of ids) {
      const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + id, 'json');
      if (g) groups.push({ id: g.id, name: g.name, memberCount: (g.members || []).length, joined: true });
    }
    return imJson({ ok: true, groups: groups });
  }

  if (path === '/api/im/groups' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const name = String(body.name || '').trim().slice(0, 60);
    if (!name) return imJson({ ok: false, error: '请输入群聊名称' }, 400);
    const members = Array.from(new Set((Array.isArray(body.members) ? body.members : [])
      .map((x) => String(x).trim().toLowerCase()).filter((x) => x && x !== meLogin))).slice(0, 30);
    const id = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const group = { id: id, name: name, owner: meLogin, members: [meLogin].concat(members), ts: Date.now() };
    await env.USER_PREFS.put(IM_GROUP_PREFIX + id, JSON.stringify(group));
    const all = (await env.USER_PREFS.get(IM_GROUPS_ALL, 'json')) || [];
    all.push(id);
    await env.USER_PREFS.put(IM_GROUPS_ALL, JSON.stringify(all));
    for (const login of group.members) {
      const ik = IM_GROUP_INDEX_PREFIX + login;
      const idx = (await env.USER_PREFS.get(ik, 'json')) || [];
      if (!idx.includes(id)) { idx.push(id); await env.USER_PREFS.put(ik, JSON.stringify(idx)); }
    }
    return imJson({ ok: true, group: { id: id, name: name, memberCount: group.members.length } });
  }

  if (path === '/api/im/groups/join' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const id = String(body.id || '').trim().toLowerCase();
    const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + id, 'json');
    if (!g) return imJson({ ok: false, error: '群聊不存在' }, 404);
    if (!(g.members || []).includes(meLogin)) {
      g.members = (g.members || []).concat([meLogin]);
      await env.USER_PREFS.put(IM_GROUP_PREFIX + id, JSON.stringify(g));
      const ik = IM_GROUP_INDEX_PREFIX + meLogin;
      const idx = (await env.USER_PREFS.get(ik, 'json')) || [];
      if (!idx.includes(id)) { idx.push(id); await env.USER_PREFS.put(ik, JSON.stringify(idx)); }
    }
    return imJson({ ok: true, group: { id: g.id, name: g.name, memberCount: (g.members || []).length } });
  }

  // 退出群聊：普通成员直接移除；群主退出时把群主转让给最早的另一位成员，
  // 若已无其他成员则解散群（清掉群索引与群消息）。
  if (path === '/api/im/groups/leave' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const id = String(body.id || '').trim().toLowerCase();
    const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + id, 'json');
    if (!g) return imJson({ ok: false, error: '群聊不存在' }, 404);
    if (!(g.members || []).includes(meLogin)) return imJson({ ok: false, error: '你不在该群聊中' }, 403);
    const others = (g.members || []).filter((m) => m !== meLogin);
    let dissolved = false;
    if (g.owner === meLogin) {
      if (others.length) g.owner = others[0];
      else dissolved = true;
    }
    g.members = others;
    // 从我的群索引里移除
    const ik = IM_GROUP_INDEX_PREFIX + meLogin;
    const idx = (await env.USER_PREFS.get(ik, 'json')) || [];
    await env.USER_PREFS.put(ik, JSON.stringify(idx.filter((x) => x !== id)));
    if (dissolved) {
      await env.USER_PREFS.delete(IM_GROUP_PREFIX + id);
      const all = (await env.USER_PREFS.get(IM_GROUPS_ALL, 'json')) || [];
      await env.USER_PREFS.put(IM_GROUPS_ALL, JSON.stringify(all.filter((x) => x !== id)));
      await env.USER_PREFS.delete(imGroupThreadKey(id));
      for (const m of others) {
        const mk = IM_GROUP_INDEX_PREFIX + m;
        const mi = (await env.USER_PREFS.get(mk, 'json')) || [];
        await env.USER_PREFS.put(mk, JSON.stringify(mi.filter((x) => x !== id)));
      }
    } else {
      await env.USER_PREFS.put(IM_GROUP_PREFIX + id, JSON.stringify(g));
    }
    return imJson({ ok: true, dissolved: dissolved, group: dissolved ? null : { id: g.id, name: g.name, owner: g.owner, memberCount: others.length } });
  }

  // P2 附件：把 base64 存进 KV，30 天过期；单文件上限 1MB。
  if (path === '/api/im/upload' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const data = String(body.data || '');
    const name = String(body.name || '附件').trim().slice(0, 120);
    const mime = String(body.mime || 'application/octet-stream').trim().slice(0, 80);
    if (!data || !/^[A-Za-z0-9+/=]+$/.test(data)) return imJson({ ok: false, error: '文件内容无效' }, 400);
    const bytes = Math.floor(data.length * 3 / 4);
    if (bytes > 1024 * 1024) return imJson({ ok: false, error: '单个文件最大 1MB' }, 413);
    const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    const file = { id: id, name: name, mime: mime, size: bytes, owner: meLogin, ts: Date.now() };
    await env.USER_PREFS.put(IM_FILE_PREFIX + id, JSON.stringify(Object.assign({ data: data }, file)), { expirationTtl: 2592000 });
    return imJson({ ok: true, file: file });
  }

  if (path === '/api/im/file' && method === 'GET') {
    const id = (url.searchParams.get('id') || '').trim().toLowerCase();
    if (!/^[a-z0-9]{10,40}$/.test(id)) return new Response('bad id', { status: 400 });
    const f = await env.USER_PREFS.get(IM_FILE_PREFIX + id, 'json');
    if (!f || !f.data) return new Response('not found', { status: 404 });
    let bin;
    try { bin = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)); } catch (e) { return new Response('bad data', { status: 500 }); }
    return new Response(bin, {
      headers: {
        'Content-Type': f.mime || 'application/octet-stream',
        'Content-Disposition': 'inline; filename="' + encodeURIComponent(f.name || 'file') + '"',
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  }

  if (path === '/api/im/threads' && method === 'GET') {
    const idx = (await env.USER_PREFS.get(IM_INDEX_PREFIX + meLogin, 'json')) || [];
    const threads = [];
    for (const peer of idx) {
      const msgs = (await env.USER_PREFS.get(imThreadKey(meLogin, peer), 'json')) || [];
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      const preview = last ? (last.text || (last.files ? (last.files.some((f) => String(f.mime).indexOf('image/') === 0) ? '[图片]' : '[文件]') : '')) : '';
      threads.push({
        peer: peer,
        last: last ? { text: preview, from: last.from, ts: last.ts } : null,
        unread: msgs.filter((m) => m.to === meLogin && !m.read).length
      });
    }
    const gids = (await env.USER_PREFS.get(IM_GROUP_INDEX_PREFIX + meLogin, 'json')) || [];
    for (const id of gids) {
      const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + id, 'json');
      if (!g) continue;
      const msgs = (await env.USER_PREFS.get(imGroupThreadKey(id), 'json')) || [];
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      const preview = last ? (last.text || (last.files ? (last.files.some((f) => String(f.mime).indexOf('image/') === 0) ? '[图片]' : '[文件]') : '')) : '';
      threads.push({
        peer: 'g:' + id,
        name: g.name,
        group: true,
        last: last ? { text: preview, from: last.from, ts: last.ts } : null,
        unread: msgs.filter((m) => m.from !== meLogin && !m.read).length
      });
    }
    threads.sort((a, b) => (b.last ? b.last.ts : 0) - (a.last ? a.last.ts : 0));
    return imJson({ ok: true, threads: threads });
  }

  if (path === '/api/im/messages' && method === 'GET') {
    const peer = (url.searchParams.get('with') || '').trim().toLowerCase();
    if (!peer) return imJson({ ok: false, error: '缺少收件人' }, 400);
    const isGroup = peer.indexOf('g:') === 0;
    let group = null;
    if (isGroup) {
      group = await env.USER_PREFS.get(IM_GROUP_PREFIX + peer.slice(2), 'json');
      if (!group || !(group.members || []).includes(meLogin)) return imJson({ ok: false, error: '你不在该群聊中' }, 403);
    }
    const key = isGroup ? imGroupThreadKey(peer.slice(2)) : imThreadKey(meLogin, peer);
    const msgs = (await env.USER_PREFS.get(key, 'json')) || [];
    let changed = false;
    msgs.forEach((m) => { if ((isGroup ? m.from !== meLogin : m.to === meLogin) && !m.read) { m.read = true; changed = true; } });
    if (changed) await env.USER_PREFS.put(key, JSON.stringify(msgs));
    // P5 历史分页：默认返回最近 100 条，before=<ts> 继续往前翻。
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 100, 1), 200);
    const before = Number(url.searchParams.get('before')) || 0;
    const pool = before ? msgs.filter((m) => m.ts < before) : msgs;
    const page = pool.slice(-limit);
    return imJson({
      ok: true, login: me.login, peer: peer,
      group: group ? { id: group.id, name: group.name } : null,
      messages: page, hasMore: pool.length > page.length, total: msgs.length
    });
  }

  if (path === '/api/im/send' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const to = String(body.to || '').trim().toLowerCase();
    const text = String(body.text || '').trim();
    const files = Array.isArray(body.files) ? body.files.slice(0, 6).map((f) => ({
      id: String(f.id || '').trim().toLowerCase(),
      name: String(f.name || '附件').trim().slice(0, 120),
      mime: String(f.mime || 'application/octet-stream').trim().slice(0, 80),
      size: Number(f.size) || 0
    })).filter((f) => /^[a-z0-9]{10,40}$/.test(f.id)) : [];
    if (!to || (!text && !files.length)) return imJson({ ok: false, error: '缺少收件人或内容' }, 400);
    const mentions = Array.isArray(body.mentions) ? body.mentions.slice(0, 20)
      .map((x) => String(x).trim().toLowerCase()).filter(Boolean) : [];
    if (to === meLogin) return imJson({ ok: false, error: '不能给自己发消息' }, 400);
    const isGroup = to.indexOf('g:') === 0;
    if (isGroup) {
      const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + to.slice(2), 'json');
      if (!g || !(g.members || []).includes(meLogin)) return imJson({ ok: false, error: '你不在该群聊中' }, 403);
    }
    const key = isGroup ? imGroupThreadKey(to.slice(2)) : imThreadKey(meLogin, to);
    const msgs = (await env.USER_PREFS.get(key, 'json')) || [];
    const msg = {
      id: 'im-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      from: meLogin,
      to: to,
      text: text.slice(0, 4000),
      quote: body.quote ? {
        who: String(body.quote.who || '').slice(0, 80),
        text: String(body.quote.text || '').slice(0, 300)
      } : null,
      ts: Date.now(),
      read: false
    };
    if (files.length) msg.files = files;
    if (mentions.length) msg.mentions = mentions;
    msgs.push(msg);
    if (msgs.length > 500) msgs.splice(0, msgs.length - 500);
    await env.USER_PREFS.put(key, JSON.stringify(msgs));
    for (const pair of (isGroup ? [] : [[meLogin, to], [to, meLogin]])) {
      const ik = IM_INDEX_PREFIX + pair[0];
      const idx = (await env.USER_PREFS.get(ik, 'json')) || [];
      if (!idx.some((x) => String(x).toLowerCase() === pair[1])) {
        idx.push(pair[1]);
        await env.USER_PREFS.put(ik, JSON.stringify(idx));
      }
    }
    // 落通知：私聊通知对方；群聊只通知被 @ 的成员。预览文案去掉 @ 前缀避免刷屏。
    const preview = String(text || '').replace(/@[a-z0-9_.-]+/gi, '').trim().slice(0, 60) || (files.length ? '[文件/图片]' : '');
    if (isGroup) {
      const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + to.slice(2), 'json');
      const members = new Set((g && g.members) || []);
      for (const login of mentions) {
        if (login === meLogin || !members.has(login)) continue;
        await imPushNotice(env, login, { type: 'mention', from: meLogin, fromName: me.login, peer: to, text: preview, group: g.name });
      }
    } else {
      await imPushNotice(env, to, { type: 'msg', from: meLogin, fromName: me.login, peer: meLogin, text: preview });
    }
    return imJson({ ok: true, message: msg });
  }

  // P6 表情回应：同一 emoji 再点一次取消，不同用户可叠加
  if (path === '/api/im/react' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const to = String(body.to || '').trim().toLowerCase();
    const id = String(body.id || '').trim();
    const emoji = String(body.emoji || '').trim().slice(0, 8);
    if (!to || !id || !emoji) return imJson({ ok: false, error: '参数不完整' }, 400);
    const isGroup = to.indexOf('g:') === 0;
    if (isGroup) {
      const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + to.slice(2), 'json');
      if (!g || !(g.members || []).includes(meLogin)) return imJson({ ok: false, error: '你不在该群聊中' }, 403);
    }
    const key = isGroup ? imGroupThreadKey(to.slice(2)) : imThreadKey(meLogin, to);
    const msgs = (await env.USER_PREFS.get(key, 'json')) || [];
    const msg = msgs.find((m) => m.id === id);
    if (!msg) return imJson({ ok: false, error: '消息不存在' }, 404);
    if (!msg.reactions) msg.reactions = {};
    if (!msg.reactions[emoji]) msg.reactions[emoji] = [];
    const at = msg.reactions[emoji].indexOf(meLogin);
    if (at >= 0) msg.reactions[emoji].splice(at, 1);
    else msg.reactions[emoji].push(meLogin);
    if (!msg.reactions[emoji].length) delete msg.reactions[emoji];
    await env.USER_PREFS.put(key, JSON.stringify(msgs));
    return imJson({ ok: true, reactions: msg.reactions || {} });
  }

  if (path === '/api/im/delete' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const to = String(body.to || '').trim().toLowerCase();
    const id = String(body.id || '').trim();
    const isGroup = to.indexOf('g:') === 0;
    if (isGroup) {
      const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + to.slice(2), 'json');
      if (!g || !(g.members || []).includes(meLogin)) return imJson({ ok: false, error: '你不在该群聊中' }, 403);
    }
    const key = isGroup ? imGroupThreadKey(to.slice(2)) : imThreadKey(meLogin, to);
    const msgs = (await env.USER_PREFS.get(key, 'json')) || [];
    const next = msgs.filter((m) => !(m.id === id && m.from === meLogin));
    if (next.length !== msgs.length) await env.USER_PREFS.put(key, JSON.stringify(next));
    return imJson({ ok: true, removed: msgs.length - next.length });
  }

  return imJson({ ok: false, error: '未知接口' }, 404);
}

function corsHeaders(origin) {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    'vary': 'Origin'
  };
}

// ——— 密码登录（沿用 KV 中已有 pwd_hash，签发本 Worker 自有的登录态）———
// 签名密钥只从 Cloudflare Pages Secrets 读取，绝不写入源码或公开仓库。
// 缺失或过短时直接拒绝签发，绝不回退到硬编码/默认密钥。
const PWD_COOKIE = 'xl_pwd_session';
function requireSecret(env, key) {
  const v = env && env[key];
  if (typeof v !== 'string' || v.length < 32) throw new Error('Missing secret: ' + key);
  return v;
}

// ——— OAuth2/OIDC（Google + Microsoft）凭据从 env 读，未配则降级 ———
const OAUTH_DEF = {
  google: {
    name: 'Google',
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    userinfo: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email profile',
    idKey: 'GOOGLE_CLIENT_ID', secretKey: 'GOOGLE_CLIENT_SECRET', prefix: 'google:'
  },
  ms: {
    name: 'Microsoft',
    auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    userinfo: 'https://graph.microsoft.com/oidc/userinfo',
    scope: 'openid profile email User.Read',
    idKey: 'MS_CLIENT_ID', secretKey: 'MS_CLIENT_SECRET', prefix: 'ms:'
  }
};
function oauthConfigured(env, p) {
  const d = OAUTH_DEF[p];
  return !!(d && env[d.idKey] && env[d.secretKey]);
}
function oauthRandom() {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}
function oauthSafeNext(v) {
  const s = String(v || '');
  // 跨站登录入口（联系站/书栈/音乐/茶馆/片屿）传完整 URL：只允许白名单 origin
  if (/^https:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      const allow = ['https://jerrycontact.pages.dev', 'https://jerrybookstation.pages.dev',
        'https://jerrymusic.pages.dev', 'https://jerryteahouse.pages.dev',
        'https://jerrypianyu.pages.dev', 'https://mc-creator-jerry-webpage.pages.dev',
        'https://jerrynews.pages.dev'];
      if (allow.indexOf(u.origin) !== -1) return s;
    } catch (e) {}
    return '/';
  }
  if (!s || s[0] !== '/' || s[1] === '/' || s.indexOf('\\') >= 0) return '/';
  return s;
}
function oauthStateCookie(state) {
  return 'xl_oauth_state=' + encodeURIComponent(state) + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600';
}
function oauthClearStateCookie() {
  return 'xl_oauth_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
}
function oauthRedirect(location, cookies) {
  const h = new Headers();
  (cookies || []).forEach(function (c) { h.append('set-cookie', c); });
  h.set('location', location);
  h.set('cache-control', 'no-store');
  return new Response(null, { status: 302, headers: h });
}


function b64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - s.length % 4) : '';
  const raw = atob(s + pad);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function signJwt(payload, env) {
  const enc = new TextEncoder();
  const head = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', enc.encode(requireSecret(env, 'PWD_SECRET')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(head + '.' + body));
  return head + '.' + body + '.' + b64url(new Uint8Array(sig));
}
async function verifyJwt(token, env) {
  try {
    const parts = String(token).split('.');
    if (parts.length !== 3) return null;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(requireSecret(env, 'PWD_SECRET')), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('HMAC', key, b64urlDecode(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
    if (!ok) return null;
    const d = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    if (!d.login || !d.exp || d.exp < Date.now()) return null;
    return d;
  } catch (e) { return null; }
}
function constantTimeEqHex(a, b) {
  const x = String(a).toLowerCase(), y = String(b).toLowerCase();
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
const PWD_MIN_ITERATIONS = 600000;
async function hashPassword(plain, iterations) {
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(String(plain)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt, iterations: iterations, hash: 'SHA-256' }, key, 256
  );
  return 'pbkdf2$' + bytesToHex(salt) + '$' + iterations + '$' + bytesToHex(new Uint8Array(bits));
}
async function verifyPassword(stored, plain) {
  try {
    const parts = String(stored).split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(String(plain)), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: hexToBytes(parts[1]), iterations: Number(parts[2]), hash: 'SHA-256' },
      key, 256
    );
    return constantTimeEqHex(bytesToHex(bits), parts[3]);
  } catch (e) { return false; }
}
// 登录成功后把旧低迭代数哈希透明升级到 PWD_MIN_ITERATIONS，用户无需改密码。
async function maybeUpgradePwdHash(env, acct, plain) {
  try {
    const parts = String(acct && acct.pwd_hash || '').split('$');
    if (parts.length !== 4 || Number(parts[2]) >= PWD_MIN_ITERATIONS) return;
    const nh = await hashPassword(plain, PWD_MIN_ITERATIONS);
    await env.USER_PREFS.put('acct:' + acct.id, JSON.stringify(Object.assign({}, acct, { pwd_hash: nh })));
  } catch (e) {}
}
const LOGIN_FAIL_KEY = 'loginfail:';
const LOGIN_FAIL_MAX = 8;
const LOGIN_FAIL_WINDOW = 15 * 60 * 1000;
async function loginFailState(env, request, login) {
  const ip = String(request.headers.get('CF-Connecting-IP') || (request.headers.get('x-forwarded-for') || '').split(',')[0] || 'unknown').trim();
  const key = LOGIN_FAIL_KEY + ip + ':' + String(login || '').toLowerCase();
  let d = {};
  try { d = await env.USER_PREFS.get(key, 'json') || {}; } catch (e) {}
  return { key: key, count: Number(d.n) || 0, until: Number(d.until) || 0 };
}
async function findAccount(env, login) {
  const needle = String(login || '').trim().toLowerCase();
  if (!needle) return null;
  let cursor;
  do {
    const list = await env.USER_PREFS.list({ prefix: 'acct:', cursor, limit: 1000 });
    for (const k of list.keys) {
      if (k.name.slice(5).indexOf(':') !== -1) continue;
      const raw = await env.USER_PREFS.get(k.name, 'text');
      if (!raw) continue;
      let a;
      try { a = JSON.parse(raw); } catch (e) { continue; }
      if (!a || !a.id) continue;
      if (String(a.login || '').toLowerCase() === needle || String(a.email || '').toLowerCase() === needle) return a;
    }
    cursor = list.list_complete ? undefined : list.cursor;
  } while (cursor);
  return null;
}
async function buildPwdMe(env, login) {
  const acct = await findAccount(env, login);
  if (!acct) return null;
  const who = acct.login || acct.email;
  const profileRaw = await env.USER_PREFS.get('profile:' + who, 'text');
  let profile = {};
  try { profile = JSON.parse(profileRaw || '{}'); } catch (e) {}
  const lower = who.toLowerCase();
  const isOwner = OWNER_LOGINS.has(lower);
  const seq = Number((await env.USER_PREFS.get('uid:' + who, 'text')) || 0);
  const uid = UID_OVERRIDES[lower] || (isOwner ? 'A' : 'U') + String(seq || 1).padStart(10, '0');
  // 改名后 /api/me 的 display_name 必须跟着 profile.name 走。
  // 旧实现优先取 acct.display_name（注册时的登录名），导致个人主页改名后
  // 顶栏/个人卡片/欢迎语刷新仍显示旧名字——这是用户反馈的根因。
  const shownName = profile.name || acct.display_name || who;
  return {
    login: who, name: shownName,
    display_name: shownName,
    avatar: profile.avatar || acct.avatar_url || '',
    email: acct.email || '', uid: uid,
    isAdmin: isOwner, isReviewer: await isReviewerOf(env, who), role: isOwner ? 'admin' : 'user',
    verify: await verifyStateOf(env, who)
  };
}
function pwdCookie(request) {
  const raw = request.headers.get('Cookie') || '';
  const m = raw.match(/(?:^|;\s*)xl_pwd_session=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

// ===== 旧后端会话桥接 =====
// 背景：一批写 API（usersettings/notif/bg/upload/translate/email:*/password/group/
// message/redeem/voucher/ufollow/follow/account:* 等）仍由本 Worker 代理到旧后端
// 79137f8d。旧后端只认自己的 xl_sid(=sess:<sid>→acct id) 与 gh_user 会话，
// 不认新登录方式签发的 xl_pwd_session JWT → 纯密码/扫码登录用户调这些 API 全 401/静默失效。
// 这里在转发前，把持有效新 JWT 的请求映射成一个旧后端会话：
//   · sid 用 SHA256('xlbridge:'+login) 确定性生成 → 同账号复用同一 sess 键，不产 KV 垃圾；
//   · sess:<sid> 的值 = acct.id（与线上真实会话 sess:c5b2189d…=acct uuid 格式一致，已实测验证）；
//   · 只在「带有效新 JWT」时桥接；已有 gh_user/xl_sid 会被覆盖为 JWT 权威 login；
//   · OAuth 外部账号在 KV 无 acct，跳过（旧后端本就没有该账号，保持原状）；
//   · /api/me 由上方 pwdMe 分支提前返回，不会走到这里，零副作用。
// 实测补充：一批业务 API（usersettings/notif/prefs/bg/ufollow…）不认 xl_sid，只认 gh_user，
// 故双重注入 gh_user + xl_sid，覆盖旧后端两种鉴权口径。gh_user 由服务端 JWT 校验后代签，安全。
// 2026-12-26 安全收口：旧后端只认裸 gh_user cookie，若直接透传浏览器 Cookie，
// 任何人发 Cookie: gh_user=MC-Creator-Jerry 即可冒充站主。这里统一做「服务端权威化」：
// 先无条件剥离客户端自带的 gh_user / xl_sid，再只按两种可验证凭据重新签发：
//   1) 有效新 JWT（xl_pwd_session）→ 查 KV acct 后确定性注入 gh_user + xl_sid；
//   2) 旧后端 GitHub OAuth 会话（xl_sid）→ 必须命中 KV sess:<sid> → acct:<id> 反查真实 login。
// 其余情况一律不带身份头，旧后端按未登录 401 处理。
async function authoritativeLegacyCookie(request, env) {
  const raw = request.headers.get('Cookie') || '';
  const cleaned = raw
    .replace(/(?:^|;\s*)gh_user=[^;]*/g, '')
    .replace(/(?:^|;\s*)xl_sid=[^;]*/g, '')
    .replace(/^\s*;\s*/, '').replace(/;\s*;\s*/g, '; ').replace(/;\s*$/, '');
  const join = function (extra) { return cleaned ? cleaned + '; ' + extra : extra; };

  const token = pwdCookie(request);
  if (token) {
    const d = await verifyJwt(token, env);
    if (d && d.login && !d.extProfile) {
      const acct = await findAccount(env, d.login);
      if (acct && acct.id) {
        const login = String(acct.login || acct.email || d.login);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('xlbridge:' + login.toLowerCase()));
        const sid = bytesToHex(new Uint8Array(digest));
        try { await env.USER_PREFS.put('sess:' + sid, acct.id, { expirationTtl: 30 * 86400 }); } catch (e) {}
        return join('gh_user=' + encodeURIComponent(login) + '; xl_sid=' + sid);
      }
    }
  }

  const m = raw.match(/(?:^|;\s*)xl_sid=([^;]+)/);
  if (m) {
    const sid = decodeURIComponent(m[1]);
    const acctId = await env.USER_PREFS.get('sess:' + sid, 'text');
    if (acctId) {
      const acct = await env.USER_PREFS.get('acct:' + acctId, 'json');
      const login = acct && (acct.login || acct.email);
      if (login) return join('gh_user=' + encodeURIComponent(login) + '; xl_sid=' + sid);
    }
  }
  return cleaned;
}
// 通用 KV 滑窗计数限流（旧后端源码不可见，在代理入口统一兜底）。
async function workerRateLimit(env, key, limit, windowSec) {
  const k = 'wrlimit:' + key;
  let d = {};
  try { d = await env.USER_PREFS.get(k, 'json') || {}; } catch (e) {}
  const now = Date.now();
  if ((d.until || 0) > now) return { ok: false, retryAfter: Math.ceil((d.until - now) / 1000) };
  const reset = d.reset || (now + windowSec * 1000);
  const n = (now > reset) ? 1 : (Number(d.n) || 0) + 1;
  if (n > limit) {
    const until = now + windowSec * 1000;
    try { await env.USER_PREFS.put(k, JSON.stringify({ n: limit, until: until, reset: reset }), { expirationTtl: windowSec + 60 }); } catch (e) {}
    return { ok: false, retryAfter: windowSec };
  }
  try { await env.USER_PREFS.put(k, JSON.stringify({ n: n, until: 0, reset: reset }), { expirationTtl: windowSec + 60 }); } catch (e) {}
  return { ok: true };
}
async function pwdMe(request, env) {
  const token = pwdCookie(request);
  if (!token) return null;
  const d = await verifyJwt(token, env);
  if (!d) return null;
  // OAuth 用户：JWT 自带身份快照，不查 acct（KV 里没有外部账号）
  if (d.extProfile) {
    const p = d.extProfile;
    const base = await buildPwdMe(env, p.login);
    return Object.assign({}, base || {
      login: p.login, name: p.name, display_name: p.name,
      avatar: p.avatar_url || '', email: p.email || '',
      uid: p.uid || '', isAdmin: false, isReviewer: false, role: 'user'
    }, {
      login: p.login, name: p.name, display_name: p.name,
      avatar: p.avatar_url || '', email: p.email || '',
      uid: p.uid || (base && base.uid) || '',
      isAdmin: !!(base && base.isAdmin), isReviewer: !!(base && base.isReviewer),
      provider: p.provider || ''
    });
  }
  return await buildPwdMe(env, d.login);
}
function jsonWithCors(obj, origin, status) {
  const r = new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
  if (origin) {
    r.headers.set('access-control-allow-origin', origin);
    r.headers.set('access-control-allow-credentials', 'true');
  }
  return r;
}

// ——— 双向好友（申请 → 同意 → 互为好友）———
// 关系存 USER_PREFS KV：friend:<a|b> 规范化 key；申请存 friendreq:<from|to> 与收件箱索引。
function friendPair(a, b) { return [String(a).toLowerCase(), String(b).toLowerCase()].sort(); }
function friendKey(a, b) { var p = friendPair(a, b); return FRIEND_PREFIX + p[0] + '|' + p[1]; }
function reqKey(from, to) { return FRIENDREQ_PREFIX + String(from).toLowerCase() + '|' + String(to).toLowerCase(); }
function reqInboxKey(to) { return FRIENDREQ_INDEX_PREFIX + String(to).toLowerCase(); }
async function friendRel(env, a, b) {
  if (!a || !b) return false;
  return !!(await env.USER_PREFS.get(friendKey(a, b), 'json'));
}
async function pendingAdd(env, from, to) {
  var k = reqInboxKey(to);
  var list = (await env.USER_PREFS.get(k, 'json')) || [];
  var f = String(from).toLowerCase();
  if (list.indexOf(f) === -1) { list.push(f); await env.USER_PREFS.put(k, JSON.stringify(list)); }
}
async function pendingRemove(env, from, to) {
  var k = reqInboxKey(to);
  var list = (await env.USER_PREFS.get(k, 'json')) || [];
  var f = String(from).toLowerCase();
  var i = list.indexOf(f);
  if (i !== -1) { list.splice(i, 1); await env.USER_PREFS.put(k, JSON.stringify(list)); }
}
async function handleFriend(request, env, url, me, requestOrigin) {
  var origin = allowedCorsOrigin(requestOrigin);
  var method = request.method;
  // OPTIONS 预检
  if (method === 'OPTIONS') return jsonWithCors({ ok: true }, origin);
  if (!me || !me.login) return jsonWithCors({ ok: false, error: 'unauthorized' }, origin, 401);
  var meL = String(me.login).toLowerCase();

  if (method === 'GET') {
    var target = String(url.searchParams.get('target') || '').toLowerCase();
    var view = url.searchParams.get('view') || 'status';
    if (view === 'inbox') {
      var inc = (await env.USER_PREFS.get(reqInboxKey(meL), 'json')) || [];
      var inbox = [];
      for (var i = 0; i < inc.length; i++) {
        var r = await env.USER_PREFS.get(reqKey(inc[i], meL), 'json');
        if (r) inbox.push({ login: inc[i], since: r.since });
      }
      return jsonWithCors({ ok: true, inbox: inbox }, origin);
    }
    if (view === 'list') {
      // 关系列表无法反查 KV key，遍历收件箱索引不够——用单独维护的好友索引。
      var idx = (await env.USER_PREFS.get('friend-index:' + meL, 'json')) || [];
      var friends = [];
      for (var j = 0; j < idx.length; j++) {
        if (await friendRel(env, meL, idx[j])) friends.push({ login: idx[j] });
      }
      return jsonWithCors({ ok: true, friends: friends }, origin);
    }
    // status：与目标用户的关系 + 我发出的/收到的申请
    var isFriend = await friendRel(env, meL, target);
    var outgoing = !!(target && await env.USER_PREFS.get(reqKey(meL, target), 'json'));
    var incoming = !!(target && await env.USER_PREFS.get(reqKey(target, meL), 'json'));
    var rel = isFriend ? 'friend' : (incoming ? 'incoming' : (outgoing ? 'outgoing' : 'none'));
    return jsonWithCors({ ok: true, self: target === meL, target: target, relation: rel,
      friend: isFriend, outgoing: outgoing, incoming: incoming }, origin);
  }

  if (method === 'POST') {
    var body;
    try { body = await request.json(); } catch (e) { body = {}; }
    var action = String(body.action || '');
    var who = String(body.target || '').toLowerCase();
    if (!who) return jsonWithCors({ ok: false, error: 'no target' }, origin, 400);
    if (who === meL) return jsonWithCors({ ok: false, error: 'cannot_self' }, origin, 400);

    if (action === 'request') {
      if (await friendRel(env, meL, who)) return jsonWithCors({ ok: true, relation: 'friend' }, origin);
      // 对方已申请我 → 直接互加，等价于同意
      if (await env.USER_PREFS.get(reqKey(who, meL), 'json')) {
        await env.USER_PREFS.put(friendKey(meL, who), JSON.stringify({ since: Date.now(), by: meL }));
        await pendingRemove(env, who, meL);
        await env.USER_PREFS.delete(reqKey(who, meL));
        var idxA = (await env.USER_PREFS.get('friend-index:' + meL, 'json')) || [];
        var idxB = (await env.USER_PREFS.get('friend-index:' + who, 'json')) || [];
        if (idxA.indexOf(who) === -1) idxA.push(who);
        if (idxB.indexOf(meL) === -1) idxB.push(meL);
        await env.USER_PREFS.put('friend-index:' + meL, JSON.stringify(idxA));
        await env.USER_PREFS.put('friend-index:' + who, JSON.stringify(idxB));
        return jsonWithCors({ ok: true, relation: 'friend' }, origin);
      }
      await env.USER_PREFS.put(reqKey(meL, who), JSON.stringify({ since: Date.now() }));
      await pendingAdd(env, meL, who);
      return jsonWithCors({ ok: true, relation: 'outgoing' }, origin);
    }
    if (action === 'accept') {
      if (!await env.USER_PREFS.get(reqKey(who, meL), 'json')) return jsonWithCors({ ok: false, error: 'no request' }, origin, 400);
      await env.USER_PREFS.put(friendKey(meL, who), JSON.stringify({ since: Date.now(), by: meL }));
      await pendingRemove(env, who, meL);
      await env.USER_PREFS.delete(reqKey(who, meL));
      var ai = (await env.USER_PREFS.get('friend-index:' + meL, 'json')) || [];
      var bi = (await env.USER_PREFS.get('friend-index:' + who, 'json')) || [];
      if (ai.indexOf(who) === -1) ai.push(who);
      if (bi.indexOf(meL) === -1) bi.push(meL);
      await env.USER_PREFS.put('friend-index:' + meL, JSON.stringify(ai));
      await env.USER_PREFS.put('friend-index:' + who, JSON.stringify(bi));
      return jsonWithCors({ ok: true, relation: 'friend' }, origin);
    }
    if (action === 'decline' || action === 'cancel') {
      var from = action === 'decline' ? who : meL;
      var to = action === 'decline' ? meL : who;
      await env.USER_PREFS.delete(reqKey(from, to));
      await pendingRemove(env, from, to);
      return jsonWithCors({ ok: true, relation: 'none' }, origin);
    }
    if (action === 'remove') {
      await env.USER_PREFS.delete(friendKey(meL, who));
      var ia = (await env.USER_PREFS.get('friend-index:' + meL, 'json')) || [];
      var ib = (await env.USER_PREFS.get('friend-index:' + who, 'json')) || [];
      ia = ia.filter(function (x) { return x !== who; });
      ib = ib.filter(function (x) { return x !== meL; });
      await env.USER_PREFS.put('friend-index:' + meL, JSON.stringify(ia));
      await env.USER_PREFS.put('friend-index:' + who, JSON.stringify(ib));
      return jsonWithCors({ ok: true, relation: 'none' }, origin);
    }
    return jsonWithCors({ ok: false, error: 'unknown action' }, origin, 400);
  }
  return jsonWithCors({ ok: false, error: 'method not allowed' }, origin, 405);
}

// ——— 账号认证（verify）：用户递交其他平台账号 → 审核员/管理员审查 → 头像角标 ———
// 状态：pending 待审 / approved 已认证（蓝A） / rejected 已驳回 / punished 已处罚（黄A）
const VERIFY_APP_PREFIX = 'verify:app:';
const VERIFY_REVIEWERS = 'verify:reviewers';
// 站长账号强制蓝A（A0000000001 = jerryjwx@163.com；A0000000002 = jerryprdservice@163.com），不依赖 KV 是否写入成功。
const VERIFY_FORCED = { 'jerryjwx@163.com': 'approved', 'mc-creator-jerry': 'approved', 'jerryprdservice@163.com': 'approved' };
function verifyKey(login) { return VERIFY_APP_PREFIX + String(login || '').trim().toLowerCase(); }
async function verifyReviewers(env) {
  const arr = await env.USER_PREFS.get(VERIFY_REVIEWERS, 'json');
  return Array.isArray(arr) ? arr.map(function (x) { return String(x).toLowerCase(); }) : [];
}
async function verifyStateOf(env, login) {
  const who = String(login || '').trim().toLowerCase();
  if (!who) return { status: '', badge: null, login: '' };
  let app = null;
  try { app = await env.USER_PREFS.get(verifyKey(who), 'json'); } catch (e) {}
  // A0000000001 兜底蓝A：仅在 KV 无记录时生效，处罚记录（punished）一旦写入则优先，
  // 否则处罚后仍被强制成蓝A，黄A 永远出不来。
  if (!app && VERIFY_FORCED[who] === 'approved') {
    return { status: 'approved', badge: 'blue', login: who, forced: true };
  }
  const status = (app && app.status) || '';
  const badge = status === 'approved' ? 'blue' : (status === 'punished' ? 'yellow' : null);
  return { status: status, badge: badge, login: who, application: app || null };
}
async function isReviewerOf(env, login) {
  const who = String(login || '').trim().toLowerCase();
  if (!who) return false;
  if (OWNER_LOGINS.has(who)) return true;
  return (await verifyReviewers(env)).indexOf(who) !== -1;
}
function allowedVerifyOrigins(origin, isContactFlow) {
  const list = [CONTACT_ORIGIN, 'https://jerrybookstation.pages.dev', 'https://jerrymusic.pages.dev',
    'https://jerryteahouse.pages.dev', 'https://jerrypianyu.pages.dev', 'https://jerrynews.pages.dev'];
  return (list.indexOf(origin) !== -1 || isContactFlow) ? (origin || CONTACT_ORIGIN) : '';
}
function safeStr(v, n) { return String(v == null ? '' : v).slice(0, n || 200); }
function cleanPlatforms(arr) {
  if (!Array.isArray(arr)) return [];
  const kinds = { github: 1, bilibili: 1, weibo: 1, xiaohongshu: 1, zhihu: 1, email: 1, other: 1 };
  return arr.slice(0, 12).map(function (p) {
    let type = String((p && p.type) || 'other').toLowerCase();
    if (!kinds[type]) type = 'other';
    const account = safeStr((p && p.account) || p && p.handle, 120);
    let url = safeStr((p && p.url), 300);
    if (url && !/^https?:\/\//i.test(url)) url = '';
    return { type: type, account: account, url: url };
  }).filter(function (p) { return p.account || p.url; });
}

// ——— 扫码登录（qr）：sid 放二维码，poll 为电脑端轮询凭证 ———
const QR_PREFIX = 'qr:';
const QR_TTL = 5 * 60; // 二维码 5 分钟有效
function qrRandomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function qrMe(request, env) {
  const me = await pwdMe(request, env);
  if (me) return me;
  // 兼容旧后端会话（GitHub 登录用户）：转发 Cookie 校验
  try {
    const cookie = await authoritativeLegacyCookie(request, env);
    const res = await fetch(BACKEND + '/api/me', { headers: cookie ? { 'Cookie': cookie } : {}, redirect: 'manual' });
    if (res.ok) { const d = await res.json(); if (d && d.login) return d; }
  } catch (e) {}
  return null;
}
function qrLoginCookie(token) {
  return PWD_COOKIE + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=' + (30 * 86400);
}

// ——— 站点级防火墙 / 安全响应头 ———
// Cloudflare 账号 token 没有 zone/rulesets 权限，WAF 无法用 API 配置；
// 这里在 Worker 统一出口做最小防线：拦配置/扫描路径 + 统一安全头。
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Permissions-Policy': 'geolocation=(), microphone=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self' https: data:; media-src 'self' https: blob:; connect-src 'self'; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests"
};
const FIREWALL_BLOCKED = new Set([
  '/wrangler.toml', '/wrangler.json', '/wrangler.jsonc', '/.assetsignore',
  '/.dev.vars', '/.env', '/.env.local', '/.env.production'
]);
const FIREWALL_PROBE = [
  '/wp-login', '/wp-admin', '/xmlrpc.php', '/phpmyadmin',
  '/.git/', '/.aws/', '/.ssh/', '/.htpasswd', '/.htaccess', '/.DS_Store'
];
function isFirewallBlocked(pathname) {
  const p = String(pathname || '').toLowerCase();
  if (FIREWALL_BLOCKED.has(p)) return true;
  for (const probe of FIREWALL_PROBE) if (p.indexOf(probe) >= 0) return true;
  return /\.(php|sql|bak|old|swp)$/.test(p);
}
function applySecurityHeaders(res) {
  try {
    // ASSETS.fetch 返回的 Headers 是 immutable，直接 set 会抛错并被吞掉；
    // 必须复制成可变 Headers，再用同一 body/status 重建 Response。
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      if (!h.has(k)) h.set(k, v);
    }
    if (res.status === 204 || res.status === 304) {
      return new Response(null, { status: res.status, statusText: res.statusText, headers: h });
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  } catch (e) {
    return res;
  }
}

// ===== 邮件订阅 / 退订 / 手动群发（原生实现）=====
// 名单存 USER_PREFS KV 的 subscribers（数组）；退订链接带 HMAC 签名，防冒名退订。
// 发信走 cloudflare:sockets → smtp.163.com:465（implicit TLS），凭据取 Pages secrets。
const SUBS_KEY = 'subscribers';
const MAIL_SITE = 'https://mc-creator-jerry-webpage.pages.dev';

async function unsubSig(email, env) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(requireSecret(env, 'UNSUB_SECRET')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(email).trim().toLowerCase()));
  return b64url(new Uint8Array(sig));
}
async function buildUnsubLink(email, env) {
  return MAIL_SITE + '/api/subscribe?unsub=' + encodeURIComponent(email) + '&sig=' + encodeURIComponent(await unsubSig(email, env));
}
// 订阅确认链接：与退订签名域分隔（confirm: 前缀），避免两类链接互用。
async function subConfirmSig(email, exp, env) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(requireSecret(env, 'UNSUB_SECRET')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode('confirm:' + String(email).trim().toLowerCase() + ':' + exp));
  return b64url(new Uint8Array(sig));
}
async function buildSubConfirmLink(email, env) {
  const exp = Math.floor(Date.now() / 1000) + 24 * 3600;
  return MAIL_SITE + '/api/subscribe?confirm=' + encodeURIComponent(email) + '&exp=' + exp +
    '&sig=' + encodeURIComponent(await subConfirmSig(email, exp, env));
}
function sigEqual(a, b) {
  const x = String(a || ''), y = String(b || '');
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
async function getSubs(env) {
  const v = await env.USER_PREFS.get(SUBS_KEY, 'json');
  return Array.isArray(v) ? v : [];
}
async function addSub(env, email) {
  const list = await getSubs(env);
  const e = String(email).trim().toLowerCase();
  if (list.indexOf(e) !== -1) return { list, already: true };
  list.push(e);
  await env.USER_PREFS.put(SUBS_KEY, JSON.stringify(list));
  return { list, already: false };
}
async function removeSub(env, email) {
  const list = await getSubs(env);
  const e = String(email).trim().toLowerCase();
  const next = list.filter((x) => String(x).toLowerCase() !== e);
  if (next.length !== list.length) await env.USER_PREFS.put(SUBS_KEY, JSON.stringify(next));
  return next;
}

// SMTP 响应读取：读到以期望码开头的行即返回；超时抛错。
async function smtpRead(reader, waitMs) {
  const timer = new Promise((_, rej) => setTimeout(() => rej(new Error('smtp-timeout')), waitMs || 12000));
  let buf = '';
  while (true) {
    const part = await Promise.race([reader.read(), timer]);
    if (part.done) throw new Error('smtp-closed');
    buf += new TextDecoder().decode(part.value || new Uint8Array());
    const lines = buf.split(/\r?\n/);
    // 多行响应中间行形如 "250-..."，最后一行形如 "250 ..."。取最后一条完整行判断码。
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^[1-5]\d\d[ -]/.test(line)) {
        const isLast = /^[1-5]\d\d /.test(line);
        if (isLast) return { code: Number(line.slice(0, 3)), text: buf.trim() };
      }
    }
    if (buf.length > 65536) throw new Error('smtp-buf-overflow');
  }
}
async function smtpCmd(socket, writer, reader, line, expectCode) {
  await writer.write(new TextEncoder().encode(line + '\r\n'));
  const r = await smtpRead(reader);
  if (expectCode && r.code !== expectCode) throw new Error('smtp-code ' + r.code + ' for ' + line.slice(0, 20) + ': ' + r.text.slice(0, 120));
  return r;
}
function b64(s) { return btoa(unescape(encodeURIComponent(s))); }

// 发一封邮件：逐封串行调用。返回 {ok:true} 或 {ok:false,error}。
async function sendOneMail(env, to, subject, text) {
  let socket;
  try {
    socket = connect({ hostname: 'smtp.163.com', port: 465 }, { secureTransport: 'on' });
    const writer = socket.writable.getWriter();
    const reader = socket.readable.getReader();
    await smtpRead(reader);                              // 220 greeting
    await smtpCmd(socket, writer, reader, 'EHLO mailbytes.local', 250);
    const user = env.SMTP_USER || '';
    const pass = env.SMTP_PASS || '';
    await smtpCmd(socket, writer, reader, 'AUTH LOGIN', 334);
    await smtpCmd(socket, writer, reader, b64(user), 334);
    await smtpCmd(socket, writer, reader, b64(pass), 235);
    const from = env.SMTP_FROM || user;
    const fromName = env.SMTP_FROM_NAME || 'Jerry';
    await smtpCmd(socket, writer, reader, 'MAIL FROM:<' + from + '>', 250);
    await smtpCmd(socket, writer, reader, 'RCPT TO:<' + to + '>', 250);
    await smtpCmd(socket, writer, reader, 'DATA', 354);
    // 邮件头做 UTF-8 base64 编码，避免中文主题乱码；正文 quoted-printable 太复杂，直接 UTF-8。
    const head =
      'From: =?UTF-8?B?' + b64(fromName) + '?= <' + from + '>\r\n' +
      'To: ' + to + '\r\n' +
      'Subject: =?UTF-8?B?' + b64(subject) + '?=\r\n' +
      'MIME-Version: 1.0\r\n' +
      'Content-Type: text/plain; charset=UTF-8\r\n' +
      'Content-Transfer-Encoding: 8bit\r\n' +
      '\r\n';
    let body = String(text || '').replace(/\r?\n/g, '\r\n');
    // 点填充：正文里单独一行的 "." 要写成 ".."
    body = body.replace(/(^|\r\n)\.(\r\n|$)/g, '$1..$2');
    const msg = head + body + '\r\n.\r\n';
    await writer.write(new TextEncoder().encode(msg));
    const r = await smtpRead(reader);                    // 250 queued
    if (r.code !== 250) throw new Error('smtp-send-code ' + r.code);
    try { await smtpCmd(socket, writer, reader, 'QUIT', 221); } catch (e) {}
    try { writer.close(); } catch (e) {}
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  } finally {
    try { socket && socket.close(); } catch (e) {}
  }
}

function mailPage(title, heading, msg) {
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>' + title + '</title>' +
    '<body style="font-family:system-ui,sans-serif;max-width:480px;margin:80px auto;padding:0 20px;text-align:center;color:#1c2733">' +
    '<h2 style="color:#0078d4">' + heading + '</h2><p>' + msg + '</p>' +
    '<p><a href="/" style="color:#0078d4">返回首页</a></p></body>',
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }
  );
}

async function handleMail(request, env, url, origin) {
  const isSub = url.pathname.replace(/\/$/, '') === '/api/subscribe';
  const params = url.searchParams;

  // ——— 订阅确认（GET /api/subscribe?confirm=&exp=&sig=）———
  if (request.method === 'GET' && isSub && params.has('confirm')) {
    const email = String(params.get('confirm') || '').trim().toLowerCase();
    const exp = Number(params.get('exp') || 0);
    const sig = params.get('sig') || '';
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 120 &&
      exp > Math.floor(Date.now() / 1000) && exp <= Math.floor(Date.now() / 1000) + 24 * 3600 + 60 &&
      sigEqual(sig, await subConfirmSig(email, exp, env));
    if (!valid) {
      return mailPage('链接无效', '链接无效', '订阅确认链接无效或已过期（24 小时），请重新在订阅页提交。');
    }
    await addSub(env, email);
    return mailPage('订阅成功', '订阅成功', '邮箱 ' + email + ' 已确认加入订阅名单。可随时通过邮件内的退订链接取消。');
  }

  // ——— 退订（GET /api/subscribe?unsub=&sig=）———
  if (request.method === 'GET' && isSub) {
    const email = params.get('unsub');
    if (!email) return jsonWithCors({ error: 'missing_email' }, origin, 400);
    const sig = params.get('sig') || '';
    const expected = await unsubSig(email, env);
    if (!sigEqual(sig, expected)) {
      return mailPage('链接无效', '链接无效', '退订链接缺失或签名不正确，请从邮件内的原始链接进入。');
    }
    await removeSub(env, email);
    return mailPage('已取消订阅', '已取消订阅', '邮箱 ' + email + ' 已从订阅列表移除。');
  }

  // ——— 订阅（POST /api/subscribe 或 /api/mail-broadcast action=subscribe）———
  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const action = body.action || (isSub ? 'subscribe' : '');
    const email = String(body.email || '').trim().toLowerCase();

    if (action === 'subscribe') {
      const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 120;
      if (!ok) return jsonWithCors({ error: 'bad_email' }, origin, 400);
      const list = await getSubs(env);
      if (list.indexOf(email) !== -1) {
        return jsonWithCors({ ok: true, already: true, count: list.length }, origin, 200);
      }
      // 双重确认：只有邮箱主人点开确认链接才写入 subscribers，杜绝替他人订阅造成邮件轰炸。
      const ip = String(request.headers.get('CF-Connecting-IP') || (request.headers.get('x-forwarded-for') || '').split(',')[0] || 'unknown').trim();
      const rl = await workerRateLimit(env, 'sub:' + ip + ':' + email, 3, 3600);
      if (!rl.ok) return jsonWithCors({ error: 'rate_limited' }, origin, 429);
      const rl2 = await workerRateLimit(env, 'subip:' + ip, 20, 3600);
      if (!rl2.ok) return jsonWithCors({ error: 'rate_limited' }, origin, 429);
      const link = await buildSubConfirmLink(email, env);
      const r = await sendOneMail(env, email, "确认订阅 Jerry's webpage 更新",
        '请点击下面的链接完成订阅确认（24 小时内有效）：\r\n' + link + '\r\n\r\n' +
        '如果不是你本人提交的订阅请求，直接忽略这封邮件即可，不会把你加入名单。');
      if (!r.ok) return jsonWithCors({ error: 'mail_failed' }, origin, 502);
      return jsonWithCors({ ok: true, pending: true }, origin, 200);
    }

    // ——— 群发/list：仅 Admin ———
    const me = await pwdMe(request, env);
    if (!me || !me.isAdmin) return jsonWithCors({ error: 'forbidden' }, origin, 403);

    if (action === 'list') {
      const list = await getSubs(env);
      return jsonWithCors({ ok: true, count: list.length }, origin, 200);
    }

    if (action === 'send') {
      const subject = String(body.subject || '').trim();
      const text = String(body.text || '').trim();
      if (!subject || !text) return jsonWithCors({ error: 'missing_content' }, origin, 400);
      const list = await getSubs(env);
      if (!list.length) return jsonWithCors({ ok: true, sent: 0, failed: [] }, origin, 200);
      const failed = [];
      let sent = 0;
      // 逐封串行，绝不并发 / BCC —— 避免暴露他人邮箱，也规避 Workers 并发与 163 频控。
      for (const to of list) {
        const link = await buildUnsubLink(to, env);
        const bodyText = text + '\r\n\r\n———\r\n如不再接收此类邮件，请退订：' + link;
        const r = await sendOneMail(env, to, subject, bodyText);
        if (r.ok) sent++; else failed.push({ email: to, error: r.error });
      }
      return jsonWithCors({ ok: true, sent, failed }, origin, 200);
    }

    return jsonWithCors({ error: 'unknown_action' }, origin, 400);
  }

  return jsonWithCors({ error: 'method_not_allowed' }, origin, 405);
}

// ===== 新用户引导 /new：站内名字唯一 + 完成标记 =====
// 身份只认服务端会话；site 只允许本站与联系站，代理层固定传值，不信前端任意指定。
const ONBOARD_SITES = new Set(['xiaolan', 'contact']);
async function handleOnboarding(request, env, url, login, site) {
  const MAX = 16;
  const VALID = /^[\u4e00-\u9fa5A-Za-z0-9_ ]+$/;
  const j = (d, s) => new Response(JSON.stringify(d), {
    status: s || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
  const k = 'onboarding:' + site + ':';
  const path = url.pathname.replace(/^\/api\/onboarding\/?/, '').replace(/\/$/, '');
  if (path === 'state') {
    if (!login) return j({ ok: true, done: false, login: '', name: '', needLogin: true });
    const done = !!(await env.USER_PREFS.get(k + 'done:' + login));
    const name = (await env.USER_PREFS.get(k + 'name:' + login)) || '';
    return j({ ok: true, done: done, login: login, name: name });
  }
  if (!login) return j({ error: 'unauthorized' }, 401);
  let owners = {};
  try { owners = (await env.USER_PREFS.get(k + 'owners', 'json')) || {}; } catch (e) {}
  if (path === 'check' && request.method === 'GET') {
    const n = (url.searchParams.get('name') || '').trim();
    if (n.length < 2 || n.length > MAX || !VALID.test(n)) return j({ error: 'invalid' });
    const holder = owners[n.toLowerCase()];
    if (holder && holder !== login) return j({ error: 'taken' });
    return j({ ok: true });
  }
  if (path === 'name' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const n = String(body.name || '').trim();
    if (n.length < 2 || n.length > MAX || !VALID.test(n)) return j({ error: 'invalid' });
    const holder = owners[n.toLowerCase()];
    if (holder && holder !== login) return j({ error: 'taken' });
    const old = (await env.USER_PREFS.get(k + 'name:' + login)) || '';
    if (old && old.toLowerCase() !== n.toLowerCase()) delete owners[old.toLowerCase()];
    owners[n.toLowerCase()] = login;
    await env.USER_PREFS.put(k + 'name:' + login, n);
    await env.USER_PREFS.put(k + 'owners', JSON.stringify(owners));
    return j({ ok: true, name: n });
  }
  if (path === 'done' && request.method === 'POST') {
    await env.USER_PREFS.put(k + 'done:' + login, '1');
    return j({ ok: true });
  }
  return j({ error: 'not_found' }, 404);
}

// ===== 页面布局编辑 /api/page-edit（站主「更改当前页面布局」）=====
// 背景：旧 Functions（不可变部署 79137f8d）用自有会话鉴权，不认新 Worker 签发的
// xl_pwd_session JWT，导致用新登录方式的站主保存布局全部 401 → 刷新后回退。
// 这里在 Worker 原生实现，鉴权用 qrMe()（新 JWT + 旧后端会话都兼容），数据直接
// 落在 USER_PREFS KV 的 pageedit:<path> / pageedit:draft:<path> 键，读写一致。
const PAGEEDIT_PREFIX = 'pageedit:';
const PAGEEDIT_DRAFT_PREFIX = 'pageedit:draft:';
function normalizePagePath(raw) {
  var p = String(raw || '');
  try { var u = new URL(p, 'https://page.local'); p = u.pathname; } catch (e) {}
  if (!p) p = '/';
  // 与旧后端一致：首页存 pageedit:/（不是 /index.html）
  if (p === '/index.html') p = '/';
  return p;
}
function pageEditJson(d, s) {
  return new Response(JSON.stringify(d), {
    status: s || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}
async function handlePageEdit(request, env, url) {
  const method = request.method;
  const isDraft = url.searchParams.get('draft') === '1';
  const path = normalizePagePath(url.searchParams.get('path'));
  const key = (isDraft ? PAGEEDIT_DRAFT_PREFIX : PAGEEDIT_PREFIX) + path;

  // GET 公开可读（与旧后端一致，匿名也能读已保存布局）
  if (method === 'GET' || method === 'HEAD') {
    var data = null;
    try { data = await env.USER_PREFS.get(key, 'json'); } catch (e) {}
    if (!data || typeof data !== 'object') data = { edits: {}, blocks: [] };
    if (!data.edits || typeof data.edits !== 'object') data.edits = {};
    if (!Array.isArray(data.blocks)) data.blocks = [];
    return pageEditJson(data);
  }

  // 写操作：仅站主（新 JWT 或旧会话均可）
  const me = await qrMe(request, env);
  const who = (me && (me.login || me.email) || '').toLowerCase();
  const isOwner = !!(me && (me.isAdmin || OWNER_LOGINS.has(who)));
  if (!isOwner) return pageEditJson({ error: 'unauthorized' }, 401);

  if (method === 'DELETE') {
    // 只删草稿键；正式内容不提供删除（与旧后端一致）
    if (isDraft) await env.USER_PREFS.delete(key);
    return pageEditJson({ ok: true });
  }

  if (method === 'POST') {
    var body = await request.json().catch(function () { return {}; });
    var bpath = normalizePagePath(body.path || path);
    var bkey = (body.draft ? PAGEEDIT_DRAFT_PREFIX : PAGEEDIT_PREFIX) + bpath;
    var edits = (body.edits && typeof body.edits === 'object') ? body.edits : {};
    var blocks = Array.isArray(body.blocks) ? body.blocks : [];
    var payload = { edits: edits, blocks: blocks, ts: Date.now() };
    await env.USER_PREFS.put(bkey, JSON.stringify(payload));
    return pageEditJson({ ok: true });
  }

  return pageEditJson({ error: 'method_not_allowed' }, 405);
}

// ===== 个人资料保存 /api/profile (POST) =====
// 旧后端 WAF/会话不认新 JWT 导致 401；这里本地化写 KV，键与旧后端一致：profile:<login>
// GET 仍走旧后端的公开 /api/profile?user=（工作正常），仅在无参 GET 时于下方重写 user。
const FORBIDDEN_WORDS = ['色情', '赌博', '诈骗', '政冶', '敏感词']; // 与旧后端最小化对齐；前端已有校验
async function handleProfileWrite(request, env) {
  const me = await qrMe(request, env);
  const login = String((me && (me.login || me.email)) || '');
  if (!login) return jsonWithCors({ error: 'unauthorized' }, '', 401);
  const body = await request.json().catch(function () { return {}; });
  const key = 'profile:' + login;
  let cur = {};
  try { cur = await env.USER_PREFS.get(key, 'json') || {}; } catch (e) {}
  // 只接受已知字段，防止越权写 verify/uid 等
  const patch = {
    name: String(body.name != null ? body.name : (cur.name || '')).slice(0, 40),
    about: String(body.about != null ? body.about : (cur.about || '')).slice(0, 5000),
    skills: Array.isArray(body.skills) ? body.skills.map(function (s) { return String(s).slice(0, 60); }).slice(0, 40) : (cur.skills || []),
    links: Array.isArray(body.links) ? body.links.filter(function (l) { return l && l.url; }).map(function (l) {
      return { label: String(l.label || '').slice(0, 40), url: String(l.url).slice(0, 500) };
    }).slice(0, 40) : (cur.links || []),
    themeColor: String(body.themeColor != null ? body.themeColor : (cur.themeColor || '')).slice(0, 40),
    themeId: String(body.themeId != null ? body.themeId : (cur.themeId || '')).slice(0, 40),
    bannerMode: String(body.bannerMode != null ? body.bannerMode : (cur.bannerMode || '')).slice(0, 40),
    ghAvatar: !!body.ghAvatar,
    updated: Date.now()
  };
  if (body.ghAvatar === false && body.avatar != null) patch.avatar = String(body.avatar).slice(0, 1000);
  else if (cur.avatar) patch.avatar = cur.avatar;
  for (const w of FORBIDDEN_WORDS) {
    const hay = patch.about + ' ' + patch.name + ' ' + patch.skills.join(' ') + ' ' + patch.links.map(function (l) { return l.label + ' ' + l.url; }).join(' ');
    if (hay.indexOf(w) !== -1) return jsonWithCors({ error: 'forbidden', word: w }, '', 400);
  }
  await env.USER_PREFS.put(key, JSON.stringify(patch));
  return jsonWithCors({ ok: true }, '');
}

// ===== 账号状态 /api/account/status (GET) =====
// 旧后端会话不认新 JWT → 401；Worker 用 KV 里的 acct + oauth linkmap 本地构造。
async function handleAccountStatus(request, env) {
  const me = await qrMe(request, env);
  if (!me || !(me.login || me.email)) return jsonWithCors({ error: 'unauthorized' }, '', 401);
  const login = String(me.login || me.email);
  const acct = await findAccount(env, login);
  const map = await env.USER_PREFS.get('oauth:linkmap:' + login, 'json') || {};
  const d = {
    login: login,
    email: (acct && acct.email) || me.email || '',
    email_verified: !!(acct && acct.email_verified),
    github_linked: !!(acct && (acct.gh_id || acct.gh_login)) || !!(me && me.provider === 'github'),
    github_login: (acct && acct.gh_login) || '',
    google_linked: !!map.google, google_email: map.google_email || '',
    ms_linked: !!map.ms, ms_email: map.ms_email || '',
    locked: !!(acct && acct.locked)
  };
  return jsonWithCors(d, '');
}

async function handleFetch(request, env) {
    const url = new URL(request.url);
    // ——— 邮件订阅 / 退订 / 手动群发：本 Worker 原生处理，不再代理旧后端 ———
    // 名单存 USER_PREFS KV 的 subscribers（数组）；退订链接带 HMAC 签名，杜绝替别人退订。
    if (url.pathname === '/api/subscribe' || url.pathname === '/api/subscribe/' ||
        url.pathname === '/api/mail-broadcast' || url.pathname === '/api/mail-broadcast/') {
      var mo = request.headers.get('Origin') || '';
      return applySecurityHeaders(await handleMail(request, env, url, mo));
    }
    // Google Search Console HTML 验证文件：Pages 会把 /xxx.html 308 到无扩展名路径，
    // 这里直接原样返回，确保 Google 抓取精确 URL 时拿到 200。
    if ((request.method === 'GET' || request.method === 'HEAD') && /^\/google[a-z0-9]+\.html$/.test(url.pathname)) {
      const body = 'google-site-verification: ' + url.pathname.slice(1);
      return new Response(request.method === 'HEAD' ? null : body, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate' }
      });
    }
    // 双向好友：本 Worker 原生处理（不与旧后端 Functions 冲突，后者无 /api/friend 路由）。
    if (url.pathname === '/api/friend' || url.pathname === '/api/friend/') {
      var fme = await pwdMe(request, env);
      return applySecurityHeaders(await handleFriend(request, env, url, fme, request.headers.get('Origin') || ''));
    }
    // 页面布局编辑：原生实现（旧后端不认新 JWT，详见 handlePageEdit 注释）
    if (url.pathname === '/api/page-edit') {
      return applySecurityHeaders(await handlePageEdit(request, env, url));
    }
    // 个人资料保存：原生写 KV（GET 仍走旧后端公开接口）
    if (url.pathname === '/api/profile' && request.method === 'POST') {
      return applySecurityHeaders(await handleProfileWrite(request, env));
    }
    // 账号状态：原生构造（旧后端会话不认新 JWT）
    if (url.pathname === '/api/account/status' && request.method === 'GET') {
      return applySecurityHeaders(await handleAccountStatus(request, env));
    }
    // 个人资料无参 GET（看自己主页）：旧后端要求其自有会话，新 JWT 会 401。
    // 重写为公开接口 ?user=<login>，命中旧后端的公开资料读取（原样数据，含 exists/avatar）。
    if (url.pathname === '/api/profile' && request.method === 'GET' && !url.searchParams.get('user')) {
      var pme = await qrMe(request, env);
      if (pme && (pme.login || pme.email)) {
        url.searchParams.set('user', String(pme.login || pme.email));
      }
    }
    // feed.xml 走本地静态文件（已更新为 jerrynews 入口），不再代理旧后端的旧新闻链接。
    const proxy = PROXY_PREFIXES.some((p) => url.pathname.startsWith(p));
    const requestOrigin = request.headers.get('Origin') || '';
    const isContact = requestOrigin === CONTACT_ORIGIN;
    const oauthState = url.searchParams.get('state') || '';
    const isContactFlow = isContact || (url.pathname === '/api/callback' && oauthState.indexOf('jc_') === 0);

    // 密码登录：跨站登录入口（联系站/书栈/音乐/茶馆/片屿）需要带凭证的 CORS。
    const LOGIN_ORIGINS = [
      CONTACT_ORIGIN, 'https://jerrybookstation.pages.dev', 'https://jerrymusic.pages.dev',
      'https://jerryteahouse.pages.dev', 'https://jerrypianyu.pages.dev', 'https://jerrynews.pages.dev'
    ];
    const loginOrigin = LOGIN_ORIGINS.indexOf(requestOrigin) !== -1 ? requestOrigin : '';

    // ——— OAuth2/OIDC（Google + Microsoft） ———
    if (url.pathname === '/api/oauth/providers' && request.method === 'GET') {
      const list = Object.keys(OAUTH_DEF).filter(function (p) { return oauthConfigured(env, p); })
        .map(function (p) { return { id: p, name: OAUTH_DEF[p].name }; });
      return jsonWithCors({ ok: true, providers: list }, allowedCorsOrigin(requestOrigin));
    }
    var oauthMatch = url.pathname.match(/^\/api\/oauth\/(google|ms)\/(start|callback)$/);
    if (oauthMatch) {
      const provider = oauthMatch[1];
      const action = oauthMatch[2];
      const d = OAUTH_DEF[provider];
      const redirectUri = url.origin + '/api/oauth/' + provider + '/callback';
      if (action === 'start') {
        if (!oauthConfigured(env, provider)) return new Response('This sign-in provider is not configured.', { status: 503 });
        const state = oauthRandom();
        const wantsLink = url.searchParams.get('link') === '1';
        const linkMe = wantsLink ? await pwdMe(request, env) : null;
        await env.USER_PREFS.put('oauth:state:' + state,
          JSON.stringify({
            ts: Date.now(),
            next: oauthSafeNext(url.searchParams.get('next')),
            link: wantsLink && !!(linkMe && linkMe.login),
            login: linkMe ? linkMe.login : ''
          }),
          { expirationTtl: 600 });
        const params = new URLSearchParams({
          client_id: env[d.idKey], redirect_uri: redirectUri, response_type: 'code',
          scope: d.scope, state: state, prompt: 'select_account'
        });
        return oauthRedirect(d.auth + '?' + params.toString(), [oauthStateCookie(state)]);
      }
      // callback
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      if (!code || !state) return oauthRedirect('/?oauth=bad_params', [oauthClearStateCookie()]);
      const cookies = request.headers.get('cookie') || '';
      const sm = cookies.match(/(?:^|;\s*)xl_oauth_state=([^;]+)/);
      if (!sm || decodeURIComponent(sm[1]) !== state) return oauthRedirect('/?oauth=bad_state', [oauthClearStateCookie()]);
      let rec = null;
      try { rec = await env.USER_PREFS.get('oauth:state:' + state, 'json'); } catch (e) {}
      if (!rec) return oauthRedirect('/?oauth=bad_state', [oauthClearStateCookie()]);
      try { await env.USER_PREFS.delete('oauth:state:' + state); } catch (e) {}
      let token = null;
      try {
        const tr = await fetch(d.token, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body: new URLSearchParams({
            code: code, client_id: env[d.idKey], client_secret: env[d.secretKey],
            redirect_uri: redirectUri, grant_type: 'authorization_code'
          }).toString()
        });
        if (tr.ok) token = await tr.json();
      } catch (e) {}
      if (!token || !token.access_token) return oauthRedirect('/?oauth=token_failed', [oauthClearStateCookie()]);
      let info = null;
      try {
        const ir = await fetch(d.userinfo, { headers: { authorization: 'Bearer ' + token.access_token, accept: 'application/json' } });
        if (ir.ok) info = await ir.json();
      } catch (e) {}
      if (!info) return oauthRedirect('/?oauth=userinfo_failed', [oauthClearStateCookie()]);
      const extId = String(info.sub || info.id || '');
      if (!extId) return oauthRedirect('/?oauth=no_sub', [oauthClearStateCookie()]);
      const login = String(info.email || info.preferred_username || (d.prefix + extId.slice(-12))).toLowerCase();
      const profile = {
        sub: d.prefix + extId, provider: provider, login: login,
        name: String(info.name || info.given_name || info.email || 'User'),
        avatar_url: String(info.picture || ''), email: String(info.email || ''),
        uid: d.prefix === 'google:' ? 'G' + extId.slice(0, 10) : 'M' + extId.slice(0, 10)
      };
      // 「链接更多登陆方式」：已登录用户走 link=1 时，只记录绑定关系，不签发新会话。
      if (rec.link && rec.login) {
        const mapKey = 'oauth:linkmap:' + rec.login;
        const map = await env.USER_PREFS.get(mapKey, 'json') || {};
        map[provider] = d.prefix + extId;
        map[provider + '_email'] = String(info.email || '');
        await env.USER_PREFS.put(mapKey, JSON.stringify(map));
        const sep = rec.next.indexOf('?') >= 0 ? '&' : '?';
        return oauthRedirect(oauthSafeNext(rec.next) + sep + 'linked=' + encodeURIComponent(provider), [oauthClearStateCookie()]);
      }
      const jwt = await signJwt({ login: login, extProfile: profile, iat: Date.now(), exp: Date.now() + 30 * 86400000 }, env);
      const cookie = PWD_COOKIE + '=' + encodeURIComponent(jwt) + '; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=' + (30 * 86400);
      return oauthRedirect(oauthSafeNext(rec.next), [cookie, oauthClearStateCookie()]);
    }

// ——— 扫码登录 API ———
    if (url.pathname === '/api/qr/create' && request.method === 'POST') {
      const sid = qrRandomHex(16);
      const poll = qrRandomHex(24);
      await env.USER_PREFS.put(QR_PREFIX + sid, JSON.stringify({ poll: poll, status: 'pending', createdAt: Date.now() }), { expirationTtl: QR_TTL });
      const origin = url.origin;
      const qrUrl = origin + '/qr-login.html?sid=' + sid;
      return jsonWithCors({ ok: true, sid: sid, poll: poll, url: qrUrl }, allowedCorsOrigin(loginOrigin || requestOrigin));
    }

    if (url.pathname === '/api/qr/status' && request.method === 'GET') {
      const sid = String(url.searchParams.get('sid') || '');
      const poll = String(url.searchParams.get('poll') || '');
      if (!sid || !poll) return jsonWithCors({ status: 'invalid' }, allowedCorsOrigin(loginOrigin || requestOrigin), 400);
      const raw = await env.USER_PREFS.get(QR_PREFIX + sid, 'text');
      if (!raw) return jsonWithCors({ status: 'expired' }, allowedCorsOrigin(loginOrigin || requestOrigin));
      let d;
      try { d = JSON.parse(raw); } catch (e) { return jsonWithCors({ status: 'invalid' }, allowedCorsOrigin(loginOrigin || requestOrigin)); }
      if (d.poll !== poll) return jsonWithCors({ status: 'invalid' }, allowedCorsOrigin(loginOrigin || requestOrigin), 403);
      if (d.status === 'pending') {
        if (Date.now() - (d.createdAt || 0) > QR_TTL * 1000) return jsonWithCors({ status: 'expired' }, allowedCorsOrigin(loginOrigin || requestOrigin));
        return jsonWithCors({ status: 'pending' }, allowedCorsOrigin(loginOrigin || requestOrigin));
      }
      if (d.status === 'confirmed' && d.login) {
        await env.USER_PREFS.delete(QR_PREFIX + sid);
        const token = await signJwt({ login: d.login, iat: Date.now(), exp: Date.now() + 30 * 86400000 }, env);
        const me = await buildPwdMe(env, d.login) || { login: d.login, name: d.login, display_name: d.login };
        const r = jsonWithCors({ status: 'ok', user: me }, allowedCorsOrigin(loginOrigin || requestOrigin));
        r.headers.append('set-cookie', qrLoginCookie(token));
        return r;
      }
      return jsonWithCors({ status: 'expired' }, allowedCorsOrigin(loginOrigin || requestOrigin));
    }

    if (url.pathname === '/api/qr/confirm' && request.method === 'POST') {
      const allowOrigin = allowedCorsOrigin(loginOrigin || requestOrigin);
      const me = await qrMe(request, env);
      if (!me || !me.login) return jsonWithCors({ error: '请先登录小蓝页后再确认', needLogin: true }, allowOrigin, 401);
      let body;
      try { body = await request.json(); } catch (e) { return jsonWithCors({ error: '请求格式错误' }, allowOrigin, 400); }
      const sid = String(body.sid || '');
      if (!sid) return jsonWithCors({ error: '缺少二维码标识' }, allowOrigin, 400);
      const raw = await env.USER_PREFS.get(QR_PREFIX + sid, 'text');
      if (!raw) return jsonWithCors({ error: '二维码已过期' }, allowOrigin, 410);
      let d;
      try { d = JSON.parse(raw); } catch (e) { return jsonWithCors({ error: '二维码无效' }, allowOrigin, 400); }
      if (d.status !== 'pending') return jsonWithCors({ error: '二维码已被使用' }, allowOrigin, 409);
      d.status = 'confirmed'; d.login = me.login; d.confirmedAt = Date.now();
      await env.USER_PREFS.put(QR_PREFIX + sid, JSON.stringify(d), { expirationTtl: QR_TTL });
      return jsonWithCors({ ok: true, login: me.login, name: me.display_name || me.name || me.login }, allowOrigin);
    }


    if (request.method === 'OPTIONS' && (url.pathname === '/api/login/password' || loginOrigin)) {
      return new Response(null, { status: 204, headers: corsHeaders(loginOrigin || CONTACT_ORIGIN) });
    }

    if (url.pathname === '/api/login/password' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch (e) { return jsonWithCors({ error: '请求格式错误' }, loginOrigin, 400); }
      const login = String(body.login || body.email || '').trim();
      const password = String(body.password || '');
      if (!login || !password) return jsonWithCors({ error: '请输入账号和密码' }, loginOrigin, 400);
      const fs = await loginFailState(env, request, login);
      if (fs.until > Date.now()) {
        return jsonWithCors({ error: '失败次数过多，请稍后再试' }, loginOrigin, 429);
      }
      const acct = await findAccount(env, login);
      if (!acct || !acct.pwd_hash || !(await verifyPassword(acct.pwd_hash, password))) {
        const n = fs.count + 1;
        const until = n >= LOGIN_FAIL_MAX ? Date.now() + LOGIN_FAIL_WINDOW : 0;
        try { await env.USER_PREFS.put(fs.key, JSON.stringify({ n: until ? 0 : n, until: until }), { expirationTtl: LOGIN_FAIL_WINDOW / 1000 + 60 }); } catch (e) {}
        return jsonWithCors({ error: '账号或密码错误' }, loginOrigin, 401);
      }
      try { await env.USER_PREFS.delete(fs.key); } catch (e) {}
      await maybeUpgradePwdHash(env, acct, password);
      const who = acct.login || acct.email;
      const token = await signJwt({ login: who, iat: Date.now(), exp: Date.now() + 30 * 86400000 }, env);
      // 固定 SameSite=None：jerrycontact 等跨站页面需要带凭证读取本域 /api/me。
      const cookie = PWD_COOKIE + '=' + encodeURIComponent(token) +
        '; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=' + (30 * 86400);
      const me = await buildPwdMe(env, who);
      const r = jsonWithCors({ ok: true, user: me }, loginOrigin);
      r.headers.append('set-cookie', cookie);
      return r;
    }

    if (url.pathname === '/api/me' && request.method === 'GET') {
      const me = await pwdMe(request, env);
      if (me) return jsonWithCors(me, isContact ? CONTACT_ORIGIN : allowedCorsOrigin(requestOrigin));
    }

    // ——— 认证 API（本 Worker 直接处理，KV 存储 + 会话校验） ———
    if (url.pathname.startsWith('/api/verify/')) {
      const allowOrigin = allowedVerifyOrigins(requestOrigin, isContactFlow);
      const vheaders = allowOrigin ? {
        'access-control-allow-origin': allowOrigin,
        'access-control-allow-credentials': 'true'
      } : {};
      const vjson = function (obj, st) {
        const r = jsonWithCors(obj, allowOrigin, st || 200);
        return r;
      };
      const me = await pwdMe(request, env);
      const login = me && me.login ? String(me.login) : '';

      // 公开角标状态：任何人均可查，只返回状态与角标，不泄露递交的账号明细。
      if (url.pathname === '/api/verify/state' && request.method === 'GET') {
        const who = url.searchParams.get('user') || '';
        const st = await verifyStateOf(env, who);
        const r = vjson({ ok: true, login: st.login, status: st.status, badge: st.badge });
        for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v);
        return r;
      }
      // 我的认证档案 + 权限（需登录）
      if (url.pathname === '/api/verify/me' && request.method === 'GET') {
        if (!login) { const r = vjson({ ok: false, error: '请先登录' }, 401); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        const st = await verifyStateOf(env, login);
        const r = vjson({ ok: true, login: login, uid: (me && me.uid) || '', status: st.status,
          badge: st.badge, application: st.application || null, isAdmin: !!(me && me.isAdmin),
          isReviewer: await isReviewerOf(env, login), reviewers: await verifyReviewers(env) });
        for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v);
        return r;
      }
      // 递交认证申请（需登录）
      if (url.pathname === '/api/verify/apply' && request.method === 'POST') {
        if (!login) { const r = vjson({ ok: false, error: '请先登录' }, 401); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        let body = {};
        try { body = await request.json(); } catch (e) {}
        const platforms = cleanPlatforms(body.platforms);
        const reason = safeStr(body.reason, 500);
        if (!platforms.length) { const r = vjson({ ok: false, error: '请至少填写一个其他平台账号' }, 400); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        const exist = await env.USER_PREFS.get(verifyKey(login), 'json');
        if (exist && (exist.status === 'approved' || exist.status === 'pending')) {
          const r = vjson({ ok: false, error: '当前认证状态不可重复递交' }, 409); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r;
        }
        const app = { login: login, uid: (me && me.uid) || '', platforms: platforms, reason: reason,
          status: 'pending', submittedAt: Date.now(), reviewedAt: 0, reviewedBy: '', note: '' };
        await env.USER_PREFS.put(verifyKey(login), JSON.stringify(app));
        const r = vjson({ ok: true, status: 'pending', application: app });
        for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v);
        return r;
      }
      // 审核列表（审核员/管理员）
      if (url.pathname === '/api/verify/list' && request.method === 'GET') {
        if (!login || !(await isReviewerOf(env, login))) { const r = vjson({ ok: false, error: '无审核权限' }, 403); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        const out = [];
        let cursor;
        do {
          const page = await env.USER_PREFS.list({ prefix: VERIFY_APP_PREFIX, cursor, limit: 1000 });
          for (const k of page.keys) {
            const a = await env.USER_PREFS.get(k.name, 'json');
            if (a) out.push(a);
          }
          cursor = page.list_complete ? undefined : page.cursor;
        } while (cursor);
        out.sort(function (a, b) { return (b.submittedAt || 0) - (a.submittedAt || 0); });
        const r = vjson({ ok: true, list: out, reviewers: await verifyReviewers(env),
          isAdmin: !!(me && me.isAdmin) });
        for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v);
        return r;
      }
      // 审核通过 / 驳回（审核员或管理员）
      if (url.pathname === '/api/verify/review' && request.method === 'POST') {
        if (!login || !(await isReviewerOf(env, login))) { const r = vjson({ ok: false, error: '无审核权限' }, 403); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        let body = {}; try { body = await request.json(); } catch (e) {}
        const target = String(body.login || '').trim().toLowerCase();
        const action = String(body.action || '');
        if (!target || (action !== 'approve' && action !== 'reject')) { const r = vjson({ ok: false, error: '参数错误' }, 400); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        const app = await env.USER_PREFS.get(verifyKey(target), 'json');
        if (!app) { const r = vjson({ ok: false, error: '申请不存在' }, 404); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        app.status = action === 'approve' ? 'approved' : 'rejected';
        app.reviewedAt = Date.now(); app.reviewedBy = login; app.note = safeStr(body.note, 300);
        await env.USER_PREFS.put(verifyKey(target), JSON.stringify(app));
        const r = vjson({ ok: true, status: app.status, application: app });
        for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v);
        return r;
      }
      // 处罚（蓝A→黄A）/ 恢复（黄A→蓝A）：仅管理员
      if (url.pathname === '/api/verify/punish' && request.method === 'POST') {
        if (!login || !(me && me.isAdmin)) { const r = vjson({ ok: false, error: '仅管理员可操作' }, 403); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        let body = {}; try { body = await request.json(); } catch (e) {}
        const target = String(body.login || '').trim().toLowerCase();
        const restore = body.action === 'restore';
        if (!target) { const r = vjson({ ok: false, error: '参数错误' }, 400); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        let app = await env.USER_PREFS.get(verifyKey(target), 'json');
        if (!app) app = { login: target, uid: '', platforms: [], reason: '', submittedAt: Date.now() };
        app.status = restore ? 'approved' : 'punished';
        app.reviewedAt = Date.now(); app.reviewedBy = login; app.note = safeStr(body.note, 300);
        await env.USER_PREFS.put(verifyKey(target), JSON.stringify(app));
        const r = vjson({ ok: true, status: app.status, application: app });
        for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v);
        return r;
      }
      // 审核员任免（仅管理员）
      if (url.pathname === '/api/verify/reviewer' && request.method === 'POST') {
        if (!login || !(me && me.isAdmin)) { const r = vjson({ ok: false, error: '仅管理员可操作' }, 403); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        let body = {}; try { body = await request.json(); } catch (e) {}
        const target = String(body.login || '').trim().toLowerCase();
        if (!target) { const r = vjson({ ok: false, error: '参数错误' }, 400); for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v); return r; }
        const list = await verifyReviewers(env);
        const idx = list.indexOf(target);
        if (body.action === 'remove') { if (idx !== -1) list.splice(idx, 1); }
        else { if (idx === -1) list.push(target); }
        await env.USER_PREFS.put(VERIFY_REVIEWERS, JSON.stringify(list.slice(0, 60)));
        const r = vjson({ ok: true, reviewers: list });
        for (const [k, v] of Object.entries(vheaders)) r.headers.set(k, v);
        return r;
      }
    }

    // ——— 用户管理（审核员/管理员可见，赋权仅管理员）———
    // GET  /api/users/list -> 列出全部账号 + 权限/认证/UID 状态
    // POST /api/users/role -> { login, action:'addReviewer'|'removeReviewer' } 仅管理员
    if (url.pathname.startsWith('/api/users/')) {
      // 兼容密码/JWT 会话与旧后端（GitHub）会话，两种登录都能进用户管理。
      let me = await pwdMe(request, env);
      if (!me) me = await imMe(request, env);
      const login = me && (me.login || me.email) ? String(me.login || me.email) : '';
      const isAdminUser = !!(me && me.isAdmin) || OWNER_LOGINS.has(login.toLowerCase());
      if (url.pathname === '/api/users/list' && request.method === 'GET') {
        if (!login || !(isAdminUser || (await isReviewerOf(env, login)))) {
          const r = imJson({ ok: false, error: '无权限' }, 403); return r;
        }
        const reviewers = await verifyReviewers(env);
        const out = [];
        let cursor;
        do {
          const page = await env.USER_PREFS.list({ prefix: 'acct:', cursor, limit: 1000 });
          for (const k of page.keys) {
            // 主键是 UUID，映射键是 acct:email:*/acct:gh:*/acct:<uuid>
            if (k.name.indexOf('acct:email:') === 0 || k.name.indexOf('acct:gh:') === 0) continue;
            let a = null;
            try { a = await env.USER_PREFS.get(k.name, 'json'); } catch (e) {}
            if (!a || !a.login) continue;
            const who = String(a.login);
            const lower = who.toLowerCase();
            const seq = Number((await env.USER_PREFS.get('uid:' + who, 'text')) || 0);
            let prof = {};
            try { prof = JSON.parse((await env.USER_PREFS.get('profile:' + who, 'text')) || '{}'); } catch (e) {}
            const vst = await verifyStateOf(env, who);
            const isOwner = OWNER_LOGINS.has(lower);
            out.push({
              login: who,
              name: prof.name || a.display_name || who,
              email: a.email || '',
              uid: UID_OVERRIDES[lower] || (isOwner ? 'A' : 'U') + String(seq || 1).padStart(10, '0'),
              isAdmin: isOwner,
              isReviewer: isOwner || reviewers.indexOf(lower) !== -1,
              verify: vst.status || '',
              badge: vst.badge || null,
              providers: [a.gh_login ? 'github' : '', a.email ? 'email' : ''].filter(Boolean),
              created_at: a.created_at || 0
            });
          }
          cursor = page.list_complete ? undefined : page.cursor;
        } while (cursor);
        out.sort(function (x, y) { return (y.created_at || 0) - (x.created_at || 0); });
        return imJson({ ok: true, users: out, reviewers, isAdmin: isAdminUser });
      }
      if (url.pathname === '/api/users/role' && request.method === 'POST') {
        if (!isAdminUser) { return imJson({ ok: false, error: '仅管理员可操作' }, 403); }
        let body = {}; try { body = await request.json(); } catch (e) {}
        const target = String(body.login || '').trim().toLowerCase();
        const action = String(body.action || '');
        if (!target || (action !== 'addReviewer' && action !== 'removeReviewer')) {
          return imJson({ ok: false, error: '参数错误' }, 400);
        }
        if (OWNER_LOGINS.has(target)) return imJson({ ok: false, error: '站长权限不可修改' }, 400);
        const list = await verifyReviewers(env);
        const idx = list.indexOf(target);
        if (action === 'addReviewer') { if (idx === -1) list.push(target); }
        else { if (idx !== -1) list.splice(idx, 1); }
        await env.USER_PREFS.put(VERIFY_REVIEWERS, JSON.stringify(list.slice(0, 60)));
        return imJson({ ok: true, reviewers: list });
      }
      return imJson({ ok: false, error: 'not_found' }, 404);
    }

    if (url.pathname === '/api/logout') {
      // 清除全部登录态 cookie。无论 GET/POST、是否携带会话，都必须下发 Max-Age=0
      // 删除指令：xl_pwd_session/xl_sid（服务端会话）+ gh_user/gh_uid/gh_token（客户端
      // 登录态，common.js 的 hasLogin()/boot.js 靠它判定，漏删会导致刷新后「又被登录」）。
      const clearLogoutCookies = function (resp) {
        resp.headers.append('set-cookie', PWD_COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0');
        resp.headers.append('set-cookie', 'xl_sid=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0');
        for (const n of ['gh_user', 'gh_uid', 'gh_token', 'gh_oauth_state']) {
          resp.headers.append('set-cookie', n + '=; Path=/; Secure; SameSite=Lax; Max-Age=0');
        }
        return resp;
      };
      // 尽力转发旧后端清除其自有会话，但网络失败不影响本地登出。
      try {
        const upstream = await fetch(new Request(new URL(url.pathname + url.search, BACKEND), request), { redirect: 'manual' });
        const sc = upstream.headers.get('set-cookie');
        if (upstream.status < 400 && sc) {
          const resp0 = jsonWithCors({ ok: true }, isContact ? CONTACT_ORIGIN : allowedCorsOrigin(requestOrigin));
          resp0.headers.append('set-cookie', sc);
          return clearLogoutCookies(resp0);
        }
      } catch (e) {}
      return clearLogoutCookies(jsonWithCors({ ok: true }, isContact ? CONTACT_ORIGIN : allowedCorsOrigin(requestOrigin)));
    }

    if (isContact && request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return new Response(null, { status: 204, headers: corsHeaders(CONTACT_ORIGIN) });
    }

    // 新用户引导 /new：本 Worker 直接处理（USER_PREFS KV + Cookie 校验），不走旧后端代理。
    if (url.pathname.startsWith('/api/onboarding/')) {
      const allowOrigin = isContact ? CONTACT_ORIGIN : allowedCorsOrigin(requestOrigin || url.origin);
      const headers = corsHeaders(allowOrigin);
      const rawSite = (url.searchParams.get('site') || 'xiaolan').toLowerCase();
      const site = ONBOARD_SITES.has(rawSite) ? rawSite : 'xiaolan';
      const me = (await pwdMe(request, env)) || (await imMe(request, env));
      const login = String((me && me.login) || '').toLowerCase();
      const r = await handleOnboarding(request, env, url, login, site);
      for (const [k, v] of Object.entries(headers)) r.headers.set(k, v);
      return r;
    }

    // 站内私信 API：由本 Worker 直接处理（KV 存储 + Cookie 校验），不走旧后端代理。
    if (url.pathname.startsWith('/api/im/')) {
      const allowOrigin = isContact ? CONTACT_ORIGIN : allowedCorsOrigin(requestOrigin || url.origin);
      const headers = corsHeaders(allowOrigin);
      const me = await imMe(request, env);
      if (!me) {
        const r = imJson({ ok: false, error: '请先登录' }, 401);
        for (const [k, v] of Object.entries(headers)) r.headers.set(k, v);
        return r;
      }
      const r = await handleIm(request, env, url, me);
      for (const [k, v] of Object.entries(headers)) r.headers.set(k, v);
      return r;
    }

    // 账号状态已在 handleFetch 前段原生处理（handleAccountStatus）；旧后端会话不认新 JWT 故不再转发。

    if (!proxy) {
      return env.ASSETS.fetch(request);
    }

    // 邮箱验证码防爆破 / 防轰炸（旧后端源码不可见，在代理入口统一兜底）。
    if (request.method === 'POST' && (url.pathname === '/api/email/send' || url.pathname === '/api/email/verify')) {
      const ip = String(request.headers.get('CF-Connecting-IP') || (request.headers.get('x-forwarded-for') || '').split(',')[0] || 'unknown').trim();
      let em = '';
      try { const b = await request.clone().json(); em = String(b.email || '').trim().toLowerCase().slice(0, 120); } catch (e) {}
      const isSend = url.pathname === '/api/email/send';
      const rl = await workerRateLimit(env, (isSend ? 'send' : 'verify') + ':' + ip + ':' + em, isSend ? 1 : 8, isSend ? 60 : 900);
      const allow = isContact ? CONTACT_ORIGIN : loginOrigin;
      if (!rl.ok) {
        const r = jsonWithCors({ error: '操作过于频繁，请 ' + rl.retryAfter + ' 秒后再试' }, allow, 429);
        for (const [k, v] of Object.entries(corsHeaders(allow || CONTACT_ORIGIN))) r.headers.set(k, v);
        return r;
      }
      if (isSend && em) {
        const rl2 = await workerRateLimit(env, 'sendTo:' + em, 5, 3600);
        if (!rl2.ok) {
          const r = jsonWithCors({ error: '该邮箱发送过于频繁，请 ' + rl2.retryAfter + ' 秒后再试' }, allow, 429);
          for (const [k, v] of Object.entries(corsHeaders(allow || CONTACT_ORIGIN))) r.headers.set(k, v);
          return r;
        }
      }
    }

    const target = new URL(url.pathname + url.search, BACKEND);
    const headers = new Headers(request.headers);
    headers.set('X-Forwarded-Host', url.host);
    headers.set('X-Forwarded-Proto', url.protocol.slice(0, -1));
    // 剥离客户端自带的旧后端身份 Cookie，只放行服务端可验证的权威身份。
    try {
      const safeCookie = await authoritativeLegacyCookie(request, env);
      if (safeCookie) headers.set('Cookie', safeCookie); else headers.delete('Cookie');
    } catch (e) {}

    const init = { method: request.method, headers, redirect: 'manual' };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = request.body;
    }

    let res;
    try {
      res = await fetch(target.toString(), init);
    } catch (e) {
      const err = new Response('Backend unavailable', { status: 502 });
      if (isContact) {
        for (const [k, v] of Object.entries(corsHeaders(CONTACT_ORIGIN))) err.headers.set(k, v);
      }
      return err;
    }

    const outHeaders = new Headers(res.headers);
    const location = outHeaders.get('location');
    if (location && location.startsWith(BACKEND_ORIGIN)) {
      outHeaders.set('location', location.replace(BACKEND_ORIGIN, url.origin));
    }

    // Cookies issued by the immutable deployment would otherwise be host-only
    // for that deployment URL and never reach the live domain.
    if (typeof outHeaders.getAll === 'function') {
      const cookies = outHeaders.getAll('set-cookie');
      if (cookies.length) {
        const backendHost = new URL(BACKEND).host;
        outHeaders.delete('set-cookie');
        for (const cookie of cookies) {
          let rewritten = cookie.split('Domain=' + backendHost).join('Domain=' + url.host);
          if (!/;\s*Domain=/i.test(rewritten)) {
            rewritten += '; Domain=' + url.host;
          }
          // Cross-site /api/me from jerrycontact needs SameSite=None cookies.
          if (isContactFlow) {
            rewritten = rewritten.replace(/;\s*SameSite=Lax/i, '; SameSite=None');
            if (!/;\s*Secure/i.test(rewritten)) rewritten += '; Secure';
          }
          outHeaders.append('set-cookie', rewritten);
        }
      }
    }

    // GitHub OAuth started by jerrycontact: after the immutable backend has
    // exchanged the code and issued auth cookies, send the browser home.
    if (url.pathname === '/api/callback' && oauthState.indexOf('jc_') === 0) {
      const ok = res.ok || (res.status >= 300 && res.status < 400);
      if (ok) {
        outHeaders.set('location', CONTACT_ORIGIN + '/?oauth=github&state=' + encodeURIComponent(oauthState));
        outHeaders.set('cache-control', 'no-store');
        return new Response(null, { status: 302, headers: outHeaders });
      }
    }

    if (isContact) {
      for (const [k, v] of Object.entries(corsHeaders(CONTACT_ORIGIN))) outHeaders.set(k, v);
    } else if (loginOrigin && CORS_ALLOW.indexOf(loginOrigin) !== -1) {
      // 跨站登录来源（书栈/音乐/茶馆/片屿/jerrynews）经代理转发的 API
      // （如 email/send、email/verify）必须回带 CORS，否则前端 fetch 被拦。
      for (const [k, v] of Object.entries(corsHeaders(loginOrigin))) outHeaders.set(k, v);
    }

    // 产品版本展示层覆盖：旧后端未同步最新版本，按已发布信息覆盖响应。
    if (url.pathname === '/api/product-meta' && res.ok && request.method === 'GET') {
      try {
        const j = await res.json();
        const id = String((j.product && j.product.id) || url.searchParams.get('id') || '').toLowerCase();
        const ov = PRODUCT_OVERRIDES[id];
        if (ov && j.product) {
          j.product.version = ov.version;
          j.product.downloadUrl = ov.downloadUrl;
          const hist = Array.isArray(j.product.history) ? j.product.history : [];
          if (!hist.some(function (h) { return h && h.version === ov.history.version; })) {
            hist.unshift(ov.history);
          }
          j.product.history = hist;
          return new Response(JSON.stringify(j), { status: res.status, headers: outHeaders });
        }
      } catch (e) {
        // 非 JSON：原样返回，不影响产品页。
      }
    }

    // GitHub 会话走旧后端 /api/me：同样要把改名与统一 UID 应用到展示层，
    // 否则只有密码会话看到新名字，GitHub 登录后顶栏仍是注册时的旧名。
    if (url.pathname === '/api/me' && res.ok) {
      try {
        const j = await res.json();
        const who = String(j.login || j.email || '');
        const lower = who.toLowerCase();
        if (who) {
          const raw = await env.USER_PREFS.get('profile:' + who, 'text');
          let prof = {};
          try { prof = JSON.parse(raw || '{}'); } catch (e) {}
          if (prof.name) { j.name = prof.name; j.display_name = prof.name; }
          if (UID_OVERRIDES[lower]) j.uid = UID_OVERRIDES[lower];
          if (OWNER_LOGINS.has(lower)) {
            j.isAdmin = true; j.isReviewer = true; j.role = 'admin';
          }
          j.isReviewer = await isReviewerOf(env, who);
          j.verify = await verifyStateOf(env, who);
        }
        return new Response(JSON.stringify(j), { status: res.status, headers: outHeaders });
      } catch (e) {
        // 非 JSON 或 KV 读取失败：原样返回，不影响登录。
      }
    }

    // UID prefix semantics: A=Admin, U=User, V=Viewer.
    // 展示层统一 Jerry 的两个邮箱账号 UID；旧后端与 KV 的原始序号保持不变。
    if (url.pathname === '/api/profile' && res.ok) {
      let target = (url.searchParams.get('user') || '').toLowerCase();
      // 自己的主页走无参 /api/profile（前端不传 user），此时按当前会话 login 覆盖，
      // 否则会漏掉本人视角，仍显示后端原始 U0000000004。身份只认服务端会话。
      if (!target) {
        try {
          const me = (await pwdMe(request, env)) || (await imMe(request, env));
          if (me && me.login) target = String(me.login).toLowerCase();
        } catch (e) {}
      }
      const uidOverride = UID_OVERRIDES[target];
      try {
        const orig = await res.json();
        if (uidOverride) orig.uid = uidOverride;
        const vst = await verifyStateOf(env, target);
        orig.verify = { status: vst.status, badge: vst.badge, uid: orig.uid || '' };
        return new Response(JSON.stringify(orig), {
          status: res.status,
          headers: outHeaders
        });
      } catch (e) {
        // If the body is not JSON, fall through to the untouched response.
      }
    }

    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: outHeaders
    });
}

export default {
  async fetch(request, env) {
    let url;
    try { url = new URL(request.url); } catch (e) { return applySecurityHeaders(new Response('Bad Request', { status: 400 })); }
    if (isFirewallBlocked(url.pathname)) {
      return applySecurityHeaders(new Response('Not Found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
      }));
    }
    return applySecurityHeaders(await handleFetch(request, env));
  }
};
