# CR Jornada Entregas

Sistema profissional de gerenciamento de entregas terceirizadas para farmácias — **PWA** com painel administrativo, painel das farmácias, integração real de mapas/rotas (OpenStreetMap + OSRM/OpenRouteService), WhatsApp (Evolution API), Web Push (VAPID) e publicação em **Cloudflare Workers + D1**.

- **Versão:** 2.0.0 (release comercial)
- **Cidade padrão / fuso:** Itanhém-BA · America/Bahia
- **Licença de uso:** proprietária (`UNLICENSED` — uso restrito ao proprietário do sistema)
- **Proprietário do sistema:** o administrador realiza as entregas; **não existe painel separado de entregador**

> Documentos complementares nesta mesma pasta:
> - `RELATORIO-FINAL.md` — auditoria, testes executados, resultados, limitações, custos e procedimento exato de publicação
> - `CHECKLIST-PRODUCAO.md` — checklist de aceite antes/depois de publicar
> - `HISTORICO-DE-ALTERACOES.md` — o que mudou nesta versão

---

## 1. Visão geral

| Perfil | Painel | Pode fazer |
|---|---|---|
| **Administrador** | 12 abas | cadastrar farmácias/usuários, contratos e tarifas, aceitar/coletar/iniciar/concluir/cancelar entregas, fechamentos, financeiro, relatórios, motocicleta, manutenção, WhatsApp, mapas, configurações |
| **Farmácia** | 4 abas | solicitar entrega (com mapa), acompanhar status, ver histórico e seus próprios fechamentos/valores |

### As 12 abas do painel administrativo

`Dashboard` · `Entregas` · `Farmácias` · `Contratos` · `Financeiro` · `Fechamento financeiro` · `Minha motocicleta` · `Manutenção` · `Relatórios` · `WhatsApp` · `Mapas e rotas` · `Configurações`

### Status das entregas

`AGUARDANDO_ATENDIMENTO` → `ENTREGA_ACEITA` → `PEDIDO_COLETADO` → `SAIU_PARA_ENTREGA` → `ENTREGUE`
A farmácia só pode **cancelar** enquanto a entrega está aguardando atendimento; entrega cancelada não é cobrada.

---

## 2. Requisitos

- **Node.js 20+** (apenas para rodar localmente ou hospedar em VPS; em produção na Cloudflare não há servidor Node permanente)
- Navegador moderno (Chrome/Edge/Firefox/Safari). iOS: instalar o PWA na tela de início para receber push
- Conta gratuita Cloudflare (Workers + D1) para publicação
- (Opcional) servidor **Evolution API** para WhatsApp
- (Opcional) chave do **OpenRouteService** — o padrão é OSRM, que não exige chave

---

## 3. Instalação local

```bash
npm install
cp .env.example .env      # opcional: define INITIAL_ADMIN_* para criar o admin automaticamente
npm start                 # http://localhost:3000
```

Na primeira abertura, se ainda não existir administrador, o sistema mostra a tela de **configuração inicial** e exige uma senha forte (mínimo 8 caracteres, sem senhas padrão).

O banco SQLite fica em `data/cr_jornada_entregas.sqlite` e é migrado automaticamente (`migrations/*.sql`, aplicadas em ordem e registradas em `schema_migrations`).

### Scripts

| Script | Função |
|---|---|
| `npm start` / `npm run dev` | Sobe o servidor Node (API + PWA) na porta 3000 |
| `npm run start:prod` | Igual, com `NODE_ENV=production` |
| `npm test` | Suíte completa: sistema (77 testes) + cenário ponta a ponta de 20 etapas (12 testes) |
| `npm run test:system` / `npm run test:e2e` | Executa apenas uma das suítes |
| `npm run test:ui` | Smoke test de interface (Playwright, opcional) |
| `npm run db:migrate:local` | Aplica as migrações no SQLite local |
| `npm run cf:dev` | `wrangler dev` (Worker + D1 local) |
| `npm run cf:d1:migrate:local` / `cf:d1:migrate` | Aplica migrações no D1 local / remoto |
| `npm run cf:deploy` | Publica o Worker na Cloudflare |

---

## 4. Arquitetura

