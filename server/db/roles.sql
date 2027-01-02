-- Least-privilege application role. NOT applied automatically.
-- Run once as the database owner, then set the password in the database console (never in this file):
--   ALTER ROLE oms_app PASSWORD '<set in console>';
-- Migrations must still run as the owner: the app role cannot create tables.
-- Point DATABASE_URL at this role only for the running service.

CREATE ROLE oms_app LOGIN NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO oms_app;

-- Row Level Security is on, so the role needs explicit policies. Without them it would see no rows.
GRANT SELECT, INSERT, UPDATE, DELETE ON oms_snapshot, orders, order_items, shortages, erp_outbox, app_users, jobs TO oms_app;
CREATE POLICY oms_app_all ON oms_snapshot FOR ALL TO oms_app USING (true) WITH CHECK (true);
CREATE POLICY oms_app_all ON orders FOR ALL TO oms_app USING (true) WITH CHECK (true);
CREATE POLICY oms_app_all ON order_items FOR ALL TO oms_app USING (true) WITH CHECK (true);
CREATE POLICY oms_app_all ON shortages FOR ALL TO oms_app USING (true) WITH CHECK (true);
CREATE POLICY oms_app_all ON erp_outbox FOR ALL TO oms_app USING (true) WITH CHECK (true);
CREATE POLICY oms_app_all ON app_users FOR ALL TO oms_app USING (true) WITH CHECK (true);
CREATE POLICY oms_app_all ON jobs FOR ALL TO oms_app USING (true) WITH CHECK (true);

-- The audit trail is append-only for the application: it can read and insert, never update or delete.
GRANT SELECT, INSERT ON audit_events TO oms_app;
CREATE POLICY oms_app_read ON audit_events FOR SELECT TO oms_app USING (true);
CREATE POLICY oms_app_insert ON audit_events FOR INSERT TO oms_app WITH CHECK (true);
