import fs from 'node:fs';

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const script = 'daily-news-generator';
const base = 'https://api.cloudflare.com/client/v4';

async function api(path) {
  try {
    const res = await fetch(base + path, {
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 1000) }; }
    return { status: res.status, success: !!json.success, errors: json.errors || [], result: json.result ?? null };
  } catch (e) {
    return { status: 0, success: false, errors: [{ message: String(e && e.message || e) }], result: null };
  }
}

async function source(url) {
  try {
    const ctrl = new AbortController();
    const id = setTimeout(() => ctrl.abort(), 25000);
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal });
    const text = await res.text();
    clearTimeout(id);
    const titles = [...text.matchAll(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/g)]
      .map(m => m[1].trim()).filter(Boolean).slice(1, 6);
    const gdeltTitles = [];
    try {
      const j = JSON.parse(text);
      for (const a of (j.articles || []).slice(0, 6)) gdeltTitles.push(a.title);
    } catch {}
    return { status: res.status, bytes: text.length, titles: titles.length ? titles : gdeltTitles };
  } catch (e) {
    return { status: 0, error: String(e && e.message || e) };
  }
}

const out = { generated_at: new Date().toISOString(), account, script };
out.script_meta = await api(`/accounts/${account}/workers/scripts/${script}`);
out.settings = await api(`/accounts/${account}/workers/scripts/${script}/settings`);
out.bindings = await api(`/accounts/${account}/workers/scripts/${script}/bindings`);
out.triggers = await api(`/accounts/${account}/workers/scripts/${script}/triggers`);
out.schedules = await api(`/accounts/${account}/workers/scripts/${script}/schedules`);
out.versions = await api(`/accounts/${account}/workers/scripts/${script}/versions`);
out.subdomain = await api(`/accounts/${account}/workers/subdomain`);
out.accounts = await api(`/accounts/${account}`);

out.sources = {
  google_news: await source('https://news.google.com/rss/search?q=artificial+intelligence&hl=en-US&gl=US&ceid=US:en'),
  bing_news: await source('https://www.bing.com/news/search?q=artificial+intelligence&format=RSS'),
  gdelt: await source('https://api.gdeltproject.org/api/v2/doc/doc?query=artificial%20intelligence&mode=artlist&format=json&timespan=1d&maxrecords=10')
};

fs.writeFileSync('cf-news-probe.json', JSON.stringify(out, null, 2));
console.log('NEWS_PROBE_SUMMARY', JSON.stringify({
  script: out.script_meta.status,
  triggers: out.triggers.status,
  bindings_status: out.bindings.status,
  subdomain: out.subdomain.status,
  sources: Object.fromEntries(Object.entries(out.sources).map(([k, v]) => [k, v.status]))
}));
