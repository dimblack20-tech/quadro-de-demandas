# Quadro de Demandas — versão pública compartilhada

Site/PWA para a equipe usar o mesmo quadro no PC e no celular, com login
próprio (Google), lista de acesso por e-mail e sincronização em tempo real
via Supabase. Quem entra vê e mexe nos **mesmos dados** — diferente de link
público de cópia, aqui não existe uma cópia por pessoa.

Enquanto o Supabase não estiver configurado no `config.js`, o app abre em
**modo demonstração** (aviso amarelo na tela): serve para testar o visual e
os papéis, mas os dados ficam só naquele aparelho e **não sincronizam**.

## Papéis

| Papel | Pode |
|---|---|
| **Admin** | Tudo, incluindo gerenciar a lista de acesso (tela 👥 Equipe) e criar/excluir categorias personalizadas (⚙️ Configurações) |
| **Membro** | Adicionar, editar, concluir, reabrir e apagar demandas |
| **Visualizador** | Só acompanhar (a trava vale no banco, via RLS — nem request direto escreve) |

Quem não está na lista de acesso não lê nada, mesmo logado com Google.

## Uso diário

- **Solicitante** é texto livre: quem pediu a demanda (ex.: um gestor, o
  engenheiro da obra), digitado ao cadastrar/editar e mostrado no card como
  “Solicitante: <nome>”. Quem **cadastrou** fica registrado automaticamente
  pelo login (histórico “Criada por …” e aviso “Adicionada por …”). O filtro
  **Minhas** mostra as demandas não concluídas **cadastradas pela pessoa
  logada**.
- **Férias com início e retorno:** ao escolher a categoria **Férias**, o
  formulário pede **Início das férias** e **Retorno** (o dia em que a pessoa
  volta ao trabalho) em vez do prazo comum. O prazo principal do quadro
  acompanha automaticamente o **início** — é quando a ausência começa e o
  alerta principal dispara — e o retorno fica guardado como segundo evento:
  card e Modo TV mostram “🏖️ Férias: início dd/mm · Retorno dd/mm”, a faixa
  **Não esquecer** avisa “início das férias amanhã/hoje” e “retorno de férias
  amanhã/hoje”, e os push das 17h/7h mandam “🏖️ Férias de <nome> começam
  amanhã/hoje” e “↩️ Retorno de férias de <nome> amanhã/hoje”. Retorno antes
  do início não salva. Quem já saiu de férias não fica marcado como atrasado:
  depois do início, o quadro passa a acompanhar o retorno. Férias antigas sem
  as datas novas abrem com o prazo atual como início sugerido e o retorno em
  branco para preencher. Fora da categoria Férias, as duas datas são limpas.
- Status: **Aberta**, **Em andamento**, **Aguardando** e **Concluída**.
  Os três primeiros contam como abertas nos filtros, contadores e alertas.
- **Concluídas ficam 30 dias:** depois de concluir, a demanda continua na
  aba Concluídas por 30 dias (contados da data de conclusão) e só então é
  apagada automaticamente, numa limpeza diária às 03:00
  (America/Sao_Paulo). Demandas não concluídas nunca são apagadas por
  essa limpeza. O agendamento fica no Supabase
  (`supabase/retencao-30-dias.sql`).
- **Abas de categoria:** embaixo das abas principais (Abertas, Minhas,
  Urgentes, Atrasadas, Hoje, Próximos 7 dias, Concluídas) há uma segunda
  fileira com **TODOS** (tudo junto, é o padrão) e cada categoria do
  formulário — as fixas Férias, Manutenção de veículo, Equipe/frente,
  Material, Administrativo e Outro, mais as personalizadas criadas pelo
  admin — para não ficar tudo misturado. A categoria
  **combina** com a aba atual e com a busca (ex.: Abertas + Material,
  Hoje + Férias): trocar de aba mantém a categoria e vice-versa, e o
  contador de cada categoria é o total dela **dentro da aba atual**
  (TODOS = total da aba). O título da lista mostra a combinação
  (ex.: “Abertas · Material”). No celular a fileira rola para o lado.
  O Modo TV não muda: continua mostrando tudo agrupado.
- **Categorias personalizadas:** só o **Admin** cria e exclui categorias
  em **⚙️ Configurações → Categorias** ou cria direto no formulário de
  nova/editar demanda, escolhendo **➕ Nova categoria…** no fim da lista
  de categorias (abre um campo no próprio formulário, sem perder o que
  já foi preenchido; ao adicionar, a categoria nova já fica selecionada
  na demanda, e cancelar volta à categoria anterior). Nome de até 40
  caracteres; nome vazio ou repetido, mesmo mudando maiúsculas/acentos,
  é recusado. A categoria nova aparece no formulário de nova/editar
  demanda e na fileira de abas, para toda a equipe. Categoria personalizada é comum:
  não ganha início/retorno de férias. Excluir uma categoria **não apaga
  demandas**: as que já estavam nela passam a aparecer só em **TODOS**
  e, ao editar uma delas, a categoria excluída continua selecionável
  para não trocar sem querer. Membro e visualizador usam as categorias,
  mas não veem a gestão.
