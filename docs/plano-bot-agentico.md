# Plano: bot agêntico multimodal no WhatsApp

**Objetivo:** fazer o bot de IA atual executar ações no CRM (ferramentas), entender áudio, imagem, PDF, documentos e planilhas, e responder em texto ou em áudio.

## Ponto de partida

| Peça | Hoje | Arquivo |
|---|---|---|
| Ponto de entrada | `after()` do webhook chama a resposta automática quando nenhum fluxo tratou a mensagem | `src/lib/ai/auto-reply.ts` |
| Chamada da IA | uma chamada, só texto de volta | `src/lib/ai/generate.ts`, `providers/*` |
| Formato da mensagem | `content: string` | `src/lib/ai/types.ts:38` |
| Histórico para a IA | **só mensagens de texto** (`.eq('content_type','text')`) | `src/lib/ai/context.ts:28` |
| Mídia recebida | já copiada para o bucket `chat-media` | `src/lib/whatsapp/mirror-inbound-media.ts` |
| Envio de mídia | `sendMediaMessage` já aceita `kind: 'audio'` | `src/lib/whatsapp/meta-api.ts:484` |
| Passagem para humano | pronta, com nota interna | `src/lib/ai/handoff.ts` |
| Ações do CRM | existem nas automações (etiqueta, negócio, campo, atribuir, webhook, template) | executor das automações no servidor |

Os pontos que mais mudam são `types.ts`, por causa do formato da mensagem, e `context.ts`, por causa do filtro de texto. O resto do sistema só ganha peças novas.

---

## Fase 0: base (pré-requisito de tudo) ✅ entregue

O que foi feito, no módulo novo `src/lib/ai/agent/`:

1. **Tipo de mensagem próprio do agente:** `AgentMessage` (usuário, assistente com chamadas de ferramenta, resultado de ferramenta). Esse tipo fica **separado** do `ChatMessage`, e por isso a resposta automática atual não mudou. As partes de imagem e documento ficam para a Fase 2.
2. **Laço do agente** (`runAgent`):
   - chama o modelo;
   - se ele pedir uma ferramenta, valida a entrada com Zod, executa e devolve o resultado;
   - repete até ele responder.
   - Limites: **no máximo 5 passos** e **20 s no total**. Cada chamada ao provedor recebe como tempo máximo o que sobra desse orçamento.
   - Ferramenta desconhecida, entrada inválida ou falha na execução voltam ao modelo como erro, sem derrubar a resposta.
3. **Chamada de ferramentas nos 3 provedores** (`makeStep`): Anthropic, OpenAI e compatível com a OpenAI. Este último reaproveita a proteção SSRF por meio de `postOpenAiCompatible`.
4. **Auditoria:**
   - tabela `ai_actions`, com conta, conversa, ferramenta, entrada, resultado, erro e duração. Tem RLS, e a leitura é só para administradores;
   - função `recordAiActions`, que nunca lança erro;
   - `redeem_invitation` passou a checar `ai_actions` antes de apagar uma conta.

**Ficou para a Fase 1:** a configuração por conta (quais ferramentas a IA pode usar), a nota interna de cada ação na conversa e a ligação com a resposta automática. Sem ferramentas, ainda não há o que ligar.

## Fase 1: ferramentas (agêntico)

**Herdado da Fase 0:**
- **Ligação com a resposta automática:** `runAgent` passa a ser chamado de `auto-reply.ts`. Se um limite estourar, a conversa vai para um humano.
- **Configuração por conta:** quais ferramentas a IA pode usar, na tela de configurações da IA.
- **Nota interna:** cada ação executada aparece como nota na conversa.

Cada ferramenta é declarada com um schema Zod, que gera o JSON Schema enviado ao modelo. Ela roda **com as permissões da conta** e reaproveita o executor que as automações já usam, sem duplicar lógica.

| Ferramenta | Faz | Risco |
|---|---|---|
| `add_tag` / `remove_tag` | etiqueta o contato | baixo |
| `update_contact_field` | atualiza campo personalizado | baixo |
| `create_deal` / `move_deal` | cria ou move negócio no funil | médio |
| `assign_conversation` | atribui a um atendente | baixo |
| `handoff_to_human` | substitui o sinal de texto atual por uma ferramenta explícita | baixo |
| `search_knowledge` | busca na base (hoje a busca é feita antes da chamada; vira sob demanda) | nenhum |
| `call_webhook` | consulta um sistema externo: agenda, estoque, pedido | **alto**: só URLs cadastradas e com a proteção de `pinned-fetch.ts` |
| `send_template` | envia um template aprovado | médio |

