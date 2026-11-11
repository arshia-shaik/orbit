-- executive_dashboard: top-line KPIs per business date consumed by the BI layer.
-- Inputs: revenue_mart
SELECT
    business_date,
    SUM(orders)::BIGINT                         AS orders,
    ROUND(SUM(booked_revenue), 2)               AS booked_revenue,
    ROUND(SUM(captured_revenue), 2)             AS captured_revenue,
    ROUND(SUM(captured_revenue) / NULLIF(SUM(booked_revenue), 0), 4) AS capture_rate,
    SUM(unpaid_orders)::BIGINT                  AS unpaid_orders
FROM revenue_mart
GROUP BY business_date
ORDER BY business_date
