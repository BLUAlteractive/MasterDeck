CREATE TABLE "PressProgress" (
 id UUID PRIMARY KEY,"jobId" UUID NOT NULL REFERENCES "PressJob"(id) ON DELETE RESTRICT,"userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,"jobVersion" INTEGER NOT NULL,kind TEXT NOT NULL,units INTEGER NOT NULL,"batchId" UUID UNIQUE REFERENCES "ActivityBatch"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,"questId" UUID UNIQUE REFERENCES "AccessibleQuestCompletion"(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,"windowStart" TIMESTAMPTZ(3) NOT NULL,"requestHash" TEXT NOT NULL,"createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("jobId","jobVersion"),FOREIGN KEY("jobId","jobVersion") REFERENCES "PressJobEvent"("jobId",version) DEFERRABLE INITIALLY DEFERRED,CHECK(units BETWEEN 1 AND 1000000 AND "jobVersion">1 AND "requestHash"~'^[a-f0-9]{64}$' AND (kind='ACTIVITY' AND "batchId" IS NOT NULL AND "questId" IS NULL OR kind='ACCESSIBLE_QUEST' AND "questId" IS NOT NULL AND "batchId" IS NULL))
);
CREATE TABLE "PressProgressSource" ("sourceId" UUID PRIMARY KEY REFERENCES "ActivitySource"(id) ON DELETE RESTRICT,"progressId" UUID NOT NULL REFERENCES "PressProgress"(id) ON DELETE RESTRICT);
CREATE TABLE "PressClaim" (
 "jobId" UUID PRIMARY KEY REFERENCES "PressJob"(id) ON DELETE RESTRICT,"userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,"commandId" UUID NOT NULL,"requestHash" TEXT NOT NULL,receipt JSONB NOT NULL,"ownershipEventId" UUID NOT NULL UNIQUE REFERENCES "OwnershipEvent"(id) ON DELETE RESTRICT,"supplyEventId" UUID UNIQUE REFERENCES "SupplyEvent"(id) ON DELETE RESTRICT,"createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE("userId","commandId"),CHECK("requestHash"~'^[a-f0-9]{64}$')
);
CREATE TRIGGER press_progress_immutable BEFORE UPDATE OR DELETE ON "PressProgress" FOR EACH ROW EXECUTE FUNCTION game_immutable();
CREATE TRIGGER press_progress_source_immutable BEFORE UPDATE OR DELETE ON "PressProgressSource" FOR EACH ROW EXECUTE FUNCTION game_immutable();
CREATE TRIGGER press_claim_immutable BEFORE UPDATE OR DELETE ON "PressClaim" FOR EACH ROW EXECUTE FUNCTION game_immutable();
ALTER TABLE "PressJob" DROP CONSTRAINT press_initial_progress,DROP CONSTRAINT press_initial_status;
ALTER TABLE "PressJob" ADD CONSTRAINT press_progress_state CHECK("acceptedSteps">=0 AND "accessibleUnits">=0 AND "acceptedSteps"+"accessibleUnits"<=(snapshot->>'requiredSteps')::int AND status IN('ACTIVE','PAUSED','READY_TO_CLAIM','COMPLETED','CANCELLED','REVOKED') AND (status NOT IN('READY_TO_CLAIM','COMPLETED') OR "acceptedSteps"+"accessibleUnits"=(snapshot->>'requiredSteps')::int) AND (status NOT IN('ACTIVE','PAUSED') OR "acceptedSteps"+"accessibleUnits"<(snapshot->>'requiredSteps')::int));
ALTER TABLE "OwnedScreen" DROP CONSTRAINT screen_reservation_state;
ALTER TABLE "OwnedScreen" ADD CONSTRAINT screen_reservation_state CHECK(status IN('AVAILABLE','ASSIGNED','REVOKED','CONSUMED') AND "stateVersion">0 AND (status='AVAILABLE')=("jobId" IS NULL));
ALTER TABLE "ScreenEvent" DROP CONSTRAINT screen_reservation_actions,DROP CONSTRAINT screen_reservation_event_transition;
ALTER TABLE "ScreenEvent" ADD CONSTRAINT screen_reservation_actions CHECK(action IN('PURCHASE','ASSIGN','RELEASE','REVOKE','CONSUME') AND version>0);
ALTER TABLE "ScreenEvent" ADD CONSTRAINT screen_reservation_event_transition CHECK(COALESCE(action='PURCHASE' AND version=1 AND "before" IS NULL AND "after"->>'status'='AVAILABLE' OR action='ASSIGN' AND "before"->>'status'='AVAILABLE' AND "after"->>'status'='ASSIGNED' OR action='RELEASE' AND "before"->>'status'='ASSIGNED' AND "after"->>'status'='AVAILABLE' OR action='REVOKE' AND "before"->>'status'='ASSIGNED' AND "after"->>'status'='REVOKED' OR action='CONSUME' AND "before"->>'status'='ASSIGNED' AND "after"->>'status'='CONSUMED',false));
ALTER TABLE "PressJobEvent" DROP CONSTRAINT press_initial_event,DROP CONSTRAINT press_event_transition;
ALTER TABLE "PressJobEvent" ADD CONSTRAINT press_event_transition CHECK(COALESCE(action='START' AND version=1 AND "before" IS NULL AND "after"->>'status'='ACTIVE' OR action='PAUSE' AND "before"->>'status'='ACTIVE' AND "after"->>'status'='PAUSED' OR action='RESUME' AND "before"->>'status'='PAUSED' AND "after"->>'status'='ACTIVE' OR action='CANCEL' AND "before"->>'status' IN('ACTIVE','PAUSED','READY_TO_CLAIM') AND "after"->>'status'='CANCELLED' OR action='REVOKE' AND "before"->>'status' IN('ACTIVE','PAUSED','READY_TO_CLAIM') AND "after"->>'status'='REVOKED' OR action='PROGRESS' AND "before"->>'status'='ACTIVE' AND "after"->>'status' IN('ACTIVE','READY_TO_CLAIM') OR action='CLAIM' AND "before"->>'status'='READY_TO_CLAIM' AND "after"->>'status'='COMPLETED',false));
CREATE OR REPLACE FUNCTION press_job_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'PRESS_HISTORY_RETAINED';END IF;
 IF TG_OP='INSERT' THEN IF NEW.status<>'ACTIVE' OR NEW."stateVersion"<>1 OR NEW."acceptedSteps"<>0 OR NEW."accessibleUnits"<>0 OR NEW."activeSince" IS DISTINCT FROM NEW."startedAt" OR NEW."startedAt"<date_trunc('milliseconds',transaction_timestamp()) OR NEW."startedAt">clock_timestamp() THEN RAISE EXCEPTION 'PRESS_START_REQUIRED';END IF;RETURN NEW;END IF;
 IF (to_jsonb(NEW)-'status'-'stateVersion'-'activeSince'-'acceptedSteps'-'accessibleUnits')<>(to_jsonb(OLD)-'status'-'stateVersion'-'activeSince'-'acceptedSteps'-'accessibleUnits') OR NEW."stateVersion"<>OLD."stateVersion"+1 THEN RAISE EXCEPTION 'PRESS_VERSION_IMMUTABLE';END IF;
 IF OLD.status='ACTIVE' AND NEW.status IN('ACTIVE','READY_TO_CLAIM') THEN
  IF NEW."acceptedSteps"<OLD."acceptedSteps" OR NEW."accessibleUnits"<OLD."accessibleUnits" OR NEW."acceptedSteps"+NEW."accessibleUnits"<=OLD."acceptedSteps"+OLD."accessibleUnits" OR NEW.status='ACTIVE' AND NEW."activeSince" IS DISTINCT FROM OLD."activeSince" THEN RAISE EXCEPTION 'INVALID_PRESS_PROGRESS';END IF;
 ELSE
  IF NEW."acceptedSteps"<>OLD."acceptedSteps" OR NEW."accessibleUnits"<>OLD."accessibleUnits" OR NOT(OLD.status='ACTIVE' AND NEW.status IN('PAUSED','CANCELLED','REVOKED') OR OLD.status='PAUSED' AND NEW.status IN('ACTIVE','CANCELLED','REVOKED') OR OLD.status='READY_TO_CLAIM' AND NEW.status IN('COMPLETED','CANCELLED','REVOKED')) THEN RAISE EXCEPTION 'INVALID_PRESS_TRANSITION';END IF;
  IF OLD.status='PAUSED' AND NEW.status='ACTIVE' AND (NEW."activeSince"<date_trunc('milliseconds',transaction_timestamp()) OR NEW."activeSince">clock_timestamp()) THEN RAISE EXCEPTION 'PRESS_ACTIVE_WINDOW';END IF;
 END IF;
 IF NEW.status='CANCELLED' AND OLD."acceptedSteps"+OLD."accessibleUnits">0 AND OLD.snapshot->>'cancelAfterProgress'<>'FORFEIT_SCREEN' THEN RAISE EXCEPTION 'PRESS_CANCEL_POLICY';END IF;RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION guard_card_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW;END IF;
 IF ROW(NEW."originEventId",NEW."ownerId",NEW."editionSerial",NEW.branch,NEW.rarity) IS DISTINCT FROM ROW(OLD."originEventId",OLD."ownerId",OLD."editionSerial",OLD.branch,OLD.rarity) THEN RAISE EXCEPTION 'earned identity immutable' USING ERRCODE='23514';END IF;
 IF NEW.level<>OLD.level THEN
  IF OLD.status<>'OWNED' OR NEW.status<>'OWNED' OR NEW.level<>OLD.level+2 OR OLD.level>4 OR NOT EXISTS(SELECT 1 FROM "PressJob" j WHERE j."cardId"=OLD.id AND j."userId"=OLD."ownerId" AND j.status='COMPLETED' AND (j.snapshot->>'sourceLevel')::int=OLD.level AND (j.snapshot->>'targetLevel')::int=NEW.level) THEN RAISE EXCEPTION 'PRESS_EVOLUTION_REQUIRED' USING ERRCODE='23514';END IF;
 ELSIF NOT(OLD.status='OWNED' AND NEW.status IN('LOCKED','CONSUMED','REVOKED') OR OLD.status='LOCKED' AND NEW.status IN('OWNED','REVOKED')) THEN RAISE EXCEPTION 'invalid lifecycle transition' USING ERRCODE='23514';END IF;RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION screen_reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'SCREEN_HISTORY_RETAINED';END IF;
 IF TG_OP='INSERT' THEN IF NEW.status<>'AVAILABLE' OR NEW."stateVersion"<>1 OR NEW."jobId" IS NOT NULL THEN RAISE EXCEPTION 'SCREEN_AVAILABLE_ORIGIN';END IF;RETURN NEW;END IF;
 IF (to_jsonb(NEW)-'status'-'stateVersion'-'jobId')<>(to_jsonb(OLD)-'status'-'stateVersion'-'jobId') OR NEW."stateVersion"<>OLD."stateVersion"+1 OR NOT(OLD.status='AVAILABLE' AND NEW.status='ASSIGNED' OR OLD.status='ASSIGNED' AND NEW.status IN('AVAILABLE','REVOKED','CONSUMED')) OR OLD.status='ASSIGNED' AND NEW.status IN('REVOKED','CONSUMED') AND NEW."jobId" IS DISTINCT FROM OLD."jobId" THEN RAISE EXCEPTION 'INVALID_SCREEN_RESERVATION';END IF;RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION screen_event_reconcile() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "OwnedScreen";sid uuid;frame jsonb;BEGIN
 IF TG_TABLE_NAME='OwnedScreen' THEN sid:=NEW.id;ELSE sid:=NEW."screenId";END IF;
 SELECT * INTO STRICT s FROM "OwnedScreen" WHERE id=sid;
 frame:=jsonb_build_object('status',s.status,'stateVersion',s."stateVersion");IF s."jobId" IS NOT NULL THEN frame:=frame||jsonb_build_object('jobId',s."jobId");END IF;
 IF s."stateVersion"<>(SELECT count(*) FROM "ScreenEvent" WHERE "screenId"=sid) OR s."stateVersion"<>(SELECT COALESCE(max(version),0) FROM "ScreenEvent" WHERE "screenId"=sid) OR NOT EXISTS(SELECT 1 FROM "ScreenEvent" e WHERE e."screenId"=sid AND e.version=1 AND e.action='PURCHASE' AND e."userId"=s."userId" AND e."sourceKey"='screen:'||sid||':purchase' AND e."requestHash"=s."requestHash" AND e."before" IS NULL AND e."after"=jsonb_build_object('status','AVAILABLE','stateVersion',1)) OR EXISTS(SELECT 1 FROM "ScreenEvent" e WHERE e."screenId"=sid AND (e."userId"<>s."userId" OR e.version>1 AND e."before" IS DISTINCT FROM(SELECT p."after" FROM "ScreenEvent" p WHERE p."screenId"=sid AND p.version=e.version-1))) OR NOT EXISTS(SELECT 1 FROM "ScreenEvent" WHERE "screenId"=sid AND version=s."stateVersion" AND "after"=frame) THEN RAISE EXCEPTION 'SCREEN_EVENT_RECONCILIATION';END IF;
 IF s."jobId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "PressJob" j WHERE j.id=s."jobId" AND j."screenId"=s.id AND j."userId"=s."userId" AND (s.status='ASSIGNED' AND j.status IN('ACTIVE','PAUSED','READY_TO_CLAIM') OR s.status='REVOKED' AND j.status IN('CANCELLED','REVOKED') OR s.status='CONSUMED' AND j.status='COMPLETED')) THEN RAISE EXCEPTION 'SCREEN_JOB_LINK';END IF;RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION press_job_reconcile() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE j "PressJob";jid uuid;e "PressJobEvent";BEGIN
 IF TG_TABLE_NAME='PressJob' THEN jid:=NEW.id;ELSE jid:=NEW."jobId";END IF;
 SELECT * INTO STRICT j FROM "PressJob" WHERE id=jid;SELECT * INTO e FROM "PressJobEvent" WHERE "jobId"=jid AND version=j."stateVersion";
 IF j."stateVersion"<>(SELECT count(*) FROM "PressJobEvent" WHERE "jobId"=jid) OR j."stateVersion"<>(SELECT COALESCE(max(version),0) FROM "PressJobEvent" WHERE "jobId"=jid) OR e.id IS NULL OR NOT COALESCE(e."after"->>'status'=j.status AND (e."after"->>'stateVersion')::int=j."stateVersion" AND (e."after"->>'acceptedSteps')::int=j."acceptedSteps" AND (e."after"->>'accessibleUnits')::int=j."accessibleUnits",false) OR (e."after"->>'activeSince')::timestamptz IS DISTINCT FROM j."activeSince" OR NOT EXISTS(SELECT 1 FROM "PressJobEvent" WHERE "jobId"=jid AND version=1 AND action='START' AND "before" IS NULL) OR EXISTS(SELECT 1 FROM "PressJobEvent" x WHERE x."jobId"=jid AND (x."userId"<>j."userId" OR x.version>1 AND x."before" IS DISTINCT FROM(SELECT p."after" FROM "PressJobEvent" p WHERE p."jobId"=jid AND p.version=x.version-1))) THEN RAISE EXCEPTION 'PRESS_EVENT_RECONCILIATION';END IF;
 IF NOT EXISTS(SELECT 1 FROM "OwnedScreen" s WHERE s.id=j."screenId" AND s."userId"=j."userId" AND s.snapshot=j.snapshot AND s."definitionHash"=j."definitionHash" AND (j.status IN('ACTIVE','PAUSED','READY_TO_CLAIM') AND s.status='ASSIGNED' AND s."jobId"=j.id OR j.status='CANCELLED' AND j."acceptedSteps"+j."accessibleUnits"=0 AND s.status='AVAILABLE' AND s."jobId" IS NULL OR j.status='REVOKED' AND s.status='REVOKED' AND s."jobId"=j.id OR j.status='CANCELLED' AND j."acceptedSteps"+j."accessibleUnits">0 AND s.status='REVOKED' AND s."jobId"=j.id OR j.status='COMPLETED' AND s.status='CONSUMED' AND s."jobId"=j.id)) THEN RAISE EXCEPTION 'PRESS_SCREEN_RECONCILIATION';END IF;IF j."acceptedSteps"<>(SELECT COALESCE(sum(units),0) FROM "PressProgress" WHERE "jobId"=jid AND kind='ACTIVITY') OR j."accessibleUnits"<>(SELECT COALESCE(sum(units),0) FROM "PressProgress" WHERE "jobId"=jid AND kind='ACCESSIBLE_QUEST') OR j.status='COMPLETED' AND NOT EXISTS(SELECT 1 FROM "PressClaim" WHERE "jobId"=jid) THEN RAISE EXCEPTION 'PRESS_PROGRESS_RECONCILIATION';END IF;RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION require_card_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "OwnershipEvent";
