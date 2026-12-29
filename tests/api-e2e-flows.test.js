import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startTestStack, waitUntil } from './helpers.js';

let stack = null;

afterEach(async () => {
  if (stack) {
    await stack.close();
    stack = null;
  }
});

describe('API E2E Flows (M2 — Maria)', () => {
  it('populeaza baza de date cu exact 520 produse si 120 comenzi prin seed', async () => {
    stack = await startTestStack({ seed: true });

    const usersCount = Number(stack.db.prepare('SELECT COUNT(*) AS c FROM users').get().c);
    const categoriesCount = Number(stack.db.prepare('SELECT COUNT(*) AS c FROM categories').get().c);
    const productsCount = Number(stack.db.prepare('SELECT COUNT(*) AS c FROM products').get().c);
    const ordersCount = Number(stack.db.prepare('SELECT COUNT(*) AS c FROM orders').get().c);

    assert.equal(usersCount, 46, 'Ar trebui sa existe 1 admin + 15 vanzatori + 30 clienti');
    assert.equal(categoriesCount, 10, 'Ar trebui sa existe 10 categorii');
    assert.equal(productsCount, 520, 'Ar trebui sa existe exact 520 produse');
    assert.equal(ordersCount, 120, 'Ar trebui sa existe exact 120 comenzi');
  });

  it('filtreaza, cauta, sorteaza si pagineaza catalogul de produse', async () => {
    stack = await startTestStack({ seed: true });

    const categoriesRes = await stack.request('/api/categories');
    assert.equal(categoriesRes.status, 200);
    const categories = Array.isArray(categoriesRes.body)
      ? categoriesRes.body
      : categoriesRes.body?.items ?? [];
    assert.equal(categories.length, 10);

    const firstCategoryId = categories[0].id;
    const filteredRes = await stack.request('/api/products', {
      query: {
        categoryId: firstCategoryId,
        inStock: 'true',
        sort: 'price_asc',
        page: 1,
        pageSize: 10,
      },
    });

    assert.equal(filteredRes.status, 200);
    assert.ok(Array.isArray(filteredRes.body.items));
    assert.ok(filteredRes.body.items.length > 0 && filteredRes.body.items.length <= 10);
    assert.equal(filteredRes.body.pagination.page, 1);
    assert.equal(filteredRes.body.pagination.pageSize, 10);

    for (let i = 0; i < filteredRes.body.items.length; i += 1) {
      const p = filteredRes.body.items[i];
      assert.equal(p.categoryId, firstCategoryId);
      assert.ok(p.stock > 0);
      if (i > 0) {
        assert.ok(p.priceCents >= filteredRes.body.items[i - 1].priceCents);
      }
    }

    const searchRes = await stack.request('/api/products', {
      query: { search: 'SKU-0001' },
    });
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.items.length, 1);
    assert.equal(searchRes.body.items[0].sku, 'SKU-0001');
  });

  it('parcurge fluxul complet E2E: publicare produs -> cos -> comanda -> callback duplicate -> DELIVERED', async () => {
    stack = await startTestStack({
      seed: true,
      simulatorConfig: {
        faultMode: 'none',
        autoConfirmCallback: true,
        callbackDelayMs: 20,
        duplicateCallbackCount: 3,
      },
    });

    const seller = await stack.loginAs('seller1');
    const customer = await stack.loginAs('client');
    const admin = await stack.loginAs('admin');

    const sku = `E2E-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const createProdRes = await stack.request('/api/products', {
      method: 'POST',
      token: seller.token,
      body: {
        sku,
        name: 'Produs Test E2E',
        description: 'Produs creat in testul automat E2E.',
        categoryId: 1,
        priceCents: 10000,
        stock: 10,
      },
    });
    assert.equal(createProdRes.status, 201);
    const product = createProdRes.body?.product ?? createProdRes.body;
    assert.ok(product?.id);
    const addCartRes = await stack.request('/api/cart/items', {
  method: 'PUT',
  token: customer.token,
  body: { productId: product.id, quantity: 2 },
});
    assert.ok(addCartRes.status === 200 || addCartRes.status === 201);

    const idemKey = `e2e-order-${crypto.randomUUID()}`;
    const orderRes = await stack.request('/api/orders', {
      method: 'POST',
      token: customer.token,
      headers: { 'Idempotency-Key': idemKey },
      body: {
        shippingAddress: 'Str. Testului nr. 10, Bucuresti',
        autoDispatch: true,
      },
    });
    assert.ok(orderRes.status === 201 || orderRes.status === 200);
    const order = orderRes.body?.order ?? orderRes.body;
    assert.ok(order?.id);

    await waitUntil(async () => {
      const check = await stack.request(`/api/orders/${order.id}`, { token: customer.token });
      const current = check.body?.order ?? check.body;
      return current?.status === 'CONFIRMED';
    }, { message: 'Comanda nu a ajuns in starea CONFIRMED dupa callback-urile simulate.' });

    const confirmCallbacks = stack.db
      .prepare("SELECT * FROM processed_callbacks WHERE order_id = ? AND event_type = 'SUPPLIER_CONFIRMED'")
      .all(order.id);
    assert.equal(confirmCallbacks.length, 1, 'Callback-ul duplicat trebuie deduplicat pe event_id');
    assert.ok(confirmCallbacks[0].received_count >= 1);

    const shipRes = await stack.requestSimulator('/api/simulator/send-callback', {
      method: 'POST',
      body: {
        orderId: order.id,
        eventId: `evt-ship-${order.id}`,
        eventType: 'ORDER_SHIPPED',
        trackingCode: order.trackingCode || 'AWB-E2E-SHIP',
        count: 2,
      },
    });
    assert.equal(shipRes.status, 200);

    const deliverRes = await stack.requestSimulator('/api/simulator/send-callback', {
      method: 'POST',
      body: {
        orderId: order.id,
        eventId: `evt-deliver-${order.id}`,
        eventType: 'ORDER_DELIVERED',
        trackingCode: order.trackingCode || 'AWB-E2E-SHIP',
        count: 1,
      },
    });
    assert.equal(deliverRes.status, 200);

    const finalOrderRes = await stack.request(`/api/orders/${order.id}`, { token: admin.token });
    assert.equal(finalOrderRes.status, 200);
    const finalOrder = finalOrderRes.body?.order ?? finalOrderRes.body;
    assert.equal(finalOrder.status, 'DELIVERED');
  });

  it('aplica politica de anulare: 90% rambursare in CONFIRMED si HTTP 409 dupa SHIPPED', async () => {
    stack = await startTestStack({
      seed: true,
      simulatorConfig: {
        faultMode: 'none',
        autoConfirmCallback: true,
        callbackDelayMs: 20,
        duplicateCallbackCount: 1,
      },
    });

    const customer = await stack.loginAs('client');
    const product = stack.db.prepare('SELECT id, price_cents FROM products WHERE stock >= 5 LIMIT 1').get();

    const order1Res = await stack.request('/api/orders', {
      method: 'POST',
      token: customer.token,
      headers: { 'Idempotency-Key': `e2e-cancel-ok-${crypto.randomUUID()}` },
      body: {
        shippingAddress: 'Str. Anularii nr. 1, Cluj-Napoca',
        items: [{ productId: product.id, quantity: 1 }],
        autoDispatch: true,
      },
    });
    assert.ok(order1Res.status === 201 || order1Res.status === 200);
    const order1 = order1Res.body?.order ?? order1Res.body;

    await waitUntil(async () => {
      const check = await stack.request(`/api/orders/${order1.id}`, { token: customer.token });
      const current = check.body?.order ?? check.body;
      return current?.status === 'CONFIRMED';
    });

    const cancelOkRes = await stack.request(`/api/orders/${order1.id}/cancel`, {
      method: 'POST',
      token: customer.token,
      body: { reason: 'Clientul s-a razgandit.' },
    });
    assert.equal(cancelOkRes.status, 200);

    const refundRow = stack.db
      .prepare('SELECT refund_percent, refund_amount_cents FROM simulated_refunds WHERE order_id = ?')
      .get(order1.id);
    assert.ok(refundRow);
    assert.equal(refundRow.refund_percent, 90);
    assert.equal(refundRow.refund_amount_cents, Math.round(product.price_cents * 0.9));

    const order2Res = await stack.request('/api/orders', {
      method: 'POST',
      token: customer.token,
      headers: { 'Idempotency-Key': `e2e-cancel-fail-${crypto.randomUUID()}` },
      body: {
        shippingAddress: 'Str. Anularii nr. 2, Iasi',
        items: [{ productId: product.id, quantity: 1 }],
        autoDispatch: true,
      },
    });
    assert.ok(order2Res.status === 201 || order2Res.status === 200);
    const order2 = order2Res.body?.order ?? order2Res.body;

    await waitUntil(async () => {
      const check = await stack.request(`/api/orders/${order2.id}`, { token: customer.token });
      const current = check.body?.order ?? check.body;
      return current?.status === 'CONFIRMED';
    });

    await stack.requestSimulator('/api/simulator/send-callback', {
      method: 'POST',
      body: {
        orderId: order2.id,
        eventId: `evt-ship-cancel-${order2.id}`,
        eventType: 'ORDER_SHIPPED',
        trackingCode: 'AWB-CANCEL-409',
        count: 1,
      },
    });

    const cancelBlockedRes = await stack.request(`/api/orders/${order2.id}/cancel`, {
      method: 'POST',
      token: customer.token,
      body: { reason: 'Incercare tarzie de anulare.' },
    });
    assert.equal(cancelBlockedRes.status, 409);
  });

  it('serveste aplicatia SPA (index.html, styles.css, app.js)', async () => {
    stack = await startTestStack({ seed: false });

    const htmlRes = await stack.request('/');
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.text.includes('id="catalog-grid"'));
    assert.ok(htmlRes.text.includes('/app.js'));

    const cssRes = await stack.request('/styles.css');
    assert.equal(cssRes.status, 200);

    const jsRes = await stack.request('/app.js');
    assert.equal(jsRes.status, 200);
    assert.ok(jsRes.text.includes('loadCatalog'));
  });


});