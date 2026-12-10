-- Estrutura de entregadores e ofertas. Aplicar somente após backup e revisão.
CREATE TABLE IF NOT EXISTS couriers (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 whatsapp TEXT NOT NULL DEFAULT '',
 available INTEGER NOT NULL DEFAULT 0 CHECK(available IN (0,1)),
 pay_mode TEXT NOT NULL DEFAULT 'FIXED' CHECK(pay_mode IN ('FIXED','PER_KM','MONTHLY')),
 pay_rate REAL NOT NULL DEFAULT 0 CHECK(pay_rate>=0),
 push_enabled INTEGER NOT NULL DEFAULT 1,
 whatsapp_enabled INTEGER NOT NULL DEFAULT 1,
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE deliveries ADD COLUMN courier_user_id INTEGER REFERENCES users(id);
ALTER TABLE deliveries ADD COLUMN courier_pay REAL NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_deliveries_courier ON deliveries(courier_user_id,status);
CREATE TABLE IF NOT EXISTS courier_settings (
 id INTEGER PRIMARY KEY CHECK(id=1),
 mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK(mode IN ('MANUAL','AUTO','FREE')),
 whatsapp_delay_seconds INTEGER NOT NULL DEFAULT 30 CHECK(whatsapp_delay_seconds BETWEEN 0 AND 3600),
 offer_timeout_seconds INTEGER NOT NULL DEFAULT 180 CHECK(offer_timeout_seconds BETWEEN 30 AND 3600)
);
INSERT OR IGNORE INTO courier_settings(id) VALUES(1);
CREATE TABLE IF NOT EXISTS courier_offers (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
 courier_user_id INTEGER NOT NULL REFERENCES couriers(user_id),
 state TEXT NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','ACCEPTED','CLOSED','EXPIRED')),
 push_state TEXT NOT NULL DEFAULT 'PENDING',
 whatsapp_state TEXT NOT NULL DEFAULT 'PENDING',
 whatsapp_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 UNIQUE(delivery_id,courier_user_id)
);
CREATE INDEX IF NOT EXISTS idx_courier_offers_state ON courier_offers(state,whatsapp_at,expires_at);
