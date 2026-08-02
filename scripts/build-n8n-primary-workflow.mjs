import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const nodes = [];
const connections = {};
let idCounter = 1;
const id = () => `30000000-0000-4000-8000-${String(idCounter++).padStart(12, "0")}`;
const add = (name, type, parameters, position, typeVersion = 2, extra = {}) => {
  nodes.push({ parameters, id: id(), name, type, typeVersion, position, ...extra });
};
const link = (from, to, output = 0, input = 0, connectionType = "main") => {
  connections[from] ??= { [connectionType]: [] };
  connections[from][connectionType] ??= [];
  while (connections[from][connectionType].length <= output) connections[from][connectionType].push([]);
  connections[from][connectionType][output].push({ node: to, type: connectionType, index: input });
};
const ifParams = (leftValue, operation = "true", rightValue) => ({
  conditions: {
    options: { caseSensitive: true, typeValidation: "strict", version: 3 },
    conditions: [{ leftValue, ...(rightValue === undefined ? {} : { rightValue }), operator: { type: typeof rightValue === "string" ? "string" : "boolean", operation, singleValue: rightValue === undefined } }],
    combinator: "and",
  },
  options: {},
});
const hmacCode = (bodyExpression, eventExpression, includeWorkspace = true) => `const crypto = require('crypto');
const body = ${bodyExpression};
const eventId = ${eventExpression};
const timestamp = String(Date.now());
const raw = JSON.stringify(body);
const secret = String($env.N8N_CALLBACK_SECRET || '');
if (!secret) throw new Error('N8N_CALLBACK_SECRET não configurado');
const signature = crypto.createHmac('sha256', secret).update(timestamp + '.' + raw).digest('hex');
return [{json:{request:{body,raw,eventId,timestamp,signature${includeWorkspace ? ",workspaceId: body.workspaceId || $('Registrar inbound no CRM').first().json.workspaceId" : ""}}}}];`;
const httpHeaders = (workspace = true) => ({ parameters: [
  { name: "Content-Type", value: "application/json" },
  { name: "X-N8N-Timestamp", value: "={{ $json.request.timestamp }}" },
  { name: "X-N8N-Signature", value: "={{ $json.request.signature }}" },
  { name: "X-N8N-Event-Id", value: "={{ $json.request.eventId }}" },
  ...(workspace ? [{ name: "X-Workspace-Id", value: "={{ $json.request.workspaceId }}" }] : []),
] });
const postNode = (url, workspace = true) => ({ method: "POST", url, sendHeaders: true, headerParameters: httpHeaders(workspace), sendBody: true, contentType: "raw", rawContentType: "application/json", body: "={{ $json.request.raw }}", options: {} });

