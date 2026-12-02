import fs from 'node:fs';

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const project = 'mc-creator-jerry-webpage';
const token = process.env.CLOUDFLARE_API_TOKEN;
const base = 'https://api.cloudflare.com/client/v4';

async function api(path) {
  try {
    const res = await fetch(base + path, {
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      }
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 2000) }; }
    return {
      status: res.status,
      success: !!json.success,
      errors: json.errors || [],
      messages: (json.messages || []).map(m => (typeof m === 'string' ? m : m.message)),
      result: json.result ?? null
    };
  } catch (e) {
    return { status: 0, success: false, errors: [{ message: String(e && e.message || e) }], result: null };
  }
}

const out = { generated_at: new Date().toISOString(), account, project };

out.project = await api(`/accounts/${account}/pages/projects/${project}`);
out.deployments = await api(`/accounts/${account}/pages/projects/${project}/deployments?per_page=5`);
const latestId = out.deployments.result && Array.isArray(out.deployments.result)
  ? out.deployments.result[0] && out.deployments.result[0].id
  : null;
out.latest_deployment = latestId ? await api(`/accounts/${account}/pages/projects/${project}/deployments/${latestId}`) : null;
out.worker_scripts = await api(`/accounts/${account}/workers/scripts`);

if (Array.isArray(out.worker_scripts.result)) {
  out.worker_script_details = [];
  for (const s of out.worker_scripts.result.slice(0, 30)) {
    const name = s.id || s.name;
    if (!name) continue;
    let size = null;
    try {
      const r = await fetch(`${base}/accounts/${account}/workers/scripts/${encodeURIComponent(name)}`, {
        headers: { Authorization: 'Bearer ' + token }
      });
      size = r.ok ? Number(r.headers.get('content-length') || 0) || (await r.arrayBuffer()).byteLength : null;
      if (size === 0 && r.ok) size = (await r.arrayBuffer()).byteLength;
    } catch { size = null; }
    out.worker_script_details.push({ name, size, script_info: s });
  }
}

out.pages_worker_probe = [];
const p = out.project.result || {};
for (const name of [p.production_script_name, p.preview_script_name].filter(Boolean)) {
  try {
    const r = await fetch(`${base}/accounts/${account}/workers/scripts/${encodeURIComponent(name)}`, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/javascript' }
    });
    const buf = Buffer.from(await r.arrayBuffer());
    out.pages_worker_probe.push({
      name,
      status: r.status,
      content_type: r.headers.get('content-type'),
      size: buf.byteLength,
      first_bytes: buf.subarray(0, 160).toString('utf8').replace(/[^\x20-\x7e]/g, '.')
    });
  } catch (e) {
    out.pages_worker_probe.push({ name, status: 0, error: String(e && e.message || e) });
  }
}

const slim = JSON.stringify(out, (k, v) => {
  if (k === 'messages' && Array.isArray(v) && v.length > 20) return v.slice(0, 20);
  return v;
}, 2);
fs.writeFileSync('cf-probe.json', slim);
console.log('PROBE_SUMMARY', JSON.stringify({
  project_status: out.project.status,
  deployment_count: Array.isArray(out.deployments.result) ? out.deployments.result.length : 0,
  latest_id: latestId,
  scripts: Array.isArray(out.worker_scripts.result) ? out.worker_scripts.result.map(s => s.id || s.name) : null
}));