BEGIN
 IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
 SELECT * INTO e FROM "OwnershipEvent" WHERE "instanceId"=NEW."id" AND "stateVersion"=NEW."stateVersion";
 IF NOT FOUND OR NOT (e."snapshot" @> jsonb_build_object('instanceId',NEW."id",'ownerId',NEW."ownerId",'status',NEW."status",
      'stateVersion',NEW."stateVersion",'level',NEW."level",'branch',NEW."branch",'rarity',NEW."rarity",
      'lockToken',NEW."lockToken",'lockReason',NEW."lockReason")) THEN
  RAISE EXCEPTION 'state and history must commit together' USING ERRCODE='23514';
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW."stateVersion"<>1 OR NEW."status"<>'OWNED' OR NEW."originEventId" IS NULL OR e."id"<>NEW."originEventId" OR e."action" NOT IN ('MINT','GRANT','FUSION_CREATE') THEN
   RAISE EXCEPTION 'new card requires recorded origin' USING ERRCODE='23514';
  END IF;
 ELSIF NOT ((NEW."status"='LOCKED' AND e."action"='LOCK') OR
            (NEW."status"='OWNED' AND (e."action"='UNLOCK' OR e."action"='PRESS_EVOLVE' AND NEW.level=OLD.level+2)) OR
            (NEW."status"='CONSUMED' AND e."action"='FUSION_CONSUME') OR
            (NEW."status"='REVOKED' AND e."action"='REVOKE')) THEN
  RAISE EXCEPTION 'transition and history action mismatch' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
