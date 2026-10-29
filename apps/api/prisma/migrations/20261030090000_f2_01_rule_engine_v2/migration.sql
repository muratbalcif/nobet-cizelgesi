ALTER TABLE "RuleSetVersion"
  DROP CONSTRAINT "RuleSetVersion_schemaVersion_check";

ALTER TABLE "RuleSetVersion"
  ADD CONSTRAINT "RuleSetVersion_schemaVersion_check"
  CHECK ("schemaVersion" IN (1, 2));
