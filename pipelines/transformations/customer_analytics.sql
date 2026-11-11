-- customer_analytics: lifetime value and activity per customer.
-- Inputs: customers_clean, orders_clean
SELECT
    c.customer_id,
    c.region,
    c.customer_segment,
    c.signup_date,
    COUNT(o.order_id)                                           AS order_count,
    COALESCE(SUM(o.total_amount) FILTER (WHERE o.order_status <> 'cancelled'), 0)::DOUBLE
                                                                AS lifetime_value,
    MIN(o.order_timestamp)                                      AS first_order_at,
    MAX(o.order_timestamp)                                      AS last_order_at
FROM customers_clean c
LEFT JOIN orders_clean o USING (customer_id)
GROUP BY ALL
ORDER BY c.customer_id
