-- OMS schema, version 1.
-- Two kinds of tables:
--   oms_snapshot  : the full runtime state, so a restart restores exactly what the store held.
--   the rest      : normalized rows that reports read. They are rewritten from the same state on every save.
-- Personal data (names, phones) is kept only where operations need it; reports never return it.

CREATE TABLE IF NOT EXISTS oms_snapshot (
  id          integer PRIMARY KEY CHECK (id = 1),
  data        jsonb NOT NULL,
  saved_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id                 text PRIMARY KEY,
  customer_id        text NOT NULL,
  city               text NOT NULL,
  status             text NOT NULL,
  payment_method     text NOT NULL,
  payment_status     text,
  carrier            text,
  total_sar          numeric(14,2) NOT NULL,
  credit_charged_sar numeric(14,2) NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL,
  cancelled          boolean NOT NULL DEFAULT false,
  on_hold            boolean NOT NULL DEFAULT false,
  label_printed      boolean NOT NULL DEFAULT false,
  shipping_status    text,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at);
CREATE INDEX IF NOT EXISTS orders_city_idx ON orders (city);

CREATE TABLE IF NOT EXISTS order_items (
  order_id       text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  line_no        integer NOT NULL,
  sku            text NOT NULL,
  qty            integer NOT NULL CHECK (qty >= 0),
  picked_qty     integer NOT NULL CHECK (picked_qty >= 0),
  unit_price_sar numeric(14,2) NOT NULL,
  warehouse      text NOT NULL,
  PRIMARY KEY (order_id, line_no)
);
CREATE INDEX IF NOT EXISTS order_items_sku_idx ON order_items (sku);

CREATE TABLE IF NOT EXISTS shortages (
  id           text PRIMARY KEY,
  order_id     text NOT NULL,
  sku          text NOT NULL,
  missing_qty  integer NOT NULL CHECK (missing_qty > 0),
  reason       text NOT NULL,
  approved_by  text NOT NULL,
  approved_at  timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS erp_outbox (
  id              text PRIMARY KEY,
  order_id        text NOT NULL,
  sku             text NOT NULL,
  qty             integer NOT NULL,
  erp_system      text NOT NULL,
  status          text NOT NULL,
  attempts        integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL,
  last_error      text
);

CREATE TABLE IF NOT EXISTS audit_events (
  hash       text PRIMARY KEY,
  seq        integer NOT NULL UNIQUE,
  at         timestamptz NOT NULL,
  actor      text NOT NULL,
  role       text NOT NULL,
  action     text NOT NULL,
  target     text NOT NULL,
  outcome    text NOT NULL,
  ip         text NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash  text NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_events_at_idx ON audit_events (at);

CREATE TABLE IF NOT EXISTS app_users (
  id             text PRIMARY KEY,
  username       text NOT NULL UNIQUE,
  role           text NOT NULL,
  active         boolean NOT NULL DEFAULT true,
  password_hash  text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id          text PRIMARY KEY,
  data        jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
