# Banco de dados

O schema Prisma está em `packages/database/prisma/schema.prisma`; a migration inicial está em `packages/database/prisma/migrations/202608010001_initial_crm/migration.sql`.

## Grupos de tabelas

| Domínio | Tabelas |
|---|---|
| Workspace e acesso | `workspaces`, `users`, `roles`, `workspace_members`, `refresh_sessions`, `password_reset_tokens` |
| Canais | `provider_accounts`, `channels`, `contact_channels`, `uazapi_channel_mappings` |
| Atendimento | `contacts`, `conversations`, `conversation_assignments`, `messages`, `message_status_events`, `message_attachments`, `internal_notes` |
| Organização | `tags`, `contact_tags`, `conversation_tags` |
| Comercial | `pipeline_stages`, `deals`, `deal_stage_history`, `orders` |
| LGPD | `consents`, `suppression_entries`, `audit_logs` |
| Campanhas | `message_templates`, `campaigns`, `campaign_segments`, `campaign_recipients`, `campaign_events` |
| Integrações | `webhook_events`, `automation_events`, `integration_deliveries` |

## Invariantes

- um contato por telefone E.164 em cada workspace;
- uma mensagem por `provider_account_id + provider_message_id`;
- um webhook bruto por `provider_account_id + SHA-256 do corpo`;
- um destinatário por `campaign_id + contact_id`;
- um evento externo por origem;
- uma conversa não resolvida por contato/canal (índice parcial);
- telefone validado por `CHECK` E.164;
- consentimento revogado exige `revoked_at`;
- opt-out tem registro permanente de consentimento, supressão e auditoria.

O histórico de consentimento é append-only. O estado vigente é o evento mais recente para a finalidade, mas uma supressão ativa sempre vence um consentimento anterior.

## Seed

O seed é bloqueado em produção. Ele cria workspace, quatro papéis, três usuários, contatos e números fictícios, etapas do funil, conversas, campanha e template explicitamente marcados como demonstração. Nenhum dado vem do workflow original.

## Backup e retenção

Use backup lógico diário (`pg_dump --format=custom`) e teste restauração mensalmente. Mídias ficam no S3/MinIO; guarde versionamento e lifecycle separados. Auditoria e consentimentos não devem seguir a mesma expiração de dados operacionais sem avaliação LGPD.