```
public/                 PWA (HTML/CSS/JS, ícones, service worker, Leaflet e QR vendorizados)
src/worker.js           Entrypoint Cloudflare Worker (API + Assets + Cron)
server.js               Servidor Node equivalente (mesma API)
src/backend/api.js      ~70 rotas REST (auth, entregas, tarifas, financeiro, WhatsApp, push, mapas)
src/backend/maps.js     OSM/Nominatim/Overpass + OSRM/OpenRouteService (sem distância fictícia)
src/backend/whatsapp.js Evolution API real + fila persistente + webhook
src/backend/push.js     Web Push (VAPID + RFC 8291 aes128gcm), sem dependências externas
src/backend/pdf.js      Geração nativa de PDF (fechamentos, recibos, relatórios)
src/backend/calculations.js  Toda a matemática financeira/operacional
src/backend/crypto.js   Hash PBKDF2 de senhas e armazenamento cifrado de segredos
migrations/             SQL versionado (0001 schema inicial, 0002 push/integrações)
tests/                  Suítes automatizadas + doubles de provedores externos
```

### Banco de dados

26 tabelas no schema inicial + tabelas da migração 0002 (`push_subscriptions`, `push_delivery_logs`, `evolution_webhook_events`, `delivery_manual_distances`, `idempotency_keys`, `maps_usage_daily`, `schema_migrations`).
Principais: `pharmacies`, `users`, `sessions`, `login_attempts`, `contracts`, `contract_history`, `tariffs_history`, `deliveries`, `delivery_status_history`, `financial_closings`, `closing_payments`, `financial_revenues`, `financial_expenses`, `motorcycle_config`, `odometer_logs`, `fuel_logs`, `maintenance_logs`, `route_cache`, `geocode_cache`, `maps_error_logs`, `notification_queue`, `notification_logs`, `internal_notifications`, `audit_logs`, `financial_audit_logs`, `api_configurations`.

---

## 5. Regras de cálculo

Toda a matemática roda **no servidor**. O navegador apenas exibe.

### 5.1 Modalidades de cobrança

| Modalidade | Regra |
|---|---|
| `MONTHLY` (mensalidade) | valor fixo mensal contratado; a entrega é **inclusa na mensalidade** (`final_delivery_fee = 0`); o fechamento cobra a mensalidade, conta as entregas do mês e calcula a receita média por entrega |
| `FIXED_PER_DELIVERY` (valor fixo) | valor por entrega definido no contrato, **independente da distância**; o fechamento multiplica pelas entregas concluídas |
| `PER_KM` (por km) | `km × tarifa` (+ taxa adicional, respeitando o valor mínimo opcional); pode ser ida **ou** ida e volta |

### 5.2 Precisão e arredondamento

- Distâncias são sempre tratadas em **metros** (originais do provedor de rotas)
- Apenas o **valor final em dinheiro** é arredondado (2 casas)
- Exemplo: `2.437 m × R$ 2,87 = R$ 6,99419 → R$ 6,99`
- Exemplo do escopo: `2,4 km × R$ 3,00 = R$ 7,20`
- Ida e volta = **duas rotas reais** calculadas separadamente (a volta pode diferir por mão de direção)
- Tarifas, mínimo, adicional e modalidade ficam **congelados na entrega** no momento da solicitação: mudanças de contrato não alteram valores históricos
- Entregas canceladas têm valor zerado e nunca entram como receita

### 5.3 Custos operacionais (motocicleta)

- Combustível: `preço do litro ÷ consumo (km/l)`
- Consumo diário/semanal/mensal a partir dos km/dia e dias de trabalho
- Desgaste **proporcional** de óleo, pneus e kit de relação por km rodado
- Custo operacional por km, custo médio e receita média por entrega, lucro por entrega/mês e margem
- Divisões por zero e parâmetros ausentes são tratados (nunca aparece `NaN`/`Infinity`)
- Despesas reais registradas **não mudam** quando a configuração da moto muda

---

## 6. Mapas e rotas (integração real)

### 6.1 Provedores

