# Status da implementação

Atualizado em: 2026-08-01

## Reorientação para n8n primário — auditoria inicial de 2026-08-01

Estado observado antes das alterações desta etapa:

- O fluxo documentado ainda era `UAZAPI → CRM → BullMQ → n8n`; ele diverge da arquitetura obrigatória `UAZAPI → n8n → CRM → UAZAPI`.
- `INBOUND_OWNER` aceitava `LEGACY`, `LEGACY_N8N` e `CRM`, sem `N8N`; `AUTOMATION_ENGINE` e `N8N_DRY_RUN` ainda não existiam.
- O endpoint interno de envio aceitava apenas `conversationId` e texto, enviava de forma síncrona como atendente e não exigia `sourceMessageId`, `responseId` nem geração da automação.
- Não existiam endpoints internos dedicados para registrar inbound normalizado, consultar contexto completo ou persistir estado comercial decidido pelo n8n.
- `Conversation` não possuía `automationGeneration`, quantidade, loja e link permanentes; `Message` não possuía `responseId`, origem da resposta nem status `SIMULATED`.
- O webhook direto da API inferia opt-out por texto, e o worker ainda continha disparo de automação inbound e decisões de janela/lote de campanha. Essas são decisões de negócio que devem sair do CRM.
- O workflow migrado existente tinha oito nós e um placeholder. O workflow original tem 135 nós e continua byte a byte intacto, com SHA-256 `530684D0ED01F0330C191882A33E0B791AF2A9B3240D590828EFC3ACD51BD6BE`.
- O Redis era único para CRM e n8n; ainda não havia isolamento explícito do Redis temporário do n8n.
- A interface expunha somente um resumo parcial do modo operacional e ainda continha cartões demonstrativos/estáticos fora da evidência homologada.
- A varredura encontrou apenas exceções de validação intencionais e dados sintéticos do seed; não encontrou `TODO`, `FIXME` ou `NOT_IMPLEMENTED` relevantes no código-fonte.
- As credenciais visíveis nas capturas fornecidas foram classificadas como comprometidas pelo próprio requisito. Nenhum desses valores será reutilizado ou persistido; será documentada a rotação integral.
- A pasta continua sem metadados `.git`, portanto não há `git status` ou diff de base disponível. Nenhum reset de banco será executado.

## Homologação operacional — auditoria inicial de 2026-08-01

Estado antes das correções desta etapa:

- `git status` não pôde ser executado porque esta pasta não contém metadados `.git`.
- Docker Desktop 4.84.0 e Engine 29.6.2 estão em execução; o cliente existe em `%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe`, mas não está no `PATH`.
- Há também um PostgreSQL 17 do Windows na porta padrão. O `.env.example` apontava para `localhost:5432`, enquanto o Compose publica o PostgreSQL isolado na porta `15432`; isso impediria que os comandos Prisma no host comprovassem o banco do Compose.
- O Compose original desta etapa tem PostgreSQL, Redis, MinIO, migrations, API, worker e web, mas ainda não possui serviço n8n.
- `OUTBOUND_ENABLED`, `CAMPAIGNS_ENABLED` e `CANARY_PHONE_NUMBERS` ainda não existem. O bloqueio anterior cobre apenas campanhas não-testes e não protege todos os envios de atendentes/n8n.
- A interface mostra estaticamente `Meta conectada · n8n ativo`, sem verificar integrações, e não exibe o proprietário atual do inbound.
- `scripts/integration-smoke-test.ts` e `artifacts/homologation/` ainda não existem.
- O ingresso migrado está inativo, tem oito nós e ainda contém o marcador explícito para inserir a lógica migrada. Agente, memória, transcrição, menus e demais ramos não estão conectados.
- Existem fallbacks demonstrativos no frontend. Eles não constituem evidência de integração operacional.
- A varredura focada não encontrou `TODO`, `FIXME` nem `throw new Error("not implemented")`; os `throw` encontrados são guardas operacionais intencionais.

Esta seção será complementada com os resultados reais de infraestrutura e testes. Nenhuma integração externa foi considerada validada nesta auditoria.

## Homologação operacional — resultado executado

