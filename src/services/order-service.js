import crypto from 'node:crypto';
import { AppError, ValidationError, validateNonEmptyString, validatePositiveInt } from '../domain/validation.js';
import {
  CALLBACK_EVENT_TO_STATE,
  ORDER_STATES,
  assertValidTransition,
  getDeliveryStatusForState,
} from '../domain/order-state-machine.js';
import { evaluateCancellationPolicy } from '../domain/cancellation-policy.js';

export function signWebhookPayload(payload, secret) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return crypto.createHmac('sha256', secret || 'dev-webhook-secret').update(raw).digest('hex');
}

export function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || typeof signatureHeader !== 'string') return false;
  const normalized = signatureHeader.startsWith('sha256=')
    ? signatureHeader.slice('sha256='.length)
    : signatureHeader;
  const expected = signWebhookPayload(rawBody, secret);

  const a = Buffer.from(normalized, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export class OrderService {
  constructor(db, config, supplierClient) {
    this.db = db;
    this.config = config;
    this.supplierClient = supplierClient;
  }

  #recordTransition(orderId, fromStatus, toStatus, actor, reason = '') {
    this.db
      .prepare(`
        INSERT INTO order_transitions (order_id, from_status, to_status, actor_id, actor_role, reason)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        orderId,
        fromStatus,
        toStatus,
        actor?.id ?? null,
        actor?.role || 'system',
        reason,
      );
  }

  getOrderById(orderId, actor = null) {
    const id = validatePositiveInt(orderId, 'id');
    const order = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!order) {
      throw new AppError('Comanda nu a fost găsită.', 404, 'ORDER_NOT_FOUND');
    }

    if (actor && actor.role === 'customer' && order.customer_id !== actor.id) {
      throw new AppError('Nu ai acces la această comandă.', 403, 'FORBIDDEN');
    }

    if (actor && actor.role === 'seller') {
      const ownsItem = this.db
        .prepare('SELECT 1 FROM order_items WHERE order_id = ? AND seller_id = ? LIMIT 1')
        .get(id, actor.id);
      if (!ownsItem) {
        throw new AppError('Nu ai acces la această comandă.', 403, 'FORBIDDEN');
      }
    }

    const items = this.db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(id);
    const transitions = this.db
      .prepare('SELECT * FROM order_transitions WHERE order_id = ? ORDER BY id')
      .all(id);
    const attempts = this.db
      .prepare('SELECT * FROM external_attempts WHERE order_id = ? ORDER BY id')
      .all(id);
    const callbacks = this.db
      .prepare('SELECT * FROM processed_callbacks WHERE order_id = ? ORDER BY id')
      .all(id);
    const refund =
      this.db.prepare('SELECT * FROM simulated_refunds WHERE order_id = ?').get(id) || null;

    return {
      ...order,
      items,
      transitions,
      attempts,
      callbacks,
      refund,
    };
  }

  listOrders(query = {}, actor = null) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const offset = (page - 1) * pageSize;

    const where = [];
    const params = [];

    if (actor?.role === 'customer') {
      where.push('o.customer_id = ?');
      params.push(actor.id);
    } else if (actor?.role === 'seller') {
      where.push('EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.seller_id = ?)');
      params.push(actor.id);
    }

    if (query.status) {
      where.push('o.status = ?');
      params.push(query.status);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM orders o ${whereSql}`)
      .get(...params).cnt;

    const rows = this.db
      .prepare(`
        SELECT o.*
        FROM orders o
        ${whereSql}
        ORDER BY o.id DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, pageSize, offset);

    return {
      items: rows,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async createOrder(actor, payload = {}, idempotencyKey) {
    if (!actor || actor.role !== 'customer') {
      throw new AppError('Doar clienții pot plasa comenzi.', 403, 'FORBIDDEN');
    }

    const key = validateNonEmptyString(idempotencyKey, 'Idempotency-Key', {
      minLength: 4,
      maxLength: 128,
    });
    const shippingAddress = validateNonEmptyString(payload.shippingAddress, 'shippingAddress', {
      minLength: 5,
      maxLength: 400,
    });

    const existing = this.db.prepare('SELECT * FROM orders WHERE idempotency_key = ?').get(key);
    if (existing) {
      return {
        idempotentReplay: true,
        order: this.getOrderById(existing.id, actor),
      };
    }

    const requestedItems = Array.isArray(payload.items) && payload.items.length > 0 ? payload.items : null;
    const fromCart = !requestedItems;

    const orderId = this.db.transaction(() => {
      const itemsToReserve = fromCart
        ? this.db
            .prepare(`
              SELECT ci.product_id, ci.quantity, p.seller_id, p.name, p.price_cents, p.sku, p.stock, p.is_active
              FROM cart_items ci
              JOIN products p ON p.id = ci.product_id
              WHERE ci.customer_id = ?
              ORDER BY ci.id
            `)
            .all(actor.id)
        : requestedItems.map((entry) => {
            const productId = validatePositiveInt(entry.productId, 'items.productId');
            const quantity = validatePositiveInt(entry.quantity, 'items.quantity');
            const product = this.db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
            if (!product) {
              throw new AppError(`Produsul #${productId} nu există.`, 404, 'PRODUCT_NOT_FOUND');
            }
            return {
              product_id: product.id,
              quantity,
              seller_id: product.seller_id,
              name: product.name,
              price_cents: product.price_cents,
              sku: product.sku,
              stock: product.stock,
              is_active: product.is_active,
            };
          });

      if (itemsToReserve.length === 0) {
        throw new ValidationError('Coșul este gol și nu au fost trimise produse.');
      }

      let totalCents = 0;
      const insertItemStmt = this.db.prepare(`
        INSERT INTO order_items (
          order_id, product_id, seller_id, product_name, unit_price_cents, quantity, line_total_cents
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const reserveStockStmt = this.db.prepare(`
        UPDATE products
        SET stock = stock - ?, updated_at = datetime('now')
        WHERE id = ? AND is_active = 1 AND stock >= ?
      `);

      const orderNumber = `ORD-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const orderInfo = this.db
        .prepare(`
          INSERT INTO orders (
            order_number, customer_id, status, delivery_status, total_cents,
            shipping_address, idempotency_key, stock_reserved, stock_released
          ) VALUES (?, ?, ?, ?, 1, ?, ?, 0, 0)
        `)
        .run(
          orderNumber,
          actor.id,
          ORDER_STATES.CREATED,
          getDeliveryStatusForState(ORDER_STATES.CREATED),
          shippingAddress,
          key,
        );
      const createdOrderId = Number(orderInfo.lastInsertRowid);
      this.#recordTransition(createdOrderId, null, ORDER_STATES.CREATED, actor, 'Comandă creată.');

      for (const item of itemsToReserve) {
        const reserved = reserveStockStmt.run(item.quantity, item.product_id, item.quantity);
        if (reserved.changes === 0) {
          throw new AppError(
            `Stoc insuficient pentru produsul '${item.name}'.`,
            409,
            'INSUFFICIENT_STOCK',
            { productId: item.product_id, requested: item.quantity },
          );
        }

        const lineTotal = item.price_cents * item.quantity;
        totalCents += lineTotal;
        insertItemStmt.run(
          createdOrderId,
          item.product_id,
          item.seller_id,
          item.name,
          item.price_cents,
          item.quantity,
          lineTotal,
        );
      }

      this.db
        .prepare(`
          UPDATE orders
          SET total_cents = ?, status = ?, delivery_status = ?, stock_reserved = 1,
              version = version + 1, updated_at = datetime('now')
          WHERE id = ?
        `)
        .run(
          totalCents,
          ORDER_STATES.STOCK_RESERVED,
          getDeliveryStatusForState(ORDER_STATES.STOCK_RESERVED),
          createdOrderId,
        );

      this.#recordTransition(
        createdOrderId,
        ORDER_STATES.CREATED,
        ORDER_STATES.STOCK_RESERVED,
        actor,
        'Stoc rezervat atomic.',
      );

      if (fromCart) {
        this.db.prepare('DELETE FROM cart_items WHERE customer_id = ?').run(actor.id);
      }

      return createdOrderId;
    });

    const autoDispatch = payload.autoDispatch !== false;
    if (autoDispatch && this.supplierClient) {
      try {
        await this.dispatchOrder(orderId, actor);
      } catch {
        // Starea DISPATCH_FAILED este deja persistată; caller-ul primește comanda curentă.
      }
    }

    return {
      idempotentReplay: false,
      order: this.getOrderById(orderId, actor),
    };
  }

  async dispatchOrder(orderId, actor) {
    const id = validatePositiveInt(orderId, 'id');
    const order = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!order) {
      throw new AppError('Comanda nu a fost găsită.', 404, 'ORDER_NOT_FOUND');
    }

    assertValidTransition(order.status, ORDER_STATES.DISPATCH_PENDING);

    const updated = this.db.transaction(() => {
      const res = this.db
        .prepare(`
          UPDATE orders
          SET status = ?, delivery_status = ?, version = version + 1, updated_at = datetime('now')
          WHERE id = ? AND status = ?
        `)
        .run(
          ORDER_STATES.DISPATCH_PENDING,
          getDeliveryStatusForState(ORDER_STATES.DISPATCH_PENDING),
          id,
          order.status,
        );
      if (res.changes === 0) {
        throw new AppError('Conflict de concurență la trimiterea comenzii.', 409, 'CONFLICT');
      }
      this.#recordTransition(
        id,
        order.status,
        ORDER_STATES.DISPATCH_PENDING,
        actor,
        'Trimisă către serviciul extern de livrare.',
      );
      return this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    });

    const items = this.db
      .prepare(`
        SELECT oi.*, p.sku
        FROM order_items oi
        LEFT JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = ?
      `)
      .all(id);

    try {
      const result = await this.supplierClient.dispatchOrder(updated, items);
      this.db.transaction(() => {
        this.db
          .prepare(`
            UPDATE orders
            SET external_dispatch_id = COALESCE(?, external_dispatch_id),
                tracking_code = COALESCE(?, tracking_code),
                version = version + 1,
                updated_at = datetime('now')
            WHERE id = ?
          `)
          .run(result.dispatchId, result.trackingCode, id);
      });
      return {
        dispatched: true,
        attempts: result.attempts,
        order: this.getOrderById(id),
      };
    } catch (err) {
      this.db.transaction(() => {
        const current = this.db.prepare('SELECT status FROM orders WHERE id = ?').get(id);
        if (current && current.status === ORDER_STATES.DISPATCH_PENDING) {
          this.db
            .prepare(`
              UPDATE orders
              SET status = ?, delivery_status = ?, version = version + 1, updated_at = datetime('now')
              WHERE id = ? AND status = ?
            `)
            .run(
              ORDER_STATES.DISPATCH_FAILED,
              getDeliveryStatusForState(ORDER_STATES.DISPATCH_FAILED),
              id,
              ORDER_STATES.DISPATCH_PENDING,
            );
          this.#recordTransition(
            id,
            ORDER_STATES.DISPATCH_PENDING,
            ORDER_STATES.DISPATCH_FAILED,
            { id: null, role: 'system' },
            err.message,
          );
        }
      });
      throw err;
    }
  }

  transitionOrder(orderId, targetState, actor, reason = '') {
    const id = validatePositiveInt(orderId, 'id');
    const nextState = validateNonEmptyString(targetState, 'targetState', { maxLength: 40 }).toUpperCase();

    return this.db.transaction(() => {
      const order = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      if (!order) {
        throw new AppError('Comanda nu a fost găsită.', 404, 'ORDER_NOT_FOUND');
      }

      assertValidTransition(order.status, nextState);

      const updated = this.db
        .prepare(`
          UPDATE orders
          SET status = ?, delivery_status = ?, version = version + 1, updated_at = datetime('now')
          WHERE id = ? AND status = ?
        `)
        .run(nextState, getDeliveryStatusForState(nextState), id, order.status);

      if (updated.changes === 0) {
        throw new AppError('Tranziție concurentă respinsă.', 409, 'CONFLICT');
      }

      this.#recordTransition(id, order.status, nextState, actor, reason || 'Tranziție manuală STA.');
      return this.getOrderById(id);
    });
  }

  handleDeliveryCallback(rawBody, signatureHeader, parsedPayload) {
    const secret = this.config?.webhookSecret || 'dev-webhook-secret';
    if (!verifyWebhookSignature(rawBody, signatureHeader, secret)) {
      throw new AppError('Semnătura webhook HMAC este invalidă.', 401, 'INVALID_SIGNATURE');
    }

    const eventId = validateNonEmptyString(parsedPayload?.eventId, 'eventId', { maxLength: 128 });
    const orderId = validatePositiveInt(parsedPayload?.orderId, 'orderId');
    const eventType = validateNonEmptyString(parsedPayload?.eventType, 'eventType', { maxLength: 64 });
    const trackingCode = parsedPayload?.trackingCode ? String(parsedPayload.trackingCode) : null;

    const targetState = CALLBACK_EVENT_TO_STATE[eventType];
    if (!targetState) {
      throw new ValidationError(`Tip de eveniment webhook necunoscut: '${eventType}'.`);
    }

    const payloadHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({ eventId, orderId, eventType, trackingCode }))
      .digest('hex');

    return this.db.transaction(() => {
      const order = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!order) {
        throw new AppError('Comanda din webhook nu există.', 404, 'ORDER_NOT_FOUND');
      }

      const existingEvent = this.db
        .prepare('SELECT * FROM processed_callbacks WHERE event_id = ?')
        .get(eventId);

      if (existingEvent) {
        this.db
          .prepare(`
            UPDATE processed_callbacks
            SET received_count = received_count + 1, last_received_at = datetime('now')
            WHERE event_id = ?
          `)
          .run(eventId);

        return {
          status: 'DUPLICATE_IGNORED',
          eventId,
          receivedCount: existingEvent.received_count + 1,
          order: this.getOrderById(orderId),
        };
      }

      this.db
        .prepare(`
          INSERT INTO processed_callbacks (event_id, order_id, event_type, payload_hash, received_count)
          VALUES (?, ?, ?, ?, 1)
        `)
        .run(eventId, orderId, eventType, payloadHash);

      if (order.status === targetState) {
        return {
          status: 'ALREADY_IN_STATE',
          eventId,
          receivedCount: 1,
          order: this.getOrderById(orderId),
        };
      }

      assertValidTransition(order.status, targetState);

      this.db
        .prepare(`
          UPDATE orders
          SET status = ?,
              delivery_status = ?,
              tracking_code = COALESCE(?, tracking_code),
              version = version + 1,
              updated_at = datetime('now')
          WHERE id = ? AND status = ?
        `)
        .run(targetState, getDeliveryStatusForState(targetState), trackingCode, orderId, order.status);

      this.#recordTransition(
        orderId,
        order.status,
        targetState,
        { id: null, role: 'webhook' },
        `Webhook ${eventType} (${eventId})`,
      );

      return {
        status: 'APPLIED',
        eventId,
        receivedCount: 1,
        order: this.getOrderById(orderId),
      };
    });
  }

  cancelOrder(orderId, actor, reason = '') {
    const id = validatePositiveInt(orderId, 'id');

    return this.db.transaction(() => {
      const order = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      if (!order) {
        throw new AppError('Comanda nu a fost găsită.', 404, 'ORDER_NOT_FOUND');
      }

      if (actor?.role === 'customer' && order.customer_id !== actor.id) {
        throw new AppError('Nu poți anula comanda altui client.', 403, 'FORBIDDEN');
      }

      if (order.status === ORDER_STATES.CANCELLED) {
        return {
          idempotent: true,
          order: this.getOrderById(id),
        };
      }

      const policy = evaluateCancellationPolicy(order);
      if (!policy.allowed) {
        assertValidTransition(order.status, ORDER_STATES.CANCELLED);
      }

      const cleanReason =
        typeof reason === 'string' && reason.trim() ? reason.trim() : policy.reason;

      const updated = this.db
        .prepare(`
          UPDATE orders
          SET status = ?,
              delivery_status = ?,
              cancelled_reason = ?,
              version = version + 1,
              updated_at = datetime('now')
          WHERE id = ? AND status = ?
        `)
        .run(
          ORDER_STATES.CANCELLED,
          getDeliveryStatusForState(ORDER_STATES.CANCELLED),
          cleanReason,
          id,
          order.status,
        );

      if (updated.changes === 0) {
        throw new AppError('Conflict la anularea comenzii.', 409, 'CONFLICT');
      }

      if (order.stock_reserved === 1 && order.stock_released === 0) {
        const items = this.db
          .prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?')
          .all(id);
        const restoreStmt = this.db.prepare(`
          UPDATE products
          SET stock = stock + ?, updated_at = datetime('now')
          WHERE id = ?
        `);
        for (const item of items) {
          restoreStmt.run(item.quantity, item.product_id);
        }
        this.db
          .prepare('UPDATE orders SET stock_released = 1 WHERE id = ? AND stock_released = 0')
          .run(id);
      }

      this.db
        .prepare(`
          INSERT OR IGNORE INTO simulated_refunds (
            order_id, refund_percent, refund_amount_cents, policy_code, reason
          ) VALUES (?, ?, ?, ?, ?)
        `)
        .run(
          id,
          policy.refundPercent,
          policy.refundCents,
          policy.refundPercent === 100 ? 'FULL_REFUND_100' : 'PARTIAL_REFUND_90',
          cleanReason,
        );

      this.#recordTransition(id, order.status, ORDER_STATES.CANCELLED, actor, cleanReason);

      return {
        idempotent: false,
        policy,
        order: this.getOrderById(id),
      };
    });
  }

  getDashboardStats() {
    const ordersByStatus = this.db
      .prepare('SELECT status, COUNT(*) AS count FROM orders GROUP BY status ORDER BY status')
      .all();
    const totalAttempts = this.db.prepare('SELECT COUNT(*) AS count FROM external_attempts').get().count;
    const duplicateCallbacks = this.db
      .prepare('SELECT COALESCE(SUM(CASE WHEN received_count > 1 THEN received_count - 1 ELSE 0 END), 0) AS count FROM processed_callbacks')
      .get().count;
    const refundsTotal = this.db
      .prepare('SELECT COUNT(*) AS count, COALESCE(SUM(refund_amount_cents), 0) AS total_cents FROM simulated_refunds')
      .get();

    return {
      ordersByStatus,
      totalAttempts,
      duplicateCallbacks,
      refunds: refundsTotal,
      circuit: this.supplierClient?.getCircuitStatus?.() || null,
    };
  }
}