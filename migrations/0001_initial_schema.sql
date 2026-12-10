-- =============================================================================
-- CR JORNADA ENTREGAS — ESTRUTURA COMPLETA DO BANCO DE DADOS (Cloudflare D1 / SQLite)
-- Migração Inicial: 0001_initial_schema.sql
-- =============================================================================

PRAGMA foreign_keys = ON;

-- 1. FARMÁCIAS (Multiempresa com isolamento de dados)
CREATE TABLE IF NOT EXISTS pharmacies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trade_name TEXT NOT NULL,
  legal_name TEXT DEFAULT '',
  document TEXT DEFAULT '',
  logo_url TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  whatsapp TEXT DEFAULT '',
  street TEXT NOT NULL DEFAULT '',
  address_number TEXT DEFAULT '',
  neighborhood TEXT DEFAULT '',
  complement TEXT DEFAULT '',
  reference_point TEXT DEFAULT '',
  city TEXT NOT NULL DEFAULT 'Itanhém',
  state TEXT NOT NULL DEFAULT 'BA',
  postal_code TEXT DEFAULT '45970-000',
  latitude REAL NOT NULL DEFAULT -17.1653,
  longitude REAL NOT NULL DEFAULT -40.3306,
  is_active INTEGER NOT NULL DEFAULT 1,
  -- Modalidade de cobrança: MONTHLY | FIXED_PER_DELIVERY | PER_KM
  billing_mode TEXT NOT NULL DEFAULT 'PER_KM',
  monthly_fee REAL NOT NULL DEFAULT 0,
  fixed_delivery_fee REAL NOT NULL DEFAULT 0,
  km_rate REAL NOT NULL DEFAULT 3.00,
  min_delivery_fee REAL NOT NULL DEFAULT 0,
  additional_fee REAL NOT NULL DEFAULT 0,
  round_trip INTEGER NOT NULL DEFAULT 0,
  -- Contrato e vencimento
  contract_start_date TEXT DEFAULT '',
  due_day INTEGER NOT NULL DEFAULT 10,
  billing_cycle TEXT NOT NULL DEFAULT 'MENSAL', -- DIARIA | SEMANAL | QUINZENAL | MENSAL
  payment_method TEXT NOT NULL DEFAULT 'PIX',
  contract_notes TEXT DEFAULT '',
  contract_status TEXT NOT NULL DEFAULT 'ATIVO', -- ATIVO | SUSPENSO | ENCERRADO | PENDENTE
  -- Rateio de custos para rentabilidade
  cost_allocation_mode TEXT NOT NULL DEFAULT 'PROPORCIONAL_KM_COBRADO',
  direct_allocated_cost REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. ADMINISTRADORES E USUÁRIOS DAS FARMÁCIAS
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'pharmacy')),
  pharmacy_id INTEGER REFERENCES pharmacies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  email TEXT DEFAULT '',
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  permissions_json TEXT NOT NULL DEFAULT '{"can_request_delivery":true,"can_cancel_pending":true,"can_edit_pending":true,"can_view_history":true,"can_view_financial":true}',
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_pharmacy ON users(pharmacy_id);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

-- 3. SESSÕES SEGURAS
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  pharmacy_id INTEGER,
  ip_address TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);

-- 4. PROTEÇÃO CONTRA TENTATIVAS EXCESSIVAS DE LOGIN
CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identifier TEXT NOT NULL UNIQUE,
  ip_address TEXT DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_attempt_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 5. CONTRATOS E HISTÓRICO DE ALTERAÇÕES CONTRATUAIS
CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  billing_mode TEXT NOT NULL,
  monthly_fee REAL NOT NULL DEFAULT 0,
  fixed_delivery_fee REAL NOT NULL DEFAULT 0,
  km_rate REAL NOT NULL DEFAULT 0,
  min_delivery_fee REAL NOT NULL DEFAULT 0,
  additional_fee REAL NOT NULL DEFAULT 0,
  round_trip INTEGER NOT NULL DEFAULT 0,
  start_date TEXT NOT NULL DEFAULT '',
  due_day INTEGER NOT NULL DEFAULT 10,
  billing_cycle TEXT NOT NULL DEFAULT 'MENSAL',
  payment_method TEXT NOT NULL DEFAULT 'PIX',
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ATIVO',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contract_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  changed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  changed_by_name TEXT DEFAULT '',
  previous_data_json TEXT NOT NULL DEFAULT '{}',
  new_data_json TEXT NOT NULL DEFAULT '{}',
  change_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6. HISTÓRICO DE TARIFAS
CREATE TABLE IF NOT EXISTS tariffs_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  billing_mode TEXT NOT NULL,
  monthly_fee REAL NOT NULL DEFAULT 0,
  fixed_delivery_fee REAL NOT NULL DEFAULT 0,
  km_rate REAL NOT NULL DEFAULT 0,
  min_delivery_fee REAL NOT NULL DEFAULT 0,
  additional_fee REAL NOT NULL DEFAULT 0,
  round_trip INTEGER NOT NULL DEFAULT 0,
  changed_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 7. FECHAMENTOS FINANCEIROS POR FARMÁCIA
CREATE TABLE IF NOT EXISTS financial_closings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  closing_code TEXT NOT NULL UNIQUE,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  billing_mode TEXT NOT NULL,
  billing_cycle TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  completed_deliveries_count INTEGER NOT NULL DEFAULT 0,
  cancelled_deliveries_count INTEGER NOT NULL DEFAULT 0,
  total_distance_km REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  amount_paid REAL NOT NULL DEFAULT 0,
  balance_due REAL NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDENTE', -- PENDENTE | PARCIAL | PAGO | ATRASADO
  notes TEXT DEFAULT '',
  whatsapp_sent_at TEXT,
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_closings_pharmacy ON financial_closings(pharmacy_id);

