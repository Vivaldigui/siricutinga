# Sucupira 60+ CRM

CRM omnichannel para atendimento, automação, funil e campanhas de WhatsApp da Sucupira Naturale. O backend é o ponto central dos webhooks da Meta Cloud API e da UAZAPI; PostgreSQL mantém o histórico permanente, Redis/BullMQ cuida de buffers, locks e filas, e o n8n preserva as automações e o agente de IA durante a migração.

## Estrutura

```text
apps/
  api/       NestJS, OpenAPI, webhooks, autenticação, CRM e tempo real
  web/       Next.js, interface em português
  worker/    BullMQ: entrada, n8n e campanhas
packages/
  config/    validação de ambiente e criptografia
  database/  Prisma, migration e seed
  shared/    contratos Zod e interface de providers
  ui/        componentes acessíveis compartilhados
n8n/
  original/  backup imutável do workflow legado
  migrated/  ingressos de migração, desativados por padrão
  examples/  exemplos sem credenciais
docs/        arquitetura, setup, segurança e operação
infra/       imagem Docker multi-stage e usuário não-root
```

## Início local

Requisitos: Node.js 22+, pnpm 11+ e Docker com Compose.

```bash
copy .env.example .env
pnpm install
docker compose up -d postgres redis minio
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Abra `http://localhost:3000`. No seed exclusivamente de desenvolvimento:

- e-mail: `admin@sucupira.demo`
- senha: `SucupiraDemo!2026`

Para iniciar toda a plataforma em containers:

```bash
docker compose up --build
```

O Swagger fica em `http://localhost:3001/api/docs` e o health check em `http://localhost:3001/health`.

## Segurança antes do primeiro uso real

1. Gere chaves fortes para JWT, HMAC e `CREDENTIAL_ENCRYPTION_KEY`.
2. Troque todas as senhas locais e não reutilize o token antigo da UAZAPI.
3. Configure domínio e HTTPS real no proxy reverso.
4. Mantenha `INBOUND_OWNER=LEGACY` e `CAMPAIGN_REAL_SEND_ENABLED=false` até concluir os checklists em [migração n8n](docs/n8n-migration.md) e [campanhas](docs/campaigns.md).
5. Cadastre um canal real e faça a validação contratual com as credenciais de sandbox/produção.

O processo recusa inicialização em produção quando segredos obrigatórios ainda contêm valores de exemplo.

## Validação

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

Consulte [testing.md](docs/testing.md) para saber o que exige PostgreSQL/Redis, navegador ou credenciais externas.

## Documentação

- [Arquitetura](docs/architecture.md)
- [API HTTP](docs/api.md)
- [Banco de dados](docs/database.md)
- [Configuração Meta](docs/meta-setup.md)
- [Contrato UAZAPI](docs/uazapi.md)
- [Integração n8n](docs/n8n-integration.md)
- [Migração e troca do inbound](docs/n8n-migration.md)
- [Campanhas e consentimento](docs/campaigns.md)
- [Segurança](docs/security.md)
- [Implantação](docs/deployment.md)
- [Testes](docs/testing.md)
- [Runbook operacional](docs/operations-runbook.md)
- [Rollback](docs/rollback.md)

O escopo executado e as limitações verificadas estão em [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).