**Regras de segurança:**
- **Lista de permissões:** a IA só vê as ferramentas que a conta liberou.
- **Dados de entrada:** tudo o que o modelo manda para uma ferramenta é validado com Zod antes de executar.
- **Identificadores:** contato e conversa vêm sempre do contexto da conversa, nunca do modelo. Isso impede que um cliente faça a IA mexer em outro contato.
- **Ações de risco médio ou alto:** podem exigir confirmação de um humano, configurável por conta.

## Fase 1A: integração com o Google Agenda (primeira integração)

**Escopo decidido:** o bot consulta horários livres, agenda, remarca e cancela, e manda lembretes pelo WhatsApp.

**Conexão:**
- Em Configurações → Integrações, um administrador conecta a conta Google pelo OAuth, com o escopo `calendar.events` e o `freebusy` para leitura.
- O refresh token fica criptografado com a `ENCRYPTION_KEY`, que já existe.
- O administrador escolhe qual calendário o bot usa.
- Configuração da conta:
  - duração padrão do atendimento;
  - horário comercial e intervalo entre atendimentos;
  - antecedência mínima e máxima para agendar;
  - fuso horário, com `America/Sao_Paulo` como padrão.

**Tabela nova `appointments`** (com RLS por conta):
- `contact_id`, `conversation_id`;
- `google_event_id`, `starts_at`, `ends_at`;
- `status` (agendado, remarcado ou cancelado);
- `reminder_sent_at`.

Essa tabela é o que garante que um cliente só remarca ou cancela os compromissos **dele**.

**Ferramentas do bot:**

| Ferramenta | API Google | Regra |
|---|---|---|
| `list_available_slots(data_inicio, data_fim)` | `freebusy.query` | devolve no máximo 6 horários, já dentro do horário comercial e com a antecedência mínima |
| `book_appointment(inicio)` | `events.insert` | checa o freebusy de novo antes de criar, para evitar marcar duas pessoas no mesmo horário; nome e telefone vêm do contato, nunca do modelo |
| `reschedule_appointment(id, novo_inicio)` | `events.patch` | só para compromissos do próprio contato, conferidos na tabela `appointments` |
| `cancel_appointment(id)` | `events.delete` | mesma regra; o bot pede confirmação ao cliente antes |
| `list_my_appointments()` | consulta a tabela local | o bot usa para saber o que o cliente já marcou |

**Lembretes:**
- Uma rota agendada (`/api/cron/appointment-reminders`) roda a cada 15 minutos, disparada pelo cron da Hostinger ou pelo `pg_cron` do Supabase.
- Ela envia o lembrete 24 h antes e 1 h antes, e grava `reminder_sent_at` para não repetir.
- **Regra do WhatsApp:** fora da janela de 24 h desde a última mensagem do cliente, só é possível enviar **template aprovado**. Por isso o lembrete precisa de um template, por exemplo `lembrete_agendamento`, com as variáveis nome, data e hora, aprovado pela Meta antes de ligar essa função.
- O template pode ter botões "Confirmar" e "Remarcar". A resposta do cliente volta para o bot pelo fluxo normal.

**Sincronização e erros:**
- **Mudanças feitas direto no Google Agenda:** o próprio cron confere os eventos dos próximos dias e atualiza o `status`. Webhooks do Google ficam para depois, se for necessário.
- **Token revogado ou erro na API do Google:** o bot passa a conversa para um humano e mostra um aviso nas configurações.

**Esforço:** 3 a 4 dias, além da Fase 0. Antes, é preciso criar o projeto no Google Cloud e configurar a tela de consentimento OAuth.

## Fase 2: entender arquivos e imagens

1. **`context.ts`:** deixa de filtrar só texto e passa a carregar as mídias recentes do `chat-media`. O `AgentMessage` ganha partes de imagem e documento, e cada provedor converte essas partes para o formato da sua API. A configuração por conta também ganha o tamanho máximo de arquivo e a opção de responder em áudio.
2. **Conversão por tipo:**

