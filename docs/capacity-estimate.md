# Estimare de Capacitate (M3)

Calculele de mai jos sunt facute pe baza rezultatelor din [`reports/load-test-report.md`](../reports/load-test-report.md).

## 1. Datele obtinute la testul de incarcare

- 16 workeri concurenti timp de 10 secunde (95% citiri, 5% comenzi noi)
- Throughput maxim masurat: **~1743 req/s** (`1742.93 req/s`, cu **0% erori**)
- Timp mediu de raspuns: **9.17 ms** (p95: `19.07 ms`; la comenzi p95: `33 ms`)

## 2. Capacitate sigura (la 70%)

Ca sa nu tinem serverul la 100% incarcare, pastram o rezerva de 30% pentru varfuri de trafic:

- Capacitate sigura: `1743 * 0.70 ≈ 1220 req/s` (mult peste tinta de 200 req/s din cerinta)
- Din astea, pe partea de scrieri (5%): aprox. **60 comenzi / secunda**

## 3. Utilizatori concurenti (Legea lui Little)

Formula: `L = lambda * W`

- Cereri procesate simultan in server: `1220 req/s * 0.00917 s ≈ 11 cereri in acelasi moment`
- Daca un utilizator normal face cam 1 click / cerere la 5 secunde (`W ≈ 5 s`):
  - `1220 * 5 ≈ 6100 utilizatori` activi in paralel (sau ~1220 utilizatori daca fiecare face 1 cerere pe secunda).

## 4. Cat spatiu ocupa baza de date intr-un an

- O comanda cu produsele ei, istoricul de stari, incercarile externe si callback-urile ocupa cam **3 - 3.5 KB** (cu tot cu indecsi SQLite).
- Daca avem **1.000 de comenzi pe zi** (`365.000 / an`):
  - `365.000 * 3.3 KB ≈ 1.2 GB` pe an
  - Plus produse, utilizatori si fisierul WAL: in total cam **1.3 GB / an** (usor de tinut pe un disc normal).

## 5. Unde ar aparea primele blocaje (bottleneck-uri)

- **Scrierile in SQLite:** in SQLite scrie doar o tranzactie pe rand (de asta scrierile sunt de ~2x mai lente decat citirile).
- **Un singur proces Node.js:** ruleaza pe un singur core de CPU (mai ales la login cu `scrypt` sau mult JSON).
- **Trimiterea comenzii spre simulator (dispatch):** daca serviciul extern raspunde greu sau da 429/timeout, clientul asteapta mai mult la `POST /api/orders`.
- **Tabelele de log/audit** (`order_transitions`, `external_attempts`, `processed_callbacks`) cresc continuu daca nu stergem sau arhivam datele vechi.

## 6. Cum am scala daca ar creste traficul

1. **Pe termen scurt:** mutam apelul extern (`dispatch`) sa ruleze in fundal dupa crearea comenzii si punem cache simplu in memorie pentru categorii / catalog.
2. **La trafic mediu (cateva mii de comenzi/zi):** trecem baza de date de la SQLite la **PostgreSQL** (permite mai multe scrieri in paralel) si adaugam **Redis** pentru cache si coada de job-uri.
3. **La trafic mare:** pornim mai multe instante de backend in spatele unui load balancer (merge usor pentru ca autentificarea e cu JWT, fara sesiuni in memorie).

## 7. Erori intalnite pe parcurs (la scripturile de verificare si teste)

- **`tests/*.test.js` nu mergea din `spawnSync` pe Windows:** PowerShell/Node nu expanda `*` automat, asa ca scriptul `run-coverage.js` dadea eroare ca nu gaseste fisierul. Am rezolvat citind fisierele `.test.js` cu `fs.readdirSync`.
- **`HTTP 503 CIRCUIT_OPEN` in `verify-packages.js`:** dupa testul cu erori `500` persistente, circuit breaker-ul ramanea deschis sau aproape deschis si strica testul urmator (`flaky_timeout`). Am adaugat apel la `/api/admin/circuit/reset` intre scenarii.
- **Testul `flaky_timeout` trecea fara sa dea timeout:** la inceput `timeoutDelayMs` din simulator era mai mic decat `timeoutMs` din client, deci nu se declansa `AbortSignal.timeout`. Am micsorat `timeoutMs` la `150ms` si am pus `timeoutDelayMs: 320ms`.
- **`409 INSUFFICIENT_STOCK` in `load-test.js`:** la prima rulare, 16 workeri au epuizat rapid stocul produselor din seed. Am marit stocul in baza temporara de test ca sa masuram corect throughput-ul fara erori artificiale.