- Filtros sem repetir a mesma demanda entre as abas de prazo: **Hoje**
  mostra o que vence hoje (ou início/retorno de férias hoje), **Atrasadas**
  mostra o que já venceu e **Próximos 7 dias** mostra só o próximo evento
  (prazo; em férias, início ou retorno) **de amanhã até daqui a 7 dias**,
  inclusive — sem incluir hoje nem atrasadas. O contador da aba acompanha
  essa mesma regra.
- O formulário tem prazos rápidos (Hoje, Amanhã, Em 7 dias, Sem prazo),
  cada card pode ser duplicado para uma nova demanda editável, e concluir,
  mudar status ou apagar mostra **Desfazer** por alguns segundos. Ao apagar,
  a exclusão real só acontece depois dessa janela.
- **Cor da borda lateral do card** (lista e Modo TV, com legendinha sob os
  contadores): 🔴 **vermelho** vencido ou vence hoje, 🟡 **amarelo** vence
  em até 3 dias (amanhã, em 2 ou em 3 dias), 🟢 **verde** falta tempo
  (acima de 3 dias), **cinza** sem prazo (para não parecer “tudo certo” só
  porque não tem data) e verde apagado na concluída. Em férias vale o
  próximo evento (início ou retorno): quem já saiu é medido pelo retorno,
  e retorno vencido ou hoje é vermelho. É só leitura visual — os alertas
  não mudam. Demanda urgente
  mostra o selo grande **🚨 URGENTE** em fundo vermelho no card, na faixa
  **Não esquecer** e no Modo TV, sem depender só da cor.
- **Tema claro ou escuro:** botão **☀️ Claro / 🌙 Escuro** na barra
  superior (também na tela de login) alterna na hora. O padrão é o
  **escuro**; a escolha fica salva **neste aparelho/navegador** e vale ao
  reabrir, sem mudar nada para o resto da equipe. O tema escolhido vale
  para a lista, formulários, Equipe, Configurações e Modo TV, mantendo
  as cores de prazo e o selo URGENTE legíveis nos dois temas.

## Modo TV (tela da sala)

Botão **📺 Modo TV** no topo do quadro (todos os papéis, inclusive
visualizador e demonstração). Abre em tela cheia quando o navegador permite,
com letras grandes e **somente leitura** — sem botões de editar/concluir/
apagar. Mostra relógio e data (America/Sao_Paulo), contadores e as demandas
não concluídas agrupadas: **urgentes e atrasadas** em destaque vermelho,
**hoje**, **amanhã** e **próximas**, com solicitante, prazo relativo e selo
de status. Atualiza sozinho pelo Realtime (demanda criada/concluída no
celular reflete na TV sem recarregar); se houver muitas demandas, alterna as
páginas a cada 10 segundos com indicador. Sai pelo botão **✕ Sair do Modo
TV** ou com **Esc** (sai da tela cheia junto) e volta ao filtro anterior.
Ideal para deixar aberto no monitor/TV da sala substituindo a lousa.

## Alertas

- Faixa vermelha **Não esquecer**: atrasadas, de hoje e em janela de alerta.
- **Urgente** entra em alerta 3 dias antes do prazo; **normal**, 1 dia antes.
- Contadores de atrasadas, urgentes abertas e vencem hoje; próximo prazo no topo.
- Push (depois de ligado, ver abaixo): **17h** avisa as demandas de amanhã;
  **7h** avisa as de hoje + urgentes atrasadas (America/Sao_Paulo), incluindo
  **início e retorno de férias** nesses dias.
  Demandas **em andamento** e **aguardando** entram nos alertas como abertas.
- **Nova demanda:** ao cadastrar uma demanda (duplicar também conta), todos
  os aparelhos com notificações ativadas recebem na hora o aviso
  “Nova demanda no Quadro”, com título, solicitante, prazo e quem adicionou
  — inclusive o aparelho de quem criou. Editar uma demanda existente não
  gera esse aviso. Cada pessoa precisa ativar as notificações no próprio
  aparelho (**⚙️ Configurações → Ativar notificações neste aparelho**);
  sem isso, ela não recebe nem o aviso de nova demanda nem os das 17h/7h.

## Atualizar um quadro que já está no ar

Para ligar **categorias personalizadas** num quadro que já está no ar,
rode `supabase/categorias-personalizadas.sql` no SQL Editor do Supabase
(idempotente, sem segredos e sem apagar demandas: cria a tabela
`categories` com RLS — lista de acesso lê, só admin cria/exclui —,
libera a coluna de categoria das demandas para aceitar os nomes novos e
liga o Realtime das categorias). Depois publique o site atualizado.
Publicar o site antes do SQL também é seguro: sem a tabela, o quadro
segue funcionando só com as categorias fixas e as Configurações avisam
que falta liberar no banco; a criação só passa a funcionar depois do SQL.

