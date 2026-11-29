CREATE SCHEMA IF NOT EXISTS products;

CREATE TABLE products.product_catalog (
    id UUID PRIMARY KEY,
    sku VARCHAR(64) NOT NULL,
    name VARCHAR(160) NOT NULL,
    description VARCHAR(1000) NOT NULL,
    unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
    currency VARCHAR(3) NOT NULL CHECK (currency = 'USD'),
    test_data BOOLEAN NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_product_catalog_sku UNIQUE (sku)
);

CREATE INDEX idx_product_catalog_active_sku_id
    ON products.product_catalog (active, sku, id);

INSERT INTO products.product_catalog
    (id, sku, name, description, unit_price, currency, test_data, active)
VALUES
    ('10000000-0000-4000-8000-000000000001', 'LAB-USB-C-001', 'Cable USB-C de laboratorio',
     'Producto de muestra para las pruebas del laboratorio distribuido.', 8.50, 'USD', TRUE, TRUE),
    ('10000000-0000-4000-8000-000000000002', 'LAB-ADAPTER-002', 'Adaptador de prueba',
     'Producto de muestra identificado explícitamente como dato de prueba.', 12.00, 'USD', TRUE, TRUE),
    ('10000000-0000-4000-8000-000000000003', 'LAB-KEYBOARD-003', 'Teclado de laboratorio',
     'Producto de muestra para validar consultas paginadas del catálogo.', 24.95, 'USD', TRUE, TRUE),
    ('10000000-0000-4000-8000-000000000004', 'LAB-MOUSE-004', 'Mouse de laboratorio',
     'Producto de muestra para pruebas de integración de pedidos.', 15.75, 'USD', TRUE, TRUE);
