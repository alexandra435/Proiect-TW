# Specificație Arhitecturală și Funcțională — `[M1]`

**Proiect:** Marketplace și Gestiunea Comenzilor — Tema 6 (Tehnologii Web)  
**Echipă:** Full Stack Bakers (**Alexandra**, **Alexia**, **Maria**)  
**Pachete arhitecturale obligatorii:**
- **`EXT`** — Integrare externă rezilientă (timeout, retry limitat, backoff exponențial + jitter, `Retry-After`, Circuit Breaker, audit persistent)
- **`STA`** — Mașină de stări explicită (8 stări) & idempotență end-to-end (`Idempotency-Key`, webhook-uri HMAC deduplicate)
- **Extensie opțională:** Politici de anulare și rambursare simulată (`100%` / `90%` / interzis)

---

## 1. Actori și Matrice RBAC

Sistemul utilizează autentificare bazată pe JWT semnat cu **HMAC-SHA256** (`HS256`) și parole hash-uite cu **`crypto.scryptSync`** (cu verificare `timingSafeEqual`).

| Rol | Descriere | Permisiuni principale | Restricții cheie |
| --- | --- | --- | --- |
| **Public (neautentificat)** | Vizitator | `GET /api/health`, `GET /api/meta/state-machine`, `GET /api/categories`, `GET /api/products*`, `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/demo-accounts` | Primește `HTTP 401` pe orice rută protejată. Nu se poate înregistra ca `admin` (`HTTP 403`). |
| **`customer`** | Client marketplace | Gestionează propriul coș (`/api/cart*`), plasează comenzi (`POST /api/orders` cu `Idempotency-Key`), vizualizează doar propriile comenzi, anulează propriile comenzi conform politicii | Primește `HTTP 403` pe rutele de `seller` și `admin` (`POST /api/products`, `POST /api/orders/:id/dispatch`, `/api/admin/*`). |
| **`seller`** | Vânzător | Publică produse (`POST /api/products`), editează **exclusiv** propriile produse (`PATCH /api/products/:id`), vede comenzile care conțin produsele sale, declanșează dispatch/tranziții permise | Nu poate edita produsele altui vânzător (`HTTP 403`). Nu are acces la `/api/cart*` și `/api/admin/*` (`HTTP 403`). |
| **`admin`** | Administrator | Acces complet la categorii, produse, toate comenzile, tranziții/anulări, statistici, configurare live simulator extern (`429`/`500`/`timeout`), trimitere callback-uri duplicate, reset Circuit Breaker | Nu poate fi creat prin `POST /api/auth/register` (`HTTP 403`). |

---

## 2. Cazuri de Utilizare (UC)

| ID | Nume | Actor(i) | Rezumat flux |
| --- | --- | --- | --- |
| `UC-01` | Autentificare & Înregistrare | Public / Toți | Înregistrare (`customer` sau `seller`) și login cu emitere JWT + verificare sesiune (`GET /api/auth/me`). |
| `UC-02` | Explorare Catalog | Public / Toți | Filtrare după text (`search`), `categoryId`, `sellerId`, `minPrice`, `maxPrice`, `inStock`, sortare și paginare (`520+` produse). |
| `UC-03` | Administrare Produse (Vânzător) | `seller`, `admin` | Creare și actualizare produs (preț, stoc, descriere) cu verificare strictă de ownership pentru `seller`. |
| `UC-04` | Gestionare Coș de Cumpărături | `customer` | Adăugare/actualizare cantitate cu validare de stoc disponibil (`409 INSUFFICIENT_STOCK`), ștergere articol, golire coș. |
| `UC-05` | Plasare Comandă Idempotentă | `customer` | Trimitere `POST /api/orders` cu header `Idempotency-Key`. Rezervare atomică de stoc în tranzacție `BEGIN IMMEDIATE` și golire coș. |
| `UC-06` | Dispatch Rezilient către Furnizor (`EXT`) | Sistem / `seller` / `admin` | Apel HTTP către simulator (`:4001`) cu timeout per încercare, max 4 încercări (1 + 3 retry), backoff+jitter / `Retry-After`, Circuit Breaker și audit în `external_attempts`. |
| `UC-07` | Procesare Webhook Livrare (`STA` + HMAC) | Simulator Extern | Verificare semnătură `X-Webhook-Signature` (`401` dacă invalidă), deduplicare pe `eventId` (`processed_callbacks`) și validare tranziție STA (`409` dacă ilegală). |
| `UC-08` | Tranziții Manuale & Inspecție Audit | `seller`, `admin` | Avansare stare prin `POST /api/orders/:id/transition` doar pe arce permise și vizualizare jurnal `order_transitions`, `external_attempts`, `processed_callbacks`. |
| `UC-09` | Anulare Comandă & Rambursare Simulată | `customer`, `admin` | Evaluare politică (`100%` înainte de `CONFIRMED`, `90%` în `CONFIRMED`, `409` în `SHIPPED`/`DELIVERED`/`CANCELLED`), restaurare unică de stoc și înregistrare în `simulated_refunds`. |
| `UC-10` | Laborator EXT + STA (Admin) | `admin` | Injecție live de fault-uri (`429`, `500`, `timeout`, `flaky_*`), trimitere callback-uri duplicate (`1..5x`), reset Circuit Breaker și vizualizare KPI-uri. |