CREATE FUNCTION press_progress_provenance() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE p "PressProgress";j "PressJob";e "PressJobEvent";s "OwnedScreen";c "AccessibleQuestCompletion";q "AccessibleQuestEnrollment";cfg jsonb;total integer;BEGIN
 IF TG_TABLE_NAME='PressProgressSource' THEN SELECT * INTO STRICT p FROM "PressProgress" WHERE id=NEW."progressId";ELSE p:=NEW;END IF;
 SELECT * INTO STRICT j FROM "PressJob" WHERE id=p."jobId";SELECT * INTO STRICT e FROM "PressJobEvent" WHERE "jobId"=p."jobId" AND version=p."jobVersion";
 IF p."userId"<>j."userId" OR e.action<>'PROGRESS' OR e."requestHash"<>p."requestHash" OR (e."before"->>'activeSince')::timestamptz IS DISTINCT FROM p."windowStart" OR NOT COALESCE((p.kind='ACTIVITY' AND (e."after"->>'acceptedSteps')::int-(e."before"->>'acceptedSteps')::int=p.units AND e."after"->'accessibleUnits'=e."before"->'accessibleUnits') OR (p.kind='ACCESSIBLE_QUEST' AND (e."after"->>'accessibleUnits')::int-(e."before"->>'accessibleUnits')::int=p.units AND e."after"->'acceptedSteps'=e."before"->'acceptedSteps'),false) THEN RAISE EXCEPTION 'PRESS_PROGRESS_EVENT_LINK';END IF;
 IF p.kind='ACTIVITY' THEN
  SELECT COALESCE(sum(a."acceptedSteps"),0)::int INTO total FROM "PressProgressSource" x JOIN "ActivitySource" a ON a.id=x."sourceId" WHERE x."progressId"=p.id;
  IF total<p.units OR EXISTS(SELECT 1 FROM "PressProgressSource" x JOIN "ActivitySource" a ON a.id=x."sourceId" WHERE x."progressId"=p.id AND (a."userId"<>p."userId" OR a."batchId"<>p."batchId" OR a.reason IS NOT NULL OR a."acceptedSteps"<=0 OR a."startAt" IS NULL OR a."endAt" IS NULL OR a."startAt"<p."windowStart" OR a."endAt">p."createdAt")) OR NOT EXISTS(SELECT 1 FROM "ActivityAllocation" WHERE "batchId"=p."batchId" AND "userId"=p."userId" AND channel='PRESS_STEPS' AND "targetId"=p."jobId"::text AND units=p.units) THEN RAISE EXCEPTION 'PRESS_CANONICAL_ALLOCATION';END IF;
 ELSE
  SELECT * INTO STRICT c FROM "AccessibleQuestCompletion" WHERE id=p."questId";SELECT * INTO STRICT q FROM "AccessibleQuestEnrollment" WHERE id=c."enrollmentId";SELECT * INTO STRICT s FROM "OwnedScreen" WHERE id=j."screenId";
  SELECT value INTO cfg FROM jsonb_array_elements(q.policy->'goals') WHERE value->>'goalId'=q."goalId";
  IF q."userId"<>p."userId" OR q.status<>'COMPLETED' OR q."startedAt"<p."windowStart" OR NOT COALESCE((cfg->>'pressUnits')::int>=p.units AND cfg->>'pressRecipeId'=s."patternId"::text AND c.receipt->'pressProof'->>'status'='ALLOCATED' AND c.receipt->'pressProof'->>'jobId'=j.id::text AND (c.receipt->'pressProof'->>'units')::int=p.units,false) OR EXISTS(SELECT 1 FROM "PressProgressSource" WHERE "progressId"=p.id) THEN RAISE EXCEPTION 'PRESS_ACCESSIBLE_ALLOCATION';END IF;
 END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER press_progress_provenance AFTER INSERT ON "PressProgress" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION press_progress_provenance();
