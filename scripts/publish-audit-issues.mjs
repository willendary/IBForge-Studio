#!/usr/bin/env node
/**
 * Publica automaticamente as 7 Milestones e 20 Issues da Auditoria Técnica do IBForge Studio
 * diretamente no GitHub (idempotente: ignora milestones e issues já existentes pelo título).
 *
 * Uso:
 *   # Simulação (não altera nada no GitHub):
 *   node scripts/publish-audit-issues.mjs --dry-run
 *
 *   # Publicar Milestones e Issues (usa GH_TOKEN / GITHUB_TOKEN ou login ativo do `gh auth`):
 *   GITHUB_TOKEN=ghp_xxx node scripts/publish-audit-issues.mjs
 *   # (PowerShell) $env:GITHUB_TOKEN="ghp_xxx"; node scripts/publish-audit-issues.mjs
 *
 *   # Opcional: também comentar e fechar as 7 issues antigas já implementadas na v1.13.0:
 *   node scripts/publish-audit-issues.mjs --close-resolved
 */

import { execFileSync } from 'child_process';

const DEFAULT_REPO = 'willendary/IBForge-Studio';
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const closeResolved = args.includes('--close-resolved');
const repoArgIdx = args.indexOf('--repo');
const repo = repoArgIdx >= 0 && args[repoArgIdx + 1] ? args[repoArgIdx + 1].trim() : DEFAULT_REPO;

if (!REPO_RE.test(repo)) {
  console.error(`[erro] Repositório inválido: "${repo}". Use o formato usuario/repositorio.`);
  process.exit(1);
}

const MILESTONES = [
  {
    key: 'M1',
    title: 'M1 — Confiabilidade & Dados Reais',
    description:
      'Corrigir EXECUTE BLOCK/SET TERM, eliminar simulações em memória com falso sucesso em DBA/Services, restaurar arquivos de empacotamento/associação, endurecer segurança Electron e ler métricas reais de MON$DATABASE.',
  },
  {
    key: 'M2',
    title: 'M2 — Motor Firebird Profissional',
    description:
      'Compatibilidade fiel FB 2.5–5.0, BLOBs binários reais, limites/timeouts configuráveis, transações configuráveis (SET TRANSACTION, RETAINING) e sessões isoladas por aba.',
  },
  {
    key: 'M3',
    title: 'M3 — Performance & Diagnóstico DBA',
    description:
      'Central de Diagnóstico em tempo real via tabelas MON$: consultas ativas, transações, locks/conflitos, I/O, memória, polling seguro e histórico temporal.',
  },
  {
    key: 'M4',
    title: 'M4 — Comparador Profissional',
    description:
      'Comparador completo de estrutura (diff lado a lado, seleção granular, ordenação topológica) e comparador/sincronizador real de dados entre bancos.',
  },
  {
    key: 'M5',
    title: 'M5 — Experiência de Desenvolvimento',
    description:
      'Editor SQL com lint pré-execução e múltiplos resultados, Database Explorer com subnós e RDB$DEPENDENCIES real, paginação determinística com navegação por FK e ergonomia avançada.',
  },
  {
    key: 'M6',
    title: 'M6 — Arquitetura, Qualidade & Escala',
    description:
      'Remoção do motor simulado legado do bundle, logs estruturados com rotação, padronização de lockfile, auditoria de dependências e suíte de integração contra Firebird real (Docker 3/4/5).',
  },
  {
    key: 'M7',
    title: 'M7 — Documentação & Inteligência Opcional',
    description:
      'Exportação Git-per-Object real em pasta local, documentação rica do banco/repositório e assistente inteligente opt-in para Firebird.',
  },
];

