import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startTestStack, waitUntil } from '../tests/helpers.js';

const reportsDir = path.join(process.cwd(), 'reports');
fs.mkdirSync(reportsDir, { recursive: true });

const results = [];

async function check(id, name, fn) {
  const t0 = Date.now();
  try {
    const details = await fn();
    results.push({ id, name, status: 'PASS', durationMs: Date.now() - t0, details });
    console.log(`[PASS] ${id} - ${name}`);
  } catch (err) {
    results.push({ id, name, status: 'FAIL', durationMs: Date.now() - t0, error: err.message });
    console.error(`[FAIL] ${id} - ${name}: ${err.message}`);
  }
}

async function createOrder(stack, token, key, overrides = {}) {
  const product = stack.db.prepare('SELECT id FROM products WHERE stock >= 5 LIMIT 1').get();
  const res = await stack.request('/api/orders', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key },
    body: {
      shippingAddress: 'Str. Verificarii 10, Bucuresti',
      items: [{ productId: product.id, quantity: 1 }],
      autoDispatch: true,
      ...overrides,
    },
  });
  return { res, order: res.body?.order ?? res.body };
}

const stack = await startTestStack({
  seed: true,
  ext: { maxRetries: 3, baseDelayMs: 25, maxDelayMs: 120, timeoutMs: 150, circuitFailureThreshold: 10 },
  simulatorConfig: { faultMode: 'none', callbackDelayMs: 15, autoConfirmCallback: true },
});

