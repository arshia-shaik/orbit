-- revenue_mart: daily revenue by product category, reconciled against captured payments.
-- Inputs: orders_clean, payments_clean, products_clean
WITH order_lines AS (
    SELECT
        CAST(o.order_timestamp AS DATE)   AS business_date,
        p.category,
        o.order_id,
        o.total_amount,
        o.order_status
    FROM orders_clean o
    JOIN products_clean p USING (product_id)
),
captured AS (
    SELECT order_id, SUM(amount) AS captured_amount
    FROM payments_clean
    WHERE payment_status = 'captured'
    GROUP BY order_id
)
SELECT
    business_date,
    category,
    COUNT(*)                                                       AS orders,
    SUM(total_amount) FILTER (WHERE order_status <> 'cancelled')::DOUBLE AS booked_revenue,
    COALESCE(SUM(c.captured_amount), 0)::DOUBLE                    AS captured_revenue,
    COUNT(*) FILTER (WHERE c.order_id IS NULL)                     AS unpaid_orders
FROM order_lines
LEFT JOIN captured c USING (order_id)
GROUP BY ALL
ORDER BY business_date, category
