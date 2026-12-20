export const ORDER_STATES = Object.freeze({
  CREATED: 'CREATED',
  STOCK_RESERVED: 'STOCK_RESERVED',
  DISPATCH_PENDING: 'DISPATCH_PENDING',
  DISPATCH_FAILED: 'DISPATCH_FAILED',
  CONFIRMED: 'CONFIRMED',
  SHIPPED: 'SHIPPED',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
});

export const TERMINAL_STATES = new Set([
  ORDER_STATES.DELIVERED,
  ORDER_STATES.CANCELLED,
]);

export const ALLOWED_TRANSITIONS = Object.freeze({
  [ORDER_STATES.CREATED]: [ORDER_STATES.STOCK_RESERVED, ORDER_STATES.CANCELLED],
  [ORDER_STATES.STOCK_RESERVED]: [ORDER_STATES.DISPATCH_PENDING, ORDER_STATES.CANCELLED],
  [ORDER_STATES.DISPATCH_PENDING]: [
    ORDER_STATES.CONFIRMED,
    ORDER_STATES.DISPATCH_FAILED,
    ORDER_STATES.CANCELLED,
  ],
  [ORDER_STATES.DISPATCH_FAILED]: [ORDER_STATES.DISPATCH_PENDING, ORDER_STATES.CANCELLED],
  [ORDER_STATES.CONFIRMED]: [ORDER_STATES.SHIPPED, ORDER_STATES.CANCELLED],
  [ORDER_STATES.SHIPPED]: [ORDER_STATES.DELIVERED],
  [ORDER_STATES.DELIVERED]: [],
  [ORDER_STATES.CANCELLED]: [],
});

export const DELIVERY_STATUS_BY_STATE = Object.freeze({
  [ORDER_STATES.CREATED]: 'PENDING',
  [ORDER_STATES.STOCK_RESERVED]: 'PENDING',
  [ORDER_STATES.DISPATCH_PENDING]: 'DISPATCHING',
  [ORDER_STATES.DISPATCH_FAILED]: 'DISPATCH_FAILED',
  [ORDER_STATES.CONFIRMED]: 'CONFIRMED',
  [ORDER_STATES.SHIPPED]: 'IN_TRANSIT',
  [ORDER_STATES.DELIVERED]: 'DELIVERED',
  [ORDER_STATES.CANCELLED]: 'CANCELLED',
});

export const CALLBACK_EVENT_TO_STATE = Object.freeze({
  SUPPLIER_CONFIRMED: ORDER_STATES.CONFIRMED,
  ORDER_SHIPPED: ORDER_STATES.SHIPPED,
  ORDER_DELIVERED: ORDER_STATES.DELIVERED,
});

export class InvalidStateTransitionError extends Error {
  constructor(fromState, toState, message) {
    super(message || `Tranziție ilegală din starea '${fromState}' în '${toState}'.`);
    this.name = 'InvalidStateTransitionError';
    this.statusCode = 409;
    this.code = 'INVALID_STATE_TRANSITION';
    this.fromState = fromState;
    this.toState = toState;
  }
}

export function isValidState(state) {
  return Object.values(ORDER_STATES).includes(state);
}

export function isTerminalState(state) {
  return TERMINAL_STATES.has(state);
}

export function getAllowedNextStates(state) {
  return ALLOWED_TRANSITIONS[state] ? [...ALLOWED_TRANSITIONS[state]] : [];
}

export function canTransition(fromState, toState) {
  if (!isValidState(fromState) || !isValidState(toState)) return false;
  return ALLOWED_TRANSITIONS[fromState].includes(toState);
}

export function assertValidTransition(fromState, toState) {
  if (!canTransition(fromState, toState)) {
    throw new InvalidStateTransitionError(fromState, toState);
  }
}

export function getDeliveryStatusForState(state) {
  return DELIVERY_STATUS_BY_STATE[state] || 'UNKNOWN';
}

export function getStateMachineMetadata() {
  return {
    states: Object.values(ORDER_STATES),
    terminalStates: [...TERMINAL_STATES],
    allowedTransitions: ALLOWED_TRANSITIONS,
    deliveryStatusByState: DELIVERY_STATUS_BY_STATE,
    callbackEventToState: CALLBACK_EVENT_TO_STATE,
  };
}