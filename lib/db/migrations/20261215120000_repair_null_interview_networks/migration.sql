-- Fresco 1.x to 3.x created every interview with a JSON null network,
-- replaced only by the participant's first sync. A row still holding null was
-- never saved to, so it gets an empty initial network.
--
-- One transaction, so a failure leaves nothing half-applied and the migration
-- can simply run again. The ego id is built from md5 rather than
-- gen_random_uuid(), which PostgreSQL 12 does not have.
--
-- The constraint is NOT VALID: it refuses every new non-object network, but
-- does not check existing rows, so an unexpected row cannot block the upgrade.
BEGIN;

UPDATE "Interview"
SET network = jsonb_build_object(
  'ego',   jsonb_build_object(
    '_uid', md5(id || random()::text || clock_timestamp()::text)::uuid::text,
    'attributes', '{}'::jsonb
  ),
  'nodes', '[]'::jsonb,
  'edges', '[]'::jsonb
)
WHERE jsonb_typeof(network) = 'null';

ALTER TABLE "Interview"
  ADD CONSTRAINT "Interview_network_is_object"
  CHECK (jsonb_typeof(network) = 'object') NOT VALID;

COMMIT;
