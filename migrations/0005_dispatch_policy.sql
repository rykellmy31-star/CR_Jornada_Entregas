CREATE TABLE IF NOT EXISTS courier_dispatch_policy (id INTEGER PRIMARY KEY CHECK(id=1), sound_seconds INTEGER NOT NULL DEFAULT 30, push_seconds INTEGER NOT NULL DEFAULT 120, boost_after_minutes INTEGER NOT NULL DEFAULT 10, suggested_bonus REAL NOT NULL DEFAULT 0.5, custom_bonus INTEGER NOT NULL DEFAULT 1);
INSERT OR IGNORE INTO courier_dispatch_policy(id) VALUES(1);
CREATE TABLE IF NOT EXISTS courier_offer_reminders (offer_id INTEGER PRIMARY KEY REFERENCES courier_offers(id) ON DELETE CASCADE,last_attempt TEXT NOT NULL);
