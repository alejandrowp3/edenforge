ALTER TABLE edenforge.teams DROP CONSTRAINT teams_check;
ALTER TABLE edenforge.teams ADD CONSTRAINT teams_team_check CHECK (
  jsonb_typeof(team) = 'object'
  AND team ?& ARRAY['id','version','slots','sidekicks']
  AND jsonb_typeof(team->'id') = 'string'
  AND team->>'id' = team_id::text
  AND team->'version' = '1'::jsonb
  AND CASE WHEN jsonb_typeof(team->'slots') = 'array' THEN jsonb_array_length(team->'slots') = 6 ELSE false END
  AND jsonb_typeof(team->'sidekicks') = 'object'
  AND octet_length(team::text) <= 81920
);
CREATE OR REPLACE FUNCTION edenforge.resolve_collection_share(digest text) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT snapshot FROM edenforge.collection_shares
  WHERE token_digest = digest AND revoked_at IS NULL
    AND (expires_at IS NULL OR expires_at > statement_timestamp())
    AND EXISTS (SELECT 1 FROM edenforge.cloud_team_control WHERE state IN ('disabled','ready'));
$$;