| Provedor | Uso | Licença / custo | Configuração |
|---|---|---|---|
| **OSRM público** (padrão) | rotas de carro/moto | código aberto BSD-2; o servidor demo `router.project-osrm.org` é **para avaliação e pode ser limitado** — o recomendado é hospedar o seu | `maps_provider = osrm` |
| **OSRM próprio** (recomendado em produção) | rotas | gratuito, uso comercial permitido (dados OSM/ODbL) | URL base do seu servidor |
| **OpenRouteService** | rotas alternativas | plano gratuito **com restrição de uso não comercial** nos termos do provedor; avaliar contratação para uso comercial | chave da API no painel |
| **Nominatim + Overpass** (OpenStreetMap) | busca de endereços | ODbL; política de 1 requisição/segundo respeitada pelo sistema | automático |
| **Manual** | quando não há provedor disponível | — | `maps_provider = manual_only` |

Nada é contratado automaticamente: o administrador decide o provedor e informa as credenciais no painel (guardadas no D1).

### 6.2 O que o sistema **nunca** faz

- Não calcula distância em **linha reta** para cobrança
- Não usa malha viária embutida no código (a antiga tabela de ruas de Itanhém foi **removida** na versão 2.0)
- Não inventa, estima nem simula distância/duração quando a API falha
- Não cobra nada quando a rota não pode ser calculada

### 6.3 Quando a API falha

1. A solicitação retorna **erro 503 explícito** (`api_unavailable: true`) e **nenhuma entrega é criada**
2. A farmácia vê a mensagem “API de rotas indisponível… contate o administrador”
3. **Somente o administrador** pode informar/confirmar a distância manualmente (`POST /api/deliveries/:id/manual-distance` ou no formulário), com **motivo obrigatório** registrado em `delivery_manual_distances` + `financial_audit_logs`
4. Distância manual não gera tempo de percurso (duração fica 0 / “não calculada”)

### 6.4 Endereço não encontrado

A busca retorna `not_found: true` e uma orientação para **marcar o ponto no mapa** (marcador arrastável). A coordenada escolhida é a origem do cálculo real de rota.

### 6.5 Cache e cota gratuita

- Cache persistente em `route_cache` (mesma origem/destino = mesma distância real, sem nova consulta) e em `geocode_cache`
- Monitoramento de cota por dia/mês com alerta em % configurável (`maps_daily_limit`, `maps_monthly_limit`, `maps_alert_threshold_pct`)
- Ao atingir o limite, o sistema passa a **recusar novas consultas externas** (nada é estimado) e o administrador pode confirmar a distância manualmente
- Histórico de erros em `maps_error_logs`; botão “Testar conexão” executa uma consulta real

---

## 7. Evolution API (WhatsApp)

### 7.1 Configuração no painel (aba WhatsApp)

1. Informe **URL** da Evolution API, **API Key**, **nome da instância** (obrigatoriamente iniciado por `cr-jornada`) e o **WhatsApp do administrador** com DDI
2. Informe a **URL pública** do sistema (usada para registrar o webhook de confirmação)
3. Clique em **Conectar WhatsApp** → o sistema cria a instância (se não existir) e exibe o **QR Code real** retornado pela API
4. Leia o QR no WhatsApp → **Dispositivos conectados** → **Conectar dispositivo**
5. O painel consulta o estado real a cada 8 segundos e renova o QR expirado automaticamente

### 7.2 O que é garantido

- **Nenhum QR fictício**: a imagem vem em base64 da API; se a API devolver apenas o código, ele é renderizado por uma biblioteca QR real no navegador
- **Nunca exibe “conectado”** se a instância não estiver aberta (estado lido de `connectionState`/`fetchInstances`)
- Botões **Reiniciar** e **Desconectar** chamam os endpoints reais
- Instâncias de outros sistemas **não são tocadas** (prefixo `cr-jornada` obrigatório e verificação de nome)
- Credenciais ficam no servidor (D1) e nunca são devolvidas ao navegador (apenas máscara)

### 7.3 Fila persistente e confirmação de entrega

- Ao solicitar entrega, a mensagem é enfileirada em `notification_queue` (chave de idempotência → sem duplicidade), enviada imediatamente e reprocessada a cada 2 minutos (Cron do Cloudflare ou `setInterval` no Node)
- Estados distintos: **`SENT`** = API aceitou; **`DELIVERED`** = webhook confirmou entrega/leitura
- Falhas ficam registradas com tentativas, erro e próxima tentativa (backoff exponencial até 6 tentativas); itens podem ser reenviados manualmente
- Se o WhatsApp estiver fora do ar, **as entregas continuam sendo registradas** e nenhuma mensagem é perdida
- Webhook: `POST /api/webhooks/evolution?token=…` (token gerado automaticamente, comparado no servidor; eventos de outra instância são ignorados)

