-- CreateTable
CREATE TABLE "DropSite" (
    "id" UUID NOT NULL,
    "logicalId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "stateVersion" INTEGER NOT NULL DEFAULT 1,
    "definition" JSONB NOT NULL,
    "definitionHash" TEXT NOT NULL,
    "creatorId" UUID NOT NULL,
    "publisherId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DropSite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DropReview" (
    "siteId" UUID NOT NULL,
    "reviewerId" UUID NOT NULL,
    "review" TEXT NOT NULL,
    "definitionHash" TEXT NOT NULL,
    "evidence" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DropReview_pkey" PRIMARY KEY ("siteId","review")
);

-- CreateIndex
CREATE UNIQUE INDEX "DropSite_logicalId_version_key" ON "DropSite"("logicalId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "DropReview_siteId_reviewerId_key" ON "DropReview"("siteId", "reviewerId");

ALTER TABLE "DropSite" ADD FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE RESTRICT;
ALTER TABLE "DropSite" ADD FOREIGN KEY ("publisherId") REFERENCES "User"("id") ON DELETE RESTRICT;
ALTER TABLE "DropReview" ADD FOREIGN KEY ("siteId") REFERENCES "DropSite"("id") ON DELETE RESTRICT;
ALTER TABLE "DropReview" ADD FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT;
ALTER TABLE "DropSite" ADD CHECK (status IN ('DRAFT','PUBLISHED','RETIRED') AND version>0 AND "stateVersion">0 AND "definitionHash"~'^[a-f0-9]{64}$');
ALTER TABLE "DropReview" ADD CHECK (review IN ('SAFETY','RIGHTS','ECONOMY') AND length(evidence)>=8);
CREATE TRIGGER drop_site_review_immutable BEFORE UPDATE OR DELETE ON "DropReview" FOR EACH ROW EXECUTE FUNCTION game_immutable();
CREATE FUNCTION drop_site_definition_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'DROP_HISTORY_RETAINED';END IF;
 IF TG_OP='INSERT' THEN IF NEW.status<>'DRAFT' OR NEW."stateVersion"<>1 OR NEW."publisherId" IS NOT NULL THEN RAISE EXCEPTION 'DROP_DRAFT_REQUIRED';END IF;RETURN NEW;END IF;
 IF (to_jsonb(NEW)-'status'-'stateVersion'-'publisherId')<>(to_jsonb(OLD)-'status'-'stateVersion'-'publisherId') OR NEW."stateVersion"<>OLD."stateVersion"+1 OR NOT(OLD.status='DRAFT' AND NEW.status='PUBLISHED' OR OLD.status='PUBLISHED' AND NEW.status='RETIRED') OR OLD."publisherId" IS NOT NULL AND NEW."publisherId" IS DISTINCT FROM OLD."publisherId" THEN RAISE EXCEPTION 'DROP_VERSION_IMMUTABLE';END IF;
 IF NEW.status='PUBLISHED' AND (NEW."publisherId" IS NULL OR NEW."publisherId"=NEW."creatorId" OR (SELECT count(*) FROM "DropReview" WHERE "siteId"=NEW.id AND "definitionHash"=NEW."definitionHash" AND "reviewerId" NOT IN(NEW."creatorId",NEW."publisherId"))<>3) THEN RAISE EXCEPTION 'DROP_REVIEW_REQUIRED';END IF;RETURN NEW;
END $$;
CREATE TRIGGER drop_site_definition_guard BEFORE INSERT OR UPDATE OR DELETE ON "DropSite" FOR EACH ROW EXECUTE FUNCTION drop_site_definition_guard();
CREATE FUNCTION drop_site_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM "DropSite" WHERE id=NEW."siteId" AND status='DRAFT' AND "creatorId"<>NEW."reviewerId" AND "definitionHash"=NEW."definitionHash") THEN RAISE EXCEPTION 'DROP_REVIEW_SCOPE';END IF;RETURN NEW;
END $$;
CREATE TRIGGER drop_site_review_guard BEFORE INSERT ON "DropReview" FOR EACH ROW EXECUTE FUNCTION drop_site_review_guard();
CREATE FUNCTION drop_site_change_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM "AdminAction" WHERE scope=NEW.id::text AND action=CASE WHEN TG_OP='INSERT' THEN 'DROP_DRAFT' WHEN NEW.status='PUBLISHED' THEN 'DROP_PUBLISH' ELSE 'DROP_RETIRE' END AND (result->>'stateVersion')::int=NEW."stateVersion") THEN RAISE EXCEPTION 'DROP_AUDIT_REQUIRED';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER drop_site_change_audit AFTER INSERT OR UPDATE ON "DropSite" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION drop_site_change_audit();