add("Webhook UAZAPI primário", "n8n-nodes-base.webhook", { httpMethod: "POST", path: "sucupira-uazapi-primary", responseMode: "onReceived", responseData: "allEntries", options: { responseCode: 202 } }, [0, 0], 2, { webhookId: "sucupira-uazapi-primary" });
add("Validar e normalizar UAZAPI", "n8n-nodes-base.code", { jsCode: `const envelope = $json.body || $json;
const root = envelope.body || envelope;
const message = root.message || {};
const chat = root.chat || {};
const instance = String(root.instanceName || envelope.instanceName || '');
const messageId = String(message.messageid || message.messageId || '');
const chatId = String(message.chatid || message.chatId || '');
const isGroup = Boolean(message.isGroup || /@g\.us$/.test(chatId));
const fromMe = Boolean(message.fromMe);
const wasSentByApi = Boolean(message.wasSentByApi);
const typeRaw = String(message.messageType || message.type || 'UNKNOWN').toUpperCase();
const type = typeRaw.includes('AUDIO') ? 'AUDIO' : typeRaw.includes('IMAGE') ? 'IMAGE' : typeRaw.includes('DOCUMENT') ? 'DOCUMENT' : typeRaw.includes('VIDEO') ? 'VIDEO' : typeRaw.includes('BUTTON') || typeRaw.includes('LIST') ? 'INTERACTIVE' : typeRaw.includes('CONVERSATION') || typeRaw.includes('TEXT') ? 'TEXT' : 'UNKNOWN';
const phone = chatId.replace(/@.+$/, '').replace(/\D/g, '');
const seconds = Number(message.timestamp || root.timestamp || Date.now() / 1000);
const occurredAt = new Date(seconds > 100000000000 ? seconds : seconds * 1000).toISOString();
const eventId = 'uaz:' + instance + ':' + messageId;
const valid = Boolean(instance && messageId && chatId && phone && !isGroup && !(fromMe && wasSentByApi));
return [{json:{valid,ignoreReason:!instance||!messageId||!chatId?'invalid-payload':isGroup?'group':fromMe&&wasSentByApi?'provider-api-echo':'',dedupKey:'n8n:uaz:dedup:'+instance+':'+messageId,bufferKey:'n8n:uaz:buffer:'+instance+':'+chatId,inbound:{eventId,provider:'UAZAPI',providerAccountId:instance,providerMessageId:messageId,chatId,phone,contactName:String(message.senderName||chat.lead_name||'')||null,messageType:type,text:message.text||message.content||null,interactiveId:message.buttonOrListid||null,fromMe,wasSentByApi,isGroup,occurredAt,rawPayload:envelope}}}];` }, [240, 0]);
add("Payload processável?", "n8n-nodes-base.if", ifParams("={{ $json.valid }}"), [480, 0], 2.2);
add("Dry run ativo?", "n8n-nodes-base.if", ifParams("={{ $env.N8N_DRY_RUN !== 'false' }}"), [720, -120], 2.2);
add("Deduplicação permanente no CRM (dry run)", "n8n-nodes-base.noOp", {}, [960, -240], 1);
add("Redis n8n - deduplicar messageId", "n8n-nodes-base.redis", { operation: "incr", key: "={{ $('Validar e normalizar UAZAPI').first().json.dedupKey }}", expire: true, ttl: 86400 }, [960, -40], 1, { credentials: { redis: { id: "N8N_PRIMARY_REDIS_CREDENTIAL_ID", name: "N8N Primary Redis" } } });
add("Primeira execução Redis?", "n8n-nodes-base.if", ifParams("={{ Number($json) === 1 }}"), [1180, -40], 2.2);
add("Preparar registro inbound", "n8n-nodes-base.code", { jsCode: hmacCode("$('Validar e normalizar UAZAPI').first().json.inbound", "$('Validar e normalizar UAZAPI').first().json.inbound.eventId", false) }, [1400, -200]);
add("Registrar inbound no CRM", "n8n-nodes-base.httpRequest", postNode("={{ $env.CRM_API_URL + '/internal/n8n/events/inbound' }}", false), [1640, -200], 4.2, { onError: "continueErrorOutput" });
add("Preparar consulta de contexto", "n8n-nodes-base.code", { jsCode: hmacCode("{}", "'context:' + $('Registrar inbound no CRM').first().json.messageId") }, [1880, -200]);
add("Consultar contexto CRM", "n8n-nodes-base.httpRequest", { method: "GET", url: "={{ $env.CRM_API_URL + '/internal/n8n/conversations/' + $('Registrar inbound no CRM').first().json.conversationId + '/context' }}", sendHeaders: true, headerParameters: httpHeaders(true), options: {} }, [2120, -200], 4.2);
add("ACTIVE e conversa aberta?", "n8n-nodes-base.if", ifParams("={{ $json.automatable === true }}"), [2360, -200], 2.2);
add("Buffer em dry run?", "n8n-nodes-base.if", ifParams("={{ $env.N8N_DRY_RUN !== 'false' }}"), [2580, -300], 2.2);
add("Aguardar buffer sintético", "n8n-nodes-base.wait", { amount: 1 }, [2800, -420], 1.1);
add("Redis n8n - guardar fragmento", "n8n-nodes-base.redis", { operation: "push", list: "={{ $('Validar e normalizar UAZAPI').first().json.bufferKey }}", messageData: "={{ JSON.stringify({ id: $('Registrar inbound no CRM').first().json.messageId, text: $('Validar e normalizar UAZAPI').first().json.inbound.text, ts: Date.now() }) }}", tail: true }, [2800, -240], 1, { credentials: { redis: { id: "N8N_PRIMARY_REDIS_CREDENTIAL_ID", name: "N8N Primary Redis" } } });
add("Buffer de aproximadamente 9 segundos", "n8n-nodes-base.wait", { amount: 9 }, [3020, -240], 1.1);
add("Redis n8n - buscar fragmentos", "n8n-nodes-base.redis", { operation: "get", propertyName: "bufferedMessages", key: "={{ $('Validar e normalizar UAZAPI').first().json.bufferKey }}", options: {} }, [3240, -240], 1, { credentials: { redis: { id: "N8N_PRIMARY_REDIS_CREDENTIAL_ID", name: "N8N Primary Redis" } } });
add("Agregar fragmentos do buffer", "n8n-nodes-base.code", { jsCode: `const raw=$json.bufferedMessages;
let values=Array.isArray(raw)?raw:raw?[raw]:[];
const parsed=values.map(value=>{try{return typeof value==='string'?JSON.parse(value):value}catch{return {text:String(value||'')}}});
return [{json:{bufferedText:parsed.map(item=>String(item.text||'').trim()).filter(Boolean).join(' ')}}];` }, [3460, -240]);
add("Redis n8n - limpar buffer consumido", "n8n-nodes-base.redis", { operation: "delete", key: "={{ $('Validar e normalizar UAZAPI').first().json.bufferKey }}" }, [3680, -240], 1, { credentials: { redis: { id: "N8N_PRIMARY_REDIS_CREDENTIAL_ID", name: "N8N Primary Redis" } } });
add("Mensagem é áudio?", "n8n-nodes-base.if", ifParams("={{ $('Validar e normalizar UAZAPI').first().json.inbound.messageType === 'AUDIO' }}"), [3900, -320], 2.2);
add("Áudio em dry run?", "n8n-nodes-base.if", ifParams("={{ $env.N8N_DRY_RUN !== 'false' }}"), [4120, -420], 2.2);
add("Transcrição sintética apenas no dry run", "n8n-nodes-base.code", { jsCode: "const raw=$('Validar e normalizar UAZAPI').first().json.inbound.rawPayload||{}; return [{json:{transcript:raw.syntheticTranscript||$('Validar e normalizar UAZAPI').first().json.inbound.text||'[áudio sem transcrição sintética]'}}];" }, [4340, -520]);
add("Assinar download técnico de mídia", "n8n-nodes-base.code", { jsCode: hmacCode("{}", "'media:' + $('Registrar inbound no CRM').first().json.messageId") }, [4340, -340]);
add("Baixar mídia via CRM", "n8n-nodes-base.httpRequest", { method: "GET", url: "={{ $env.CRM_API_URL + '/internal/n8n/messages/' + $('Registrar inbound no CRM').first().json.messageId + '/media' }}", sendHeaders: true, headerParameters: httpHeaders(true), options: { response: { response: { responseFormat: "file" } } } }, [4560, -340], 4.2);
add("Transcrever áudio com OpenAI", "@n8n/n8n-nodes-langchain.openAi", { resource: "audio", operation: "transcribe", options: {} }, [4780, -340], 2.3, { credentials: { openAiApi: { id: "N8N_PRIMARY_OPENAI_CREDENTIAL_ID", name: "N8N Primary OpenAI" } } });
add("Classificador determinístico", "n8n-nodes-base.code", { jsCode: `let text=String($('Validar e normalizar UAZAPI').first().json.inbound.text||'');
try { if ($('Agregar fragmentos do buffer').isExecuted) text=$('Agregar fragmentos do buffer').first().json.bufferedText||text; } catch {}
try { if ($('Transcrição sintética apenas no dry run').isExecuted) text=$('Transcrição sintética apenas no dry run').first().json.transcript; } catch {}
try { if ($('Transcrever áudio com OpenAI').isExecuted) text=$('Transcrever áudio com OpenAI').first().json.text||text; } catch {}
const normalized=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
let intent='AI', response='', action='NONE', state=null, quantity=null, store=null, consent=null, link=null, needsAi=true, type='TEXT', interactive=null;
const quantityMatch=normalized.match(/(?:^|\s)(1|2|3|4|5|6|9|12)(?:\s|$)/);
if (/nao quero|sair da lista|parar|descadastrar|stop/.test(normalized)){intent='OPT_OUT';response='Tudo certo. Você não receberá novas promoções.';action='CONSENT';consent='REVOKED';needsAi=false;}
else if (/sim.*(quero|aceito)|quero receber/.test(normalized)){intent='OPT_IN';response='Consentimento registrado. Obrigada!';action='CONSENT';consent='GRANTED';needsAi=false;}
else if (/atendente|falar com.*pessoa|reclam|reembolso|pedido/.test(normalized)){intent='HANDOFF';response='Vou encaminhar você para nossa equipe.';action='HANDOFF';needsAi=false;}
else if (quantityMatch){intent='QUANTITY';quantity=Number(quantityMatch[1]);state='waiting_store';action='STATE';response='Escolha onde prefere comprar: Site, Mercado Livre ou Shopee.';type='INTERACTIVE';interactive={kind:'button',choices:[{id:'SITE',title:'Site'},{id:'MERCADO_LIVRE',title:'Mercado Livre'},{id:'SHOPEE',title:'Shopee'}]};needsAi=false;}
else if (/mercado livre|shopee|\bsite\b/.test(normalized)){intent='STORE';store=/shopee/.test(normalized)?'SHOPEE':/mercado livre/.test(normalized)?'MERCADO_LIVRE':'SITE';state='main_menu';action='STATE';link=store==='SITE'?String($env.STORE_LINK_SITE||''):store==='MERCADO_LIVRE'?String($env.STORE_LINK_MERCADO_LIVRE||''):String($env.STORE_LINK_SHOPEE||'');response=link?'Aqui está o link oficial: '+link:'A loja foi registrada. Um atendente poderá confirmar o link oficial.';needsAi=false;}
else if (/preco|valor|quanto custa/.test(normalized)){intent='PRICE';response='Temos kits com 2, 3, 4, 5, 6, 9 ou 12 garrafas. Qual quantidade você deseja consultar?';state='waiting_quantity';action='STATE';type='INTERACTIVE';interactive={kind:'list',choices:[1,2,3,4,5,6,9,12].map(v=>({id:String(v),title:v+' garrafas'}))};needsAi=false;}
else if (/como tomar|dose|dosagem/.test(normalized)){intent='USAGE';response='A quantidade diária varia conforme a intensidade do desconforto e deve respeitar o rótulo. Posso mostrar as orientações de uso.';needsAi=false;}
else if (/menu|opcoes|oi|ola|bom dia|boa tarde|boa noite/.test(normalized)){intent='MENU';response='Olá! Como posso ajudar com a Sucupira Naturale?';type='INTERACTIVE';interactive={kind:'list',choices:[{id:'PRODUCT',title:'Conhecer o produto'},{id:'PRICE',title:'Ver preços'},{id:'USAGE',title:'Como usar'},{id:'BUY',title:'Comprar'}]};needsAi=false;}
return [{json:{text,normalized,intent,response,action,state,quantity,store,consent,link,needsAi,type,interactive}}];` }, [5000, -320]);
add("Precisa do agente de IA?", "n8n-nodes-base.if", ifParams("={{ $json.needsAi }}"), [3720, -260], 2.2);
add("IA em dry run?", "n8n-nodes-base.if", ifParams("={{ $env.N8N_DRY_RUN !== 'false' }}"), [3940, -360], 2.2);
add("Resposta simulada do agente no dry run", "n8n-nodes-base.code", { jsCode: "return [{json:{...$('Classificador determinístico').first().json,intent:'AI',response:'Resposta simulada pelo n8n para validar o contrato do agente.',action:'NONE',needsAi:false,type:'TEXT'}}];" }, [4160, -460]);
add("Agente de IA", "@n8n/n8n-nodes-langchain.agent", { promptType: "define", text: "={{ $('Classificador determinístico').first().json.text }}", options: { systemMessage: "Você é a assistente da Sucupira Naturale. Responda em português simples, sem prometer cura, sem inventar preços ou links e encaminhe riscos médicos/pedidos para atendimento humano. Retorne JSON com replyText, needsHuman e needsMenu." } }, [4160, -300], 3.1);
add("Modelo OpenAI do agente", "@n8n/n8n-nodes-langchain.lmChatOpenAi", { model: { __rl: true, value: "gpt-5.5", mode: "list", cachedResultName: "gpt-5.5" }, responsesApiEnabled: false, options: {} }, [4160, -80], 1.3, { credentials: { openAiApi: { id: "N8N_PRIMARY_OPENAI_CREDENTIAL_ID", name: "N8N Primary OpenAI" } } });
add("Memória curta PostgreSQL", "@n8n/n8n-nodes-langchain.memoryPostgresChat", { sessionIdType: "customKey", sessionKey: "={{ $('Registrar inbound no CRM').first().json.conversationId }}", contextWindowLength: 10 }, [4380, -80], 1.4, { credentials: { postgres: { id: "N8N_PRIMARY_MEMORY_DB_CREDENTIAL_ID", name: "N8N Primary Memory DB" } } });
add("Validar resposta da IA", "n8n-nodes-base.code", { jsCode: "let value=$json.output||$json.text||$json; try{if(typeof value==='string')value=JSON.parse(value)}catch{}; return [{json:{...$('Classificador determinístico').first().json,intent:'AI',response:String(value.replyText||value.output||value||'Não consegui responder com segurança.'),action:value.needsHuman?'HANDOFF':'NONE',needsAi:false,type:'TEXT'}}];" }, [4400, -300]);
add("Resposta determinística e menus", "n8n-nodes-base.code", { jsCode: "return [{json:$json}];" }, [3940, -160]);
add("Decisão exige estado permanente?", "n8n-nodes-base.if", ifParams("={{ $json.action === 'STATE' }}"), [4640, -260], 2.2);
add("Assinar atualização de estado", "n8n-nodes-base.code", { jsCode: hmacCode("{automationGeneration:$('Consultar contexto CRM').first().json.automationGeneration,state:$json.state,selectedQuantity:$json.quantity,selectedStore:$json.store,lastPurchaseLink:$json.link||undefined,metadata:{intent:$json.intent}}", "'state:' + $('Registrar inbound no CRM').first().json.messageId") }, [4860, -420]);
add("Persistir quantidade loja link e pipeline", "n8n-nodes-base.httpRequest", { ...postNode("={{ $env.CRM_API_URL + '/internal/n8n/conversations/' + $('Registrar inbound no CRM').first().json.conversationId + '/state' }}"), method: "PATCH" }, [5080, -420], 4.2);
add("Decisão é consentimento?", "n8n-nodes-base.if", ifParams("={{ $json.action === 'CONSENT' }}"), [4860, -180], 2.2);
add("Assinar opt-in ou opt-out", "n8n-nodes-base.code", { jsCode: hmacCode("{purpose:'MARKETING',status:$json.consent,sourceMessageId:$('Registrar inbound no CRM').first().json.messageId,responseText:$('Classificador determinístico').first().json.text,occurredAt:$('Validar e normalizar UAZAPI').first().json.inbound.occurredAt,evidence:{intent:$json.intent}}", "'consent:' + $('Registrar inbound no CRM').first().json.messageId") }, [5080, -220]);
add("Persistir opt-in opt-out e supressão", "n8n-nodes-base.httpRequest", postNode("={{ $env.CRM_API_URL + '/internal/n8n/contacts/' + $('Registrar inbound no CRM').first().json.contactId + '/consents' }}"), [5300, -220], 4.2);
add("Decisão é handoff?", "n8n-nodes-base.if", ifParams("={{ $json.action === 'HANDOFF' }}"), [5080, 0], 2.2);
add("Assinar handoff", "n8n-nodes-base.code", { jsCode: hmacCode("{automationGeneration:$('Consultar contexto CRM').first().json.automationGeneration,reason:'Solicitado pela decisão do n8n'}", "'handoff:' + $('Registrar inbound no CRM').first().json.messageId") }, [5300, -20]);
add("Registrar handoff no CRM", "n8n-nodes-base.httpRequest", postNode("={{ $env.CRM_API_URL + '/internal/n8n/conversations/' + $('Registrar inbound no CRM').first().json.conversationId + '/handoff' }}"), [5520, -20], 4.2);
add("Preparar evento de decisão", "n8n-nodes-base.code", { jsCode: hmacCode("{eventId:'decision:'+$('Registrar inbound no CRM').first().json.messageId,conversationId:$('Registrar inbound no CRM').first().json.conversationId,sourceMessageId:$('Registrar inbound no CRM').first().json.messageId,workflowId:'03-n8n-primary-automation',executionId:String($execution.id),intent:$('Classificador determinístico').first().json.intent,decisionType:$('Classificador determinístico').first().json.needsAi?'AI':'DETERMINISTIC',result:$('Classificador determinístico').first().json.action==='HANDOFF'?'HANDOFF':'RESPONSE_REQUESTED',metadata:{dryRun:$env.N8N_DRY_RUN!=='false'}}", "'decision:' + $('Registrar inbound no CRM').first().json.messageId") }, [5740, -260]);
add("Registrar decisão da automação", "n8n-nodes-base.httpRequest", postNode("={{ $env.CRM_API_URL + '/internal/n8n/automation-events' }}"), [5960, -260], 4.2);
add("Reconsultar contexto antes do envio", "n8n-nodes-base.code", { jsCode: hmacCode("{}", "'pre-send-context:' + $('Registrar inbound no CRM').first().json.messageId") }, [6180, -260]);
add("Contexto imediatamente antes do envio", "n8n-nodes-base.httpRequest", { method: "GET", url: "={{ $env.CRM_API_URL + '/internal/n8n/conversations/' + $('Registrar inbound no CRM').first().json.conversationId + '/context' }}", sendHeaders: true, headerParameters: httpHeaders(true), options: {} }, [6400, -260], 4.2);
add("Ainda pode responder?", "n8n-nodes-base.if", ifParams("={{ $json.automatable === true && $json.automationGeneration === $('Consultar contexto CRM').first().json.automationGeneration }}"), [6620, -260], 2.2);
add("Assinar solicitação de envio", "n8n-nodes-base.code", { jsCode: `const crypto=require('crypto');
const decision=$('Classificador determinístico').first().json;
const conversation=$('Registrar inbound no CRM').first().json;
const responseId=crypto.createHash('sha256').update(conversation.conversationId+conversation.messageId+'03-n8n-primary-automation:'+decision.type).digest('hex');
${hmacCode("{eventId:'send:'+responseId,conversationId:conversation.conversationId,sourceMessageId:conversation.messageId,responseId,automationGeneration:$('Consultar contexto CRM').first().json.automationGeneration,type:decision.type,text:decision.response,interactive:decision.interactive||null,attachments:[],metadata:{origin:'N8N',workflowId:'03-n8n-primary-automation',executionId:String($execution.id),intent:decision.intent,promotional:false}}", "'send:' + responseId").replace("const crypto = require('crypto');\n","").replace("return [{json:{request:","return [{json:{responseId,request:")}` }, [6840, -360]);
add("Solicitar transporte seguro ao CRM", "n8n-nodes-base.httpRequest", postNode("={{ $env.CRM_API_URL + '/internal/n8n/messages/send' }}"), [7060, -360], 4.2, { onError: "continueErrorOutput" });
add("Registrar conclusão do webhook", "n8n-nodes-base.noOp", {}, [7280, -360], 1);
add("Aguardar follow-up no n8n", "n8n-nodes-base.wait", { amount: 30, unit: "minutes" }, [7280, -560], 1.1);
add("Assinar rechecagem do follow-up", "n8n-nodes-base.code", { jsCode: hmacCode("{}", "'followup-context:' + $('Registrar inbound no CRM').first().json.messageId") }, [7500, -560]);
add("Reconsultar contexto do follow-up", "n8n-nodes-base.httpRequest", { method: "GET", url: "={{ $env.CRM_API_URL + '/internal/n8n/conversations/' + $('Registrar inbound no CRM').first().json.conversationId + '/context' }}", sendHeaders: true, headerParameters: httpHeaders(true), options: {} }, [7720, -560], 4.2);
add("Follow-up ainda permitido?", "n8n-nodes-base.if", ifParams("={{ $json.automatable === true && $json.automationGeneration === $('Consultar contexto CRM').first().json.automationGeneration && $json.marketingConsent === 'PENDING' && $json.recentMessages.filter(message => message.direction === 'INBOUND').at(-1)?.id === $('Registrar inbound no CRM').first().json.messageId }}"), [7940, -560], 2.2);
add("Assinar convite de consentimento", "n8n-nodes-base.code", { jsCode: `const crypto=require('crypto');
const conversation=$('Registrar inbound no CRM').first().json;
const responseId=crypto.createHash('sha256').update(conversation.conversationId+conversation.messageId+'03-n8n-primary-automation:consent-followup').digest('hex');
${hmacCode("{eventId:'send:'+responseId,conversationId:conversation.conversationId,sourceMessageId:conversation.messageId,responseId,automationGeneration:$('Consultar contexto CRM').first().json.automationGeneration,type:'TEXT',text:'Você gostaria de receber novidades e promoções da Sucupira Naturale? Responda SIM ou NÃO.',interactive:null,attachments:[],primary:false,metadata:{origin:'N8N',workflowId:'03-n8n-primary-automation',executionId:String($execution.id),intent:'CONSENT_INVITE',promotional:false}}", "'send:' + responseId").replace("const crypto = require('crypto');\n", "").replace("return [{json:{request:", "return [{json:{responseId,request:")}` }, [8160, -660]);
add("Solicitar follow-up seguro ao CRM", "n8n-nodes-base.httpRequest", postNode("={{ $env.CRM_API_URL + '/internal/n8n/messages/send' }}"), [8380, -660], 4.2);
add("Encerrar follow-up sem envio", "n8n-nodes-base.noOp", {}, [8160, -460], 1);
add("Encerrar sem automação", "n8n-nodes-base.noOp", {}, [2800, 120], 1);
add("Registrar conflito ou estado alterado", "n8n-nodes-base.noOp", {}, [6840, -120], 1);
add("Agendamento de campanhas pelo n8n", "n8n-nodes-base.scheduleTrigger", { rule: { interval: [{ field: "minutes", minutesInterval: 5 }] } }, [0, 520], 1.2);
add("Assinar consulta de campanhas", "n8n-nodes-base.code", { jsCode: hmacCode("{}", "'campaign-scan:' + Date.now()").replace("body.workspaceId || $('Registrar inbound no CRM').first().json.workspaceId", "$env.N8N_CRM_WORKSPACE_ID") }, [240, 520]);
add("Consultar campanhas aprovadas", "n8n-nodes-base.httpRequest", { method: "GET", url: "={{ $env.CRM_API_URL + '/internal/n8n/campaigns/actionable' }}", sendHeaders: true, headerParameters: httpHeaders(true), options: {} }, [480, 520], 4.2);
add("Separar campanhas acionáveis", "n8n-nodes-base.code", { jsCode: "return ($json.campaigns||[]).map(campaign=>({json:campaign}));" }, [720, 520]);
add("Assinar início decidido pelo n8n", "n8n-nodes-base.code", { jsCode: hmacCode("{eventId:'campaign-start:'+$json.id}", "'campaign-start:' + $json.id").replace("body.workspaceId || $('Registrar inbound no CRM').first().json.workspaceId", "$env.N8N_CRM_WORKSPACE_ID") }, [960, 520]);
add("Solicitar materialização e transporte", "n8n-nodes-base.httpRequest", postNode("={{ $env.CRM_API_URL + '/internal/n8n/campaigns/' + $('Separar campanhas acionáveis').item.json.id + '/start' }}"), [1200, 520], 4.2);
add("Campanha materializada; transporte técnico no CRM", "n8n-nodes-base.noOp", {}, [1440, 520], 1);
add("Arquitetura e credenciais", "n8n-nodes-base.stickyNote", { content: "N8N É O MOTOR EXCLUSIVO\n\nUAZAPI → n8n → CRM → provider.\n\nCadastre credenciais novas para Redis isolado, OpenAI e memória antes do canário. Não adicione token UAZAPI neste workflow. O CRM executa todo transporte físico. Mantenha active=false e N8N_DRY_RUN=true até o checklist de cutover.", height: 300, width: 520 }, [2000, -700], 1);

