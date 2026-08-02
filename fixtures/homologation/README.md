# Fixtures de homologação

Todos os payloads usam identificadores e telefones sintéticos. O smoke test substitui `{{RUN_ID}}`, serializa o JSON exatamente uma vez e calcula HMAC em memória com os segredos locais do `.env`.

Casos inválidos reutilizam estes payloads com assinatura incorreta, timestamp expirado ou identificador repetido. Nenhuma assinatura ou credencial é persistida neste diretório.