const ISSUES = [
  {
    id: 'N1',
    milestone: 'M1',
    title: '[BUG][SQL EDITOR] Corrigir corrupção de EXECUTE BLOCK com variáveis PSQL (:var) e SET TERM ^;',
    labels: ['bug', 'editor-sql', 'priority: critical'],
    body: `## Contexto
Blocos anônimos PSQL (\`EXECUTE BLOCK\`) com \`SET TERM ^;\` e variáveis locais (\`:v_nome\`) são uso diário de desenvolvedores Firebird.

## Problema
Ao pressionar **F9** em um \`EXECUTE BLOCK\`, o Editor SQL envia apenas o primeiro \`SELECT ... INTO\` interno para o Firebird (gerando \`Token unknown - line X, column Y, into\`) e ainda preserva o terminador customizado (\`^\`) no final do bloco.

## Situação atual
- \`src/components/SqlEditorTab.tsx\` (linhas 444–458): \`resolveSqlWithParams\` confunde variáveis PSQL declaradas (\`DECLARE ...\`) com parâmetros nomeados, substitui \`:v_*\` por \`NULL\` e aplica uma regex legada que arranca todo o \`EXECUTE BLOCK ... BEGIN ... END\` enviando apenas o primeiro \`SELECT/INSERT/UPDATE/DELETE\` interno.
- \`src/engine/sqlStatementSplitter.ts\`: mantém o terminador customizado (\`end^\`) na string retornada para \`ibforge:db-query\`.
- \`electron/firebirdEngine.cjs\` (linhas 181–282): \`splitFirebirdScript\` avança o índice com o tamanho do *novo* terminador em vez do antigo após \`SET TERM\` e não trata \`SET TERM ^;\` sem espaço antes de \`;\`.

## Resultado esperado
Qualquer \`EXECUTE BLOCK\` (com ou sem \`SET TERM ^;\`, \`SET TERM ^ ;\`, comentários e variáveis \`:var\`) executa integralmente no Firebird tanto no Editor SQL (F9) quanto no Script Executive.

## Escopo técnico
- Remover o fallback legado de \`EXECUTE BLOCK\` em \`resolveSqlWithParams\`.
- Tornar \`extractNamedParameters\` ciente de blocos PSQL (\`EXECUTE BLOCK\`, \`CREATE/ALTER PROCEDURE/TRIGGER/FUNCTION/PACKAGE\`) e variáveis declaradas em \`DECLARE [VARIABLE]\` / parâmetros \`IN/OUT\`, ignorando strings, comentários e casts \`::\`.
- Fazer \`splitSqlStatementsWithRanges\` retornar a instrução limpa (sem o terminador customizado \`^\`) e corrigir o parser \`SET TERM\` em \`sqlStatementSplitter.ts\` e \`electron/firebirdEngine.cjs\`.

## Arquivos / componentes envolvidos
- \`src/components/SqlEditorTab.tsx\`
- \`src/engine/sqlStatementSplitter.ts\`
- \`src/engine/proFeatures.ts\`
- \`electron/firebirdEngine.cjs\`

## Critérios de aceite
- [ ] \`set term ^; execute block as declare v_x integer = 1; begin select 1 from rdb$database into :v_x; end^ set term ;^ commit;\` executa sem erros via F9 e via Script Executive.
- [ ] Consultas \`SELECT * FROM T WHERE ID = :ID\` continuam abrindo o painel de parâmetros normalmente.
- [ ] Variáveis declaradas em \`EXECUTE BLOCK\` não disparam substituição por \`NULL\`.

## Testes necessários
- Testes unitários em \`sqlStatementSplitter.test.ts\`, \`firebirdEngine.test.cjs\` e \`proFeatures\` cobrindo \`SET TERM ^;\`, \`SET TERM ^ ;\`, \`SET TERM ;^\`, blocos aninhados (\`WHILE ... BEGIN ... END\`), comentários com \`;\` e variáveis \`:v_*\`.

**Prioridade:** P0 (Crítico) · **Dependências:** Nenhuma`,
  },
  {
    id: 'N2',
    milestone: 'M1',
    title: '[BUG][DBA/SERVICES] Eliminar simulações em memória com falso sucesso em gbak, gfix, Sweep, Sessões, Grants, Data Pump e Massa de Dados',
    labels: ['bug', 'firebird-dba', 'priority: critical'],
    body: `## Contexto
Uma IDE profissional de banco de dados nunca pode reportar sucesso de backup, validação, sweep ou alteração de permissões sem executar a operação real no servidor Firebird.

## Problema
Múltiplas telas administrativas executam apenas mutações locais em React ou geram arquivos JSON falsos com extensões \`.fbk\`/\`.nbk\`, dando falsa sensação de segurança ao DBA.

## Situação atual
- \`src/components/ServicesTab.tsx\`: \`handleRunBackup\` grava JSON em \`.fbk\`; \`handleRunGfix\` imprime \`"0 páginas corrompidas"\` sem consultar o banco; \`handleCreateUser\` e \`toggleGrant\` alteram apenas o estado em memória e usam roles fixas (\`ROLE_VENDAS\`, \`ROLE_FINANCEIRO\`, \`ROLE_LEITURA\`); \`handleRunPump\` e \`handleImportCsv\` inserem apenas em \`table.rows\` em memória.
- \`src/components/DbaSuiteTab.tsx\`: \`handleRunSweep\` altera números em memória e dispara confete; "Encerrar Sessão" (linha 332) apenas remove da lista local sem \`DELETE FROM MON$ATTACHMENTS\`; \`handleApplyRecommendedIndex\` (linha 167) não executa \`CREATE INDEX\`; \`handleNbackupAction\` gera JSON em \`.nbk\` e não executa \`ALTER DATABASE BEGIN/END BACKUP\`; \`replicationMode\` altera apenas estado local.
- \`src/components/DataEngineeringTab.tsx\`: \`handleGenerateRows\` e \`searchDatabaseData\` operam apenas em \`table.rows\` em memória.

## Resultado esperado
Todas as ações executáveis via SQL (\`CREATE USER\`, \`GRANT\`/\`REVOKE\`, \`CREATE INDEX\`, \`SET STATISTICS INDEX\`, \`DELETE FROM MON$ATTACHMENTS\`, \`ALTER DATABASE BEGIN/END BACKUP\`, \`INSERT\` em lote) devem rodar no Firebird real (com transação e erro real em caso de falha). Ações que dependem de binários externos (\`gbak\`, \`gfix\`, \`nbackup\`, \`gstat\`) devem invocar os binários reais (via #5) ou indicar explicitamente indisponibilidade — nunca simular sucesso.

## Escopo técnico
- Substituir cada handler simulado por chamadas reais via \`onExecuteQuery\` / \`onExecuteScript\` / IPC de serviços.
- Remover roles fixas da matriz de Grants, lendo \`activeDb.roles\` e \`activeDb.users\` reais.
- Exigir confirmação explícita em operações destrutivas (\`DELETE FROM MON$ATTACHMENTS\`, \`ALTER DATABASE BEGIN BACKUP\`).

## Arquivos / componentes envolvidos
- \`src/components/ServicesTab.tsx\`
- \`src/components/DbaSuiteTab.tsx\`
- \`src/components/DataEngineeringTab.tsx\`
- \`electron/main.cjs\`

## Critérios de aceite
- [ ] Nenhuma tela gera \`.fbk\`/\`.nbk\` em formato JSON falso nem reporta sucesso sem execução real no servidor.
- [ ] Encerrar sessão executa \`DELETE FROM MON$ATTACHMENTS WHERE MON$ATTACHMENT_ID = ?\` e recarrega a lista real.
- [ ] Criar índice, aplicar grant/revoke e importar CSV persistem no Firebird e permanecem após F5 (Atualizar Metadados).

## Testes necessários
- Testes unitários de geração de SQL seguro (escaping e quoting) para grants, users, index e carga em lote; testes de integração contra Firebird real validando persistência após reconexão.

**Prioridade:** P0 (Crítico) · **Dependências:** Relaciona-se a #5 e #49`,
  },
  {
    id: 'N3',
    milestone: 'M1',
    title: '[BUG][PACKAGING] Restaurar electron/installer.nsh e integração de associação de arquivos (.sql, .fdb, .gdb)',
    labels: ['bug', 'architecture', 'priority: critical'],
    body: `## Contexto
O instalador NSIS (para preservar o ícone fixado na barra de tarefas durante updates in-place) e a abertura direta de arquivos \`.sql\`/\`.fdb\`/\`.gdb\` no Windows dependem de módulos específicos no pacote Electron.

## Problema
Três arquivos essenciais do empacotamento estão vazios (0 bytes), gerando falso positivo nos testes e impedindo a associação real de arquivos e customizações do instalador.

## Situação atual
- \`electron/installer.nsh\` possui **0 bytes**, embora seja incluído por \`electron-builder.json:68\` (\`"include": "electron/installer.nsh"\`).
- \`electron/fileAssociation.cjs\` (0 bytes) e \`electron/fileAssociation.test.cjs\` (0 bytes, executado em \`npm run test:engine\` sem rodar nenhum teste).
- \`electron/main.cjs\` não implementa \`app.requestSingleInstanceLock()\`, listener \`second-instance\` nem leitura de \`process.argv\` para abrir arquivos \`.sql\`/\`.fdb\` clicados no Windows Explorer.

## Resultado esperado
Instalador NSIS preserva corretamente o AppUserModelID e o atalho fixado na barra de tarefas durante atualizações, e abrir um arquivo \`.sql\`, \`.fdb\` ou \`.gdb\` pelo Windows abre o arquivo diretamente na janela ativa do IBForge Studio.

## Escopo técnico
- Implementar \`electron/installer.nsh\` com AppUserModelID consistente, preservação de atalho fixado na barra de tarefas e atualização limpa no mesmo diretório.
- Implementar \`electron/fileAssociation.cjs\` com parser seguro de argumentos de linha de comando (ignorando flags do Electron/Chromium e validando extensões \`.sql\`/\`.ddl\`/\`.psql\`/\`.fdb\`/\`.gdb\`).
- Integrar single-instance lock + fila de arquivo pendente até o renderer ficar pronto em \`electron/main.cjs\`, \`electron/preload.cjs\` e \`src/App.tsx\`.

## Arquivos / componentes envolvidos
- \`electron/installer.nsh\`
- \`electron/fileAssociation.cjs\`
- \`electron/fileAssociation.test.cjs\`
- \`electron/main.cjs\`
- \`electron/preload.cjs\`
- \`src/App.tsx\`

## Critérios de aceite
- [ ] \`npm run test:engine\` executa casos reais de \`fileAssociation.test.cjs\`.
- [ ] Build NSIS via \`electron-builder\` inclui \`installer.nsh\` sem warnings ou erros.
- [ ] Duplo clique em \`.sql\` abre nova aba SQL preenchida; duplo clique em \`.fdb\` abre o cadastro/conexão com o caminho preenchido.

## Testes necessários
- Testes unitários de parsing de \`argv\` (caminhos Windows com espaços, aspas, flags \`--*\`, entradas inválidas) e validação manual do instalador NSIS no Windows.

**Prioridade:** P0 (Crítico) · **Dependências:** Relaciona-se a #13`,
  },
  {
    id: 'N4',
    milestone: 'M1',
    title: '[BUG][PERFORMANCE/MON$] Ler métricas reais de MON$DATABASE (OIT, OAT, OST, Next Tx, Sweep, Forced Writes) e corrigir sessão atual',
    labels: ['bug', 'firebird-dba', 'priority: high'],
    body: `## Contexto
Os indicadores de saúde transacional (\`OIT\`, \`OAT\`, \`OST\`, \`Next Transaction\`, \`Transaction Gap\`, \`Sweep Interval\`) são o principal termômetro de saúde de bancos Firebird em produção.

## Problema
Em conexões reais, o painel **Saúde & Diagnóstico** (\`ConnectionHealthPanel.tsx\`), **Transações & MON$** (\`DbaSuiteTab.tsx\`) e **gstat** (\`ServicesTab.tsx\`) exibem sempre \`OIT=1, OAT=1, Next=2, Gap=0\`.

## Situação atual
- \`electron/firebirdEngine.cjs\` (linhas 372–406, \`readConnectionInfo\`) consulta apenas \`MON$PAGE_SIZE\`, \`MON$ODS_MAJOR\` e \`MON$ODS_MINOR\`.
- Os campos \`oldestTransaction\`, \`oldestActive\`, \`nextTransaction\`, \`sweepInterval\` e \`pageBuffers\` permanecem congelados nos defaults de \`src/engine/databaseProfile.ts:34-36\`.
- \`src/components/DbaSuiteTab.tsx:329\` compara \`s.attachmentId !== 101\` (ID fictício) em vez de \`CURRENT_CONNECTION\`.

## Resultado esperado
Todos os indicadores de cabeçalho e transações são lidos de \`MON$DATABASE\` em tempo real, com atualização sob demanda e detecção exata da própria sessão via \`CURRENT_CONNECTION\`.

## Escopo técnico
- Expandir \`readConnectionInfo\` e criar query leve de refresh para ler \`MON$OLDEST_TRANSACTION\`, \`MON$OLDEST_ACTIVE\`, \`MON$OLDEST_SNAPSHOT\`, \`MON$NEXT_TRANSACTION\`, \`MON$SWEEP_INTERVAL\`, \`MON$PAGE_BUFFERS\`, \`MON$SQL_DIALECT\`, \`MON$FORCED_WRITES\`, \`MON$READ_ONLY\`, \`MON$BACKUP_STATE\`, \`MON$PAGES\`, \`MON$CREATION_DATE\` e \`CURRENT_CONNECTION\` (com fallback seguro para colunas ausentes no FB 2.5).
- Atualizar \`ConnectionHealthPanel\`, \`DbaSuiteTab\` e \`ServicesTab\` para exibir os dados reais e sinalizar quando o servidor não suporta \`MON$\`.

## Arquivos / componentes envolvidos
- \`electron/firebirdEngine.cjs\`
- \`src/engine/types.ts\`
- \`src/engine/healthDiagnostics.ts\`
- \`src/components/ConnectionHealthPanel.tsx\`
- \`src/components/DbaSuiteTab.tsx\`
- \`src/components/ServicesTab.tsx\`

## Critérios de aceite
- [ ] OIT, OAT, OST, Next Transaction, Page Buffers, Forced Writes e SQL Dialect batem exatamente com \`gstat -h\` / \`SELECT * FROM MON$DATABASE\`.
- [ ] A linha da própria sessão é identificada por \`CURRENT_CONNECTION\` e não oferece botão para se auto-encerrar.

## Testes necessários
- Testes unitários de mapeamento de payload \`MON$DATABASE\` (incluindo fallback FB 2.5) e validação em banco Firebird real.

**Prioridade:** P1 (Alta) · **Dependências:** Relaciona-se a #4, #31 e #51`,
  },
  {
    id: 'N5',
    milestone: 'M3',
    title: '[FEATURE][PERFORMANCE] Central de Diagnóstico em Tempo Real (MON$): Queries Ativas, Locks/Conflitos, I/O, Memória e Histórico Temporal',
    labels: ['enhancement', 'firebird-dba', 'priority: high'],
    body: `## Contexto
Atualmente o monitoramento carrega apenas uma foto estática de \`MON$ATTACHMENTS\` na montagem da aba, sem visibilidade de consultas em execução, transações abertas, locks, I/O ou consumo de memória.

## Oportunidade
Transformar a área de Performance em uma central profissional de diagnóstico capaz de responder rapidamente "por que o banco está lento agora?" sem sobrecarregar o servidor monitorado.

## Situação atual
- \`src/components/DbaSuiteTab.tsx\` (linhas 90–117) executa um único \`SELECT\` em \`MON$ATTACHMENTS\` uma única vez, com \`txId: 0\` e \`txAge: 0\` fixos, sem \`MON$TRANSACTIONS\`, \`MON$STATEMENTS\`, \`MON$IO_STATS\`, \`MON$RECORD_STATS\` ou \`MON$MEMORY_USAGE\`, e sem polling configurável.

## Resultado esperado
Painel de Monitoramento ao vivo com visões de **Sessões (\`MON$ATTACHMENTS\`)**, **Transações Abertas (\`MON$TRANSACTIONS\`)**, **Consultas em Execução (\`MON$STATEMENTS\`)**, **I/O & Leituras (\`MON$IO_STATS\` / \`MON$RECORD_STATS\`)**, **Memória (\`MON$MEMORY_USAGE\`)** e **Alertas de Contenção/Transações Longas**, com gráficos de tendência temporal em ring buffer.

## Escopo técnico
- Criar módulo \`src/engine/monQueries.ts\` com queries adaptadas por versão do Firebird (2.5 / 3.0 / 4.0 / 5.0), sem exibir métricas indisponíveis de forma enganosa.
- Implementar polling configurável (\`Manual\`, \`2s\`, \`5s\`, \`10s\`, \`30s\`) com pausa automática quando a aba ou janela estiver inativa e uso de transação \`READ COMMITTED READ ONLY\`.
- Permitir cancelar consulta em execução (\`DELETE FROM MON$STATEMENTS WHERE MON$STATEMENT_ID = ?\`) e inspecionar SQL completo, usuário, IP e duração.
- Calcular e alertar: cache hit ratio (\`page_fetches\` vs \`page_reads\`), alto volume de \`MON$RECORD_SEQ_READS\`, queries demoradas e transações presas segurando OAT.

## Arquivos / componentes envolvidos
- \`src/engine/monQueries.ts\` (novo)
- \`src/components/DbaSuiteTab.tsx\`
- \`src/components/ConnectionHealthPanel.tsx\`
- \`electron/firebirdEngine.cjs\`

## Critérios de aceite
- [ ] Polling pausa automaticamente ao trocar de aba ou minimizar a janela.
- [ ] Cache hit, leituras indexadas vs sequenciais, transações abertas e queries ativas refletem carga real sem travar o Editor SQL.
- [ ] Recursos indisponíveis em versões mais antigas do Firebird mostram aviso claro em vez de erro SQL ou zeros fictícios.

## Testes necessários
- Testes unitários do gerador de queries por versão Firebird e do cálculo de deltas/cache hit; teste prático confirmando baixo overhead de monitoramento.

**Prioridade:** P1 (Alta) · **Dependências:** #N4, #4, #51`,
  },
  {
    id: 'N6',
    milestone: 'M2',
    title: '[BUG][FIREBIRD ENGINE] Suporte real a BLOBs binários (SUB_TYPE 0), limite de linhas configurável e timeout ajustável',
    labels: ['bug', 'firebird-dba', 'editor-sql', 'priority: high'],
    body: `## Contexto
Bancos Firebird corporativos armazenam PDFs, imagens, XMLs, certificados e arquivos em colunas \`BLOB SUB_TYPE 0\` (binário) e \`SUB_TYPE 1\` (texto), além de executarem consultas analíticas que podem ultrapassar 30 segundos ou 2.000 linhas.

## Problema
O motor atual corrompe BLOBs binários durante a leitura, trunca silenciosamente resultados acima de 2.000 linhas mesmo quando o usuário escreveu \`FIRST 5000\`, e aborta consultas legítimas em 30 segundos fixos.

## Situação atual
- \`electron/firebirdEngine.cjs:299\`: \`blobAsText: true\` força decodificação UTF-8 para todos os BLOBs, corrompendo bytes binários (\`SUB_TYPE 0\`).
- \`electron/firebirdEngine.cjs:56-58,97-109\`: \`MAX_UI_ROWS = 2000\`, \`Buffer > 8192\` é convertido na string literal \`"[BLOB X bytes]"\`, e \`QUERY_TIMEOUT_MS = 30000\` é constante fixa.

## Resultado esperado
Leitura fiel de BLOBs binários sem corrupção UTF-8, visualização/download/upload real (imagem, PDF, hex, texto/XML/JSON), limite de linhas que respeita \`FIRST\`/\`ROWS\` explícito da query e timeout configurável por conexão/execução.

## Escopo técnico
- Diferenciar \`SUB_TYPE 1\` (texto) de \`SUB_TYPE 0\` (binário) na leitura do driver, preservando metadados/bytes e criando IPC sob demanda para carregar, salvar em disco e gravar BLOBs sem inflar o tráfego da grade.
- Respeitar \`FIRST\`/\`ROWS\`/\`FETCH FIRST\` explícitos e tornar \`DEFAULT_SELECT_LIMIT\` e \`QUERY_TIMEOUT_MS\` configuráveis nas preferências e no perfil de conexão (incluindo opção sem timeout com cancelamento real).

## Arquivos / componentes envolvidos
- \`electron/firebirdEngine.cjs\`
- \`electron/main.cjs\`
- \`electron/preload.cjs\`
- \`src/components/SqlEditorTab.tsx\`
- \`src/components/Modals.tsx\`

## Critérios de aceite
- [ ] Upload e download de um PDF/PNG em \`BLOB SUB_TYPE 0\` preserva o hash SHA-256 idêntico byte a byte.
- [ ] \`SELECT FIRST 3500 * FROM ...\` retorna 3.500 linhas sem truncamento silencioso em 2.000.
- [ ] Timeout configurável funciona e o cancelamento interrompe a consulta sem travar a fila.

## Testes necessários
- Testes unitários de \`applyDefaultSelectLimit\` e normalização de BLOBs; teste de integração round-trip de BLOB binário e texto > 128 KB.

**Prioridade:** P1 (Alta) · **Dependências:** Relaciona-se a #9`,
  },
  {
    id: 'N7',
    milestone: 'M2',
    title: '[BUG][FIREBIRD ENGINE] Corrigir mapeamento de tipos FB 4/5 e cobertura completa de metadados (FB 2.5 a 5.0)',
    labels: ['bug', 'firebird-dba', 'priority: high'],
    body: `## Contexto
O IBForge Studio precisa operar com fidelidade em todas as versões em uso no mercado (Firebird 2.5 legado até Firebird 5.0).

## Problema
A leitura de metadados classifica incorretamente tipos do Firebird 4/5, fixa propriedades em zero, falha silenciosamente em queries incompatíveis com FB 2.5 e dispara 17 consultas concorrentes sobre o mesmo socket engolindo erros reais.

## Situação atual (\`electron/firebirdEngine.cjs\`)
- \`typeNameFromField\` (linhas 703–754): classifica tipos \`24\` (\`DECFLOAT(16)\`) e \`25\` (\`DECFLOAT(34)\`) como \`INT128\`/\`DECIMAL\`, e cai em \`TYPE_28\`/\`TYPE_29\` para \`TIME WITH TIME ZONE\` / \`TIMESTAMP WITH TIME ZONE\`.
- \`loadMetadata\` (linhas 789–1180): dispara 17 queries em \`Promise.all\` na mesma conexão; \`readOptional\` engole falhas reais de rede/permissão; triggers fixam \`position: 0\` (falta \`RDB$TRIGGER_SEQUENCE\`); generators fixam \`value: 0, increment: 1\`; \`RDB$FUNCTIONS\` falha no FB 2.5 por selecionar \`RDB$FUNCTION_SOURCE\` e ignora \`RDB$FUNCTION_ARGUMENTS\`; constraints \`CHECK\` não leem a expressão (\`RDB$CHECK_CONSTRAINTS\`); índices ignoram \`RDB$EXPRESSION_SOURCE\` e \`RDB$CONDITION_SOURCE\` (parciais FB 5.0); \`users\` retorna sempre \`[]\` (não lê \`SEC$USERS\`); \`RDB$USER_PRIVILEGES\` não agrupa privilégios nem lê \`RDB$FIELD_NAME\` e \`RDB$USER_TYPE\`.

## Resultado esperado
Detecção explícita da versão do Firebird (\`2.5\`, \`3.0\`, \`4.0\`, \`5.0\`) orientando queries compatíveis de catálogo, mapeamento 100% fiel de tipos e carregamento confiável de metadados com relato de avisos parciais.

## Escopo técnico
- Corrigir \`typeNameFromField\` para todos os códigos de tipo até Firebird 5.0 (\`DECFLOAT(16/34)\`, \`INT128\`, \`TIME/TIMESTAMP WITH TIME ZONE\`, \`BOOLEAN\`, charsets/collations).
- Detectar \`engineVersion\` antes da carga e adaptar queries (\`RDB$PACKAGES\`, \`SEC$USERS\`, \`RDB$GENERATOR_INCREMENT\`, \`RDB$CONDITION_SOURCE\`, \`RDB$FUNCTION_SOURCE\`).
- Substituir \`Promise.all\` descontrolado por execução controlada, diferenciando recurso não suportado pela versão de erro de conexão/permissão.

## Arquivos / componentes envolvidos
- \`electron/firebirdEngine.cjs\`
- \`src/engine/types.ts\`
- \`src/engine/ddlGenerator.ts\`

## Critérios de aceite
- [ ] \`typeNameFromField\` cobre todos os tipos FB 2.5–5.0 sem retornar \`TYPE_XX\`.
- [ ] Triggers exibem \`POSITION\` real; \`CHECK\` constraints exibem expressão; índices de expressão e parciais (FB 5) aparecem corretamente no Explorer e DDL.
- [ ] Bancos FB 2.5 carregam UDFs/functions sem erro silencioso; FB 3+ carregam \`SEC$USERS\` e \`RDB$PACKAGES\`.

## Testes necessários
- Testes unitários cobrindo toda a tabela de tipos FB 2.5–5.0 e parsers de metadados; testes de integração contra Firebird 3.0, 4.0 e 5.0.

**Prioridade:** P1 (Alta) · **Dependências:** Relaciona-se a #10`,
  },
  {
    id: 'N8',
    milestone: 'M1',
    title: '[SECURITY][ELECTRON] Endurecer IPC de arquivos, servidor embutido local, CSP/sandbox, WireCrypt estrito e fechamento de conexões',
    labels: ['security', 'architecture', 'priority: high'],
    body: `## Contexto
Como aplicação desktop que manipula credenciais, conexões de produção e scripts SQL, o processo principal deve manter isolamento rigoroso entre renderer e sistema operacional e encerrar sessões de banco com segurança.

## Problema
Restam seis pontos concretos de fragilidade no processo principal Electron e no handshake de conexão Firebird.

## Situação atual
- \`electron/main.cjs:209-250\`: \`ibforge:file-read-sql\` e \`ibforge:file-save-sql\` aceitam qualquer caminho enviado pelo renderer sem lista de caminhos autorizados pelo usuário nem bloqueio do diretório \`temp/ibforge-updates\`.
- \`electron/main.cjs:912-983\`: servidor HTTP embutido (\`127.0.0.1:17845\`) expõe \`GET/PUT /api/workspace\` sem token de sessão/validação de \`Host\` nem cabeçalho \`Content-Security-Policy\`.
- \`electron/main.cjs:532-542\`: \`ibforge:check-update\` ainda aceita \`githubRepo\` arbitrário vindo do renderer.
- \`electron/main.cjs:1025-1029\` e \`index.html\`: \`BrowserWindow\` não ativa \`sandbox: true\` e falta \`Content-Security-Policy\`.
- \`electron/main.cjs:1199-1210\`: \`window-all-closed\` encerra o Electron sem desconectar conexões Firebird abertas, deixando transações/sockets órfãos no servidor.
- \`electron/firebirdEngine.cjs:286-368\`: \`wireCrypt: 'Required'\` mapeia para \`WIRE_CRYPT_ENABLE\` e ainda faz fallback silencioso para \`WIRE_CRYPT_DISABLE\` + \`Legacy_Auth\` em caso de erro de handshake.

## Resultado esperado
Acesso a disco restrito a arquivos escolhidos via diálogo nativo/associação, servidor local protegido por validação de \`Host\` e token, CSP ativa, \`sandbox: true\` habilitado, \`WireCrypt = Required\` sem downgrade silencioso e desconexão limpa de todos os bancos ao fechar o app.

## Escopo técnico
- Manter no processo principal um conjunto de caminhos aprovados por sessão (populado por \`open-sql\`, \`save-sql-as\` e associação de arquivo) e recusar escrita em \`getUpdatesTempDir()\`.
- Restringir \`ibforge:check-update\` ao repositório oficial (\`OFFICIAL_GITHUB_REPO\`).
- Aplicar CSP restritiva nos headers do servidor embutido e ativar \`sandbox: true\` no \`BrowserWindow\`.
- Expor \`firebirdEngine.disconnectAll()\` e chamá-lo em \`before-quit\` com timeout de proteção.
- Bloquear fallback para \`WIRE_CRYPT_DISABLE\` quando \`profile.wireCrypt === 'Required'\`.

## Arquivos / componentes envolvidos
- \`electron/main.cjs\`
- \`electron/firebirdEngine.cjs\`
- \`electron/preload.cjs\`
- \`index.html\`

## Critérios de aceite
- [ ] Chamada a \`file-save-sql\` para caminho não aprovado ou dentro de \`ibforge-updates\` é recusada.
- [ ] \`WireCrypt = Required\` falha explicitamente se o servidor recusar criptografia, nunca degradando em silêncio.
- [ ] Ao fechar o app com conexões abertas, nenhuma sessão permanece aberta em \`MON$ATTACHMENTS\`.

## Testes necessários
- Testes unitários de política de caminhos autorizados, bloqueio de downgrade de \`WireCrypt\` e validação de \`Host\`/token no servidor embutido.

**Prioridade:** P1 (Alta) · **Dependências:** Complementa #35, #36 e #37`,
  },
  {
    id: 'N9',
    milestone: 'M4',
    title: '[DATABASE COMPARER] Comparador de Estrutura Profissional: Cobertura Total, Diff Lado a Lado, Seleção Granular e Ordenação por Dependências',
    labels: ['enhancement', 'firebird-dba', 'priority: high'],
    body: `## Contexto
A comparação e sincronização de esquemas entre Homologação e Produção é um dos recursos centrais de ferramentas profissionais Firebird (IBExpert, Database Workbench).

## Problema
O comparador atual tem cobertura incompleta, gera DDL incorreto para índices alterados, não oferece diff lado a lado nem seleção por item e executa scripts no destino com \`stopOnError = false\` e sem trava de Produção.

## Situação atual (\`src/engine/comparer.ts\` e \`src/components/DatabaseComparerTab.tsx\`)
- Compara metadados em cache sem recarregá-los nem avisar se origem/destino está desconectado.
- **Bug (\`comparer.ts:163\`)**: quando as colunas de um índice mudam, gera apenas \`ALTER INDEX ACTIVE/INACTIVE\` em vez de \`DROP INDEX\` + \`CREATE INDEX\`.
- Não compara: Constraints (\`PK\`, \`FK\`, \`UNIQUE\`, \`CHECK\`), \`Packages\`, \`Functions\`, \`Roles\`, \`Grants\`, colunas \`COMPUTED BY\`, alteração de \`DEFAULT\`, assinatura de parâmetros \`IN/OUT\` de procedures nem \`DROP\` de procedures/exceptions ausentes na origem.
- Não ordena o script por dependências, não cita identificadores com \`quoteSqlIdentifier\`, não permite selecionar quais diferenças aplicar e chama \`onRunScript(targetDb.id, activeScript, false)\` (\`stopOnError = false\`, linha 287) sem confirmação reforçada para Produção.

## Resultado esperado
Comparador profissional com refresh prévio opcional, cobertura completa de objetos Firebird, diff lado a lado de DDL/PSQL, checkboxes granulares por diferença, ordenação topológica segura, opção de ignorar comentários/formatação e proteção de Produção com \`stopOnError = true\`.

## Escopo técnico
- Refatorar \`src/engine/comparer.ts\` com comparadores completos por categoria + ordenação topológica (\`Domains\` → \`Generators\` → \`Exceptions\` → \`Tables\` → \`PK/UK\` → \`FK\` → \`Indices\` → \`Views\` → \`Functions/Packages/Procedures\` → \`Triggers\` → \`Grants\`).
- Corrigir recriação de índices alterados e aplicar \`quoteSqlIdentifier\` em todo DDL gerado.
- Adicionar filtros (somente diferenças, categoria, ignorar descrições/espaços), visualização lado a lado usando \`computeLineDiff\` e seleção individual de itens no script final.
- Exigir confirmação explícita quando destino tiver perfil \`PRODUCAO\` e alterar padrão para \`stopOnError = true\`.

## Arquivos / componentes envolvidos
- \`src/engine/comparer.ts\`
- \`src/components/DatabaseComparerTab.tsx\`
- \`src/engine/ddlGenerator.ts\`
- \`src/engine/databaseProfile.ts\`

## Critérios de aceite
- [ ] Alteração de colunas de índice gera \`DROP INDEX\` + \`CREATE INDEX\`.
- [ ] Diferenças em Constraints, Domains, Tables, Views, Procedures (incluindo parâmetros), Triggers, Generators, Exceptions, Functions, Packages, Roles e Grants são detectadas e selecionáveis individualmente.
- [ ] Desmarcar um item remove suas instruções do script gerado em tempo real.
- [ ] Aplicação em destino \`PRODUCAO\` exige confirmação explícita e aborta no primeiro erro (\`stopOnError = true\`).

## Testes necessários
- Suíte \`comparer.test.ts\` cobrindo todas as categorias, ordenação topológica, identificadores reservados e seleção parcial de diffs.

**Prioridade:** P1 (Alta) · **Dependências:** #N7, complementa #50`,
  },
  {
    id: 'N10',
    milestone: 'M4',
    title: '[DATABASE COMPARER] Comparador e Sincronizador Real de Dados entre Bancos (Paginado por PK, Seguro para NULL/Datas/BLOBs)',
    labels: ['enhancement', 'firebird-dba', 'priority: high'],
    body: `## Contexto
Além de estrutura, times Firebird frequentemente sincronizam tabelas de catálogo e configuração (CFOP, CST, parâmetros, municípios) entre ambientes.

## Problema
A aba "Comparar Dados" atual não funciona em bancos reais porque lê apenas arrays em memória (vazios) e possui riscos de colisão de chave e tratamento incorreto de \`NULL\`/datas/BLOBs.

## Situação atual (\`src/engine/comparer.ts:288-357\`, \`DatabaseComparerTab.tsx\`)
- Lê \`st.rows\` / \`tt.rows\` em memória (0 linhas em conexões reais ou limitado a 500 linhas em cache).
- Concatena chaves compostas com \`|\` (\`pkCols.map(k => String(r[k] ?? '')).join('|')\`), causando colisão se um valor contiver \`|\` ou entre \`NULL\` e string vazia \`''\`.
- Fixa \`'CLIENTES'\` como tabela inicial e não suporta filtro \`WHERE\`, colunas \`COMPUTED BY\` ou cancelamento.

## Resultado esperado
Comparação real de dados consultando origem e destino diretamente no Firebird em lotes ordenados pela PK (ou chave escolhida pelo usuário), com preview de \`INSERT\`/\`UPDATE\`/\`DELETE\`, seleção granular de registros/colunas e aplicação transacional segura.

## Escopo técnico
- Criar motor assíncrono \`src/engine/dataComparer.ts\` usando \`SELECT ... ORDER BY <pk> ROWS a TO b\`, filtro \`WHERE\` opcional e serialização segura de chaves compostas (sem colisão de \`|\`).
- Diferenciar \`NULL\` de \`''\`, normalizar datas/timestamps e excluir automaticamente colunas \`COMPUTED BY\` dos comandos DML.
- Permitir modos: somente \`INSERT\`, \`INSERT + UPDATE\`, ou completo (\`INSERT + UPDATE + DELETE\`), com exportação do script DML e aplicação em lote com \`COMMIT\` controlado.

## Arquivos / componentes envolvidos
- \`src/engine/dataComparer.ts\` (novo)
- \`src/engine/comparer.ts\`
- \`src/components/DatabaseComparerTab.tsx\`

## Critérios de aceite
- [ ] Compara tabelas reais em dois bancos Firebird distintos sem depender de \`table.rows\` em memória.
- [ ] Detecta diferença entre \`NULL\` e \`''\`, suporta chaves compostas e omite colunas \`COMPUTED BY\` no DML.
- [ ] Permite cancelar comparação longa e aplicar somente os registros marcados dentro de transação.

## Testes necessários
- Testes unitários de diff de registros (chaves compostas, \`NULL\` vs \`''\`, valores com \`|\`, datas, colunas computadas) e teste de integração entre dois bancos Firebird.

**Prioridade:** P1 (Alta) · **Dependências:** #N9`,
  },
  {
    id: 'N11',
    milestone: 'M2',
    title: '[FEATURE][FIREBIRD ENGINE] Transações Configuráveis (Isolamento, WAIT/NO WAIT, COMMIT/ROLLBACK RETAINING) e Sessões Isoladas por Aba',
    labels: ['enhancement', 'firebird-dba', 'priority: medium'],
    body: `## Contexto
No Firebird, o controle fino de transações (Read Committed, Snapshot/Concurrency, Wait/No Wait, Read Only, Retaining) é essencial para evitar lock conflicts e travamento de OAT.

## Problema
O controle de isolamento na UI hoje não altera a transação real, \`COMMIT/ROLLBACK RETAINING\` encerra a transação, e uma consulta longa numa aba trava o Explorer e todas as outras abas do mesmo banco.

## Situação atual
- \`electron/firebirdEngine.cjs:460-503\`: \`SET TRANSACTION\` é no-op; \`ensureTransaction\` usa transação padrão sem opções de isolamento; \`isCommit\` trata \`COMMIT RETAINING\` igual a \`COMMIT\`.
- Todas as chamadas do mesmo banco são serializadas numa única \`connection.queue\`.

## Resultado esperado
Cada aba SQL controla seu próprio perfil de transação e executa consultas de forma independente do Explorer e de outras abas, com suporte real a \`COMMIT/ROLLBACK RETAINING\` e alerta visual de transação aberta há muito tempo.

## Escopo técnico
- Mapear níveis de isolamento do \`node-firebird\` (\`ISOLATION_READ_COMMITTED\`, \`ISOLATION_REPEATABLE_READ\`, \`ISOLATION_READ_COMMITTED_READ_ONLY\`, etc.) por sessão de aba.
- Separar sessão de metadados/Explorer das sessões de abas SQL (pool leve sob demanda por \`dbId + sessionId\`).
- Adicionar indicador de duração de transação aberta e alerta antes de fechar aba com transação pendente.

## Arquivos / componentes envolvidos
- \`electron/firebirdEngine.cjs\`
- \`electron/main.cjs\`
- \`electron/preload.cjs\`
- \`src/components/SqlEditorTab.tsx\`
- \`src/App.tsx\`

## Critérios de aceite
- [ ] Uma consulta longa na Aba SQL 1 não trava o Explorer nem impede consultas na Aba SQL 2.
- [ ] Transação \`READ ONLY\` rejeita \`UPDATE\`/\`DELETE\` diretamente no Firebird.
- [ ] Alerta visual sinaliza transações abertas além do limite configurado e ao tentar fechar a aba.

## Testes necessários
- Testes unitários de mapeamento de isolamento e ciclo de vida de sessões; teste de integração de execução concorrente entre duas abas.

**Prioridade:** P2 (Média) · **Dependências:** #N6`,
  },
  {
    id: 'N12',
    milestone: 'M5',
    title: '[ENHANCEMENT][DATA MANAGEMENT] Paginação Determinística (ORDER BY PK), Filtros Visuais, Navegação por FK e Exportação Real via Streaming',
    labels: ['enhancement', 'ui/ux', 'firebird-dba', 'priority: medium'],
    body: `## Contexto
A navegação, edição e exportação de dados em tabelas grandes precisam ser determinísticas, rápidas e conectadas aos relacionamentos do banco.

## Problema
A paginação atual não garante ordem consistente entre páginas, não oferece filtros visuais por coluna nem navegação por Foreign Key, e a exportação em \`ServicesTab\` exporta apenas \`t.rows\` em memória (vazio em bancos reais).

## Situação atual
- \`src/components/TableEditorTab.tsx:175-181\`: executa \`SELECT FIRST \${limit} SKIP \${skip} * FROM ...\` **sem \`ORDER BY\`**, podendo duplicar ou pular registros entre páginas no Firebird.
- Não existe navegação rápida em colunas FK ("Ir para registro pai / ver filhos").
- \`src/components/ServicesTab.tsx:690-711\`: exporta apenas \`t.rows\` carregados em memória.

## Resultado esperado
Grade de tabela com paginação determinística ordenada por PK (e ordenação server-side ao clicar em colunas), filtro rápido visual por coluna/operador, navegação por relacionamentos FK e exportação real em lotes (CSV, JSON, SQL Inserts, TSV/Excel) direto do Firebird com progresso e cancelamento.

## Escopo técnico
- Incluir \`ORDER BY <PK>\` padrão em \`buildSelectSql\` e suportar \`ORDER BY\` server-side ao clicar no cabeçalho.
- Adicionar construtor visual de filtros por coluna (\`=\`, \`CONTAINING\`, \`STARTING WITH\`, \`IS NULL\`, \`>\`, \`<\`, \`BETWEEN\`) com escape seguro.
- Adicionar menu de contexto em células FK para abrir a tabela pai filtrada no valor da chave.
- Implementar exportação paginada real via \`ROWS\` gravando em disco por diálogo nativo do Electron.

## Arquivos / componentes envolvidos
- \`src/components/TableEditorTab.tsx\`
- \`src/components/ServicesTab.tsx\`
- \`src/utils/exportUtils.ts\`
- \`electron/main.cjs\`

## Critérios de aceite
- [ ] Avançar e voltar páginas em tabela sem filtro mantém ordem 100% consistente.
- [ ] Clicar na ação de FK abre a tabela referenciada filtrada no registro correspondente.
- [ ] Exportar tabela com 10.000 linhas em CSV/SQL exporta todos os registros reais do servidor.

## Testes necessários
- Testes unitários de montagem de \`SELECT\` paginado com \`ORDER BY\`/\`WHERE\` e escape de exportação; teste de integração de exportação paginada.

**Prioridade:** P2 (Média) · **Dependências:** #19, #N6`,
  },
  {
    id: 'N13',
    milestone: 'M5',
    title: '[ENHANCEMENT][DATABASE EXPLORER] Subnós de Objetos (Colunas/Índices/Constraints/Triggers), Dependências Reais (RDB$DEPENDENCIES) e Refresh Seletivo',
    labels: ['enhancement', 'ui/ux', 'firebird-dba', 'priority: medium'],
    body: `## Contexto
Em bancos Firebird corporativos com centenas de tabelas e rotinas PSQL, o Database Explorer precisa oferecer inspeção rápida sem recarregar todo o catálogo a cada alteração.

## Problema
Expandir uma tabela na árvore não exibe suas colunas/índices/constraints/triggers inline, a aba de dependências usa apenas heurística local em memória em vez de \`RDB$DEPENDENCIES\`, e não há refresh seletivo por categoria/objeto.

## Situação atual
- \`src/components/DatabaseExplorer.tsx\`: tabelas são nós folha sem expansão de subcomponentes.
- \`src/engine/ddlGenerator.ts\` (\`getTableDependencies\`): não consulta \`RDB$DEPENDENCIES\`, omitindo dependências reais de views, triggers, procedures, computed columns, packages e functions.
- Qualquer atualização recarrega todas as 17 queries de catálogo.

## Resultado esperado
Expansão inline de tabelas na árvore (Colunas com tipo/PK/FK, Constraints, Índices ativo/inativo, Triggers ativo/inativo), painel real de Dependências ("Usa" e "Usado por" via \`RDB$DEPENDENCIES\`) com navegação em 1 clique e refresh seletivo por categoria ou objeto.

## Escopo técnico
- Adicionar subnós expansíveis sob cada tabela em \`DatabaseExplorer.tsx\` com ações rápidas (copiar nome, gerar SELECT/WHERE).
- Implementar consulta real a \`RDB$DEPENDENCIES\` em \`electron/firebirdEngine.cjs\` mapeando todos os \`RDB$DEPENDENT_TYPE\` / \`RDB$DEPENDED_ON_TYPE\` e integrar em \`TableEditorTab\` e \`ObjectEditorTab\`.
- Adicionar refresh seletivo por categoria/objeto evitando recarga completa do banco.

## Arquivos / componentes envolvidos
- \`src/components/DatabaseExplorer.tsx\`
- \`src/components/TableEditorTab.tsx\`
- \`src/components/ObjectEditorTab.tsx\`
- \`electron/firebirdEngine.cjs\`

## Critérios de aceite
- [ ] Expandir uma tabela na árvore lista colunas, constraints, índices e triggers inline.
- [ ] Aba Dependências exibe resultados reais de \`RDB$DEPENDENCIES\` nas duas direções com navegação por clique.
- [ ] Atualizar uma categoria específica atualiza apenas aquele ramo sem recarregar o catálogo inteiro.

## Testes necessários
- Testes unitários de mapeamento de tipos de \`RDB$DEPENDENCIES\` e renderização da árvore com subnós.

**Prioridade:** P2 (Média) · **Dependências:** #N7, #10`,
  },
  {
    id: 'N14',
    milestone: 'M5',
    title: '[ENHANCEMENT][SQL EDITOR] Diagnóstico Pré-Execução (Lint SQL/PSQL Firebird) e Execução Multi-Instruções com Múltiplos Resultados',
    labels: ['enhancement', 'editor-sql', 'priority: medium'],
    body: `## Contexto
Identificar problemas antes de enviar o SQL ao Firebird economiza tempo e previne erros operacionais, e poder rodar múltiplos \`SELECT\`s no próprio Editor SQL agiliza análises comparativas.

## Problema
O Editor SQL não valida sintaxe/metadados antes da execução e suporta apenas um único conjunto de resultados por vez.

## Situação atual
\`SqlCodeEditor.tsx\` faz syntax highlighting e autocomplete, mas não exibe marcadores de erro/aviso pré-execução nem suporta abas múltiplas de resultado ao executar várias instruções no Editor SQL.

## Resultado esperado
Análise estática leve (com debounce) exibindo avisos/erros diretamente na linha do editor antes de apertar F9, e execução multi-instruções (\`Ctrl+Shift+F9\`) criando sub-abas \`Resultado 1\`, \`Resultado 2\`, etc.

## Escopo técnico
- Criar módulo puro \`src/engine/sqlDiagnostics.ts\` verificando: aspas/comentários não fechados, parênteses e blocos \`BEGIN..END\` desbalanceados, \`UPDATE\`/\`DELETE\` sem \`WHERE\`, sintaxe incompatível com Firebird (\`LIMIT\`, \`TOP\`) e aviso suave de tabela/coluna inexistente usando metadados carregados.
- Exibir marcadores por linha e resumo clicável na barra inferior do editor.
- Suportar múltiplos result sets no \`SqlEditorTab.tsx\` ao executar script/seleção com várias consultas.

## Arquivos / componentes envolvidos
- \`src/engine/sqlDiagnostics.ts\` (novo)
- \`src/components/SqlCodeEditor.tsx\`
- \`src/components/SqlEditorTab.tsx\`

## Critérios de aceite
- [ ] \`SELECT * FROM CLIENTES LIMIT 10\` ou \`DELETE FROM PEDIDOS;\` exibe diagnóstico imediato antes da execução.
- [ ] Executar dois \`SELECT\`s selecionados exibe \`Resultado 1\` e \`Resultado 2\` navegáveis.
- [ ] Scripts com 2.000 linhas mantêm digitação fluida graças ao debounce.

## Testes necessários
- Suíte \`sqlDiagnostics.test.ts\` cobrindo casos válidos complexos (CTEs, aliases, strings, comentários, \`EXECUTE BLOCK\`) para evitar falsos positivos.

**Prioridade:** P2 (Média) · **Dependências:** #N1, #28`,
  },
  {
    id: 'N15',
    milestone: 'M6',
    title: '[ARCHITECTURE] Remover Motor Simulado Legado (sqlEngine.ts — 2.204 linhas) do Bundle de Produção e Conectar IBEBlock/Debugger ao Motor Real',
    labels: ['architecture', 'cleanup', 'priority: medium'],
    body: `## Contexto
O projeto iniciou com um motor SQL em memória (\`src/engine/sqlEngine.ts\`) antes da integração nativa com \`node-firebird\`.

## Problema
Esse arquivo de 2.204 linhas ainda é empacotado no bundle de produção por causa de imports residuais, inflando o build e mantendo o \`IBEBlock\` desconectado do Firebird real.

## Situação atual
- \`src/engine/ibeblock.ts:2\`, \`src/engine/proFeatures.ts:18\` e \`src/engine/psqlDebugger.ts:10\` importam \`executeSql\` / \`evaluateExpression\` / \`evaluateCondition\` de \`src/engine/sqlEngine.ts\`.
- \`src/components/IbeBlockTab.tsx\` executa \`runIbeBlock\` apenas sobre arrays em memória (\`mutatedDatabase\`), nunca consultando ou alterando o banco Firebird conectado.

## Resultado esperado
Extrair apenas o avaliador puro de expressões PSQL para um módulo enxuto, migrar \`IBEBlock\` para execução real assíncrona contra o Firebird conectado (com proteção transacional e dry-run) e excluir \`sqlEngine.ts\` do bundle final.

## Escopo técnico
- Extrair \`evaluateExpression\`, \`evaluateCondition\` e \`stripSqlComments\` para \`src/engine/psqlExprEval.ts\`.
- Criar \`runIbeBlockAsync\` recebendo executor real de consultas Firebird (\`FOR SELECT\`, \`EXECUTE STATEMENT\`, \`ibec_Progress\`, \`ibec_SaveToFile\`).
- Remover imports de \`sqlEngine.ts\` do código de produção (\`proFeatures.ts\`, \`ibeblock.ts\`, \`psqlDebugger.ts\`).

## Arquivos / componentes envolvidos
- \`src/engine/sqlEngine.ts\`
- \`src/engine/psqlExprEval.ts\` (novo)
- \`src/engine/ibeblock.ts\`
- \`src/engine/psqlDebugger.ts\`
- \`src/engine/proFeatures.ts\`
- \`src/components/IbeBlockTab.tsx\`

## Critérios de aceite
- [ ] \`sqlEngine.ts\` não entra no bundle final gerado por \`npm run build\`.
- [ ] \`IBEBlock\` executa \`FOR SELECT\` contra tabelas reais do Firebird com log progressivo e controle de transação.
- [ ] Todos os testes do PSQL Debugger continuam passando.

## Testes necessários
- Testes unitários de \`psqlExprEval\` e \`runIbeBlockAsync\` com executor mockado; inspeção do bundle gerado em \`npm run build\`.

**Prioridade:** P2 (Média) · **Dependências:** #N2, #12`,
  },
  {
    id: 'N16',
    milestone: 'M6',
    title: '[ARCHITECTURE][OBSERVABILITY] Sistema de Logs Estruturados com Rotação, Redação de Segredos e Pacote de Diagnóstico',
    labels: ['architecture', 'enhancement', 'priority: medium'],
    body: `## Contexto
Para investigar erros de conexão, falhas de atualização ou problemas de driver em ambiente de cliente, a aplicação precisa de logs locais estruturados e seguros.

## Problema
Hoje há apenas um \`main-crash.log\` gravado sem limite de tamanho, sem níveis de log, sem registro de eventos operacionais e sem redação automática de credenciais.

## Situação atual
\`electron/main.cjs:1137-1148\` grava apenas \`uncaughtException\` e \`unhandledRejection\` com \`appendFileSync\` em \`userData/logs/main-crash.log\` sem rotação nem sanitização, e o usuário não tem tela para consultar ou exportar logs.

## Resultado esperado
Logger estruturado centralizado com rotação de arquivos (ex.: máx. 5 arquivos de 2 MB), redação automática de senhas/tokens/chaves, visualizador no menu Ajuda e botão "Exportar Diagnóstico" sanitizado.

## Escopo técnico
- Criar \`electron/logger.cjs\` com níveis (\`DEBUG\`, \`INFO\`, \`WARN\`, \`ERROR\`), rotação automática e filtro redator para campos/padrões sensíveis.
- Registrar eventos-chave: handshake Firebird (sem credenciais), falhas de catálogo, download/validação do updater, erros de IPC e crashes.
- Criar modal "Logs & Diagnóstico" no menu Ajuda com acesso rápido à pasta de logs e exportação de relatório sanitizado.

## Arquivos / componentes envolvidos
- \`electron/logger.cjs\` (novo)
- \`electron/main.cjs\`
- \`electron/preload.cjs\`
- \`src/components/MenuBar.tsx\`
- \`src/components/Modals.tsx\`

## Critérios de aceite
- [ ] Logs rotacionam automaticamente ao atingir o limite de tamanho.
- [ ] Senhas e segredos nunca são gravados nos arquivos de log, mesmo dentro de mensagens de erro.
- [ ] Usuário consegue visualizar e exportar o diagnóstico pelo menu Ajuda.

## Testes necessários
- Testes unitários em \`electron/logger.test.cjs\` validando rotação, mascaramento de credenciais e tolerância a erro de escrita.

**Prioridade:** P2 (Média) · **Dependências:** Complementa #12`,
  },
  {
    id: 'N17',
    milestone: 'M5',
    title: '[UX/PRODUCTIVITY] Corrigir Quoting/Sync no ObjectEditorTab e Adicionar Snippets/Favoritos Exportáveis e Atalhos Customizáveis',
    labels: ['enhancement', 'ui/ux', 'priority: medium'],
    body: `## Contexto
Consultores e equipes Firebird precisam editar objetos com segurança (inclusive com nomes mistos/especiais), compartilhar bibliotecas de snippets/favoritos e adaptar atalhos ao seu fluxo de trabalho.

## Problema
Existem bugs pontuais no \`ObjectEditorTab\` (identificadores sem aspas e sincronização após recompilar) e faltam recursos de portabilidade para snippets, favoritos e atalhos.

## Situação atual
- \`src/components/ObjectEditorTab.tsx:111\`: executa \`SELECT FIRST 200 * FROM \${view.name}\` sem \`quoteSqlIdentifier\`, quebrando em views com nomes case-sensitive ou reservados.
- Snippets e favoritos ficam presos no \`localStorage\` sem exportação/importação para a equipe.
- Atalhos de teclado são fixos sem tela de visualização/customização.

## Resultado esperado
\`ObjectEditorTab\` 100% seguro com identificadores citados e atualização imediata pós-compilação; exportação/importação JSON de Snippets e Favoritos; e mapa de atalhos consultável e personalizável com detecção de conflitos.

## Escopo técnico
- Aplicar \`quoteSqlIdentifier\` em todas as queries do \`ObjectEditorTab.tsx\` e disparar refresh seletivo após \`CREATE OR ALTER\`.
- Adicionar Exportar/Importar JSON em \`SnippetsModal.tsx\` e no painel de Favoritos.
- Centralizar atalhos em \`src/engine/keybindings.ts\` com persistência em preferências e validação de conflitos.

## Arquivos / componentes envolvidos
- \`src/components/ObjectEditorTab.tsx\`
- \`src/components/SnippetsModal.tsx\`
- \`src/engine/keybindings.ts\` (novo)
- \`src/components/Modals.tsx\`

## Critérios de aceite
- [ ] Aba "Dados" de uma View com nome misto (\`"vw_Vendas_Mes"\`) funciona sem erro SQL.
- [ ] Exportar e reimportar snippets/favoritos preserva pastas, placeholders e evita duplicatas.
- [ ] Remapear um atalho entra em vigor imediatamente sem conflitos silenciosos.

## Testes necessários
- Testes unitários de \`keybindings.ts\` e de importação/validação de pacotes JSON de snippets e favoritos.

**Prioridade:** P3 (Baixa/Média) · **Dependências:** #8, #N13`,
  },
  {
    id: 'N18',
    milestone: 'M7',
    title: '[DOCS/ENGINEERING] Exportação Real Git-per-Object em Pasta Local, Documentação Rica do Banco e Higiene da Documentação do Repositório',
    labels: ['enhancement', 'documentation', 'priority: low'],
    body: `## Contexto
Versionar o schema do Firebird no Git (um arquivo \`.sql\` por objeto) e gerar documentação offline do banco são diferenciais fortes para times de desenvolvimento.

## Problema
A aba "Docs & Git Objetos" gera o bundle apenas em memória (sem gravar a árvore de pastas no disco), a documentação omitia relacionamentos/dependências reais e faltam arquivos padrão de documentação na raiz do repositório.

## Situação atual
- \`src/components/DataEngineeringTab.tsx\` (\`DOCS_GIT\`) não escreve a estrutura de pastas diretamente em disco via Electron.
- \`.env.example\` ainda contém variáveis de template não usadas (\`GEMINI_API_KEY\`, \`APP_URL\`).
- Faltam \`README.md\`, \`LICENSE\`, \`SECURITY.md\` e \`CONTRIBUTING.md\` atualizados na raiz.

## Resultado esperado
Botão "Exportar Estrutura Git para Pasta..." gravando toda a árvore determinística de objetos no disco via diálogo nativo; documentação HTML/Markdown enriquecida com FKs, índices, dependências e diagrama Mermaid ER; e documentação raiz do repositório completa e limpa.

## Escopo técnico
- Criar IPC seguro \`ibforge:export-git-bundle\` usando \`dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })\` com validação contra path traversal.
- Enriquecer \`generateDatabaseDocHtml\` e \`generateDatabaseDocMarkdown\` com relacionamentos, índices e diagrama Mermaid.
- Limpar \`.env.example\` e adicionar/atualizar \`README.md\`, \`LICENSE\`, \`SECURITY.md\` e \`CONTRIBUTING.md\`.

## Arquivos / componentes envolvidos
- \`electron/main.cjs\`
- \`electron/preload.cjs\`
- \`src/engine/proFeatures.ts\`
- \`src/components/DataEngineeringTab.tsx\`
- \`.env.example\`, \`README.md\`, \`LICENSE\`, \`SECURITY.md\`, \`CONTRIBUTING.md\`

## Critérios de aceite
- [ ] Exportar Git-per-Object gera pastas \`domains/\`, \`tables/\`, \`views/\`, \`procedures/\`, \`triggers/\`, \`generators/\`, \`exceptions/\`, \`functions/\`, \`packages/\` com DDL determinístico pronto para \`git diff\`.
- [ ] Documentação HTML abre offline com índice navegável e todos os metadados reais.

## Testes necessários
- Testes unitários de sanitização de caminhos de saída (bloqueio de \`..\`) e determinismo entre duas exportações consecutivas.

**Prioridade:** P3 (Baixa) · **Dependências:** #N7, #44`,
  },
  {
    id: 'N19',
    milestone: 'M6',
    title: '[TESTING/CI] Padronizar Lockfile, Auditoria Automática de Dependências e Suíte de Integração com Firebird Real (Docker 3.0/4.0/5.0)',
    labels: ['testing', 'architecture', 'priority: medium'],
    body: `## Contexto
A confiabilidade de uma IDE Firebird depende de validar continuamente driver, parser, metadados e transações contra instâncias reais do Firebird a cada Pull Request.

## Problema
Todos os testes atuais são unitários sem servidor real, não há auditoria automatizada de dependências no CI e há divergência entre o lockfile local (\`bun.lock\`) e o CI (\`npm ci\`).

## Situação atual
- O workspace usa \`bun.lock\` sem \`package-lock.json\` (impedindo inclusive \`npm audit\` local e gerando risco de versões divergentes no CI).
- \`.github/workflows/build-windows-exe.yml\` concentra tudo em \`windows-latest\` sem matriz de testes de integração contra Firebird real nem varredura de dependências.

## Resultado esperado
Lockfile único e consistente, auditoria automática de segurança de dependências (CI + Dependabot) e workflow de qualidade em Ubuntu executando testes de integração reais contra containers \`firebirdsql/firebird:3.0\`, \`4.0\` e \`5.0\`.

## Escopo técnico
- Padronizar gerenciador/lockfile no repositório e criar \`.github/dependabot.yml\`.
- Criar \`.github/workflows/ci-quality.yml\` (Ubuntu) rodando: typecheck, testes unitários, auditoria de dependências e suíte \`electron/firebirdEngine.integration.test.cjs\` contra Firebird 3.0, 4.0 e 5.0 em Docker.
- Manter \`build-windows-exe.yml\` focado em empacotamento e release Windows.

## Arquivos / componentes envolvidos
- \`.github/workflows/build-windows-exe.yml\`
- \`.github/workflows/ci-quality.yml\` (novo)
- \`.github/dependabot.yml\` (novo)
- \`electron/firebirdEngine.integration.test.cjs\` (novo)

## Critérios de aceite
- [ ] PRs validam automaticamente conexão, queries, \`EXECUTE BLOCK\`, metadados, transações e BLOBs contra Firebird 3, 4 e 5 reais.
- [ ] Vulnerabilidades altas/críticas em dependências de produção são sinalizadas automaticamente no CI.

## Testes necessários
- Execução completa da matriz Docker Firebird 3.0 / 4.0 / 5.0 no GitHub Actions.

**Prioridade:** P3 (Média) · **Dependências:** #13, #39, #41`,
  },
  {
    id: 'N20',
    milestone: 'M7',
    title: '[FEATURE][AI/INNOVATION] Assistente Inteligente Opcional (Opt-In) para Firebird: Diagnóstico de Erros ISC/GDS, Otimização de Planos e Geração SQL/PSQL',
    labels: ['enhancement', 'editor-sql', 'firebird-dba', 'priority: low'],
    body: `## Contexto
Desenvolvedores e DBAs perdem tempo decifrando códigos de erro ISC/GDS e \`PLAN JOIN (...)\` complexos. Ao mesmo tempo, ambientes corporativos exigem privacidade absoluta e controle opt-in.

## Oportunidade
Oferecer um catálogo offline nativo dos principais erros Firebird somado a um assistente inteligente **100% opcional (desligado por padrão)** que usa apenas metadados/planos (nunca linhas de dados ou credenciais) e aceita inclusive modelos locais (Ollama/endpoint compatível).

## Situação atual
Não há tradução contextual de códigos ISC/GDS nem análise assistida de planos de execução ou revisão de scripts DDL.

## Resultado esperado
1. **Catálogo Offline ISC/GDS**: explica instantaneamente os 50 erros Firebird mais comuns sem internet.
2. **Assistente IA Opt-In** (quando habilitado pelo usuário):
   - "Explicar Erro Firebird" no banner de erro do Editor SQL.
   - "Analisar & Otimizar Plano" com base no \`EXPLAIN PLAN\` real e índices existentes.
   - "Gerar SQL/PSQL" ciente do catálogo de tabelas selecionadas.
   - "Revisar Script de Migração" antes de aplicar DDL em Produção.

## Escopo técnico
- Criar catálogo offline \`src/engine/firebirdErrorCatalog.ts\`.
- Criar \`electron/aiProvider.cjs\` com provedor configurável (API externa ou endpoint local) e sanitizador estrito que bloqueia dados de tabela e credenciais, exibindo preview do contexto antes do envio quando em modo estrito.
- Integrar ações contextuais discretas no banner de erro, na aba Plano e na Paleta de Comandos.

## Arquivos / componentes envolvidos
- \`src/engine/firebirdErrorCatalog.ts\` (novo)
- \`electron/aiProvider.cjs\` (novo)
- \`src/components/SqlEditorTab.tsx\`
- \`src/components/CommandPaletteModal.tsx\`

## Critérios de aceite
- [ ] Catálogo offline explica erros ISC/GDS comuns sem internet ou chave de IA.
- [ ] Modo IA vem desativado por padrão e nunca envia linhas de dados ou credenciais.

## Testes necessários
- Testes unitários do catálogo ISC/GDS e do sanitizador garantindo bloqueio de dados sensíveis e credenciais.

**Prioridade:** P4 (Inovação/Opcional) · **Dependências:** #4, #N5, #N14`,
  },
];

