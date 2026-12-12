CREATE TABLE "DropStock"("siteId" UUID PRIMARY KEY REFERENCES "DropSite"(id) ON DELETE RESTRICT,issued INTEGER NOT NULL DEFAULT 0 CHECK(issued>=0));
CREATE TABLE "DropClaim"(
 id UUID PRIMARY KEY,"siteId" UUID NOT NULL REFERENCES "DropSite"(id) ON DELETE RESTRICT,"logicalId" UUID NOT NULL,"userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,"commandId" UUID NOT NULL,"requestHash" TEXT NOT NULL,"proofKey" TEXT NOT NULL UNIQUE,"proofHash" TEXT NOT NULL,"sourceKey" TEXT NOT NULL,"definitionHash" TEXT NOT NULL,snapshot JSONB NOT NULL,policy JSONB NOT NULL,result JSONB NOT NULL,draw INTEGER NOT NULL,"seedCommitment" TEXT NOT NULL,"rngBox" TEXT NOT NULL,"rngKeyVersion" TEXT NOT NULL,"cardId" UUID UNIQUE REFERENCES "CardInstance"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,"ownershipEventId" UUID UNIQUE REFERENCES "OwnershipEvent"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,"supplyEventId" UUID UNIQUE REFERENCES "SupplyEvent"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,"validationStatus" TEXT NOT NULL DEFAULT 'ACCEPTED',"createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("userId","commandId"),CHECK("requestHash"~'^[a-f0-9]{64}$' AND "proofKey"~'^[a-f0-9]{64}$' AND "proofHash"~'^[a-f0-9]{64}$' AND "sourceKey"~'^[a-f0-9]{64}$' AND "definitionHash"~'^[a-f0-9]{64}$' AND "seedCommitment"~'^[a-f0-9]{64}$' AND draw>=0 AND length("rngBox")>=32 AND length("rngKeyVersion")>0 AND "validationStatus"='ACCEPTED')
);
CREATE INDEX "DropClaim_userId_logicalId_createdAt_idx" ON "DropClaim"("userId","logicalId","createdAt");
CREATE INDEX "DropClaim_sourceKey_createdAt_idx" ON "DropClaim"("sourceKey","createdAt");
CREATE INDEX "DropClaim_siteId_idx" ON "DropClaim"("siteId");
CREATE TRIGGER drop_claim_immutable BEFORE UPDATE OR DELETE ON "DropClaim" FOR EACH ROW EXECUTE FUNCTION game_immutable();
CREATE FUNCTION drop_stock_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'DROP_HISTORY_RETAINED';END IF;
 IF TG_OP='INSERT' THEN IF NEW.issued<>0 THEN RAISE EXCEPTION 'DROP_STOCK_ORIGIN';END IF;RETURN NEW;END IF;
 IF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW;END IF;
 IF NEW."siteId"<>OLD."siteId" OR NEW.issued<>OLD.issued+1 THEN RAISE EXCEPTION 'DROP_STOCK_APPEND_ONLY';END IF;RETURN NEW;
END $$;
CREATE TRIGGER drop_stock_guard BEFORE INSERT OR UPDATE OR DELETE ON "DropStock" FOR EACH ROW EXECUTE FUNCTION drop_stock_guard();
CREATE FUNCTION drop_stock_reconcile() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE sid uuid;s "DropStock";d "DropSite";BEGIN
 sid:=NEW."siteId";SELECT * INTO STRICT s FROM "DropStock" WHERE "siteId"=sid;SELECT * INTO STRICT d FROM "DropSite" WHERE id=sid;
 IF s.issued<>(SELECT count(*) FROM "DropClaim" WHERE "siteId"=sid) OR d.definition->'capacity'<>'null'::jsonb AND s.issued>(d.definition->>'capacity')::int THEN RAISE EXCEPTION 'DROP_STOCK_RECONCILIATION';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER drop_stock_reconcile AFTER INSERT OR UPDATE ON "DropStock" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION drop_stock_reconcile();
