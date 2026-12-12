-- Disposable only. Production retires sites and preserves immutable versions/audits.
DROP TABLE "DropReview","DropSite";
DROP FUNCTION drop_site_definition_guard(),drop_site_review_guard(),drop_site_change_audit(),drop_review_audit(),valid_drop_definition(jsonb);
