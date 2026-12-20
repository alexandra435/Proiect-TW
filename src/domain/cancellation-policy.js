import { ORDER_STATES } from './order-state-machine.js';

const FULL_REFUND_STATES = new Set([
  ORDER_STATES.CREATED,
  ORDER_STATES.STOCK_RESERVED,
  ORDER_STATES.DISPATCH_PENDING,
  ORDER_STATES.DISPATCH_FAILED,
]);

export function evaluateCancellationPolicy(order) {
  const status = order?.status;
  const totalCents = Number(order?.total_cents ?? order?.totalCents ?? 0);

  if (FULL_REFUND_STATES.has(status)) {
    return {
      allowed: true,
      refundPercent: 100,
      refundCents: totalCents,
      reason: 'Anulare înainte de confirmarea furnizorului (rambursare 100% simulată).',
    };
  }

  if (status === ORDER_STATES.CONFIRMED) {
    return {
      allowed: true,
      refundPercent: 90,
      refundCents: Math.round(totalCents * 0.9),
      reason: 'Anulare după confirmare, înainte de expediere (rambursare 90% simulată).',
    };
  }

  return {
    allowed: false,
    refundPercent: 0,
    refundCents: 0,
    reason: `Comanda în starea '${status}' nu mai poate fi anulată.`,
  };
}