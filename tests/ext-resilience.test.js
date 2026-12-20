import test from 'node:test';
import assert from 'node:assert/strict';
import { AppDatabase } from '../src/db/database.js';
import { ExternalSupplierClient } from '../src/services/external-supplier-client.js';
import { OrderService, verifyWebhookSignature } from '../src/services/order-service.js';

function createBaseDb() {
  const db = new AppDatabase(':memory:');
  db.prepare(`INSERT INTO users (email, password_hash, full_name, role) VALUES (?, ?, ?, ?)`).run(
    'client@test.local', 'hash', 'Client Test', 'customer',
  );
  const customerId = db.prepare('SELECT id FROM users WHERE email = ?').get('client@test.local').id;
  db.prepare(`INSERT INTO users (email, password_hash, full_name, role) VALUES (?, ?, ?, ?)`).run(
    'seller@test.local', 'hash', 'Seller Test', 'seller',
  );
  const sellerId = db.prepare('SELECT id FROM users WHERE email = ?').get('seller@test.local').id;
  db.prepare(`INSERT INTO categories (slug, name, description) VALUES (?, ?, ?)`).run('cat', 'Cat', '');
  const catId = db.prepare('SELECT id FROM categories WHERE slug = ?').get('cat').id;
  db.prepare(`
    INSERT INTO products (seller_id, category_id, sku, name, description, price_cents, stock, is_active)
    VALUES (?, ?, 'SKU-EXT', 'Produs EXT', '', 5000, 20, 1)
  `).run(sellerId, catId);
  return { db, customerId };
}

test('EXT: retry pe 429/flaky și oprire strictă la 4 încercări pe 500 persistent -> DISPATCH_FAILED', async () => {
  const { db, customerId } = createBaseDb();
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: 'down' }), { status: 500 });
  };

  const config = {
    simulatorUrl: 'http://127.0.0.1:4001',
    webhookSecret: 'sec',
    ext: { maxRetries: 3, baseDelayMs: 5, maxDelayMs: 10, timeoutMs: 200, circuitFailureThreshold: 10 },
  };
  const client = new ExternalSupplierClient(db, config, { fetchImpl: mockFetch });
  const service = new OrderService(db, config, client);

  const { order } = await service.createOrder(
    { id: customerId, role: 'customer' },
    { shippingAddress: 'Str. Test 1', items: [{ productId: 1, quantity: 1 }], autoDispatch: true },
    'idem-ext-500',
  );

  assert.equal(calls, 4);
  assert.equal(order.status, 'DISPATCH_FAILED');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM external_attempts').get().c, 4);
  db.close();
});

test('EXT: recuperare pe flaky_429 și respingere semnătură HMAC invalidă (401)', async () => {
  const { db, customerId } = createBaseDb();
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ error: 'rate limit' }), {
        status: 429,
        headers: { 'retry-after': '0' },
      });
    }
    return new Response(JSON.stringify({ dispatchId: 'dsp-1', trackingCode: 'TRK-1' }), { status: 202 });
  };

  const config = {
    simulatorUrl: 'http://127.0.0.1:4001',
    webhookSecret: 'sec',
    ext: { maxRetries: 3, baseDelayMs: 5, maxDelayMs: 10, timeoutMs: 200 },
  };
  const client = new ExternalSupplierClient(db, config, { fetchImpl: mockFetch });
  const service = new OrderService(db, config, client);

  const { order } = await service.createOrder(
    { id: customerId, role: 'customer' },
    { shippingAddress: 'Str. Test 2', items: [{ productId: 1, quantity: 1 }], autoDispatch: true },
    'idem-ext-429',
  );

  assert.equal(calls, 2);
  assert.equal(order.tracking_code, 'TRK-1');
  assert.equal(verifyWebhookSignature('{"a":1}', 'bad-sig', 'sec'), false);
  db.close();
});