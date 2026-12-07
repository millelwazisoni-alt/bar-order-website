
-- Millennium Festival reporting queries
-- Replace :event_id with your event ID.

-- 1. Total sales and revenue share
SELECT
  event,
  event_date,
  paid_orders,
  net_sales_cents / 100.0 AS net_sales_rand,
  your_share_cents / 100.0 AS your_share_rand
FROM sales_by_event;

-- 2. Sales per hour
SELECT
  hour,
  orders,
  net_sales_cents / 100.0 AS rand
FROM sales_by_hour
WHERE event_id = :event_id
ORDER BY hour;

-- 3. Best-selling refreshments
SELECT
  item_name,
  units_sold,
  gross_cents / 100.0 AS rand
FROM top_items
WHERE event_id = :event_id
ORDER BY units_sold DESC;

-- 4. Payment method split
SELECT
  method,
  payments,
  amount_cents / 100.0 AS rand
FROM payment_method_split
WHERE event_id = :event_id;

-- 5. Average preparation and collection times
SELECT
  ROUND(AVG(secs_to_ready) / 60.0, 1) AS avg_min_to_ready,
  ROUND(AVG(secs_to_collect) / 60.0, 1) AS avg_min_to_collect
FROM wait_times
WHERE event_id = :event_id;

-- 6. Orders not collected
SELECT
  order_no,
  created_at
FROM orders
WHERE event_id = :event_id
  AND status = 'ready'
  AND collected_at IS NULL;

-- 7. Failed payments
SELECT
  o.order_no,
  p.method,
  p.paid_at
FROM payments p
JOIN orders o ON o.id = p.order_id
WHERE p.status = 'failed';
