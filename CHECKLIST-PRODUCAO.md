# Checklist de produção — CR Jornada Entregas 2.0.0

Marque cada item antes de considerar o sistema em produção.

## A. Antes de publicar

- [ ] `npm ci && npm test` → **89/89** testes aprovados
- [ ] `npx wrangler@4 deploy --dry-run` executado sem erro
- [ ] `wrangler.toml` com o `database_id` real do D1
- [ ] Nenhum segredo no código, no ZIP ou no Git (API keys, VAPID privada, senhas)
- [ ] `.env` **não** versionado (apenas `.env.example`)

## B. Publicação

- [ ] `npx wrangler d1 create cr-jornada-entregas-db`
- [ ] `npx wrangler d1 migrations apply cr-jornada-entregas-db --remote`
- [ ] `npx wrangler deploy`
- [ ] URL do Worker acessível (HTTPS)
- [ ] Domínio próprio configurado (opcional)
- [ ] Secrets do GitHub Actions configurados (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`)

## C. Configuração inicial (no painel)

- [ ] Administrador criado com senha forte (nunca a senha padrão)
- [ ] Nome, cidade e UF padrão conferidos (Itanhém-BA)
- [ ] **Mapas e rotas**: provedor escolhido + “Testar conexão” OK
- [ ] **Mapas e rotas**: limites diário/mensal e alerta (%) definidos
- [ ] **WhatsApp**: URL, API Key, instância (`cr-jornada…`), número do administrador
- [ ] **WhatsApp**: URL pública informada (webhook)
- [ ] **WhatsApp**: QR lido no celular → status **Conectado** com o número correto
- [ ] **WhatsApp**: “Testar envio” entregou a mensagem
- [ ] **WhatsApp → Notificações Push**: Ativar (chaves VAPID geradas)
- [ ] Push ativado no aparelho do administrador + “Enviar teste” recebido
- [ ] Modelo da mensagem revisado (sem dados de medicamentos — LGPD)

## D. Cadastros

- [ ] Farmácias cadastradas com **coordenadas no mapa** (marcador arrastável)
- [ ] Modalidade de cobrança de cada farmácia conferida (mensal / fixo / por km)
- [ ] Tarifas, mínimo, adicional e ida/volta conferidos
- [ ] Usuário de cada farmácia criado e testado (login individual)
- [ ] Usuário de farmácia **não** acessa o painel administrativo
- [ ] Farmácia **não** vê dados de outra farmácia

## E. Motocicleta e manutenção

- [ ] Modelo, consumo (km/l), preço do combustível, km/dia, km atual
- [ ] Dias de trabalho
- [ ] Óleo: preço, litros, mão de obra, intervalo, último km
- [ ] Pneus (dianteiro/traseiro): preço e vida útil
- [ ] Kit de relação: preço e vida útil
- [ ] Outras despesas e intervalo
- [ ] Alerta preventivo (km antes) e alertas por WhatsApp ativos
- [ ] KM atualizado após cada abastecimento

## F. Operação e finanças

- [ ] Primeira entrega solicitada pela farmácia chegou ao painel admin (push + WhatsApp)
- [ ] Valor da entrega calculado corretamente conforme a modalidade
- [ ] Ciclo completo aceitar → coletar → iniciar → concluir
- [ ] Entrega cancelada não gerou cobrança
- [ ] Fechamento do período gerado e conferido
- [ ] Pagamento (total ou parcial) registrado e recibo em PDF emitido
- [ ] Exportação CSV e PDF do fechamento baixadas e conferidas
- [ ] Relatório do período conferido (sem NaN/Infinity)

## G. Segurança e LGPD

- [ ] Política de privacidade e termos de uso revisados com o proprietário
- [ ] Backup executado (`wrangler d1 export`) e guardado fora do servidor
- [ ] Teste de restauração do backup realizado
- [ ] Sessões antigas encerradas após troca de senhas
- [ ] Nenhum dado de medicamento/prescrição sendo registrado em observações

## H. PWA

- [ ] App instalado no Android (ícone na tela inicial)
- [ ] App instalado no iPhone (iOS 16.4+) e push funcionando
- [ ] Teste de atualização: novo deploy → app recarrega na nova versão
- [ ] Modo offline mostra a página “Sem conexão” (sem registrar entrega falsa)

## I. Pós-publicação

- [ ] Monitorar `maps_error_logs`, fila de notificações e `push_delivery_logs` na primeira semana
- [ ] Conferir consumo de cota gratuita dos mapas
- [ ] Conferir custo real no painel da Cloudflare
- [ ] Registrar no `HISTORICO-DE-ALTERACOES.md` qualquer ajuste feito em produção
