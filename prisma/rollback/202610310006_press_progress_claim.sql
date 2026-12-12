-- Disposable reverse only. Never remove production claims/progress/history.
DROP TRIGGER press_activity_allocation ON "ActivityAllocation";
DROP TRIGGER quest_ink_provenance ON "SupplyEvent";
DROP TABLE "PressProgressSource","PressProgress","PressClaim";
DROP FUNCTION press_progress_provenance(),press_activity_allocation(),press_claim_provenance(),quest_ink_provenance();
CREATE OR REPLACE FUNCTION screen_reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'SCREEN_HISTORY_RETAINED';END IF;
 IF TG_OP='INSERT' THEN IF NEW.status<>'AVAILABLE' OR NEW."stateVersion"<>1 OR NEW."jobId" IS NOT NULL THEN RAISE EXCEPTION 'SCREEN_AVAILABLE_ORIGIN';END IF;RETURN NEW;END IF;
 IF (to_jsonb(NEW)-'status'-'stateVersion'-'jobId')<>(to_jsonb(OLD)-'status'-'stateVersion'-'jobId') OR NEW."stateVersion"<>OLD."stateVersion"+1 OR NOT(OLD.status='AVAILABLE' AND NEW.status='ASSIGNED' OR OLD.status='ASSIGNED' AND NEW.status IN('AVAILABLE','REVOKED')) OR OLD.status='ASSIGNED' AND NEW.status='REVOKED' AND NEW."jobId" IS DISTINCT FROM OLD."jobId" THEN RAISE EXCEPTION 'INVALID_SCREEN_RESERVATION';END IF;RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION screen_event_reconcile() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "OwnedScreen";sid uuid;frame jsonb;BEGIN
 IF TG_TABLE_NAME='OwnedScreen' THEN sid:=NEW.id;ELSE sid:=NEW."screenId";END IF;
 SELECT * INTO STRICT s FROM "OwnedScreen" WHERE id=sid;
 frame:=jsonb_build_object('status',s.status,'stateVersion',s."stateVersion");IF s."jobId" IS NOT NULL THEN frame:=frame||jsonb_build_object('jobId',s."jobId");END IF;
 IF s."stateVersion"<>(SELECT count(*) FROM "ScreenEvent" WHERE "screenId"=sid) OR s."stateVersion"<>(SELECT COALESCE(max(version),0) FROM "ScreenEvent" WHERE "screenId"=sid) OR NOT EXISTS(SELECT 1 FROM "ScreenEvent" e WHERE e."screenId"=sid AND e.version=1 AND e.action='PURCHASE' AND e."userId"=s."userId" AND e."sourceKey"='screen:'||sid||':purchase' AND e."requestHash"=s."requestHash" AND e."before" IS NULL AND e."after"=jsonb_build_object('status','AVAILABLE','stateVersion',1)) OR EXISTS(SELECT 1 FROM "ScreenEvent" e WHERE e."screenId"=sid AND (e."userId"<>s."userId" OR e.version>1 AND e."before" IS DISTINCT FROM(SELECT p."after" FROM "ScreenEvent" p WHERE p."screenId"=sid AND p.version=e.version-1))) OR NOT EXISTS(SELECT 1 FROM "ScreenEvent" WHERE "screenId"=sid AND version=s."stateVersion" AND "after"=frame) THEN RAISE EXCEPTION 'SCREEN_EVENT_RECONCILIATION';END IF;
 IF s."jobId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "PressJob" j WHERE j.id=s."jobId" AND j."screenId"=s.id AND j."userId"=s."userId" AND (s.status='ASSIGNED' AND j.status IN('ACTIVE','PAUSED','READY_TO_CLAIM') OR s.status='REVOKED' AND j.status IN('CANCELLED','REVOKED'))) THEN RAISE EXCEPTION 'SCREEN_JOB_LINK';END IF;RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION press_job_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'PRESS_HISTORY_RETAINED';END IF;
 IF TG_OP='INSERT' THEN IF NEW.status<>'ACTIVE' OR NEW."stateVersion"<>1 OR NEW."acceptedSteps"<>0 OR NEW."accessibleUnits"<>0 OR NEW."activeSince" IS DISTINCT FROM NEW."startedAt" THEN RAISE EXCEPTION 'PRESS_START_REQUIRED';END IF;RETURN NEW;END IF;
 IF (to_jsonb(NEW)-'status'-'stateVersion'-'activeSince')<>(to_jsonb(OLD)-'status'-'stateVersion'-'activeSince') OR NEW."stateVersion"<>OLD."stateVersion"+1 OR NOT(OLD.status='ACTIVE' AND NEW.status IN('PAUSED','CANCELLED','REVOKED') OR OLD.status='PAUSED' AND NEW.status IN('ACTIVE','CANCELLED','REVOKED')) THEN RAISE EXCEPTION 'INVALID_PRESS_TRANSITION';END IF;RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION press_job_reconcile() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE j "PressJob";jid uuid;e "PressJobEvent";BEGIN
 IF TG_TABLE_NAME='PressJob' THEN jid:=NEW.id;ELSE jid:=NEW."jobId";END IF;
 SELECT * INTO STRICT j FROM "PressJob" WHERE id=jid;SELECT * INTO e FROM "PressJobEvent" WHERE "jobId"=jid AND version=j."stateVersion";
 IF j."stateVersion"<>(SELECT count(*) FROM "PressJobEvent" WHERE "jobId"=jid) OR j."stateVersion"<>(SELECT COALESCE(max(version),0) FROM "PressJobEvent" WHERE "jobId"=jid) OR e.id IS NULL OR NOT COALESCE(e."after"->>'status'=j.status AND (e."after"->>'stateVersion')::int=j."stateVersion" AND (e."after"->>'acceptedSteps')::int=j."acceptedSteps" AND (e."after"->>'accessibleUnits')::int=j."accessibleUnits",false) OR (e."after"->>'activeSince')::timestamptz IS DISTINCT FROM j."activeSince" OR NOT EXISTS(SELECT 1 FROM "PressJobEvent" WHERE "jobId"=jid AND version=1 AND action='START' AND "before" IS NULL) OR EXISTS(SELECT 1 FROM "PressJobEvent" x WHERE x."jobId"=jid AND (x."userId"<>j."userId" OR x.version>1 AND x."before" IS DISTINCT FROM(SELECT p."after" FROM "PressJobEvent" p WHERE p."jobId"=jid AND p.version=x.version-1))) THEN RAISE EXCEPTION 'PRESS_EVENT_RECONCILIATION';END IF;
 IF NOT EXISTS(SELECT 1 FROM "OwnedScreen" s WHERE s.id=j."screenId" AND s."userId"=j."userId" AND s.snapshot=j.snapshot AND s."definitionHash"=j."definitionHash" AND (j.status IN('ACTIVE','PAUSED','READY_TO_CLAIM') AND s.status='ASSIGNED' AND s."jobId"=j.id OR j.status='CANCELLED' AND j."acceptedSteps"+j."accessibleUnits"=0 AND s.status='AVAILABLE' AND s."jobId" IS NULL OR j.status='REVOKED' AND s.status='REVOKED' AND s."jobId"=j.id)) THEN RAISE EXCEPTION 'PRESS_SCREEN_RECONCILIATION';END IF;RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION guard_card_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
 IF ROW(NEW."originEventId",NEW."ownerId",NEW."editionSerial",NEW."level",NEW."branch",NEW."rarity")
   IS DISTINCT FROM ROW(OLD."originEventId",OLD."ownerId",OLD."editionSerial",OLD."level",OLD."branch",OLD."rarity") THEN
  RAISE EXCEPTION 'origin, owner and earned identity require their owning feature migration' USING ERRCODE='23514';
 END IF;
 IF NOT ((OLD."status"='OWNED' AND NEW."status" IN ('LOCKED','CONSUMED','REVOKED')) OR
         (OLD."status"='LOCKED' AND NEW."status" IN ('OWNED','REVOKED'))) THEN
  RAISE EXCEPTION 'invalid lifecycle transition' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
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
            (NEW."status"='OWNED' AND e."action"='UNLOCK') OR
            (NEW."status"='CONSUMED' AND e."action"='FUSION_CONSUME') OR
            (NEW."status"='REVOKED' AND e."action"='REVOKE')) THEN
  RAISE EXCEPTION 'transition and history action mismatch' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
