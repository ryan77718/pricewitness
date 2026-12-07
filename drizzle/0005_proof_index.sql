CREATE INDEX IF NOT EXISTS observations_proof ON observations(proof_hash, owner) WHERE proof_hash IS NOT NULL;
