CREATE TABLE IF NOT EXISTS private_settings (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0, group_id INTEGER REFERENCES pharmacies(id), pricing_json TEXT NOT NULL DEFAULT '{"mode":"BAND","fixed":4,"km_rate":3,"minimum":0,"max_km":4,"bands":[{"up_to":4,"price":4}],"extra_package":0,"max_packages":5,"medium_extra":0,"large_extra":0,"max_weight_kg":10}');
INSERT OR IGNORE INTO private_settings(id) VALUES(1);
CREATE TABLE IF NOT EXISTS private_clients (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, phone TEXT NOT NULL UNIQUE, approved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS private_quotes (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, details_json TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_private_quotes_user ON private_quotes(user_id,expires_at);
CREATE TABLE IF NOT EXISTS private_orders (delivery_id INTEGER PRIMARY KEY REFERENCES deliveries(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id), pickup_address TEXT NOT NULL, pickup_contact TEXT NOT NULL, pickup_phone TEXT NOT NULL, package_count INTEGER NOT NULL, package_size TEXT NOT NULL, weight_kg REAL NOT NULL, package_description TEXT NOT NULL, price_json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_private_orders_user ON private_orders(user_id,delivery_id);
CREATE TABLE IF NOT EXISTS private_registration_limits (bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at TEXT NOT NULL);
