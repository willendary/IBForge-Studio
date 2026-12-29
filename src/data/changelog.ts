export type ChangeKind = 'feature' | 'improvement' | 'fix';

export interface ChangelogItem {
  kind: ChangeKind;
  title: string;
  description: string;
}

export interface ChangelogRelease {
  version: string;
  date: string;
  headline: string;
  items: ChangelogItem[];
}

export const WHATS_NEW_STORAGE_KEY = 'ibforge_last_seen_version_v1';

export const CHANGELOG_RELEASES: ChangelogRelease[] = [
  {
    version: '1.21.0',
    date: '2026-12-29',
    headline:
      'Evolução completa do Assistente IA (anexo de scripts, artefatos completos com Diff, versionamento e etapas transparentes), Modo Tela Limpa no SELECT e navegação lateral por teclado nas grades',
    items: [
      {
        kind: 'feature',
        title: 'Anexo de arquivos e entrega de scripts completos com Comparar (Diff) no Assistente IA',
        description:
          'Agora é possível anexar ou arrastar arquivos (.sql, .psql, .prc, .trg, .ddl, .txt, .json, .csv) diretamente no chat com validação de tipo/tamanho e remoção antes do envio. Ao modificar scripts, o agente devolve o arquivo completo em um card dedicado com numeração de linhas, destaque de sintaxe Firebird, Copiar, Salvar arquivo (sem sobrescrever o original), Abrir no Editor SQL, Aplicar no Editor e visualizador de Diff (+add/-rem).',
      },
      {
        kind: 'feature',
        title: 'Comunicação transparente, versionamento contínuo e suporte a scripts grandes',
        description:
          'O assistente informa o que vai fazer antes das operações, mostra etapas em linguagem humana em tempo real (com detalhes técnicos expansíveis), mantém histórico versionado dos scripts entre turnos (v1 → v2 → v3) sem regredir ao original, lê scripts e procedures extensas por faixas de linhas sem corte silencioso, analisa dependências de objetos e nunca finaliza com "Concluído." vazio.',
      },
      {
        kind: 'feature',
        title: 'Modo Tela Limpa no SELECT (estilo IBExpert) e rolagem lateral por teclado',
        description:
          'Adicionada a opção "Tela limpa no SELECT" para expandir automaticamente o resultado da consulta em tela cheia (com alternância rápida para voltar ao editor), além de navegação por setas (esquerda, direita, cima, baixo, Home/End e Ctrl+Home/Ctrl+End) acompanhando o scroll horizontal e vertical nas grades de dados.',
      },
      {
        kind: 'fix',
        title: 'Recuperação automática quando o modelo retorna apenas raciocínio interno',
        description:
          'Quando um modelo com raciocínio interno encerra o turno sem texto final visível, o provedor tenta uma síntese limpa sem ferramentas e preserva o raciocínio em tool_calls, evitando falhas desnecessárias.',
      },
    ],
  },
  {
    version: '1.20.2',
    date: '2026-12-28',
    headline:
      'Configurações avançadas da IA simplificadas, limite de resposta Automático, suporte a scripts de até 200 mil caracteres e timeout padrão de 3 min (até 10 min)',
    items: [
      {
        kind: 'improvement',
        title: 'Configurações avançadas recolhíveis com explicações diretas',
        description:
          'Temperatura, Limite de resposta e Tempo limite agora ficam em um bloco opcional recolhido nas Configurações de IA, com seletor simples de temperatura para SQL (0.0, 0.2, 0.5, 0.7), textos curtos explicando cada item e botão para restaurar padrões recomendados.',
      },
      {
        kind: 'improvement',
        title: 'Limite de resposta em modo Automático e scripts maiores sem corte',
        description:
          'O padrão de saída agora é Automático (omite max_tokens para usar o limite nativo do modelo, com opção manual até 65.536), e o limite de entrada de mensagens/scripts subiu de 32 mil para 200 mil caracteres.',
      },
      {
        kind: 'fix',
        title: 'Timeout padrão elevado de 45s/60s para 180s (até 600s)',
        description:
          'Evita quedas por tempo esgotado ao analisar scripts extensos ou usar modelos com raciocínio interno, alinhando o limite entre interface e backend.',
      },
    ],
  },
  {
    version: '1.20.1',
    date: '2026-12-28',
    headline:
      'Correção do atualizador automático do Windows (in-place com reinício automático) e correção de resposta vazia da IA ao inspecionar tabelas grandes',
    items: [
      {
        kind: 'fix',
        title: 'Atualizador do Windows agora atualiza no local e reabre automaticamente',
        description:
          'O instalador NSIS em modo silencioso agora recebe --updated, --force-run (quando em "Reiniciar e Atualizar", mantendo fechado em "Atualizar ao Fechar") e /D=<pasta atual> sem aspas apenas em instalações reais fora da pasta temporária. Também corrigimos o registro InstallLocation no installer.nsh, alinhamos o AppUserModelID para com.ibforge.studio (preservando o ícone fixado na barra de tarefas) e aguardamos a confirmação de abertura do instalador antes de encerrar o app.',
      },
      {
        kind: 'fix',
        title: 'Fim do erro genérico "Resposta vazia recebida do provedor de IA" em tabelas largas',
        description:
          'O provedor de IA agora interpreta conteúdo em array de partes, remove blocos <think> incompletos, normaliza function_call legado, evita truncar JSON de ferramentas no meio (limite elevado para 96 KB com resumo JSON válido) e exibe o motivo real quando não houver resposta final (ex: limite maxTokens atingido durante raciocínio interno).',
      },
      {
        kind: 'improvement',
        title: 'Retorno compacto de describe_table para tabelas com muitas colunas',
        description:
          'A ferramenta describe_table agora omite campos vazios/falsos redundantes e prioriza chaves primárias e estrangeiras antes de índices/constraints secundários, reduzindo drasticamente o consumo de tokens em tabelas largas.',
      },
    ],
  },
  {
    version: '1.20.0',
    date: '2026-12-28',
    headline:
      'Opções clicáveis nas decisões da IA, controle de COMMIT/ROLLBACK no chat e rodapé, correção de EXECUTE BLOCK sem SET TERM e sub-abas numeradas (1 | 2 | 3) no Editor SQL estilo IBExpert',
    items: [
      {
        kind: 'feature',
        title: 'Opções clicáveis para decisões e perguntas do Assistente IA',
        description:
          'Nova ferramenta interativa (ask_user_options) que exibe cards de escolha única ou múltipla diretamente no chat, com destaque para a opção recomendada e campo "Responder outra opção..." — ao clicar, sua escolha já é enviada para a IA continuar automaticamente.',
      },
      {
        kind: 'feature',
        title: 'COMMIT e ROLLBACK no Assistente IA e no rodapé principal',
        description:
          'Comandos DML/DDL aprovados no chat em modo de transação explícita agora mostram claramente "Aguardando COMMIT" com botões COMMIT/ROLLBACK direto no card, uma barra persistente acima do campo de mensagem sempre que houver pendências, checkbox opcional "Fazer COMMIT automático após executar" antes de aprovar e atalhos COMMIT/ROLLBACK também no rodapé da janela.',
      },
      {
        kind: 'fix',
        title: 'Correção de EXECUTE BLOCK com DECLARE VARIABLE sem SET TERM no Script Executive',
        description:
          'O divisor de instruções agora acompanha cabeçalhos PSQL (EXECUTE BLOCK, CREATE/RECREATE/ALTER PROCEDURE/TRIGGER/FUNCTION ... AS e rotinas locais DECLARE FUNCTION/PROCEDURE do Firebird 3+), impedindo que pontos e vírgulas dentro de DECLARE VARIABLE antes do BEGIN quebrem o bloco em múltiplos comandos.',
      },
      {
        kind: 'feature',
        title: 'Sub-abas numeradas (1 | 2 | 3 | +) no Editor SQL estilo IBExpert',
        description:
          'Cada aba de Editor SQL agora possui uma barra inferior compacta com sub-abas numeradas independentes (SQL, resultado e status de alteração preservados por sub-aba), criação rápida com "+", fechamento seguro (botão × ou clique do meio) e persistência automática na sessão do banco.',
      },
    ],
  },
  {
    version: '1.19.0',
    date: '2026-12-23',
    headline:
      'Evolução completa da IDE: abertura maximizada, Database Explorer compacto, editor limpo estilo IBExpert para Procedures/Triggers/Views e Agente DBA com IA (OpenCode) e proteção SQL em 3 níveis',
    items: [
      {
        kind: 'feature',
        title: 'Painel Assistente IA sempre acessível + Agente DBA integrado ao OpenCode',
        description:
          'Novo painel lateral direito redimensionável (Ctrl+Shift+I) com histórico de conversas, blocos SQL com syntax highlighting (Copiar, Editor, Executar), resultados de SELECT em tabela inline e 8 ferramentas reais de inspeção do banco ativo (tabelas, FKs, procedures, triggers, views, planos e SELECTs). Funciona no Electron (.exe) e via proxy local seguro com OpenCode Zen/Console, Ollama e APIs OpenAI-compatíveis.',
      },
      {
        kind: 'feature',
        title: 'Sistema independente de segurança SQL em 3 níveis + Auditoria completa',
        description:
          'Classificador determinístico no código valida todo SQL antes da execução: Categoria 1 (SELECT/WITH somente leitura) pode executar automaticamente; Categoria 2 (INSERT/UPDATE/DELETE com WHERE/DDL) exige card explícito de aprovação; Categoria 3 (DROP/TRUNCATE/DELETE ou UPDATE sem WHERE) exige digitar o nome exato do objeto afetado, verifica integridade (fingerprint) do comando e registra tudo no histórico de Auditoria.',
      },
      {
        kind: 'improvement',
        title: 'Editor SQL limpo estilo IBExpert para Procedures, Triggers e Views',
        description:
          'Abrir uma Procedure, Trigger ou View agora exibe diretamente o editor de código completo (CREATE OR ALTER ...) ocupando toda a área útil, com atalhos Ctrl+S/F9 para compilar, painel organizado de erros com linha/coluna, busca/substituição (Ctrl+F/Ctrl+H) e preservação automática de alterações não salvas ao alternar entre abas.',
      },
      {
        kind: 'improvement',
        title: 'Inicialização maximizada e barra lateral esquerda (Explorer) otimizada',
        description:
          'A janela principal agora inicia sempre maximizada respeitando a área útil do monitor. O Database Explorer recebeu tipografia compacta, ícones semânticos por tipo de objeto, subtítulo com caminho do .FDB, tooltips completos e botões de ação revelados ao passar o mouse para maximizar a leitura de nomes longos.',
      },
    ],
  },
  {
    version: '1.18.0',
    date: '2026-12-18',
    headline:
      'Revisão completa do Depurador PSQL (paridade com IBExpert): valores padrão de parâmetros IN, EXECUTE PROCEDURE, EXECUTE STATEMENT, lógica NULL de 3 valores e coerção exata de tipos Firebird',
    items: [
      {
        kind: 'fix',
        title: 'Leitura e pré-preenchimento automático de valores padrão de parâmetros IN',
        description:
          'Os metadados de RDB$PROCEDURE_PARAMETERS agora carregam RDB$DEFAULT_SOURCE (suportando DEFAULT e =, inclusive CURRENT_DATE e domínios). Parâmetros com valor padrão já aparecem preenchidos no Depurador e na aba Executar, respeitando NULL explícito quando o checkbox NULL é marcado.',
      },
      {
        kind: 'fix',
        title: 'Avaliador de expressões e condições PSQL reescrito com lógica SQL de 3 valores',
        description:
          'Corrigido o bug que descartava parcelas em expressões encadeadas como COALESCE(a, 0) + COALESCE(b, 0). Adicionado suporte completo a precedência esquerda-direita, unário negativo, propagação de NULL em aritmética/concatenação, NOT (NULL = x), IS [NOT] DISTINCT FROM, IN/NOT IN, BETWEEN, LIKE, CONTAINING, STARTING WITH, CASE/IIF/DECODE/NULLIF, CAST, EXTRACT, SUBSTRING, TRIM, DATEADD/DATEDIFF, ROUND meio-para-fora e delegação automática ao Firebird para UDFs desconhecidas e EXISTS.',
      },
      {
        kind: 'feature',
        title: 'Execução real de EXECUTE PROCEDURE (... RETURNING_VALUES) e [FOR] EXECUTE STATEMENT',
        description:
          'Chamadas EXECUTE PROCEDURE com RETURNING_VALUES agora são interpretadas recursivamente em modo seguro (sem aplicar DML), e consultas dinâmicas em EXECUTE STATEMENT / FOR EXECUTE STATEMENT (inclusive com parâmetros nomeados :=) são avaliadas e executadas ao vivo no Firebird.',
      },
      {
        kind: 'fix',
        title: 'Variáveis sem dois-pontos (:), ROW_COUNT, AS CURSOR, labels e escala NUMERIC no Watch',
        description:
          'O depurador agora resolve automaticamente variáveis PSQL referenciadas sem ":" quando o Firebird retorna Column unknown, rastreia ROW_COUNT/SQLCODE/GDSCODE, remove AS CURSOR em FOR SELECT, ignora DECLARE FUNCTION/PROCEDURE do Firebird 3+ antes do BEGIN principal, suporta LEAVE/CONTINUE com rótulos e formata variáveis no Watch e no hover com a escala exata de NUMERIC/DECIMAL e datas DD/MM/AAAA.',
      },
    ],
  },
  {
    version: '1.17.0',
    date: '2026-12-18',
    headline:
      'Busca Ctrl+F no Depurador PSQL (modo DEBUG) e destaque automático de todas as ocorrências iguais ao selecionar uma palavra em todos os editores',
    items: [
      {
        kind: 'feature',
        title: 'Busca Ctrl+F no Depurador PSQL (modo DEBUG)',
        description:
          'Agora é possível pressionar Ctrl+F diretamente no modo DEBUG para localizar variáveis, colunas, comandos ou trechos no código PSQL, com contagem de ocorrências, navegação por Enter/Shift+Enter, opções Aa e palavra inteira (\\b), rolagem automática até a ocorrência ativa e pré-preenchimento a partir da seleção — sem interferir nos atalhos F8/F9 ou nos tooltips de variáveis.',
      },
      {
        kind: 'feature',
        title: 'Destaque automático de ocorrências iguais ao selecionar uma palavra',
        description:
          'Ao selecionar qualquer palavra, variável, tabela ou alias (por duplo clique ou arraste) no Depurador PSQL ou em qualquer editor SQL/PSQL/DDL (Editor SQL, Procedures, Triggers, Views, Functions, Packages, Script Executive, IBEBlock, Query Builder, Comparador e Extração de Metadados), todas as demais ocorrências correspondentes no documento são destacadas instantaneamente em azul-celeste.',
      },
    ],
  },
  {
    version: '1.16.2',
    date: '2026-12-15',
    headline:
      'Importação do IBExpert agora suporta User Database (config.fdb / ibexpert.udb) com leitura automática dos bancos cadastrados',
    items: [
      {
        kind: 'feature',
        title: 'Suporte ao IBExpert User Database (config.fdb / ibexpert.udb)',
        description:
          'O IBForge descobre o User Database configurado no IBExpert (registro do Windows ou IBExpert.ini), conecta via Firebird e lê os bancos cadastrados na tabela DATABASES, importando alias, servidor/porta, caminho, usuário, role, charset e senha criptografada. Estações que ainda usam IBExpert.stg continuam funcionando.',
      },
      {
        kind: 'fix',
        title: 'Nova tentativa automática após atualização e aviso de falha na leitura',
        description:
          'O estado da importação automática foi renovado para executar novamente após atualizar para esta versão; falhas ao ler o User Database (servidor Firebird indisponível, credenciais ou arquivo) agora exibem um aviso com o motivo, em vez de ficarem silenciosas.',
      },
    ],
  },
  {
    version: '1.16.1',
    date: '2026-12-15',
    headline:
      'Importação do IBExpert ajustada: roda mesmo com conexões já cadastradas e agora tem opção explícita no menu Banco de Dados',
    items: [
      {
        kind: 'fix',
        title: 'Auto-importação do IBExpert em workspaces já configurados',
        description:
          'A importação automática deixou de ser pulada quando o IBForge já tinha conexões cadastradas: agora ela executa uma vez por estação, mescla apenas as conexões novas na pasta "IBExpert" (sem duplicar) e exibe um aviso com o resultado, inclusive quando todas já estavam cadastradas ou quando o IBExpert usa User Database (ibexpert.udb).',
      },
      {
        kind: 'improvement',
        title: 'Opção "Importar Bancos Cadastrados no IBExpert..." no menu',
        description:
          'Nova entrada explícita em Banco de Dados → Importar Bancos Cadastrados no IBExpert..., além do ícone no cabeçalho do Explorer e do comando manual para reimportar quando quiser.',
      },
    ],
  },
  {
    version: '1.16.0',
    date: '2026-12-15',
    headline:
      'Plano de Execução real (PLAN + EXPLAIN FB 3+), Análise de Performance real por tabela e I/O, restauração completa de abas por banco ao conectar e importação automática das conexões do IBExpert',
    items: [
      {
        kind: 'feature',
        title: 'Plano de Execução real do otimizador Firebird e Prepare sem execução',
        description:
          'Captura do PLAN real via isc_info_sql_get_plan, tempo real de Prepare (ms) e Plano Detalhado (EXPLAIN) no Firebird 3/4/5, com detecção de NATURAL/INDEX/ORDER/PLAN SORT, botão Copiar PLAN, otimização com IA (Opt-In) e botão Analisar Plano que apenas prepara a instrução sem executá-la.',
      },
      {
        kind: 'feature',
        title: 'Performance real por tabela e estatísticas de I/O (op_info_database)',
        description:
          'Medição exata antes/depois de cada consulta para Indexed Reads, Non-Indexed Reads (NATURAL), Inserts, Updates e Deletes por tabela, além de Fetches (Cache), Disk Reads, Disk Writes, Buffer Marks, Cache Hit % e Memória da Sessão — com destaque para leituras sem índice e linha de Total.',
      },
      {
        kind: 'feature',
        title: 'Importação automática das conexões cadastradas no IBExpert',
        description:
          'No primeiro uso em estações com IBExpert, o IBForge lê IBExpert.stg e cadastra automaticamente os bancos na pasta "IBExpert" — alias, servidor/porta, caminho, usuário, role, charset e senha (salva criptografada via DPAPI) — com deduplicação de conexões existentes. Também há um botão para reimportar do IBExpert a qualquer momento e um aviso claro quando a estação usa User Database (ibexpert.udb), ainda não suportado.',
      },
      {
        kind: 'feature',
        title: 'Sessão de abas salva por banco e restaurada ao conectar (estilo IBExpert)',
        description:
          'Todas as abas abertas (Editores SQL, Tabelas, Procedures, Views, Triggers, Domínios, Script Executive, Query Builder, Diagrama ER, DBA Suite e Serviços) são salvas continuamente e ao fechar/desconectar; ao reconectar o banco, todas reabrem na mesma ordem e aba ativa, validando metadados e preservando sessões de outros bancos.',
      },
    ],
  },
  {
    version: '1.15.0',
    date: '2026-12-15',
    headline:
      'Assistente IA com OpenCode Zen, tratamento completo de DATE/TIME/TIMESTAMP padrão IBExpert e correção definitiva do Depurador PSQL',
    items: [
      {
        kind: 'feature',
        title: 'Suporte nativo ao OpenCode Zen no Assistente IA (Opt-In)',
        description:
          'Novo provedor OpenCode Zen (opencode.ai/zen) com chave API criptografada, listagem de modelos disponíveis direto no modal (/models), normalização automática de endpoints OpenAI-compatíveis e mensagens detalhadas de erro HTTP.',
      },
      {
        kind: 'fix',
        title: 'Datas, horas e timestamps 100% compatíveis com Firebird e IBExpert',
        description:
          'Decodificação nativa via typeCast do node-firebird sem deslocamento UTC (+3h / T03:00:00.000Z), exibição em DD/MM/AAAA (e DD/MM/AAAA HH:MM:SS) nos grids, procedures e debugger, entrada aceitando DD/MM/AAAA, DD.MM.AAAA, AAAA-MM-DD, TODAY/YESTERDAY/TOMORROW/NOW com validação real de calendário e envio sempre inequívoco (DATE / TIME / TIMESTAMP) para o Firebird.',
      },
      {
        kind: 'fix',
        title: 'Correção do deslocamento de variáveis no Depurador PSQL',
        description:
          'Leitura posicional das colunas da XSQLDA (asObject: false) e correção do rewriter de aliases em SELECT ... INTO com multiplicação (*), COUNT(*), literais (0/NULL) e aliases implícitos sem AS, impedindo que variáveis recebam valores de outras colunas; SELECT ... INTO sem linhas agora preserva os valores anteriores como no Firebird.',
      },
      {
        kind: 'improvement',
        title: 'Parâmetros estilo IBExpert no Editor SQL e Procedures + Auto-Update silencioso',
        description:
          'Seletor de tipo (Auto, DATE, TIMESTAMP, TIME, Número, Texto, NULL) na barra de parâmetros :PARAM do Editor SQL, checkbox NULL e validação prévia nos parâmetros IN de Procedures, filtros/FKs/BLOBs tipados e instalação silenciosa (/S) no atualizador automático NSIS.',
      },
    ],
  },
  {
    version: '1.14.0',
    date: '2026-12-14',
    headline:
      'Parser nativo SET TERM / EXECUTE BLOCK, Monitoramento MON$ real (FB 2.5–5.0), Comparador Profissional de Estrutura & Dados, Lint SQL em tempo real, Grade de Dados avançada, Logs Diagnósticos, Atalhos Customizáveis e Assistente IA Opt-In',
    items: [
      {
        kind: 'fix',
        title: 'Correção definitiva de SET TERM colado (^;) e EXECUTE BLOCK no Editor SQL (#53)',
        description:
          'Novo divisor léxico de instruções e extrator de parâmetros: blocos EXECUTE BLOCK com SET TERM ^; colado ou sem SET TERM, BEGIN...END aninhados e variáveis PSQL (:var) executam sem truncamento e sem abrir prompt falso de parâmetros.',
      },
      {
        kind: 'feature',
        title: 'Monitoramento MON$ ao vivo e zero ações DBA fictícias (#56, #57)',
        description:
          'Consultas reais adaptadas por versão do Firebird (2.5 a 5.0) para sessões, transações abertas, consultas em execução, I/O e memória com polling inteligente que pausa em segundo plano, Cache Hit Ratio, alertas OIT/OAT/Sweep e ações reais (DELETE MON$ATTACHMENTS/MON$STATEMENTS, GRANT/REVOKE, CREATE INDEX e comandos oficiais gbak/nbackup/gfix/gstat).',
      },
      {
        kind: 'feature',
        title: 'Comparador Profissional de Estrutura e Dados (#59)',
        description:
          'Comparação completa de tabelas, colunas, índices, constraints, triggers, views, procedures, domains, generators e exceções com diff lado a lado, filtro por categoria, seleção granular de alterações e comparação paginada de dados com geração de script de sincronização.',
      },
      {
        kind: 'feature',
        title: 'Editor SQL profissional: Executar Tudo, Lint em tempo real e controle transacional (#60, #62, #66)',
        description:
          'Novo modo Executar Tudo com múltiplos conjuntos de resultado, lint pré-execução (aspas/parênteses/BEGIN..END abertos, dialetos incompatíveis e UPDATE/DELETE sem WHERE), READ COMMITTED READ ONLY, WAIT/NO WAIT, Rollback Retaining, limite de linhas configurável e alerta de transação aberta longa.',
      },
      {
        kind: 'feature',
        title: 'Grade de Dados avançada, BLOB Inspector e Dependências reais (#58, #61, #65)',
        description:
          'Ordenação determinística no servidor, construtor visual de filtros WHERE, salto direto para tabela pai em FKs, inspetor binário/hexadecimal de BLOBs, aba RDB$DEPENDENCIES em tabelas/views/procedures e sub-nós expansíveis no Database Explorer com atualização seletiva por categoria.',
      },
      {
        kind: 'feature',
        title: 'Logs estruturados, Atalhos customizáveis e Diagnóstico de erros + IA Opt-In (#68, #69, #73)',
        description:
          'Logs JSONL rotativos em disco com redação automática de senhas e exportação de pacote de diagnóstico, editor interativo de atalhos com detecção de conflitos, catálogo offline de erros Firebird (ISC/SQLCODE) e assistente IA opcional (Ollama local ou HTTPS) desativado por padrão.',
      },
      {
        kind: 'improvement',
        title: 'Segurança reforçada do Electron, avaliador seguro de PSQL e polimento de inicialização (#54, #55, #63, #64, #70, #72)',
        description:
          'Blindagem de IPC e CSP, avaliador seguro de expressões no IBEBlock/Depurador, remoção do motor simulado legado do bundle de produção, correção de empilhamento de modais na abertura e testes automatizados + CI no GitHub Actions.',
      },
    ],
  },
  {
    version: '1.13.2',
    date: '2026-12-11',
    headline: 'Correção na cópia de DDL: sem AS duplicado em triggers, procedures e functions',
    items: [
      {
        kind: 'fix',
        title: 'DDL de trigger, procedure e function sem AS duplicado',
        description:
          'O metadado do Firebird já inclui o AS no início do corpo do objeto; o gerador agora normaliza o corpo antes de montar o DDL, evitando a linha AS repetida.',
      },
    ],
  },
  {
    version: '1.13.1',
    date: '2026-12-11',
    headline: 'Correção do divisor de scripts: EXECUTE BLOCK com declarações e laços volta a executar inteiro',
    items: [
      {
        kind: 'fix',
        title: 'EXECUTE BLOCK não é mais quebrado em comandos internos',
        description:
          'O divisor passou a acompanhar BEGIN/END, CASE/END e o corpo de EXECUTE BLOCK, evitando executar trechos como SELECT ... INTO isolados ("Token unknown - into").',
      },
    ],
  },
  {
    version: '1.13.0',
    date: '2026-12-11',
    headline: 'Atualização silenciosa sem perder o ícone fixado, associação de arquivos (.sql/.fdb/.gdb), Query Builder avançado, Saúde Firebird, Diagrama ER vivo, Snippets parametrizados e Temas + Modo Zen',
    items: [
      {
        kind: 'improvement',
        title: 'Atualização silenciosa no mesmo diretório preservando o ícone na barra de tarefas',
        description:
          'O atualizador agora grava um AppUserModelID fixo (com.ibforge.studio) e aplica a nova versão silenciosamente (/S) no mesmo diretório de instalação com reabertura automática — sem abrir assistente de instalação e sem desfazer o atalho fixado no Windows.',
      },
      {
        kind: 'feature',
        title: 'Associação nativa de arquivos .SQL, .FDB e .GDB (#13)',
        description:
          'Clique duas vezes em arquivos .sql, .fdb ou .gdb no Windows Explorer para abri-los diretamente na janela ativa do IBForge Studio (instância única), com detecção automática de encoding UTF-8/WIN1252.',
      },
      {
        kind: 'feature',
        title: 'Construtor Visual de Consultas avançado (#34)',
        description:
          'Suporte completo a JOINs editáveis por tabela com detecção automática de FK, filtros compostos AND/OR (IN, BETWEEN, IS NULL, IS NOT NULL, STARTING WITH), DISTINCT, paginação FIRST/SKIP, agregações (COUNT, SUM, AVG, MIN, MAX), GROUP BY automático, HAVING e ordenação múltipla.',
      },
      {
        kind: 'feature',
        title: 'Painel de Saúde & Diagnóstico da Conexão Firebird (#31)',
        description:
          'Acompanhe o score de saúde da conexão, gap OIT/OAT, barra de proximidade do Sweep automático, sondagem de latência ao vivo (SELECT 1 FROM RDB$DATABASE), sessões ativas e ranking de consultas lentas.',
      },
      {
        kind: 'feature',
        title: 'Diagrama ER interativo com fluxos FK animados e inspetor de tabela (#32)',
        description:
          'Busca instantânea por tabela ou coluna, layout hierárquico automático, destaque da vizinhança conectada com fluxo animado nas linhas de chave estrangeira e painel inspetor lateral com atalhos para Abrir Tabela, SELECT 100 e Gerar CRUD.',
      },
      {
        kind: 'feature',
        title: 'Snippets SQL parametrizados ({{variáveis}}) e Histórico Global pesquisável',
        description:
          'Biblioteca de templates SQL prontos e personalizados com preenchimento interativo de placeholders, além da nova aba Histórico na barra lateral com filtro por texto, status e banco.',
      },
      {
        kind: 'feature',
        title: 'Temas de destaque, Modo Zen (Ctrl+Shift+Z) e efeitos visuais configuráveis',
        description:
          'Novos pacotes de cor (Cobalt SQL, Forge Amber, Emerald DBA, Cyber Violet), Modo Zen para foco total, glassmorphism em modais e paleta de comandos, cards com spotlight, barra viva de ambiente no topo, feixe/feedback de execução SQL, contadores animados e micro-celebração — tudo ajustável em Preferências (Completo / Sutil / Desligado).',
      },
    ],
  },
  {
    version: '1.12.0',
    date: '2026-12-11',
    headline: 'Reconexão segura de sessão Firebird, Gerador rápido de CRUD, Script Executive ao vivo, Editor de Tabela unificado, Acessibilidade por teclado e Conexão automática ao abrir',
    items: [
      {
        kind: 'feature',
        title: 'Conexão automática no último banco ao abrir o sistema',
        description:
          'Nova opção em Sistema → Preferências e Inicialização para reconectar automaticamente no último banco utilizado (ou em um banco específico) ao iniciar o IBForge Studio, usando o cofre seguro do Windows quando a senha estiver salva.',
      },
      {
        kind: 'feature',
        title: 'Reconexão automática e recuperação segura de sessão Firebird (#48)',
        description:
          'Detecta quedas de rede/socket (ISC/SQLSTATE e verificação periódica opcional), exibe banner de recuperação com botão de reconexão em 1 clique e selo Reconectar no Explorer, sempre preservando segurança transacional sem reexecutar comandos DML/DDL silenciosamente.',
      },
      {
        kind: 'feature',
        title: 'Gerador rápido de CRUD a partir dos metadados da tabela (#33)',
        description:
          'Gere templates SELECT, INSERT, UPDATE, DELETE ou CRUD Completo diretamente do Explorer ou do Editor de Tabela, respeitando chaves PK/UNIQUE, bloqueando UPDATE/DELETE sem chave até confirmação explícita, omitindo colunas COMPUTED BY e protegendo palavras reservadas do Firebird.',
      },
      {
        kind: 'feature',
        title: 'Progresso em tempo real e cancelamento no Script Executive (#29)',
        description:
          'Acompanhe a execução passo a passo (X de N instruções) com barra de progresso ao vivo, status por comando (AGUARDANDO, EXECUTANDO, SUCESSO, ERRO, IGNORADA), detalhes expansíveis de SQLSTATE/ISC, cancelamento entre instruções, status explícito da transação e exportação do relatório.',
      },
      {
        kind: 'improvement',
        title: 'Editor de Tabela aprimorado: edição em lote, filtro WHERE, paginação e preview DDL (#19)',
        description:
          'A aba Dados agora usa edição em lote com rascunho visual, duplicação e exclusão marcada, preview do SQL gerado, suporte seguro a tabelas sem PK, Commit/Rollback explícitos, filtro SQL WHERE e paginação FIRST/SKIP. Os formulários Nova Coluna e Novo Índice exibem preview DDL ao vivo.',
      },
      {
        kind: 'improvement',
        title: 'Acessibilidade e navegação completa por teclado em menus e modais (#47)',
        description:
          'Modais padronizados com focus trap (Tab/Shift+Tab), fechamento com Escape e restauração de foco ao elemento anterior; navegação completa por setas, Home, End e Escape na barra de menus; e ajustes responsivos para telas de 1024px.',
      },
    ],
  },
  {
    version: '1.11.0',
    date: '2026-12-11',
    headline: 'Updater verificado, CSP no build, servidor local protegido, credenciais com DPAPI, testes TS no CI e recuperação de erros',
    items: [
      {
        kind: 'fix',
        title: 'Atualização automática só executa instalador verificado (#35)',
        description:
          'O download usa apenas o release oficial do GitHub, confere o SHA-256 publicado antes de marcar como pronto e recusa executar qualquer arquivo fora do diretório de atualizações. Redirecionamentos e origem http são bloqueados.',
      },
      {
        kind: 'fix',
        title: 'Credenciais salvas somente com a criptografia do Windows (#27)',
        description:
          'Senhas de conexão usam DPAPI via safeStorage. O fallback antigo em Base64 foi removido; credenciais legadas são descartadas e o usuário é avisado para digitar a senha novamente.',
      },
      {
        kind: 'improvement',
        title: 'CSP no build, fontes locais e navegação bloqueada (#36)',
        description:
          'A build de produção inclui Content-Security-Policy, as fontes passam a ser servidas pelo próprio app e links externos abrem no navegador do sistema em vez de navegar a janela.',
      },
      {
        kind: 'fix',
        title: 'Servidor local acessível apenas desta máquina (#37)',
        description:
          'O servidor Express escuta em 127.0.0.1, valida o header Host e exige um token local em cookie HttpOnly para acessar a API do workspace.',
      },
      {
        kind: 'improvement',
        title: 'Testes TypeScript rodando no CI (#39, #41)',
        description:
          'Os 45 testes do motor TS agora rodam via npm run test:src no GitHub Actions, junto do type check, npm ci, cache e cancelamento de execuções antigas.',
      },
      {
        kind: 'fix',
        title: 'Tela de recuperação para erros de interface (#45)',
        description:
          'Error Boundary no renderer com opção de recarregar e copiar detalhes; o processo principal registra exceções em log local antes de encerrar.',
      },
      {
        kind: 'fix',
        title: 'Workspace fora do repositório (#46)',
        description:
          'O arquivo de workspace deixou de ser versionado; o servidor usa diretório local ignorado ou IBFORGE_DATA_DIR, evitando vazar caminhos e histórico em commits.',
      },
      {
        kind: 'fix',
        title: 'Agendador não reporta mais sucesso falso (#49)',
        description:
          'Enquanto a integração real com a CLI Firebird não existir, a execução é rotulada como simulação e nenhum resultado de sucesso é inventado.',
      },
      {
        kind: 'improvement',
        title: 'Limpeza de resíduos do template e dependência não usada (#6)',
        description:
          'Removidos metadata.json do AI Studio, variável DISABLE_HMR, dependência @google/genai e o item de empacotamento desktop quando o app já roda no .exe.',
      },
    ],
  },
  {
    version: '1.10.0',
    date: '2026-12-10',
    headline: 'Arquivos .SQL locais (UTF-8/WIN1252), Queries Favoritas, Histórico filtrável, Painéis redimensionáveis, Abas avançadas, Signature Help e Go-to-Definition',
    items: [
      {
        kind: 'feature',
        title: 'Abrir, editar e salvar arquivos .SQL locais com detecção UTF-8 / Windows-1252 (#17)',
        description:
          'Abra arquivos .sql do disco com Ctrl+O ou arrastando diretamente para a janela (Drag & Drop), salve com Ctrl+S / Ctrl+Shift+S, alterne a codificação entre UTF-8 e WIN1252 (ANSI) preservando acentuação legada e conte com indicador visual de alterações não salvas e confirmação segura ao fechar.',
      },
      {
        kind: 'feature',
        title: 'Queries Favoritas, Histórico SQL pesquisável e Importar/Exportar conexões JSON (#7)',
        description:
          'Salve suas consultas frequentes organizadas por pastas na aba Favoritas do painel lateral; pesquise e filtre o Histórico SQL por texto, banco e status (Sucesso/Erro); e exporte/importe conexões e pastas em JSON sem incluir senhas.',
      },
      {
        kind: 'feature',
        title: 'Painéis redimensionáveis, Abas avançadas e Badges de ambiente (#8)',
        description:
          'Arraste as divisórias do Explorer lateral e do Editor SQL/Grade com proporções salvas automaticamente; reorganize abas por Drag & Drop, fixe abas, use o menu de contexto (Fechar outras / Fechar à direita), Ctrl+W e Ctrl+Shift+T; e identifique rapidamente o ambiente (PROD, HOM, DEV) direto em cada aba.',
      },
      {
        kind: 'feature',
        title: 'Parâmetros de Procedures/Funções (Signature Help) e Navegação para Definição (#22, #26)',
        description:
          'Visualize em tempo real os parâmetros esperados ao escrever chamadas de Stored Procedures e Funções (com destaque no parâmetro ativo) e use Ctrl+Clique ou F12 sobre nomes de procedures, tabelas, views, triggers, generators e packages para abrir sua definição sem interferir no duplo clique.',
      },
      {
        kind: 'improvement',
        title: 'Atalho Shift+Alt+F para formatar SQL/PSQL (#3)',
        description:
          'Formate e indente rapidamente consultas SQL e blocos PSQL usando Shift+Alt+F diretamente no Editor SQL e no Script Executive, totalmente integrado ao histórico de desfazer (Ctrl+Z).',
      },
      {
        kind: 'fix',
        title: 'Correções críticas no Editor SQL, Grade e Identidade Visual (#21, #23, #24, #25)',
        description:
          'Restaurado Ctrl+Z / Ctrl+Y independente por aba nos editores SQL e Scripts; corrigido destaque visual das ocorrências na busca Ctrl+F (com contador preciso 0/0); ajustada formatação de literais DATE/TIME/TIMESTAMP Firebird ao copiar ou exportar INSERT SQL; e unificado o ícone oficial em toda a aplicação.',
      },
    ],
  },
  {
    version: '1.9.0',
    date: '2026-12-09',
    headline: 'Autocomplete inteligente (ao digitar + Ctrl+Espaço), exclusão DROP pelo botão direito, Busca/Substituição (Ctrl+F/H) e ações rápidas no Explorer',
    items: [
      {
        kind: 'feature',
        title: 'Autocomplete inteligente ao digitar, Ctrl+Espaço e colunas por alias (r.)',
        description:
          'Sugestões flutuantes em tempo real no Editor SQL, Script Executive e editores de Procedures, Triggers, Views, Functions e Packages: sugere tabelas/views após FROM/JOIN, colunas reais ao digitar <alias>. (ex.: WHERE r.) com tipo SQL e ícone de PK, NEW./OLD. em Triggers e :variáveis em PSQL — navegável por ↑/↓, Tab/Enter e Esc.',
      },
      {
        kind: 'feature',
        title: 'Excluir objetos (DROP) pelo botão direito no Database Explorer',
        description:
          'Clique com o botão direito em Tabelas, Views, Procedures, Triggers, Generators, Domínios, Exceptions, Funções/UDFs, Packages ou Roles para abrir a confirmação segura com pré-visualização do DDL, checagem ao vivo de dependências em RDB$DEPENDENCIES, trava extra de digitação em bancos de PRODUÇÃO e atualização automática do Explorer.',
      },
      {
        kind: 'feature',
        title: 'Localizar e Substituir no Editor SQL/PSQL (Ctrl+F e Ctrl+H)',
        description:
          'Barra compacta de busca e substituição dentro de qualquer editor de código com contador de ocorrências, opção Aa (diferenciar maiúsculas), navegação Enter/Shift+Enter, Trocar e Substituir Tudo.',
      },
      {
        kind: 'feature',
        title: 'Ações rápidas no Explorer (F5, Duplicar conexão, Abrir pasta no Windows e Testar conexão)',
        description:
          'Pressione F5 (ou clique no ícone girar do banco conectado) para recarregar os metadados sem reconectar; duplique conexões ou abra a pasta do .FDB/.GDB no Windows Explorer pelo botão direito; e teste conexões diretamente no modal de cadastro antes de salvar.',
      },
      {
        kind: 'fix',
        title: 'Preferência de Tema Claro/Escuro preservada ao reiniciar',
        description:
          'O tema selecionado (claro ou escuro) agora fica salvo localmente e é restaurado automaticamente a cada abertura do IBForge Studio.',
      },
    ],
  },
  {
    version: '1.8.2',
    date: '2026-12-09',
    headline: 'Novo ícone oficial do IBForge Studio com transparência total em todo o aplicativo',
    items: [
      {
        kind: 'improvement',
        title: 'Identidade visual oficial sem fundo aplicada em todos os pontos',
        description:
          'Novo ícone oficial (fênix Firebird sobre bigorna forjada e banco de dados) com recorte transparente limpo aplicado no executável Windows (.ico multi-resolução 16–256px), instalador NSIS, barra de tarefas, Splash Screen, barra superior, "O que há de novo" e favicon.',
      },
    ],
  },
  {
    version: '1.8.1',
    date: '2026-12-09',
    headline: 'Duplo clique para conectar no banco, indicador de carregamento e destaque visual entre bancos conectados e desconectados',
    items: [
      {
        kind: 'feature',
        title: 'Duplo clique no banco desconectado ativa a conexão imediatamente',
        description:
          'No Database Explorer, dar duplo clique em qualquer banco desconectado inicia a conexão na hora (usando a senha salva automaticamente quando disponível) e expande os objetos assim que conectar.',
      },
      {
        kind: 'improvement',
        title: 'Indicador animado "carregando" enquanto tenta conectar',
        description:
          'Durante a tentativa de conexão e carregamento de metadados, o banco exibe um ícone giratório de carregamento com rótulo "Conectando..." tanto na árvore do Explorer quanto no botão do modal.',
      },
      {
        kind: 'improvement',
        title: 'Cor distinta para bancos conectados vs. desconectados',
        description:
          'Bancos conectados agora se destacam em verde esmeralda com ponto de status ativo e fonte reforçada, enquanto bancos desconectados ficam em tom neutro discreto para identificação imediata.',
      },
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-09',
    headline: 'Telemetria anônima opcional via PostHog com controle completo de privacidade',
    items: [
      {
        kind: 'feature',
        title: 'Métricas anônimas de uso (DAU/MAU, versões ativas e ferramentas usadas)',
        description:
          'Integração nativa e ultraleve com PostHog diretamente no processo principal do Electron usando apenas um ID aleatório anônimo (UUID) por instalação — nunca coleta nome de usuário, computador, bancos, senhas ou SQL.',
      },
      {
        kind: 'feature',
        title: 'Nova tela Sistema → Privacidade & Telemetria',
        description:
          'Permite visualizar exatamente o que é e o que nunca é enviado, gerar um novo ID anônimo ou desativar a telemetria a qualquer momento com um clique.',
      },
    ],
  },
  {
    version: '1.7.4',
    date: '2026-12-09',
    headline: 'Senha padrão masterkey preenchida automaticamente nos modais de registro e conexão Firebird',
    items: [
      {
        kind: 'improvement',
        title: 'Senha padrão "masterkey" + botão para visualizar/ocultar senha',
        description:
          'Ao registrar uma nova conexão ou abrir o diálogo "Conectar ao Firebird", o campo Senha já vem preenchido com "masterkey" (junto do usuário padrão SYSDBA), com seleção automática ao focar e ícone de olho para exibir/ocultar. Ao editar uma conexão existente, o campo continua opcional para não sobrescrever senhas personalizadas.',
      },
    ],
  },
  {
    version: '1.7.3',
    date: '2026-12-09',
    headline: 'Correção definitiva na persistência de Pastas (Database Folders), histórico SQL e abas entre reinicializações',
    items: [
      {
        kind: 'fix',
        title: 'Pastas de bancos (Database Folders) e histórico SQL agora são salvos em workspace.json',
        description:
          'Corrigido o bug no servidor embarcado do Electron (e no server.ts) que descartava databaseFolders e sqlHistory ao gravar o workspace.json, fazendo as pastas sumirem ao reabrir o app. A gravação agora também é atômica (.tmp → workspace.json) e faz flush imediato ao fechar a janela.',
      },
      {
        kind: 'improvement',
        title: 'Porta local estável no Electron preserva abas SQL, histórico e preferências',
        description:
          'O servidor interno do Desktop agora usa preferencialmente uma porta fixa em 127.0.0.1 (com fallback automático se ocupada), evitando troca de origem a cada abertura e mantendo intactos abas SQL salvas, "O que há de novo" visto e configurações locais.',
      },
      {
        kind: 'fix',
        title: 'Criação rápida de pasta no modal de conexão não exige mais clicar em "OK" antes de salvar',
        description:
          'Se você clicar em "+ Nova pasta", digitar o nome e clicar diretamente em "Registrar conexão", a pasta agora é criada e vinculada automaticamente ao banco.',
      },
    ],
  },
  {
    version: '1.7.2',
    date: '2026-12-08',
    headline: 'Download de atualizações em segundo plano com progresso no topo e detecção automática de pacote já baixado',
    items: [
      {
        kind: 'improvement',
        title: 'Download de atualização continua em segundo plano ao fechar/ocultar a janela',
        description:
          'Fechar a Central de Atualização não perde mais o progresso: o download atômico (.part → .exe) continua normalmente em segundo plano enquanto a barra superior exibe "Baixando XX%".',
      },
      {
        kind: 'feature',
        title: 'Detecção automática de pacote já baixado — basta clicar para reiniciar',
        description:
          'Quando o download termina, o botão superior muda para "Reiniciar p/ vX.Y.Z" (com notificação discreta). Ao clicar novamente — mesmo após fechar a janela ou reabrir o app — o IBForge detecta o instalador já salvo em disco e oferece direto "Reiniciar e Aplicar" sem baixar tudo de novo.',
      },
    ],
  },
  {
    version: '1.7.1',
    date: '2026-12-08',
    headline: 'Executar apenas a seleção ou a instrução sob o cursor com F9 quando há vários SQLs na mesma aba',
    items: [
      {
        kind: 'feature',
        title: 'Executar seleção ou bloco sob o cursor (F9 / Ctrl+Enter)',
        description:
          'Quando há múltiplas consultas na mesma aba do Editor SQL, selecione um trecho (mesmo uma subquery) e pressione F9 — ou apenas posicione o cursor dentro da instrução desejada e pressione F9 — para executar somente aquele comando sem perder os demais SQLs da aba.',
      },
      {
        kind: 'improvement',
        title: 'Indicação visual inteligente no botão Executar e suporte a blocos PSQL',
        description:
          'O botão alterna automaticamente para "Executar Seleção (F9)" quando há texto selecionado ou mostra o índice da instrução sob o cursor (ex.: 2/3), respeitando strings, comentários, SET TERM e blocos BEGIN...END / EXECUTE BLOCK.',
      },
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-08',
    headline: 'Edição completa direto na Grade de Dados SQL com Aplicar na Transação, Commit, Commit Retaining e Rollback',
    items: [
      {
        kind: 'feature',
        title: 'Edição inline completa na grade de resultados SQL (UPDATE, INSERT, DELETE e BLOB)',
        description:
          'Dê duplo clique ou F2 em qualquer célula de consultas de tabela única (com detecção automática de PK / UNIQUE) para editar valores, navegar com Tab/Shift+Tab/Setas, definir NULL (Ctrl+0), editar BLOBs, inserir novas linhas, duplicar ou marcar linhas para exclusão.',
      },
      {
        kind: 'feature',
        title: 'Controle completo de transação na grade: Preview SQL, Aplicar (Tx), Commit, Commit Ret. e Rollback',
        description:
          'Inspecione todos os comandos UPDATE/INSERT/DELETE gerados antes de aplicar, grave na transação explícita ativa (permitindo conferir triggers e decidir entre Commit, Commit Retaining ou Rollback com recarga automática da grade) ou use Aplicar & Commit direto (com proteção extra em Produção).',
      },
      {
        kind: 'improvement',
        title: 'Datas/Timestamps limpos, ordenação por coluna, menu de contexto e estatísticas numéricas',
        description:
          'Colunas DATE/TIMESTAMP agora exibem e aceitam datas limpas (AAAA-MM-DD ou DD/MM/AAAA) e números em formato pt-BR; clique na coluna para ordenar, use o botão direito para ações rápidas e veja Soma/Média/Mín/Máx no rodapé ao selecionar colunas numéricas.',
      },
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-08',
    headline: 'Database Folders (Pastas de Bancos estilo IBExpert) com subpastas, cores e arrastar e soltar',
    items: [
      {
        kind: 'feature',
        title: 'Pastas de Bancos (Database Folders) com suporte a subpastas no Database Explorer',
        description:
          'Organize suas conexões Firebird por cliente, projeto ou ambiente usando pastas e subpastas hierárquicas, com botão dedicado no topo do Explorer, cores personalizáveis e persistência automática.',
      },
      {
        kind: 'feature',
        title: 'Arrastar e soltar (Drag & Drop) e menu de contexto para mover bancos entre pastas',
        description:
          'Arraste qualquer banco diretamente para uma pasta (ou de volta para a raiz), ou clique com o botão direito para mover, renomear, criar subpastas e registrar bancos já dentro da pasta desejada.',
      },
      {
        kind: 'improvement',
        title: 'Seleção de Pasta e Ambiente no cadastro/edição de conexões sem perder a conexão ativa',
        description:
          'O modal de registro/edição agora permite escolher ou criar uma pasta e definir o ambiente (Desenvolvimento, Homologação, Produção); alterar apenas alias, pasta ou ambiente preserva a conexão aberta.',
      },
    ],
  },
  {
    version: '1.5.1',
    date: '2026-12-08',
    headline: 'Correção crítica no Depurador PSQL para SELECT com CASE...END, IN AUTONOMOUS TRANSACTION e WHEN ANY DO',
    items: [
      {
        kind: 'fix',
        title: 'Depurador PSQL não interrompe mais em SELECT/IF com CASE ... END',
        description:
          'Corrigido o bug onde a palavra END de uma expressão CASE ... END dentro de um SELECT era confundida com o END da procedure, impedindo continuar com F8 após o SQL.',
      },
      {
        kind: 'fix',
        title: 'Parâmetros NULL tipados, colunas sem alias (MAX/COALESCE) e datas ISO no SELECT INTO ao vivo',
        description:
          'Parâmetros vazios (NULL) em expressões como CASE :TIPO agora recebem CAST(NULL AS <tipo>), múltiplas colunas sem alias (MAX(...), COALESCE(...)) não colidem mais na atribuição INTO, e datas DATE/TIMESTAMP são formatadas corretamente para o Firebird.',
      },
      {
        kind: 'improvement',
        title: 'Suporte a IN AUTONOMOUS TRANSACTION DO, WHEN ANY DO e IF (EXISTS (SELECT ...)) ao vivo',
        description:
          'Blocos autônomos (mantendo DML simulado com segurança), tratadores de exceção WHEN ANY/SQLCODE/EXCEPTION e condições IF (EXISTS (SELECT ...)) agora são interpretados corretamente passo a passo.',
      },
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-08',
    headline: 'Syntax Highlighting Firebird SQL/PSQL em toda a IDE e inspeção de variáveis ao passar o mouse no Debug',
    items: [
      {
        kind: 'feature',
        title: 'Coloração de sintaxe (Syntax Highlighting) Firebird SQL e PSQL',
        description:
          'Palavras-chave (SELECT, JOIN, WHERE, BEGIN/END, FOR/WHILE), tipos de dados (VARCHAR, NUMERIC, INTEGER), funções nativas (COALESCE, COUNT, SUBSTRING, LEFT), parâmetros (:VAR), strings, números, objetos RDB$/MON$ e comentários agora são destacados em cores em todos os editores SQL, DDL e no Depurador PSQL (temas claro e escuro).',
      },
      {
        kind: 'feature',
        title: 'Inspeção em tempo real ao passar o mouse (Hover DataTips) no Depurador PSQL',
        description:
          'Durante a depuração de Stored Procedures, passe o mouse sobre qualquer variável ou parâmetro (:P_ID, V_TOTAL, etc.) direto no código para ver imediatamente seu valor atual, tipo de dado, direção (IN/OUT/VAR), destaque de alteração no passo e botão rápido de cópia — atualizando ao vivo conforme você avança com F8/F9.',
      },
    ],
  },
  {
    version: '1.4.2',
    date: '2026-12-08',
    headline: 'Database Explorer em ordem alfabética, busca instantânea por digitação direta e Splash Screen calibrado',
    items: [
      {
        kind: 'improvement',
        title: 'Ordenação alfabética (A → Z) em todas as categorias do Database Explorer',
        description:
          'Tabelas, Views, Procedures, Triggers, Generators, Domínios, Exceptions, Funções, Packages, Roles, Usuários, índices e listas derivadas agora são exibidos em ordem alfabética natural.',
      },
      {
        kind: 'feature',
        title: 'Busca instantânea por digitação direta (sem precisar clicar no campo de busca)',
        description:
          'Basta começar a digitar na barra lateral (ou em qualquer área fora de editores/modais) para filtrar e destacar objetos automaticamente em todas as categorias, com navegação via ↑/↓, Enter para abrir, Esc para limpar e atalho Ctrl+E de qualquer lugar.',
      },
      {
        kind: 'fix',
        title: 'Tempo de exibição do Splash Screen corrigido na inicialização',
        description:
          'O contador mínimo de exibição (2,4s) e as animações da tela inicial agora iniciam exatamente quando o Splash aparece na tela, evitando que ele feche rápido demais antes de ser visualizado.',
      },
    ],
  },
  {
    version: '1.4.1',
    date: '2026-12-07',
    headline: 'Depurador PSQL reformulado — atalhos F8/Shift+F8/F9 reais, SELECT ao vivo no Firebird e Watch/Saída/Trace',
    items: [
      {
        kind: 'fix',
        title: 'Atalhos F8, Shift+F8, F9 e Ctrl+F2 funcionando no Depurador PSQL',
        description:
          'Corrigido o bug onde F8 (Step Over) e F9 (Continuar) não respondiam pelo teclado. Agora F8/F9 iniciam e avançam a depuração direto, Shift+F8 volta 1 passo e Ctrl+F2 para a sessão.',
      },
      {
        kind: 'feature',
        title: 'SELECT e FOR SELECT executados ao vivo no Firebird durante o debug',
        description:
          'Consultas de leitura dentro de Stored Procedures agora consultam os dados reais do banco conectado (mantendo INSERT/UPDATE/DELETE simulados com segurança para não alterar dados reais).',
      },
      {
        kind: 'fix',
        title: 'Novo parser PSQL com suporte a blocos IF/ELSE, WHILE, FOR SELECT e comentários',
        description:
          'Suporte completo a blocos BEGIN...END aninhados, IF/ELSE, WHILE, EXIT, LEAVE, DECLARE com valor inicial e comentários /* ... */ multilinha.',
      },
      {
        kind: 'improvement',
        title: 'Visualizador de código com linha destacada, auto-scroll e painel Watch/Saída/Trace',
        description:
          'A linha em execução agora fica destacada por inteiro com seta ▶ e acompanha o scroll; clique no número da linha para breakpoint; variáveis alteradas ficam em destaque e a saída do SUSPEND aparece em tabela.',
      },
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-07',
    headline: 'Sprint Produtividade IDE — Command Palette, botão direito no Explorer, seletor nativo e cancelamento SQL',
    items: [
      {
        kind: 'feature',
        title: 'Paleta de Comandos e Busca Rápida (Ctrl+K / Ctrl+Shift+P)',
        description:
          'Pesquise instantaneamente tabelas, views, procedures, triggers, generators, conexões e comandos da IDE pelo teclado. Use Shift+Enter em tabelas/views para rodar SELECT FIRST 100 na hora.',
      },
      {
        kind: 'feature',
        title: 'Menu de contexto (botão direito) no Database Explorer',
        description:
          'Clique com o botão direito em qualquer objeto da árvore para abrir estrutura, executar SELECT FIRST 100, contar registros (COUNT *), consultar GEN_ID, copiar nome ou copiar o DDL completo.',
      },
      {
        kind: 'feature',
        title: 'Seletor nativo de arquivos .FDB / .GDB do Windows',
        description:
          'Botão "Procurar..." na janela de cadastro/edição de conexão para escolher o banco direto pelo Explorer do Windows, preenchendo automaticamente o alias.',
      },
      {
        kind: 'feature',
        title: 'Cancelamento real de consultas SQL em andamento',
        description:
          'Botão "Cancelar" visível durante a execução de queries lentas, enviando cancelamento nativo (op_cancel / fb_cancel_raise) ao servidor Firebird.',
      },
      {
        kind: 'improvement',
        title: 'Persistência automática das abas SQL abertas',
        description:
          'Suas abas de consulta SQL e textos digitados agora são salvos automaticamente e restaurados ao reabrir o IBForge Studio.',
      },
    ],
  },
  {
    version: '1.3.1',
    date: '2026-12-07',
    headline: 'Conexão automática em Firebird 4/5, limpeza de instaladores e aviso em segundo plano',
    items: [
      {
        kind: 'fix',
        title: 'Conexão automática em Firebird 4.0 e 5.0 (Srp256 / Legacy_Auth / WireCrypt)',
        description:
          'Corrige o erro "Unavailable database" em servidores Firebird 4/5 com AuthServer=Srp256/Legacy_Auth ou WireCrypt=Disabled negociando automaticamente o plugin compatível.',
      },
      {
        kind: 'improvement',
        title: 'Verificação periódica de atualizações com o app aberto',
        description:
          'A cada 30 minutos o IBForge Studio verifica silenciosamente novas versões e acende o botão "Atualizar" no topo sem interromper seu trabalho.',
      },
      {
        kind: 'improvement',
        title: 'Limpeza automática de instaladores antigos',
        description:
          'Remove automaticamente arquivos .exe antigos de %TEMP%\\ibforge-updates ao iniciar o sistema e antes de novos downloads.',
      },
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-07',
    headline: 'Execução SQL confiável, senhas salvas com segurança e O que há de novo',
    items: [
      {
        kind: 'fix',
        title: 'Execução instantânea de SELECT em tabelas grandes e com BLOBs',
        description:
          'Consultas SELECT sem FIRST/ROWS agora aplicam limite automático seguro (500 registros) com timeout de 30s, evitando travamentos em tabelas extensas como RECIBOS.',
      },
      {
        kind: 'feature',
        title: 'Salvar senha do banco com criptografia nativa do Windows',
        description:
          'Marque "Salvar senha com segurança neste computador" ao registrar ou conectar um banco para reconectar com 1 clique sem redigitar a senha (armazenada com DPAPI/safeStorage).',
      },
      {
        kind: 'feature',
        title: 'Tela "O que há de novo" a cada atualização',
        description:
          'Sempre que você atualizar o IBForge Studio para uma nova versão, exibimos um resumo das novidades e correções — também acessível pelo menu Sistema.',
      },
      {
        kind: 'improvement',
        title: 'Feedback visual ao executar SQL',
        description:
          'O botão Executar (F9) e a área de resultados agora exibem indicador de carregamento enquanto o Firebird processa a consulta.',
      },
    ],
  },
  {
    version: '1.2.1',
    date: '2026-12-07',
    headline: 'Correção de colunas BLOB binárias e ícone nativo no Windows',
    items: [
      {
        kind: 'fix',
        title: 'Serialização segura de BLOBs binários no IPC',
        description:
          'Corrige o erro "reply was never sent" ao consultar tabelas com colunas BLOB binárias (SUB_TYPE 0) no Firebird.',
      },
      {
        kind: 'fix',
        title: 'Ícone do IBForge Studio no executável e barra de tarefas',
        description:
          'Embute o ícone multi-resolução diretamente no .exe e no atalho do Windows.',
      },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-07',
    headline: 'Nova identidade visual e splash screen animado',
    items: [
      {
        kind: 'feature',
        title: 'Nova logo Forged Firebird Core',
        description:
          'Ícone vetorial moderno integrado no cabeçalho, favicon, janelas e instalador.',
      },
      {
        kind: 'feature',
        title: 'Splash screen animado na abertura',
        description:
          'Janela inicial animada com carregamento progressivo antes de exibir a IDE principal.',
      },
    ],
  },
  {
    version: '1.1.1',
    date: '2026-12-04',
    headline: 'Workspace limpo sem perfis fictícios legados',
    items: [
      {
        kind: 'fix',
        title: 'Remoção de perfis simulados legados',
        description:
          'Remove automaticamente bancos de exemplo antigos do workspace, mantendo apenas suas conexões reais.',
      },
    ],
  },
];
