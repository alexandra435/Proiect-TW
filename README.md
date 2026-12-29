# Proiect-TW — Marketplace și Gestiunea Comenzilor (Tema 6)

Proiectul echipei **Full Stack Bakers** (**Alexandra**, **Alexia**, **Maria**) pentru Tema 6 — Tehnologii Web (`EXT` + `STA` + anulare cu rambursare simulată).

## Cerințe

- **Node.js `>= 22.13.0`** (folosește doar module native: `node:sqlite`, `node:http`, `node:crypto`, `node:test`, fără `npm install`).

## Comenzi de bază

```powershell
# Resetare si populare baza de date (520 produse, 120 comenzi)
node scripts/seed.js --reset

# Pornire API (:3000) + Simulator Extern (:4001)
node src/start-all.js

# Rulare teste automate
node --test tests/*.test.js

# Scripturi M3 (coverage, verificare pachete, load test)
node scripts/run-coverage.js
node scripts/verify-packages.js
node scripts/load-test.js
```

### Conturi demo (parolă: `demo1234`)

- Client: `client@marketplace.local`
- Vânzători: `seller1@marketplace.local`, `seller2@marketplace.local`
- Admin: `admin@marketplace.local`

## Rezultate rapoarte (`[M3]`)

- **Teste & Coverage:** `16/16` teste PASS, **`85.98%` linii / `88.3%` funcții** → [`reports/coverage-report.txt`](./reports/coverage-report.txt), [`reports/coverage-summary.json`](./reports/coverage-summary.json)
- **Verificare pachete (`EXT` + `STA` + `RBAC`):** **`7/7` PASS** → [`reports/package-verification-report.json`](./reports/package-verification-report.json)
- **Load Test (`16` workeri × `10s`):** **`1742.93 req/s`**, **`0%` erori**, `p95 = 19.07 ms` → [`reports/load-test-report.md`](./reports/load-test-report.md), [`reports/load-test-results.json`](./reports/load-test-results.json)
- **Estimare capacitate & probleme întâlnite:** [`docs/capacity-estimate.md`](./docs/capacity-estimate.md)

## Erori, bug-uri și teste picate pe parcurs (rezolvate)

- **Bug-uri de integrare SPA (`public/app.js` ↔ API):**
  - La **Register**, formularul trimitea `name` în loc de `fullName` → `HTTP 400` (`VALIDATION_ERROR`). Rezolvat prin trimiterea `fullName` și afișarea lui în header.
  - Filtrele de preț din **Catalog** trimiteau `minPriceCents`/`maxPriceCents`, dar `CatalogService` citește `minPrice`/`maxPrice` → filtrele nu aveau efect. Aliniat numele parametrilor.
  - În **Coș**, prețul unitar apărea `0.00 RON` pentru că UI citea `unitPriceCents` în loc de `priceCents`, iar „Adaugă în coș” suprascria cantitatea cu `1` în loc să o incrementeze.
  - În **Lab Admin**, jurnalul simulatorului apărea mereu gol deoarece UI citea `events` în loc de `eventLog`.
- **Teste picate inițial și corectate:**
  - `tests/rbac-validation.test.js` *(FAILED → PASS)*: inițial `POST /api/auth/register` returna `400` în loc de `403` la `role: "admin"`, iar update-ul unui produs de către alt vânzător nu verifica `seller_id`.
  - `tests/sta-state-machine.test.js` *(FAILED → PASS)*: la anulare repetată pe aceeași comandă, stocul se restaura de două ori; rezolvat prin flag-ul `stock_released = 0 -> 1` în tranzacție.
  - `tests/ext-resilience.test.js` *(FAILED → PASS)*: la `flaky_429`, header-ul `Retry-After` nu era convertit în milisecunde și în `verify-packages.js` circuit breaker-ul rămânea `OPEN` (`503`) pentru scenariul următor.
  - `tests/api-e2e-flows.test.js` *(FAILED → PASS)*: testul de servire SPA a picat inițial cu `404` până la integrarea `public/index.html`, `styles.css` și `app.js`; la primele rulări ale `load-test.js` a apărut `409 INSUFFICIENT_STOCK` din cauza epuizării stocului din seed.

## Documentație & Fișiere principale

- Plan task-uri: [`PLAN_IMPARTIRE_TASKURI.md`](./PLAN_IMPARTIRE_TASKURI.md)
- Specificație M1: [`docs/M1-specification.md`](./docs/M1-specification.md)
- Ghid demo live: [`docs/DEMO.md`](./docs/DEMO.md)
- Decizii arhitecturale (ADR): [`ADR-001 (EXT)`](./docs/adr/ADR-001-EXT-external-integration-resilience.md), [`ADR-002 (STA)`](./docs/adr/ADR-002-STA-order-state-machine-idempotency.md)
- Estimare capacitate M3: [`docs/capacity-estimate.md`](./docs/capacity-estimate.md)
- Rapoarte generate: [`reports/`](./reports/)
- Interfață SPA: `public/index.html`, `public/styles.css`, `public/app.js`
- Scripturi: `scripts/seed.js`, `scripts/run-coverage.js`, `scripts/verify-packages.js`, `scripts/load-test.js`
- Cod sursă: `src/` (`db/`, `domain/`, `http/`, `services/`, `simulator/`)
- Teste: `tests/` (`helpers.js`, `rbac-validation.test.js`, `sta-state-machine.test.js`, `ext-resilience.test.js`, `api-e2e-flows.test.js`)
