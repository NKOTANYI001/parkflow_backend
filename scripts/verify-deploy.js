'use strict';

/**
 * Verifies a deployed ParkFlow API is reachable and accepts the Netlify origin.
 * Usage: npm run verify:deploy -- --url https://<service>.up.railway.app/api --origin https://<site>.netlify.app
 */
const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const baseUrl = (option('--url') || 'http://localhost:4000/api').replace(/\/+$/, '');
const origin = option('--origin') || 'http://localhost:5173';
const results = [];

async function call(path, opts = {}) {
  const r = await fetch(baseUrl + path, opts);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, headers: r.headers, text, json };
}

function check(name, ok, detail) {
  results.push({ result: ok ? 'PASS' : 'FAIL', name, detail });
}

(async () => {
  console.log(`Verifying ${baseUrl} with frontend origin ${origin}`);
  const health = await call('/health');
  check('GET /api/health', health.status === 200 && health.json?.data?.status === 'ok', `${health.status} ${health.text}`);

  const allowed = await call('/health', { headers: { Origin: origin } });
  check('CORS allows the Netlify origin', allowed.status === 200 && allowed.headers.get('access-control-allow-origin') === origin, `${allowed.status} ACAO=${allowed.headers.get('access-control-allow-origin')}`);

  const blocked = await call('/health', { headers: { Origin: 'http://evil.example' } });
  check('CORS blocks other origins', blocked.status === 403, `${blocked.status} ${blocked.text}`);

  const login = await call('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email: 'cashier@parkflow.app', password: 'Parkflow123!' }),
  });
  check('POST /api/auth/login (seeded cashier)', login.status === 200 && !!login.json?.data?.token, `${login.status} ${login.json?.error?.message ?? 'token received'}`);

  for (const r of results) console.log(`${r.result} | ${r.name} | ${r.detail}`);
  const failed = results.filter((r) => r.result === 'FAIL').length;
  console.log(`\nTOTAL ${results.length}, PASS ${results.length - failed}, FAIL ${failed}`);
  if (failed) process.exitCode = 1;
})().catch((e) => {
  console.error(`FAIL | cannot reach ${baseUrl} | ${e.message}`);
  process.exitCode = 1;
});
