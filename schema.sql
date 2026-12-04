-- Bar order-and-collect: sales tracking database (SQLite; portable to Postgres)
-- Money is stored in cents (integer) in ZAR. Timestamps are ISO-8601 UTC text.
PRAGMA foreign_keys = ON;

CREATE TABLE events (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  venue       TEXT,
  organizer   TEXT,
  event_date  TEXT NOT NULL,              -- YYYY-MM-DD
  revenue_share_pct REAL DEFAULT 0        -- your cut, e.g. 5.0
);

CREATE TABLE bars (
  id        INTEGER PRIMARY KEY,
  event_id  INTEGER NOT NULL REFERENCES events(id),
  name      TEXT NOT NULL,                -- e.g. 'Bar 2'
  operator  TEXT                          -- licensed bar operator
);

CREATE TABLE menu_items (
  id           INTEGER PRIMARY KEY,
  event_id     INTEGER NOT NULL REFERENCES events(id),
  name         TEXT NOT NULL,
  category     TEXT NOT NULL,             -- Beer, Spirits, Cocktails, Soft
  price_cents  INTEGER NOT NULL CHECK (price_cents >= 0),
  has_alcohol  INTEGER NOT NULL DEFAULT 1 CHECK (has_alcohol IN (0,1)),
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  image_url    TEXT
);

CREATE TABLE orders (
  id             INTEGER PRIMARY KEY,
  event_id       INTEGER NOT NULL REFERENCES events(id),
  bar_id         INTEGER NOT NULL REFERENCES bars(id),
  order_no       INTEGER NOT NULL,        -- the number guests see, e.g. 47
  channel        TEXT NOT NULL CHECK (channel IN ('qr','kiosk','manual')),
  status         TEXT NOT NULL DEFAULT 'awaiting_payment'
                 CHECK (status IN ('awaiting_payment','received','preparing','ready','collected','cancelled')),
  age_confirmed  INTEGER NOT NULL DEFAULT 0 CHECK (age_confirmed IN (0,1)),
  id_checked     INTEGER NOT NULL DEFAULT 0 CHECK (id_checked IN (0,1)),
  public_token   TEXT UNIQUE,            -- random id guests use to see their order
  created_at     TEXT NOT NULL,
  preparing_at   TEXT,
  ready_at       TEXT,
  collected_at   TEXT,
  UNIQUE (event_id, bar_id, order_no)
);

CREATE TABLE order_items (
  id                INTEGER PRIMARY KEY,
  order_id          INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id      INTEGER NOT NULL REFERENCES menu_items(id),
  item_name         TEXT NOT NULL,        -- snapshot so history survives menu edits
  unit_price_cents  INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  qty               INTEGER NOT NULL CHECK (qty > 0)
);

CREATE TABLE payments (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id),
  method        TEXT NOT NULL CHECK (method IN ('card','apple_pay','google_pay','cash','eft')),
  provider      TEXT,                     -- e.g. Yoco, Peach Payments, PayFast
  provider_ref  TEXT,                     -- the processor's transaction id
  amount_cents  INTEGER NOT NULL CHECK (amount_cents >= 0),
  status        TEXT NOT NULL CHECK (status IN ('pending','paid','failed','refunded','partially_refunded')),
  paid_at       TEXT NOT NULL
);

CREATE TABLE refunds (
  id            INTEGER PRIMARY KEY,
  payment_id    INTEGER NOT NULL REFERENCES payments(id),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0),
  reason        TEXT,                     -- wrong item, not collected, refused service...
  created_at    TEXT NOT NULL
);

CREATE INDEX idx_orders_event_time ON orders(event_id, created_at);
CREATE INDEX idx_order_items_order ON order_items(order_id);
CREATE INDEX idx_payments_order    ON payments(order_id);

-- Order totals are always computed from line items, so they can never drift.
CREATE VIEW order_totals AS
SELECT o.id AS order_id, o.event_id, o.bar_id, o.order_no, o.channel, o.status, o.created_at,
       COALESCE(SUM(oi.unit_price_cents * oi.qty), 0) AS total_cents
FROM orders o LEFT JOIN order_items oi ON oi.order_id = o.id
GROUP BY o.id;

-- Net sales per order: paid money minus refunds (failed payments excluded).
CREATE VIEW order_net AS
SELECT p.order_id,
       SUM(CASE WHEN p.status IN ('paid','refunded','partially_refunded') THEN p.amount_cents ELSE 0 END)
         - COALESCE((SELECT SUM(r.amount_cents) FROM refunds r JOIN payments p2 ON p2.id = r.payment_id
                     WHERE p2.order_id = p.order_id), 0) AS net_cents
FROM payments p GROUP BY p.order_id;

CREATE VIEW sales_by_event AS
SELECT e.id AS event_id, e.name AS event, e.event_date,
       COUNT(DISTINCT n.order_id) AS paid_orders,
       SUM(n.net_cents) AS net_sales_cents,
       ROUND(SUM(n.net_cents) * e.revenue_share_pct / 100.0) AS your_share_cents
FROM order_net n JOIN orders o ON o.id = n.order_id JOIN events e ON e.id = o.event_id
WHERE n.net_cents > 0 GROUP BY e.id;

CREATE VIEW sales_by_hour AS
SELECT o.event_id, substr(o.created_at, 1, 13) || ':00' AS hour,
       COUNT(*) AS orders, SUM(n.net_cents) AS net_sales_cents
FROM order_net n JOIN orders o ON o.id = n.order_id
WHERE n.net_cents > 0 GROUP BY o.event_id, substr(o.created_at, 1, 13);

CREATE VIEW top_items AS
SELECT o.event_id, oi.item_name, SUM(oi.qty) AS units_sold,
       SUM(oi.qty * oi.unit_price_cents) AS gross_cents
FROM order_items oi JOIN orders o ON o.id = oi.order_id
WHERE o.status <> 'cancelled' GROUP BY o.event_id, oi.item_name;

CREATE VIEW payment_method_split AS
SELECT o.event_id, p.method, COUNT(*) AS payments, SUM(p.amount_cents) AS amount_cents
FROM payments p JOIN orders o ON o.id = p.order_id
WHERE p.status IN ('paid','refunded','partially_refunded') GROUP BY o.event_id, p.method;

-- Wait times in seconds: order placed -> ready, and ready -> collected.
CREATE VIEW wait_times AS
SELECT event_id, bar_id, order_no, created_at,
       CAST((julianday(ready_at) - julianday(created_at)) * 86400 AS INTEGER) AS secs_to_ready,
       CAST((julianday(collected_at) - julianday(ready_at)) * 86400 AS INTEGER) AS secs_to_collect
FROM orders WHERE ready_at IS NOT NULL;

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
INSERT INTO settings VALUES ('paused','0');
