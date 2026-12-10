# Multi-entregadores — trabalho em andamento
Não publicar esta branch antes de concluir e testar a integração.
- A migração 0003 é aditiva; preservar o banco existente e registrar as migrações manuais anteriores.
- Login de entregador deve ser isolado das rotas de administração e farmácia; o CHECK de users atual só permite admin/pharmacy. Uma alternativa é usar perfil associado a usuário sem farmácia, reconhecido pelo middleware, e bloquear todas as rotas que não sejam explicitamente autorizadas.
- Aceite deve ser atualização condicional atômica de deliveries, validando oferta vigente e disponibilidade. Somente um vencedor. Status sequencial e histórico.
- Ofertas manual, automática (menor carga) e livre; expiração e redistribuição; manter operação do proprietário.
- Usar Web Push individual e fila Evolution, WhatsApp com link autenticado, sem nome/telefone/endereço do cliente antes do aceite. Cron atual de dois minutos não garante atraso de 30 segundos.
- Remuneração separada da receita da farmácia. Histórico e pagamento individual.
- Testar isolamento, concorrência, desativação, notificações, instalação iOS/Android e regressão de farmácia/admin antes de publicar.
