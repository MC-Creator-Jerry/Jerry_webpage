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

  // 群聊列表 / 搜索（?search=关键词）：搜索返回公开群，列表只返回自己所在的群。
  if (path === '/api/im/groups' && method === 'GET') {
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

  if (path === '/api/im/threads' && method === 'GET') {
    const idx = (await env.USER_PREFS.get(IM_INDEX_PREFIX + meLogin, 'json')) || [];
    const threads = [];
    for (const peer of idx) {
      const msgs = (await env.USER_PREFS.get(imThreadKey(meLogin, peer), 'json')) || [];
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      threads.push({
        peer: peer,
        last: last ? { text: last.text, from: last.from, ts: last.ts } : null,
        unread: msgs.filter((m) => m.to === meLogin && !m.read).length
      });
    }
    const gids = (await env.USER_PREFS.get(IM_GROUP_INDEX_PREFIX + meLogin, 'json')) || [];
    for (const id of gids) {
      const g = await env.USER_PREFS.get(IM_GROUP_PREFIX + id, 'json');
      if (!g) continue;
      const msgs = (await env.USER_PREFS.get(imGroupThreadKey(id), 'json')) || [];
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      threads.push({
        peer: 'g:' + id,
        name: g.name,
        group: true,
        last: last ? { text: last.text, from: last.from, ts: last.ts } : null,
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
    return imJson({ ok: true, login: me.login, peer: peer, group: group ? { id: group.id, name: group.name } : null, messages: msgs });
  }

  if (path === '/api/im/send' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (e) { return imJson({ ok: false, error: '请求格式错误' }, 400); }
    const to = String(body.to || '').trim().toLowerCase();
    const text = String(body.text || '').trim();
    if (!to || !text) return imJson({ ok: false, error: '缺少收件人或内容' }, 400);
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
    return imJson({ ok: true, message: msg });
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
