# Dry run do n8n

Use `N8N_DRY_RUN=true`, `OUTBOUND_ENABLED=false`, `CAMPAIGNS_ENABLED=false` e `CAMPAIGN_REAL_SEND_ENABLED=false`.

O dry run recebe a fixture UAZAPI, registra contato/conversa/mensagem, consulta contexto, classifica, usa transcrição/IA sintéticas quando necessário, persiste decisão e chama `messages/send`. O CRM cria uma mensagem `SIMULATED`, sem enfileirar transporte nem chamar provider.

Mensagens simuladas são omitidas do histórico de agentes. Somente ADMIN e SUPERVISOR recebem `SIMULATED` nos detalhes da conversa. O painel administrativo mostra dry run e o último evento/envio/bloqueio reais da API.

Validação local:

```powershell
node scripts/n8n-primary-smoke-test.ts
```

O script publica o workflow apenas durante o teste, usa telefone sintético, valida idempotência/HUMAN/geração, e o restaura inativo no `finally`.
