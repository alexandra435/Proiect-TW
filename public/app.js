const ORDER_PIPELINE = [
  'CREATED',
  'STOCK_RESERVED',
  'DISPATCH_PENDING',
  'DISPATCH_FAILED',
  'CONFIRMED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
];

const state = {
  token: localStorage.getItem('tw_token') || null,
  user: null,
  categories: [],
  catalogPage: 1,
  catalogPageSize: 12,
  catalogTotalPages: 1,
  selectedOrderId: null,
  authMode: 'login',
};

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatMoney(cents) {
  const num = Number(cents || 0) / 100;
  return `${num.toFixed(2)} RON`;
}

function genIdempotencyKey() {
  const rand = crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `ord-${Date.now()}-${rand}`;
}

function showToast(message, type = 'info') {
  const container = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

async function api(path, { method = 'GET', body, query } = {}) {
  let url = path;
  if (query && typeof query === 'object') {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }

  const headers = {};
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const msg = data?.error?.message || data?.message || `Eroare HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function apiWithHeaders(path, { method = 'GET', body, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(path, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Eroare HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function setAuth(token, user) {
  state.token = token;
  state.user = user;
  if (token) localStorage.setItem('tw_token', token);
  else localStorage.removeItem('tw_token');

  const label = $('current-user-label');
  const btnOpen = $('btn-open-auth');
  const btnLogout = $('btn-logout');

  if (user) {
    label.textContent = `${user.fullName || user.name || user.email} (${user.role})`;
    btnOpen.hidden = true;
    btnLogout.hidden = false;
  } else {
    label.textContent = 'Neautentificat';
    btnOpen.hidden = false;
    btnLogout.hidden = true;
    $('cart-count-badge').textContent = '0';
  }
}

function switchView(viewName) {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('is-active', sec.id === `view-${viewName}`);
  });

  if (viewName === 'catalog') loadCatalog();
  if (viewName === 'cart') loadCart();
  if (viewName === 'orders') loadOrders();
  if (viewName === 'seller') loadSellerProducts();
  if (viewName === 'admin') loadAdminLab();
}

// ---------- Categories & Catalog ----------
async function loadCategories() {
  try {
    const data = await api('/api/categories');
    state.categories = Array.isArray(data) ? data : data?.items ?? [];
    const filterSel = $('filter-category');
    const sellerSel = $('seller-category');

    filterSel.innerHTML = '<option value="">Toate categoriile</option>';
    sellerSel.innerHTML = '';

    for (const c of state.categories) {
      const opt1 = document.createElement('option');
      opt1.value = c.id;
      opt1.textContent = c.name;
      filterSel.appendChild(opt1);

      const opt2 = document.createElement('option');
      opt2.value = c.id;
      opt2.textContent = c.name;
      sellerSel.appendChild(opt2);
    }
  } catch (err) {
    showToast(`Eroare categorii: ${err.message}`, 'error');
  }
}

async function loadCatalog() {
  try {
    const query = {
      search: $('filter-search').value.trim(),
      categoryId: $('filter-category').value,
      minPrice: $('filter-min-price').value,
      maxPrice: $('filter-max-price').value,
      inStock: $('filter-in-stock').checked ? 'true' : '',
      sort: $('filter-sort').value,
      page: state.catalogPage,
      pageSize: state.catalogPageSize,
    };

    const data = await api('/api/products', { query });
    const items = data?.items ?? [];
    const p = data?.pagination ?? { page: 1, totalPages: 1, total: items.length };
    state.catalogTotalPages = p.totalPages || 1;

    $('catalog-summary').textContent = `${p.total ?? items.length} produse găsite`;
    $('catalog-page-info').textContent = `Pagina ${p.page} din ${state.catalogTotalPages}`;
    $('btn-prev-page').disabled = p.page <= 1;
    $('btn-next-page').disabled = p.page >= state.catalogTotalPages;

    const grid = $('catalog-grid');
    if (items.length === 0) {
      grid.innerHTML = '<p class="muted">Niciun produs nu corespunde filtrelor.</p>';
      return;
    }

    grid.innerHTML = items
      .map(
        (prod) => `
      <article class="card product-card">
        <div>
          <span class="muted">${escapeHtml(prod.sku)}</span>
          <h3>${escapeHtml(prod.name)}</h3>
          <p class="muted">${escapeHtml(prod.description || '')}</p>
        </div>
        <div class="product-card__meta">
          <strong>${formatMoney(prod.priceCents ?? prod.price_cents)}</strong>
          <span class="pill">${prod.stock > 0 ? `Stoc: ${prod.stock}` : 'Stoc epuizat'}</span>
        </div>
        <button
          type="button"
          class="btn btn-primary"
          data-add-to-cart="${prod.id}"
          ${prod.stock <= 0 ? 'disabled' : ''}
        >
          Adaugă în coș
        </button>
      </article>
    `,
      )
      .join('');

    grid.querySelectorAll('[data-add-to-cart]').forEach((btn) => {
      btn.addEventListener('click', () => addToCart(Number(btn.dataset.addToCart)));
    });
  } catch (err) {
    showToast(`Eroare catalog: ${err.message}`, 'error');
  }
}

async function addToCart(productId) {
  if (!state.user) {
    showToast('Autentifică-te mai întâi ca client.', 'warn');
    openAuthModal('login');
    return;
  }
  try {
    const cart = await api('/api/cart');
    const existing = (cart?.items ?? []).find((it) => (it.productId ?? it.product_id) === productId);
    await api('/api/cart/items', { method: 'PUT', body: { productId, quantity: (existing?.quantity || 0) + 1 } });
    showToast('Produs adăugat în coș.', 'success');
    await refreshCartBadge();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---------- Cart & Checkout ----------
async function refreshCartBadge() {
  if (!state.user || state.user.role !== 'customer') {
    $('cart-count-badge').textContent = '0';
    return;
  }
  try {
    const cart = await api('/api/cart');
    const items = cart?.items ?? [];
    const totalQty = items.reduce((acc, it) => acc + Number(it.quantity || 0), 0);
    $('cart-count-badge').textContent = String(totalQty);
  } catch {
    $('cart-count-badge').textContent = '0';
  }
}

async function loadCart() {
  const list = $('cart-items-list');
  if (!state.user || state.user.role !== 'customer') {
    list.innerHTML = '<p class="muted">Autentifică-te cu un cont de tip <strong>customer</strong> pentru a folosi coșul.</p>';
    $('cart-total-label').textContent = '0.00 RON';
    return;
  }
  try {
    const cart = await api('/api/cart');
    const items = cart?.items ?? [];
    $('cart-total-label').textContent = formatMoney(cart?.totalCents ?? cart?.total_cents ?? 0);
    await refreshCartBadge();

    if (items.length === 0) {
      list.innerHTML = '<p class="muted">Coșul este gol.</p>';
      return;
    }

    list.innerHTML = items
      .map(
        (item) => `
      <div class="list-row">
        <div>
          <strong>${escapeHtml(item.name ?? item.productName)}</strong>
          <div class="muted">${item.quantity} × ${formatMoney(item.priceCents ?? item.unitPriceCents ?? item.price_cents)}</div>
        </div>
        <button type="button" class="btn btn-ghost" data-remove-cart="${item.productId ?? item.product_id}">
          Șterge
        </button>
      </div>
    `,
      )
      .join('');

    list.querySelectorAll('[data-remove-cart]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/cart/items/${btn.dataset.removeCart}`, { method: 'DELETE' });
          await loadCart();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---------- Orders & STA Inspector ----------
async function loadOrders() {
  const list = $('orders-list');
  if (!state.user) {
    list.innerHTML = '<p class="muted">Autentifică-te pentru a vedea comenzile.</p>';
    return;
  }
  try {
    const status = $('orders-status-filter').value;
    const data = await api('/api/orders', { query: { status, pageSize: 50 } });
    const items = data?.items ?? [];

    if (items.length === 0) {
      list.innerHTML = '<p class="muted">Nu există comenzi pentru filtrul selectat.</p>';
      return;
    }

    list.innerHTML = items
      .map(
        (ord) => `
      <button type="button" class="order-row ${state.selectedOrderId === ord.id ? 'is-selected' : ''}" data-order-id="${ord.id}">
        <div>
          <strong>#${ord.id} · ${escapeHtml(ord.order_number || '')}</strong>
          <div class="muted">${formatMoney(ord.total_cents)}</div>
        </div>
        <span class="pill">${escapeHtml(ord.status)}</span>
      </button>
    `,
      )
      .join('');

    list.querySelectorAll('[data-order-id]').forEach((btn) => {
      btn.addEventListener('click', () => inspectOrder(Number(btn.dataset.orderId)));
    });

    if (state.selectedOrderId) {
      await inspectOrder(state.selectedOrderId);
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function inspectOrder(orderId) {
  state.selectedOrderId = orderId;
  try {
    const data = await api(`/api/orders/${orderId}`);
    const order = data?.order ?? data;

    $('sta-pipeline').innerHTML = ORDER_PIPELINE.map(
      (st) => `<span class="pipeline-step ${order.status === st ? 'is-current' : ''}">${st}</span>`,
    ).join('');

    const refundBox = $('order-refund-box');
    if (order.refund) {
      refundBox.hidden = false;
      refundBox.textContent = `Rambursare simulată: ${order.refund.refund_percent}% (${formatMoney(order.refund.refund_amount_cents)}) — ${order.refund.reason || ''}`;
    } else {
      refundBox.hidden = true;
    }

    const transitions = order.transitions ?? [];
    $('order-transitions-table').innerHTML = transitions.length
      ? `<table class="mini-table"><thead><tr><th>De la</th><th>Către</th><th>Rol</th><th>Motiv</th></tr></thead><tbody>${transitions
          .map(
            (t) =>
              `<tr><td>${escapeHtml(t.from_status || '-')}</td><td><strong>${escapeHtml(t.to_status)}</strong></td><td>${escapeHtml(t.actor_role)}</td><td>${escapeHtml(t.reason || '')}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<p class="muted">Fără tranziții.</p>';

    const attempts = order.attempts ?? [];
    $('order-attempts-table').innerHTML = attempts.length
      ? `<table class="mini-table"><thead><tr><th>#</th><th>HTTP</th><th>Latență</th><th>Eroare</th></tr></thead><tbody>${attempts
          .map(
            (a) =>
              `<tr><td>${a.attempt_number ?? a.id}</td><td>${a.http_status ?? '-'}</td><td>${a.latency_ms ?? '-'} ms</td><td>${escapeHtml(a.error_message || '-')}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<p class="muted">Nicio încercare externă înregistrată.</p>';

    const callbacks = order.callbacks ?? [];
    $('order-callbacks-table').innerHTML = callbacks.length
      ? `<table class="mini-table"><thead><tr><th>Event ID</th><th>Tip</th><th>Primiri</th></tr></thead><tbody>${callbacks
          .map(
            (cb) =>
              `<tr><td><code>${escapeHtml(cb.event_id)}</code></td><td>${escapeHtml(cb.event_type)}</td><td>${cb.received_count}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<p class="muted">Niciun callback procesat.</p>';

    $('cb-order-id').value = String(order.id);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---------- Seller Studio ----------
async function loadSellerProducts() {
  const list = $('seller-products-list');
  if (!state.user || (state.user.role !== 'seller' && state.user.role !== 'admin')) {
    list.innerHTML = '<p class="muted">Autentifică-te cu un cont <strong>seller</strong> sau <strong>admin</strong>.</p>';
    return;
  }
  try {
    const data = await api('/api/products', { query: { pageSize: 100 } });
    const items = (data?.items ?? []).filter(
      (p) => state.user.role === 'admin' || (p.sellerId ?? p.seller_id) === state.user.id,
    );
    if (items.length === 0) {
      list.innerHTML = '<p class="muted">Nu ai produse publicate încă.</p>';
      return;
    }
    list.innerHTML = items
      .map(
        (p) => `
      <div class="list-row">
        <div>
          <strong>${escapeHtml(p.name)}</strong>
          <div class="muted">${escapeHtml(p.sku)} · ${formatMoney(p.priceCents ?? p.price_cents)} · Stoc: ${p.stock}</div>
        </div>
        <button type="button" class="btn btn-secondary" data-edit-prod="${p.id}">Editează</button>
      </div>
    `,
      )
      .join('');

    list.querySelectorAll('[data-edit-prod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prod = items.find((x) => x.id === Number(btn.dataset.editProd));
        if (!prod) return;
        $('seller-form-title').textContent = `Editează produs #${prod.id}`;
        $('seller-product-id').value = prod.id;
        $('seller-name').value = prod.name;
        $('seller-sku').value = prod.sku;
        $('seller-category').value = prod.categoryId ?? prod.category_id;
        $('seller-price').value = prod.priceCents ?? prod.price_cents;
        $('seller-stock').value = prod.stock;
        $('seller-description').value = prod.description || '';
      });
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---------- Admin Lab ----------
async function loadAdminLab() {
  const kpis = $('admin-kpis');
  if (!state.user || state.user.role !== 'admin') {
    kpis.innerHTML = '<p class="muted">Autentifică-te cu contul <strong>admin</strong> pentru Lab EXT + STA.</p>';
    return;
  }
  try {
    const stats = await api('/api/admin/stats');
    kpis.innerHTML = `
      <div class="card"><strong>Încercări EXT</strong><div class="kpi-value">${stats.totalAttempts ?? 0}</div></div>
      <div class="card"><strong>Callback-uri duplicate</strong><div class="kpi-value">${stats.duplicateCallbacks ?? 0}</div></div>
      <div class="card"><strong>Rambursări simulate</strong><div class="kpi-value">${stats.refunds?.count ?? 0}</div></div>
      <div class="card"><strong>Circuit Breaker</strong><div class="kpi-value">${escapeHtml(stats.circuit?.state || 'CLOSED')}</div></div>
    `;

    const simCfg = await api('/api/admin/simulator/config');
    if (simCfg?.config) {
      $('sim-fault-mode').value = simCfg.config.faultMode ?? 'none';
      $('sim-fail-first-n').value = simCfg.config.failFirstN ?? 0;
      $('sim-retry-after').value = simCfg.config.retryAfterSeconds ?? 1;
      $('sim-timeout-delay').value = simCfg.config.timeoutDelayMs ?? 1500;
      $('sim-dup-count').value = simCfg.config.duplicateCallbackCount ?? 1;
      $('sim-auto-confirm').checked = Boolean(simCfg.config.autoConfirmCallback);
    }

    const events = simCfg?.eventLog ?? simCfg?.events ?? simCfg?.recentEvents ?? [];
    $('simulator-event-log').innerHTML = events.length
      ? `<pre class="code-box">${escapeHtml(JSON.stringify(events.slice(-10), null, 2))}</pre>`
      : '<p class="muted">Niciun eveniment în simulator.</p>';
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---------- Auth Modal ----------
function openAuthModal(mode = 'login') {
  state.authMode = mode;
  $('auth-modal-title').textContent = mode === 'login' ? 'Autentificare' : 'Înregistrare';
  $('tab-login').className = mode === 'login' ? 'btn btn-secondary is-active' : 'btn btn-ghost';
  $('tab-register').className = mode === 'register' ? 'btn btn-secondary is-active' : 'btn btn-ghost';
  $('register-name-field').hidden = mode !== 'register';
  $('register-role-field').hidden = mode !== 'register';
  const dialog = $('auth-modal');
  if (!dialog.open) dialog.showModal();
}

// ---------- Event Listeners ----------
function bindEvents() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  $('demo-account-select').addEventListener('change', async (e) => {
    const email = e.target.value;
    if (!email) return;
    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: { email, password: 'demo1234' },
      });
      setAuth(res.token, res.user);
      showToast(`Autentificat ca ${res.user.email} (${res.user.role})`, 'success');
      await refreshCartBadge();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  $('btn-open-auth').addEventListener('click', () => openAuthModal('login'));
  $('btn-close-auth').addEventListener('click', () => $('auth-modal').close());
  $('tab-login').addEventListener('click', () => openAuthModal('login'));
  $('tab-register').addEventListener('click', () => openAuthModal('register'));

  $('btn-logout').addEventListener('click', () => {
    setAuth(null, null);
    showToast('Deconectat.', 'info');
  });

  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const email = $('auth-email').value.trim();
      const password = $('auth-password').value;
      const res =
        state.authMode === 'login'
          ? await api('/api/auth/login', { method: 'POST', body: { email, password } })
          : await api('/api/auth/register', {
              method: 'POST',
              body: {
                fullName: $('auth-name').value.trim(),
                role: $('auth-role').value,
                email,
                password,
              },
            });
      setAuth(res.token, res.user);
      $('auth-modal').close();
      showToast(`Bun venit, ${res.user.fullName || res.user.name || res.user.email}!`, 'success');
      await refreshCartBadge();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('catalog-filters').addEventListener('submit', (e) => {
    e.preventDefault();
    state.catalogPage = 1;
    loadCatalog();
  });
  $('btn-prev-page').addEventListener('click', () => {
    if (state.catalogPage > 1) {
      state.catalogPage -= 1;
      loadCatalog();
    }
  });
  $('btn-next-page').addEventListener('click', () => {
    if (state.catalogPage < state.catalogTotalPages) {
      state.catalogPage += 1;
      loadCatalog();
    }
  });

  $('btn-gen-idem-key').addEventListener('click', () => {
    $('checkout-idempotency-key').value = genIdempotencyKey();
  });

  $('btn-clear-cart').addEventListener('click', async () => {
    try {
      await api('/api/cart', { method: 'DELETE' });
      await loadCart();
      showToast('Coșul a fost golit.', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('checkout-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = $('checkout-result');
    try {
      const key = $('checkout-idempotency-key').value.trim();
      const res = await apiWithHeaders('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: {
          shippingAddress: $('checkout-address').value.trim(),
          autoDispatch: $('checkout-auto-dispatch').checked,
        },
      });
      out.hidden = false;
      out.textContent = JSON.stringify(res, null, 2);
      showToast('Comanda a fost procesată.', 'success');
      await loadCart();
    } catch (err) {
      out.hidden = false;
      out.textContent = err.message;
      showToast(err.message, 'error');
    }
  });

  $('btn-refresh-orders').addEventListener('click', loadOrders);
  $('orders-status-filter').addEventListener('change', loadOrders);

  $('btn-dispatch-order').addEventListener('click', async () => {
    if (!state.selectedOrderId) return;
    try {
      await api(`/api/orders/${state.selectedOrderId}/dispatch`, { method: 'POST' });
      showToast('Dispatch EXT executat.', 'success');
      await inspectOrder(state.selectedOrderId);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btn-cancel-order').addEventListener('click', async () => {
    if (!state.selectedOrderId) return;
    try {
      await api(`/api/orders/${state.selectedOrderId}/cancel`, {
        method: 'POST',
        body: { reason: 'Anulat din interfața SPA.' },
      });
      showToast('Comanda a fost anulată.', 'info');
      await inspectOrder(state.selectedOrderId);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btn-test-illegal-transition').addEventListener('click', async () => {
    if (!state.selectedOrderId) return;
    try {
      await api(`/api/orders/${state.selectedOrderId}/transition`, {
        method: 'POST',
        body: { targetState: 'DELIVERED', reason: 'Test tranziție ilegală.' },
      });
      showToast('Tranziția a fost aplicată.', 'info');
    } catch (err) {
      showToast(`Respins conform STA (HTTP ${err.status}): ${err.message}`, 'warn');
    }
  });

  $('btn-reset-seller-form').addEventListener('click', () => {
    $('seller-form-title').textContent = 'Adaugă produs nou';
    $('seller-product-id').value = '';
    $('seller-product-form').reset();
  });

  $('seller-product-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('seller-product-id').value;
    const payload = {
      name: $('seller-name').value.trim(),
      sku: $('seller-sku').value.trim(),
      categoryId: Number($('seller-category').value),
      priceCents: Number($('seller-price').value),
      stock: Number($('seller-stock').value),
      description: $('seller-description').value.trim(),
    };
    try {
      if (id) {
        await api(`/api/products/${id}`, { method: 'PATCH', body: payload });
        showToast('Produs actualizat.', 'success');
      } else {
        await api('/api/products', { method: 'POST', body: payload });
        showToast('Produs adăugat.', 'success');
      }
      $('btn-reset-seller-form').click();
      await loadSellerProducts();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btn-test-rbac-403').addEventListener('click', async () => {
    try {
      await api('/api/admin/stats');
      showToast('Ai acces admin (HTTP 200).', 'info');
    } catch (err) {
      showToast(`RBAC confirmat (HTTP ${err.status}): ${err.message}`, 'warn');
    }
  });

  $('btn-reset-circuit').addEventListener('click', async () => {
    try {
      await api('/api/admin/circuit/reset', { method: 'POST' });
      showToast('Circuit Breaker resetat.', 'success');
      await loadAdminLab();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('simulator-config-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/simulator/config', {
        method: 'POST',
        body: {
          faultMode: $('sim-fault-mode').value,
          failFirstN: Number($('sim-fail-first-n').value),
          retryAfterSeconds: Number($('sim-retry-after').value),
          timeoutDelayMs: Number($('sim-timeout-delay').value),
          duplicateCallbackCount: Number($('sim-dup-count').value),
          autoConfirmCallback: $('sim-auto-confirm').checked,
        },
      });
      showToast('Configurația simulatorului a fost aplicată.', 'success');
      await loadAdminLab();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('manual-callback-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = $('cb-result');
    try {
      const res = await api('/api/admin/simulator/callback', {
        method: 'POST',
        body: {
          orderId: Number($('cb-order-id').value),
          eventId: $('cb-event-id').value.trim(),
          eventType: $('cb-event-type').value,
          trackingCode: $('cb-tracking-code').value.trim() || undefined,
          count: Number($('cb-repeat-count').value),
        },
      });
      out.hidden = false;
      out.textContent = JSON.stringify(res, null, 2);
      showToast('Callback-uri trimise.', 'success');
      await loadAdminLab();
    } catch (err) {
      out.hidden = false;
      out.textContent = err.message;
      showToast(err.message, 'error');
    }
  });
}

async function init() {
  bindEvents();
  $('checkout-idempotency-key').value = genIdempotencyKey();

  if (state.token) {
    try {
      const me = await api('/api/auth/me');
      setAuth(state.token, me.user ?? me);
      await refreshCartBadge();
    } catch {
      setAuth(null, null);
    }
  } else {
    setAuth(null, null);
  }

  await loadCategories();
  await loadCatalog();
}

init();