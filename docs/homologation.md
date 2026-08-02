# Homologação operacional

## Resultado reproduzido em 2026-08-01

Homologação integrada local concluída para PostgreSQL, Redis, MinIO, API, worker, web e n8n. Meta e UAZAPI externos não foram chamados: os testes de webhook usaram payloads sintéticos com HMAC local e o backend permaneceu com outbound bloqueado.

Serviços observados:

| Serviço | Evidência |
|---|---|
| PostgreSQL 17.6 | saudável em `127.0.0.1:15432`; migration aplicada; 36 tabelas e 94 índices |
| Redis 8.2 | saudável em `127.0.0.1:6379`; `PONG`; filas inbound, integrações e campanhas com `wait=0`, `active=0`, `delayed=0` e `failed=0` no encerramento |
| MinIO | saudável em `127.0.0.1:9000`; health da API confirmou bucket acessível |
| API | saudável em `127.0.0.1:3001`; Swagger HTTP 200 |
| Web | ativo em `127.0.0.1:3000`; login HTTP 200 |
| Worker | ativo com filas BullMQ e logs JSON |
| n8n 2.31.7 | saudável em `127.0.0.1:5678`; workflow importado com `active=false` |

O smoke test executa 22 etapas e grava [summary.json](../artifacts/homologation/summary.json) e [test-results.md](../artifacts/homologation/test-results.md). Ele cobre login, refresh, logout, Socket.IO, criação por webhook, deduplicação, assinatura inválida, replay, timestamp expirado, payload desconhecido, mídia ausente, retry, handoff, pausa, retomada, nota, tag, opt-in, campanha pausada, opt-out, negócio, status fora de ordem, pedido idempotente e dashboards.

Validação final: `pnpm check` passou com 11 tarefas de lint, 11 de typecheck, 42 testes unitários/contratuais e build dos sete pacotes; os seis cenários Playwright passaram em desktop e mobile; `prisma validate` e `docker compose config --quiet` passaram. O primeiro disparo do Playwright detectou que o Chromium da versão fixada não estava instalado; após `playwright install chromium`, a repetição passou integralmente.

## Execução

```powershell
node scripts/generate-local-env.mjs --force
pnpm install
docker compose up -d postgres redis minio
pnpm db:generate
pnpm db:migrate
pnpm db:seed
docker compose up -d --build api worker web n8n
docker compose exec n8n n8n import:workflow --input=/files/migrated/01-crm-normalized-ingress.json
pnpm test:integration
```

Se o Docker Desktop estiver instalado fora do `PATH`, acrescente temporariamente `%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin` ao `PATH` do processo.

## Limites

- O workflow importado tem oito nós, permanece inativo e ainda não contém agente, memória, transcrição, menus, quantidade, loja e links do legado.
- Uma resposta do agente n8n não foi executada; no modo sombra foi comprovado que nenhuma resposta é disparada.
- Credenciais reais Meta, UAZAPI e modelo de IA não foram fornecidas. Texto, áudio, imagem, documento, templates e status reais permanecem pendentes de canário autorizado.
- O template `demo_promocao_sucupira` é marcado como aprovado apenas no seed local e nunca representa aprovação da Meta.

## Falhas encontradas e corrigidas

1. portas do PostgreSQL e `.env` divergentes;
2. portas não publicadas por rede exclusivamente interna;
3. n8n ausente do Compose;
4. pnpm solicitado pelo Corepack no runtime sem acesso externo;
5. `tsbuildinfo` impedia emissão de `dist` na imagem;
6. dois arquivos `.env` levavam host e Compose a bancos com senhas diferentes;
7. workflow sem ID recusado pelo n8n 2.31.7;
8. health não verificava MinIO;
9. retry não incrementava falhas de normalização;
10. status de mensagem podia regredir em evento fora de ordem;
11. handoff/pausa tentavam chamar n8n inativo no modo legado;
12. outbound não possuía trava global de canário.
