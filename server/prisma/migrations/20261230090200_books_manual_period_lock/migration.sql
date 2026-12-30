-- Freeze the old rolling month end once. Keep all exemptions and other settings.
UPDATE "OrgMaster" AS master
SET "dataJson" = jsonb_set("dataJson"::jsonb, '{modules}', (
  SELECT jsonb_object_agg(k,
    (rule - 'mode' - 'autoDays') ||
    CASE WHEN rule->>'mode' = 'AUTO' THEN
      jsonb_build_object('manualThrough', CASE WHEN rule->>'enabled' = 'true'
        THEN to_char(date_trunc('month', CURRENT_DATE - greatest(0, least(365, coalesce((rule->>'autoDays')::integer, 0)))) - interval '1 day', 'YYYY-MM-DD')
        ELSE '' END)
    ELSE '{}'::jsonb END)
  FROM jsonb_each(master."dataJson"::jsonb->'modules') AS entry(k, rule)
))::text
WHERE "kind" = 'PERIOD_LOCK' AND "name" = 'Organization'
  AND CASE WHEN jsonb_typeof("dataJson"::jsonb->'modules') = 'object'
    THEN EXISTS (SELECT FROM jsonb_each("dataJson"::jsonb->'modules') AS entry(k, rule)
      WHERE rule ? 'mode' OR rule ? 'autoDays')
    ELSE false END;
