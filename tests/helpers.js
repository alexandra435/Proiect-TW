import { seedDatabase } from '../scripts/seed.js';
import { createMarketplaceApp } from '../src/app.js';
import { createSimulatorApp } from '../src/simulator/app.js';

const DEMO_ALIASES = {
  customer: 'client@marketplace.local',
  client: 'client@marketplace.local',
  seller: 'seller1@marketplace.local',
  seller1: 'seller1@marketplace.local',
  seller2: 'seller2@marketplace.local',
  admin: 'admin@marketplace.local',
};

function listenServer(server, host) {
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(0, host, () => {
      server.off('error', onError);
      resolve(server.address().port);
    });
  });
}

async function closeServer(server) {
  if (!server?.listening) return;
  server.closeAllConnections?.();
  await new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function buildUrl(baseUrl, pathOrUrl, query) {
  const url = /^https?:\/\//i.test(pathOrUrl)
    ? new URL(pathOrUrl)
    : new URL(pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`, baseUrl);

  if (query && typeof query === 'object') {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

function createRequester(baseUrl) {
  return async function request(
    pathOrUrl,
    { method = 'GET', token = null, headers = {}, body, rawBody, query } = {},
  ) {
    const finalHeaders = { ...headers };
    if (token && !Object.keys(finalHeaders).some((k) => k.toLowerCase() === 'authorization')) {
      finalHeaders.Authorization = `Bearer ${token}`;
    }

    let payload;
    if (rawBody !== undefined) {
      payload = rawBody;
      if (!Object.keys(finalHeaders).some((k) => k.toLowerCase() === 'content-type')) {
        finalHeaders['Content-Type'] = 'application/json';
      }
    } else if (body !== undefined) {
      if (typeof body === 'string') {
        payload = body;
      } else {
        payload = JSON.stringify(body);
      }
      if (!Object.keys(finalHeaders).some((k) => k.toLowerCase() === 'content-type')) {
        finalHeaders['Content-Type'] = 'application/json';
      }
    }

    const res = await fetch(buildUrl(baseUrl, pathOrUrl, query), {
      method: method.toUpperCase(),
      headers: finalHeaders,
      ...(payload !== undefined ? { body: payload } : {}),
    });

    const text = await res.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    return {
      status: res.status,
      ok: res.ok,
      headers: res.headers,
      body: parsed,
      text,
    };
  };
}

export async function waitUntil(
  predicate,
  { timeoutMs = 3000, intervalMs = 25, message = 'Conditia nu a fost indeplinita in timp util.' } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;

  while (Date.now() <= deadline) {
    try {
      const value = await predicate();
      if (value) return value;
      lastError = null;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  if (lastError) {
    throw new Error(`${message} (ultima eroare: ${lastError.message})`);
  }
  throw new Error(message);
}

export async function startTestStack(options = {}) {
  const host = options.host ?? '127.0.0.1';
  const webhookSecret = options.webhookSecret ?? 'test-webhook-secret';
  const jwtSecret = options.jwtSecret ?? 'test-jwt-secret';
  const shouldSeed = options.seed !== false;

  const simulator = createSimulatorApp({ webhookSecret });
  let app = null;

  try {
    const simulatorPort = await listenServer(simulator.server, host);
    const simulatorUrl = `http://${host}:${simulatorPort}`;

    app = createMarketplaceApp({
      dbPath: ':memory:',
      host,
      port: 0,
      simulatorPort,
      simulatorUrl,
      webhookSecret,
      jwtSecret,
      ...(options.tokenTtlSeconds !== undefined ? { tokenTtlSeconds: options.tokenTtlSeconds } : {}),
      ...(options.ext ? { ext: options.ext } : {}),
      ...(options.publicDir ? { publicDir: options.publicDir } : {}),
      ...(options.appOverrides ?? {}),
    });

    const seedSummary = shouldSeed ? seedDatabase(app.db, { reset: false }) : null;
    const apiPort = await listenServer(app.server, host);
    const apiUrl = `http://${host}:${apiPort}`;

    const request = createRequester(apiUrl);
    const requestSimulator = createRequester(simulatorUrl);

    const simPatch = {
      callbackUrl: `${apiUrl}/api/webhooks/delivery`,
      ...(options.simulatorConfig ?? {}),
    };
    const cfgRes = await requestSimulator('/api/simulator/config', {
      method: 'POST',
      body: simPatch,
    });
    if (!cfgRes.ok) {
      throw new Error(`Configurarea simulatorului de test a esuat (HTTP ${cfgRes.status}).`);
    }
    simulator.reset();

    async function loginAs(emailOrRole, password = 'demo1234') {
      const email = DEMO_ALIASES[emailOrRole] ?? emailOrRole;
      const res = await request('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      if (res.status !== 200 || !res.body?.token) {
        throw new Error(
          `Autentificarea de test a esuat pentru '${email}' (HTTP ${res.status}): ${res.text}`,
        );
      }
      return {
        token: res.body.token,
        user: res.body.user,
        headers: { Authorization: `Bearer ${res.body.token}` },
      };
    }

    let closed = false;
    async function close() {
      if (closed) return;
      closed = true;
      app.server.closeAllConnections?.();
      await Promise.allSettled([app.close(), closeServer(simulator.server)]);
    }

    return {
      app,
      db: app.db,
      config: app.config,
      simulator,
      apiUrl,
      simulatorUrl,
      webhookSecret,
      seedSummary,
      request,
      requestSimulator,
      loginAs,
      close,
    };
  } catch (err) {
    if (app) {
      app.server.closeAllConnections?.();
      await app.close().catch(() => {});
    }
    await closeServer(simulator.server).catch(() => {});
    throw err;
  }
}
