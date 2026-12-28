# Raport Load Test (M3)

Am rulat testul de incarcare cu **16 workeri** in paralel timp de **10 secunde** (aprox. 95% citiri si 5% comenzi noi cu `POST /api/orders`, dispatch si callback). Baza de date folosita este SQLite in mod WAL.

Data rularii: 2026-12-28T15:27:51.750Z

## Rezultate (rularea finala)

- Total cereri: **17438** (16567 citiri + 871 scrieri)
- Durata: 10.01 s
- Cereri pe secunda (throughput): **1742.93 req/s**
- Erori: **0** (**0%**)
- Timp de raspuns mediu: **9.17 ms** (p50: 7.81 ms, p95: 19.07 ms, p99: 27.64 ms)
- Citiri: mediu 8.55 ms, p95 15.89 ms
- Scrieri (comenzi): mediu 21.07 ms, p95 33 ms

## Erori intalnite la primele rulari si cum le-am rezolvat

1. **`HTTP 409 INSUFFICIENT_STOCK` pe cererile de scriere**
   - La prima incercare am avut ~2% erori pentru ca toti cei 16 workeri comandau din primele produse si li se termina stocul in cateva secunde.
   - *Rezolvare:* in baza temporara de load-test am marit stocul produselor active si am rotit produsele intre workeri. Dupa asta erorile au scazut la 0%.
2. **`SQLITE_BUSY` cand scriau mai multi workeri deodata**
   - Cu baza de date in mod default apareau blocaje la scrieri concurente.
   - *Rezolvare:* folosirea SQLite in mod WAL cu `busy_timeout = 5000` si tranzactii `BEGIN IMMEDIATE` (deja configurate in `AppDatabase`).
3. **Eroare de fisier ramas in `temp` / baza de productie modificata**
   - Initial testul scria direct in `data/marketplace.sqlite` si strica datele din seed (nu mai erau 120 de comenzi).
   - *Rezolvare:* testul porneste acum cu un fisier temporar separat pe care il sterge automat la final.
