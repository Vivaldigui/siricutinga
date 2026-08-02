# Testes

## Comandos

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

`pnpm test` executa testes de configuração, criptografia, normalização Meta/UAZAPI, assinatura, idempotência, contato, conversa, status, consentimento, campanhas, handoff, RBAC, template, retry, replay, pedidos, tempo real e isolamento.

Playwright cobre login, navegação e recuperação de senha em desktop/mobile. Instale o Chromium quando necessário:

```bash
pnpm --filter @sucupira/web exec playwright install chromium
pnpm test:e2e
```

## Teste de integração local

1. Suba PostgreSQL/Redis/MinIO.
2. Rode migration/seed.
3. Inicie API, worker e web.
4. Faça login com a conta demo.
5. Gere fixture sem dados reais e assinatura HMAC válida.
6. POST no webhook; confirme contato/conversa/mensagem e evento Socket.IO.
7. Repita o mesmo corpo; a contagem não deve mudar.
8. Assuma e devolva; confira PostgreSQL, Redis, auditoria e evento n8n.

Integrações reais Meta/UAZAPI/n8n só podem ser declaradas validadas depois dos testes canário com credenciais autorizadas. A suíte automatizada atual usa mocks e contratos para chamadas externas.