-- 8. PAGAMENTOS DE FECHAMENTOS FINANCEIROS
CREATE TABLE IF NOT EXISTS closing_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  closing_id INTEGER NOT NULL REFERENCES financial_closings(id) ON DELETE CASCADE,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  amount REAL NOT NULL,
  payment_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'PIX',
  notes TEXT DEFAULT '',
  recorded_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 9. ENTREGAS
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL UNIQUE,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  requested_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  requested_by_name TEXT NOT NULL DEFAULT '',
  -- Dados do cliente (LGPD: apenas o estritamente necessário para entrega, sem medicamentos)
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  street TEXT NOT NULL,
  address_number TEXT NOT NULL DEFAULT 'S/N',
  neighborhood TEXT NOT NULL DEFAULT '',
  complement TEXT DEFAULT '',
  reference_point TEXT DEFAULT '',
  city TEXT NOT NULL DEFAULT 'Itanhém',
  state TEXT NOT NULL DEFAULT 'BA',
  -- Coordenadas e rota
  origin_lat REAL NOT NULL,
  origin_lng REAL NOT NULL,
  dest_lat REAL NOT NULL,
  dest_lng REAL NOT NULL,
  route_geometry_json TEXT DEFAULT '[]',
  return_route_geometry_json TEXT DEFAULT '[]',
  estimated_duration_minutes REAL NOT NULL DEFAULT 0,
  routing_provider TEXT NOT NULL DEFAULT 'osrm_street',
  is_manual_distance INTEGER NOT NULL DEFAULT 0,
  manual_distance_reason TEXT DEFAULT '',
  -- Valores da mercadoria (separados da receita de entrega!)
  merchandise_value REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'JA_PAGO', -- DINHEIRO | PIX | CARTAO_CREDITO | CARTAO_DEBITO | JA_PAGO
  change_needed REAL NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  -- Regras de cálculo congeladas no momento da entrega (Seção 8)
  billing_mode TEXT NOT NULL, -- MONTHLY | FIXED_PER_DELIVERY | PER_KM
  round_trip INTEGER NOT NULL DEFAULT 0,
  outbound_distance_meters REAL NOT NULL DEFAULT 0,
  return_distance_meters REAL NOT NULL DEFAULT 0,
  calculated_distance_meters REAL NOT NULL DEFAULT 0,
  calculated_distance_km REAL NOT NULL DEFAULT 0,
  billed_distance_meters REAL NOT NULL DEFAULT 0,
  billed_distance_km REAL NOT NULL DEFAULT 0,
  applied_rate REAL NOT NULL DEFAULT 0,
  additional_fee REAL NOT NULL DEFAULT 0,
  minimum_fee REAL NOT NULL DEFAULT 0,
  final_delivery_fee REAL NOT NULL DEFAULT 0,
  is_included_in_monthly INTEGER NOT NULL DEFAULT 0,
  -- Status da entrega (Seção 9)
  status TEXT NOT NULL DEFAULT 'AGUARDANDO_ATENDIMENTO' CHECK (
    status IN (
      'AGUARDANDO_ATENDIMENTO',
      'ENTREGA_ACEITA',
      'PEDIDO_COLETADO',
      'SAIU_PARA_ENTREGA',
      'ENTREGUE',
      'CANCELADA'
    )
  ),
  cancel_reason TEXT DEFAULT '',
  cancelled_by_user_id INTEGER,
  accepted_at TEXT,
  collected_at TEXT,
  out_for_delivery_at TEXT,
  delivered_at TEXT,
  cancelled_at TEXT,
  closing_id INTEGER REFERENCES financial_closings(id) ON DELETE SET NULL,
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_deliveries_pharmacy ON deliveries(pharmacy_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_status ON deliveries(status);
CREATE INDEX IF NOT EXISTS idx_deliveries_created ON deliveries(created_at);
CREATE INDEX IF NOT EXISTS idx_deliveries_closing ON deliveries(closing_id);

-- 10. HISTÓRICO DE STATUS E ALTERAÇÕES DE ENTREGAS
CREATE TABLE IF NOT EXISTS delivery_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  previous_status TEXT DEFAULT '',
  new_status TEXT NOT NULL,
  changed_by_user_id INTEGER,
  changed_by_name TEXT NOT NULL DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_delivery_history_delivery ON delivery_status_history(delivery_id);

-- 11. CONFIGURAÇÕES DA MOTOCICLETA (Seção 13 & 14)
CREATE TABLE IF NOT EXISTS motorcycle_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  model TEXT NOT NULL DEFAULT 'Honda XRE 190',
  license_plate TEXT DEFAULT '',
  fuel_type TEXT NOT NULL DEFAULT 'Gasolina',
  fuel_price_per_liter REAL NOT NULL DEFAULT 7.09,
  avg_consumption_kml REAL NOT NULL DEFAULT 26.0,
  avg_daily_km REAL NOT NULL DEFAULT 60.0,
  current_odometer_km REAL NOT NULL DEFAULT 15000.0,
  work_days_per_week INTEGER NOT NULL DEFAULT 6,
  work_days_json TEXT NOT NULL DEFAULT '["SEG","TER","QUA","QUI","SEX","SAB"]',
  oil_price_per_liter REAL NOT NULL DEFAULT 42.00,
  oil_liters_per_change REAL NOT NULL DEFAULT 1.0,
  oil_labor_cost REAL NOT NULL DEFAULT 15.00,
  oil_total_cost REAL NOT NULL DEFAULT 57.00,
  oil_change_interval_km REAL NOT NULL DEFAULT 1000.0,
  last_oil_change_km REAL NOT NULL DEFAULT 14200.0,
  front_tire_cost REAL NOT NULL DEFAULT 320.00,
  front_tire_lifespan_km REAL NOT NULL DEFAULT 18000.0,
  last_front_tire_change_km REAL NOT NULL DEFAULT 5000.0,
  rear_tire_cost REAL NOT NULL DEFAULT 390.00,
  rear_tire_lifespan_km REAL NOT NULL DEFAULT 14000.0,
  last_rear_tire_change_km REAL NOT NULL DEFAULT 5000.0,
  drivetrain_cost REAL NOT NULL DEFAULT 260.00,
  drivetrain_lifespan_km REAL NOT NULL DEFAULT 20000.0,
  last_drivetrain_change_km REAL NOT NULL DEFAULT 2000.0,
  other_maintenance_cost REAL NOT NULL DEFAULT 100.00,
  other_maintenance_interval_km REAL NOT NULL DEFAULT 10000.0,
  maintenance_alert_km_before REAL NOT NULL DEFAULT 100.0,
  last_alert_sent_for_cycle_km REAL NOT NULL DEFAULT 0,
  whatsapp_alerts_enabled INTEGER NOT NULL DEFAULT 1,
  cost_allocation_criterion TEXT NOT NULL DEFAULT 'PROPORCIONAL_KM_COBRADO',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 12. REGISTROS DIÁRIOS DE QUILOMETRAGEM E ABASTECIMENTO
CREATE TABLE IF NOT EXISTS odometer_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  log_date TEXT NOT NULL,
  initial_km REAL NOT NULL DEFAULT 0,
  final_km REAL NOT NULL DEFAULT 0,
  distance_km REAL NOT NULL DEFAULT 0,
  liters_fueled REAL NOT NULL DEFAULT 0,
  fuel_cost REAL NOT NULL DEFAULT 0,
  fuel_price_per_liter REAL NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fuel_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  log_date TEXT NOT NULL,
  odometer_km REAL NOT NULL DEFAULT 0,
  liters REAL NOT NULL DEFAULT 0,
  total_cost REAL NOT NULL DEFAULT 0,
  price_per_liter REAL NOT NULL DEFAULT 0,
  fuel_type TEXT NOT NULL DEFAULT 'Gasolina',
  notes TEXT DEFAULT '',
  financial_expense_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 13. MANUTENÇÕES (Seção 15)
CREATE TABLE IF NOT EXISTS maintenance_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  maintenance_type TEXT NOT NULL DEFAULT 'TROCA_OLEO', -- TROCA_OLEO | PNEU_DIANTEIRO | PNEU_TRASEIRO | KIT_RELACAO | OUTRA
  maintenance_date TEXT NOT NULL,
  odometer_km REAL NOT NULL,
  next_due_km REAL NOT NULL DEFAULT 0,
  oil_unit_price REAL NOT NULL DEFAULT 0,
  oil_liters REAL NOT NULL DEFAULT 0,
  parts_cost REAL NOT NULL DEFAULT 0,
  labor_cost REAL NOT NULL DEFAULT 0,
  total_cost REAL NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  financial_expense_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 14. RECEITAS E DESPESAS FINANCEIRAS (Seção 16)
CREATE TABLE IF NOT EXISTS financial_revenues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pharmacy_id INTEGER REFERENCES pharmacies(id) ON DELETE SET NULL,
  closing_id INTEGER REFERENCES financial_closings(id) ON DELETE SET NULL,
  delivery_id INTEGER REFERENCES deliveries(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'POR_ENTREGA', -- CONTRATO_MENSAL | POR_ENTREGA | POR_KM | RECEBIMENTO | OUTRA_RECEITA
  description TEXT NOT NULL,
  contracted_amount REAL NOT NULL DEFAULT 0,
  billed_amount REAL NOT NULL DEFAULT 0,
  received_amount REAL NOT NULL DEFAULT 0,
  pending_amount REAL NOT NULL DEFAULT 0,
  competence_date TEXT NOT NULL,
  due_date TEXT DEFAULT '',
  received_date TEXT DEFAULT '',
  payment_method TEXT DEFAULT 'PIX',
  status TEXT NOT NULL DEFAULT 'PENDENTE', -- PENDENTE | PARCIAL | RECEBIDO | CANCELADO
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS financial_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pharmacy_id INTEGER REFERENCES pharmacies(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'COMBUSTIVEL', -- COMBUSTIVEL | OLEO | PNEUS | RELACAO | MANUTENCAO | INTERNET | OUTRAS
  description TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  expense_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'PIX',
  status TEXT NOT NULL DEFAULT 'PAGO', -- PAGO | PENDENTE
  reference_type TEXT DEFAULT '',
  reference_id INTEGER,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 15. CONFIGURAÇÕES DAS APIS E DO SISTEMA (Seções 6, 10, 11, 12)
CREATE TABLE IF NOT EXISTS api_configurations (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- Mapas e Rotas
  maps_provider TEXT NOT NULL DEFAULT 'openrouteservice_or_osrm',
  maps_api_key TEXT DEFAULT '',
  maps_base_url TEXT NOT NULL DEFAULT 'https://api.openrouteservice.org',
  osrm_base_url TEXT NOT NULL DEFAULT 'https://router.project-osrm.org',
  maps_daily_limit INTEGER NOT NULL DEFAULT 2000,
  maps_monthly_limit INTEGER NOT NULL DEFAULT 40000,
  maps_alert_threshold_pct INTEGER NOT NULL DEFAULT 80,
  maps_requests_today INTEGER NOT NULL DEFAULT 0,
  maps_requests_month INTEGER NOT NULL DEFAULT 0,
  maps_cache_hits INTEGER NOT NULL DEFAULT 0,
  maps_last_reset_date TEXT NOT NULL DEFAULT '',
  maps_status TEXT NOT NULL DEFAULT 'ATIVO_OSRM_GRATUITO',
  maps_last_tested_at TEXT DEFAULT '',
  -- Evolution API (WhatsApp)
  evolution_api_url TEXT DEFAULT '',
  evolution_api_key TEXT DEFAULT '',
  evolution_instance_name TEXT NOT NULL DEFAULT 'cr-jornada-entregas',
  admin_whatsapp_number TEXT DEFAULT '',
  whatsapp_status TEXT NOT NULL DEFAULT 'DESCONECTADO',
  whatsapp_connected_number TEXT DEFAULT '',
  whatsapp_qr_code TEXT DEFAULT '',
  whatsapp_qr_updated_at TEXT DEFAULT '',
  whatsapp_message_template TEXT NOT NULL DEFAULT '📦 NOVA ENTREGA SOLICITADA!

🏥 Farmácia: {{farmacia}}

🔢 Pedido: #{{pedido}}

👤 Cliente: {{cliente}}

📍 Endereço: {{endereco}}

🛣️ Distância: {{distancia}}

🏍️ Valor da entrega: {{valor_entrega}}

💰 Valor da mercadoria: {{valor_mercadoria}}

💳 Pagamento: {{pagamento}}

🕐 Horário: {{horario}}

📲 Acessar entrega:
{{link_entrega}}',
  -- Notificações e Sistema
  sound_alerts_enabled INTEGER NOT NULL DEFAULT 1,
  push_notifications_enabled INTEGER NOT NULL DEFAULT 1,
  timezone TEXT NOT NULL DEFAULT 'America/Bahia',
  city_default TEXT NOT NULL DEFAULT 'Itanhém',
  state_default TEXT NOT NULL DEFAULT 'BA',
  default_lat REAL NOT NULL DEFAULT -17.1653,
  default_lng REAL NOT NULL DEFAULT -40.3306,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 16. CACHE DE ENDEREÇOS E ROTAS E HISTÓRICO DE ERROS DE MAPAS
CREATE TABLE IF NOT EXISTS route_cache (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cache_key TEXT NOT NULL UNIQUE,
  origin_lat REAL NOT NULL,
  origin_lng REAL NOT NULL,
  dest_lat REAL NOT NULL,
  dest_lng REAL NOT NULL,
  distance_meters REAL NOT NULL,
  duration_seconds REAL NOT NULL,
  geometry_json TEXT NOT NULL DEFAULT '[]',
  provider TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS geocode_cache (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  query_key TEXT NOT NULL UNIQUE,
  results_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS maps_error_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  error_message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 17. FILA PERSISTENTE E HISTÓRICO DE NOTIFICAÇÕES WHATSAPP
CREATE TABLE IF NOT EXISTS notification_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idempotency_key TEXT NOT NULL UNIQUE,
  delivery_id INTEGER REFERENCES deliveries(id) ON DELETE SET NULL,
  notification_type TEXT NOT NULL DEFAULT 'NOVA_ENTREGA', -- NOVA_ENTREGA | MANUTENCAO_PREVENTIVA | FECHAMENTO_FINANCEIRO | TESTE
  recipient_number TEXT NOT NULL,
  message_body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING | SENT | DELIVERED | FAILED
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_retry_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_error TEXT DEFAULT '',
  api_message_id TEXT DEFAULT '',
  sent_at TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_notif_queue_status ON notification_queue(status);

CREATE TABLE IF NOT EXISTS notification_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  queue_id INTEGER REFERENCES notification_queue(id) ON DELETE SET NULL,
  delivery_id INTEGER,
  notification_type TEXT NOT NULL,
  recipient_number TEXT NOT NULL,
  message_body TEXT NOT NULL,
  status TEXT NOT NULL,
  api_response_json TEXT DEFAULT '{}',
  error_message TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 18. CENTRAL DE NOTIFICAÇÕES INTERNAS / PUSH
CREATE TABLE IF NOT EXISTS internal_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_role TEXT NOT NULL DEFAULT 'admin', -- admin | pharmacy
  target_pharmacy_id INTEGER,
  type TEXT NOT NULL DEFAULT 'NOVA_ENTREGA',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  delivery_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 19. REGISTROS DE AUDITORIA E ALTERAÇÕES FINANCEIRAS (LGPD & Segurança)
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  user_name TEXT DEFAULT '',
  role TEXT DEFAULT '',
  pharmacy_id INTEGER,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT DEFAULT '',
  details_json TEXT DEFAULT '{}',
  ip_address TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS financial_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  user_name TEXT DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT DEFAULT '',
  previous_value_json TEXT DEFAULT '{}',
  new_value_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- INSERÇÃO DAS CONFIGURAÇÕES INICIAIS PADRÃO (Idempotente)
INSERT OR IGNORE INTO motorcycle_config (
  id, model, license_plate, fuel_type, fuel_price_per_liter, avg_consumption_kml,
  avg_daily_km, current_odometer_km, work_days_per_week, work_days_json,
  oil_price_per_liter, oil_liters_per_change, oil_labor_cost, oil_total_cost,
  oil_change_interval_km, last_oil_change_km
) VALUES (
  1, 'Honda XRE 190', '', 'Gasolina', 7.09, 26.0,
  60.0, 15000.0, 6, '["SEG","TER","QUA","QUI","SEX","SAB"]',
  42.00, 1.0, 15.00, 57.00,
  1000.0, 14200.0
);

INSERT OR IGNORE INTO api_configurations (
  id, maps_provider, maps_base_url, osrm_base_url, maps_daily_limit, maps_monthly_limit,
  maps_alert_threshold_pct, evolution_instance_name, timezone, city_default, state_default,
  default_lat, default_lng
) VALUES (
  1, 'osrm', 'https://api.openrouteservice.org', 'https://router.project-osrm.org',
  2000, 40000, 80, 'cr-jornada-entregas', 'America/Bahia', 'Itanhém', 'BA',
  -17.1653, -40.3306
);
