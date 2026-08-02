# Segurança

O workflow legado preservado localmente contém um literal com formato de credencial. O valor não é usado pelo CRM, os JSONs original/backup estão explicitamente ignorados pelo Git e a credencial deve ser revogada/rotacionada antes de qualquer implantação. Não copie esse valor para `.env`.

A recuperação de senha armazena somente o hash do token, expira em uma hora e revoga refresh sessions após o uso. Em produção, `PASSWORD_RESET_WEBHOOK_URL` e `PASSWORD_RESET_WEBHOOK_SECRET` são obrigatórios; o callback HMAC deve entregar o link por um provedor de e-mail autorizado. Falhas de entrega geram auditoria sem gravar o token.

- Helmet, CORS restritivo, validação global e rate limit;
- cookies HTTP-only, access token de 15 minutos e refresh revogável de sete dias;
- Argon2id para senhas e SHA-256 apenas para tokens aleatórios de sessão/reset;
- RBAC por permissão, sempre com isolamento de workspace;
- assinatura Meta sobre raw body e HMAC com timestamp/replay para n8n/pedidos;
- AES-256-GCM para credenciais persistidas;
- logs JSON com mascaramento de telefone e segredo;
- Prisma parametriza consultas; uploads devem validar tamanho, MIME, nome e checksum antes de S3;
- containers executam como usuário não-root;
- startup de produção recusa valores `example`, `change-me` ou `local-only`.

## Uploads

Permita apenas MIME configurado, limite por `UPLOAD_MAX_BYTES`, gere nome interno UUID, calcule SHA-256 e não confie em extensão. Sirva mídia privada por URL assinada e curta. A API não deve interpretar arquivo enviado pelo usuário.

## Incidentes

Em suspeita de vazamento: revogue token no provedor, altere HMAC/JWT, encerre refresh sessions, preserve auditoria, avalie notificação LGPD e só reative depois de confirmar que logs e repositório não contêm o segredo.

## Checklist de release

```bash
git grep -nEi "(access[_-]?token|app[_-]?secret|password).{0,20}[=:].{8,}"
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Revise manualmente falsos positivos; nunca cole o resultado de busca de segredos em tickets públicos.
