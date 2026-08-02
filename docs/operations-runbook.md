# Runbook operacional

## Webhook parou

Confira `/health`, DNS/TLS, logs `webhook_events`, assinatura e canal ativo. Reenvie um evento conhecido pelo mecanismo de reprocessamento; não altere o external id. Se a fila cresceu, verifique worker/Redis antes de aumentar concorrência.

## Meta retorna erro

Registre código e `Retry-After`, confira versão, token, permissão, qualidade do número e status do template. Pause a campanha quando o erro não for transitório. Não contorne limite/política.

## Mensagem duplicada

Localize `provider_message_id` e hash em `webhook_events`. A restrição única deve ter descartado a cópia. Se duas respostas saíram, altere imediatamente `INBOUND_OWNER=LEGACY` ou desative o gatilho que não é proprietário; nunca mantenha ambos.

## Campanha travou

Pause a campanha, confira Redis/worker, recipients `QUEUED` e último erro. Reencaminhe somente itens seguros e pendentes; não recrie recipients já enviados.

## Redis caiu

Entradas continuam protegidas pelas restrições PostgreSQL, mas filas, replay e locks ficam indisponíveis. A API recusa callbacks assinados quando não pode garantir replay. Restaure Redis, confirme AOF e reinicie workers. Não force respostas durante a incerteza.

## PostgreSQL caiu

O CRM não deve aceitar/processar histórico sem fonte de verdade. Restaure o serviço ou backup, valide integridade/migrations e só então libere entrada. Mantenha o proprietário legado se ele puder operar com segurança.

## n8n caiu

Mensagens continuam persistidas. Pause automações ou mude o inbound para legado conforme o procedimento; não deixe jobs crescerem indefinidamente. Depois da volta, drene `integration_deliveries` respeitando idempotência.

## IA respondeu quando não deveria

Assuma/pause a conversa, identifique `automationEpoch`, jobs antigos e evento n8n. Confirme que o n8n verifica `automationMode` imediatamente antes do callback. Registre incidente e não apague a auditoria.

## Atendente não consegue assumir

Confira permissão `conversations:assume`, atribuição atual, workspace e lock. Se já atribuído, transfira com supervisor; não edite diretamente sem auditoria.

## Pausar todas as campanhas

Defina `CAMPAIGN_REAL_SEND_ENABLED=false`, reinicie worker e atualize campanhas `SCHEDULED/PROCESSING` para `PAUSED` via ação administrativa. Confirme que não restaram jobs ativos antes de encerrar o incidente.

## Desativar automações

Defina `INBOUND_OWNER=LEGACY` antes de desativar os jobs do CRM. Se o legado também não puder responder, pause explicitamente ambos e comunique a equipe para atendimento manual.

## Voltar ao legado

Siga [rollback.md](rollback.md). A ordem é importante: retirar o CRM da função de proprietário, drenar/cancelar e só depois reativar o webhook legado.