---

## 3. Reguli de Business și Invariante Critice (`INV-01` .. `INV-06`)

| Cod | Invariantă | Mecanism de aplicare |
| --- | --- | --- |
| **`INV-01`** | **Stocul produsului nu poate deveni negativ** (`stock >= 0`) și prețul trebuie să fie strict pozitiv (`price_cents > 0`). | Constrângeri SQL `CHECK (stock >= 0)`, `CHECK (price_cents > 0)` + update atomic condiționat `WHERE id = ? AND stock >= ?` în tranzacție `BEGIN IMMEDIATE`. |
| **`INV-02`** | **Crearea comenzii este strict idempotentă** pe `Idempotency-Key`. | Constrângere `UNIQUE(idempotency_key)` pe tabela `orders`; retransmiterea aceleiași chei întoarce comanda existentă fără a rezerva stocul de două ori. |
| **`INV-03`** | **Mașina de stări STA respectă strict cele 8 stări și tranzițiile permise.** | Stări valide: `CREATED`, `STOCK_RESERVED`, `DISPATCH_PENDING`, `DISPATCH_FAILED`, `CONFIRMED`, `SHIPPED`, `DELIVERED`, `CANCELLED`. Orice tranziție ilegală (inclusiv din stări terminale `DELIVERED`/`CANCELLED`) returnează `HTTP 409 INVALID_STATE_TRANSITION`. |
| **`INV-04`** | **Webhook-urile externe sunt autentificate HMAC și deduplicate.** | Verificare HMAC-SHA256 (`timingSafeEqual`) -> `401` dacă invalid; deduplicare pe `processed_callbacks.event_id UNIQUE` (cu incrementare `received_count`) și deduplicare semantică pe starea curentă. |
| **`INV-05`** | **Retry-ul către serviciul extern este strict mărginit și auditat.** | Maxim `1 + maxRetries` (`4`) încercări per dispatch, cu `AbortSignal.timeout`, respectare `Retry-After` pe `429`, backoff exponențial + jitter, oprire imediată pe `4xx` (non-429), Circuit Breaker (`CLOSED -> OPEN -> HALF_OPEN`) și logare în `external_attempts`. |
| **`INV-06`** | **Anularea și restaurarea stocului sunt idempotente și respectă politica de rambursare.** | Stocul rezervat se eliberează o singură dată (`stock_reserved = 1 AND stock_released = 0`), iar rambursarea simulată (`100%` sau `90%`) este garantată unică per comandă prin `simulated_refunds.order_id UNIQUE`. |

### Tranziții Permise în Mașina de Stări (`STA`)

- `CREATED` → `STOCK_RESERVED`, `CANCELLED`
- `STOCK_RESERVED` → `DISPATCH_PENDING`, `CANCELLED`
- `DISPATCH_PENDING` → `CONFIRMED`, `DISPATCH_FAILED`, `CANCELLED`
- `DISPATCH_FAILED` → `DISPATCH_PENDING`, `CANCELLED`
- `CONFIRMED` → `SHIPPED`, `CANCELLED`
- `SHIPPED` → `DELIVERED`
- `DELIVERED` → *(stare terminală — niciun arc de ieșire)*
- `CANCELLED` → *(stare terminală — niciun arc de ieșire)*

