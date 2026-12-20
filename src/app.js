import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { loadConfig } from './config.js';
import { AppDatabase } from './db/database.js';
import { AppError } from './domain/validation.js';
import { Router, handleRouteError, parseJsonBody, readRawBody, sendJson } from './http/router.js';
import { registerRoutes } from './http/routes.js';
import { AuthService } from './services/auth-service.js';
import { CartService } from './services/cart-service.js';
import { CatalogService } from './services/catalog-service.js';
import { ExternalSupplierClient } from './services/external-supplier-client.js';
import * as orderServiceModule from './services/order-service.js';

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key, X-Webhook-Signature',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function createMissingOrderService() {
  return new Proxy({ isPlaceholder: true }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => {
        throw new AppError('OrderService nu este inca implementat.', 501, 'ORDER_SERVICE_NOT_IMPLEMENTED');
      };
    },
  });
}

function extractAuth(req, authService) {
  const header = req.headers.authorization;
  if (!header) return { user: null, authError: null };

  const match = /^Bearer\s+(.+)$/i.exec(String(header).trim());
  if (!match) {
    return { user: null, authError: new AppError('Header Authorization invalid.', 401, 'INVALID_TOKEN') };
  }
  try {
    return { user: authService.verifyToken(match[1]), authError: null };
  } catch (err) {
    return { user: null, authError: err };
  }
}

const isFile = (filePath) => {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
};

function serveStatic(res, method, publicDir, pathname) {
  let relPath;
  try {
    relPath = decodeURIComponent(pathname) === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    return sendJson(res, 400, { error: { code: 'BAD_REQUEST', message: 'URL invalid.' } });
  }

  const root = path.resolve(publicDir);
  let target = path.resolve(root, relPath);
  if (target !== root && !target.startsWith(root + path.sep)) {
    return sendJson(res, 403, { error: { code: 'FORBIDDEN', message: 'Acces interzis.' } });
  }

  if (!isFile(target)) {
    const fallback = path.join(root, 'index.html');
    if (!path.extname(relPath) && isFile(fallback)) {
      target = fallback;
    } else {
      return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `Resursa ${pathname} nu exista.` } });
    }
  }

  const content = fs.readFileSync(target);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(target).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': content.length,
    'Cache-Control': 'no-cache',
  });
  res.end(method === 'HEAD' ? undefined : content);
}

export function createMarketplaceApp(overrides = {}) {
  const config = loadConfig(overrides);
  const ownsDb = !overrides.db;
  const db = overrides.db ?? new AppDatabase(config.dbPath);

  const authService = overrides.authService ?? new AuthService(db, config);
  const catalogService = overrides.catalogService ?? new CatalogService(db);
  const cartService = overrides.cartService ?? new CartService(db);
  const supplierClient =
    overrides.supplierClient ??
    new ExternalSupplierClient(db, config, {
      ...(overrides.fetchImpl ? { fetchImpl: overrides.fetchImpl } : {}),
      ...(overrides.randomImpl ? { randomImpl: overrides.randomImpl } : {}),
    });

  const OrderServiceClass = orderServiceModule.OrderService;
  const orderService =
    overrides.orderService ??
    (typeof OrderServiceClass === 'function'
      ? new OrderServiceClass(db, config, supplierClient)
      : createMissingOrderService());

  const router = registerRoutes(new Router(), {
    authService,
    catalogService,
    cartService,
    orderService,
    supplierClient,
  });

  const publicDir = overrides.publicDir ?? path.join(config.rootDir, 'public');

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);

    const method = (req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || `${config.host}:${config.port}`}`);
    const { pathname } = url;

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const matched = router.match(method, pathname);
      if (!matched) {
        return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `Ruta ${method} ${pathname} nu exista.` } });
      }
      try {
        const rawBody = BODY_METHODS.has(method) ? await readRawBody(req) : '';
        const body = BODY_METHODS.has(method) ? parseJsonBody(rawBody) : {};
        const { user, authError } = extractAuth(req, authService);

        await matched.handler({
          req,
          res,
          url,
          params: matched.params,
          query: Object.fromEntries(url.searchParams.entries()),
          headers: req.headers,
          user,
          authError,
          rawBody,
          body,
        });
      } catch (err) {
        if (!res.headersSent) handleRouteError(res, err);
      }
      return;
    }

    if (method === 'GET' || method === 'HEAD') {
      return serveStatic(res, method, publicDir, pathname);
    }

    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `Ruta ${method} ${pathname} nu exista.` } });
  });

  async function close() {
    if (server.listening) {
      await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
    if (ownsDb) db.close();
  }

  return {
    server,
    config,
    db,
    router,
    services: { authService, catalogService, cartService, supplierClient, orderService },
    authService,
    catalogService,
    cartService,
    supplierClient,
    orderService,
    close,
  };
}
