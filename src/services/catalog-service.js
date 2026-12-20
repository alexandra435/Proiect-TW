import {
  AppError,
  validateNonEmptyString,
  validatePositiveInt,
  validateProductPayload,
} from '../domain/validation.js';

function mapCategoryRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
  };
}

function mapProductRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    sellerId: row.seller_id,
    sellerName: row.seller_name ?? null,
    categoryId: row.category_id,
    categoryName: row.category_name ?? null,
    categorySlug: row.category_slug ?? null,
    sku: row.sku,
    name: row.name,
    description: row.description,
    priceCents: row.price_cents,
    stock: row.stock,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SORT_MAP = {
  newest: 'p.created_at DESC, p.id DESC',
  price_asc: 'p.price_cents ASC, p.id ASC',
  price_desc: 'p.price_cents DESC, p.id ASC',
  name_asc: 'p.name ASC, p.id ASC',
  stock_desc: 'p.stock DESC, p.id ASC',
};

export class CatalogService {
  constructor(db) {
    this.db = db;
  }

  listCategories() {
    const rows = this.db
      .prepare('SELECT id, slug, name, description, created_at FROM categories ORDER BY id ASC')
      .all();
    return rows.map(mapCategoryRow);
  }

  createCategory(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new AppError('Payload-ul pentru categorie trebuie sa fie un obiect JSON.', 400, 'VALIDATION_ERROR');
    }
    const slug = validateNonEmptyString(payload.slug, 'slug', { minLength: 2, maxLength: 80 }).toLowerCase();
    const name = validateNonEmptyString(payload.name, 'name', { minLength: 2, maxLength: 120 });
    const description = typeof payload.description === 'string' ? payload.description.trim() : '';

    const result = this.db
      .prepare('INSERT INTO categories (slug, name, description) VALUES (?, ?, ?)')
      .run(slug, name, description);

