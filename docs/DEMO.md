# Ghid Demo — Marketplace & Comenzi (EXT + STA)

Scenariu scurt (5–7 min) pentru prezentarea live pe `http://127.0.0.1:3000`.

## 1. Pornire aplicație

```powershell
node scripts/seed.js --reset
node src/start-all.js
```

Pornește simultan API + SPA (`http://127.0.0.1:3000`) și Simulatorul Extern (`http://127.0.0.1:4001`), cu `520` produse și `120` comenzi.

## 2. Conturi demo (parolă comună: `demo1234`)

- **Client (`customer`):** `client@marketplace.local`
- **Vânzători (`seller`):** `seller1@marketplace.local`, `seller2@marketplace.local`
- **Admin (`admin`):** `admin@marketplace.local`

*(Pot fi selectate instant din dropdown-ul „Cont demo rapid...” din dreapta-sus.)*

## 3. Pașii demonstrației live (A–E)

### A. Seed & Catalog
- În tab-ul **Catalog** se văd cele `520` produse din seed.
- Se testează căutarea (`SKU-0001`), filtrarea după categorie/preț/stoc și paginarea.

### B. Autentificare & RBAC
- Selectează `Client (customer)` din dropdown.
- Intră în **Studio Vânzător** și apasă **„Testează acțiune interzisă (HTTP 403)”** → apare toast-ul cu `HTTP 403`.
- Schimbă pe `Vânzător 1` → în **Studio Vânzător** vede doar produsele proprii (pe produsul altui vânzător backend-ul returnează `403`).

### C. Pachetul EXT (Reziliență la erori externe)
- Selectează `Admin (admin)` și intră în **Lab EXT + STA**.
- Setează `faultMode = flaky_429`, `failFirstN = 1`, `duplicateCallbackCount = 3` → apasă **Aplică configurația**.
- Schimbă pe `Client`, adaugă un produs în coș, plasează comanda în **Coș & Checkout** → în **Comenzi & STA** (Inspector) se văd încercările în `external_attempts` (429 urmat de 202) și confirmarea automată.
- Revino la `Admin`, setează `faultMode = 500`, plasează încă o comandă → se oprește strict la `4/4` încercări și intră în `DISPATCH_FAILED`. Apasă **Reset Circuit Breaker** și revino la `faultMode = none`.

### D. Pachetul STA (Mașină de stări & Idempotență)
- În **Coș & Checkout**, retrimite o comandă cu același `Idempotency-Key` → se returnează comanda existentă fără a scădea stocul de două ori.
- În **Comenzi & STA**, selectează o comandă în `CONFIRMED` și apasă **„Testează tranziție ilegală → DELIVERED (HTTP 409)”** → respinsă cu `HTTP 409`.
- În **Lab EXT + STA (Admin)**, folosește **Consola Callback-uri Duplicate** (`ORDER_SHIPPED`, `3` copii) → în Inspector apare `1` rând în `processed_callbacks` cu `received_count = 3`.

### E. Politica de anulare & rambursare simulată
- Selectează o comandă în `CONFIRMED` și apasă **Anulează comanda** → rambursare simulată `90%` + stoc restaurat.
- Pe o comandă ajunsă în `SHIPPED`, butonul **Anulează comanda** returnează `HTTP 409`.

## 4. Comenzi CLI de verificare finală

```powershell
node --test tests/*.test.js
node scripts/run-coverage.js
node scripts/verify-packages.js
node scripts/load-test.js
```
