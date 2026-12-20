import http from 'node:http';
import crypto from 'node:crypto';

const VALID_FAULT_MODES = new Set([
  'none',
  '429',
  '500',
  'timeout',
  'flaky_429',
  'flaky_500',
  'flaky_timeout',
]);

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON invalid în corpul cererii'));
      }
    });
    req.on('error', reject);
  });
}

function signWebhookPayload(rawBody, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clampInt(value, min, max, fallback) {
  const num = Number.parseInt(value, 10);
  if (Number.isNaN(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function createSimulatorApp({
  webhookSecret = 'dev-webhook-secret',
  defaultCallbackUrl = 'http://127.0.0.1:3000/api/webhooks/delivery',
} = {}) {
  const config = {
    faultMode: 'none',
    failFirstN: 2,
    retryAfterSeconds: 1,
    timeoutDelayMs: 1200,
    autoConfirmCallback: true,
    callbackDelayMs: 50,
    duplicateCallbackCount: 1,
    callbackUrl: defaultCallbackUrl,
  };

  let dispatchSequence = 0;
  const attemptsByKey = new Map();
  const dispatchedByKey = new Map();
  const eventLog = [];

  function logEvent(type, details = {}) {
    eventLog.unshift({
      at: new Date().toISOString(),
      type,
      ...details,
    });
    if (eventLog.length > 200) eventLog.length = 200;
  }

  async function sendCallbacksBatch({
    callbackUrl,
    eventId,
    orderId,
    eventType = 'SUPPLIER_CONFIRMED',
    trackingCode,
    count = 1,
  }) {
    const targetUrl = callbackUrl || config.callbackUrl;
    const total = clampInt(count, 1, 5, 1);
    const payload = {
      eventId,
      orderId,
      eventType,
      trackingCode,
      sentAt: new Date().toISOString(),
    };
    const rawBody = JSON.stringify(payload);
    const signature = signWebhookPayload(rawBody, webhookSecret);
    const results = [];

    for (let i = 1; i <= total; i += 1) {
      try {
        const response = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Webhook-Signature': signature,
          },
          body: rawBody,
          signal: AbortSignal.timeout(3000),
        });
        const text = await response.text();
        let body;
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
        results.push({ attempt: i, ok: response.ok, status: response.status, body });
      } catch (err) {
        results.push({ attempt: i, ok: false, status: 0, error: err.message });
      }
    }

    logEvent('CALLBACK_BATCH_SENT', {
      eventId,
      orderId,
      eventType,
      targetUrl,
      count: total,
      statuses: results.map((r) => r.status),
    });

    return { eventId, targetUrl, count: total, results };
  }

  function resolveFault(key) {
    const mode = config.faultMode;
    if (mode === 'none') return null;

    if (mode === '429' || mode === '500' || mode === 'timeout') {
      return mode;
    }

    const count = (attemptsByKey.get(key) || 0) + 1;
    attemptsByKey.set(key, count);

    if (count <= config.failFirstN) {
      if (mode === 'flaky_429') return '429';
      if (mode === 'flaky_500') return '500';
      if (mode === 'flaky_timeout') return 'timeout';
    }
    return null;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = req.method || 'GET';

    try {
      if (method === 'GET' && path === '/api/health') {
        return sendJson(res, 200, { status: 'ok', service: 'external-supplier-simulator' });
      }

      if (method === 'GET' && path === '/api/simulator/config') {
        return sendJson(res, 200, { config, eventLog: eventLog.slice(0, 50) });
      }

      if (method === 'POST' && path === '/api/simulator/config') {
        const patch = await readJsonBody(req);
        if (patch.faultMode !== undefined) {
          if (!VALID_FAULT_MODES.has(patch.faultMode)) {
            return sendJson(res, 400, {
              error: `faultMode invalid. Valori permise: ${[...VALID_FAULT_MODES].join(', ')}`,
            });
          }
          config.faultMode = patch.faultMode;
        }
        if (patch.failFirstN !== undefined) {
          config.failFirstN = clampInt(patch.failFirstN, 0, 20, config.failFirstN);
        }
        if (patch.retryAfterSeconds !== undefined) {
          config.retryAfterSeconds = clampInt(patch.retryAfterSeconds, 0, 30, config.retryAfterSeconds);
        }
        if (patch.timeoutDelayMs !== undefined) {
          config.timeoutDelayMs = clampInt(patch.timeoutDelayMs, 0, 10000, config.timeoutDelayMs);
        }
        if (patch.autoConfirmCallback !== undefined) {
          config.autoConfirmCallback = Boolean(patch.autoConfirmCallback);
        }
        if (patch.callbackDelayMs !== undefined) {
          config.callbackDelayMs = clampInt(patch.callbackDelayMs, 0, 5000, config.callbackDelayMs);
        }
        if (patch.duplicateCallbackCount !== undefined) {
          config.duplicateCallbackCount = clampInt(patch.duplicateCallbackCount, 1, 5, config.duplicateCallbackCount);
        }
        if (patch.callbackUrl) {
          config.callbackUrl = String(patch.callbackUrl);
        }
        if (patch.resetCounters) {
          attemptsByKey.clear();
          dispatchedByKey.clear();
        }
        logEvent('CONFIG_UPDATED', { config: { ...config } });
        return sendJson(res, 200, { config });
      }

      if (method === 'POST' && path === '/api/supplier/dispatch') {
        const body = await readJsonBody(req);
        const idempotencyKey =
          req.headers['x-idempotency-key'] ||
          body.idempotencyKey ||
          `order-${body.orderId || crypto.randomUUID()}`;

        const fault = resolveFault(String(idempotencyKey));
        if (fault === '429') {
          logEvent('DISPATCH_FAULT_429', { idempotencyKey, orderId: body.orderId });
          return sendJson(
            res,
            429,
            { error: 'Rate limit exceeded (simulat)', faultMode: config.faultMode },
            { 'Retry-After': String(config.retryAfterSeconds) }
          );
        }
        if (fault === '500') {
          logEvent('DISPATCH_FAULT_500', { idempotencyKey, orderId: body.orderId });
          return sendJson(res, 500, {
            error: 'Internal supplier error (simulat)',
            faultMode: config.faultMode,
          });
        }
        if (fault === 'timeout') {
          logEvent('DISPATCH_FAULT_TIMEOUT', {
            idempotencyKey,
            orderId: body.orderId,
            delayMs: config.timeoutDelayMs,
          });
          await sleep(config.timeoutDelayMs);
          if (res.writableEnded || res.destroyed) return;
          return sendJson(res, 504, { error: 'Supplier timeout (simulat)' });
        }

        if (dispatchedByKey.has(String(idempotencyKey))) {
          const existing = dispatchedByKey.get(String(idempotencyKey));
          logEvent('DISPATCH_DEDUPLICATED', { idempotencyKey, dispatchId: existing.dispatchId });
          return sendJson(res, 202, { ...existing, deduplicated: true });
        }

        dispatchSequence += 1;
        const dispatchId = `DSP-${String(dispatchSequence).padStart(5, '0')}`;
        const trackingCode = `AWB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        const record = {
          dispatchId,
          trackingCode,
          orderId: body.orderId,
          status: 'ACCEPTED',
          acceptedAt: new Date().toISOString(),
        };
        dispatchedByKey.set(String(idempotencyKey), record);
        logEvent('DISPATCH_ACCEPTED', { idempotencyKey, ...record });

        if (config.autoConfirmCallback && body.orderId !== undefined) {
          const callbackUrl = body.callbackUrl || config.callbackUrl;
          const eventId = `evt-confirm-${body.orderId}-${dispatchId}`;
          const count = config.duplicateCallbackCount;
          setTimeout(() => {
            sendCallbacksBatch({
              callbackUrl,
              eventId,
              orderId: body.orderId,
              eventType: 'SUPPLIER_CONFIRMED',
              trackingCode,
              count,
            }).catch(() => {});
          }, config.callbackDelayMs);
        }

        return sendJson(res, 202, { ...record, deduplicated: false });
      }

      if (method === 'POST' && path === '/api/simulator/send-callback') {
        const body = await readJsonBody(req);
        if (body.orderId === undefined) {
          return sendJson(res, 400, { error: 'orderId este obligatoriu' });
        }
        const eventId = body.eventId || `evt-manual-${crypto.randomUUID()}`;
        const trackingCode = body.trackingCode || `AWB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        const report = await sendCallbacksBatch({
          callbackUrl: body.callbackUrl || config.callbackUrl,
          eventId,
          orderId: body.orderId,
          eventType: body.eventType || 'SUPPLIER_CONFIRMED',
          trackingCode,
          count: clampInt(body.count ?? config.duplicateCallbackCount, 1, 5, 1),
        });
        return sendJson(res, 200, report);
      }

      return sendJson(res, 404, { error: `Ruta ${method} ${path} nu exista in simulator` });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'Eroare neasteptata in simulator' });
    }
  });

  return {
    server,
    getConfig: () => ({ ...config }),
    getEventLog: () => [...eventLog],
    reset() {
      attemptsByKey.clear();
      dispatchedByKey.clear();
      eventLog.length = 0;
    },
  };
}