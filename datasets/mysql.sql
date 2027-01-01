-- A small shop, for trying out MySQL and MariaDB data sources by hand. The other files have the same one for their
-- databases.
SET NAMES utf8mb4;
-- Each of the two only runs its own one.
/*!80000 SET SESSION cte_max_recursion_depth = 5000 */;
/*M! SET SESSION max_recursive_iterations = 5000 */;
SET SESSION time_zone = '+00:00';

CREATE TABLE customers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  country CHAR(2) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE products (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sku VARCHAR(20) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  category ENUM ('books', 'garden', 'kitchen', 'toys') NOT NULL,
  price DECIMAL(10, 2) NOT NULL CHECK (price >= 0),
  stock INT NOT NULL DEFAULT 0,
  labels SET ('new', 'sale', 'last one') NOT NULL DEFAULT '',
  attributes JSON NOT NULL,
  updated_at DATETIME(3),
  FULLTEXT KEY product_search (name)
);

CREATE TABLE orders (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  customer_id INT UNSIGNED NOT NULL,
  status ENUM ('pending', 'paid', 'shipped', 'cancelled') NOT NULL,
  note TEXT,
  ordered_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY orders_by_customer (customer_id, ordered_at),
  CONSTRAINT order_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
);

CREATE TABLE order_items (
  order_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL CHECK (quantity > 0),
  price DECIMAL(10, 2) NOT NULL,
  total DECIMAL(12, 2) AS (quantity * price) STORED,
  PRIMARY KEY (order_id, product_id),
  CONSTRAINT item_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
  CONSTRAINT item_product FOREIGN KEY (product_id) REFERENCES products (id)
);

CREATE TABLE price_changes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  old_price DECIMAL(10, 2) NOT NULL,
  new_price DECIMAL(10, 2) NOT NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT change_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
);

-- More rows than a query shows.
CREATE TABLE events (
  id BIGINT UNSIGNED PRIMARY KEY,
  customer_id INT UNSIGNED,
  kind VARCHAR(20) NOT NULL,
  payload JSON NOT NULL,
  created_at DATETIME NOT NULL,
  KEY events_by_kind (kind, created_at),
  CONSTRAINT event_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
);

-- One row for each value that could show in a wrong way.
CREATE TABLE sample_values (
  id INT PRIMARY KEY,
  label VARCHAR(100) NOT NULL,
  a_text LONGTEXT,
  a_bigint BIGINT,
  an_unsigned_bigint BIGINT UNSIGNED,
  a_decimal DECIMAL(65, 30),
  a_double DOUBLE,
  a_blob BLOB
);

-- One column for each of the types that the other tables do not have.
CREATE TABLE sample_types (
  id BINARY(16) PRIMARY KEY,
  a_date DATE,
  a_time TIME(3),
  a_datetime DATETIME(6),
  a_year YEAR,
  a_tinyint TINYINT,
  a_zerofill INT(8) UNSIGNED ZEROFILL,
  a_bit BIT(12),
  a_float FLOAT,
  a_varbinary VARBINARY(64),
  a_binary_collation VARCHAR(50) COLLATE utf8mb4_bin,
  a_latin1 VARCHAR(50) CHARACTER SET latin1,
  a_point POINT
);

CREATE TABLE empty_table (id INT PRIMARY KEY, name VARCHAR(50));

-- Names that only work in quotes.
CREATE TABLE `Order Notes` (
  `id` INT PRIMARY KEY,
  `select` TEXT,
  `With Space` TEXT,
  `with ``quotes``` TEXT,
  `größe` TEXT
);

INSERT INTO customers
WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
SELECT
  i,
  CONCAT(
    ELT(i % 10 + 1, 'Ada', 'Björn', 'Chloé', 'Dmitri', 'Emeka', 'Fatima', 'Giulia', 'Hiroshi', 'İpek', 'João'),
    ' ',
    ELT(i % 7 + 1, 'Andersen', 'Brown', 'Castillo', 'Dubois', 'Eze', 'Fischer', 'García')
  ),
  CONCAT('customer', i, '@example.com'),
  ELT(i % 8 + 1, 'AU', 'BR', 'DE', 'FR', 'IN', 'JP', 'NG', 'US'),
  i % 9 <> 0,
  TIMESTAMP '2025-01-01 00:00:00' + INTERVAL i * 37 HOUR
FROM n;

INSERT INTO products (id, sku, name, category, price, stock, labels, attributes)
WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60)
SELECT
  i,
  CONCAT('SKU-', LPAD(i, 4, '0')),
  CONCAT(
    ELT(i % 5 + 1, 'Small', 'Large', 'Blue', 'Wooden', 'Folding'),
    ' ',
    ELT(i % 12 + 1, 'Atlas', 'Lantern', 'Teapot', 'Puzzle', 'Notebook', 'Trowel', 'Whisk', 'Kite', 'Planter', 'Mug',
      'Robot', 'Cookbook')
  ),
  ELT(i % 4 + 1, 'books', 'garden', 'kitchen', 'toys'),
  (i * 731 % 9000 + 99) / 100,
  i * 17 % 120,
  MAKE_SET(i % 8, 'new', 'sale', 'last one'),
  JSON_OBJECT('weight', i * 50, 'tags', JSON_ARRAY(CONCAT('tag', i % 3), CONCAT('tag', i % 5)), 'fragile', i % 2 = 1)
FROM n;

