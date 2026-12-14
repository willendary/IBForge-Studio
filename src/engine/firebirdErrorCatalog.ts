export interface FirebirdErrorDiagnosis {
  code: string;
  title: string;
  cause: string;
  suggestions: string[];
  category: 'SYNTAX' | 'SCHEMA' | 'CONSTRAINT' | 'LOCK' | 'AUTH' | 'DATA' | 'SYSTEM';
}

interface CatalogRule {
  match: RegExp;
  diagnosis: FirebirdErrorDiagnosis;
}

const CATALOG: CatalogRule[] = [
  {
    match: /335544569|-104|token unknown/i,
    diagnosis: {
      code: 'ISC 335544569 / SQL -104',
      title: 'Erro de sintaxe SQL (Token desconhecido)',
      category: 'SYNTAX',
      cause: 'O parser do Firebird encontrou uma palavra-chave, símbolo ou terminador inesperado na linha/coluna indicada.',
      suggestions: [
        'Verifique se falta vírgula, parêntese ou palavra-chave (AS, BEGIN, END, INTO) imediatamente antes do token citado.',
        'Em EXECUTE BLOCK / PROCEDURE / TRIGGER, confira se o terminador SET TERM ^; e SET TERM ;^ está correto.',
        'Se o nome de coluna ou tabela for palavra reservada (ex.: DATE, VALUE, USER, POSITION), envolva-o em aspas duplas ("VALUE").',
      ],
    },
  },
  {
    match: /335544580|-204|table unknown|procedure unknown|unknown/i,
    diagnosis: {
      code: 'ISC 335544580 / SQL -204',
      title: 'Objeto não encontrado no banco (Tabela / View / Procedure)',
      category: 'SCHEMA',
      cause: 'O objeto referenciado não existe no banco conectado, ou foi criado com aspas duplas (case-sensitive).',
      suggestions: [
        'Confirme se a aba está apontando para o banco correto na barra superior.',
        'Atualize o Database Explorer (F5) para verificar o nome exato do objeto.',
        'Se o objeto foi criado com letras minúsculas entre aspas (ex.: "Clientes"), referencie-o exatamente com aspas.',
      ],
    },
  },
  {
    match: /-206|column unknown/i,
    diagnosis: {
      code: 'SQL -206',
      title: 'Coluna desconhecida',
      category: 'SCHEMA',
      cause: 'Uma coluna citada em SELECT, WHERE, ORDER BY ou INSERT não existe nas tabelas referenciadas.',
      suggestions: [
        'Verifique o alias da tabela (ex.: c.NOME) e se a coluna foi renomeada recentemente.',
        'Em JOINs com colunas de mesmo nome, qualifique sempre com o alias da tabela.',
      ],
    },
  },
  {
    match: /335544665|-803|violation of PRIMARY or UNIQUE KEY/i,
    diagnosis: {
      code: 'ISC 335544665 / SQL -803',
      title: 'Violação de Chave Primária (PK) ou Índice Único (UNIQUE)',
      category: 'CONSTRAINT',
      cause: 'Já existe um registro na tabela com o mesmo valor na coluna de chave primária ou restrição UNIQUE.',
      suggestions: [
        'Use NEXT VALUE FOR <SEQUENCE> ou um campo IDENTITY em vez de reutilizar IDs manuais.',
        'Considere UPDATE OR INSERT INTO ou MERGE INTO quando quiser atualizar caso o registro já exista.',
      ],
    },
  },
  {
    match: /335544466|-530|violation of FOREIGN KEY/i,
    diagnosis: {
      code: 'ISC 335544466 / SQL -530',
      title: 'Violação de Chave Estrangeira (FOREIGN KEY)',
      category: 'CONSTRAINT',
      cause: 'Tentativa de inserir/atualizar referência para um registro pai inexistente, ou excluir um registro pai que ainda possui filhos.',
      suggestions: [
        'Ao inserir: garanta que o ID pai já exista e esteja confirmado (COMMIT) na tabela referenciada.',
        'Ao excluir: remova ou desassocie primeiro os registros dependentes, ou configure ON DELETE CASCADE/SET NULL se apropriado.',
      ],
    },
  },
  {
    match: /335544347|-625|validation error for column/i,
    diagnosis: {
      code: 'ISC 335544347 / SQL -625',
      title: 'Erro de validação (NOT NULL ou CHECK constraint)',
      category: 'CONSTRAINT',
      cause: 'Um campo obrigatório (NOT NULL) recebeu valor NULL ou violou uma regra CHECK da tabela/domínio.',
      suggestions: [
        'Preencha todas as colunas NOT NULL que não possuem valor DEFAULT ou trigger BEFORE INSERT.',
        'Verifique as constraints CHECK da tabela na aba Constraints.',
      ],
    },
  },
  {
    match: /335544345|335544336|-913|lock conflict|deadlock|update conflicts with concurrent update/i,
    diagnosis: {
      code: 'ISC 335544336 / 335544345 (Lock Conflict / Deadlock)',
      title: 'Conflito de Lock / Deadlock',
      category: 'LOCK',
      cause: 'Outra transação ativa está modificando ou bloqueando o mesmo registro simultaneamente.',
      suggestions: [
        'Abra a aba Performance / DBA (MON$) para identificar transações abertas há muito tempo (OAT travado).',
        'Execute COMMIT ou ROLLBACK nas abas SQL que estejam com transação pendente.',
        'Avalie usar isolamento READ COMMITTED WAIT com lock timeout curto em operações concorrentes.',
      ],
    },
  },
  {
    match: /335544321|-802|arithmetic exception|numeric overflow|string truncation/i,
    diagnosis: {
      code: 'ISC 335544321 / SQL -802',
      title: 'Estouro numérico ou truncamento de string (String Truncation)',
      category: 'DATA',
      cause: 'O texto excede o tamanho máximo do VARCHAR/CHAR, ou um cálculo ultrapassou o limite do tipo numérico (ou divisão por zero).',
      suggestions: [
        'Confira o comprimento do texto inserido versus o VARCHAR(N) da coluna (atenção a caracteres acentuados em UTF8).',
        'Em divisões, proteja o denominador com NULLIF(divisor, 0) e faça CAST(... AS NUMERIC(18,4)) quando necessário.',
      ],
    },
  },
  {
    match: /335544334|-413|conversion error from string/i,
    diagnosis: {
      code: 'ISC 335544334 / SQL -413',
      title: 'Erro de conversão de tipo (Conversion Error)',
      category: 'DATA',
      cause: 'O Firebird não conseguiu converter um literal texto para DATE, TIMESTAMP, INTEGER ou NUMERIC.',
      suggestions: [
        'Para datas use formato ISO padrão YYYY-MM-DD (ex.: DATE \'2026-12-14\') e ponto decimal (222.80) em números.',
        'Verifique se há espaços ou letras ocultas na coluna antes de aplicar CAST.',
      ],
    },
  },
  {
    match: /335544472|your user name and password are not defined|login|auth/i,
    diagnosis: {
      code: 'ISC 335544472',
      title: 'Falha de autenticação (Usuário/Senha ou Plugin)',
      category: 'AUTH',
      cause: 'Usuário/senha inválidos ou incompatibilidade entre plugin de autenticação (Srp256 vs Legacy_Auth) e WireCrypt.',
      suggestions: [
        'Confira usuário, senha e Role nas Propriedades da Conexão.',
        'Em Firebird 3/4/5, verifique AuthServer e WireCrypt no firebird.conf do servidor.',
      ],
    },
  },
  {
    match: /335544352|-551|no permission for/i,
    diagnosis: {
      code: 'ISC 335544352 / SQL -551',
      title: 'Sem permissão (GRANT necessário)',
      category: 'AUTH',
      cause: 'O usuário ou Role conectado não tem privilégio (SELECT, INSERT, UPDATE, DELETE, EXECUTE) no objeto.',
      suggestions: [
        'Conceda acesso com GRANT SELECT, INSERT, UPDATE, DELETE ON <TABELA> TO <USUARIO_OU_ROLE>;.',
        'Se a permissão foi concedida a uma Role, informe a Role na conexão.',
      ],
    },
  },
  {
    match: /335544344|I\/O error during|cannot open|file not found/i,
    diagnosis: {
      code: 'ISC 335544344',
      title: 'Erro de I/O ao acessar arquivo do banco (.FDB)',
      category: 'SYSTEM',
      cause: 'O servidor Firebird não encontrou o arquivo .FDB no caminho informado ou não tem permissão de leitura/gravação.',
      suggestions: [
        'Lembre-se: o caminho do .FDB deve ser o caminho local NO SERVIDOR Firebird (ou um alias do databases.conf).',
        'Verifique se o serviço do Firebird possui permissão NTFS na pasta do banco.',
      ],
    },
  },
  {
    match: /335544721|unable to complete network request|ECONNREFUSED|ETIMEDOUT/i,
    diagnosis: {
      code: 'ISC 335544721',
      title: 'Falha de conexão de rede com o servidor Firebird',
      category: 'SYSTEM',
      cause: 'Não foi possível alcançar o host/porta TCP (padrão 3050) do servidor Firebird.',
      suggestions: [
        'Verifique se o serviço Firebird Server está iniciado no servidor destino.',
        'Confirme firewall na porta 3050 e endereço IP/hostname configurado.',
      ],
    },
  },
  {
    match: /335544652|-811|multiple rows in singleton select/i,
    diagnosis: {
      code: 'ISC 335544652 / SQL -811',
      title: 'Mais de uma linha retornada em SELECT singleton',
      category: 'DATA',
      cause: 'Um SELECT ... INTO :var ou subconsulta escalar retornou 2 ou mais registros.',
      suggestions: [
        'Adicione FIRST 1 / ROWS 1 ou torne o filtro WHERE único (chave primária).',
        'Se precisar iterar vários registros em PSQL, use FOR SELECT ... INTO ... DO BEGIN ... END.',
      ],
    },
  },
  {
    match: /335544351|-607|unsuccessful metadata update|object .* is in use/i,
    diagnosis: {
      code: 'ISC 335544351 / SQL -607',
      title: 'Objeto em uso ou falha de atualização de metadados (DDL)',
      category: 'SCHEMA',
      cause: 'A alteração DDL falhou porque existem dependências ativas ou outras conexões usando o objeto.',
      suggestions: [
        'Consulte a aba Dependências (RDB$DEPENDENCIES) antes de dropar ou alterar a coluna/tabela.',
        'Feche transações abertas em outras sessões (aba MON$) antes de aplicar o DDL.',
      ],
    },
  },
];

/**
 * Matches a Firebird error message / ISC code / SQLSTATE against the built-in offline diagnostic catalog (#73).
 */
export function diagnoseFirebirdError(
  errorText?: string,
  iscErrorCode?: string,
  sqlState?: string
): FirebirdErrorDiagnosis | null {
  const combined = `${errorText || ''} ${iscErrorCode || ''} ${sqlState || ''}`.trim();
  if (!combined) return null;
  for (const rule of CATALOG) {
    if (rule.match.test(combined)) {
      return rule.diagnosis;
    }
  }
  return null;
}