- [x] Docker Desktop 4.84.0 / Engine 29.6.2 funcional.
- [x] PostgreSQL 17.6, Redis 8.2 e MinIO iniciados e saudáveis.
- [x] Migration `202608010001_initial_crm` aplicada ao PostgreSQL do Compose.
- [x] Seed executado com dados exclusivamente fictícios.
- [x] Catálogo verificado: 36 tabelas, 94 índices, 36 PKs, 28 FKs e 4 checks.
- [x] API, worker, web, Swagger, Socket.IO e n8n iniciados.
- [x] Health integrado confirmou PostgreSQL, Redis e MinIO.
- [x] Workflow migrado importado no n8n 2.31.7 e reexportado: ID estável, oito nós, `active=false`.
- [x] Smoke test integrado com 22 etapas passou e gerou `artifacts/homologation/`.
- [x] Modo sombra comprovado: filas inbound `wait`, `active` e `delayed` em zero; campanha em `PAUSED`; destinatário em `OPTED_OUT`.
- [x] Trava global de outbound e lista de canários aplicadas dentro dos adapters.
- [x] `CAMPAIGNS_ENABLED=false` impede entrega; campanha de teste pode materializar audiência apenas em pausa.
- [ ] Agente, memória, transcrição, menus e ramos comerciais ainda não estão conectados ao ingresso n8n normalizado.
- [ ] Meta Cloud API e UAZAPI reais não foram testadas porque não há credenciais novas nem números internos autorizados fornecidos.
- [ ] Uma resposta real do agente n8n ainda não foi validada; somente a ausência de resposta no modo legado foi comprovada.

Falhas corrigidas durante a execução: porta de banco divergente; publicação em rede Docker interna; n8n ausente; pnpm indisponível no runtime; artefatos `dist` omitidos por cache incremental; conflito entre `.env` raiz e do pacote Prisma; ID obrigatório do workflow; health sem MinIO; retry fora do `try`; regressão de status fora de ordem; envio administrativo ao n8n inativo; ausência de trava global de outbound e indicador de modo.

## Etapa 1 — auditoria concluída

O arquivo original `Workflow Sucupira 60+ - corrigido v2.json` foi analisado integralmente e permanece intocado. Uma cópia byte a byte foi criada em `n8n/original/`. Os dois arquivos têm SHA-256 `530684D0ED01F0330C191882A33E0B791AF2A9B3240D590828EFC3ACD51BD6BE`.

### Inventário do workflow legado

- 135 nós: 39 Redis, 26 condicionais, 24 HTTP, 14 no-op, 10 Code, 3 Switch, 2 Wait, 2 Set, 2 gerenciadores de memória e nós individuais de webhook, agenda, PostgreSQL, agente/modelo OpenAI e memória PostgreSQL.
- Webhook UAZAPI observado: `body.message` e `body.chat`, com `instanceName`, `chatid`, `messageid`, `messageType`, `senderName`, `fromMe`, `wasSentByApi`, `isGroup`, `buttonOrListid`, `content` e `text`.
- Cliente: `fromMe=false`; robô/API: `fromMe=true && wasSentByApi=true`; atendente manual: `fromMe=true && wasSentByApi!=true`.
- Estados preservados: `main_menu`, `waiting_quantity`, `waiting_store`, `human_handoff`.
- Idempotência: contador Redis por `instanceName + chatID + messageId`, TTL 86.400 s.
- Buffer: espera de 9 s; marcador TTL 180 s; descarte de fragmentos com mais de 180 s; trava de consumo TTL 8 s.
- Handoff: trava de 600 s; pausa e estado de atendimento por 86.400 s; fala manual estende a pausa por 3.600 s ou 86.400 s com ticket aberto.
- Estado de compra, quantidade e loja: TTL 3.600 s; menu recente: 30 s; saudação: 604.800 s.
- Convite promocional após 30 minutos sem nova atividade, cancelado quando o marcador da última mensagem muda ou quando o robô está pausado.
- Memória do agente: PostgreSQL, janela de 10 mensagens; limpeza diária às 03:30 mantém as últimas 20 mensagens por sessão.

### Contrato UAZAPI comprovado pelo arquivo