INSERT INTO orders
WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 800)
SELECT
  i,
  i * 7 % 200 + 1,
  ELT(i % 5 + 1, 'pending', 'paid', 'shipped', 'shipped', 'cancelled'),
  IF(i % 10 = 0, 'Leave it at the door', NULL),
  TIMESTAMP '2026-01-01 00:00:00' + INTERVAL i * 11 HOUR
FROM n;

INSERT INTO order_items (order_id, product_id, quantity, price)
WITH RECURSIVE n (i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 2)
SELECT orders.id, products.id, (orders.id + n.i) % 4 + 1, products.price
FROM orders JOIN n ON n.i <= orders.id % 3 JOIN products ON products.id = (orders.id * 13 + n.i * 7) % 60 + 1;

INSERT INTO events
WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
SELECT
  i,
  IF(i % 6 = 0, NULL, i % 200 + 1),
  ELT(i % 4 + 1, 'view', 'search', 'cart', 'checkout'),
  JSON_OBJECT('page', CONCAT('/products/', i % 60 + 1), 'duration', i * 97 % 3000),
  TIMESTAMP '2026-06-01 00:00:00' + INTERVAL i * 5 MINUTE
FROM n;

INSERT INTO sample_values (id, label, a_text, a_bigint, an_unsigned_bigint, a_decimal, a_double, a_blob) VALUES
  (1, 'only nulls', NULL, NULL, NULL, NULL, NULL, NULL),
  (2, 'empty and zero', '', 0, 0, 0, 0, ''),
  (3, 'largest', 'z', 9223372036854775807, 18446744073709551615, 99999999999999999999999999999999999.999999999999999999999999999999, 1.7976931348623157e308, x'ffffffff'),
  (4, 'smallest', 'a', -9223372036854775808, 0, -99999999999999999999999999999999999.999999999999999999999999999999, -1.7976931348623157e308, x'00000000'),
  (5, 'fractions', '0.1 + 0.2', 1, 1, 0.3, 0.30000000000000004, NULL),
  (6, 'line breaks and tabs', 'one\ntwo\r\nthree\ttab', NULL, NULL, NULL, NULL, NULL),
  (7, 'spaces', '  two before, two after  ', NULL, NULL, NULL, NULL, NULL),
  (8, 'emoji and accents', '👩‍👩‍👧 🇳🇿 naïve café', NULL, NULL, NULL, NULL, NULL),
  (9, 'right to left', 'שלום עולם مرحبا', NULL, NULL, NULL, NULL, NULL),
  (10, 'wide characters', '日本語のテキスト', NULL, NULL, NULL, NULL, NULL),
  (11, 'markup', '<b>not bold</b> &amp; <script>alert(1)</script>', NULL, NULL, NULL, NULL, NULL),
  (12, 'the word null', 'NULL', NULL, NULL, NULL, NULL, NULL),
  (13, 'long text', REPEAT('long text ', 2000), NULL, NULL, NULL, NULL, NULL),
  (14, 'one long word', REPEAT('x', 500), NULL, NULL, NULL, NULL, NULL),
  (15, 'long binary', NULL, NULL, NULL, NULL, NULL, REPEAT(x'00', 4096)),
  (16, 'text in a blob', NULL, NULL, NULL, NULL, NULL, 'only text');

INSERT INTO sample_types VALUES
  (
    x'018f4e7a000070008000000000000001', '2026-02-28', '23:59:59.500', '2026-02-28 23:59:59.123456', 2026, -128, 42,
    b'101100111000', 1.5, x'00ff10', 'Binary', 'café', ST_GeomFromText('POINT(1.5 -2)')
  ),
  (
    x'018f4e7a000070008000000000000002', '1000-01-01', '-838:59:59.000', '9999-12-31 23:59:59.999999', 1901, 127, 0,
    b'0', 1e-10, '', '', '', ST_GeomFromText('POINT(0 0)')
  );
INSERT INTO sample_types (id) VALUES (x'018f4e7a000070008000000000000003');

INSERT INTO `Order Notes` VALUES
  (1, 'a', 'b', 'c', 'd'),
  (2, NULL, 'it''s', '"quoted"', 'groß');

CREATE VIEW order_totals AS
SELECT orders.id, customers.name AS customer, orders.status, SUM(order_items.total) AS total, orders.ordered_at
FROM orders JOIN customers ON customers.id = orders.customer_id JOIN order_items ON order_items.order_id = orders.id
GROUP BY orders.id;

CREATE VIEW sales_by_category AS
SELECT products.category, SUM(order_items.quantity) AS quantity, SUM(order_items.total) AS total
FROM order_items JOIN products ON products.id = order_items.product_id
GROUP BY products.category;

CREATE FUNCTION customer_total(customer INT UNSIGNED) RETURNS DECIMAL(12, 2) READS SQL DATA
RETURN (SELECT COALESCE(SUM(total), 0) FROM order_items JOIN orders ON orders.id = order_id WHERE customer_id = customer);

DELIMITER //

-- It returns rows more than once.
CREATE PROCEDURE customer_report(customer INT UNSIGNED)
BEGIN
  SELECT * FROM customers WHERE id = customer;
  SELECT * FROM order_totals WHERE id IN (SELECT id FROM orders WHERE customer_id = customer);
END//

CREATE TRIGGER product_price_changed BEFORE UPDATE ON products FOR EACH ROW
BEGIN
  IF old.price <> new.price THEN
    INSERT INTO price_changes (product_id, old_price, new_price) VALUES (new.id, old.price, new.price);
    SET new.updated_at = NOW(3);
  END IF;
END//

DELIMITER ;

UPDATE products SET price = ROUND(price * 1.1, 2) WHERE id % 10 = 0;