CREATE CONSTRAINT TRIGGER press_source_provenance AFTER INSERT ON "PressProgressSource" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION press_progress_provenance();
CREATE FUNCTION press_activity_allocation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.channel='PRESS_STEPS' AND NOT EXISTS(SELECT 1 FROM "PressProgress" WHERE "batchId"=NEW."batchId" AND "userId"=NEW."userId" AND "jobId"::text=NEW."targetId" AND kind='ACTIVITY' AND units=NEW.units) THEN RAISE EXCEPTION 'REAL_PRESS_JOB_REQUIRED';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER press_activity_allocation AFTER INSERT ON "ActivityAllocation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION press_activity_allocation();
CREATE FUNCTION press_claim_provenance() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE j "PressJob";c "CardInstance";e "OwnershipEvent";s "OwnedScreen";ink integer;BEGIN
 SELECT * INTO STRICT j FROM "PressJob" WHERE id=NEW."jobId";SELECT * INTO STRICT c FROM "CardInstance" WHERE id=j."cardId";SELECT * INTO STRICT e FROM "OwnershipEvent" WHERE id=NEW."ownershipEventId";SELECT * INTO STRICT s FROM "OwnedScreen" WHERE id=j."screenId";ink:=(j.snapshot->>'requiredTrailInk')::int;
 IF NOT COALESCE(j.status='COMPLETED' AND j."userId"=NEW."userId" AND c.id=j."cardId" AND c."ownerId"=NEW."userId" AND c.status='OWNED' AND c.level=(j.snapshot->>'targetLevel')::int AND e."instanceId"=c.id AND e.action='PRESS_EVOLVE' AND e."stateVersion"=c."stateVersion" AND e."sourceKey"='press:'||j.id||':claim:card' AND e.reason=j.snapshot->>'ruleVersion' AND s.status='CONSUMED' AND s."jobId"=j.id AND NEW.receipt->>'jobId'=j.id::text AND NEW.receipt->>'cardId'=c.id::text AND NEW.receipt->>'screenId'=s.id::text AND NEW.receipt->>'ownershipEventId'=e.id::text AND (NEW.receipt->>'level')::int=c.level AND (NEW.receipt->>'cardVersion')::int=c."stateVersion" AND (NEW.receipt->>'stateVersion')::int=j."stateVersion" AND (NEW.receipt->>'inkConsumed')::int=ink AND EXISTS(SELECT 1 FROM "ScreenEvent" WHERE "screenId"=s.id AND action='CONSUME' AND "sourceKey"='press:'||j.id||':claim:screen'),false) THEN RAISE EXCEPTION 'PRESS_CLAIM_PROVENANCE';END IF;
 IF ink=0 AND NEW."supplyEventId" IS NOT NULL OR ink>0 AND NOT EXISTS(SELECT 1 FROM "SupplyEvent" WHERE id=NEW."supplyEventId" AND "userId"=NEW."userId" AND delta=-ink AND reason='PRESS_CLAIM' AND "sourceKey"='press:'||j.id||':claim:ink') THEN RAISE EXCEPTION 'PRESS_INK_CONSUMPTION';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER press_claim_provenance AFTER INSERT ON "PressClaim" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION press_claim_provenance();
CREATE FUNCTION quest_ink_provenance() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE c "AccessibleQuestCompletion";e "AccessibleQuestEnrollment";cfg jsonb;BEGIN
 IF NEW.reason<>'ACCESSIBLE_QUEST' THEN RETURN NULL;END IF;
 SELECT * INTO c FROM "AccessibleQuestCompletion" WHERE 'accessible:'||id||':ink'=NEW."sourceKey";SELECT * INTO e FROM "AccessibleQuestEnrollment" WHERE id=c."enrollmentId";SELECT value INTO cfg FROM jsonb_array_elements(e.policy->'goals') WHERE value->>'goalId'=e."goalId";
 IF NOT COALESCE(e.status='COMPLETED' AND e."userId"=NEW."userId" AND (cfg->>'trailInk')::int=NEW.delta AND (c.receipt->>'trailInk')::int=NEW.delta,false) THEN RAISE EXCEPTION 'QUEST_INK_PROOF_REQUIRED';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER quest_ink_provenance AFTER INSERT ON "SupplyEvent" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION quest_ink_provenance();
