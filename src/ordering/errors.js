// Typed errors. The reducer and store throw OrderingError with a stable `code` the UI can switch on and a
// friendly `message` that is safe to show to guests and staff as is.

export const ERROR_CODES = Object.freeze([
  'INVALID_ACTION',
  'INVALID_TABLE',
  'INVALID_QTY',
  'INVALID_TEXT',
  'TOO_MANY_LINES',
  'EMPTY_ORDER',
  'UNKNOWN_ITEM',
  'SESSION_NOT_FOUND',
  'SESSION_CLOSED',
  'ORDERING_DONE',
  'NO_ORDERS',
  'ORDER_NOT_FOUND',
  'ILLEGAL_TRANSITION',
  'INVALID_PAYMENT',
  'INSUFFICIENT_CASH',
  'BILL_CHANGED',
  'INVALID_SETTINGS',
  'STORAGE_CONFLICT',
  'SYNC_FAILED',
  'NOT_ALLOWED',
]);

export class OrderingError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'OrderingError';
    this.code = code;
    this.details = details;
  }
}

export const isOrderingError = (e) => e instanceof OrderingError;

/** Message to show for any thrown value. Unknown errors get a generic line. */
export function friendlyMessage(error) {
  if (isOrderingError(error)) return error.message;
  return 'Something went wrong. Please try again.';
}
