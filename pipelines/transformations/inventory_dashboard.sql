-- inventory_dashboard: stock position per category with low-stock flags.
-- Inputs: inventory_clean, products_clean
SELECT
    p.category,
    COUNT(*)                                            AS products,
    SUM(i.available_quantity)::BIGINT                   AS units_available,
    COUNT(*) FILTER (WHERE i.available_quantity < 10)   AS low_stock_products,
    ROUND(SUM(i.available_quantity * p.price), 2)       AS stock_value,
    MAX(i.updated_at)                                   AS last_updated_at
FROM inventory_clean i
JOIN products_clean p USING (product_id)
GROUP BY p.category
ORDER BY p.category
