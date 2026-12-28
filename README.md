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

- **Teste & Coverage:** `15/15` teste PASS, **`85.14%` linii / `87.23%` funcții** → [`reports/coverage-report.txt`](./reports/coverage-report.txt), [`reports/coverage-summary.json`](./reports/coverage-summary.json)
- **Verificare pachete (`EXT` + `STA` + `RBAC`):** **`7/7` PASS** → [`reports/package-verification-report.json`](./reports/package-verification-report.json)
- **Load Test (`16` workeri × `10s`):** **`1742.93 req/s`**, **`0%` erori**, `p95 = 19.07 ms` → [`reports/load-test-report.md`](./reports/load-test-report.md), [`reports/load-test-results.json`](./reports/load-test-results.json)
- **Estimare capacitate & probleme întâlnite:** [`docs/capacity-estimate.md`](./docs/capacity-estimate.md)

## Documentație & Fișiere principale

- Plan task-uri: [`PLAN_IMPARTIRE_TASKURI.md`](./PLAN_IMPARTIRE_TASKURI.md)
- Specificație M1: [`docs/M1-specification.md`](./docs/M1-specification.md)
- Estimare capacitate M3: [`docs/capacity-estimate.md`](./docs/capacity-estimate.md)
- Rapoarte generate: [`reports/`](./reports/)
- Scripturi: `scripts/seed.js`, `scripts/run-coverage.js`, `scripts/verify-packages.js`, `scripts/load-test.js`
- Cod sursă: `src/` (`db/`, `domain/`, `http/`, `services/`, `simulator/`)
- Teste: `tests/` (`helpers.js`, `rbac-validation.test.js`, `sta-state-machine.test.js`, `ext-resilience.test.js`, `api-e2e-flows.test.js`)