const RESOLVED_ISSUES_TO_CLOSE = [
  {
    number: 27,
    comment:
      'Encerrando conforme auditoria técnica da v1.13.0: credenciais agora são criptografadas via Electron `safeStorage` (DPAPI) em `electron/credentials.cjs`, sem fallback Base64 e com descarte automático de entradas legadas.',
  },
  {
    number: 35,
    comment:
      'Encerrando conforme auditoria técnica da v1.13.0: `electron/updateSecurity.cjs` e `electron/main.cjs` agora validam origem oficial do GitHub, conferem o digest SHA-256 no download e novamente antes da execução, e bloqueiam caminhos fora do diretório temporário de updates. O ponto residual de restringir `ibforge:check-update` ao repositório oficial foi incluído na nova issue de endurecimento Electron.',
  },
  {
    number: 37,
    comment:
      'Encerrando conforme auditoria técnica da v1.13.0: `server.ts` agora faz bind padrão em `127.0.0.1`, valida cabeçalho `Host` contra `LOCAL_HOSTS` e protege `/api` com cookie `HttpOnly` + `SameSite=Strict`.',
  },
  {
    number: 39,
    comment:
      'Encerrando conforme auditoria técnica da v1.13.0: o script `npm run test:src` foi criado em `package.json` e já é executado no CI em `.github/workflows/build-windows-exe.yml`.',
  },
  {
    number: 41,
    comment:
      'Encerrando conforme auditoria técnica da v1.13.0: `.github/workflows/build-windows-exe.yml` já utiliza `npm ci`, cache npm, `concurrency` com `cancel-in-progress: true`, `test:engine`, `test:src` e `lint`.',
  },
  {
    number: 45,
    comment:
      'Encerrando conforme auditoria técnica da v1.13.0: `registerCrashHandlers()` (`uncaughtException` / `unhandledRejection`) foi implementado em `electron/main.cjs` junto ao Error Boundary no renderer. Evoluções de rotação e diagnóstico foram abertas em nova issue dedicada de observabilidade.',
  },
  {
    number: 46,
    comment:
      'Encerrando conforme auditoria técnica da v1.13.0: `server.ts` agora persiste o workspace em `.local/workspace.json` (fora de `data/workspace.json`).',
  },
];