Para ligar **início e retorno de férias** num quadro que já está no ar, rode
primeiro `supabase/ferias-inicio-retorno.sql` no SQL Editor do Supabase
(idempotente, sem segredos, não apaga demandas: cria as colunas
`start_date`/`return_date`, a trava de retorno >= início e atualiza a leitura
dos alertas das 17h/7h mantendo a mesma proteção por token). Depois publique
o site atualizado e **republique a Edge Function `push-alerts`** com o código
atual, para os avisos de início/retorno saírem no push. Sem rodar o SQL, o
site novo não consegue salvar as datas de férias.

A troca de “Responsável/equipe” por **Solicitante** não precisa de migração:
o texto livre reaproveita a coluna existente e demandas antigas passam a
exibir o valor atual do campo como solicitante. Para o aviso push mostrar
“Solicitante: <nome>”, publique o site atualizado e **republique a Edge
Function `push-alerts`** com o código atual.

Para ligar o aviso de **nova demanda** num quadro que já está no ar, não
precisa de SQL novo: publique o site atualizado e **republique a Edge
Function `push-alerts`** com o código atual de
`supabase/functions/push-alerts/index.ts` (o novo slot `created` confere o
usuário logado e só avisa demanda recém-criada por ele; os slots das
17h/7h/teste continuam protegidos pela chave de agendamento). Sem
republicar a função, o site salva a demanda normalmente, mas o aviso de
nova demanda não é enviado.

## Publicação — passo a passo

### 1. Criar o projeto no Supabase (só o dono da conta pode fazer)

1. Acesse <https://supabase.com>, crie um projeto (plano gratuito serve).
2. Em **SQL Editor**, rode o conteúdo de `supabase/schema.sql`.
3. Ainda no SQL Editor, rode o trecho comentado no fim do `schema.sql`
   trocando pelo e-mail Google do administrador (primeiro admin).
4. Opcional: rode `supabase/seed-demandas-atuais.sql` para começar com as
   demandas que já estavam no quadro interno (uma única vez).

### 2. Ativar o login Google (só o dono da conta pode fazer)

1. No Supabase: **Authentication → Providers → Google** → ativar.
2. Crie as credenciais OAuth no Google Cloud Console seguindo o link que o
   próprio Supabase mostra, e cole Client ID/Secret lá.
3. Em **Authentication → URL Configuration**, cadastre a URL pública do site
   (passo 4) como *Site URL* e nas *Redirect URLs*.

### 3. Preencher o `config.js`

Em **Project Settings → API**, copie a **Project URL** e a **anon public key**
e preencha no arquivo `config.js`. A anon key é pública; quem protege os
dados são as políticas RLS do `schema.sql`.

### 4. Publicar no GitHub Pages (só o dono da conta pode fazer)

1. Crie um repositório no GitHub e envie os arquivos desta pasta
   (sem a pasta `tests/` e `tools/`, se quiser — não são necessárias no ar).
2. No repositório: **Settings → Pages → Deploy from a branch** (branch
   principal, pasta raiz).
3. A URL gerada é o link da equipe. Volte ao passo 2.3 e cadastre essa URL
   no Supabase, senão o login Google não retorna para o site.
4. No celular, abrir o link e usar **Adicionar à tela inicial** instala o PWA.

### 5. Cadastrar a equipe

Entrar no site com a conta do admin → botão **👥 Equipe** → adicionar o
e-mail Google de cada pessoa com o papel certo. A pessoa só consegue entrar
depois de cadastrada.

## Ligar as notificações push (etapa separada)

A estrutura já está pronta (permissão no aparelho, inscrição salva na tabela
`push_subscriptions`, service worker exibindo, Edge Function
`supabase/functions/push-alerts`). **Nenhum push é enviado até concluir:**

1. Gerar o par de chaves VAPID (ex.: `npx web-push generate-vapid-keys`).
2. Colocar a chave **pública** em `vapidPublicKey` no `config.js` e republicar.
3. Publicar a função: `supabase functions deploy push-alerts` (Supabase CLI).
4. Cadastrar os segredos: `supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:seu-email`.
5. Rodar `supabase/push-cron.sql` (trocar projeto/chave) para agendar
   7h e 17h de São Paulo (10h e 20h UTC).
6. Cada pessoa abre o site instalado e toca em
   **⚙️ Configurações → Ativar notificações neste aparelho**.

## Desenvolvimento e testes

- Abrir `index.html` por um servidor local (ex.: `npx serve .`) roda a demo.
- `node tests/run-tests.js` — regras de alerta/prazo + tela nos três papéis
  (precisa de jsdom: `npm install --no-save jsdom`).
- `node tools/build-single.js [saida.html]` — gera o HTML único de teste da demo.

## O que só o dono pode fazer (pendências para sincronizar de verdade)

1. Criar o projeto no Supabase e rodar o SQL (incluindo o primeiro admin).
2. Criar/ativar as credenciais de login Google e cadastrar as URLs de retorno.
3. Informar a Project URL + anon key para preencher o `config.js`
   (ou preencher direto).
4. Escolher/criar o repositório GitHub e ativar o GitHub Pages.
5. Passar os e-mails Google da equipe e o papel de cada um.
6. (Push) Gerar as chaves VAPID e autorizar o deploy/agendamento da função.
