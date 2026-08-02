# UAZAPI

O webhook permanece apontado diretamente para o caminho de produção do n8n: `/webhook/sucupira-uazapi-primary`. Nunca altere o caminho canônico para `UAZAPI → CRM → n8n`.

O workflow valida `instanceName`, `messageid`, `chatid` e telefone; ignora `isGroup=true` e o eco `fromMe=true && wasSentByApi=true`. Mensagem manual (`fromMe=true` e não enviada pela API) pode ser registrada como origem humana, sem automação.

O token existe somente no backend (`UAZAPI_BASE_URL`, `UAZAPI_TOKEN`, `UAZAPI_WEBHOOK_SECRET`). Não há token, header credential ou base URL UAZAPI no workflow novo. Envio e download de mídia passam pelos adapters/endpoints técnicos do CRM.

Antes do canário, configure um novo token rotacionado, mapeie `instanceName` ao provider account/canal do workspace e troque o webhook para o workflow novo somente durante o cutover. O endpoint real não foi chamado nesta homologação.
