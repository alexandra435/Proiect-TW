export class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(value, field = 'email') {
  if (typeof value !== 'string' || !EMAIL_REGEX.test(value.trim().toLowerCase())) {
    throw new ValidationError(`Campul '${field}' nu este un email valid.`, { field });
  }
  return value.trim().toLowerCase();
}

export function validateNonEmptyString(value, field, { minLength = 1, maxLength = 500 } = {}) {
  if (typeof value !== 'string') {
    throw new ValidationError(`Campul '${field}' trebuie sa fie text.`, { field });
  }
  const text = value.trim();
  if (text.length < minLength || text.length > maxLength) {
    throw new ValidationError(
      `Campul '${field}' trebuie sa aiba intre ${minLength} si ${maxLength} caractere.`,
      { field },
    );
  }
  return text;
}

export function validatePositiveInt(value, field) {
  const num = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(num) || num <= 0) {
    throw new ValidationError(`Campul '${field}' trebuie sa fie un intreg pozitiv.`, { field });
  }
  return num;
}

export function validateNonNegativeInt(value, field) {
  const num = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(num) || num < 0) {
    throw new ValidationError(`Campul '${field}' trebuie sa fie un intreg >= 0.`, { field });
  }
  return num;
}

export function validateProductPayload(payload, { partial = false } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('Payload-ul pentru produs trebuie sa fie un obiect JSON.');
  }

  const data = {};

  if (!partial || payload.name !== undefined) {
    data.name = validateNonEmptyString(payload.name, 'name', { minLength: 2, maxLength: 160 });
  }
  if (payload.description !== undefined) {
    if (typeof payload.description !== 'string' || payload.description.trim().length > 2000) {
      throw new ValidationError("Campul 'description' este invalid.", { field: 'description' });
    }
    data.description = payload.description.trim();
  } else if (!partial) {
    data.description = '';
  }
  if (!partial || payload.categoryId !== undefined) {
    data.categoryId = validatePositiveInt(payload.categoryId, 'categoryId');
  }
  if (!partial || payload.priceCents !== undefined) {
    data.priceCents = validatePositiveInt(payload.priceCents, 'priceCents');
  }
  if (!partial || payload.stock !== undefined) {
    data.stock = validateNonNegativeInt(payload.stock, 'stock');
  }
  if (!partial || payload.sku !== undefined) {
    data.sku = validateNonEmptyString(payload.sku, 'sku', { minLength: 2, maxLength: 64 }).toUpperCase();
  }
  if (payload.isActive !== undefined) {
    data.isActive = payload.isActive ? 1 : 0;
  }

  if (partial && Object.keys(data).length === 0) {
    throw new ValidationError('Specifica cel putin un camp de actualizat.');
  }

  return data;
}
