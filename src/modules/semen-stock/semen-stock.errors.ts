export type SemenStockErrorCode =
  | 'INVENTORY_NOT_FOUND'
  | 'INVENTORY_INACTIVE'
  | 'INVALID_QUANTITY'
  | 'REASON_REQUIRED'
  | 'IDEMPOTENCY_KEY_REQUIRED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'INSUFFICIENT_AVAILABLE_STOCK'
  | 'INSUFFICIENT_RESERVED_STOCK'
  | 'RESERVED_EXCEEDS_CURRENT'
  | 'INVALID_MOVEMENT_TYPE'
  | 'BATCH_MISMATCH'
  | 'EXPIRED_BATCH'
  | 'FORBIDDEN'
  | 'CONCURRENT_STOCK_CONFLICT'
  | 'LEDGER_WRITE_FAILED';

export class SemenStockError extends Error {
  constructor(
    public readonly code: SemenStockErrorCode,
    message: string,
    public readonly status = 409,
  ) {
    super(message);
    this.name = 'SemenStockError';
  }
}
