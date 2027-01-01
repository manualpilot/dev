-- A small shop, for trying out SQLite data sources by hand. The other files have the same one for their databases.
PRAGMA foreign_keys = ON;

BEGIN;

CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  country TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('books', 'garden', 'kitchen', 'toys')),
  price NUMERIC NOT NULL CHECK (price >= 0),
  stock INTEGER NOT NULL DEFAULT 0,
  attributes TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes)),
  updated_at TEXT
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers (id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'shipped', 'cancelled')),
  note TEXT,
  ordered_at TEXT NOT NULL
);

CREATE TABLE order_items (
  order_id INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products (id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  price NUMERIC NOT NULL,
  total NUMERIC GENERATED ALWAYS AS (quantity * price) STORED,
  PRIMARY KEY (order_id, product_id)
) WITHOUT ROWID;

CREATE TABLE price_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  old_price NUMERIC NOT NULL,
  new_price NUMERIC NOT NULL,
  changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- More rows than a query shows.
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER REFERENCES customers (id),
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- One row for each value that could show in a wrong way.
CREATE TABLE sample_values (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL,
  a_text TEXT,
  an_integer INTEGER,
  a_real REAL,
  a_blob BLOB
);

CREATE TABLE empty_table (id INTEGER PRIMARY KEY, name TEXT);

-- Names that only work in quotes.
CREATE TABLE "Order Notes" (
  "id" INTEGER PRIMARY KEY,
  "select" TEXT,
  "With Space" TEXT,
  "with ""quotes""" TEXT,
  "größe" TEXT
);

CREATE VIRTUAL TABLE product_search USING fts5 (name, category);

WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
INSERT INTO customers
SELECT
  i,
  json_extract('["Ada","Björn","Chloé","Dmitri","Emeka","Fatima","Giulia","Hiroshi","İpek","João"]', '$[' || (i % 10) || ']')
    || ' ' ||
    json_extract('["Andersen","Brown","Castillo","Dubois","Eze","Fischer","García"]', '$[' || (i % 7) || ']'),
  'customer' || i || '@example.com',
  json_extract('["AU","BR","DE","FR","IN","JP","NG","US"]', '$[' || (i % 8) || ']'),
  i % 9 <> 0,
  datetime('2025-01-01', '+' || (i * 37) || ' hours')
FROM n;

WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60)
INSERT INTO products (id, sku, name, category, price, stock, attributes)
SELECT
  i,
  printf('SKU-%04d', i),
  json_extract('["Small","Large","Blue","Wooden","Folding"]', '$[' || (i % 5) || ']')
    || ' ' ||
    json_extract('["Atlas","Lantern","Teapot","Puzzle","Notebook","Trowel","Whisk","Kite","Planter","Mug","Robot","Cookbook"]', '$[' || (i % 12) || ']'),
  json_extract('["books","garden","kitchen","toys"]', '$[' || (i % 4) || ']'),
  (i * 731 % 9000 + 99) / 100.0,
  i * 17 % 120,
  json_object('weight', i * 50, 'tags', json_array('tag' || (i % 3), 'tag' || (i % 5)), 'fragile', json(iif(i % 2, 'true', 'false')))
FROM n;

WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 800)
INSERT INTO orders
SELECT
  i,
  i * 7 % 200 + 1,
  json_extract('["pending","paid","shipped","shipped","cancelled"]', '$[' || (i % 5) || ']'),
  iif(i % 10 = 0, 'Leave it at the door', NULL),
  datetime('2026-01-01', '+' || (i * 11) || ' hours')
FROM n;

WITH RECURSIVE n (i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 2)
INSERT INTO order_items (order_id, product_id, quantity, price)
SELECT orders.id, products.id, (orders.id + n.i) % 4 + 1, products.price
FROM orders JOIN n ON n.i <= orders.id % 3 JOIN products ON products.id = (orders.id * 13 + n.i * 7) % 60 + 1;

WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
INSERT INTO events
SELECT
  i,
  iif(i % 6 = 0, NULL, i % 200 + 1),
  json_extract('["view","search","cart","checkout"]', '$[' || (i % 4) || ']'),
  json_object('page', '/products/' || (i % 60 + 1), 'duration', i * 97 % 3000),
  datetime('2026-06-01', '+' || (i * 5) || ' minutes')
FROM n;

INSERT INTO sample_values (id, label, a_text, an_integer, a_real, a_blob) VALUES
  (1, 'only nulls', NULL, NULL, NULL, NULL),
  (2, 'empty and zero', '', 0, 0.0, x''),
  (3, 'largest', 'z', 9223372036854775807, 1.7976931348623157e308, x'ffffffff'),
  (4, 'smallest', 'a', -9223372036854775808, -1.7976931348623157e308, x'00000000'),
  (5, 'infinity', NULL, NULL, 9e999, NULL),
  (6, 'fractions', '0.1 + 0.2', 1, 0.30000000000000004, NULL),
  (7, 'line breaks and tabs', 'one' || char(10) || 'two' || char(13, 10) || 'three' || char(9) || 'tab', NULL, NULL, NULL),
  (8, 'spaces', '  two before, two after  ', NULL, NULL, NULL),
  (9, 'emoji and accents', '👩‍👩‍👧 🇳🇿 naïve café', NULL, NULL, NULL),
  (10, 'right to left', 'שלום עולם مرحبا', NULL, NULL, NULL),
  (11, 'wide characters', '日本語のテキスト', NULL, NULL, NULL),
  (12, 'markup', '<b>not bold</b> &amp; <script>alert(1)</script>', NULL, NULL, NULL),
  (13, 'the word null', 'NULL', NULL, NULL, NULL),
  (14, 'long text', replace(printf('%.2000c', 'x'), 'x', 'long text '), NULL, NULL, NULL),
  (15, 'one long word', replace(printf('%.500c', 'x'), 'x', 'x'), NULL, NULL, NULL),
  (16, 'long binary', NULL, NULL, NULL, zeroblob(4096)),
  (17, 'another type than the column', NULL, 'text in an integer', 'text in a real', 'text in a blob');

INSERT INTO "Order Notes" VALUES
  (1, 'a', 'b', 'c', 'd'),
  (2, NULL, 'it''s', '"quoted"', 'groß');

INSERT INTO product_search SELECT name, category FROM products;

CREATE INDEX orders_by_customer ON orders (customer_id, ordered_at);
CREATE INDEX pending_orders ON orders (ordered_at) WHERE status = 'pending';
CREATE INDEX events_by_kind ON events (kind, created_at);

CREATE VIEW order_totals AS
SELECT orders.id, customers.name AS customer, orders.status, sum(order_items.total) AS total, orders.ordered_at
FROM orders JOIN customers ON customers.id = orders.customer_id JOIN order_items ON order_items.order_id = orders.id
GROUP BY orders.id;

CREATE VIEW sales_by_category AS
SELECT products.category, sum(order_items.quantity) AS quantity, sum(order_items.total) AS total
FROM order_items JOIN products ON products.id = order_items.product_id
GROUP BY products.category;

CREATE TRIGGER product_price_changed AFTER UPDATE OF price ON products WHEN old.price <> new.price
BEGIN
  INSERT INTO price_changes (product_id, old_price, new_price) VALUES (new.id, old.price, new.price);
  UPDATE products SET updated_at = CURRENT_TIMESTAMP WHERE id = new.id;
END;

UPDATE products SET price = round(price * 1.1, 2) WHERE id % 10 = 0;

COMMIT;
