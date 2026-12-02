// Keep the existing Pages Functions API alive after a static-only rebuild.
// API requests are proxied to the last known-good immutable deployment.
const BACKEND = 'https://79137f8d.mc-creator-jerry-webpage.pages.dev';
const BACKEND_ORIGIN = new URL(BACKEND).origin;
const PROXY_PREFIXES = ['/api/', '/img/'];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const proxy = PROXY_PREFIXES.some((p) => url.pathname.startsWith(p)) || url.pathname === '/feed.xml';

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
      return new Response('Backend unavailable', { status: 502 });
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
          outHeaders.append('set-cookie', rewritten);
        }
      }
    }

    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: outHeaders
    });
  }
};