### 7.4 Modelo da mensagem

Editável no painel. Variáveis: `{{farmacia}}`, `{{pedido}}`, `{{cliente}}`, `{{endereco}}`, `{{distancia}}`, `{{valor_entrega}}`, `{{valor_mercadoria}}`, `{{pagamento}}`, `{{horario}}`, `{{link_entrega}}`.
Em contratos mensais, `{{valor_entrega}}` vira automaticamente **“Inclusa na mensalidade”**.

---

## 8. Web Push (VAPID)

- Implementação própria do protocolo Web Push (RFC 8030/8291: JWT ES256 VAPID + `aes128gcm`), sem dependências externas e compatível com Workers
- Chaves VAPID geradas no servidor (aba WhatsApp → **Ativar**); a chave **privada nunca sai do servidor**
- Inscrições por dispositivo em `push_subscriptions` (usuário, papel, farmácia, user agent, rótulo)
- Envios reais: push para o **administrador** ao surgir nova entrega e para a **farmácia** a cada mudança de status
- Histórico de envios/falhas em `push_delivery_logs`; inscrições expiradas (HTTP 404/410) são desativadas automaticamente
- Renovação automática no service worker (`pushsubscriptionchange`) e ao abrir o app
- Clique na notificação abre a entrega respeitando autenticação (o back-end valida o acesso)
- Limitações: **iOS/iPadOS 16.4+ somente com o PWA instalado** na tela de início; usuário precisa permitir notificações; notificações não aparecem na tela bloqueada com dados pessoais (apenas pedido/valor/distância)
- Alerta sonoro no painel continua existindo (`sound_alerts_enabled`)

---

## 9. PWA

- `manifest.webmanifest` + Service Worker com estratégia: **API nunca em cache**, navegação rede-primeiro com fallback offline (`offline.html`), estáticos rede-primeiro
- Atualização: nova versão assume o controle (`skipWaiting` + `clients.claim`), cache antigo é descartado na ativação e a aba recarrega automaticamente — **não fica servindo arquivos obsoletos após o deploy**
- Instalação: Android (menu do Chrome → instalar), iOS (Compartilhar → Adicionar à Tela de Início)
- Nenhuma entrega é considerada registrada sem resposta do servidor

---

## 10. Cloudflare (Workers + D1)

### 10.1 Publicação (passo a passo exato)

```bash
# 1. Autenticar
npx wrangler login

# 2. Criar o banco D1
npx wrangler d1 create cr-jornada-entregas-db
# copie o database_id retornado

# 3. Cole o ID em wrangler.toml → [[d1_databases]] database_id

# 4. Aplicar as migrações no D1 remoto
npx wrangler d1 migrations apply cr-jornada-entregas-db --remote

# 5. (Opcional) Criar o administrador inicial via secrets
npx wrangler secret put INITIAL_ADMIN_USERNAME
npx wrangler secret put INITIAL_ADMIN_PASSWORD
# sem os secrets, o primeiro acesso mostra a tela de configuração inicial

# 6. Publicar
npx wrangler deploy
```

Depois de publicar:
1. Abra a URL do Worker e crie o administrador
2. Aba **Mapas e rotas** → escolha o provedor (OSRM por padrão) e teste a conexão
3. Aba **WhatsApp** → informe URL/API Key, URL pública e conecte o QR
4. Aba **WhatsApp** → **Notificações Push** → Ativar (gera VAPID) e ative no celular
5. Domínio próprio: Cloudflare Dashboard → Workers & Pages → seu Worker → **Custom domains** → adicione o domínio

### 10.2 O que roda sem servidor permanente

| Função | Onde roda |
|---|---|
| API REST | Worker `fetch` |
| PWA estático | binding `ASSETS` (`./public`) |
| Banco | Cloudflare D1 |
| Fila WhatsApp | Cron Trigger `*/2 * * * *` (`scheduled`) |
| Push | Worker (fetch para o endpoint do navegador) |

### 10.3 Custos possíveis