| Operação | Método e caminho | Campos observados |
|---|---|---|
| Texto | `POST /send/text` | `number`, `text`, `readchat`, `delay` |
| Menu | `POST /send/menu` | `number`, `type`, `text`, `choices`, `footerText`, `listButton`, `selectableCount`, `readchat`, `delay` |
| Mídia | `POST /send/media` | `number`, `type`, `file`, `mimetype`, `text`, `readchat`, `delay` |
| Lead/ticket/tags/notas | `POST /chat/editLead` | `id`, `lead_name`, `lead_status`, `lead_tags`, `lead_notes`, `lead_isTicketOpen` |
| Download de mídia | `POST /message/download` | `id`, `return_base64`, `generate_mp3`, `return_link`, `download_quoted` |

Nenhum outro endpoint UAZAPI será chamado pelo adapter. O workflow não comprova endpoints separados de criação/encerramento de ticket; ele usa `lead_isTicketOpen` em `/chat/editLead`.

### Decisões arquiteturais

1. PostgreSQL é a fonte de verdade; Redis guarda somente idempotência rápida, locks, buffers e filas.
2. Adapters encapsulam toda diferença entre Meta e UAZAPI.
3. O payload bruto é persistido antes da normalização; as restrições únicas do banco complementam o Redis.
4. Webhooks e callbacks internos são fail-closed: segredo ausente ou inválido é rejeitado.
5. `INBOUND_OWNER=LEGACY` é o padrão seguro e impede disparo de automações pelo CRM; `LEGACY_N8N` permanece aceito como alias de compatibilidade.
6. Campanhas reais começam desabilitadas e exigem consentimento válido, template utilizável, aprovação administrativa e `CAMPAIGN_REAL_SEND_ENABLED=true`.
7. Credenciais persistidas são cifradas por AES-256-GCM; segredos nunca são devolvidos à interface.
8. O telefone canônico é E.164, preservando o valor de origem para auditoria.
9. O agente de IA permanece no n8n durante a transição; o CRM passa a controlar entrada, persistência, pausa e envio.

### Risco encontrado no legado

O nó `Origem válida?` aceita o webhook quando `webhookSecret` está vazio. A implementação nova não replica essa falha: em ambientes não-testes, configuração ausente recusa a chamada.

## Progresso

- [x] Auditoria e backup do workflow.
- [x] Fundação do monorepo e banco.
- [x] Webhooks e providers.
- [x] Caixa de entrada e tempo real.
- [x] Integração n8n e ingresso migrado seguro.
- [x] Funil, campanhas e dashboards.
- [x] Testes, build e documentação final.

## Validação executada

| Verificação | Resultado em 2026-08-01 |
|---|---|
| `pnpm install` | passou |
| `pnpm lint` | 11 tarefas Turbo passaram |
| `pnpm typecheck` | 11 tarefas Turbo passaram |
| `pnpm test` | 42 testes unitários/contratuais passaram |
| `pnpm build` | 7 pacotes passaram; Next gerou `/`, `/[section]`, `/login` e `/reset-password` |
| `pnpm test:e2e` | 6 cenários Playwright passaram em desktop e mobile |
| `prisma validate` | schema válido |
| JSON n8n | original, backup e ingresso migrado válidos |
| Integridade do legado | original e backup com SHA-256 `530684D0ED01F0330C191882A33E0B791AF2A9B3240D590828EFC3ACD51BD6BE` |
| Varredura de segredos | código novo sem literais com formato de credencial |
| Compose | configuração válida; 8 serviços definidos, 7 contínuos ativos/saudáveis e `migrations` concluído com exit 0 |

O build em Windows emitiu apenas um aviso não bloqueante do cache do Turbo sobre o nome longo de um link no `standalone` do Next. O Prisma 6 também avisa que a configuração de seed no `package.json` mudará no Prisma 7; a versão atual permanece fixa e funcional.

## Limites verificados, sem declaração indevida de funcionamento

- Docker Desktop está instalado fora do `PATH` padrão e foi usado pelo caminho absoluto. O Compose real, a migration, o seed e o health integrado foram executados; PostgreSQL, Redis, MinIO, API e n8n ficaram saudáveis, web e worker ativos e `migrations` terminou com exit 0.
- Não foram fornecidas credenciais novas de Meta ou UAZAPI nem números internos autorizados. Esses contratos foram validados por fixtures HMAC locais; nenhum envio externo real foi realizado.
- O ingresso em `n8n/migrated/` está deliberadamente inativo. A cópia automática de 135 nós com credenciais/IDs dependentes da instalação não seria segura; o roteiro identifica exatamente quais blocos preservar e como ligá-los ao contrato normalizado.
- O JSON legado contém uma credencial antiga. O arquivo exigido permanece intacto, mas tanto ele quanto o backup JSON estão excluídos do Git e do contexto Docker. Revogue/rotacione a credencial antes da implantação.
- O callback HMAC de recuperação de senha precisa ser ligado a um provedor de e-mail autorizado em produção.

