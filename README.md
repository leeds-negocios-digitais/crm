# wacrm — CRM de WhatsApp open-source

> CRM para WhatsApp® gratuito, com licença MIT e auto-hospedado: caixa de
> entrada compartilhada, contatos, funis de vendas, disparos em massa e
> automações sem código sobre a API oficial do WhatsApp Business.
> Faça o fork, coloque sua marca, hospede.

**Site e documentação: [wacrm.tech](https://wacrm.tech?utm_source=github&utm_medium=readme)** ·
[Docs](https://wacrm.tech/docs?utm_source=github&utm_medium=readme) ·
[Comparativo com Kommo, Trengo, Chatwoot e outros](https://wacrm.tech/alternatives?utm_source=github&utm_medium=readme) ·
[Guias](https://wacrm.tech/blog?utm_source=github&utm_medium=readme)

<p align="center">
  <a href="https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST">
    <img src="./.github/assets/hostinger-deploy.png" alt="Publique seu app Node.js em um clique — Deploy na Hostinger" width="900">
  </a>
</p>

[![License: MIT](https://img.shields.io/badge/License-MIT-violet.svg)](./LICENSE)
[![CI](https://github.com/ArnasDon/wacrm/actions/workflows/ci.yml/badge.svg)](https://github.com/ArnasDon/wacrm/actions/workflows/ci.yml)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)](https://nextjs.org)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3ecf8e?logo=supabase)](https://supabase.com)
[![Stars](https://img.shields.io/github/stars/ArnasDon/wacrm?style=social)](https://github.com/ArnasDon/wacrm/stargazers)
[![Deploy on Hostinger](https://img.shields.io/badge/Deploy_on-Hostinger-673DE6?logo=hostinger&logoColor=white)](https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST)

Este repositório é o próprio produto: clone ou faça fork para rodar seu
próprio CRM. O site, a documentação de auto-hospedagem e os guias
comparativos ficam em
[wacrm.tech](https://wacrm.tech?utm_source=github&utm_medium=readme).

> **Não confundir com** a extensão WACRM para Chrome, o app WACRM para
> Shopify ou o wacrm.net. São produtos diferentes com nome parecido;
> este projeto é o open-source do wacrm.tech.

## Comparação do wacrm

| | wacrm | CRMs de WhatsApp hospedados (Kommo, Trengo, respond.io, WATI) |
|---|---|---|
| Licença | MIT, gratuita | Assinatura proprietária |
| Onde ficam seus dados | No seu próprio projeto Supabase | Na nuvem do fornecedor |
| Cobrança por usuário | Nenhuma | Normalmente por usuário ou por plano |
| Conexão com WhatsApp | API oficial do Business (Cloud API) | API oficial do Business |
| API pública | Incluída | Muitas vezes só nos planos mais caros |

Comparativos detalhados e com fontes, incluindo quando o concorrente é
a melhor escolha: [wacrm vs Kommo](https://wacrm.tech/blog/wacrm-vs-kommo?utm_source=github&utm_medium=readme) ·
[vs Trengo](https://wacrm.tech/blog/wacrm-vs-trengo?utm_source=github&utm_medium=readme) ·
[vs Chatwoot](https://wacrm.tech/blog/wacrm-vs-chatwoot?utm_source=github&utm_medium=readme) ·
[vs respond.io](https://wacrm.tech/blog/wacrm-vs-respond-io?utm_source=github&utm_medium=readme) ·
[vs WATI](https://wacrm.tech/blog/wacrm-vs-wati?utm_source=github&utm_medium=readme) ·
[vs Interakt](https://wacrm.tech/blog/wacrm-vs-interakt?utm_source=github&utm_medium=readme) ·
[melhores CRMs de WhatsApp open-source](https://wacrm.tech/blog/best-open-source-whatsapp-crm?utm_source=github&utm_medium=readme)

## O que já vem pronto

- **Caixa de entrada compartilhada** na API oficial do WhatsApp
  Business: vários atendentes no mesmo número, atribuição por conversa,
  status e anotações.
- **Contatos + etiquetas + campos personalizados**, importação de CSV e
  remoção de duplicados.
- **Funis de vendas** (Kanban) com negócios vinculados às conversas.
- **Disparos em massa** com templates aprovados pela Meta,
  acompanhamento de entrega e leitura, e variáveis por destinatário.
- **Automações sem código**: gatilhos por mensagem recebida, novo
  contato, palavra-chave ou agendamento; ramificações condicionais,
  esperas, etiquetas e webhooks. Editor visual.
- **Assistente de respostas com IA**: use sua própria chave da OpenAI ou
  da Anthropic (armazenada criptografada; sem taxa de IA por usuário, e
  seus dados continuam seus). Respostas sugeridas pela IA em um clique na
  caixa de entrada, além de um bot de resposta automática opcional com
  limite por conversa e passagem limpa para um humano. Adicione uma
  **base de conhecimento** (FAQs, políticas, documentação de produtos) e
  ele responde a partir do seu próprio conteúdo, com busca híbrida (texto
  completo do Postgres, ou semântica via pgvector quando há uma chave de
  embeddings configurada).
- **Painel em tempo real**: tempos de resposta, volume diário, valor do
  funil e feed de atividades de todos os módulos.
- **Contas de equipe**: convide colegas por link, controle de acesso por
  papel (proprietário / admin / atendente / leitor) e transferência de
  propriedade. Toda instalação é separada por conta, então uma caixa de
  entrada compartilhada pode ser atendida por uma equipe inteira. Quem
  usa sozinho continua com um único usuário, sem configuração extra.
- **Gestão da conta**: e-mail, senha, avatar e logout global.
- **API REST pública** (`/api/v1`) com chaves de API com escopo e
  revogáveis, para criar suas próprias automações sobre o CRM. Veja
  [docs/public-api.md](./docs/public-api.md).
- **Servidor MCP**: controle seu CRM pelo Claude, Cursor e outros
  assistentes de IA via [Model Context Protocol](https://modelcontextprotocol.io).
  Somente leitura por padrão, com escrita opcional. Veja
  [docs/mcp.md](./docs/mcp.md) (servidor em [`mcp-server/`](./mcp-server)).

## Por que fazer fork?

Isto é um **template**, não um produto. Com o fork você tem:

- **Propriedade total**: seu código, seu projeto Supabase, seu domínio,
  seus dados. Sem aprisionamento a SaaS, sem preço por usuário, sem
  precisar confiar em terceiros.
- **Personalização total**: adicione os campos que sua equipe precisa,
  remova os módulos que não usa, redesenhe o que quiser. A stack é
  propositalmente simples (Next.js + Supabase + Tailwind), então a curva
  de aprendizado é curta.
- **Zero infraestrutura para começar**: o Node.js gerenciado da
  [Hostinger](https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST)
  publica um fork em poucos cliques. Sem Docker, sem Kubernetes, sem
  equipe de infra. ([Veja abaixo ↓](#-deploy-na-hostinger-recomendado))
- **Segurança de verdade**: criptografia de tokens (AES-256-GCM), RLS
  em todas as tabelas, webhooks verificados por HMAC, CSP, limite de
  requisições, e typecheck/build no CI a cada PR.

Não é um framework. Não é um SDK. É um CRM concreto e funcional que você
coloca no ar em uma tarde e adapta ao seu jeito.

## Início rápido

```bash
# Primeiro faça o fork no GitHub: https://github.com/ArnasDon/wacrm → Fork
git clone https://github.com/<seu-usuario>/wacrm.git
cd wacrm
npm install
cp .env.example .env.local   # preencha as credenciais do Supabase e da Meta
npm run dev
```

Abra <http://localhost:3000>. Você será redirecionado para `/login` (ou
para `/dashboard` se já estiver logado).

A interface está disponível em inglês, coreano, português do Brasil e
espanhol: defina `NEXT_PUBLIC_APP_LOCALE` como `en`, `ko`, `pt` ou `es`
no `.env.local` (os catálogos ficam em `messages/`).

Prefere containers? Veja [docs/docker.md](./docs/docker.md) para a
configuração com Dockerfile + Docker Compose.

## 🚀 Deploy na Hostinger (recomendado)

<p align="center">
  <a href="https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST">
    <img src="./.github/assets/hostinger-deploy.png" alt="Publique seu app Node.js em um clique — Deploy na Hostinger" width="1000">
  </a>
</p>
<p align="center">
  <a href="https://wacrm.tech/docs/deployment-hostinger?utm_source=github&amp;utm_medium=readme">
    <img src="https://img.shields.io/badge/Step--by--step_guide-wacrm.tech%2Fdocs-111?style=for-the-badge" alt="Guia passo a passo" height="44">
  </a>
</p>

**O wacrm foi feito para rodar na [Hostinger](https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST).**
É o caminho que testamos, documentamos e recomendamos, e a forma mais
rápida de colocar um CRM de nível de produção no ar sem ter uma VPS ou
um cluster Kubernetes.

### Por que a Hostinger?

| | |
|---|---|
| **Deploy via Git em um clique** | Importe o repositório, dê push na `main`, e a Hostinger faz o build e publica. Sem SSH, sem Docker, sem CI para configurar; a própria `main` deste repositório é publicada assim. |
| **Node.js gerenciado** | Next.js 16 (App Router, server actions, ISR) funciona direto nos planos compartilhados [Premium, Business e Cloud](https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST). Você não gerencia versões do Node, processos nem proxies reversos. |
| **SSL e domínio grátis** | Let's Encrypt automático no seu domínio (ou um domínio grátis incluso nos planos anuais). HTTPS ativo por padrão, o que é exigido pelo webhook do WhatsApp Business. |
| **CDN global + LiteSpeed** | Arquivos estáticos em cache na borda e rotas dinâmicas servidas pelo LiteSpeed. Painéis rápidos sem precisar configurar Cloudflare. |
| **Variáveis de ambiente e logs no hPanel** | Configure as chaves do Supabase, `ENCRYPTION_KEY` e `META_APP_SECRET` pelo painel, ou importe seu arquivo `.env` local lá. Nada secreto vai para o repositório. Logs da aplicação ao vivo na mesma interface. |
| **Proteção DDoS + backups diários** | Já inclusos, sem add-ons. O endpoint do webhook é um alvo público, então ter proteção na borda faz diferença. |
| **Mais barato que uma VPS** | Planos a partir de poucos dólares por mês, uma ordem de grandeza abaixo de um host Node.js gerenciado equivalente, e você não paga à parte pelo banco de dados (que é o Supabase). |
| **Suporte humano 24/7** | Chat ao vivo em mais de 20 idiomas, útil quando o CRM é a ferramenta que sua equipe usa para falar com os clientes. |

### A versão de um minuto

1. Faça o **fork** deste repositório no GitHub.
2. No **hPanel → Sites → Criar site**, escolha **Web App** e importe
   seu fork. A Hostinger detecta Next.js e Node 22.
3. Adicione as variáveis de ambiente do Supabase e da Meta na tela
   **Revisar configurações de build**.
4. Clique em **Deploy**. Um deploy de teste da `main` ficou no ar em 1
   minuto. Todo push na `main` depois disso faz um novo deploy.

Passo a passo completo com capturas de tela:
**[wacrm.tech/docs/deployment-hostinger](https://wacrm.tech/docs/deployment-hostinger?utm_source=github&utm_medium=readme)**.

> _Observação: o wacrm tem licença MIT e roda em qualquer lugar onde o
> Node.js roda (Vercel, Railway, sua própria VPS). A Hostinger é
> recomendada, não obrigatória._

## Documentação

A documentação completa de auto-hospedagem (migrações do Supabase,
configuração da API do WhatsApp Business e deploy em produção) está em
**[wacrm.tech/docs](https://wacrm.tech/docs?utm_source=github&utm_medium=readme)**.

Páginas principais:
- [Primeiros passos](https://wacrm.tech/docs/getting-started?utm_source=github&utm_medium=readme)
- [Configuração do Supabase](https://wacrm.tech/docs/supabase-setup?utm_source=github&utm_medium=readme)
- [Configuração do WhatsApp](https://wacrm.tech/docs/whatsapp-setup?utm_source=github&utm_medium=readme)
- [Variáveis de ambiente](https://wacrm.tech/docs/environment-variables?utm_source=github&utm_medium=readme)
- [Deploy na Hostinger](https://wacrm.tech/docs/deployment-hostinger?utm_source=github&utm_medium=readme)
- [Arquitetura](https://wacrm.tech/docs/architecture?utm_source=github&utm_medium=readme)
- [Solução de problemas](https://wacrm.tech/docs/troubleshooting?utm_source=github&utm_medium=readme)
- [Problemas de conexão com o WhatsApp](./docs/whatsapp-connection-troubleshooting.md):
  o que significa cada erro do "Save Configuration" e qual código / trace
  id da Meta informar ao suporte da Meta
- [Várias WABAs em um só deploy](./docs/multi-waba.md): um ou vários
  Apps da Meta, e como `META_APP_SECRET` aceita uma lista separada por
  vírgulas
- [E-mails de autenticação](./docs/auth-emails.md): o que o Supabase
  precisa permitir para que os links de confirmação e redefinição de
  senha voltem para o *seu* domínio em vez de `localhost:3000`, e como
  `/auth/callback` os trata

## Stack

- **App**: Next.js 16 (App Router), React 19, TypeScript, Tailwind v4.
- **Dados**: Supabase (Postgres + Auth + Storage + RLS).
- **WhatsApp**: Meta Cloud API (API oficial do WhatsApp Business).

## Contribuindo

Isto é um template, não um produto colaborativo. O fluxo esperado é
fork → personalizar → deploy, **não** contribuir com o repositório
original. Relatos de bugs e de problemas de segurança são bem-vindos;
PRs de funcionalidades geralmente pertencem ao seu fork, não aqui.
Detalhes em [`CONTRIBUTING.md`](./CONTRIBUTING.md) e
[`.github/SECURITY.md`](./.github/SECURITY.md).

## Licença

[MIT](./LICENSE). Faça o fork, coloque sua marca, hospede.
