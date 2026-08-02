# Rollback

1. Defina `OUTBOUND_ENABLED=false`, `CAMPAIGNS_ENABLED=false` e `CAMPAIGN_REAL_SEND_ENABLED=false`.
2. Desative `03-n8n-primary-automation`.
3. Drene/cancele apenas jobs técnicos pendentes após inventariar seus IDs; não apague filas ou volumes amplamente.
4. Reative o workflow antigo se suas credenciais já tiverem sido rotacionadas e ele for a rota operacional aprovada.
5. Preserve PostgreSQL, ambos os Redis, volume n8n, eventos e auditoria; nunca execute reset.
6. Reconcilie mensagens `QUEUED`, `FAILED` e execuções em espera por `responseId`/`sourceMessageId` antes de nova tentativa.
7. Mantenha `INBOUND_OWNER=N8N`; o rollback não aponta UAZAPI ao CRM.
