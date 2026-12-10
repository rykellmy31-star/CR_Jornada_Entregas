# Histórico de alterações — CR Jornada Entregas

## 2.0.0 — Release comercial (09/12/2026)

Revisão completa de integrações, finanças, notificações e publicação. Abaixo, o que mudou em relação à 1.0.0.

### Mapas e rotas

- **Removida** a malha viária embutida no código (`ITANHEM_GAZETTEER`, `ITANHEM_ROAD_NODES`, `ITANHEM_ROAD_EDGES`) e a função `computeLocalStreetGraphRoute()`, que fabricava distâncias ortogonais (“Manhattan”), aplicava pisos artificiais (`máx. 120 m`, `máx. 100 m`) e durações fixas a 8,33 m/s
- Provedores passam a ser explícitos: `osrm` (padrão), `openrouteservice`, `openrouteservice_or_osrm` e `manual_only`
- Provedor desconhecido → **erro explícito** (nunca cálculo local)
- Falha de todos os provedores → HTTP **503** com `api_unavailable`; **nenhuma entrega é criada** e nada é cobrado
- Ida e volta calculadas como **duas rotas reais**
- Sem coordenadas fabricadas; em distância manual a duração é “não calculada” (não há mais estimativa `km/30×60`)
- Cache persistente + memória curta; cota diária/mensal monitorada com alerta e bloqueio
- Busca de endereços: Nominatim livre → Nominatim estruturado → Overpass (eixo do logradouro), respeitando 1 req/s e com cache
- Botão “Testar conexão” executa consulta real e informa cada provedor separadamente
- Novo endpoint `POST /api/deliveries/:id/manual-distance` (somente administrador, motivo obrigatório, auditoria em `delivery_manual_distances` + `financial_audit_logs`)

### WhatsApp / Evolution API

- **Removido** o QR Code desenhado pelo sistema (matriz pseudoaleatória) e o botão “Simular leitura do QR”
- **Removido** o caminho `CONECTADO_SIMULADO` que marcava mensagens como entregues sem API
- QR exibido é o retornado pela API (base64) ou o código de pareamento renderizado por biblioteca QR real (`public/vendor/qrcode`, MIT)
- Estado de conexão lido do provedor (`connectionState` + `fetchInstances`), com número conectado real; nunca “conectado” sem confirmação
- Reiniciar/desconectar usam endpoints reais (`/instance/restart`, `/instance/logout`)
- Prefixo de instância `cr-jornada` obrigatório (proteção contra tocar instâncias de outros sistemas)
- Fila persistente com idempotência, backoff exponencial (6 tentativas), respeito a `next_retry_at`, botão de reenvio por item
- Distinção **SENT** (API aceitou) × **DELIVERED** (webhook confirmou)
- Novo webhook `POST /api/webhooks/evolution?token=…` com token secreto, registro de eventos e atualização de status
- Painel mostra URL do webhook, resumo da fila e histórico de erros

### Web Push

- Implementação própria do protocolo (VAPID ES256 + RFC 8291 `aes128gcm`), sem dependências e compatível com Workers
- Tabelas novas `push_subscriptions` e `push_delivery_logs`
- Endpoints: `GET /api/push/config`, `POST /api/push/subscribe|unsubscribe|test`, `GET /api/push/history`, `PUT /api/push/toggle`, `POST /api/push/vapid/regenerate`
- Push real para o administrador em nova entrega e para a farmácia em cada mudança de status
- Inscrições expiradas (404/410) desativadas automaticamente; `pushsubscriptionchange` re-inscreve
- Chave privada VAPID nunca sai do servidor

### Financeiro

- Exportações **geradas no servidor**: `GET /api/closings/:id/export/csv`, `GET /api/closings/:id/export/pdf`, `GET /api/reports/export-pdf` e `GET /api/payments/:id/receipt.pdf` (gerador de PDF nativo, sem dependências, com acentuação)
- Botões de PDF/CSV dos fechamentos e relatórios passam a baixar o arquivo real; “Imprimir” permanece como opção visual
- Recibo de pagamento em PDF

### PWA e atualização

- Service Worker 2.1.0: API sempre fora do cache, navegação rede-primeiro, estáticos rede-primeiro, `offline.html`
- Nova versão ativa imediatamente (`skipWaiting` + `clients.claim`), cache antigo descartado e recarga automática da aba — sem servir arquivos obsoletos
- Verificação periódica de atualização (30 min) e sincronização automática da inscrição de push

### Segurança

- Proteção CSRF por Fetch Metadata + validação de `Origin` em métodos que alteram estado
- Headers de segurança em API e arquivos estáticos (nosniff, X-Frame-Options, Referrer-Policy, CSP, Permissions-Policy)
- Limite de 1 MB por requisição de API
- Rotas novas restritas a administrador (push, distância manual, exportações administrativas)

### Banco e migrações

- Migração `0002_web_push_and_integrations.sql`: colunas de VAPID/webhook/URL pública, tabelas de push, webhook, distância manual, idempotência, uso diário de mapas e colunas auxiliares da fila
- Migrações agora são aplicadas por diretório, em ordem, com controle em `schema_migrations` (bancos existentes são atualizados sem erro)
- `initializeDatabase()` aceita diretório; `scripts/migrate.js`, `server.js` e testes atualizados

### Testes

- Suíte de sistema: 77 testes (antes 63), com doubles locais de OSRM/Evolution/Push e testes de falha (API fora do ar, QR inexistente, fila com reenvio, push expirado, confirmação manual auditada, CSRF)
- Nova suíte `tests/e2e-scenario.test.js`: **cenário de 20 etapas** em banco de arquivo, com reinício real do ambiente para provar persistência
- Total: **89 testes automatizados** + 22 verificações de interface (Playwright)

### Cloudflare / publicação

- `src/worker.js` com tratamento de erro, headers de segurança e Cron Trigger processando a fila
- `.github/workflows/deploy-cloudflare.yml` para deploy automático em `main`
- README reescrito com procedimento exato de publicação, limites e custos

### Corrigido durante a revisão

- `server.js` passou a processar a fila de notificações a cada 2 minutos (antes, apenas o Cron da Cloudflare fazia isso — em Node a fila ficava parada)
- Guarda de corpo excessivo e erro 500 sem `stack` exposto ao cliente
- `Buffer` removido do gerador de PDF (compatibilidade Cloudflare Workers)
- Login: fluxo de criação de usuários de farmácia e isolamento revalidados no cenário ponta a ponta
