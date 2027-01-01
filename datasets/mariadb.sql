-- What only MariaDB has. This runs after mysql.sql, which has all the rest.
CREATE SEQUENCE invoice_numbers START WITH 1000 INCREMENT BY 10;

CREATE TABLE invoices (
  id UUID PRIMARY KEY DEFAULT UUID(),
  number BIGINT NOT NULL DEFAULT NEXT VALUE FOR invoice_numbers,
  order_id INT UNSIGNED NOT NULL,
  an_inet4 INET4,
  an_inet6 INET6,
  CONSTRAINT invoice_order FOREIGN KEY (order_id) REFERENCES orders (id)
);

INSERT INTO invoices (order_id, an_inet4, an_inet6) VALUES
  (1, '192.168.0.1', '2001:db8::1'),
  (2, '0.0.0.0', '::'),
  (3, NULL, NULL);

-- It keeps the rows from before every change.
CREATE TABLE stock_levels (
  product_id INT UNSIGNED PRIMARY KEY,
  stock INT NOT NULL
) WITH SYSTEM VERSIONING;

INSERT INTO stock_levels SELECT id, stock FROM products;
UPDATE stock_levels SET stock = stock + 5 WHERE product_id <= 10;
