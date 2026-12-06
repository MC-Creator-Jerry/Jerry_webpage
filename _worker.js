// Keep the existing Pages Functions API alive after a static-only rebuild.
// API requests are proxied to the last known-good immutable deployment.
const BACKEND = 'https://79137f8d.mc-creator-jerry-webpage.pages.dev';
const BACKEND_ORIGIN = new URL(BACKEND).origin;
const PROXY_PREFIXES = ['/api/', '/img/'];
const CONTACT_ORIGIN = 'https://jerrycontact.pages.dev';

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
async function imMe(request) {
  const cookie = request.headers.get('Cookie') || '';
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
const PWD_COOKIE = 'xl_pwd_session';
const PWD_SECRET = 'jerry-pwd-login-20261204-b7e9c1f4a6d28305e7ab02c9d6f1843a';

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
async function signJwt(payload) {
  const enc = new TextEncoder();
  const head = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', enc.encode(PWD_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(head + '.' + body));
  return head + '.' + body + '.' + b64url(new Uint8Array(sig));
}
async function verifyJwt(token) {
  try {
    const parts = String(token).split('.');
    if (parts.length !== 3) return null;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(PWD_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('HMAC', key, b64urlDecode(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
    if (!ok) return null;
    const d = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    if (!d.login || !d.exp || d.exp < Date.now()) return null;
    return d;
  } catch (e) { return null; }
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
    return bytesToHex(bits) === parts[3].toLowerCase();
  } catch (e) { return false; }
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
  const isOwner = who.toLowerCase() === 'mc-creator-jerry' || who.toLowerCase() === 'jerryjwx@163.com';
  const seq = Number((await env.USER_PREFS.get('uid:' + who, 'text')) || 0);
  const uid = isOwner ? 'A0000000001' : (isOwner ? 'A' : 'U') + String(seq || 1).padStart(10, '0');
  return {
    login: who, name: profile.name || acct.display_name || who,
    display_name: acct.display_name || profile.name || who,
    avatar: profile.avatar || acct.avatar_url || '',
    email: acct.email || '', uid: uid,
    isAdmin: isOwner, isReviewer: isOwner, role: isOwner ? 'admin' : 'user'
  };
}
function pwdCookie(request) {
  const raw = request.headers.get('Cookie') || '';
  const m = raw.match(/(?:^|;\s*)xl_pwd_session=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}
async function pwdMe(request, env) {
  const token = pwdCookie(request);
  if (!token) return null;
  const d = await verifyJwt(token);
  if (!d) return null;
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
    const res = await fetch(BACKEND + '/api/me', { headers: { 'Cookie': request.headers.get('Cookie') || '' }, redirect: 'manual' });
    if (res.ok) { const d = await res.json(); if (d && d.login) return d; }
  } catch (e) {}
  return null;
}
function qrLoginCookie(token) {
  return PWD_COOKIE + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=' + (30 * 86400);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const proxy = PROXY_PREFIXES.some((p) => url.pathname.startsWith(p)) || url.pathname === '/feed.xml';
    const requestOrigin = request.headers.get('Origin') || '';
    const isContact = requestOrigin === CONTACT_ORIGIN;
    const oauthState = url.searchParams.get('state') || '';
    const isContactFlow = isContact || (url.pathname === '/api/callback' && oauthState.indexOf('jc_') === 0);

    // 密码登录：跨站登录入口（联系站/书栈/音乐/茶馆/片屿）需要带凭证的 CORS。
    const LOGIN_ORIGINS = [
      CONTACT_ORIGIN, 'https://jerrybookstation.pages.dev', 'https://jerrymusic.pages.dev',
      'https://jerryteahouse.pages.dev', 'https://jerrypianyu.pages.dev'
    ];
    const loginOrigin = LOGIN_ORIGINS.indexOf(requestOrigin) !== -1 ? requestOrigin : '';

// ——— 扫码登录 API ———
    if (url.pathname === '/api/qr/create' && request.method === 'POST') {
      const sid = qrRandomHex(16);
      const poll = qrRandomHex(24);
      await env.USER_PREFS.put(QR_PREFIX + sid, JSON.stringify({ poll: poll, status: 'pending', createdAt: Date.now() }), { expirationTtl: QR_TTL });
      const origin = url.origin;
      const qrUrl = origin + '/qr-login.html?sid=' + sid;
      return jsonWithCors({ ok: true, sid: sid, poll: poll, url: qrUrl }, loginOrigin || requestOrigin);
    }

    if (url.pathname === '/api/qr/status' && request.method === 'GET') {
      const sid = String(url.searchParams.get('sid') || '');
      const poll = String(url.searchParams.get('poll') || '');
      if (!sid || !poll) return jsonWithCors({ status: 'invalid' }, loginOrigin || requestOrigin, 400);
      const raw = await env.USER_PREFS.get(QR_PREFIX + sid, 'text');
      if (!raw) return jsonWithCors({ status: 'expired' }, loginOrigin || requestOrigin);
      let d;
      try { d = JSON.parse(raw); } catch (e) { return jsonWithCors({ status: 'invalid' }, loginOrigin || requestOrigin); }
      if (d.poll !== poll) return jsonWithCors({ status: 'invalid' }, loginOrigin || requestOrigin, 403);
      if (d.status === 'pending') {
        if (Date.now() - (d.createdAt || 0) > QR_TTL * 1000) return jsonWithCors({ status: 'expired' }, loginOrigin || requestOrigin);
        return jsonWithCors({ status: 'pending' }, loginOrigin || requestOrigin);
      }
      if (d.status === 'confirmed' && d.login) {
        await env.USER_PREFS.delete(QR_PREFIX + sid);
        const token = await signJwt({ login: d.login, iat: Date.now(), exp: Date.now() + 30 * 86400000 });
        const me = await buildPwdMe(env, d.login) || { login: d.login, name: d.login, display_name: d.login };
        const r = jsonWithCors({ status: 'ok', user: me }, loginOrigin || requestOrigin);
        r.headers.append('set-cookie', qrLoginCookie(token));
        return r;
      }
      return jsonWithCors({ status: 'expired' }, loginOrigin || requestOrigin);
    }

    if (url.pathname === '/api/qr/confirm' && request.method === 'POST') {
      const allowOrigin = loginOrigin || requestOrigin;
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
      const acct = await findAccount(env, login);
      if (!acct || !acct.pwd_hash || !(await verifyPassword(acct.pwd_hash, password))) {
        return jsonWithCors({ error: '账号或密码错误' }, loginOrigin, 401);
      }
      const who = acct.login || acct.email;
      const token = await signJwt({ login: who, iat: Date.now(), exp: Date.now() + 30 * 86400000 });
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
      if (me) return jsonWithCors(me, isContact ? CONTACT_ORIGIN : (requestOrigin || ''));
    }

    if (url.pathname === '/api/logout' && request.method === 'POST' && pwdCookie(request)) {
      const r = await fetch(new Request(new URL(url.pathname + url.search, BACKEND), request), { redirect: 'manual' });
      const out = new Headers(r.headers);
      out.append('set-cookie', PWD_COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0');
      return new Response(r.body, { status: r.status, headers: out });
    }

    if (isContact && request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return new Response(null, { status: 204, headers: corsHeaders(CONTACT_ORIGIN) });
    }

    // 站内私信 API：由本 Worker 直接处理（KV 存储 + Cookie 校验），不走旧后端代理。
    if (url.pathname.startsWith('/api/im/')) {
      const allowOrigin = isContact ? CONTACT_ORIGIN : (requestOrigin || url.origin);
      const headers = corsHeaders(allowOrigin);
      const me = await imMe(request);
      if (!me) {
        const r = imJson({ ok: false, error: '请先登录' }, 401);
        for (const [k, v] of Object.entries(headers)) r.headers.set(k, v);
        return r;
      }
      const r = await handleIm(request, env, url, me);
      for (const [k, v] of Object.entries(headers)) r.headers.set(k, v);
      return r;
    }

    if (!proxy) {
      return env.ASSETS.fetch(request);
    }

    const target = new URL(url.pathname + url.search, BACKEND);
    const headers = new Headers(request.headers);
    headers.set('X-Forwarded-Host', url.host);
    headers.set('X-Forwarded-Proto', url.protocol.slice(0, -1));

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
    }

    // UID prefix semantics: A=Admin, U=User, V=Viewer.
    // The owner's email-only account is Admin, so it is merged into the primary
    // account UID (A0000000001) at the presentation layer. The immutable backend
    // still keeps both accounts; only the public UID shown is unified.
    if (url.pathname === '/api/profile' && res.ok &&
        (url.searchParams.get('user') || '').toLowerCase() === 'jerryjwx@163.com') {
      try {
        const orig = await res.json();
        orig.uid = 'A0000000001';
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
};