CREATE CONSTRAINT TRIGGER drop_claim_stock AFTER INSERT ON "DropClaim" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION drop_stock_reconcile();
CREATE FUNCTION drop_claim_provenance() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE d "DropSite";c "CardInstance";e "OwnershipEvent";s "SupplyEvent";item jsonb;reward jsonb;remaining integer;day_start timestamptz;BEGIN
 SELECT * INTO STRICT d FROM "DropSite" WHERE id=NEW."siteId";
 IF NOT COALESCE(d.status='PUBLISHED' AND d."logicalId"=NEW."logicalId" AND d.definition=NEW.snapshot AND d."definitionHash"=NEW."definitionHash" AND NEW.result->>'claimId'=NEW.id::text AND NEW.result->>'siteId'=d.id::text AND NEW.result->>'logicalId'=d."logicalId"::text AND (NEW.result->>'siteVersion')::int=d.version AND NEW.result->>'definitionHash'=d."definitionHash" AND NEW.result->>'rewardPoolVersion'=d.definition->>'rewardPoolVersion' AND NEW.result->>'rngVersion'='HMAC_SHA256_DROP_V1' AND NEW.result->>'seedCommitment'=NEW."seedCommitment" AND NEW.result->>'validationStatus'='ACCEPTED' AND (NEW.result->>'claimedAt')::timestamptz=NEW."createdAt" AND length(NEW.policy->>'version')>0 AND length(NEW.policy->>'approvalReference')>=8 AND (NEW.policy->>'maxClaimsPerSourcePerDay')::int BETWEEN 1 AND 100 AND (NEW.policy->>'maxProofAgeMs')::int BETWEEN 1000 AND 60000 AND (NEW.policy->>'maxAccuracyM')::int BETWEEN 1 AND 50 AND EXISTS(SELECT 1 FROM "PrivacyChoice" WHERE "userId"=NEW."userId" AND "foregroundLocation") AND EXISTS(SELECT 1 FROM "PrivacyConsent" WHERE "userId"=NEW."userId" AND purpose='FOREGROUND_LOCATION' AND enabled AND "policyVersion"=NEW.policy->>'privacyVersion') AND NEW."createdAt"<(d.definition->>'safetyReviewDueAt')::timestamptz AND EXISTS(SELECT 1 FROM jsonb_array_elements(d.definition->'windows') w WHERE NEW."createdAt">=(w->>'opensAt')::timestamptz AND NEW."createdAt"<(w->>'closesAt')::timestamptz),false) THEN RAISE EXCEPTION 'DROP_CLAIM_PROVENANCE';END IF;
 remaining:=NEW.draw;FOR item IN SELECT value FROM jsonb_array_elements(NEW.snapshot->'pool') LOOP IF remaining<(item->>'weight')::int THEN reward:=item->'reward';EXIT;END IF;remaining:=remaining-(item->>'weight')::int;END LOOP;
 IF reward IS NULL THEN RAISE EXCEPTION 'DROP_DRAW_INVALID';END IF;
 IF reward->>'kind'='TRAIL_INK' THEN
  SELECT * INTO s FROM "SupplyEvent" WHERE id=NEW."supplyEventId";
  IF NOT COALESCE(NEW."cardId" IS NULL AND NEW."ownershipEventId" IS NULL AND s."userId"=NEW."userId" AND s.reason='TRAIL_REWARD' AND s."sourceKey"='drop:'||NEW.id||':ink' AND s.delta=(reward->>'units')::int AND NEW.result->'reward'=reward,false) THEN RAISE EXCEPTION 'DROP_INK_ORIGIN';END IF;
 ELSE
  SELECT * INTO c FROM "CardInstance" WHERE id=NEW."cardId";SELECT * INTO e FROM "OwnershipEvent" WHERE id=NEW."ownershipEventId";
  IF NOT COALESCE(NEW."supplyEventId" IS NULL AND c."ownerId"=NEW."userId" AND c."templateId"::text=reward->>'templateId' AND c.branch::text=reward->>'branch' AND c.level=CASE WHEN c.branch::text='BLUE' THEN 1 ELSE 2 END AND c.status='OWNED' AND c."stateVersion"=1 AND c."originEventId"=e.id AND e."instanceId"=c.id AND e.action='GRANT' AND e.reason='NEARBY_DROP' AND e."sourceKey"='drop:'||NEW.id||':card' AND NEW.result->'reward'=jsonb_build_object('kind','CARD','instanceId',c.id,'templateId',c."templateId",'faceId',c."faceId",'branch',c.branch,'level',c.level,'rarity',c.rarity),false) THEN RAISE EXCEPTION 'DROP_CARD_ORIGIN';END IF;
 END IF;
 day_start:=date_trunc('day',NEW."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
 IF (SELECT count(*) FROM "DropClaim" WHERE "userId"=NEW."userId" AND "logicalId"=NEW."logicalId" AND "createdAt">=day_start AND "createdAt"<day_start+interval '1 day')>(NEW.snapshot->>'dailyClaimCap')::int OR (SELECT count(*) FROM "DropClaim" WHERE "sourceKey"=NEW."sourceKey" AND "createdAt">=day_start AND "createdAt"<day_start+interval '1 day')>(NEW.policy->>'maxClaimsPerSourcePerDay')::int OR EXISTS(SELECT 1 FROM "DropClaim" prior WHERE prior.id<>NEW.id AND prior."userId"=NEW."userId" AND prior."logicalId"=NEW."logicalId" AND abs(extract(epoch FROM(prior."createdAt"-NEW."createdAt")))<(NEW.snapshot->>'cooldownSeconds')::int) THEN RAISE EXCEPTION 'DROP_COOLDOWN_OR_SOURCE_CAP';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER drop_claim_provenance AFTER INSERT ON "DropClaim" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION drop_claim_provenance();
CREATE FUNCTION drop_supply_origin() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.reason='TRAIL_REWARD' AND NOT EXISTS(SELECT 1 FROM "DropClaim" WHERE "supplyEventId"=NEW.id AND "userId"=NEW."userId" AND NEW."sourceKey"='drop:'||id||':ink') THEN RAISE EXCEPTION 'DROP_SUPPLY_PROOF_REQUIRED';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER drop_supply_origin AFTER INSERT ON "SupplyEvent" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION drop_supply_origin();
CREATE FUNCTION drop_card_origin() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM "OwnershipEvent" WHERE id=NEW."originEventId" AND reason='NEARBY_DROP') AND NOT EXISTS(SELECT 1 FROM "DropClaim" WHERE "cardId"=NEW.id AND "ownershipEventId"=NEW."originEventId" AND "userId"=NEW."ownerId") THEN RAISE EXCEPTION 'DROP_CARD_PROOF_REQUIRED';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER drop_card_origin AFTER INSERT ON "CardInstance" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION drop_card_origin();
