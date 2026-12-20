import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { AppDatabase } from '../src/db/database.js';

const SEED = 20260601;

function createMulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

const CATEGORIES = [
  { slug: 'electronice', name: 'Electronice', description: 'Gadgeturi, audio si accesorii smart.' },
  { slug: 'laptopuri-it', name: 'Laptopuri & IT', description: 'Sisteme desktop, laptopuri si periferice.' },
  { slug: 'casa-gradina', name: 'Casa & Gradina', description: 'Decor, iluminat si unelte pentru locuinta.' },
  { slug: 'carti', name: 'Carti', description: 'Fictiune, tehnic, dezvoltare personala.' },
  { slug: 'sport-outdoor', name: 'Sport & Outdoor', description: 'Echipament fitness, alergare si camping.' },
  { slug: 'moda-accesorii', name: 'Moda & Accesorii', description: 'Imbracaminte, rucsacuri si ceasuri.' },
  { slug: 'bucatarie', name: 'Bucatarie', description: 'Electrocasnice mici si ustensile de gatit.' },
  { slug: 'ingrijire', name: 'Ingrijire Personala', description: 'Cosmetice si accesorii de wellness.' },
  { slug: 'jucarii-hobby', name: 'Jucarii & Hobby', description: 'Jocuri de societate, puzzle-uri si modelism.' },
  { slug: 'birotica', name: 'Birotica & Papetarie', description: 'Organizare birou, agende si consumabile.' },
];

const ADJECTIVES = [
  'Pro', 'Smart', 'Compact', 'Eco', 'Premium', 'Clasic', 'Urban', 'Ultra', 'Portabil', 'Minimal',
];
const NOUNS = [
  'Set', 'Adaptor', 'Rucsac', 'Lampa', 'Tastatura', 'Boxa', 'Cana', 'Organizator', 'Suport', 'Kit',
  'Casti', 'Termos', 'Mouse', 'Baterie', 'Carcasa', 'Notebook', 'Sticla', 'Perna', 'CEas', 'Husa',
];

const CITIES = [
  'Bucuresti', 'Cluj-Napoca', 'Iasi', 'Timisoara', 'Brasov', 'Craiova', 'Constanta', 'Sibiu',
];

const DELIVERY_STATUS = {
  CREATED: 'PENDING',
  STOCK_RESERVED: 'PENDING',
  DISPATCH_PENDING: 'DISPATCHING',
  DISPATCH_FAILED: 'FAILED',
  CONFIRMED: 'CONFIRMED',
  SHIPPED: 'IN_TRANSIT',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
};

const ORDER_STATUS_PLAN = [
  { status: 'DELIVERED', count: 35 },
  { status: 'SHIPPED', count: 22 },
  { status: 'CONFIRMED', count: 18 },
  { status: 'DISPATCH_PENDING', count: 10 },
  { status: 'DISPATCH_FAILED', count: 8 },
  { status: 'STOCK_RESERVED', count: 10 },
  { status: 'CREATED', count: 5 },
  { status: 'CANCELLED', count: 12 },
];

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

