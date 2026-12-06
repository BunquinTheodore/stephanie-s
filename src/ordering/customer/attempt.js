// Whether a failed PLACE_ORDER should keep its idempotency key for the next try.

import { isOrderingError } from '../errors.js';

/**
 * A storage conflict (or any non-validation failure) may have written the order anyway, so the same key must be
 * sent again and the reducer will dedupe it. Only a real validation error means the order was not placed and a
 * changed cart deserves a fresh key.
 */
export const keepsAttemptKey = (error) => !isOrderingError(error) || error.code === 'STORAGE_CONFLICT' || error.code === 'SYNC_FAILED';
