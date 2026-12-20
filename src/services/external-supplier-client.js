import crypto from 'node:crypto';
import { AppError } from '../domain/validation.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

export class ExternalSupplierClient {
  constructor(db, config, options = {}) {
    this.db = db;
    this.config = config;
    this.fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);
    this.randomImpl = options.randomImpl || Math.random;

    const ext = config?.ext || {};
    this.maxRetries = Number.isInteger(ext.maxRetries) ? ext.maxRetries : 3;
    this.baseDelayMs = Number.isFinite(ext.baseDelayMs) ? ext.baseDelayMs : 120;
    this.maxDelayMs = Number.isFinite(ext.maxDelayMs) ? ext.maxDelayMs : 1200;
    this.timeoutMs = Number.isFinite(ext.timeoutMs) ? ext.timeoutMs : 800;
    this.circuitFailureThreshold = Number.isInteger(ext.circuitFailureThreshold)
      ? ext.circuitFailureThreshold
      : 5;
    this.circuitResetMs = Number.isFinite(ext.circuitResetMs) ? ext.circuitResetMs : 5000;

    this.circuit = {
      state: 'CLOSED', // CLOSED | OPEN | HALF_OPEN
      consecutiveFailures: 0,
      openedAt: null,
      lastError: null,
    };

    this.insertAttemptStmt = this.db.prepare(`
      INSERT INTO external_attempts (
        order_id, attempt_number, endpoint, http_status, outcome, latency_ms, retry_after_ms, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
  }

  getCircuitStatus() {
    this.#refreshCircuitState();
    return {
      state: this.circuit.state,
      consecutiveFailures: this.circuit.consecutiveFailures,
      openedAt: this.circuit.openedAt ? new Date(this.circuit.openedAt).toISOString() : null,
      resetMs: this.circuitResetMs,
      lastError: this.circuit.lastError,
    };
  }

  resetCircuit() {
    this.circuit = {
      state: 'CLOSED',
      consecutiveFailures: 0,
      openedAt: null,
      lastError: null,
    };
    return this.getCircuitStatus();
  }

  #refreshCircuitState() {
    if (this.circuit.state === 'OPEN' && this.circuit.openedAt !== null) {
      if (Date.now() - this.circuit.openedAt >= this.circuitResetMs) {
        this.circuit.state = 'HALF_OPEN';
      }
    }
  }

  #recordCircuitSuccess() {
    this.circuit.state = 'CLOSED';
    this.circuit.consecutiveFailures = 0;
    this.circuit.openedAt = null;
    this.circuit.lastError = null;
  }

  #recordCircuitFailure(message) {
    this.circuit.consecutiveFailures += 1;
    this.circuit.lastError = message;

    if (
      this.circuit.state === 'HALF_OPEN' ||
      this.circuit.consecutiveFailures >= this.circuitFailureThreshold
    ) {
      this.circuit.state = 'OPEN';
      this.circuit.openedAt = Date.now();
    }
  }

  #logAttempt({
    orderId,
    attemptNumber,
    endpoint,
    httpStatus = null,
    outcome,
    latencyMs = 0,
    retryAfterMs = null,
    errorMessage = null,
  }) {
    this.insertAttemptStmt.run(
      orderId,
      attemptNumber,
      endpoint,
      httpStatus,
      outcome,
      Math.max(0, Math.round(latencyMs)),
      retryAfterMs,
      errorMessage,
    );
  }

  #computeBackoffMs(attemptIndex, retryAfterMs) {
    if (retryAfterMs !== null) {
      return Math.min(this.maxDelayMs, retryAfterMs);
    }
    const exp = this.baseDelayMs * 2 ** attemptIndex;
    const jitter = Math.round(this.randomImpl() * this.baseDelayMs);
    return Math.min(this.maxDelayMs, exp + jitter);
  }

  #buildHeaders(extraHeaders = {}) {
    return {
      'content-type': 'application/json',
      ...(this.config?.webhookSecret ? { 'x-webhook-secret': this.config.webhookSecret } : {}),
      ...extraHeaders,
    };
  }

  async dispatchOrder(order, items = []) {
    const endpoint = `${this.config.simulatorUrl}/api/supplier/dispatch`;
    const idempotencyKey = `dispatch-${order.id}-${order.idempotency_key || crypto.randomUUID()}`;
    const payload = {
      orderId: order.id,
      orderNumber: order.order_number,
      customerId: order.customer_id,
      shippingAddress: order.shipping_address,
      totalCents: order.total_cents,
      items: items.map((item) => ({
        productId: item.product_id,
        sellerId: item.seller_id,
        sku: item.sku,
        quantity: item.quantity,
        unitPriceCents: item.unit_price_cents,
      })),
    };

    const maxAttempts = 1 + this.maxRetries;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      this.#refreshCircuitState();
      if (this.circuit.state === 'OPEN') {
        const err = new AppError(
          'Circuit breaker deschis pentru serviciul extern de livrare.',
          503,
          'CIRCUIT_OPEN',
          { circuit: this.getCircuitStatus() },
        );
        this.#logAttempt({
          orderId: order.id,
          attemptNumber: attempt,
          endpoint,
          outcome: 'CIRCUIT_OPEN',
          errorMessage: err.message,
        });
        throw err;
      }

      const startedAt = Date.now();
      try {
        const response = await this.fetchImpl(endpoint, {
          method: 'POST',
          headers: this.#buildHeaders({ 'idempotency-key': idempotencyKey, 'x-idempotency-key': idempotencyKey }),
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        const latencyMs = Date.now() - startedAt;
        let body = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }

        if (response.ok) {
          this.#recordCircuitSuccess();
          this.#logAttempt({
            orderId: order.id,
            attemptNumber: attempt,
            endpoint,
            httpStatus: response.status,
            outcome: 'SUCCESS',
            latencyMs,
          });
          return {
            accepted: true,
            attempts: attempt,
            dispatchId: body?.dispatchId || body?.dispatch_id || null,
            trackingCode: body?.trackingCode || body?.tracking_code || null,
            raw: body,
          };
        }

        const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'));
        const isRetryable = response.status === 429 || response.status >= 500;
        const message = body?.error || body?.message || `HTTP ${response.status} de la simulator.`;

        this.#logAttempt({
          orderId: order.id,
          attemptNumber: attempt,
          endpoint,
          httpStatus: response.status,
          outcome: isRetryable ? 'RETRYABLE_ERROR' : 'CLIENT_ERROR',
          latencyMs,
          retryAfterMs,
          errorMessage: message,
        });

        if (!isRetryable) {
          this.#recordCircuitFailure(message);
          throw new AppError(message, response.status, 'SUPPLIER_REJECTED', { attempts: attempt });
        }

        lastError = new AppError(message, 502, 'SUPPLIER_UNAVAILABLE', {
          attempts: attempt,
          httpStatus: response.status,
        });

        if (attempt < maxAttempts) {
          await sleep(this.#computeBackoffMs(attempt - 1, retryAfterMs));
        }
      } catch (err) {
        const latencyMs = Date.now() - startedAt;
        if (err instanceof AppError && err.code === 'SUPPLIER_REJECTED') {
          throw err;
        }

        const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
        const message = isTimeout
          ? `Timeout (${this.timeoutMs}ms) la apelul către simulator.`
          : err?.message || 'Eroare de rețea la apelul către simulator.';

        this.#logAttempt({
          orderId: order.id,
          attemptNumber: attempt,
          endpoint,
          httpStatus: null,
          outcome: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
          latencyMs,
          errorMessage: message,
        });

        lastError =
          err instanceof AppError
            ? err
            : new AppError(message, 504, isTimeout ? 'SUPPLIER_TIMEOUT' : 'SUPPLIER_NETWORK_ERROR', {
                attempts: attempt,
              });

        if (attempt < maxAttempts) {
          await sleep(this.#computeBackoffMs(attempt - 1, null));
        }
      }
    }

    this.#recordCircuitFailure(lastError?.message || 'Eșec repetat la livrare.');
    throw new AppError(
      lastError?.message || `Serviciul extern a eșuat după ${maxAttempts} încercări.`,
      502,
      'SUPPLIER_RETRY_EXHAUSTED',
      { attempts: maxAttempts, circuit: this.getCircuitStatus() },
    );
  }

  async getSimulatorConfig() {
    const res = await this.fetchImpl(`${this.config.simulatorUrl}/api/simulator/config`, {
      headers: this.#buildHeaders(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new AppError('Nu s-a putut citi configurația simulatorului.', res.status, 'SIMULATOR_ERROR');
    }
    return res.json();
  }

  async updateSimulatorConfig(patch) {
    const res = await this.fetchImpl(`${this.config.simulatorUrl}/api/simulator/config`, {
      method: 'POST',
      headers: this.#buildHeaders(),
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new AppError('Nu s-a putut actualiza simulatorul.', res.status, 'SIMULATOR_ERROR');
    }
    return res.json();
  }

  async triggerSimulatorCallback(payload) {
    const res = await this.fetchImpl(`${this.config.simulatorUrl}/api/simulator/send-callback`, {
      method: 'POST',
      headers: this.#buildHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new AppError('Nu s-a putut declanșa callback-ul în simulator.', res.status, 'SIMULATOR_ERROR');
    }
    return res.json();
  }
}
