-- Owned disposable drill only. Never remove production grants, source tombstones or receipts.
DROP TRIGGER drop_supply_origin ON "SupplyEvent";
DROP TRIGGER drop_card_origin ON "CardInstance";
DROP TABLE "DropClaim","DropStock";
DROP FUNCTION drop_supply_origin(),drop_card_origin(),drop_claim_provenance(),drop_stock_reconcile(),drop_stock_guard();