link("Webhook UAZAPI primário", "Validar e normalizar UAZAPI");
link("Validar e normalizar UAZAPI", "Payload processável?");
link("Payload processável?", "Dry run ativo?", 0); link("Payload processável?", "Encerrar sem automação", 1);
link("Dry run ativo?", "Deduplicação permanente no CRM (dry run)", 0); link("Dry run ativo?", "Redis n8n - deduplicar messageId", 1);
link("Deduplicação permanente no CRM (dry run)", "Preparar registro inbound");
link("Redis n8n - deduplicar messageId", "Primeira execução Redis?"); link("Primeira execução Redis?", "Preparar registro inbound", 0); link("Primeira execução Redis?", "Encerrar sem automação", 1);
link("Preparar registro inbound", "Registrar inbound no CRM"); link("Registrar inbound no CRM", "Preparar consulta de contexto"); link("Registrar inbound no CRM", "Encerrar sem automação", 1); link("Preparar consulta de contexto", "Consultar contexto CRM"); link("Consultar contexto CRM", "ACTIVE e conversa aberta?");
link("ACTIVE e conversa aberta?", "Buffer em dry run?", 0); link("ACTIVE e conversa aberta?", "Encerrar sem automação", 1);
link("Buffer em dry run?", "Aguardar buffer sintético", 0); link("Buffer em dry run?", "Redis n8n - guardar fragmento", 1);
link("Aguardar buffer sintético", "Mensagem é áudio?");
link("Redis n8n - guardar fragmento", "Buffer de aproximadamente 9 segundos"); link("Buffer de aproximadamente 9 segundos", "Redis n8n - buscar fragmentos"); link("Redis n8n - buscar fragmentos", "Agregar fragmentos do buffer"); link("Agregar fragmentos do buffer", "Redis n8n - limpar buffer consumido"); link("Redis n8n - limpar buffer consumido", "Mensagem é áudio?");
link("Mensagem é áudio?", "Áudio em dry run?", 0); link("Mensagem é áudio?", "Classificador determinístico", 1);
link("Áudio em dry run?", "Transcrição sintética apenas no dry run", 0); link("Áudio em dry run?", "Assinar download técnico de mídia", 1);
link("Assinar download técnico de mídia", "Baixar mídia via CRM"); link("Baixar mídia via CRM", "Transcrever áudio com OpenAI"); link("Transcrição sintética apenas no dry run", "Classificador determinístico"); link("Transcrever áudio com OpenAI", "Classificador determinístico");
link("Classificador determinístico", "Precisa do agente de IA?"); link("Precisa do agente de IA?", "IA em dry run?", 0); link("Precisa do agente de IA?", "Resposta determinística e menus", 1);
link("IA em dry run?", "Resposta simulada do agente no dry run", 0); link("IA em dry run?", "Agente de IA", 1);
link("Agente de IA", "Validar resposta da IA"); link("Modelo OpenAI do agente", "Agente de IA", 0, 0, "ai_languageModel"); link("Memória curta PostgreSQL", "Agente de IA", 0, 0, "ai_memory");
for (const source of ["Resposta simulada do agente no dry run", "Validar resposta da IA", "Resposta determinística e menus"]) link(source, "Decisão exige estado permanente?");
link("Decisão exige estado permanente?", "Assinar atualização de estado", 0); link("Assinar atualização de estado", "Persistir quantidade loja link e pipeline"); link("Persistir quantidade loja link e pipeline", "Preparar evento de decisão");
link("Decisão exige estado permanente?", "Decisão é consentimento?", 1); link("Decisão é consentimento?", "Assinar opt-in ou opt-out", 0); link("Assinar opt-in ou opt-out", "Persistir opt-in opt-out e supressão"); link("Persistir opt-in opt-out e supressão", "Preparar evento de decisão");
link("Decisão é consentimento?", "Decisão é handoff?", 1); link("Decisão é handoff?", "Assinar handoff", 0); link("Assinar handoff", "Registrar handoff no CRM"); link("Registrar handoff no CRM", "Preparar evento de decisão"); link("Decisão é handoff?", "Preparar evento de decisão", 1);
link("Preparar evento de decisão", "Registrar decisão da automação"); link("Registrar decisão da automação", "Reconsultar contexto antes do envio"); link("Reconsultar contexto antes do envio", "Contexto imediatamente antes do envio"); link("Contexto imediatamente antes do envio", "Ainda pode responder?"); link("Ainda pode responder?", "Assinar solicitação de envio", 0); link("Ainda pode responder?", "Registrar conflito ou estado alterado", 1); link("Assinar solicitação de envio", "Solicitar transporte seguro ao CRM"); link("Solicitar transporte seguro ao CRM", "Registrar conclusão do webhook"); link("Solicitar transporte seguro ao CRM", "Aguardar follow-up no n8n"); link("Solicitar transporte seguro ao CRM", "Registrar conflito ou estado alterado", 1);
link("Aguardar follow-up no n8n", "Assinar rechecagem do follow-up"); link("Assinar rechecagem do follow-up", "Reconsultar contexto do follow-up"); link("Reconsultar contexto do follow-up", "Follow-up ainda permitido?"); link("Follow-up ainda permitido?", "Assinar convite de consentimento", 0); link("Follow-up ainda permitido?", "Encerrar follow-up sem envio", 1); link("Assinar convite de consentimento", "Solicitar follow-up seguro ao CRM");
link("Agendamento de campanhas pelo n8n", "Assinar consulta de campanhas"); link("Assinar consulta de campanhas", "Consultar campanhas aprovadas"); link("Consultar campanhas aprovadas", "Separar campanhas acionáveis"); link("Separar campanhas acionáveis", "Assinar início decidido pelo n8n"); link("Assinar início decidido pelo n8n", "Solicitar materialização e transporte"); link("Solicitar materialização e transporte", "Campanha materializada; transporte técnico no CRM");

const workflow = {
  id: "39ec0c2d-6dbe-4b20-91ec-37d330ac9a03",
  name: "Sucupira - n8n primário integrado ao CRM (INATIVO)",
  nodes,
  pinData: {},
  connections,
  active: false,
  settings: { executionOrder: "v1", saveExecutionProgress: true },
  tags: [],
};

writeFileSync(resolve(import.meta.dirname, "../n8n/migrated/03-n8n-primary-automation.json"), `${JSON.stringify(workflow, null, 2)}\n`, "utf8");
process.stdout.write(`Workflow gerado com ${nodes.length} nós e active=false.\n`);