## Reorientação para n8n primário — implementação concluída em 2026-08-01

Esta seção substitui as decisões históricas acima sobre `LEGACY`/CRM como proprietário do inbound. O modo vigente é `AUTOMATION_ENGINE=N8N`, `INBOUND_OWNER=N8N`; aliases legados apenas avisam depreciação.

- [x] Arquitetura canônica `UAZAPI → n8n → CRM → worker técnico → UAZAPI` implementada.
- [x] CRM deixou de inferir opt-out, responder, classificar, escolher menu/loja/quantidade, agendar follow-up e iniciar campanha por conta própria.
- [x] Worker reduzido às filas `outbound-transport`, `campaign-transport` e entregas técnicas.
- [x] Migração `202608010002_n8n_primary_automation` aplicada sem reset: geração/estado permanente, `sourceMessageId`, `responseId`, resposta principal única, eventos enriquecidos e `SIMULATED`.
- [x] HMAC `X-N8N-*`, timestamp, replay, payload validado e IDs de evento aplicados aos callbacks internos.
- [x] Contexto consultável, mudança de estado, consentimento/supressão, handoff, eventos, proxy técnico de mídia e solicitação de transporte implementados.
- [x] `automationGeneration` revalidada antes da solicitação e antes do provider.
- [x] Redis n8n isolado do Redis CRM por serviço/volume/rede.
- [x] Workflow `03-n8n-primary-automation` criado com 68 nós e importado `active=false`.
- [x] Workflow original preservado com SHA-256 `530684D0ED01F0330C191882A33E0B791AF2A9B3240D590828EFC3ACD51BD6BE`.
- [x] Smoke real n8n → CRM passou em dry run: inbound, contato, conversa, decisão, resposta simulada, duplicidade, HUMAN, retomada, geração obsoleta e zero transporte externo.
- [x] Smoke integrado do CRM passou em 22 etapas, incluindo campanha iniciada exclusivamente por callback assinado do n8n.
- [x] Indicadores administrativos agora vêm da API e expõem motor/inbound/webhook/travas/dry-run/canário/últimos eventos.
- [x] Documentação de arquitetura, workflows, integração, dry run, UAZAPI, campanhas, canário, cutover, rollback e rotação atualizada.

### Pendências externas para canário

- [ ] Rotacionar todos os segredos mostrados em anexos e os valores locais anteriores; não foram reutilizados.
- [ ] Associar credenciais novas de Redis n8n, OpenAI e memória aos nós importados.
- [ ] Configurar token UAZAPI novo somente no backend CRM e validar o proxy de áudio com mídia real.
- [ ] Definir um único número interno em `CANARY_PHONE_NUMBERS` e homologar o provider real.
- [ ] Executar cutover controlado entre workflow antigo e `03`; campanhas permanecem bloqueadas.

Nenhuma chamada externa foi realizada nesta etapa. A stack está pronta para a preparação de canário após as pendências externas; não está declarada pronta para produção ampla.

### Validação final executada

| Comando/evidência | Resultado |
|---|---|
| `pnpm check` | lint 11/11, typecheck 11/11, 68 testes e build 7/7 passaram |
| `pnpm test:integration` | 22 etapas passaram |
| `node scripts/n8n-primary-smoke-test.ts` | passou; restaurou workflow inativo |
| `pnpm prisma validate` | schema válido |
| `docker compose config` | válido |
| `docker compose ps -a` | PostgreSQL, Redis CRM, Redis n8n, MinIO, API e n8n saudáveis; web/worker ativos; migrations exit 0 |
| Workflow novo | 68 nós, zero conexão pendente, sem credencial/token UAZAPI, `active=false` e nenhum workflow publicado |
| Workflow original | SHA-256 esperado confirmado |

Avisos não bloqueantes: depreciação futura da configuração Prisma 6, aviso de cache/link longo do Next/Turbo e aviso do Node ao executar TypeScript diretamente. Nenhum deles alterou o resultado dos testes.
