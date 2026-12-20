import { ValidationError } from '../domain/validation.js';

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

export async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function parseJsonBody(rawBody) {
  if (!rawBody || !rawBody.trim()) {
    return {};
  }
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new ValidationError('JSON invalid in corpul cererii.');
  }
}

export class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    const clean = pattern.length > 1 && pattern.endsWith('/') ? pattern.slice(0, -1) : pattern;
    const segments = clean === '/' ? [] : clean.slice(1).split('/');
    this.routes.push({ method: method.toUpperCase(), segments, handler });
    return this;
  }

  get(pattern, handler) { return this.add('GET', pattern, handler); }
  post(pattern, handler) { return this.add('POST', pattern, handler); }
  put(pattern, handler) { return this.add('PUT', pattern, handler); }
  patch(pattern, handler) { return this.add('PATCH', pattern, handler); }
  delete(pattern, handler) { return this.add('DELETE', pattern, handler); }

  match(method, pathname) {
    const targetMethod = method.toUpperCase();
    const clean = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
    const pathSegments = clean === '/' ? [] : clean.slice(1).split('/');

    for (const route of this.routes) {
      if (route.method !== targetMethod || route.segments.length !== pathSegments.length) {
        continue;
      }

      const params = {};
      let ok = true;

      for (let i = 0; i < route.segments.length; i += 1) {
        const seg = route.segments[i];
        if (seg.startsWith(':')) {
          params[seg.slice(1)] = decodeURIComponent(pathSegments[i]);
        } else if (seg !== pathSegments[i]) {
          ok = false;
          break;
        }
      }

      if (ok) {
        return { handler: route.handler, params };
      }
    }

    return null;
  }
}

export function handleRouteError(res, err) {
  if (err?.statusCode >= 400 && err?.statusCode < 600) {
    sendJson(res, err.statusCode, {
      error: {
        code: err.code ?? 'REQUEST_ERROR',
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  const msg = err?.message ?? '';
  if (msg.includes('UNIQUE constraint failed')) {
    sendJson(res, 409, { error: { code: 'CONFLICT', message: 'Resursa exista deja.' } });
    return;
  }
  if (msg.includes('CHECK constraint failed') || msg.includes('FOREIGN KEY constraint failed')) {
    sendJson(res, 400, { error: { code: 'CONSTRAINT_VIOLATION', message: 'Date invalide.' } });
    return;
  }

  sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'Eroare interna de server.' } });
}
