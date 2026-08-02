# Implantação em VPS

## Topologia

Use uma VPS atualizada, firewall permitindo apenas 22 (restrito), 80 e 443. PostgreSQL e Redis ficam somente na rede interna do Compose; publique web/API por proxy reverso.

```mermaid
flowchart LR
  Internet --> TLS["Caddy/Nginx · HTTPS real"]
  TLS --> WEB["Next.js :3000"]
  TLS --> API["NestJS :3001"]
  API --> PG[(PostgreSQL)]
  API --> R[(Redis)]
  API --> M[(S3/MinIO)]
  W["Worker"] --> PG
  W --> R
```

## Procedimento

1. Aponte DNS para a VPS.
2. Instale Docker/Compose e configure atualização de segurança.
3. Copie o repositório e crie `.env` fora do controle de versão.
4. Gere segredos reais; configure provider/n8n, o callback HMAC de recuperação de senha, `ALLOWED_ORIGINS=https://crm.seudominio.com` e `NEXT_PUBLIC_API_URL=https://api.seudominio.com` antes do build do frontend.
5. Configure Caddy/Nginx com certificado ACME real. Não use certificado fictício.
6. Execute `docker compose build` e `docker compose up -d`.
7. Verifique migration, `/health`, login, armazenamento e logs.
8. Cadastre o callback HTTPS na Meta/UAZAPI.
9. Mantenha os flags seguros até o checklist de migração.

## Operação

- snapshots/backup PostgreSQL e bucket em destinos separados;
- monitorar espaço, fila, falhas de webhook, latência e expiração de certificados;
- fixar imagens e testar upgrades em staging;
- nunca publicar 5432, 6379 ou console MinIO na internet; a porta do console do Compose é apenas conveniência local e deve ser removida/restrita na VPS.

O Docker não estava disponível no ambiente de implementação; portanto, a composição foi revisada estaticamente, mas precisa do smoke test na VPS/estação com Docker.