const LABEL_DEFAULTS = {
  bug: { color: 'd73a4a', description: 'Algo não está funcionando como esperado' },
  enhancement: { color: 'a2eeef', description: 'Nova funcionalidade ou evolução' },
  architecture: { color: '1d76db', description: 'Arquitetura, infraestrutura ou empacotamento' },
  security: { color: 'b60205', description: 'Segurança e proteção de dados' },
  cleanup: { color: 'cfd3d7', description: 'Limpeza de código morto e higiene técnica' },
  testing: { color: '0e8a16', description: 'Testes automatizados e CI' },
  documentation: { color: '0075ca', description: 'Documentação de projeto e uso' },
  'editor-sql': { color: '5319e7', description: 'Editor SQL, parser e resultados' },
  'firebird-dba': { color: 'd93f0b', description: 'Motor Firebird, DBA, MON$ e comparador' },
  'ui/ux': { color: 'fbca04', description: 'Interface gráfica e experiência de uso' },
  'priority: critical': { color: 'b60205', description: 'Prioridade P0 — crítico' },
  'priority: high': { color: 'd93f0b', description: 'Prioridade P1 — alta' },
  'priority: medium': { color: 'fbca04', description: 'Prioridade P2 — média' },
  'priority: low': { color: '0e8a16', description: 'Prioridade P3/P4 — baixa ou opcional' },
};

