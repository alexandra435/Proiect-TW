import { AppError, validatePositiveInt } from '../domain/validation.js';

export class CartService {
  constructor(db) {
    this.db = db;
  }

  getCart(customerId) {
    const id = validatePositiveInt(customerId, 'customerId');
    const rows = this.db
      .prepare(
        `SELECT
          ci.product_id,
          ci.quantity,
          ci.updated_at,
          p.name AS product_name,
          p.sku,
          p.price_cents,
          p.stock,
          p.seller_id,
          p.is_active
        FROM cart_items ci
        JOIN products p ON p.id = ci.product_id
        WHERE ci.customer_id = ?
        ORDER BY ci.id ASC`,
      )
      .all(id);

    const items = rows.map((row) => ({
      productId: row.product_id,
      sku: row.sku,
      name: row.product_name,
      sellerId: row.seller_id,
      priceCents: row.price_cents,
      stock: row.stock,
      isActive: Boolean(row.is_active),
      quantity: row.quantity,
      lineTotalCents: row.price_cents * row.quantity,
      updatedAt: row.updated_at,
    }));

    const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);
    const totalCents = items.reduce((sum, item) => sum + item.lineTotalCents, 0);

    return {
      customerId: id,
      items,
      totalItems,
      totalCents,
    };
  }

  upsertItem(customerId, { productId, quantity } = {}) {
    const cId = validatePositiveInt(customerId, 'customerId');
    const pId = validatePositiveInt(productId, 'productId');
    const qty = validatePositiveInt(quantity, 'quantity');

    const product = this.db
      .prepare('SELECT id, name, stock, is_active FROM products WHERE id = ?')
      .get(pId);

    if (!product || !product.is_active) {
      throw new AppError(`Produsul cu id=${pId} nu exista sau este inactiv.`, 404, 'PRODUCT_NOT_FOUND');
    }

    if (product.stock < qty) {
      throw new AppError(
        `Stoc insuficient pentru '${product.name}'. Disponibil: ${product.stock}, solicitat: ${qty}.`,
        409,
        'INSUFFICIENT_STOCK',
        { productId: pId, availableStock: product.stock, requestedQuantity: qty },
      );
    }

    this.db
      .prepare(
        `INSERT INTO cart_items (customer_id, product_id, quantity, updated_at)
         VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(customer_id, product_id)
         DO UPDATE SET quantity = excluded.quantity, updated_at = datetime('now')`,
      )
      .run(cId, pId, qty);

    return this.getCart(cId);
  }

  removeItem(customerId, productId) {
    const cId = validatePositiveInt(customerId, 'customerId');
    const pId = validatePositiveInt(productId, 'productId');

    this.db
      .prepare('DELETE FROM cart_items WHERE customer_id = ? AND product_id = ?')
      .run(cId, pId);

    return this.getCart(cId);
  }

  clearCart(customerId) {
    const cId = validatePositiveInt(customerId, 'customerId');
    this.db.prepare('DELETE FROM cart_items WHERE customer_id = ?').run(cId);
    return this.getCart(cId);
  }
}