---

## 4. Schema Bazei de Date SQLite (10 Tabele Relaționale)

Baza de date rulează cu `node:sqlite` (`DatabaseSync`), având activate `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL` și `PRAGMA busy_timeout = 5000`.

| # | Tabelă | Rol | Constrângeri critice |
| --- | --- | --- | --- |
| 1 | `users` | Conturi utilizatori (`customer`, `seller`, `admin`) | `email UNIQUE`, `CHECK (role IN (...))` |
| 2 | `categories` | Categorii de produse (10 în seed) | `slug UNIQUE` |
| 3 | `products` | Catalog produse (520 în seed) | `sku UNIQUE`, `FK seller_id`, `FK category_id`, `CHECK (price_cents > 0)`, `CHECK (stock >= 0)` |
| 4 | `cart_items` | Articole din coșul fiecărui client | `UNIQUE (customer_id, product_id)`, `CHECK (quantity > 0)` |
| 5 | `orders` | Comenzi (120 în seed) + stare STA + flag-uri stoc | `order_number UNIQUE`, `idempotency_key UNIQUE`, `CHECK (status IN (8 stări))`, `stock_reserved`, `stock_released`, `version` |
| 6 | `order_items` | Snapshot linii de comandă (preț, cantitate, vânzător) | `FK order_id`, `FK product_id`, `FK seller_id`, `CHECK (quantity > 0)` |
| 7 | `order_transitions` | Jurnal imuabil al tuturor tranzițiilor de stare | `FK order_id`, `CHECK (to_status IN (8 stări))` |
| 8 | `external_attempts` | Audit al fiecărei încercări HTTP către simulator (`EXT`) | `FK order_id`, `CHECK (attempt_number >= 1)`, `http_status`, `outcome`, `latency_ms`, `retry_after_ms` |
| 9 | `processed_callbacks` | Deduplicare webhook-uri de livrare | `event_id UNIQUE`, `FK order_id`, `received_count >= 1` |
| 10 | `simulated_refunds` | Evidență unică a rambursărilor simulate la anulare | `order_id UNIQUE`, `CHECK (refund_percent IN (90, 100))` |

---

## 5. Specificația API REST

**Base URL API:** `http://127.0.0.1:3000`  
**Base URL Simulator Extern:** `http://127.0.0.1:4001`  
**Format răspuns erori:** `{ "error": { "code": "...", "message": "...", "details": ... } }`

