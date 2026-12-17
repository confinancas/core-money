# core-money — Guia do Repositório para Agentes

Núcleo dos apps de finanças da Confinanças (o Matrimoney, para casais, e depois o Meumoney), open source e auto-hospedados: cada pessoa instala na própria conta da Cloudflare, com as próprias chaves. Cada app tem um repositório fino, que usa este como dependência, presa a uma tag do GitHub (ADR-012 no doc). Conecta contas e cartões, categoriza as transações com IA (opcional) e oferece um assistente com voz (opcional). Idioma: português do Brasil. Stack: PWA em Hono + React (Vite), num Worker da Cloudflare, com banco D1 (ADR-006 e ADR-007 no doc). Estrutura e comandos: EPIC-00.

## Fonte da verdade

- **Comece pelo status**: `../money-doc/03-status/status-atual.md`.
- **Backlog/specs**: `../money-doc/` (épicos em `04-backlog/`, tasks em `04-backlog/tasks/`).
- **Processo obrigatório**: `../money-doc/05-guias/processo-de-desenvolvimento.md`. Trabalhe SOMENTE dentro do escopo da task designada; ao concluir, preencha a seção "Evidências" do arquivo da task e PARE para revisão. Bug fora do escopo: reporte, não conserte.
- **Guia operacional para agentes**: `../money-doc/05-guias/guia-execucao-agentes.md`. Leia antes de executar qualquer task.

## Comandos