function resolveToken() {
  const envToken = String(process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  if (envToken) return envToken;
  try {
    const out = execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (out) return out;
  } catch {
    // gh CLI not installed or not authenticated
  }
  return '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ghRequest(token, method, endpoint, body) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'IBForge-Studio-Audit-Publisher',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`https://api.github.com${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    const msg = (json && json.message) || `HTTP ${res.status}`;
    const err = new Error(`GitHub API ${method} ${endpoint} falhou (${res.status}): ${msg}`);
    err.status = res.status;
    err.payload = json;
    throw err;
  }
  return json;
}

async function fetchAllPaginated(token, endpoint) {
  const all = [];
  let page = 1;
  while (true) {
    const sep = endpoint.includes('?') ? '&' : '?';
    const items = await ghRequest(token, 'GET', `${endpoint}${sep}per_page=100&page=${page}`);
    if (!Array.isArray(items) || items.length === 0) break;
    all.push(...items);
    if (items.length < 100) break;
    page += 1;
  }
  return all;
}

function normalizeTitle(title) {
  return String(title || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

async function main() {
  const token = resolveToken();
  console.log(`=== Publicador de Auditoria IBForge Studio ===`);
  console.log(`Repositório : ${repo}`);
  console.log(`Modo        : ${dryRun ? 'DRY-RUN (nenhuma alteração será feita)' : 'EXECUÇÃO REAL'}`);
  console.log(`Fechar antigas (--close-resolved): ${closeResolved ? 'SIM (7 issues)' : 'NÃO'}`);
  console.log('');

  if (!dryRun && !token) {
    console.error('[erro] Nenhum token GitHub encontrado.');
    console.error('Defina GITHUB_TOKEN (ou GH_TOKEN) com permissão "repo" (ou "issues: write"),');
    console.error('ou faça login antes com `gh auth login`.');
    console.error('Exemplo PowerShell: $env:GITHUB_TOKEN="ghp_..."; node scripts/publish-audit-issues.mjs');
    console.error('Exemplo Bash      : GITHUB_TOKEN=ghp_... node scripts/publish-audit-issues.mjs');
    process.exit(1);
  }

  let existingLabels = [];
  let existingMilestones = [];
  let existingIssues = [];

  try {
    [existingLabels, existingMilestones, existingIssues] = await Promise.all([
      fetchAllPaginated(token, `/repos/${repo}/labels`),
      fetchAllPaginated(token, `/repos/${repo}/milestones?state=all`),
      fetchAllPaginated(token, `/repos/${repo}/issues?state=all`),
    ]);
    console.log(
      `Estado atual no GitHub: ${existingLabels.length} labels, ${existingMilestones.length} milestones, ${existingIssues.length} issues/PRs.`
    );
  } catch (err) {
    if (dryRun) {
      console.warn(`[aviso] Não foi possível consultar o GitHub em dry-run (${err.message}). Mostrando plano completo.`);
    } else {
      throw err;
    }
  }

  // 1. Garantir labels necessárias
  const existingLabelNames = new Set(existingLabels.map((l) => String(l.name).toLowerCase()));
  const neededLabels = new Set(ISSUES.flatMap((i) => i.labels));
  const missingLabels = [...neededLabels].filter((name) => !existingLabelNames.has(name.toLowerCase()));

  if (missingLabels.length > 0) {
    console.log(`\n[1/4] Criando ${missingLabels.length} label(s) ausente(s)...`);
    for (const name of missingLabels) {
      const def = LABEL_DEFAULTS[name] || { color: 'ededed', description: '' };
      if (dryRun) {
        console.log(`  [dry-run] + Label: ${name}`);
      } else {
        await ghRequest(token, 'POST', `/repos/${repo}/labels`, {
          name,
          color: def.color,
          description: def.description,
        });
        console.log(`  + Label criada: ${name}`);
        await sleep(250);
      }
    }
  } else {
    console.log('\n[1/4] Todas as labels necessárias já existem.');
  }

  // 2. Criar Milestones
  console.log(`\n[2/4] Sincronizando ${MILESTONES.length} Milestones...`);
  const milestoneByTitle = new Map(existingMilestones.map((m) => [normalizeTitle(m.title), m]));
  const milestoneNumberByKey = new Map();

  for (const ms of MILESTONES) {
    const existing = milestoneByTitle.get(normalizeTitle(ms.title));
    if (existing) {
      milestoneNumberByKey.set(ms.key, existing.number);
      console.log(`  = Já existe: ${ms.title} (#${existing.number})`);
      continue;
    }
    if (dryRun) {
      console.log(`  [dry-run] + Milestone: ${ms.title}`);
    } else {
      const created = await ghRequest(token, 'POST', `/repos/${repo}/milestones`, {
        title: ms.title,
        description: ms.description,
      });
      milestoneNumberByKey.set(ms.key, created.number);
      console.log(`  + Milestone criada: ${ms.title} (#${created.number})`);
      await sleep(300);
    }
  }

  // 3. Criar Issues
  console.log(`\n[3/4] Publicando ${ISSUES.length} Issues da auditoria...`);
  const existingIssueByTitle = new Map(existingIssues.map((i) => [normalizeTitle(i.title), i]));
  let createdCount = 0;
  let skippedCount = 0;

  for (const issue of ISSUES) {
    const existing = existingIssueByTitle.get(normalizeTitle(issue.title));
    if (existing) {
      skippedCount += 1;
      console.log(`  = Já existe (#${existing.number}): ${issue.title}`);
      continue;
    }
    const milestoneNum = milestoneNumberByKey.get(issue.milestone);
    if (dryRun) {
      createdCount += 1;
      console.log(
        `  [dry-run] + [${issue.id} | ${issue.milestone}] ${issue.title} (${issue.labels.join(', ')})`
      );
    } else {
      const payload = {
        title: issue.title,
        body: issue.body,
        labels: issue.labels,
      };
      if (milestoneNum) payload.milestone = milestoneNum;
      const created = await ghRequest(token, 'POST', `/repos/${repo}/issues`, payload);
      createdCount += 1;
      console.log(`  + Criada #${created.number} [${issue.milestone}]: ${issue.title}`);
      await sleep(400);
    }
  }

  // 4. Opcionalmente fechar as 7 issues já implementadas na v1.13.0
  if (closeResolved) {
    console.log(`\n[4/4] Encerrando ${RESOLVED_ISSUES_TO_CLOSE.length} issues antigas já implementadas...`);
    const existingByNumber = new Map(existingIssues.map((i) => [i.number, i]));
    for (const item of RESOLVED_ISSUES_TO_CLOSE) {
      const current = existingByNumber.get(item.number);
      if (current && current.state === 'closed') {
        console.log(`  = #${item.number} já está fechada.`);
        continue;
      }
      if (dryRun) {
        console.log(`  [dry-run] x Fechar #${item.number} (${current ? current.title : 'não consultada'})`);
      } else {
        await ghRequest(token, 'POST', `/repos/${repo}/issues/${item.number}/comments`, {
          body: item.comment,
        });
        await ghRequest(token, 'PATCH', `/repos/${repo}/issues/${item.number}`, {
          state: 'closed',
          state_reason: 'completed',
        });
        console.log(`  x Fechada #${item.number}`);
        await sleep(350);
      }
    }
  } else {
    console.log(
      '\n[4/4] Fechamento das 7 issues antigas pulado (use --close-resolved se quiser fechá-las automaticamente).'
    );
  }

  console.log(`\nConcluído! Issues a criar/criadas: ${createdCount} · Ignoradas (já existentes): ${skippedCount}`);
}

main().catch((err) => {
  console.error(`\n[erro fatal] ${err.message}`);
  process.exit(1);
});
