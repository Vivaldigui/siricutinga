# API HTTP

A API usa o prefixo `/api`, exceto `GET /health` e os webhooks públicos. O Swagger em `/api/docs` é a referência executável. Rotas do painel exigem o cookie HTTP-only `crm_access` ou Bearer JWT e passam por RBAC.

## Saúde, autenticação e webhooks

| Método | Rota | Finalidade |
|---|---|---|
| `GET` | `/health` | Saúde de API, PostgreSQL e Redis |
| `POST` | `/api/auth/login` | Login e emissão dos cookies de acesso/refresh |
| `POST` | `/api/auth/refresh` | Rotação da sessão de refresh |
| `POST` | `/api/auth/logout` | Revogação da sessão |
| `POST` | `/api/auth/password/forgot` | Criação de token de recuperação sem enumerar contas |
| `POST` | `/api/auth/password/reset` | Troca de senha e revogação de sessões |
| `GET` | `/webhooks/meta` | Challenge de verificação da Meta |
| `POST` | `/webhooks/meta` | Entrada Meta com `X-Hub-Signature-256` |
| `POST` | `/webhooks/uazapi` | Entrada UAZAPI com HMAC ou segredo transitório |

## Atendimento e contatos

| Método | Rota | Finalidade |
|---|---|---|
| `GET` | `/api/conversations` | Busca e filtros de conversas |
| `GET` | `/api/conversations/:id` | Histórico, contato, notas, consentimentos e pedidos |
| `POST` | `/api/conversations/:id/messages` | Envio de texto pelo provider da conversa |
| `POST` | `/api/conversations/:id/media` | Upload multipart validado e envio de mídia |
| `GET` | `/api/conversations/:id/attachments/:attachmentId` | Download autenticado de anexo S3/Meta/UAZAPI |
| `POST` | `/api/conversations/:id/assume` | Assumir atendimento e pausar automação |
| `POST` | `/api/conversations/:id/transfer` | Transferir responsável |
| `POST` | `/api/conversations/:id/pause` | Pausar IA/automação |
| `POST` | `/api/conversations/:id/resume` | Retomar IA/automação |
| `POST` | `/api/conversations/:id/resolve` | Resolver conversa |
| `POST` | `/api/conversations/:id/reopen` | Reabrir conversa |
| `POST` | `/api/conversations/:id/unread` | Marcar como não lida |
| `POST` | `/api/conversations/:id/notes` | Criar nota interna |
| `GET` | `/api/contacts` | Busca de contatos |
| `POST` | `/api/contacts/:id/consents` | Registrar concessão ou revogação de consentimento |
| `GET` | `/api/contacts/:id/export` | Exportar dados do titular |
| `DELETE` | `/api/contacts/:id/personal-data` | Anonimização auditável |

## Funil, campanhas e indicadores

| Método | Rota | Finalidade |
|---|---|---|
| `GET` | `/api/pipeline/stages` | Etapas do funil |
| `GET` | `/api/pipeline/deals` | Oportunidades |
| `PATCH` | `/api/pipeline/deals/:id/stage` | Mover e registrar histórico da oportunidade |
| `GET/POST` | `/api/campaigns` | Listar ou criar campanha e segmento |
| `POST` | `/api/campaigns/:id/preview` | Prévia de elegíveis/excluídos |
| `POST` | `/api/campaigns/:id/approve` | Aprovação administrativa |
| `POST` | `/api/campaigns/:id/start` | Materializar público e agendar execução |
| `POST` | `/api/campaigns/:id/pause` | Pausar campanha |
| `POST` | `/api/campaigns/:id/resume` | Retomar campanha |
| `POST` | `/api/campaigns/:id/cancel` | Cancelar pendentes |
| `GET` | `/api/campaigns/:id/recipients.csv` | Exportar resumo do público |
| `GET` | `/api/templates` | Templates persistidos |
| `POST` | `/api/templates/sync` | Sincronizar templates da Meta |
| `GET` | `/api/dashboard` | Indicadores reais; aceita `from`, `to`, `provider`, `channelId`, `assignedUserId`, `campaignId` e `origin` |

## Integrações

| Método | Rota | Finalidade |
|---|---|---|
| `GET` | `/api/integrations` | Contas de provider sem expor segredos |
| `GET` | `/api/integrations/users` | Responsáveis disponíveis |
| `POST` | `/api/integrations/webhooks/:id/reprocess` | Reprocessamento administrativo idempotente |
| `GET/POST` | `/api/users` | Listar ou criar usuários com papel RBAC |
| `PATCH` | `/api/users/:id` | Alterar nome, papel ou estado ativo |
| `GET` | `/api/audit` | Consultar trilha de auditoria por ação/ator |
| `POST` | `/api/integrations/orders` | Importação HMAC e idempotente de pedido |
| `POST` | `/api/internal/n8n/messages/send` | Envio solicitado pelo n8n |
| `POST` | `/api/internal/n8n/conversations/:id/pause` | Pausar automação |
| `POST` | `/api/internal/n8n/conversations/:id/resume` | Retomar automação |
| `POST` | `/api/internal/n8n/conversations/:id/handoff` | Solicitar handoff |
| `POST` | `/api/internal/n8n/contacts/:id/tags` | Aplicar tags |
| `POST` | `/api/internal/n8n/contacts/:id/consents` | Registrar consentimento |
| `POST` | `/api/internal/n8n/automation-events` | Persistir evento da automação |
| `POST` | `/api/internal/worker/campaigns/:campaignId/recipients/:recipientId/send` | Enviar template pelo adapter central, com segredo exclusivo do worker |

As rotas internas exigem `x-workspace-id`, `x-event-id`, `x-timestamp` e `x-signature`. A assinatura é HMAC-SHA256 sobre `timestamp + "." + corpo bruto`, há tolerância curta de relógio e cada `x-event-id` só é aceito uma vez na janela de replay.
