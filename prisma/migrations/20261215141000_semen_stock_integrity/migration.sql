-- Additive integrity protections for semen stock.
-- Existing local validation found zero inventory rows violating these predicates.

ALTER TABLE "TechnicianSemenInventory"
  ADD CONSTRAINT "TechnicianSemenInventory_currentQuantity_nonnegative_chk" CHECK ("currentQuantity" >= 0),
  ADD CONSTRAINT "TechnicianSemenInventory_reservedQuantity_nonnegative_chk" CHECK ("reservedQuantity" >= 0),
  ADD CONSTRAINT "TechnicianSemenInventory_reserved_le_current_chk" CHECK ("reservedQuantity" <= "currentQuantity"),
  ADD CONSTRAINT "TechnicianSemenInventory_usedQuantity_nonnegative_chk" CHECK ("usedQuantity" >= 0);

ALTER TABLE "SemenStockMovement"
  ADD CONSTRAINT "SemenStockMovement_balanceAfter_nonnegative_chk" CHECK ("balanceAfter" >= 0),
  ADD CONSTRAINT "SemenStockMovement_quantity_by_type_chk" CHECK (
    ("type" IN ('RECEIVED', 'OPENING_BALANCE') AND "quantityDelta" >= 0)
    OR ("type" IN ('RESERVED', 'RELEASED') AND "quantityDelta" = 0)
    OR ("type" IN ('USED', 'EXPIRED_WRITEOFF') AND "quantityDelta" <= 0)
    OR ("type" IN ('CORRECTION', 'TRANSFER'))
  );

CREATE OR REPLACE FUNCTION "reject_semen_stock_movement_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'SemenStockMovement is append-only; % is prohibited', TG_OP
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "SemenStockMovement_append_only"
BEFORE UPDATE OR DELETE ON "SemenStockMovement"
FOR EACH ROW EXECUTE FUNCTION "reject_semen_stock_movement_mutation"();