| Recebido | Como a IA lê |
|---|---|
| Imagem (jpg, png, webp) | enviada direto ao modelo com visão |
| PDF | enviado direto ao modelo; Anthropic e OpenAI aceitam PDF de forma nativa |
| Planilha (xlsx, csv) | convertida em texto tabular no servidor, com limite de linhas e colunas |
| Documento (docx, txt) | texto extraído no servidor |
| Figurinha / vídeo | fora do escopo; o bot responde que não processa esse tipo |

3. **Cache:** o texto extraído e a transcrição são guardados junto da mensagem, para não converter de novo a cada resposta. Uma tabela nova, `message_extractions`, guarda o id da mensagem, o tipo e o texto.
4. **Limites:**
   - **Tamanho:** até 10 MB por arquivo, configurável.
   - **PDF:** até 20 páginas.
   - **Planilha:** até 500 linhas.
   - **Acima dos limites:** o bot avisa o cliente e passa para um humano.
5. **Dependências:** usar uma biblioteca de leitura de xlsx e uma de docx (confirmar se já estão instaladas antes de adicionar). PDF e imagem não precisam de biblioteca.

## Fase 3: áudio de entrada (transcrição)

1. **Transcrição:** quando chega um áudio (nota de voz OGG/Opus), ele é transcrito com Whisper ou `gpt-4o-transcribe`, pela chave OpenAI da conta.
2. **Uso do texto:** a transcrição entra no contexto como texto e fica salva em `message_extractions`.
3. **No inbox:** a transcrição aparece abaixo do áudio, o que também ajuda os atendentes humanos.
4. **Requisito:** se a conta usa Anthropic, que não transcreve áudio, ela precisa cadastrar uma chave OpenAI só para isso. A tela avisa quando essa chave falta.

## Fase 4: resposta em áudio

1. **Quando responder em áudio** (configurável):
   - `nunca`;
   - `quando o cliente mandou áudio` (padrão recomendado);
   - `sempre`.
2. **Síntese de voz:** a OpenAI TTS (`gpt-4o-mini-tts`) gera o áudio em **OGG/Opus**, o formato que o WhatsApp mostra como nota de voz. Em MP3, ele chega como arquivo de áudio comum.
3. **Envio:**
   - o áudio é enviado para o `chat-media`;
   - depois sai pelo `sendMediaMessage({ kind: 'audio' })`, que já existe.
4. **Respostas longas:** acima de cerca de 600 caracteres, o bot responde em texto, porque áudio longo é ruim de ouvir.
5. **Configuração:** voz e velocidade ficam nas configurações da conta.

## Fase 5: qualidade e lançamento

1. **Testes:**
   - **Unitários (Vitest):** laço do agente, validação das ferramentas, conversão por tipo de arquivo e limites.
   - **E2E (Playwright):** playground dos Agentes com ferramentas simuladas.
2. **Playground:** passa a mostrar as ferramentas chamadas e os resultados, para depurar.
3. **Custos:** o painel de uso existente passa a somar a transcrição e a síntese de voz.
4. **Liberação gradual:** tudo começa desligado por conta. Primeiro só leitura (base de conhecimento e arquivos), depois ferramentas de baixo risco, depois as demais.

---

## Ordem e tamanho

| Fase | Depende de | Esforço estimado |
|---|---|---|
| 0. Base | nada | 2 a 3 dias |
| 1. Ferramentas | 0 | 3 a 4 dias |
| **1A. Google Agenda (prioridade)** | 0 e 1 | 3 a 4 dias |
| 2. Arquivos e imagens | 0 | 2 a 3 dias |
| 3. Áudio de entrada | 0 (aproveita o cache da 2) | 1 a 2 dias |
| 4. Resposta em áudio | 3 | 1 a 2 dias |
| 5. Qualidade | todas | 2 dias |

As fases 1, 2 e 3 podem andar em paralelo depois da fase 0. Cada fase vira um PR.

## Decisões em aberto

1. **Provedor principal:** Anthropic ou OpenAI? Áudio exige uma chave OpenAI de qualquer forma.
2. **Confirmação humana:** quais ferramentas precisam de aprovação antes de executar?
3. ~~**Webhooks externos**~~ **Decidido:** a primeira integração é o Google Agenda (Fase 1A). **Um calendário só**, para a empresa toda. Calendário por atendente fica para depois, se for necessário.
4. **Custo:** qual o teto de gasto por conversa, ou por dia, antes de passar para um humano?
5. **LGPD:** arquivos e áudios vão para o provedor de IA. Precisa de aviso no primeiro contato ou de uma cláusula nos termos?
