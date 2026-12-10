-- =============================================================================
-- CR JORNADA ENTREGAS — MIGRAÇÃO 0002
-- Web Push (VAPID + inscrições de dispositivos), webhook da Evolution API,
-- confirmação manual de distância pelo administrador e normalização de provedores
-- de mapas. Compatível com bancos novos e com bancos já existentes.
-- =============================================================================

-- 1. Novas colunas de configuração (mapas, WhatsApp, push)
ALTER TABLE api_configurations ADD COLUMN whatsapp_qr_payload TEXT DEFAULT '';
ALTER TABLE api_configurations ADD COLUMN whatsapp_webhook_token TEXT DEFAULT '';
ALTER TABLE api_configurations ADD COLUMN public_base_url TEXT DEFAULT '';
ALTER TABLE api_configurations ADD COLUMN vapid_public_key TEXT DEFAULT '';
ALTER TABLE api_configurations ADD COLUMN vapid_private_key TEXT DEFAULT '';
ALTER TABLE api_configurations ADD COLUMN vapid_subject TEXT DEFAULT 'mailto:admin@crjornadaentregas.app';
ALTER TABLE api_configurations ADD COLUMN push_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE api_configurations ADD COLUMN maps_provider_updated_at TEXT DEFAULT '';
ALTER TABLE api_configurations ADD COLUMN maintenance_alert_lead_km REAL NOT NULL DEFAULT 300;

-- 2. Normalização dos nomes de provedores de mapa
UPDATE api_configurations SET maps_provider = 'osrm' WHERE maps_provider IN ('OSRM_GRATUITO', 'osrm_only', 'osrm_gratuito');
UPDATE api_configurations SET maps_provider = 'openrouteservice' WHERE maps_provider IN ('openrouteservice_only', 'ORS');
UPDATE api_configurations SET maps_provider = 'manual_only' WHERE maps_provider IN ('offline_manual_only', 'OFFLINE_MANUAL');
UPDATE api_configurations SET maps_provider = 'openrouteservice_or_osrm' WHERE maps_provider IS NULL OR maps_provider = '';
-- Sem chave do OpenRouteService configurada, o padrão é OSRM (gratuito e com uso comercial permitido)
UPDATE api_configurations SET maps_provider = 'osrm'
 WHERE maps_provider = 'openrouteservice_or_osrm' AND (maps_api_key IS NULL OR maps_api_key = '');

-- 3. Web Push — inscrições de dispositivos (persistentes, por usuário)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'admin',
  pharmacy_id INTEGER,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT DEFAULT '',
  device_label TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  failure_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT DEFAULT '',
  last_success_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_push_subs_active ON push_subscriptions(is_active);

-- 4. Web Push — histórico de envios e falhas
CREATE TABLE IF NOT EXISTS push_delivery_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id INTEGER REFERENCES push_subscriptions(id) ON DELETE SET NULL,
  user_id INTEGER,
  notification_type TEXT NOT NULL DEFAULT 'NOVA_ENTREGA',
  delivery_id INTEGER,
  title TEXT DEFAULT '',
  body TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING', -- SENT | FAILED | EXPIRED
  http_status INTEGER,
  error_message TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_push_logs_created ON push_delivery_logs(created_at);

-- 5. Eventos recebidos da Evolution API (auditoria de webhook)
CREATE TABLE IF NOT EXISTS evolution_webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL DEFAULT 'UNKNOWN',
  instance_name TEXT DEFAULT '',
  payload_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6. Confirmação MANUAL de distância (exclusiva do administrador, auditada)
CREATE TABLE IF NOT EXISTS delivery_manual_distances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  previous_distance_meters REAL NOT NULL DEFAULT 0,
  new_distance_meters REAL NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  confirmed_by_user_id INTEGER,
  confirmed_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_manual_distance_delivery ON delivery_manual_distances(delivery_id);

-- 7. Controle de idempotência de requisições (duplo clique / retry de rede)
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  response_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at);

-- 8. Indicadores de cache de mapas por dia (monitoramento de cota gratuita)
CREATE TABLE IF NOT EXISTS maps_usage_daily (
  usage_date TEXT PRIMARY KEY,
  requests INTEGER NOT NULL DEFAULT 0,
  cache_hits INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 9. Ajustes de unicidade/índices auxiliares
CREATE INDEX IF NOT EXISTS idx_deliveries_created_pharmacy ON deliveries(pharmacy_id, created_at);
CREATE INDEX IF NOT EXISTS idx_queue_retry ON notification_queue(status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_users_pharmacy ON users(pharmacy_id);

-- 10. Colunas auxiliares da fila de notificações (aceite x entrega confirmada)
ALTER TABLE notification_queue ADD COLUMN last_attempt_at TEXT;
ALTER TABLE notification_queue ADD COLUMN provider_status TEXT DEFAULT '';

-- 11. Colunas de manutenção (previsão e alerta idempotente)
ALTER TABLE motorcycle_config ADD COLUMN alert_lead_km REAL NOT NULL DEFAULT 300;
ALTER TABLE motorcycle_config ADD COLUMN maintenance_whatsapp_alerts INTEGER NOT NULL DEFAULT 1;
