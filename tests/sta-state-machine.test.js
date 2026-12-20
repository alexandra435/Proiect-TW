import test from 'node:test';
import assert from 'node:assert/strict';
import { AppDatabase } from '../src/db/database.js';
import {
  ORDER_STATES,
  InvalidStateTransitionError,
  canTransition,
} from '../src/domain/order-state-machine.js';
import { evaluateCancellationPolicy } from '../src/domain/cancellation-policy.js';
import { OrderService, signWebhookPayload } from '../src/services/order-service.js';

function createSeededDb() {
  const db = new AppDatabase(':memory:');
  db.prepare(`INSERT INTO users (email, password_hash, full_name, role) VALUES (?, ?, ?, ?)`).run(
    'client@test.local',
    'hash',
    'Client Test',
    'customer',
  );
  const customerId = db.prepare('SELECT id FROM users WHERE email = ?').get('client@test.local').id;

  db.prepare(`INSERT INTO users (email, password_hash, full_name, role) VALUES (?, ?, ?, ?)`).run(
    'seller@test.local',
    'hash',
    'Seller Test',
    'seller',
  );
  const sellerId = db.prepare('SELECT id FROM users WHERE email = ?').get('seller@test.local').id;

  db.prepare(`INSERT INTO categories (slug, name, description) VALUES (?, ?, ?)`).run(
    'cat-1',
    'Categoria 1',
    '',
  );
  const catId = db.prepare('SELECT id FROM categories WHERE slug = ?').get('cat-1').id;

  db.prepare(`
    INSERT INTO products (seller_id, category_id, sku, name, description, price_cents, stock, is_active)
    VALUES (?, ?, ?, ?, '', ?, ?, 1)
  `).run(sellerId, catId, 'SKU-1', 'Produs Test', 10000, 10);

  return { db, customerId, sellerId };
}

test('STA: tranziții valide și respingere tranziții ilegale (409)', async () => {
  assert.equal(canTransition(ORDER_STATES.CREATED, ORDER_STATES.STOCK_RESERVED), true);
  assert.equal(canTransition(ORDER_STATES.DELIVERED, ORDER_STATES.CANCELLED), false);
  assert.equal(canTransition(ORDER_STATES.CANCELLED, ORDER_STATES.CONFIRMED), false);

  const { db, customerId } = createSeededDb();
  const service = new OrderService(db, { webhookSecret: 'secret-test' }, null);
  const actor = { id: customerId, role: 'customer' };

  const { order } = await service.createOrder(
    actor,
    {
      shippingAddress: 'Str. Exemplu 10, București',
      items: [{ productId: 1, quantity: 2 }],
      autoDispatch: false,
    },
    'idem-key-valid-1',
  );

  assert.equal(order.status, ORDER_STATES.STOCK_RESERVED);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = 1').get().stock, 8);

  assert.throws(
    () => service.transitionOrder(order.id, ORDER_STATES.DELIVERED, { id: 1, role: 'admin' }),
    (err) => err instanceof InvalidStateTransitionError && err.statusCode === 409,
  );
  db.close();
});

test('STA: Idempotency-Key la creare comandă și anulare idempotentă (100% / 90%)', async () => {
  const { db, customerId } = createSeededDb();
  const service = new OrderService(db, { webhookSecret: 'secret-test' }, null);
  const actor = { id: customerId, role: 'customer' };

  const r1 = await service.createOrder(
    actor,
    {
      shippingAddress: 'Str. Exemplu 10, București',
      items: [{ productId: 1, quantity: 1 }],
      autoDispatch: false,
    },
    'idem-key-1',
  );
  const r2 = await service.createOrder(
    actor,
    {
      shippingAddress: 'Str. Exemplu 10, București',
      items: [{ productId: 1, quantity: 1 }],
      autoDispatch: false,
    },
    'idem-key-1',
  );

  assert.equal(r1.order.id, r2.order.id);
  assert.equal(r2.idempotentReplay, true);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = 1').get().stock, 9);

  const cancel1 = service.cancelOrder(r1.order.id, actor, 'Nu mai doresc');
  assert.equal(cancel1.policy.refundPercent, 100);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = 1').get().stock, 10);

  const cancel2 = service.cancelOrder(r1.order.id, actor, 'Repetare');
  assert.equal(cancel2.idempotent, true);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id = 1').get().stock, 10);

  assert.equal(evaluateCancellationPolicy({ status: 'CONFIRMED', total_cents: 10000 }).refundPercent, 90);
  assert.equal(evaluateCancellationPolicy({ status: 'SHIPPED', total_cents: 10000 }).allowed, false);
  db.close();
});

test('STA: webhook HMAC + deduplicare callback-uri duplicate (3x)', async () => {
  const { db, customerId } = createSeededDb();
  const secret = 'secret-test';
  const service = new OrderService(db, { webhookSecret: secret }, null);
  const actor = { id: customerId, role: 'customer' };

  const { order } = await service.createOrder(
    actor,
    {
      shippingAddress: 'Str. Exemplu 10, București',
      items: [{ productId: 1, quantity: 1 }],
      autoDispatch: false,
    },
    'idem-key-cb',
  );

  service.transitionOrder(order.id, ORDER_STATES.DISPATCH_PENDING, { id: 1, role: 'admin' });

  const payload = {
    eventId: 'evt-dup-1',
    orderId: order.id,
    eventType: 'SUPPLIER_CONFIRMED',
    trackingCode: 'AWB-123',
  };
  const rawBody = JSON.stringify(payload);
  const sig = signWebhookPayload(rawBody, secret);

  const first = service.handleDeliveryCallback(rawBody, sig, payload);
  const second = service.handleDeliveryCallback(rawBody, sig, payload);
  const third = service.handleDeliveryCallback(rawBody, sig, payload);

  assert.equal(first.status, 'APPLIED');
  assert.equal(second.status, 'DUPLICATE_IGNORED');
  assert.equal(third.receivedCount, 3);
  assert.equal(third.order.status, ORDER_STATES.CONFIRMED);
  db.close();
});