export function seedDatabase(db, { reset = false } = {}) {
  const existingProducts = Number(db.prepare('SELECT COUNT(*) AS c FROM products').get()?.c ?? 0);
  if (!reset && existingProducts > 0) {
    return {
      skipped: true,
      users: Number(db.prepare('SELECT COUNT(*) AS c FROM users').get()?.c ?? 0),
      categories: Number(db.prepare('SELECT COUNT(*) AS c FROM categories').get()?.c ?? 0),
      products: existingProducts,
      orders: Number(db.prepare('SELECT COUNT(*) AS c FROM orders').get()?.c ?? 0),
    };
  }

  const rng = createMulberry32(SEED);
  const demoPasswordHash = hashPassword('demo1234');

  const summary = db.transaction(() => {
    if (reset) {
      db.exec(`
        DELETE FROM simulated_refunds;
        DELETE FROM processed_callbacks;
        DELETE FROM external_attempts;
        DELETE FROM order_transitions;
        DELETE FROM order_items;
        DELETE FROM orders;
        DELETE FROM cart_items;
        DELETE FROM products;
        DELETE FROM categories;
        DELETE FROM users;
        DELETE FROM sqlite_sequence;
      `);
    }

    const insertUser = db.prepare(
      'INSERT INTO users (email, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
    );

    const adminId = Number(insertUser.run('admin@marketplace.local', demoPasswordHash, 'Admin Platforma', 'admin').lastInsertRowid);

    const sellerIds = [];
    for (let i = 1; i <= 15; i += 1) {
      const id = Number(
        insertUser.run(`seller${i}@marketplace.local`, demoPasswordHash, `Vanzator Demo ${i}`, 'seller').lastInsertRowid,
      );
      sellerIds.push(id);
    }

    const customerIds = [];
    for (let i = 1; i <= 30; i += 1) {
      const email = i === 1 ? 'client@marketplace.local' : `client${i}@marketplace.local`;
      const id = Number(
        insertUser.run(email, demoPasswordHash, `Client Demo ${i}`, 'customer').lastInsertRowid,
      );
      customerIds.push(id);
    }

    const insertCategory = db.prepare(
      'INSERT INTO categories (slug, name, description) VALUES (?, ?, ?)',
    );
    const categoryIds = CATEGORIES.map((cat) =>
      Number(insertCategory.run(cat.slug, cat.name, cat.description).lastInsertRowid),
    );

    const insertProduct = db.prepare(
      `INSERT INTO products (seller_id, category_id, sku, name, description, price_cents, stock, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    );
    const products = [];
    for (let i = 1; i <= 520; i += 1) {
      const sellerId = sellerIds[(i - 1) % sellerIds.length];
      const categoryId = categoryIds[(i - 1) % categoryIds.length];
      const cat = CATEGORIES[(i - 1) % CATEGORIES.length];
      const adj = pick(rng, ADJECTIVES);
      const noun = pick(rng, NOUNS);
      const sku = `SKU-${String(i).padStart(4, '0')}`;
      const name = `${noun} ${adj} ${cat.name} #${i}`;
      const description = `Produs demonstrativ din categoria ${cat.name}, ideal pentru testare catalog si comenzi.`;
      const priceCents = randInt(rng, 1500, 299900);
      const stock = i % 25 === 0 ? 0 : randInt(rng, 5, 120);

      const id = Number(
        insertProduct.run(sellerId, categoryId, sku, name, description, priceCents, stock).lastInsertRowid,
      );
      products.push({ id, sellerId, name, priceCents });
    }

    const insertOrder = db.prepare(
      `INSERT INTO orders (
        order_number, customer_id, status, delivery_status, total_cents, shipping_address,
        idempotency_key, external_dispatch_id, tracking_code, stock_reserved, stock_released,
        version, cancelled_reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertOrderItem = db.prepare(
      `INSERT INTO order_items (order_id, product_id, seller_id, product_name, unit_price_cents, quantity, line_total_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertTransition = db.prepare(
      `INSERT INTO order_transitions (order_id, from_status, to_status, actor_id, actor_role, reason)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const insertAttempt = db.prepare(
      `INSERT INTO external_attempts (order_id, attempt_number, endpoint, http_status, outcome, latency_ms, retry_after_ms, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertCallback = db.prepare(
      `INSERT INTO processed_callbacks (event_id, order_id, event_type, payload_hash, received_count)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const insertRefund = db.prepare(
      `INSERT INTO simulated_refunds (order_id, refund_percent, refund_amount_cents, policy_code, reason)
       VALUES (?, ?, ?, ?, ?)`,
    );

    let orderSeq = 0;
    for (const bucket of ORDER_STATUS_PLAN) {
      for (let j = 0; j < bucket.count; j += 1) {
        orderSeq += 1;
        const status = bucket.status;
        const customerId = customerIds[(orderSeq - 1) % customerIds.length];
        const orderNumber = `ORD-2026-${String(orderSeq).padStart(4, '0')}`;
        const idempotencyKey = `seed-idem-${String(orderSeq).padStart(4, '0')}`;
        const shippingAddress = `Str. Exemplu nr. ${randInt(rng, 1, 150)}, ${pick(rng, CITIES)}`;

        const itemCount = randInt(rng, 1, 3);
        const selectedItems = [];
        let totalCents = 0;
        for (let k = 0; k < itemCount; k += 1) {
          const prod = pick(rng, products);
          const qty = randInt(rng, 1, 3);
          const lineTotal = prod.priceCents * qty;
          totalCents += lineTotal;
          selectedItems.push({ prod, qty, lineTotal });
        }

        const hasDispatch = ['DISPATCH_PENDING', 'DISPATCH_FAILED', 'CONFIRMED', 'SHIPPED', 'DELIVERED'].includes(status);
        const isConfirmedOrAfter = ['CONFIRMED', 'SHIPPED', 'DELIVERED'].includes(status);
        const isCancelled = status === 'CANCELLED';

        const stockReserved = status === 'CREATED' ? 0 : 1;
        const stockReleased = isCancelled ? 1 : 0;
        const dispatchId = isConfirmedOrAfter ? `DSP-SEED-${String(orderSeq).padStart(4, '0')}` : null;
        const trackingCode = isConfirmedOrAfter ? `AWB-SEED-${String(orderSeq).padStart(4, '0')}` : null;
        const cancelledReason = isCancelled ? 'Anulare solicitata in scenariul de seed.' : null;

        const path = buildTransitionPath(status, orderSeq);
        const version = Math.max(1, path.length);

        const orderId = Number(
          insertOrder.run(
            orderNumber,
            customerId,
            status,
            DELIVERY_STATUS[status],
            totalCents,
            shippingAddress,
            idempotencyKey,
            dispatchId,
            trackingCode,
            stockReserved,
            stockReleased,
            version,
            cancelledReason,
          ).lastInsertRowid,
        );

        for (const item of selectedItems) {
          insertOrderItem.run(
            orderId,
            item.prod.id,
            item.prod.sellerId,
            item.prod.name,
            item.prod.priceCents,
            item.qty,
            item.lineTotal,
          );
        }

        let prev = null;
        for (const step of path) {
          insertTransition.run(orderId, prev, step, prev === null ? customerId : adminId, prev === null ? 'customer' : 'system', `Seed -> ${step}`);
          prev = step;
        }

        if (hasDispatch) {
          if (status === 'DISPATCH_FAILED') {
            for (let a = 1; a <= 4; a += 1) {
              insertAttempt.run(orderId, a, '/api/supplier/dispatch', 500, 'HTTP_ERROR', randInt(rng, 40, 220), null, 'Simulated 500');
            }
          } else {
            insertAttempt.run(orderId, 1, '/api/supplier/dispatch', 202, 'ACCEPTED', randInt(rng, 30, 180), null, null);
          }
        }

        if (isConfirmedOrAfter) {
          const payloadHash = crypto.createHash('sha256').update(`${orderId}:SUPPLIER_CONFIRMED`).digest('hex');
          insertCallback.run(`evt-seed-confirm-${orderId}`, orderId, 'SUPPLIER_CONFIRMED', payloadHash, orderSeq % 4 === 0 ? 2 : 1);
        }
        if (status === 'SHIPPED' || status === 'DELIVERED') {
          const payloadHash = crypto.createHash('sha256').update(`${orderId}:ORDER_SHIPPED`).digest('hex');
          insertCallback.run(`evt-seed-ship-${orderId}`, orderId, 'ORDER_SHIPPED', payloadHash, 1);
        }
        if (status === 'DELIVERED') {
          const payloadHash = crypto.createHash('sha256').update(`${orderId}:ORDER_DELIVERED`).digest('hex');
          insertCallback.run(`evt-seed-deliver-${orderId}`, orderId, 'ORDER_DELIVERED', payloadHash, 1);
        }

        if (isCancelled) {
          const percent = orderSeq % 2 === 0 ? 90 : 100;
          const amount = Math.round((totalCents * percent) / 100);
          insertRefund.run(
            orderId,
            percent,
            amount,
            percent === 100 ? 'CANCEL_PRE_CONFIRM_100' : 'CANCEL_CONFIRMED_90',
            cancelledReason,
          );
        }
      }
    }

    return {
      skipped: false,
      users: 1 + sellerIds.length + customerIds.length,
      categories: categoryIds.length,
      products: products.length,
      orders: orderSeq,
    };
  });

  return summary;
}

function buildTransitionPath(status, seq) {
  switch (status) {
    case 'CREATED':
      return ['CREATED'];
    case 'STOCK_RESERVED':
      return ['CREATED', 'STOCK_RESERVED'];
    case 'DISPATCH_PENDING':
      return ['CREATED', 'STOCK_RESERVED', 'DISPATCH_PENDING'];
    case 'DISPATCH_FAILED':
      return ['CREATED', 'STOCK_RESERVED', 'DISPATCH_PENDING', 'DISPATCH_FAILED'];
    case 'CONFIRMED':
      return ['CREATED', 'STOCK_RESERVED', 'DISPATCH_PENDING', 'CONFIRMED'];
    case 'SHIPPED':
      return ['CREATED', 'STOCK_RESERVED', 'DISPATCH_PENDING', 'CONFIRMED', 'SHIPPED'];
    case 'DELIVERED':
      return ['CREATED', 'STOCK_RESERVED', 'DISPATCH_PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED'];
    case 'CANCELLED':
      return seq % 2 === 0
        ? ['CREATED', 'STOCK_RESERVED', 'DISPATCH_PENDING', 'CONFIRMED', 'CANCELLED']
        : ['CREATED', 'STOCK_RESERVED', 'CANCELLED'];
    default:
      return ['CREATED'];
  }
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const reset = process.argv.includes('--reset');
  const config = loadConfig();
  const db = new AppDatabase(config.dbPath);
  try {
    const result = seedDatabase(db, { reset });
    console.log('[Seed] Rezultat:', result);
  } finally {
    db.close();
  }
}