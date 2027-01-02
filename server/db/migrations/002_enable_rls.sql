-- Row Level Security on every OMS table.
-- The app connects with the database owner role, which bypasses RLS, so it keeps working.
-- The public API roles (anon, authenticated) get no access: there are no policies, so they see no rows.
ALTER TABLE oms_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE shortages ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
