# Plan de Împărțire a Task-urilor & Ghid de Implementare de la 0 (M1 → M2 → M3)

**Proiect:** Marketplace și Gestiunea Comenzilor — Tema 6 (Tehnologii Web)  
**Pachete arhitecturale obligatorii:** `EXT` (Integrare externă rezilientă) + `STA` (Mașină de stări & idempotență) + Extensia opțională (Politici de anulare & rambursare simulată)  
**Echipă (3 studente):** **Alexandra**, **Alexia**, **Maria**  
**Obiectiv:** Reconstruirea proiectului de la zero într-un repository Git comun, cu împărțire echitabilă **atât la livrabilul intermediar M2, cât și la livrabilul final M3**, fără suprapuneri pe fișiere, ajungând exact la rezultatul final verificat (`520` produse, `120` comenzi, `19/19` teste, `7/7` verificări EXT+STA, SPA cu 5 ecrane, load-test `0%` erori, rapoarte și documentație completă).

---

## 1. Ce trebuie să avem la fiecare livrabil: M1, M2 și M3

### Checklist `[M1]` — Specificație & Schelet Repository
- [ ] Repository Git creat și configurat pe branch `main` (`.gitignore`, `package.json` cu `"type": "module"` și scripturile `npm`).
- [ ] Structura completă de directoare (`src/`, `public/`, `scripts/`, `tests/`, `docs/adr/`, `reports/`, `data/`).
- [ ] `docs/M1-specification.md` — actori și roluri RBAC, cazuri de utilizare, reguli de business & invariante critice (`INV-01..INV-06`), schema celor 10 tabele SQLite, specificația API REST, profilul de sarcină și planul de teste.
- [ ] `README.md` (versiunea inițială: descriere proiect, cerințe Node.js `>= 22.13`, structura echipei și comenzi de bază).

### Checklist `[M2]` — STOP INTERMEDIAR (API + Persistență + Reguli EXT/STA + Seed + Teste inițiale)
- [ ] **Tot ce este în `[M1]`** gata și pe `main`.
- [ ] **Persistență & Core (`[Alexandra]`):** `src/config.js`, `src/db/schema.js` (10 tabele cu constrângeri `CHECK`/`UNIQUE`/`FK`), `src/db/database.js` (`node:sqlite` WAL + tranzacții `BEGIN IMMEDIATE`), `src/domain/validation.js`, `src/http/router.js`, `src/http/routes.js`, `src/services/auth-service.js` (JWT HMAC-SHA256 + `scrypt` + RBAC), `src/app.js`, `src/server.js`, `src/start-all.js`.
- [ ] **Reguli STA + EXT + Comenzi (`[Alexia]`):** `src/domain/order-state-machine.js` (8 stări + `HTTP 409`), `src/domain/cancellation-policy.js` (100%/90%/interzis), `src/services/external-supplier-client.js` (timeout, retry max 4 încercări, backoff+jitter, `Retry-After`, Circuit Breaker, audit), `src/services/order-service.js` (`Idempotency-Key`, stoc atomic, webhook HMAC idempotent, anulare idempotentă).
- [ ] **Catalog, Coș, Simulator & Seed (`[Maria]`):** `src/services/catalog-service.js`, `src/services/cart-service.js`, `src/simulator/app.js` + `src/simulator/server.js` (port `:4001`, moduri `429`/`500`/`timeout`/`flaky_*` + callback-uri duplicate `1..5x`), `scripts/seed.js` (`520` produse, `120` comenzi, 10 categorii, 15 vânzători, 30 clienți, 1 admin).
- [ ] **Teste automate API (toate 3):** `tests/helpers.js` + `tests/rbac-validation.test.js` (`[Alexandra]`), `tests/sta-state-machine.test.js` + `tests/ext-resilience.test.js` (`[Alexia]`), `tests/api-e2e-flows.test.js` (`[Maria]`, fără testul SPA).
- [ ] **Verificare M2:** `node scripts/seed.js --reset` + `node --test tests/*.test.js` trec 100%, iar `node src/start-all.js` pornește API (`:3000`) + Simulator (`:4001`). *(Opțional: tag Git `v0.2-M2`.)*

### Checklist `[M3]` — Livrare Finală Integrată (SPA + Teste Complete + Rapoarte + ADR + Demo)
- [ ] **Tot ce este în `[M1]` și `[M2]`** gata și pe `main`.
- [ ] **Interfață SPA integrată (`public/`):** `public/index.html` + `public/styles.css` (`[Alexia]`) și `public/app.js` (`[Maria]`) — cele 5 ecrane complete (Catalog 520+ produse, Coș & Checkout cu `Idempotency-Key`, Comenzi & Inspector STA + buton testare `HTTP 409`, Studio Vânzător + test `HTTP 403`, Lab EXT+STA Admin + injecție live `429/500/timeout` și callback duplicate).
- [ ] **Testele complete (`19/19 PASS`):** activarea testului de servire SPA în `tests/api-e2e-flows.test.js` (`[Maria]`).
- [ ] **Scripturi & Rapoarte generate (`[Alexandra]`):**
  - `scripts/run-coverage.js` -> `reports/coverage-report.txt` & `reports/coverage-summary.json` (`~92%` linii / `~97%` funcții);
  - `scripts/verify-packages.js` -> `reports/package-verification-report.json` (`7/7 PASS`);
  - `scripts/load-test.js` -> `reports/load-test-report.md` & `reports/load-test-results.json` (`>200 req/s`, `0%` erori).
