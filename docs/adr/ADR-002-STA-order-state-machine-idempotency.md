# ADR-002: Mașină de stări pentru comenzi, idempotență și webhook-uri HMAC (Pachet STA)

- **Status:** Acceptat
- **Data:** 2026-12-29
- **Autor:** Alexia

## Context
Comenzile trec prin mai multe etape (rezervare stoc, expediere externă, callback-uri de livrare, anulare) și pot fi supuse cererilor duplicate (`Idempotency-Key`), webhook-urilor retransmise (`1..5x`) sau tranzițiilor invalide.

## Decizie
Am implementat:
1. **Mașină de stări explicită** (`src/domain/order-state-machine.js`) cu 8 stări (`CREATED`, `STOCK_RESERVED`, `DISPATCH_PENDING`, `DISPATCH_FAILED`, `CONFIRMED`, `SHIPPED`, `DELIVERED`, `CANCELLED`), stări terminale și eroare `HTTP 409` la tranziții ilegale.
2. **Tranzacții atomice SQLite** (`BEGIN IMMEDIATE`) la rezervarea și restaurarea stocului (`stock_reserved`, `stock_released`).
3. **Idempotență la creare (`Idempotency-Key`) și anulare**, plus politică de rambursare simulată (`100%` / `90%` / interzisă) în `src/domain/cancellation-policy.js`.
4. **Webhook-uri verificate HMAC-SHA256** (`timingSafeEqual`) și deduplicate în `processed_callbacks` (`event_id` unic + `received_count`).

## Alternative evaluate
- **Verificări de stare doar în UI/rute:** insuficient la concurență sau apeluri directe API.

## Consecințe
- Tranzițiile ilegale sunt respinse determinist cu `409`.
- Callback-urile duplicate nu dublează tranzițiile și rămân auditate.