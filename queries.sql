-- Useful reports. Replace :event_id with your event's id (the demo event is 1).
-- Total sales and your revenue share for each event
SELECT event, event_date, paid_orders, net_sales_cents/100.0 AS net_sales_rand, your_share_cents/100.0 AS your_share_rand FROM sales_by_event;
-- Sales per hour (find the rush)
SELECT hour, orders, net_sales_cents/100.0 AS rand FROM sales_by_hour WHERE event_id = :event_id ORDER BY hour;
-- Best sellers
SELECT item_name, units_sold, gross_cents/100.0 AS rand FROM top_items WHERE event_id = :event_id ORDER BY units_sold DESC;
-- Payment method split
SELECT method, payments, amount_cents/100.0 AS rand FROM payment_method_split WHERE event_id = :event_id;
-- Average wait for the pitch ("queue time dropped from X to Y")
SELECT ROUND(AVG(secs_to_ready)/60.0,1) AS avg_min_to_ready, ROUND(AVG(secs_to_collect)/60.0,1) AS avg_min_to_collect FROM wait_times WHERE event_id = :event_id;
-- Orders not collected
SELECT order_no, created_at FROM orders WHERE event_id = :event_id AND status = 'ready' AND collected_at IS NULL;
-- Failed payments
SELECT o.order_no, p.method, p.paid_at FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.status = 'failed';
-- Alcohol orders where ID was not recorded at collection
SELECT DISTINCT o.order_no FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN menu_items m ON m.id = oi.menu_item_id
WHERE m.has_alcohol = 1 AND o.status = 'collected' AND o.id_checked = 0;