- **Workers Free:** 100.000 requisições/dia (plano gratuito). Acima disso, plano pago (US$ 5/mês no momento da escrita, verificar tabela vigente)
- **D1 Free:** 5 GB de armazenamento, 5 milhões de leituras/dia e 100 mil escritas/dia
- **Cron Triggers:** incluídos
- **Domínio:** registro próprio (opcional)
- **OSRM público:** gratuito, mas sem SLA — em produção recomenda-se OSRM próprio (VPS) ou OpenRouteService conforme termos do plano contratado
- **Evolution API:** hospedagem própria (VPS) — custo do provedor de VPS escolhido
> Valores de referência; confirme sempre na página oficial de preços da Cloudflare.

### 10.4 Deploy automático via GitHub

`.github/workflows/deploy-cloudflare.yml` publica em `main`:
- configure os secrets do repositório: `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID`
- (opcional) rode as migrações com `wrangler d1 migrations apply … --remote` antes do deploy — já previsto no workflow

---

## 11. Segurança e LGPD

- Senhas com **PBKDF2** (salt individual); nenhuma senha padrão insegura é aceita; primeiro admin exige senha forte
- Sessões com token aleatório, expiração e registro de IP; logout invalida a sessão
- Bloqueio temporário após 5 tentativas inválidas de login (15 min)
- Autorização por perfil em **todas** as rotas + verificação de vínculo da farmácia (isolamento multiempresa, inclusive em URLs/IDs manipulados)
- Proteção CSRF (Fetch Metadata + validação de `Origin`) para métodos que alteram estado
- Headers de segurança (`nosniff`, `X-Frame-Options`, `Referrer-Policy`, CSP) e limite de 1 MB por requisição
- Validação de entrada no servidor + consultas **parametrizadas** (sem SQL injection) e escape de saída no front (sem XSS)
- Credenciais (Evolution, mapas, VAPID) somente no servidor; API devolve apenas máscara
- **LGPD:** o sistema guarda apenas dados necessários à entrega (nome, telefone, endereço, valor da mercadoria). **Não** armazena medicamentos, diagnósticos ou prescrições — há bloqueio ativo de termos no campo de observações
- Auditoria: `audit_logs` (ações), `financial_audit_logs` (valores/distâncias), `delivery_status_history`
- Backup: `npx wrangler d1 export cr-jornada-entregas-db --remote --output backup-d1.sql` (e `sqlite3 data/... .backup` no local)

---

## 12. Testes

```bash
npm test          # 89 testes (77 de sistema + 12 do cenário ponta a ponta)
npm run test:ui   # interface (requer Playwright) — 22 verificações
```

O cenário de ponta a ponta executa as 20 etapas do escopo, em banco **em arquivo**, fechando e reabrindo o banco para provar persistência.

Detalhes, resultados e classificação (real x simulado) em **`RELATORIO-FINAL.md`**.

---

## 13. Operação do dia a dia

1. Farmácia solicita → administrador recebe push + WhatsApp
2. Administrador **aceita** → **coleta** → **inicia** → **conclui**
3. Ao fim do período, gere o **fechamento** por farmácia (diário/semanal/quinzenal/mensal)
4. Registre os **pagamentos** (total ou parcial) e emita o **recibo em PDF**
5. Confira **Relatórios** e exporte **CSV/PDF**
6. Registre **abastecimentos/manutenção** para manter os custos reais em dia

---

## 14. Limitações conhecidas

- Push no **iOS** exige PWA instalado e permissão manual (limitação do sistema operacional)
- O **OSRM público** é para avaliação; em produção use servidor próprio
- O plano gratuito do **OpenRouteService** tem restrição de uso comercial nos termos do provedor
- **Evolution API** precisa de instância própria (VPS); o sistema não instala nem contrata esse serviço
- Integrações que dependem de credenciais do operador (Evolution, ORS, destino de push real) foram validadas apenas com doubles locais — ver seção 5 de `RELATORIO-FINAL.md`

---

## 15. Suporte e manutenção

- Migrações são incrementais e idempotentes (`schema_migrations`) — bancos novos e existentes seguem o mesmo caminho
- Atualização do app: `git pull` → `npm ci` → `npm test` → `npx wrangler deploy` (o service worker entrega a nova versão automaticamente)
- Ao trocar chaves VAPID, todos os dispositivos precisam reativar as notificações (o painel avisa)
