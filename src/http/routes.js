import { getStateMachineMetadata } from '../domain/order-state-machine.js';
import { AppError, ValidationError } from '../domain/validation.js';
import { requireRole } from '../services/auth-service.js';
import { sendJson } from './router.js';

function auth(ctx, roles) {
  if (ctx.authError) throw ctx.authError;
  return requireRole(ctx.user, roles);
}

export function registerRoutes(
  router,
  { authService, catalogService, cartService, orderService, supplierClient },
) {
  // Public & metadata
  router.get('/api/health', ({ res }) => {
    sendJson(res, 200, {
      status: 'ok',
      service: 'marketplace-api',
      timestamp: new Date().toISOString(),
      circuit: supplierClient.getCircuitStatus(),
    });
  });

  router.get('/api/meta/state-machine', ({ res }) => sendJson(res, 200, getStateMachineMetadata()));

  // Auth
  router.get('/api/auth/demo-accounts', ({ res }) => {
    sendJson(res, 200, { accounts: authService.listDemoAccounts(), demoPassword: 'demo1234' });
  });

  router.post('/api/auth/register', ({ res, body }) => sendJson(res, 201, authService.register(body)));
  router.post('/api/auth/login', ({ res, body }) => sendJson(res, 200, authService.login(body)));

  router.get('/api/auth/me', (ctx) => {
    const actor = auth(ctx, ['customer', 'seller', 'admin']);
    const user = authService.getUserById(actor.id);
    if (!user) throw new AppError('Contul nu mai exista.', 401, 'UNAUTHORIZED');
    sendJson(ctx.res, 200, { user });
  });

  // Categories
  router.get('/api/categories', ({ res }) => sendJson(res, 200, { items: catalogService.listCategories() }));
  router.post('/api/categories', (ctx) => {
    auth(ctx, ['admin']);
    sendJson(ctx.res, 201, { category: catalogService.createCategory(ctx.body) });
  });

  // Products
  router.get('/api/products', ({ res, query }) => sendJson(res, 200, catalogService.listProducts(query)));
  router.get('/api/products/:id', ({ res, params }) => {
    sendJson(res, 200, { product: catalogService.getProductById(params.id) });
  });
  router.post('/api/products', (ctx) => {
    const actor = auth(ctx, ['seller', 'admin']);
    sendJson(ctx.res, 201, { product: catalogService.createProduct(actor, ctx.body) });
  });
  router.patch('/api/products/:id', (ctx) => {
    const actor = auth(ctx, ['seller', 'admin']);
    sendJson(ctx.res, 200, { product: catalogService.updateProduct(actor, ctx.params.id, ctx.body) });
  });

  // Cart
  router.get('/api/cart', (ctx) => {
    const actor = auth(ctx, ['customer']);
    sendJson(ctx.res, 200, cartService.getCart(actor.id));
  });
  router.put('/api/cart/items', (ctx) => {
    const actor = auth(ctx, ['customer']);
    sendJson(ctx.res, 200, cartService.upsertItem(actor.id, ctx.body));
  });
  router.delete('/api/cart/items/:productId', (ctx) => {
    const actor = auth(ctx, ['customer']);
    sendJson(ctx.res, 200, cartService.removeItem(actor.id, ctx.params.productId));
  });
  router.delete('/api/cart', (ctx) => {
    const actor = auth(ctx, ['customer']);
    sendJson(ctx.res, 200, cartService.clearCart(actor.id));
  });

  // Orders
  router.get('/api/orders', (ctx) => {
    const actor = auth(ctx, ['customer', 'seller', 'admin']);
    sendJson(ctx.res, 200, orderService.listOrders(ctx.query, actor));
  });
  router.get('/api/orders/:id', (ctx) => {
    const actor = auth(ctx, ['customer', 'seller', 'admin']);
    const result = orderService.getOrderById(ctx.params.id, actor);
    sendJson(ctx.res, 200, result?.order ? result : { order: result });
  });
  router.post('/api/orders', async (ctx) => {
    const actor = auth(ctx, ['customer']);
    const rawKey = ctx.headers['idempotency-key'] ?? ctx.body?.idempotencyKey;
    if (typeof rawKey !== 'string' || !rawKey.trim()) {
      throw new ValidationError("Header-ul 'Idempotency-Key' este obligatoriu.", { field: 'Idempotency-Key' });
    }
    const result = await orderService.createOrder(actor, ctx.body, rawKey.trim());
    const isReplay = Boolean(result?.idempotentReplay || result?.replayed || result?.created === false);
    sendJson(ctx.res, isReplay ? 200 : 201, result);
  });
  router.post('/api/orders/:id/dispatch', async (ctx) => {
    const actor = auth(ctx, ['seller', 'admin']);
    sendJson(ctx.res, 200, await orderService.dispatchOrder(ctx.params.id, actor));
  });
  router.post('/api/orders/:id/transition', (ctx) => {
    const actor = auth(ctx, ['seller', 'admin']);
    sendJson(
      ctx.res,
      200,
      orderService.transitionOrder(ctx.params.id, ctx.body?.targetState ?? ctx.body?.status, actor, ctx.body?.reason),
    );
  });
  router.post('/api/orders/:id/cancel', (ctx) => {
    const actor = auth(ctx, ['customer', 'admin']);
    sendJson(ctx.res, 200, orderService.cancelOrder(ctx.params.id, actor, ctx.body?.reason));
  });

  // Webhook
  router.post('/api/webhooks/delivery', (ctx) => {
    const signature = String(ctx.headers['x-webhook-signature'] ?? '');
    sendJson(ctx.res, 200, orderService.handleDeliveryCallback(ctx.rawBody, signature, ctx.body));
  });

  // Admin & EXT/STA Lab
  router.get('/api/admin/stats', (ctx) => {
    auth(ctx, ['admin']);
    sendJson(ctx.res, 200, { ...orderService.getDashboardStats(), circuit: supplierClient.getCircuitStatus() });
  });
  router.get('/api/admin/simulator/config', async (ctx) => {
    auth(ctx, ['admin']);
    sendJson(ctx.res, 200, await supplierClient.getSimulatorConfig());
  });
  router.post('/api/admin/simulator/config', async (ctx) => {
    auth(ctx, ['admin']);
    sendJson(ctx.res, 200, await supplierClient.updateSimulatorConfig(ctx.body));
  });
  router.post('/api/admin/simulator/callback', async (ctx) => {
    auth(ctx, ['admin']);
    const payload = { ...ctx.body };
    if (payload.count === undefined && payload.duplicateCount !== undefined) {
      payload.count = payload.duplicateCount;
    }
    sendJson(ctx.res, 200, await supplierClient.triggerSimulatorCallback(payload));
  });
  router.post('/api/admin/circuit/reset', (ctx) => {
    auth(ctx, ['admin']);
    sendJson(ctx.res, 200, { circuit: supplierClient.resetCircuit() });
  });

  return router;
}