    const row = this.db
      .prepare('SELECT id, slug, name, description, created_at FROM categories WHERE id = ?')
      .get(Number(result.lastInsertRowid));
    return mapCategoryRow(row);
  }

  listProducts(query = {}) {
    const where = [];
    const params = [];

    if (query.includeInactive !== 'true' && query.includeInactive !== true) {
      where.push('p.is_active = 1');
    }

    if (query.search && String(query.search).trim() !== '') {
      const term = `%${String(query.search).trim()}%`;
      where.push('(p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ?)');
      params.push(term, term, term);
    }

    if (query.categoryId !== undefined && query.categoryId !== '') {
      const categoryId = validatePositiveInt(query.categoryId, 'categoryId');
      where.push('p.category_id = ?');
      params.push(categoryId);
    }

    if (query.sellerId !== undefined && query.sellerId !== '') {
      const sellerId = validatePositiveInt(query.sellerId, 'sellerId');
      where.push('p.seller_id = ?');
      params.push(sellerId);
    }

    if (query.minPrice !== undefined && query.minPrice !== '') {
      const minPrice = Number(query.minPrice);
      if (Number.isFinite(minPrice) && minPrice >= 0) {
        where.push('p.price_cents >= ?');
        params.push(Math.round(minPrice));
      }
    }

    if (query.maxPrice !== undefined && query.maxPrice !== '') {
      const maxPrice = Number(query.maxPrice);
      if (Number.isFinite(maxPrice) && maxPrice >= 0) {
        where.push('p.price_cents <= ?');
        params.push(Math.round(maxPrice));
      }
    }

    if (query.inStock === 'true' || query.inStock === true || query.inStock === '1') {
      where.push('p.stock > 0');
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const orderBy = SORT_MAP[query.sort] || SORT_MAP.newest;

    const rawPage = Number.parseInt(query.page ?? '1', 10);
    const rawPageSize = Number.parseInt(query.pageSize ?? '20', 10);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const pageSize = Number.isInteger(rawPageSize) && rawPageSize > 0 ? Math.min(rawPageSize, 100) : 20;
    const offset = (page - 1) * pageSize;

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS total FROM products p ${whereClause}`)
      .get(...params);
    const total = Number(countRow?.total ?? 0);

    const rows = this.db
      .prepare(
        `SELECT
          p.id, p.seller_id, p.category_id, p.sku, p.name, p.description,
          p.price_cents, p.stock, p.is_active, p.created_at, p.updated_at,
          u.full_name AS seller_name,
          c.name AS category_name,
          c.slug AS category_slug
        FROM products p
        JOIN users u ON u.id = p.seller_id
        JOIN categories c ON c.id = p.category_id
        ${whereClause}
        ORDER BY ${orderBy}
        LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, offset);

    return {
      items: rows.map(mapProductRow),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  getProductById(productId) {
    const id = validatePositiveInt(productId, 'id');
    const row = this.db
      .prepare(
        `SELECT
          p.id, p.seller_id, p.category_id, p.sku, p.name, p.description,
          p.price_cents, p.stock, p.is_active, p.created_at, p.updated_at,
          u.full_name AS seller_name,
          c.name AS category_name,
          c.slug AS category_slug
        FROM products p
        JOIN users u ON u.id = p.seller_id
        JOIN categories c ON c.id = p.category_id
        WHERE p.id = ?`,
      )
      .get(id);

    if (!row) {
      throw new AppError(`Produsul cu id=${id} nu a fost gasit.`, 404, 'PRODUCT_NOT_FOUND');
    }
    return mapProductRow(row);
  }

  createProduct(actor, payload) {
    const data = validateProductPayload(payload, { partial: false });

    const category = this.db
      .prepare('SELECT id FROM categories WHERE id = ?')
      .get(data.categoryId);
    if (!category) {
      throw new AppError(`Categoria cu id=${data.categoryId} nu exista.`, 404, 'CATEGORY_NOT_FOUND');
    }

    const sellerId = actor.role === 'admin' && payload.sellerId
      ? validatePositiveInt(payload.sellerId, 'sellerId')
      : actor.id;

    const result = this.db
      .prepare(
        `INSERT INTO products (seller_id, category_id, sku, name, description, price_cents, stock, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sellerId,
        data.categoryId,
        data.sku,
        data.name,
        data.description,
        data.priceCents,
        data.stock,
        data.isActive ?? 1,
      );

    return this.getProductById(Number(result.lastInsertRowid));
  }

  updateProduct(actor, productId, payload) {
    const id = validatePositiveInt(productId, 'id');
    const existing = this.db
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(id);

    if (!existing) {
      throw new AppError(`Produsul cu id=${id} nu a fost gasit.`, 404, 'PRODUCT_NOT_FOUND');
    }

    if (actor.role !== 'admin' && existing.seller_id !== actor.id) {
      throw new AppError('Nu ai permisiunea sa modifici produsul altui vanzator.', 403, 'FORBIDDEN_OWNERSHIP');
    }

    const data = validateProductPayload(payload, { partial: true });

    if (data.categoryId !== undefined) {
      const category = this.db
        .prepare('SELECT id FROM categories WHERE id = ?')
        .get(data.categoryId);
      if (!category) {
        throw new AppError(`Categoria cu id=${data.categoryId} nu exista.`, 404, 'CATEGORY_NOT_FOUND');
      }
    }

    const fields = [];
    const params = [];

    if (data.name !== undefined) {
      fields.push('name = ?');
      params.push(data.name);
    }
    if (data.description !== undefined) {
      fields.push('description = ?');
      params.push(data.description);
    }
    if (data.categoryId !== undefined) {
      fields.push('category_id = ?');
      params.push(data.categoryId);
    }
    if (data.priceCents !== undefined) {
      fields.push('price_cents = ?');
      params.push(data.priceCents);
    }
    if (data.stock !== undefined) {
      fields.push('stock = ?');
      params.push(data.stock);
    }
    if (data.sku !== undefined) {
      fields.push('sku = ?');
      params.push(data.sku);
    }
    if (data.isActive !== undefined) {
      fields.push('is_active = ?');
      params.push(data.isActive);
    }

    fields.push("updated_at = datetime('now')");
    params.push(id);

    this.db
      .prepare(`UPDATE products SET ${fields.join(', ')} WHERE id = ?`)
      .run(...params);

    return this.getProductById(id);
  }
}