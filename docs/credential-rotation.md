# Rotação de credenciais

Todos os valores exibidos em capturas, anexos ou no ambiente local anterior devem ser tratados como comprometidos. Não os copie para workflows, documentação, fixtures, logs ou relatório.

## Inventário obrigatório

- token e segredo de webhook UAZAPI;
- senhas dos bancos CRM, chats/memória e n8n;
- senha Redis CRM e Redis n8n;
- JWT access/refresh, HMAC n8n/worker/webhooks, reset de senha e pedidos;
- acesso/segredo MinIO/S3;
- tokens/segredos Meta;
- tokens internos e runners do n8n.

Para cada item: emita valor novo na origem, atualize o secret manager/ambiente backend correspondente, reinicie somente os consumidores necessários, teste, revogue o antigo e registre responsável/data sem guardar o valor na auditoria.

## `N8N_ENCRYPTION_KEY`

Não altere automaticamente. Ela cifra as Credentials do n8n; trocá-la sem plano pode tornar todas ilegíveis.

1. pare mudanças em workflows/credenciais;
2. faça backup consistente do banco SQLite/PostgreSQL e do volume `/home/node/.n8n`;
3. inventarie Credentials e workflows que as usam;
4. exporte ou planeje recriar credenciais por fonte segura, sem versionar o material;
5. aplique a nova chave numa janela controlada;
6. recadastre/reassocie cada Credential;
7. teste workflows inativos e o dry run;
8. só então publique no canário e destrua cópias temporárias conforme a política.

## Separação

O token UAZAPI fica apenas na API/worker CRM. O n8n recebe somente `N8N_CALLBACK_SECRET` e credenciais novas para seu Redis isolado, OpenAI e memória. Nenhuma variável `NEXT_PUBLIC_*` pode conter segredo.