| Metodă & Rută | Roluri | Header / Payload / Query cheie | Coduri HTTP tipice |
| --- | --- | --- | --- |
| `GET /api/health` | Public | — | `200` |
| `GET /api/meta/state-machine` | Public | — | `200` |
| `GET /api/auth/demo-accounts` | Public | — | `200` |
| `POST /api/auth/register` | Public | `{ email, password, fullName, role? }` (`customer`/`seller`) | `201`, `400`, `403`, `409` |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` | `200`, `400`, `401` |
| `GET /api/auth/me` | Auth | `Authorization: Bearer <jwt>` | `200`, `401` |
| `GET /api/categories` | Public | — | `200` |
| `POST /api/categories` | `admin` | `{ slug, name, description? }` | `201`, `400`, `401`, `403`, `409` |
| `GET /api/products` | Public | `?search&categoryId&sellerId&minPrice&maxPrice&inStock&sort&page&pageSize` | `200` |
| `GET /api/products/:id` | Public | — | `200`, `400`, `404` |
| `POST /api/products` | `seller`, `admin` | `{ name, description?, categoryId, priceCents, stock, sku }` | `201`, `400`, `401`, `403`, `409` |
| `PATCH /api/products/:id` | `seller` (proprietar), `admin` | Câmpuri parțiale din produs | `200`, `400`, `401`, `403`, `404` |
| `GET /api/cart` | `customer` | — | `200`, `401`, `403` |
| `PUT /api/cart/items` | `customer` | `{ productId, quantity }` | `200`, `400`, `401`, `403`, `404`, `409` |
| `DELETE /api/cart/items/:productId` | `customer` | — | `200`, `401`, `403` |
| `DELETE /api/cart` | `customer` | — | `200`, `401`, `403` |
| `GET /api/orders` | `customer`, `seller`, `admin` | `?status&page&pageSize` | `200`, `401` |
| `GET /api/orders/:id` | `customer`, `seller`, `admin` | Include `items`, `transitions`, `externalAttempts`, `processedCallbacks`, `refund` | `200`, `401`, `403`, `404` |
| `POST /api/orders` | `customer` | Header `Idempotency-Key`, `{ shippingAddress, items?, autoDispatch? }` | `201`, `200`, `400`, `401`, `403`, `409` |
| `POST /api/orders/:id/dispatch` | `seller`, `admin` | — | `200`, `401`, `403`, `404`, `409` |
| `POST /api/orders/:id/transition` | `seller`, `admin` | `{ targetState, reason? }` | `200`, `400`, `401`, `403`, `404`, `409` |
| `POST /api/orders/:id/cancel` | `customer`, `admin` | `{ reason? }` | `200`, `401`, `403`, `404`, `409` |
| `POST /api/webhooks/delivery` | Simulator | Header `X-Webhook-Signature`, `{ eventId, orderId, eventType, trackingCode? }` | `200`, `400`, `401`, `404`, `409` |
| `GET /api/admin/stats` | `admin` | — | `200`, `401`, `403` |
| `GET /api/admin/simulator/config` | `admin` | — | `200`, `401`, `403` |
| `POST /api/admin/simulator/config` | `admin` | `{ faultMode, failFirstN, retryAfterSeconds, timeoutDelayMs, ... }` | `200`, `401`, `403` |
| `POST /api/admin/simulator/callback` | `admin` | `{ orderId, eventType, eventId?, duplicateCount? }` | `200`, `401`, `403` |
| `POST /api/admin/circuit/reset` | `admin` | — | `200`, `401`, `403` |

---

## 6. Profilul de Sarcină și Obiective de Performanță

- **Volum inițial de date (Seed determinist):** `1` admin, `15` vânzători, `30` clienți, `10` categorii, **`520` produse**, **`120` comenzi** (cu istoric realist de tranziții, încercări externe, callback-uri și rambursări simulate).
- **Profil de sarcină (M3 load-test):**
  - `16` workeri concurenți timp de `10` secunde;
  - Mix operațional: **95% citiri** (`GET /api/products`, `GET /api/orders`, `GET /api/categories`, `GET /api/health`) și **5% scrieri grele** (`POST /api/orders` + rezervare stoc + dispatch + callback);
  - **Țintă SLO:** throughput `> 200 req/s`, rată de erori `0%`, latență `p95` redusă sub concurență SQLite WAL.

---

## 7. Planul de Teste

Toate testele rulează izolat folosind runner-ul nativ `node --test` pe porturi efemere (`:0`) și baze SQLite în memorie (`:memory:`).

| Suită | Proprietar | Obiective verificate |
| --- | --- | --- |
| `tests/rbac-validation.test.js` | Alexandra | `401` neautentificat / JWT invalid, blocare register `admin` (`403`), `403` pentru `customer`/`seller` pe rute interzise, izolare între vânzători (`403`), validare payload (`400`), constrângeri schema DB & rollback tranzacții, stoc insuficient (`409`). |
| `tests/sta-state-machine.test.js` | Alexia | Cele 8 stări, 15+ tranziții ilegale (`409` pe API și webhook), `Idempotency-Key` la creare comandă, callback-uri duplicate (`3x` `eventId` + duplicat semantic), anulare idempotentă. |
| `tests/ext-resilience.test.js` | Alexia | Recuperare pe `flaky_429` (+ `Retry-After`), `flaky_500`, `flaky_timeout`, oprire strictă la `4/4` încercări pe `500` persistent → `DISPATCH_FAILED` + recovery, Circuit Breaker (`OPEN` + reset), respingere HMAC invalid (`401`). |
| `tests/api-e2e-flows.test.js` | Maria | Volum seed (`520` produse / `120` comenzi), flux complet end-to-end (produs → coș → comandă → callback-uri duplicate → `DELIVERED`), politici anulare (`90%` în `CONFIRMED`, `409` după `SHIPPED`), filtrare/paginare catalog, iar în M3 servirea SPA. |
