-- Phase 4 Milestone 7: tenant rule versions written by an HVAC engineer (not only adopted from the
-- platform). The version says why it was written; a second engineer approves it as before.
ALTER TABLE "engineering_rule_versions" ADD COLUMN "change_note" TEXT;

ALTER TABLE "engineering_rule_versions"
  ADD CONSTRAINT "engineering_rule_versions_change_note" CHECK ("change_note" IS NULL OR length(btrim("change_note")) >= 10);
