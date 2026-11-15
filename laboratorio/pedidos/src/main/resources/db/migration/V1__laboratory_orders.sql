CREATE SCHEMA IF NOT EXISTS orders;

CREATE TABLE orders.orders (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    status VARCHAR(16) NOT NULL CHECK (status = 'CREATED'),
    idempotency_key VARCHAR(128) NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    total_amount NUMERIC(16, 2) NOT NULL CHECK (total_amount >= 0),
    currency VARCHAR(3) NOT NULL CHECK (currency = 'USD'),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT uk_orders_user_idempotency_key UNIQUE (user_id, idempotency_key)
);

CREATE INDEX idx_orders_user_history ON orders.orders (user_id, created_at DESC, id DESC);

CREATE TABLE orders.order_items (
    id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES orders.orders (id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    product_id UUID NOT NULL,
    sku VARCHAR(64) NOT NULL,
    name VARCHAR(160) NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100),
    unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
    line_total NUMERIC(12, 2) NOT NULL CHECK (line_total >= 0),
    currency VARCHAR(3) NOT NULL CHECK (currency = 'USD'),
    CONSTRAINT uk_order_items_position UNIQUE (order_id, position)
);
