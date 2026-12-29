# ADR-001: Integrare externă rezilientă cu furnizorul de livrare (Pachet EXT)

- **Status:** Acceptat
- **Data:** 2026-12-29
- **Autor:** Alexia

## Context
Comenzile plasate în marketplace trebuie trimise către un serviciu extern de livrare (simulat pe `:4001`), care poate prezenta rate-limiting (`429` cu `Retry-After`), erori temporare (`5xx`), timeout-uri sau indisponibilitate prelungită.

## Decizie
Am implementat `ExternalSupplierClient` (`src/services/external-supplier-client.js`) cu:
1. **Timeout per încercare** (`AbortSignal.timeout(timeoutMs)`).
2. **Retry limitat** (1 încercare + maximum `maxRetries = 3`, deci cel mult 4 încercări totale), aplicat doar pe `429`, `5xx`, `TIMEOUT` și erori de rețea.
3. **Backoff exponențial + jitter**, respectând `Retry-After` când este prezent.
4. **Circuit Breaker** (`CLOSED` -> `OPEN` -> `HALF_OPEN`) cu audit persistent în tabela `external_attempts`.

## Alternative evaluate
- **Apel direct fără retry:** prea fragil la `flaky_429` / `flaky_500`.
- **Retry nelimitat:** risc de blocare a cozii și amplificare a încărcării pe simulator.

## Consecințe
- Eșecul repetat după 4 încercări marchează comanda în `DISPATCH_FAILED` fără a pierde rezervarea de stoc.
- Administratorul poate inspecta încercările și reseta Circuit Breaker-ul din Lab EXT + STA.