try {
  const customer = await stack.loginAs('client');
  const seller1 = await stack.loginAs('seller1');
  const seller2 = await stack.loginAs('seller2');
  const admin = await stack.loginAs('admin');

  // 1. DATA: 520 produse, 120 comenzi
  await check('DATA', 'Volum seed (520 produse, 120 comenzi)', async () => {
    const products = stack.db.prepare('SELECT COUNT(*) AS c FROM products').get().c;
    const orders = stack.db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;
    assert.equal(products, 520);
    assert.equal(orders, 120);
    return { products, orders };
  });

  // 2. EXT: flaky_429 cu Retry-After + recuperare
  await check('EXT-429', 'Recuperare EXT pe flaky_429 + Retry-After', async () => {
    await stack.request('/api/admin/simulator/config', {
      method: 'POST',
      token: admin.token,
      body: { faultMode: 'flaky_429', failFirstN: 2, retryAfterSeconds: 0, duplicateCallbackCount: 1, resetCounters: true },
    });
    const { order } = await createOrder(stack, customer.token, 'pkg-ext-429');
    await waitUntil(async () => (await stack.request(`/api/orders/${order.id}`, { token: admin.token })).body.order.status === 'CONFIRMED');
    const attempts = stack.db.prepare('SELECT http_status, outcome FROM external_attempts WHERE order_id = ? ORDER BY attempt_number').all(order.id);
    assert.equal(attempts.length, 3);
    assert.equal(attempts[0].http_status, 429);
    assert.equal(attempts[2].outcome, 'SUCCESS');
    return { orderId: order.id, attempts: attempts.length };
  });

  // 3. EXT: 500 persistent -> oprire stricta la 4/4 incercari
  await check('EXT-500', 'Oprire stricta la 4/4 incercari pe 500 persistent', async () => {
    await stack.request('/api/admin/simulator/config', {
      method: 'POST',
      token: admin.token,
      body: { faultMode: '500', resetCounters: true },
    });
    const { order } = await createOrder(stack, customer.token, 'pkg-ext-500');
    const attempts = stack.db.prepare('SELECT COUNT(*) AS c FROM external_attempts WHERE order_id = ?').get(order.id).c;
    assert.equal(order.status, 'DISPATCH_FAILED');
    assert.equal(attempts, 4);
    await stack.request('/api/admin/circuit/reset', { method: 'POST', token: admin.token });
    return { orderId: order.id, status: order.status, attempts };
  });

  // 4. EXT: flaky_timeout -> TIMEOUT apoi recuperare
  await check('EXT-TIMEOUT', 'Recuperare EXT pe flaky_timeout', async () => {
    await stack.request('/api/admin/simulator/config', {
      method: 'POST',
      token: admin.token,
      body: { faultMode: 'flaky_timeout', failFirstN: 1, timeoutDelayMs: 320, duplicateCallbackCount: 1, resetCounters: true },
    });
    const { order } = await createOrder(stack, customer.token, 'pkg-ext-timeout');
    await waitUntil(async () => (await stack.request(`/api/orders/${order.id}`, { token: admin.token })).body.order.status === 'CONFIRMED');
    const attempts = stack.db.prepare('SELECT outcome FROM external_attempts WHERE order_id = ? ORDER BY attempt_number').all(order.id);
    assert.equal(attempts[0].outcome, 'TIMEOUT');
    assert.equal(attempts.at(-1).outcome, 'SUCCESS');
    return { orderId: order.id, outcomes: attempts.map((a) => a.outcome) };
  });

  // 5. STA: 8 stari + tranzitie ilegala HTTP 409
  await check('STA-409', 'Masina de stari STA (8 stari) + respingere 409', async () => {
    const meta = await stack.request('/api/meta/state-machine');
    assert.equal(meta.body.states.length, 8);
    const { order } = await createOrder(stack, customer.token, 'pkg-sta-409', { autoDispatch: false });
    const bad = await stack.request(`/api/orders/${order.id}/transition`, {
      method: 'POST',
      token: admin.token,
      body: { targetState: 'DELIVERED', reason: 'Test tranzitie ilegala' },
    });
    assert.equal(bad.status, 409);
    return { statesCount: meta.body.states.length, illegalTransitionStatus: bad.status };
  });

  // 6. STA+EXT: callback duplicat 3x deduplicat
  await check('STA-EXT-DUP', 'Deduplicare callback HMAC trimis de 3x', async () => {
    await stack.request('/api/admin/simulator/config', {
      method: 'POST',
      token: admin.token,
      body: { faultMode: 'none', autoConfirmCallback: false, resetCounters: true },
    });
    const { order } = await createOrder(stack, customer.token, 'pkg-dup-cb');
    const cbRes = await stack.request('/api/admin/simulator/callback', {
      method: 'POST',
      token: admin.token,
      body: { orderId: order.id, eventId: `evt-pkg-dup-${order.id}`, eventType: 'SUPPLIER_CONFIRMED', duplicateCount: 3 },
    });
    assert.equal(cbRes.status, 200);
    const row = stack.db.prepare('SELECT received_count FROM processed_callbacks WHERE order_id = ?').get(order.id);
    const updated = (await stack.request(`/api/orders/${order.id}`, { token: admin.token })).body.order;
    assert.equal(row.received_count, 3);
    assert.equal(updated.status, 'CONFIRMED');
    return { orderId: order.id, receivedCount: row.received_count, finalStatus: updated.status };
  });

  // 7. RBAC: 403 pe rute privilegiate si izolare vanzatori
  await check('RBAC-403', 'Control acces RBAC (customer 403 si izolare seller)', async () => {
    const custAdmin = await stack.request('/api/admin/stats', { token: customer.token });
    const custProd = await stack.request('/api/products', {
      method: 'POST',
      token: customer.token,
      body: { sku: 'RBAC-X', name: 'Interzis', categoryId: 1, priceCents: 1000, stock: 1 },
    });
    const seller1Prod = stack.db.prepare('SELECT id FROM products WHERE seller_id = ? LIMIT 1').get(seller1.user.id);
    const crossSeller = await stack.request(`/api/products/${seller1Prod.id}`, {
      method: 'PATCH',
      token: seller2.token,
      body: { priceCents: 9999 },
    });
    assert.equal(custAdmin.status, 403);
    assert.equal(custProd.status, 403);
    assert.equal(crossSeller.status, 403);
    return { customerAdmin: custAdmin.status, customerProduct: custProd.status, crossSeller: crossSeller.status };
  });
} finally {
  await stack.close();
}

const passed = results.filter((r) => r.status === 'PASS').length;
const report = {
  generatedAt: new Date().toISOString(),
  summary: { total: results.length, passed, failed: results.length - passed },
  checks: results,
};

fs.writeFileSync(
  path.join(reportsDir, 'package-verification-report.json'),
  `${JSON.stringify(report, null, 2)}\n`,
  'utf8',
);

console.log(`\nRezultat final: ${passed}/${results.length} PASS`);
process.exit(passed === results.length ? 0 : 1);
