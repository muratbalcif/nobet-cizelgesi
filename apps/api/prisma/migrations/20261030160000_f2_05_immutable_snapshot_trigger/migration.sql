-- Snapshots are append-only. Retention cleanup may DELETE expired rows, but
-- no application or operator update may rewrite the captured solver input.
CREATE FUNCTION prevent_solver_input_snapshot_update() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'SOLVER_INPUT_SNAPSHOT_IMMUTABLE' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SolverInputSnapshot_immutable_update"
    BEFORE UPDATE ON "SolverInputSnapshot"
    FOR EACH ROW EXECUTE FUNCTION prevent_solver_input_snapshot_update();
