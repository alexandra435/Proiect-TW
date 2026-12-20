# Proiect-TW — Marketplace și Gestiunea Comenzilor (Tema 6)

Repository-ul echipei **Full Stack Bakers** (**Alexandra**, **Alexia**, **Maria**) pentru Tema 6 — Tehnologii Web (`EXT` + `STA`).

## Cerințe

- **Node.js `>= 22.13.0`** (folosește module native ESM: `node:sqlite`, `node:http`, `node:crypto`, `node:test`, fără `npm install`).

## Documentație & Plan

- Plan de împărțire a task-urilor: [`PLAN_IMPARTIRE_TASKURI.md`](./PLAN_IMPARTIRE_TASKURI.md)
- Specificația `[M1]`: [`docs/M1-specification.md`](./docs/M1-specification.md)

## Structură curentă (**Etapa 1 — Fundație Alexandra**)

```text
Proiect-TW/
├── .gitignore
├── package.json
├── README.md
├── docs/
│   └── M1-specification.md
└── src/
    ├── config.js               # Configurație aplicație & parametri EXT
    ├── db/
    │   ├── schema.js           # Schema celor 10 tabele SQLite + indecși
    │   └── database.js         # Wrapper AppDatabase peste node:sqlite (WAL + tranzacții)
    ├── domain/
    │   └── validation.js       # ValidationError, AppError și validatoare input/produs
    └── http/
        └── router.js           # Router HTTP (:id, :productId), sendJson și handleRouteError
```

## Comenzi de bază

```powershell
# Verificare versiune Node.js
node -v

# După integrarea completă M2:
node scripts/seed.js --reset
node --test tests/*.test.js
node src/start-all.js
```