- [ ] **Documentație finală completă:**
  - `docs/adr/ADR-001-EXT-external-integration-resilience.md` & `docs/adr/ADR-002-STA-order-state-machine-idempotency.md` (`[Alexia]`);
  - `docs/capacity-estimate.md` + `README.md` final actualizat cu rezultatele reale (`[Alexandra]`);
  - `docs/DEMO.md` (`[Maria]`) — ghidul pas cu pas de demonstrație live pe `http://127.0.0.1:3000`.

> **Regulă clară pentru oprirea la M2:** Pentru predarea **M2**, implementați **doar** elementele marcate cu **`[M1]`** și **`[M2]`**. Tot ce este marcat cu **`[M3]`** (`public/*`, `scripts/{run-coverage,verify-packages,load-test}.js`, `reports/*`, `docs/adr/*`, `docs/capacity-estimate.md`, `docs/DEMO.md`) rămâne pentru etapa M3!

---

## 2. Împărțirea Echitabilă a Muncii (Egală și la M2, și la Final M3)

Munca este împărțită astfel încât **fiecare studentă să aibă contribuție egală de cod și teste la M2**, plus contribuție clară în M3, cu **zero suprapuneri pe fișiere**:

| Studentă | Ce livrează până la **`[M2]`** (Backend + Teste) | Ce livrează în **`[M3]`** (SPA / QA / Docs) | Volum M1+M2 | Volum M3 | Total |
| --- | --- | --- | --- | --- | --- |
| **Alexandra** | `[M1]` Setup repo, `.gitignore`, `package.json`, `docs/M1-specification.md`, `README.md`<br>`[M2]` `src/config.js`, `src/db/{database,schema}.js`, `src/domain/validation.js`, `src/http/{router,routes}.js`, `src/services/auth-service.js`, `src/{app,server,start-all}.js`, `tests/{helpers,rbac-validation.test}.js` | `[M3]` `scripts/run-coverage.js`, `scripts/verify-packages.js`, `scripts/load-test.js`, generare `reports/*` (5 rapoarte), `docs/capacity-estimate.md`, actualizare finală `README.md` | ~**1.420 linii** (16 fișiere) | ~**550 linii** + 5 rapoarte | ~**1.970 linii** (20 fișiere) |
| **Alexia** | `[M2]` `src/domain/order-state-machine.js` (STA — 8 stări), `src/domain/cancellation-policy.js`, `src/services/external-supplier-client.js` (EXT), `src/services/order-service.js` (Comenzi + Invariante + HMAC), `tests/sta-state-machine.test.js`, `tests/ext-resilience.test.js` | `[M3]` `public/index.html` (structura celor 5 ecrane SPA), `public/styles.css` (design responsiv), `docs/adr/ADR-001-EXT-...md`, `docs/adr/ADR-002-STA-...md` | ~**1.660 linii** (6 fișiere, complexitate ridicată) | ~**865 linii** (4 fișiere) | ~**2.525 linii** (10 fișiere) |
| **Maria** | `[M2]` `src/services/catalog-service.js`, `src/services/cart-service.js`, `src/simulator/app.js` & `server.js` (Microserviciul Simulator `:4001`), `scripts/seed.js` (`520` produse / `120` comenzi), `tests/api-e2e-flows.test.js` (fluxuri E2E API + seed + anulare) | `[M3]` `public/app.js` (toată logica client SPA conectată la API + activare test SPA în `api-e2e-flows.test.js`), `docs/DEMO.md` | ~**1.290 linii** (6 fișiere) | ~**1.135 linii** (2 fișiere) | ~**2.425 linii** (8 fișiere) |

### Harta Completă a Fișierelor (Proprietar + Etapă M1 / M2 / M3)