- Instalar: `npm ci` (Node 22, conforme `.nvmrc`).
- Desenvolver: `npm run dev` (telas em http://localhost:5173, API em :8787, D1 local). Não precisa de conta na Cloudflare nem de `.env`.
- Ver como em produção: `npm run preview`.
- Banco local: `npm run db:migrate:local`.
- Gate, antes de entregar: `npm run gate` (lint, typecheck, testes unitários, build e integração), 2× seguidas.
- E2E (obrigatório se a task tocou `src/web`, `index.html`, `vite.config.ts`, `preset/` ou arquivos públicos): na máquina, só as specs da task, com `CI=1` e a base da task (`npx playwright test tests/e2e/<spec>.spec.ts`; ver "Portas do E2E"). O `npm run test:e2e` completo é o job `e2e` do CI do PR.
- Merge: a `main` tem fila de merge. O CI roda também no evento `merge_group`, sobre o grupo que a fila monta; job novo no `ci.yml` precisa rodar nos dois eventos.
- CPU (TASK-0010): **rota pesada** (trabalho que cresce com os dados do lar: importação, lote, recálculo, lista ou soma sobre o lar inteiro, e todo cron) mede com `npm run cpu -- tests/cpu/TASK-NNXX.json`, uma vez por task, com o lar que a spec pede; precisa do `.env` no worktree, e o branch traz a `main` antes de medir. **Rota simples** (por id, preferência, lista com `LIMIT` pequeno, número fixo de consultas) não mede na Cloudflare: as Evidências dizem as consultas dela e que não há laço sobre o lar. Rodada de correção só mede de novo a rota cuja consulta mudou.
- App fino: `npm run check:app-fino` monta uma fixture com o núcleo empacotado (`npm pack`, instalação, build, typecheck e dry-run). Quebrar um item de `exports` faz o job `app-fino` falhar.
- Arquivos locais a copiar para o worktree: `.env` da pasta principal, só para `npm run cpu`. O dev local e o gate não usam.

## Regras rígidas

1. **Nenhuma linha de código sem task especificada** e validada por Gustavo.
2. **Este repositório é público (open source).** Nunca commite `.env`, chave, token, senha, dado pessoal ou URL privada. Segredo commitado vaza para o mundo e tem que ser trocado.
3. **As chaves de quem instala vivem no banco**, entradas pelo app ([ADR-003](../money-doc/06-decisoes/ADR-003-chaves-no-banco.md)). Nenhuma rota devolve uma chave; chave nunca aparece em log ou mensagem de erro.
4. **Só o servidor fala com a Anthropic, o Google e o agregador de Open Finance.** O app (cliente) nunca recebe uma chave.
5. **Dado financeiro real nunca** em teste, fixture, log ou print. Testes usam dados fictícios prefixados `[TEST]`.
6. **Tudo cabe no plano gratuito da Cloudflare** ([ADR-008](../money-doc/06-decisoes/ADR-008-plano-gratuito.md)): cada rota e cada cron em até 10 ms de CPU, até 50 chamadas externas por execução (cada consulta ao D1 conta), consultas com índice e em lote. Regras em `../money-doc/02-arquitetura/plano-gratuito.md`.
7. **Git:** nunca commite nem faça push direto na `main`. Branch `task/<nnxx>-<slug>`, commits `TASK-NNXX: <verbo no imperativo>`, PR em rascunho contra a `main`, merge commit (nunca squash), merge só com o aceite da Fable e o "pode mergear" de Gustavo. O `money-doc` não tem proteção: o executor e a Fable commitam local, o Opus empurra.

## Arquitetura — o que você precisa saber

- Visão geral e o que está decidido: `../money-doc/02-arquitetura/stack-e-estrutura.md`.
- Limites do plano gratuito e o aviso de uso: `../money-doc/02-arquitetura/plano-gratuito.md`.
- Chaves, modo configuração e funções ligadas pela configuração: `../money-doc/02-arquitetura/configuracao-e-chaves.md`.
- IA (categorização, assistente, insights) e voz: `../money-doc/02-arquitetura/ia-e-voz.md`.
- Invariantes que toda revisão confere: `../money-doc/05-guias/guia-revisao.md`, seção 4.

## Armadilhas conhecidas (aprendidas na prática)

- **Pacote novo:** `npm install` precisa de `--legacy-peer-deps` (peer cíclico vite → @vitejs/devtools → vitest). `npm ci` não precisa.
- **Glob no TypeScript 7:** `dir/**` é recusado; use `dir/**/*`.
- **Windows:** scripts Node chamam `node node_modules/<pacote>/bin/...` com `spawn`, sem shell. Encerre todo processo que subiu (wrangler, workerd, vite, playwright), ou a pasta do worktree não pode ser apagada.
- **Proxy do Vite:** aponta para `127.0.0.1`; `localhost` resolve para `::1`, e o wrangler escuta em IPv4.
- **`wrangler tail`:** perde eventos em rajada, por isso o `npm run cpu` espaça as requisições em 1,5 s e mede de novo, uma vez, a rota que perdeu evento.
- **Lar da medição reaproveitado:** o `npm run cpu` grava o lar do arquivo uma vez e o reaproveita enquanto a impressão digital (tabela `_medicao_cpu` no banco de medição) bater e a rodada só tiver `GET`, sem fluxo de navegador. `POST`, `PUT`, `PATCH`, `DELETE` ou fluxo apagam e gravam de novo.
- **Testes de integração:** o D1 de teste é compartilhado e aplica chaves estrangeiras. O `vitest.integration.config.ts` roda um arquivo por vez (`fileParallelism: false`), e o setup esvazia as tabelas antes de cada teste, filhos antes dos pais.
- **Tailwind 4 não procura classes em `node_modules`:** o núcleo declara `@source ".."` em `src/web/styles/global.css`. Sem isso, as classes dos componentes somem nos apps finos.
- **Os apps finos só chamam `montarApp()`:** CSS e provedores ficam em `src/web/montar-app.tsx`, nunca em `src/web/main.tsx`. Caminhos do preset saem de `import.meta.url`, porque num app o núcleo está em `node_modules`.
- **shadcn:** o CLI não roda sem interação neste repositório; os componentes ficam escritos à mão em `src/web/components/ui/`.
- **`ON CONFLICT` numa chave única:** o `INSERT` não pode reusar o id da linha existente: a chave primária fica fora do conflito, e o SQLite falha. Gere um id novo em todo `INSERT`.
- **Limite do D1:** 100 parâmetros por comando. A gravação de movimentos usa 4 linhas por `INSERT`.
- **Caminhos do preset:** `marca` e `publicDir` são do app e saem de `process.cwd()`; o alias `@` vem de `import.meta.url`.
- **Vitest 4 não aplica o `define` aos projetos:** `__BRAND__` e `__DEV_ROUTES__` dos testes vêm de `tests/setup/globais.ts`.
- **Marca:** o nome não entra em `src/` nem em `index.html`; o teste `brand-literals` confere. `src/web/assets/rosto-ia.svg` não tem `<style>`: as animações estão no `global.css`.
- **Regra que decide pela vizinhança:** só escreve onde a vizinhança inteira está na leitura (ler ±10 dias para escrever ±5), em grupos de 45 ids, para caber em 100 parâmetros.
- **App fino e JSON:** `criarWorker({ marca })` precisa de cast no app, porque o JSON importado tem tipos alargados. O `concurrently` fica em `dependencies`, porque o `dev` do app o usa.
- **Instalador:** `scripts/instalar.ts` e `scripts/recuperar-acesso.ts` rodam na pasta do app, pelos `bin`. O estado fica em `.core-money/instalacao.json`, com nome fixo para qualquer marca. Os testes usam um runner falso; nenhum teste fala com a Cloudflare.
- **Medidor (`metered-d1`):** um comando preparado por um `Db` só entra no `batch` desse mesmo `Db`. Um `batch` com comando de outro medidor falha com `ZodError` do miniflare.
- **`rows_written` do D1:** conta as entradas de índice. Uma linha com dois índices sobre a coluna alterada conta mais que 1.
- **Lista de ids sem limite:** `json_each(?)`, com o JSON num único parâmetro, como em `src/worker/cycle/assign.ts`. Evita os grupos de 90.
- **Sonda do Pluggy:** `npm run -s pluggy:sonda`, porque o `-s` tira o cabeçalho do npm do stdout. As credenciais entram pelo terminal, nunca por arquivo. A fixture de 500 movimentos sai de `node tests/fixtures/pluggy/gerar-transactions-500.mjs`, seguida de `npx biome format --write` nela.
- **Modo configuração:** fora de `pronto`, o portão responde 503 a toda rota fora de `/api/setup/*` e `GET /api/health`. Teste que usa a API semeia `pronto` pelo auxiliar e chama `resetSetupCacheForTests()` antes, porque `pronto` fica em cache no módulo. O `wrangler dev` precisa do `.dev.vars` com `MASTER_KEY` (ver como-rodar).
- **E2E com duas instâncias:** a instalação pronta (semeada pelos testes) e a configuração do zero, cada uma com a própria porta de inspeção (as portas estão em "Portas do E2E"). Teste que volta à configuração usa só a configuração do zero (`PORTA_DA_CONFIGURACAO`).
- **Medidor e Drizzle:** os `select` do Drizzle contam as linhas lidas como estimativa: `raw()` conta as linhas devolvidas, porque o D1 não manda `meta` (TASK-0109). `prepare().all()` continua exato. Um erro de limite do D1 se reconhece pela causa do erro (o erro mais fundo da cadeia), nunca pelo embrulho do Drizzle, que leva o SQL e os parâmetros.
- **`json_each` como laço de fora:** `FROM json_each(?) AS j CROSS JOIN transactions AS t ON t.id = j.value`. Sem o `CROSS JOIN`, o planejador usa o índice do lar e lê o lar inteiro a cada consulta. Confira com `EXPLAIN QUERY PLAN` e com `rowsRead` num lar grande.
- **Escrita de categoria:** só `src/worker/categorization/apply.ts` grava `category_id`. A chave de casamento sai do SQL (`t.establishment_key` e `COUNTERPARTY_KEY_SQL`), nunca do corpo da requisição.
- **Parâmetros por comando:** `tests/integration/helpers/parametros.ts` conta os `?` de cada SQL no `prepare`, para provar o limite de 100.
- **UPDATE com alias:** `UPDATE transactions AS t SET ...`; no `SET`, os nomes saem sem alias, e no `WHERE` com `t.`.
- **Portas do E2E:** saem de `scripts/dev/e2e-portas.mjs`, num bloco de 10 a partir de `MM_E2E_PORTA_BASE`: instalação pronta na base, stub da IA na base + 1, configuração do zero na base + 2, Meu Pluggy falso na base + 3 e inspeção na base + 4 e + 5. Sem a variável, a base é 8788 (CI, Gustavo e quem roda à mão). Nenhum número de porta fixo no código do E2E. O executor da TASK-NNXX usa a base `20000 + 10 × NNXX`, e a Fable, `33000 + 10 × NNXX` (TASK-0109: 21090 e 34090). Sempre com `CI=1`, para o Playwright nunca reaproveitar um servidor que ficou de outra rodada.
- **E2E na máquina e no CI:** na máquina, rode só as specs da task e as que ela altera (`npx playwright test tests/e2e/<spec>.spec.ts`, com `CI=1` e a sua base). O E2E completo é o CI do PR, e é ele a prova: não rode o completo na máquina. No CI, ele roda em três jobs paralelos (`e2e-largura`, um por projeto: celular, tablet e desktop), e o job `e2e` só agrega, porque é o nome que o ruleset exige. Mutação se prova com a unidade e a integração, nunca com o E2E.
- **Data de hoje no E2E:** use `todayInSaoPaulo()` (`src/shared/sao-paulo-date.ts`), nunca `new Date().toISOString().slice(0, 10)`. Depois das 21h em São Paulo, o dia em UTC já é o seguinte, e a spec falha só nesse horário.
- **`git stash` é proibido:** a pilha de stash é uma só para a pasta principal e todos os worktrees, e outra sessão pode tirar a sua entrada (ou você, a dela). Para mutação, edite o arquivo e desfaça com `git checkout -- <arquivo>`; para guardar trabalho, faça um commit temporário.
- **`localhost` na máquina de desenvolvimento (Windows):** lá, `localhost` resolve só para `::1`, e as chamadas `page.request` das specs com WebAuthn (`cadastro`, `convite`, `login` e `aparelhos`, que usam `http://localhost:<porta>`) expiram na máquina, já na `main`. No CI (Linux) elas passam. Até a correção, a prova delas é o job `e2e` do CI.
- **`SETUP_SEM_CACHE=1`:** só nas instâncias que voltam ao cadastro do zero (a configuração do zero do E2E e o Worker da medição do fluxo `cadastro`): o portão não guarda `pronto` no módulo. Produção nunca define essa variável.
- **WebAuthn no E2E:** o rpID não pode ser IP, então o `cadastro.spec.ts` usa `http://localhost:<porta>`. O autenticador virtual fica em `tests/e2e/helpers/webauthn.ts`; `setUserVerified(false)` simula o cancelamento (`NotAllowedError`).
- **Medição por fluxo:** rota que só o navegador chama leva `via` no arquivo de medição e é medida por `scripts/dev/cpu-flows.mjs`. O fluxo `cadastro` reseta o banco de teste a cada rodada, uma chamada por instrução, e leva cerca de 30 minutos para 12 rodadas.
- **Sessão:** toda rota de `/api` fora de `src/worker/auth/public-routes.ts` exige sessão; sem cookie, 401 antes da rota. No E2E, a sessão da instalação pronta é semeada pelo global setup, e cada spec que passa pela moldura põe o cookie com `signUpAndSignIn(page)`.
- **Medição do login:** o `measure-cpu` cria a passkey de teste no banco de medição e entrega a chave privada ao autenticador virtual; o fluxo `login` não zera o banco e não liga `SETUP_SEM_CACHE`, e os passos têm pausa de 1,5 s, porque o tail perde eventos em rajada. A entrada do deploy de medição é `scripts/dev/cpu-worker.ts` (o `main` de produção continua `src/worker/index.ts`), que nunca entra no app nem no pacote.
- **Cota diária do D1 de teste:** as medições grandes (2.000 lançamentos, retroativo, importação) escrevem muitas linhas, e a cota de linhas escritas por dia da conta estoura (erro 7500). Ela renova às 00:00 UTC; meça só o que a task pede.
- **Convites:** o link só existe na resposta de criar ou de gerar novo; o banco guarda só o hash do token, e a consulta pública do convite é `POST`, com o token no corpo. Não tire as guardas do lote do aceite (uso, cônjuge, vencimento): sem a do cônjuge, duas aceitações no mesmo milissegundo dão 500 pela chave única de `members`, e não 409.
- **Teste de finalidade do desafio:** use um desafio que tenha `member_id`. Um desafio de login já é recusado por ter `member_id` nulo e, sozinho, não prova a finalidade.
- **Tipos do Worker no teste de unidade:** o tsconfig de unidade não tem `D1Database`. Funções puras ficam em módulo separado, como `src/worker/invites/status.ts`.
- **Medição:** `{id}` no caminho do arquivo de medição casa com qualquer segmento. Fluxo que precisa de sessão leva `sessao: true` e recebe o token pelo ambiente (`MM_CPU_SESSAO`).
- **Aparelhos:** remover um aparelho apaga as sessões dele antes da passkey, no mesmo lote; na ordem contrária, a chave estrangeira recusa com 500.
- **Recuperação:** o consumo do link entra no lote da passkey, com o `INSERT` condicionado ao link aberto. Não tire essa guarda: sem ela, duas abas gravam duas passkeys.
- **Mensagens da API:** os textos em `src/worker` não levam o nome da marca (o teste `brand-literals` confere). Use texto neutro, e a tela usa `brand.name`.
- **E2E que copia um link:** precisa de `grantPermissions` para a área de transferência; sem isso, a tela mostra o caminho alternativo.
- **Mutações:** rode a unidade e a integração em comandos separados. A integração ignora os arquivos de unidade, e a bateria junta dá falsa sobrevivência.
- **Varredura do ciclo:** a varredura exaustiva da transição (`tests/unit/shared/cycle.test.ts`) tem timeout de 30 s, porque passa de 5 s sob o gate.
- **Dois gates ao mesmo tempo nesta máquina:** com outro worktree rodando testes, os testes pesados (web e `fatia-em-duas-mensagens`) passam de 5 s. Rode o gate com `VITEST_MAX_WORKERS=4`, ou um de cada vez. Os dois testes de importação inteira de `fatia-em-duas-mensagens` têm timeout de 30 s pelo mesmo motivo.
- **D1 remoto e `pragma_*`:** o D1 remoto recusa `pragma_*` (SQLITE_AUTH). Para ler chaves estrangeiras, use o `CREATE TABLE` em `sqlite_master`.
- **Batch do Drizzle no D1:** `db.batch()` não aceita `db.run()` com SQL cru. Para SQL cru num batch, use `db.$client.batch(...)`, que é o binding medido.
- **Configurações:** uma seção nova é um `Section<Nome>.tsx` e uma linha em `sections.ts`, com `tabletColumn` e `desktopColumn`. O layout da tela não muda.
- **E2E na instalação pronta:** chame `semearInstalacaoPronta()` antes de `semeiaSessaoDaInstalacaoPronta()`, e no `beforeAll` de toda spec que pode rodar sozinha; sem ele, a tela cai na configuração inicial. Teste que muda o dia de início volta o `cycle_start_day` a 11 antes de cada teste, e teste que sai do app usa sessão própria, para não derrubar a dos outros.
- **Sair:** o `sair` do `SessionProvider` só vira "saiu" quando a API responde; sem resposta, a tela fica com o aviso e a sessão continua. `encerrarLocal` só serve quando o servidor já encerrou a sessão (remoção do próprio aparelho em uso).
- **`ShareLink`:** passe `uso` (convite ou recuperação), que muda os rótulos de acessibilidade.
- **Renda fixa:** o `GET` soma por moeda no SQL (janela na consulta das ativas); `expectedPerCycle` em `src/shared/fixed-incomes.ts` é a regra, e a integração confere as duas.
- **E2E do Meu Pluggy:** a spec põe `test.setTimeout(120_000)`, porque cada `executaSql` ou `consultaSql` sobe o `wrangler` (3 a 5 s). Não baixe o tempo.
- **Despachante do cron:** `TAREFAS_DO_CRON` em `src/worker/cron/despachante.ts`; as leves vêm antes, e uma pesada por execução. A ordem está provada em dois testes (`tests/integration/cron-despachante.test.ts` e `tests/integration/cron/despachante.test.ts`): ao acrescentar uma tarefa, atualize os dois. As leves rodam sempre; das pesadas, a que trabalhou encerra a rodada, e o ponto de partida gira pelo contador do cron (`PASSO_DO_CRON_MS`).
- **Cotação do dólar:** o cron é `fillPendingFxRates(env, { now, fetch, db })` (`src/worker/income/fx.ts`), tarefa leve do despachante; não chamar do pipeline. A PTAX vem pela BrasilAPI, porque o Banco Central responde 403 a toda chamada que sai da rede da Cloudflare (da máquina ele responde 200, e o teste local engana). A BrasilAPI recusa a data de hoje: a cotação entra no dia seguinte. Nenhum teste fala com ela: use o `fetch` falso.
- **Renda do ciclo:** `usdInBrlCents` é nulo sem renda em dólar, e não zero; a tela trata com `?? 0`. Recebimento ligado a transação soma o valor atual dela e fica de fora se ela estiver oculta ou removida.
- **Pipeline:** a leitura de linhas (`SQL_LINHAS`) já traz as colunas do extrato. Não abra leitura nova por lote: o teste de custo tem teto de leituras por transação. Exceção da TASK-0406: o matcher de contas fixas (`src/worker/fixed-bills/matcher.ts`, no fim de `processNewTransactions`) soma 1 chamada de leitura, e mais 1 de escrita quando alguma transação casa; o teto dos testes de custo é 3 chamadas, e 4 com conta casando.
- **Contas fixas:** o matcher grava `spend_type` com origem `regra` nas transações das contas (exceção à regra de que só `apply.ts` e `derive.ts` gravam tipo), e `revertAutomaticRuleStmts` poupa as linhas com `fixed_bill_id`. A escrita do matcher confere de novo na própria instrução (`fixed_bill_id IS NULL` e a conta ativa), porque a conta pode mudar entre a leitura e a escrita.
- **Regras:** a lista não inclui `conta_destino`, e o retroativo só existe para estabelecimento (422 nos outros escopos). A busca não diferencia acento nem caixa.
- **`vi.mock` com `cloudflare:test`:** o `main` do Worker carrega antes do `vi.mock`. Um módulo que importa `bank/repository` (e, por ele, `afterIngest`) é carregado sob demanda (`import()`), senão o espião não recebe a chamada.
- **Mutação com `sed`:** rode sem merge ou checkout concorrente no mesmo worktree, e confira no fim que o `git status` está igual ao HEAD.
- **Junção no Windows:** remova com `[System.IO.Directory]::Delete(caminho, false)`, que tira só o link e não apaga o destino.
- **Limpeza de E2E que mexe em bancos:** nada de `DELETE` geral em `bank_items` nem em `pluggy_connections`, porque `transactions` e `accounts` de outras specs referenciam esses bancos. Apague só as linhas do próprio arquivo.
- **Asserção logo depois de um clique que troca de tela:** um texto que existe nas duas telas acha dois elementos (strict mode) e falha sem tentar de novo. Espere primeiro um título que só a tela nova tem.
- **`goBack` depois de um clique que troca de tela:** a URL troca antes de a tela trocar. Esperar só a URL e voltar faz o `goBack` chegar antes da troca, e a tela velha continua montada, com o estado dela (falha só na primeira tentativa do CI: o retry roda com trace e fica mais lento). Espere a tela velha sair (um elemento só dela com contagem zero) antes de voltar.
- **Datas de validade em fixture:** `expires_at`, `consent_expires_at` e afins vão em 2099, nunca numa data próxima: a data fixa vence com o relógio e deixa o gate da `main` vermelho (aconteceu com o convite de teste em 2026-11-20).
- **E2E que muda o estado da instância pronta:** o lar é um só para todas as specs. Uma spec que muda chave, pendências ou fila esconde e devolve o que é dela (como `isolaFila` e `liberaFila` na spec da fila para categorizar), porque as outras specs leem o mesmo estado.
- **Capturas de tela no E2E:** o `fullPage` do Playwright redimensiona a janela, e a tela remonta (volta ao esqueleto). Capture a janela, na largura do projeto.
- **Sincronização diária:** `src/worker/sync/daily.ts` agenda uma execução `diaria` por banco por dia, e ela roda na fila como a importação. O dia é o de São Paulo (`INICIO_DO_DIA_EM_SAO_PAULO`), não o do UTC. `POST /api/bank-items/:id/sync` (Baixar agora) só aceita depois de uma falha que repetir resolve (`situacaoDoBanco`): com a última atualização certa, responde 409 `sem_falha`. O que sumiu do banco sai com `marcarSumicos`, com as guardas de `src/worker/sync/regras.ts`: janela vazia não marca; mais de 30% e pelo menos 5 não marca e grava `conferir_sumidas`.
- **Tipo de gasto:** `spend_type` só é gravado em `src/worker/categorization/apply.ts` (a herança vai junto com a categoria), em `src/worker/spend-types/derive.ts` e nas migrações 0008 e 0022 (esta, o tipo padrão do estorno corrigido). O SQL da herança é `tipoDaCategoriaSql` (`src/worker/spend-types/resolve.ts`), e o espelho em TypeScript é `resolveSpendType`. A guarda de entrada (`setDoTipoDaCategoria(..., soSaidas)`) só vale no PUT de categoria: regra não casa entrada, e o pipeline tem teto de leituras por transação.
- **Web não importa de `src/worker`:** constantes compartilhadas vão para `src/shared`.
- **D1 e profundidade de expressão:** uma cadeia de `REPLACE` com muitos níveis estoura `Expression tree is too large (maximum depth 100)`. A normalização de acento da contraparte usa 13.
- **Tela Renda e confirmar à mão:** o cartão da renda guarda qual formulário está aberto; ao confirmar ou desfazer, feche o formulário e solte o estado de carregamento (`finally`), porque o cartão não remonta quando a tela relê os dados.
- **Cotação do recebimento manual:** `POST /fixed-incomes/:id/receipts` só copia a cotação de outro recebimento da mesma renda no ciclo; sem nenhum, ela vem do cron. No E2E, grave `fx_rate`/`fx_date` à mão.
- **Fotografia do ciclo:** `ensureCycleSnapshot` (`src/worker/cycle/snapshot.ts`) é a tarefa leve `fotografia-do-ciclo` do despachante: até 5 idas ao D1 por lar a cada execução, com um `try/catch` por lar. Grava os `pct_*` e `target_computed_on` uma vez (`WHERE target_computed_on IS NULL`), e o recálculo mantém os `pct_*`. O previsto de cada renda do ciclo anterior é congelado em `cycles.income_snapshot_json` na primeira gravação (`WHERE income_snapshot_json IS NULL`), e `computeCycleIncome` o usa. Não tire essas guardas nem o lar das três escritas: `tests/integration/cycle/snapshot.test.ts` prova cada um com outra chamada gravando no meio. A chamada que perde a corrida devolve o próprio cálculo, e não o gravado: quem mostra o resumo lê a linha de `cycles`.
