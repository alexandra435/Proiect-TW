import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AuthService } from '../src/services/auth-service.js';
import { startTestStack } from './helpers.js';

describe('RBAC, Autentificare si Validari (M2)', () => {
  let stack;
  let customer;
  let seller1;
  let seller2;
  let admin;

  before(async () => {
    stack = await startTestStack();
    customer = await stack.loginAs('client@marketplace.local');
    seller1 = await stack.loginAs('seller1@marketplace.local');
    seller2 = await stack.loginAs('seller2@marketplace.local');
    admin = await stack.loginAs('admin@marketplace.local');
  });

  after(async () => {
    await stack?.close();
  });

  test('401 pentru cereri neautentificate, token JWT invalid/expirat si credentiale gresite', async () => {
    const protectedEndpoints = [
      { method: 'GET', path: '/api/auth/me' },
      { method: 'GET', path: '/api/cart' },
      { method: 'PUT', path: '/api/cart/items', body: { productId: 1, quantity: 1 } },
      { method: 'POST', path: '/api/products', body: {} },
      { method: 'PATCH', path: '/api/products/1', body: { stock: 5 } },
      { method: 'POST', path: '/api/categories', body: { slug: 'test-unauth', name: 'Test' } },
      { method: 'GET', path: '/api/orders' },
      { method: 'POST', path: '/api/orders', body: {} },
      { method: 'GET', path: '/api/admin/stats' },
      { method: 'POST', path: '/api/admin/circuit/reset' },
    ];

    for (const ep of protectedEndpoints) {
      const res = await stack.request(ep.path, { method: ep.method, body: ep.body });
      assert.equal(res.status, 401, `${ep.method} ${ep.path} fara token trebuie sa returneze 401`);
      assert.equal(res.body?.error?.code, 'UNAUTHORIZED');
    }

    const badHeader = await stack.request('/api/auth/me', {
      headers: { Authorization: 'Basic abc123' },
    });
    assert.equal(badHeader.status, 401);
    assert.equal(badHeader.body?.error?.code, 'INVALID_TOKEN');

    const badToken = await stack.request('/api/auth/me', {
      token: 'nu.este.un-jwt-valid',
    });
    assert.equal(badToken.status, 401);
    assert.equal(badToken.body?.error?.code, 'INVALID_TOKEN');

    const expiredAuth = new AuthService(stack.db, {
      jwtSecret: stack.config.jwtSecret,
      tokenTtlSeconds: -10,
    });
    const expiredToken = expiredAuth.signToken(customer.user);
    const expiredRes = await stack.request('/api/auth/me', { token: expiredToken });
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.body?.error?.code, 'TOKEN_EXPIRED');

    const badLogin = await stack.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'client@marketplace.local', password: 'parola-gresita' },
    });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.body?.error?.code, 'INVALID_CREDENTIALS');

    const health = await stack.request('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body?.status, 'ok');

    const meta = await stack.request('/api/meta/state-machine');
    assert.equal(meta.status, 200);
    assert.equal(meta.body?.states?.length, 8);
  });

  test('inregistrare: blocheaza rolul admin (403), respinge email duplicat (409) si permite customer/seller (201)', async () => {
    const adminAttempt = await stack.request('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'hacker-admin@marketplace.local',
        password: 'password123',
        fullName: 'Tentativa Admin',
        role: 'admin',
      },
    });
    assert.equal(adminAttempt.status, 403);
    assert.equal(adminAttempt.body?.error?.code, 'FORBIDDEN_ROLE');

    const invalidRole = await stack.request('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'weird-role@marketplace.local',
        password: 'password123',
        fullName: 'Rol Invalid',
        role: 'superadmin',
      },
    });
    assert.equal(invalidRole.status, 400);
    assert.equal(invalidRole.body?.error?.code, 'VALIDATION_ERROR');

    const newCustomer = await stack.request('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'new-customer@marketplace.local',
        password: 'password123',
        fullName: 'Client Nou Test',
        role: 'customer',
      },
    });
    assert.equal(newCustomer.status, 201);
    assert.ok(newCustomer.body?.token);
    assert.equal(newCustomer.body?.user?.role, 'customer');

    const meRes = await stack.request('/api/auth/me', { token: newCustomer.body.token });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body?.user?.email, 'new-customer@marketplace.local');

    const duplicate = await stack.request('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'new-customer@marketplace.local',
        password: 'password123',
        fullName: 'Client Duplicat',
      },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body?.error?.code, 'EMAIL_ALREADY_EXISTS');

    const newSeller = await stack.request('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'new-seller@marketplace.local',
        password: 'password123',
        fullName: 'Vanzator Nou Test',
        role: 'seller',
      },
    });
    assert.equal(newSeller.status, 201);
    assert.equal(newSeller.body?.user?.role, 'seller');
  });

  test('403 pentru customer pe toate rutele privilegiate de seller si admin', async () => {
    const forbiddenForCustomer = [
      {
        method: 'POST',
        path: '/api/products',
        body: {
          name: 'Produs Interzis',
          categoryId: 1,
          priceCents: 1000,
          stock: 5,
          sku: 'SKU-FORBID-01',
        },
      },
      { method: 'PATCH', path: '/api/products/1', body: { stock: 99 } },
      { method: 'POST', path: '/api/categories', body: { slug: 'forbidden-cat', name: 'Interzis' } },
      { method: 'POST', path: '/api/orders/1/dispatch' },
      { method: 'POST', path: '/api/orders/1/transition', body: { targetState: 'SHIPPED' } },
      { method: 'GET', path: '/api/admin/stats' },
      { method: 'GET', path: '/api/admin/simulator/config' },
      { method: 'POST', path: '/api/admin/simulator/config', body: { faultMode: '500' } },
      { method: 'POST', path: '/api/admin/simulator/callback', body: { orderId: 1 } },
      { method: 'POST', path: '/api/admin/circuit/reset' },
    ];

    for (const ep of forbiddenForCustomer) {
      const res = await stack.request(ep.path, {
        method: ep.method,
        token: customer.token,
        body: ep.body,
      });
      assert.equal(res.status, 403, `customer nu trebuie sa aiba acces la ${ep.method} ${ep.path}`);
      assert.equal(res.body?.error?.code, 'FORBIDDEN');
    }
  });

  test('izolare intre vanzatori (seller2 vs produs seller1 -> 403) si separare roluri seller/admin', async () => {
    const created = await stack.request('/api/products', {
      method: 'POST',
      token: seller1.token,
      body: {
        name: 'Tastatura Mecanica Seller1',
        description: 'Produs creat de seller1 pentru test de ownership',
        categoryId: 1,
        priceCents: 35000,
        stock: 10,
        sku: 'SKU-OWN-S1-001',
      },
    });
    assert.equal(created.status, 201);
    const productId = created.body?.product?.id;
    assert.ok(productId);
    assert.equal(created.body.product.sellerId, seller1.user.id);

    const ownUpdate = await stack.request(`/api/products/${productId}`, {
      method: 'PATCH',
      token: seller1.token,
      body: { priceCents: 34000, stock: 12 },
    });
    assert.equal(ownUpdate.status, 200);
    assert.equal(ownUpdate.body?.product?.priceCents, 34000);
    assert.equal(ownUpdate.body?.product?.stock, 12);

    const crossSellerUpdate = await stack.request(`/api/products/${productId}`, {
      method: 'PATCH',
      token: seller2.token,
      body: { priceCents: 100 },
    });
    assert.equal(crossSellerUpdate.status, 403);
    assert.equal(crossSellerUpdate.body?.error?.code, 'FORBIDDEN_OWNERSHIP');

    const adminUpdate = await stack.request(`/api/products/${productId}`, {
      method: 'PATCH',
      token: admin.token,
      body: { stock: 15 },
    });
    assert.equal(adminUpdate.status, 200);
    assert.equal(adminUpdate.body?.product?.stock, 15);

    const sellerForbidden = [
      { method: 'GET', path: '/api/cart' },
      { method: 'PUT', path: '/api/cart/items', body: { productId, quantity: 1 } },
      { method: 'POST', path: '/api/orders', headers: { 'Idempotency-Key': 'k-seller' }, body: {} },
      { method: 'POST', path: '/api/categories', body: { slug: 'seller-cat', name: 'Seller Cat' } },
      { method: 'GET', path: '/api/admin/stats' },
      { method: 'POST', path: '/api/admin/circuit/reset' },
    ];
    for (const ep of sellerForbidden) {
      const res = await stack.request(ep.path, {
        method: ep.method,
        token: seller1.token,
        headers: ep.headers,
        body: ep.body,
      });
      assert.equal(res.status, 403, `seller nu trebuie sa aiba acces la ${ep.method} ${ep.path}`);
      assert.equal(res.body?.error?.code, 'FORBIDDEN');
    }

    const adminCartForbidden = await stack.request('/api/cart', { token: admin.token });
    assert.equal(adminCartForbidden.status, 403);

    const adminCategory = await stack.request('/api/categories', {
      method: 'POST',
      token: admin.token,
      body: { slug: 'categorie-admin-rbac', name: 'Categorie Admin RBAC', description: 'Test' },
    });
    assert.equal(adminCategory.status, 201);

    const adminSimConfig = await stack.request('/api/admin/simulator/config', { token: admin.token });
    assert.equal(adminSimConfig.status, 200);
    assert.ok(adminSimConfig.body?.config);

    const adminCircuitReset = await stack.request('/api/admin/circuit/reset', {
      method: 'POST',
      token: admin.token,
    });
    assert.equal(adminCircuitReset.status, 200);
    assert.equal(adminCircuitReset.body?.circuit?.state, 'CLOSED');
  });

  test('validare payload (400) si resurse inexistente (404)', async () => {
    const malformedJson = await stack.request('/api/auth/login', {
      method: 'POST',
      rawBody: '{ invalid json',
    });
    assert.equal(malformedJson.status, 400);
    assert.equal(malformedJson.body?.error?.code, 'VALIDATION_ERROR');

    const badEmail = await stack.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'not-an-email', password: 'password123', fullName: 'Test User' },
    });
    assert.equal(badEmail.status, 400);

    const shortPassword = await stack.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'shortpass@marketplace.local', password: '123', fullName: 'Test User' },
    });
    assert.equal(shortPassword.status, 400);

    const invalidProductPayloads = [
      { name: 'A', categoryId: 1, priceCents: 1000, stock: 5, sku: 'SKU-BAD-1' },
      { name: 'Pret Zero', categoryId: 1, priceCents: 0, stock: 5, sku: 'SKU-BAD-2' },
      { name: 'Pret Negativ', categoryId: 1, priceCents: -50, stock: 5, sku: 'SKU-BAD-3' },
      { name: 'Stoc Negativ', categoryId: 1, priceCents: 1000, stock: -1, sku: 'SKU-BAD-4' },
      { name: 'SKU Scurt', categoryId: 1, priceCents: 1000, stock: 5, sku: 'X' },
      { name: 'Cat Invalida', categoryId: 'abc', priceCents: 1000, stock: 5, sku: 'SKU-BAD-6' },
    ];
    for (const payload of invalidProductPayloads) {
      const res = await stack.request('/api/products', {
        method: 'POST',
        token: seller1.token,
        body: payload,
      });
      assert.equal(res.status, 400, `Payload invalid produs trebuie respins cu 400: ${JSON.stringify(payload)}`);
      assert.equal(res.body?.error?.code, 'VALIDATION_ERROR');
    }

    const emptyPatch = await stack.request('/api/products/1', {
      method: 'PATCH',
      token: admin.token,
      body: {},
    });
    assert.equal(emptyPatch.status, 400);

    const badCartQty = await stack.request('/api/cart/items', {
      method: 'PUT',
      token: customer.token,
      body: { productId: 1, quantity: 0 },
    });
    assert.equal(badCartQty.status, 400);

    const missingIdemKey = await stack.request('/api/orders', {
      method: 'POST',
      token: customer.token,
      body: { shippingAddress: 'Str. Test nr. 1, Bucuresti' },
    });
    assert.equal(missingIdemKey.status, 400);
    assert.equal(missingIdemKey.body?.error?.code, 'VALIDATION_ERROR');
    assert.equal(missingIdemKey.body?.error?.details?.field, 'Idempotency-Key');

    const badProductId = await stack.request('/api/products/not-a-number');
    assert.equal(badProductId.status, 400);

    const missingProduct = await stack.request('/api/products/999999');
    assert.equal(missingProduct.status, 404);
    assert.equal(missingProduct.body?.error?.code, 'PRODUCT_NOT_FOUND');
  });

  test('stoc insuficient (409 INSUFFICIENT_STOCK) si constrangeri DB / rollback atomic de tranzactii', async () => {
    const limited = await stack.request('/api/products', {
      method: 'POST',
      token: seller1.token,
      body: {
        name: 'Produs Stoc Limitat',
        categoryId: 1,
        priceCents: 12000,
        stock: 3,
        sku: 'SKU-STOCK-LIM-01',
      },
    });
    assert.equal(limited.status, 201);
    const limitedId = limited.body.product.id;

    const overStock = await stack.request('/api/cart/items', {
      method: 'PUT',
      token: customer.token,
      body: { productId: limitedId, quantity: 5 },
    });
    assert.equal(overStock.status, 409);
    assert.equal(overStock.body?.error?.code, 'INSUFFICIENT_STOCK');
    assert.equal(overStock.body?.error?.details?.availableStock, 3);
    assert.equal(overStock.body?.error?.details?.requestedQuantity, 5);

    const validAdd = await stack.request('/api/cart/items', {
      method: 'PUT',
      token: customer.token,
      body: { productId: limitedId, quantity: 2 },
    });
    assert.equal(validAdd.status, 200);
    assert.equal(validAdd.body?.totalItems, 2);

    const overUpdate = await stack.request('/api/cart/items', {
      method: 'PUT',
      token: customer.token,
      body: { productId: limitedId, quantity: 4 },
    });
    assert.equal(overUpdate.status, 409);
    assert.equal(overUpdate.body?.error?.code, 'INSUFFICIENT_STOCK');

    const cartAfter = await stack.request('/api/cart', { token: customer.token });
    assert.equal(cartAfter.status, 200);
    assert.equal(cartAfter.body?.items?.find((i) => i.productId === limitedId)?.quantity, 2);

    const outOfStock = await stack.request('/api/products', {
      method: 'POST',
      token: seller1.token,
      body: {
        name: 'Produs Epuizat',
        categoryId: 1,
        priceCents: 5000,
        stock: 0,
        sku: 'SKU-STOCK-ZERO-01',
      },
    });
    assert.equal(outOfStock.status, 201);

    const addZeroStock = await stack.request('/api/cart/items', {
      method: 'PUT',
      token: customer.token,
      body: { productId: outOfStock.body.product.id, quantity: 1 },
    });
    assert.equal(addZeroStock.status, 409);
    assert.equal(addZeroStock.body?.error?.code, 'INSUFFICIENT_STOCK');

    // Invarianta INV-01 la nivel de schema SQLite: CHECK (stock >= 0) si CHECK (price_cents > 0)
    assert.throws(
      () => stack.db.prepare('UPDATE products SET stock = -1 WHERE id = ?').run(limitedId),
      /CHECK constraint failed/i,
    );
    assert.throws(
      () => stack.db.prepare('UPDATE products SET price_cents = 0 WHERE id = ?').run(limitedId),
      /CHECK constraint failed/i,
    );

    // Atomicitate tranzactie: rollback complet la eroare
    assert.throws(() => {
      stack.db.transaction(() => {
        stack.db.prepare('UPDATE products SET stock = 1 WHERE id = ?').run(limitedId);
        throw new Error('Eroare simulata in tranzactie');
      });
    }, /Eroare simulata/);

    const rowAfterRollback = stack.db.prepare('SELECT stock FROM products WHERE id = ?').get(limitedId);
    assert.equal(rowAfterRollback.stock, 3);
  });
});
