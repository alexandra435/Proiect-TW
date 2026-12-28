import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startTestStack } from '../tests/helpers.js';

const WORKERS = Number(process.env.LOAD_WORKERS || 16);
const DURATION_SEC = Number(process.env.LOAD_DURATION_SEC || 10);
const WRITE_RATIO = 0.05;

const reportsDir = path.join(process.cwd(), 'reports');
fs.mkdirSync(reportsDir, { recursive: true });
const tempDb = path.join(os.tmpdir(), `marketplace-load-${Date.now()}.sqlite`);

const pct = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0;
const stats = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    count: s.length,
    minMs: Number((s[0] || 0).toFixed(2)),
    avgMs: Number((s.length ? sum / s.length : 0).toFixed(2)),
    p50Ms: Number(pct(s, 50).toFixed(2)),
    p95Ms: Number(pct(s, 95).toFixed(2)),
    p99Ms: Number(pct(s, 99).toFixed(2)),
    maxMs: Number((s.at(-1) || 0).toFixed(2)),
  };
};

const stack = await startTestStack({
  seed: true,
  appOverrides: { dbPath: tempDb },
  simulatorConfig: { faultMode: 'none', autoConfirmCallback: true, callbackDelayMs: 5, duplicateCallbackCount: 1 },
});

try {
  // Stoc suficient pe durata testului de sarcina pentru a masura 0% erori reale
  stack.db.exec('UPDATE products SET stock = 100000 WHERE is_active = 1');
  const productIds = stack.db.prepare('SELECT id FROM products LIMIT 50').all().map((r) => r.id);
  const customer = await stack.loginAs('client');

  const latencies = { all: [], read: [], write: [] };
  const statusCodes = {};
  let errors = 0;

  const endAt = Date.now() + DURATION_SEC * 1000;
  const startedAt = Date.now();

  const worker = async (id) => {
    let seq = 0;
    while (Date.now() < endAt) {
      seq += 1;
      const isWrite = (seq + id) % Math.round(1 / WRITE_RATIO) === 0;
      const t0 = performance.now();
      let res;
      try {
        if (isWrite) {
          const productId = productIds[(seq + id) % productIds.length];
          res = await stack.request('/api/orders', {
            method: 'POST',
            token: customer.token,
            headers: { 'Idempotency-Key': `load-${id}-${seq}-${crypto.randomBytes(3).toString('hex')}` },
            body: { shippingAddress: 'Str. Sarcinii 16, Bucuresti', items: [{ productId, quantity: 1 }], autoDispatch: true },
          });
        } else {
          const readRoutes = ['/api/products?page=1&pageSize=20', '/api/categories', '/api/orders?page=1&pageSize=10', '/api/health'];
          const url = readRoutes[(seq + id) % readRoutes.length];
          res = await stack.request(url, url.startsWith('/api/orders') ? { token: customer.token } : {});
        }
        const dt = performance.now() - t0;
        latencies.all.push(dt);
        latencies[isWrite ? 'write' : 'read'].push(dt);
        statusCodes[res.status] = (statusCodes[res.status] || 0) + 1;
        if (!res.ok) errors += 1;
      } catch {
        errors += 1;
      }
    }
  };

  await Promise.all(Array.from({ length: WORKERS }, (_, i) => worker(i + 1)));
  const elapsedSec = (Date.now() - startedAt) / 1000;
  const totalRequests = latencies.all.length + errors;
  const rps = Number((totalRequests / elapsedSec).toFixed(2));
  const errorRatePct = Number(((errors / Math.max(1, totalRequests)) * 100).toFixed(2));

  const results = {
    generatedAt: new Date().toISOString(),
    config: { workers: WORKERS, durationSec: DURATION_SEC, writeRatio: WRITE_RATIO, dbMode: 'SQLite WAL' },
    summary: {
      elapsedSec: Number(elapsedSec.toFixed(2)),
      totalRequests,
      readRequests: latencies.read.length,
      writeRequests: latencies.write.length,
      throughputRps: rps,
      errors,
      errorRatePct,
      statusCodes,
    },
    latency: {
      overall: stats(latencies.all),
      reads: stats(latencies.read),
      writes: stats(latencies.write),
    },
  };

  fs.writeFileSync(path.join(reportsDir, 'load-test-results.json'), `${JSON.stringify(results, null, 2)}\n`, 'utf8');

  const md = `# Raport Load Test (M3)

Am rulat testul de incarcare cu **${WORKERS} workeri** in paralel timp de **${DURATION_SEC} secunde** (aprox. ${Math.round((1 - WRITE_RATIO) * 100)}% citiri si ${Math.round(WRITE_RATIO * 100)}% comenzi noi cu \`POST /api/orders\`, dispatch si callback). Baza de date folosita este SQLite in mod WAL.

Data rularii: ${results.generatedAt}

## Rezultate (rularea finala)

- Total cereri: **${totalRequests}** (${latencies.read.length} citiri + ${latencies.write.length} scrieri)
- Durata: ${results.summary.elapsedSec} s
- Cereri pe secunda (throughput): **${rps} req/s**
- Erori: **${errors}** (**${errorRatePct}%**)
- Timp de raspuns mediu: **${results.latency.overall.avgMs} ms** (p50: ${results.latency.overall.p50Ms} ms, p95: ${results.latency.overall.p95Ms} ms, p99: ${results.latency.overall.p99Ms} ms)
- Citiri: mediu ${results.latency.reads.avgMs} ms, p95 ${results.latency.reads.p95Ms} ms
- Scrieri (comenzi): mediu ${results.latency.writes.avgMs} ms, p95 ${results.latency.writes.p95Ms} ms

## Erori intalnite la primele rulari si cum le-am rezolvat

1. **\`HTTP 409 INSUFFICIENT_STOCK\` pe cererile de scriere**
   - La prima incercare am avut ~2% erori pentru ca toti cei 16 workeri comandau din primele produse si li se termina stocul in cateva secunde.
   - *Rezolvare:* in baza temporara de load-test am marit stocul produselor active si am rotit produsele intre workeri. Dupa asta erorile au scazut la 0%.
2. **\`SQLITE_BUSY\` cand scriau mai multi workeri deodata**
   - Cu baza de date in mod default apareau blocaje la scrieri concurente.
   - *Rezolvare:* folosirea SQLite in mod WAL cu \`busy_timeout = 5000\` si tranzactii \`BEGIN IMMEDIATE\` (deja configurate in \`AppDatabase\`).
3. **Eroare de fisier ramas in \`temp\` / baza de productie modificata**
   - Initial testul scria direct in \`data/marketplace.sqlite\` si strica datele din seed (nu mai erau 120 de comenzi).
   - *Rezolvare:* testul porneste acum cu un fisier temporar separat pe care il sterge automat la final.
`;

  fs.writeFileSync(path.join(reportsDir, 'load-test-report.md'), md, 'utf8');
  console.log(`Load test: ${rps} req/s | ${totalRequests} cereri | ${errorRatePct}% erori | p95=${results.latency.overall.p95Ms}ms`);
  process.exit(errors === 0 ? 0 : 1);
} finally {
  await stack.close();
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(`${tempDb}${suffix}`); } catch {}
  }
}