```text
proiect-tema-6/
├── .gitignore                                              [M1] [Alexandra]
├── package.json                                            [M1] [Alexandra]
├── README.md                                               [M1/M3] [Alexandra]
├── data/                                                   (generat automat la rulare, ignorat în Git)
├── docs/
│   ├── M1-specification.md                                 [M1] [Alexandra]
│   ├── capacity-estimate.md                                [M3] [Alexandra]
│   ├── DEMO.md                                             [M3] [Maria]
│   └── adr/
│       ├── ADR-001-EXT-external-integration-resilience.md  [M3] [Alexia]
│       └── ADR-002-STA-order-state-machine-idempotency.md  [M3] [Alexia]
├── public/
│   ├── index.html                                          [M3] [Alexia]
│   ├── styles.css                                          [M3] [Alexia]
│   └── app.js                                              [M3] [Maria]
├── reports/                                                [M3] [Alexandra - generate prin scripturi]
│   ├── coverage-report.txt
│   ├── coverage-summary.json
│   ├── load-test-report.md
│   ├── load-test-results.json
│   └── package-verification-report.json
├── scripts/
│   ├── seed.js                                             [M2] [Maria]
│   ├── run-coverage.js                                     [M3] [Alexandra]
│   ├── verify-packages.js                                  [M3] [Alexandra]
│   └── load-test.js                                        [M3] [Alexandra]
├── src/
│   ├── config.js                                           [M2] [Alexandra]
│   ├── app.js                                              [M2] [Alexandra]
│   ├── server.js                                           [M2] [Alexandra]
│   ├── start-all.js                                        [M2] [Alexandra]
│   ├── db/
│   │   ├── database.js                                     [M2] [Alexandra]
│   │   └── schema.js                                       [M2] [Alexandra]
│   ├── domain/
│   │   ├── validation.js                                   [M2] [Alexandra]
│   │   ├── order-state-machine.js                          [M2] [Alexia]
│   │   └── cancellation-policy.js                          [M2] [Alexia]
│   ├── http/
│   │   ├── router.js                                       [M2] [Alexandra]
│   │   └── routes.js                                       [M2] [Alexandra]
│   ├── services/
│   │   ├── auth-service.js                                 [M2] [Alexandra]
│   │   ├── catalog-service.js                              [M2] [Maria]
│   │   ├── cart-service.js                                 [M2] [Maria]
│   │   ├── external-supplier-client.js                     [M2] [Alexia]
│   │   └── order-service.js                                [M2] [Alexia]
│   └── simulator/
│       ├── app.js                                          [M2] [Maria]
│       └── server.js                                       [M2] [Maria]
└── tests/
    ├── helpers.js                                          [M2] [Alexandra]
    ├── rbac-validation.test.js                             [M2] [Alexandra]
    ├── sta-state-machine.test.js                           [M2] [Alexia]
    ├── ext-resilience.test.js                              [M2] [Alexia]
    └── api-e2e-flows.test.js                               [M2/M3] [Maria]
```

---

## 3. Etapa 0 — Pregătirea Mediului de Lucru și Crearea Proiectului de la 0

Proiectul folosește **Node.js nativ (>= 22.13, recomandat v24.x)** cu modulele built-in `node:sqlite`, `node:http`, `node:crypto` și `node:test`. **Nu aveți nevoie de `npm install` sau pachete externe grele**, ceea ce elimină complet erorile de compatibilitate între laptopuri!

### 3.1 Instalări și verificări pe fiecare laptop (Alexandra, Alexia, Maria)

1. Instalați (dacă nu sunt deja instalate):
   - **Node.js >= 22.13** (recomandat **Node.js 24 LTS** de pe `nodejs.org`);
   - **Git** (de pe `git-scm.com`);
   - **Visual Studio Code**.
2. Deschideți un terminal (**PowerShell** sau **Git Bash**) și verificați versiunile:
   ```powershell
   node -v
   # Trebuie să afișeze v22.13.0 sau mai nou (ex: v24.20.0)

   git --version
   ```
3. Configurați identitatea Git (fiecare pe laptopul ei, o singură dată):
   ```powershell
   git config --global user.name "Numele Tau"
   git config --global user.email "emailul.tau@exemplu.com"
   ```

> **Notă Windows PowerShell:** Dacă `npm ...` dă eroare de *Execution Policy* (`running scripts is disabled`), folosiți `npm.cmd ...` sau direct `node ...` (de ex. `node src/start-all.js`).

### 3.2 Inițializarea proiectului de la 0 în Repository (`[M1]` — face **Alexandra** prima)

Presupunem că aveți deja un repository gol pe GitHub / GitLab (`https://github.com/alexandra435/Proiect-TW`):

```powershell
# 1. Clonează repository-ul gol
git clone https://github.com/alexandra435/Proiect-TW
cd tema6-marketplace-orders

# 2. Deschide mediul de lucru în VS Code
code .

# 3. Creează structura de foldere a proiectului
New-Item -ItemType Directory -Force -Path data, docs\adr, public, reports, scripts, src\db, src\domain, src\http, src\services, src\simulator, tests
```

**Alexandra** creează primele 2 fișiere de bază:

1. **`.gitignore`**:
   ```gitignore
   node_modules/
   data/*.sqlite
   data/*.sqlite-wal
   data/*.sqlite-shm
   *.log
   .DS_Store
   ```

2. **`package.json`**:
   ```json
   {
     "name": "tema6-marketplace-orders",
     "version": "1.0.0",
     "description": "Marketplace si gestiunea comenzilor (Tema 6 - Tehnologii Web) cu pachetele obligatorii EXT + STA",
     "type": "module",
     "engines": {
       "node": ">=22.13.0"
     },
     "scripts": {
       "start": "node src/start-all.js",
       "start:api": "node src/server.js",
       "start:simulator": "node src/simulator/server.js",
       "seed": "node scripts/seed.js",
       "seed:reset": "node scripts/seed.js --reset",
       "test": "node --test tests/*.test.js",
       "test:coverage": "node scripts/run-coverage.js",
       "verify:packages": "node scripts/verify-packages.js",
       "load-test": "node scripts/load-test.js"
     },
     "keywords": [
       "marketplace",
       "orders",
       "state-machine",
       "resilience",
       "idempotency",
       "web-technologies"
     ],
     "license": "MIT"
   }
   ```

3. **Primul commit și push pe `main`:**
   ```powershell
   git checkout -b main
   git add .gitignore package.json
   git commit -m "chore: initializare proiect Node.js ESM si structura repository"
   git push -u origin main
   ```

### 3.3 Clonarea și deschiderea proiectului (fac **Alexia** și **Maria**)

După primul `push` al Alexandrei, **Alexia** și **Maria** rulează fiecare pe laptopul ei:

```powershell
git clone <URL_REPO> tema6-marketplace-orders
cd tema6-marketplace-orders
code .
git status
```

*(În VS Code deschideți terminalul integrat cu `` Ctrl + ` ``.)*

---

## 4. Ghid Practic de Lucru cu Git în Echipă

### 4.1 Regula de aur: fiecare lucrează pe branch-ul propriu!
Nu faceți commit direct pe `main` (cu excepția inițializării).

**Numele recomandate de branch-uri (pe etape):**
- **Pentru M2:**
  - Alexandra: `m2/alexandra-core-db-auth`, apoi `m2/alexandra-routes-rbac-tests`
  - Alexia: `m2/alexia-sta-ext-orders`
  - Maria: `m2/maria-catalog-cart-simulator-seed`
- **Pentru M3:**
  - Alexandra: `m3/alexandra-qa-scripts-load-capacity`
  - Alexia: `m3/alexia-spa-layout-adrs`
  - Maria: `m3/maria-spa-logic-demo`

### 4.2 Comenzile Git zilnice (copy-paste)

```powershell
# 1. Aduci ultimele modificări din main înainte să începi
git checkout main
git pull origin main

# 2. Creezi branch-ul tău (prima dată)
git checkout -b m2/maria-catalog-cart-simulator-seed

#    ...sau te muți pe el (zilele următoare) și aduci update-urile din main:
git checkout m2/maria-catalog-cart-simulator-seed
git merge main

# 3. Verifici ce ai modificat
git status
git diff

# 4. Salvezi munca local (commit-uri mici și clare)
git add src/services/catalog-service.js src/services/cart-service.js
git commit -m "feat(catalog): implementare CatalogService cu filtrare/paginare si CartService"

# 5. Urci branch-ul pe GitHub / GitLab
git push -u origin m2/maria-catalog-cart-simulator-seed
# (ulterior pe același branch e suficient doar: git push)

# 6. Merge în main (preferabil prin Pull Request pe GitHub/GitLab, sau local):
git checkout main
git pull origin main
git merge m2/maria-catalog-cart-simulator-seed
git push origin main

# 7. Comenzi de diagnostic / urgență:
git log --oneline --graph --all -n 15   # vizualizare istoric
git stash                               # pune deoparte modificările nesalvate
git stash pop                           # le recuperează
git checkout -- cale/fisier.js          # anulează modificările nesalvate dintr-un fișier
```

> **Sfat pentru predarea M2:** Când totul pentru M2 trece 100%, creați un **tag Git** pe `main` ca dovadă clară a livrabilului M2:
> ```powershell
> git checkout main
> git pull origin main
> git tag -a v0.2-M2 -m "Livrabil M2: API complet, SQLite, EXT+STA, Seed 520/120, Teste API"
> git push origin v0.2-M2
> ```

---

## 5. Ordinea de Execuție (Roadmap pe 4 Etape — cu STOP clar la M2)

| Etapă | Livrabil | Ce face **Alexandra** | Ce face **Alexia** | Ce face **Maria** | Sincronizare Git |
| --- | --- | --- | --- | --- | --- |
| **Etapa 1** | `[M1]` + `[M2]` Fundație | `docs/M1-specification.md`, `README.md`, `src/config.js`, `src/db/*`, `src/domain/validation.js`, `src/http/router.js` | `src/domain/order-state-machine.js`, `src/domain/cancellation-policy.js` | `src/simulator/app.js`, `src/simulator/server.js` (microserviciul `:4001` este independent!) | Toate 3 fac merge în `main`, apoi `git pull origin main`. |
| **Etapa 2** | `[M2]` Servicii, Seed & Integrare API | `src/services/auth-service.js`, `src/http/routes.js`, `src/app.js`, `src/server.js`, `src/start-all.js` | `src/services/external-supplier-client.js`, `src/services/order-service.js` | `src/services/catalog-service.js`, `src/services/cart-service.js`, `scripts/seed.js` | **Alexia** și **Maria** fac merge cu serviciile și seed-ul, apoi **Alexandra** integrează `routes.js`/`app.js`/`start-all.js` și face merge. |
| **Etapa 3** | `[M2]` Teste API (**STOP M2!**) | `tests/helpers.js` (urcat primul!), `tests/rbac-validation.test.js` | `tests/sta-state-machine.test.js`, `tests/ext-resilience.test.js` | `tests/api-e2e-flows.test.js` (toate testele API + seed + anulare) | **Alexandra** urcă `tests/helpers.js` -> toate 3 urcă testele -> **tag `v0.2-M2`**. **AICI VĂ OPRIȚI PENTRU M2!** |
| **Etapa 4** | `[M3]` SPA, Rapoarte, ADR & Demo | `scripts/run-coverage.js`, `scripts/verify-packages.js`, `scripts/load-test.js`, generare `reports/*`, `docs/capacity-estimate.md`, update `README.md` | `public/index.html`, `public/styles.css`, `docs/adr/ADR-001-...md`, `docs/adr/ADR-002-...md` | `public/app.js` (conectat la `index.html` făcut de Alexia), activare test SPA în `api-e2e-flows.test.js`, `docs/DEMO.md` | **Alexia** face merge cu `index.html` + `styles.css` prima -> **Maria** finalizează `app.js` + `DEMO.md` -> **Alexandra** rulează scripturile și urcă rapoartele finale (`reports/*`). |

---

## 6. Instrucțiuni Detaliate — ALEXANDRA

### Partea 1 — Pentru `[M1]` și `[M2]` (Core Backend, DB, Auth/RBAC, Integrare & Teste RBAC)

1. **`[M1]` `.gitignore`, `package.json`, `docs/M1-specification.md`, `README.md`:**
   - Inițializează repository-ul și scrie specificația M1 (actori/RBAC, cazuri de utilizare, invariante `INV-01..INV-06`, schema DB, tabel API REST, profil sarcină, plan de teste) și un `README.md` cu comenzile de pornire/testare.
2. **`[M2]` `src/config.js`:**
   - Exportă `loadConfig(overrides = {})`: `rootDir`, `port` (`3000`), `host` (`127.0.0.1`), `simulatorPort` (`4001`), `simulatorUrl` (`http://127.0.0.1:4001`), `dbPath` (`data/marketplace.sqlite`), `jwtSecret`, `webhookSecret`, `tokenTtlSeconds` (`86400`), `ext` (`maxRetries: 3`, `baseDelayMs: 120`, `maxDelayMs: 1200`, `timeoutMs: 800`, `circuitFailureThreshold: 5`, `circuitResetMs: 5000`).
3. **`[M2]` `src/db/schema.js`:**
   - Exportă `SCHEMA_SQL` cu cele **10 tabele relaționale** SQLite + indecși: `users`, `categories`, `products` (`CHECK (stock >= 0)`, `CHECK (price_cents > 0)`), `cart_items`, `orders` (`status CHECK` cu cele 8 stări, `idempotency_key UNIQUE`, `stock_reserved`, `stock_released`, `version`), `order_items`, `order_transitions`, `external_attempts`, `processed_callbacks` (`event_id UNIQUE`, `received_count`), `simulated_refunds` (`order_id UNIQUE`).
4. **`[M2]` `src/db/database.js`:**
   - Exportă clasa `AppDatabase` peste `DatabaseSync` din `node:sqlite`: `PRAGMA foreign_keys = ON`, `journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`, metodele `prepare(sql)`, `exec(sql)`, `transaction(fn)` (`BEGIN IMMEDIATE ... COMMIT/ROLLBACK`), `close()`.
5. **`[M2]` `src/domain/validation.js`:**
   - Exportă `ValidationError` (`400`), `AppError`, `validateEmail`, `validateNonEmptyString`, `validatePositiveInt`, `validateNonNegativeInt`, `validateProductPayload`.
6. **`[M2]` `src/http/router.js`:**
   - Exportă `sendJson`, `readRawBody`, clasa `Router` (`get/post/put/patch/delete/match` cu parametri `:id`, `:productId`) și `handleRouteError(res, err)` (mapează `400`, `401`, `403`, `404`, `409`, `500` + erori SQLite).
7. **`[M2]` `src/services/auth-service.js`:**
   - Exportă `hashPassword`, `verifyPassword` (`crypto.scryptSync` + `timingSafeEqual`), clasa `AuthService` (JWT HMAC-SHA256: `signToken`, `verifyToken`, `register` doar pentru `customer`/`seller` — respinge `admin` cu `403`, `login`, `listDemoAccounts`) și `requireRole(user, allowedRoles)` (`401` / `403`).
8. **`[M2]` `src/http/routes.js`, `src/app.js`, `src/server.js`, `src/start-all.js`:**
   - `routes.js`: exportă `registerRoutes(router, { authService, catalogService, cartService, orderService, supplierClient })` cu toate rutele din Secțiunea 9.
   - `app.js`: exportă `createMarketplaceApp(overrides = {})` — leagă toate cele 5 servicii, CORS/securitate, rutarea `/api/*` și servirea statică din `public/` (gata pentru M3).
   - `server.js`: pornește API-ul cu auto-seed.
   - `start-all.js`: pornește simultan Simulatorul (`:4001`) și Marketplace API (`:3000`) cu auto-seed și afișare conturi demo.
9. **`[M2]` `tests/helpers.js` și `tests/rbac-validation.test.js`:**
   - `helpers.js`: exportă `startTestStack(options)` (pornește Simulator + Marketplace pe porturi efemere `:0` cu SQLite `:memory:`, helper `request`, `loginAs`, `close`) și `waitUntil`.
   - `rbac-validation.test.js`: verifică `401` neautentificat, `403` pentru `customer` pe rute privilegiate, izolare între vânzători (`seller2` vs produs `seller1` -> `403`), blocare register `admin`, validare `400` și stoc insuficient `409`.

> **STOP M2 pentru Alexandra!** Verifică cu: `node --test tests/rbac-validation.test.js`

### Partea 2 — Pentru `[M3]` (Scripturi QA, Coverage, Verificare Pachete, Load-Test, Rapoarte & Capacitate)

10. **`[M3]` `scripts/run-coverage.js`:** rulează `node --test --experimental-test-coverage tests/*.test.js` și salvează `reports/coverage-report.txt` + `reports/coverage-summary.json`.
11. **`[M3]` `scripts/verify-packages.js`:** rulează automat cele 7 verificări end-to-end (`DATA` 520/120, `EXT` `flaky_429`, `EXT` `500` limitat la 4/4, `EXT` `flaky_timeout`, `STA` 8 stări + `409`, `STA+EXT` callback duplicat `3x`, `RBAC` `403`) și salvează `reports/package-verification-report.json`.
12. **`[M3]` `scripts/load-test.js`:** 16 workeri concurenți × 10s, mix 95% citiri / 5% scrieri grele (`POST /api/orders` + dispatch + callback), generează `reports/load-test-report.md` și `reports/load-test-results.json`.
13. **`[M3]` `docs/capacity-estimate.md` + actualizare `README.md`:** calculează capacitatea sigură (70% headroom), utilizatorii concurenți (Legea lui Little), stocarea pe 1 an, bottleneck-urile și planul de scalare pe baza cifrelor reale din `load-test-report.md`, apoi adaugă în `README.md` link-urile și rezultatele finale.

---

## 7. Instrucțiuni Detaliate — ALEXIA

### Partea 1 — Pentru `[M2]` (Mașina de Stări STA, Politici Anulare, Client Extern EXT, OrderService & Teste STA/EXT)

1. **`[M2]` `src/domain/order-state-machine.js`:**
   - **8 stări explicite** (`CREATED`, `STOCK_RESERVED`, `DISPATCH_PENDING`, `DISPATCH_FAILED`, `CONFIRMED`, `SHIPPED`, `DELIVERED`, `CANCELLED`), stări terminale (`DELIVERED`, `CANCELLED`), tabelul înghețat `ALLOWED_TRANSITIONS`, `DELIVERY_STATUS_BY_STATE`, `CALLBACK_EVENT_TO_STATE` (`SUPPLIER_CONFIRMED`, `ORDER_SHIPPED`, `ORDER_DELIVERED`);
   - `InvalidStateTransitionError` (`statusCode = 409`, `code = 'INVALID_STATE_TRANSITION'`);
   - Funcții: `isValidState`, `isTerminalState`, `getAllowedNextStates`, `canTransition`, `assertValidTransition`, `getDeliveryStatusForState`, `getStateMachineMetadata`.
2. **`[M2]` `src/domain/cancellation-policy.js`:**
   - Exportă `evaluateCancellationPolicy(order)`: `100%` rambursare simulată înainte de confirmare (`CREATED`, `STOCK_RESERVED`, `DISPATCH_PENDING`, `DISPATCH_FAILED`), `90%` în `CONFIRMED`, interzisă în `SHIPPED`/`DELIVERED`/`CANCELLED`.
3. **`[M2]` `src/services/external-supplier-client.js`:**
   - Exportă `ExternalSupplierClient(db, config, options)`:
     - **Timeout per încercare:** `AbortSignal.timeout(timeoutMs)`;
     - **Retry strict limitat:** `1` încercare inițială + maxim `maxRetries` (`3` -> max **4 încercări totale**);
     - Reîncearcă doar pe `429`, `5xx`, `TIMEOUT` și erori de rețea; oprește imediat pe `4xx` non-429;
     - Respectă `Retry-After` la `429`, altfel aplică **backoff exponențial + jitter**;
     - **Circuit Breaker:** `CLOSED -> OPEN -> HALF_OPEN` (`getCircuitStatus()`, `resetCircuit()`);
     - Audit persistent al fiecărei încercări în tabela `external_attempts`;
     - Metode admin către simulator: `getSimulatorConfig()`, `updateSimulatorConfig(patch)`, `triggerSimulatorCallback(payload)`.
4. **`[M2]` `src/services/order-service.js`:**
   - Exportă `signWebhookPayload`, `verifyWebhookSignature` (HMAC-SHA256 cu `timingSafeEqual`) și clasa `OrderService(db, config, supplierClient)`:
     - `createOrder`: idempotență pe `Idempotency-Key`, scădere condiționată stoc (`WHERE id = ? AND stock >= ?`) în `db.transaction`, `CREATED -> STOCK_RESERVED`, golire coș, auto-dispatch;
     - `dispatchOrder`: `-> DISPATCH_PENDING`, apel client EXT, trecere în `DISPATCH_FAILED` la epuizarea retry-urilor;
     - `transitionOrder`: validat prin `assertValidTransition` + update condiționat `WHERE id = ? AND status = ?`;
     - `handleDeliveryCallback`: verificare HMAC (`401`), deduplicare în `processed_callbacks` (`UNIQUE(event_id)` + `received_count`), deduplicare semantică, validare STA (`409` la tranziții ilegale), update atomic;
     - `cancelOrder`: anulare idempotentă, politică 100%/90%, restaurare unică a stocului (`stock_reserved = 1 AND stock_released = 0`), inserare în `simulated_refunds`;
     - `listOrders`, `getOrderById` (filtrare pe rol `customer`/`seller`/`admin`), `getDashboardStats`.
5. **`[M2]` `tests/sta-state-machine.test.js` și `tests/ext-resilience.test.js`:**
   - `sta-state-machine.test.js`: 8 stări, 15+ perechi de tranziții ilegale (`409` pe API și webhook), `Idempotency-Key`, callback-uri duplicate (`3x` același `eventId` + duplicat semantic), anulare idempotentă.
   - `ext-resilience.test.js`: recuperare pe `flaky_429` (+ `Retry-After`), `flaky_500`, `flaky_timeout`, oprire strictă la `4/4` încercări pe `500` persistent -> `DISPATCH_FAILED` + recovery, Circuit Breaker (`OPEN` + reset), respingere HMAC invalid (`401`).

> **STOP M2 pentru Alexia!** Verifică cu: `node --test tests/sta-state-machine.test.js tests/ext-resilience.test.js`

### Partea 2 — Pentru `[M3]` (Interfață HTML/CSS SPA & Ambele ADR-uri)

6. **`[M3]` `public/index.html` și `public/styles.css`:**
   - Construiește scheletul HTML al celor **5 ecrane** (`Catalog Produse`, `Coș & Checkout`, `Comenzi & STA`, `Studio Vânzător`, `Lab EXT + STA (Admin)`), bara de comutare rapidă între conturi demo, modalul de Login/Register, containerul de toast-uri și stilizarea completă responsivă (inclusiv badge-uri colorate pe fiecare din cele 8 stări STA).
   - *Contract cu Maria:* agreează cu Maria ID-urile elementelor DOM (`#view-catalog`, `#view-cart`, `#view-orders`, `#view-seller`, `#view-admin`, formulare, tabele) înainte să facă merge pe `main`.
7. **`[M3]` `docs/adr/ADR-001-EXT-external-integration-resilience.md` și `docs/adr/ADR-002-STA-order-state-machine-idempotency.md`:**
   - Documentează contextul, decizia arhitecturală, alternativele evaluate și consecințele pentru pachetele EXT și STA.

---

## 8. Instrucțiuni Detaliate — MARIA

### Partea 1 — Pentru `[M2]` (Catalog, Coș, Simulator Extern HTTP `:4001`, Seeder 520/120 & Teste E2E API)

1. **`[M2]` `src/simulator/app.js` și `src/simulator/server.js`:**
   - Exportă `createSimulatorApp({ webhookSecret })` — microserviciu HTTP independent pe portul `4001`:
     - `GET/POST /api/simulator/config`: configurare live pentru `faultMode` (`none`, `429`, `500`, `timeout`, `flaky_429`, `flaky_500`, `flaky_timeout`), `failFirstN`, `retryAfterSeconds`, `timeoutDelayMs`, `autoConfirmCallback`, `callbackDelayMs`, `duplicateCallbackCount` (`1..5`);
     - `POST /api/supplier/dispatch`: aplică injecția de eșec, deduplică după `X-Idempotency-Key`, returnează `202 Accepted` cu `{ dispatchId, trackingCode }` și trimite automat `duplicateCallbackCount` webhook-uri semnate HMAC-SHA256 (`X-Webhook-Signature`);
     - `POST /api/simulator/send-callback`: trimite manual `1..5` callback-uri duplicate către `POST /api/webhooks/delivery` și returnează raportul fiecărei încercări;
     - Jurnal intern `eventLog` pentru inspecție.
   - `server.js`: pornire standalone pe `config.simulatorPort` (`4001`).
2. **`[M2]` `src/services/catalog-service.js`:**
   - Exportă `CatalogService(db)`: `listCategories`, `createCategory`, `listProducts(query)` (filtrare `search`, `categoryId`, `sellerId`, `minPrice`, `maxPrice`, `inStock`, sortare și paginare), `getProductById`, `createProduct(actor, payload)`, `updateProduct(actor, productId, payload)` (cu verificare strictă ownership `existing.seller_id !== actor.id` -> `403`).
3. **`[M2]` `src/services/cart-service.js`:**
   - Exportă `CartService(db)`: `getCart(customerId)`, `upsertItem(customerId, { productId, quantity })` (cu verificare stoc disponibil -> `409 INSUFFICIENT_STOCK`), `removeItem`, `clearCart`.
4. **`[M2]` `scripts/seed.js`:**
   - Exportă `seedDatabase(db, options = {})` + rulare CLI (`--reset`);
   - Folosește PRNG determinist (Mulberry32, seed `20260601`) și populează exact: **1 admin**, **15 vânzători**, **30 clienți** (toți cu parola `demo1234`), **10 categorii**, **520 produse** și **120 comenzi** distribuite realist pe stările mașinii de stări (cu `order_items`, `order_transitions`, `external_attempts`, `processed_callbacks`, `simulated_refunds`).
5. **`[M2]` `tests/api-e2e-flows.test.js`:**
   - Verifică volumul seed (`520` produse, `120` comenzi), fluxul complet end-to-end (vânzător publică produs -> client adaugă în coș -> comandă -> callback-uri duplicate -> `DELIVERED`), politica de anulare (`90%` în `CONFIRMED`, respinsă cu `409` după `SHIPPED`) și filtrarea/căutarea catalogului. *(În M3 adaugă aici și testul final care verifică servirea SPA-ului `/` + `/app.js` + `/styles.css`.)*

> **STOP M2 pentru Maria!** Verifică cu: `node scripts/seed.js --reset` și `node --test tests/api-e2e-flows.test.js`

### Partea 2 — Pentru `[M3]` (Logica Client SPA Completă & Ghid Demonstrație)

6. **`[M3]` `public/app.js`:**
   - Implementează toată logica Vanilla JS a SPA-ului (fără framework-uri):
     - Helper `apiFetch` cu token JWT din `localStorage` și afișare toast-uri pentru erori (`401`, `403`, `409`);
     - Comutator rapid între conturile demo + modal Login/Register;
     - Cele 5 ecrane interactive: **Catalog** (căutare, filtre, paginare, adăugare coș), **Coș & Checkout** (`Idempotency-Key`, plasare comandă), **Comenzi & Inspector STA** (pipeline vizual 8 stări, tabele audit `order_transitions` / `external_attempts` / `processed_callbacks`, anulare cu rambursare simulată, buton live **„Testează tranziție ilegală → DELIVERED”** -> `HTTP 409`), **Studio Vânzător** (publicare/editare + test live `HTTP 403` pentru `customer`) și **Lab EXT + STA (Admin)** (KPI-uri, control live simulator, reset Circuit Breaker, consolă trimitere callback-uri duplicate + jurnal live).
   - Activează testul de servire SPA din `tests/api-e2e-flows.test.js`.
7. **`[M3]` `docs/DEMO.md`:**
   - Redactează scenariul pas cu pas (5–7 minute) pentru prezentarea live a proiectului (pornire, conturi demo, pașii A–E pentru Seed, RBAC, EXT, STA, Anulare simulată + comenzile CLI).

---

## 9. Contracte Comune de Integrare (API, Porturi, Conturi Demo)

- **Porturi:** API + SPA pe `http://127.0.0.1:3000`, Simulator Extern pe `http://127.0.0.1:4001`.
- **Conturi demo (parolă comună `demo1234`):**
  - `client@marketplace.local` (`customer`)
  - `seller1@marketplace.local`, `seller2@marketplace.local` (`seller`)
  - `admin@marketplace.local` (`admin`)

| Metodă & Rută | Roluri | Header / Payload cheie |
| --- | --- | --- |
| `GET /api/health`, `GET /api/meta/state-machine` | Public | — |
| `GET /api/auth/demo-accounts`, `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` | Public / Auth | `{ email, password }` -> `{ token, user }` |
| `GET /api/categories`, `POST /api/categories` | Public / `admin` | `{ slug, name, description }` |
| `GET /api/products`, `GET /api/products/:id` | Public | `search, categoryId, sellerId, minPrice, maxPrice, inStock, sort, page, pageSize` |
| `POST /api/products`, `PATCH /api/products/:id` | `seller`, `admin` | `{ name, description, categoryId, priceCents, stock, sku }` |
| `GET/PUT/DELETE /api/cart*` | `customer` | `{ productId, quantity }` |
| `GET /api/orders`, `GET /api/orders/:id` | `customer`, `seller`, `admin` | `status, page, pageSize` |
| `POST /api/orders` | `customer` | Header `Idempotency-Key`, `{ shippingAddress, items?, autoDispatch? }` |
| `POST /api/orders/:id/dispatch`, `POST /api/orders/:id/transition` | `seller`, `admin` | `{ targetState, reason }` |
| `POST /api/orders/:id/cancel` | `customer`, `admin` | `{ reason }` |
| `POST /api/webhooks/delivery` | Simulator | Header `X-Webhook-Signature`, `{ eventId, orderId, eventType, trackingCode }` |
| `GET /api/admin/stats`, `GET/POST /api/admin/simulator/config`, `POST /api/admin/simulator/callback`, `POST /api/admin/circuit/reset` | `admin` | Configurare fault-uri, trimitere callback duplicate, reset circuit |

---

## 10. Checklist de Verificare la Checkpoint-ul M2 și la Final (M3)

### Verificare la STOP `[M2]` (după merge pe `main`):
```powershell
node scripts/seed.js --reset          # Confirmă: 520 produse, 120 comenzi
node --test tests/*.test.js           # Toate testele API (RBAC, STA, EXT, E2E) PASS
node src/start-all.js                 # API (:3000) + Simulator (:4001) pornesc fără erori
```

### Verificare Finală `[M3]` (după merge final pe `main`):
```powershell
node scripts/seed.js --reset          # 520 produse, 120 comenzi
node --test tests/*.test.js           # 19 / 19 teste PASS (0 eșecuri)
node scripts/run-coverage.js          # ~92% linii / ~97% funcții -> reports/coverage-report.txt
node scripts/verify-packages.js       # 7 / 7 verificări PASS -> reports/package-verification-report.json
node scripts/load-test.js             # >200 req/s, 0% erori -> reports/load-test-report.md
node src/start-all.js                 # Verificare vizuală completă pe http://127.0.0.1:3000
```

### Împărțire recomandată la Prezentarea Live (6 minute total)
- **Alexandra (2 min):** Arhitectura aplicației, baza de date SQLite (10 tabele + tranzacții atomice), RBAC (`HTTP 403` live), raportul de coverage (`~92%`), testul de încărcare (`~258 req/s`, `0%` erori) și estimarea capacității.
- **Alexia (2 min):** Pachetele obligatorii **EXT** și **STA** — demonstrație live `flaky_429` + `duplicateCallbackCount = 3`, oprire strictă `4/4` pe `500`, tranziție ilegală `HTTP 409`, politică anulare `90%` și deciziile din `ADR-001` & `ADR-002`.
- **Maria (2 min):** Microserviciul Simulator Extern (`:4001`), seed-ul sintetic (`520` produse / `120` comenzi), fluxul complet în interfața SPA (catalog -> coș -> comandă -> inspector STA -> Lab Admin) și rularea live a testelor E2E.
