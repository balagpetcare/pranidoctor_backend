-- Round 3 B8: an order event carries an internal note and, separately, the message a customer may read.
-- Additive only: one nullable column, no existing value moved or removed.
ALTER TABLE "ShopOrderEvent" ADD COLUMN "customerNote" VARCHAR(300);