CREATE UNIQUE INDEX drop_one_published_version ON "DropSite"("logicalId") WHERE status='PUBLISHED';
CREATE FUNCTION drop_review_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM "AdminAction" WHERE scope=NEW."siteId"::text AND action='DROP_REVIEW' AND "actorId"=NEW."reviewerId" AND result->>'review'=NEW.review AND result->>'definitionHash'=NEW."definitionHash") THEN RAISE EXCEPTION 'DROP_REVIEW_AUDIT_REQUIRED';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER drop_review_audit AFTER INSERT ON "DropReview" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION drop_review_audit();
CREATE FUNCTION valid_drop_definition(d jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$ DECLARE w jsonb;e jsonb;s timestamptz;t timestamptz;last_end timestamptz:='-infinity';BEGIN
 IF NOT COALESCE(d->>'category' IN('PUBLIC_PARK','PUBLIC_LIBRARY_PLAZA','PUBLIC_COMMUNITY_PLAZA') AND d->'publicAccess'='true'::jsonb AND d->'safeApproach'='true'::jsonb AND d->'noRoadCrossing'='true'::jsonb AND d->'notSensitive'='true'::jsonb AND d->'noPurchaseRequired'='true'::jsonb AND d->'noBrandAffiliation'='true'::jsonb AND (d->'point'->>'latitude')::numeric BETWEEN -90 AND 90 AND (d->'point'->>'longitude')::numeric BETWEEN -180 AND 180 AND (d->>'approachRadiusM')::int BETWEEN 10 AND 100 AND (d->>'cooldownSeconds')::int BETWEEN 60 AND 604800 AND (d->>'dailyClaimCap')::int BETWEEN 1 AND 20 AND (d->'capacity'='null'::jsonb OR (d->>'capacity')::int BETWEEN 1 AND 1000000) AND length(d->>'permissionEvidence')>=8 AND d->>'accessibility' IN('WHEELCHAIR_ACCESSIBLE','NOT_WHEELCHAIR_ACCESSIBLE','UNKNOWN') AND length(d->>'rewardPoolVersion')>0 AND jsonb_typeof(d->'safetyReviewDueAt')='string' AND (d->>'safetyReviewDueAt')::timestamptz IS NOT NULL AND length(d->'legal'->>'datasetId')>=3 AND length(d->'legal'->>'version')>0 AND d->'legal'->>'licenseUrl'~'^https://' AND length(d->'legal'->>'attribution')>=3 AND length(d->'legal'->>'approvalReference')>=8 AND jsonb_array_length(d->'windows') BETWEEN 1 AND 30 AND jsonb_array_length(d->'pool') BETWEEN 1 AND 100 AND d-ARRAY['category','point','approachRadiusM','publicAccess','safeApproach','noRoadCrossing','notSensitive','noPurchaseRequired','noBrandAffiliation','permissionEvidence','accessibility','safetyReviewDueAt','legal','windows','cooldownSeconds','dailyClaimCap','capacity','rewardPoolVersion','pool']='{}'::jsonb,false) THEN RETURN false;END IF;
 FOR w IN SELECT value FROM jsonb_array_elements(d->'windows') LOOP
  s:=(w->>'opensAt')::timestamptz;t:=(w->>'closesAt')::timestamptz;
  IF s IS NULL OR t IS NULL OR s<last_end OR t<=s OR t-s>interval '24 hours' OR t>(d->>'safetyReviewDueAt')::timestamptz THEN RETURN false;END IF;last_end:=t;
 END LOOP;
 FOR e IN SELECT value FROM jsonb_array_elements(d->'pool') LOOP
  IF NOT COALESCE(jsonb_typeof(e->'weight')='number' AND (e->>'weight')::numeric%1=0 AND (e->>'weight')::int BETWEEN 1 AND 1000000 AND (e->'reward'->>'kind'='TRAIL_INK' AND jsonb_typeof(e->'reward'->'units')='number' AND (e->'reward'->>'units')::numeric%1=0 AND (e->'reward'->>'units')::int BETWEEN 1 AND 1000 OR e->'reward'->>'kind'='CARD' AND (e->'reward'->>'templateId')~'^[a-f0-9-]{36}$' AND e->'reward'->>'branch' IN('BLUE','RED')),false) THEN RETURN false;END IF;
 END LOOP;RETURN true;
 EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
ALTER TABLE "DropSite" ADD CHECK(valid_drop_definition(definition));
