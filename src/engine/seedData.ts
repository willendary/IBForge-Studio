import { FirebirdDatabase } from './types';

export function createInitialDatabases(): FirebirdDatabase[] {
  const prodDb: FirebirdDatabase = {
    id: 'db-prod',
    alias: 'ERP_PRODUCAO.FDB',
    environment: 'PRODUCAO',
    server: 'localhost',
    port: 3050,
    filePath: 'C:\\Firebird\\Dados\\ERP_PRODUCAO.FDB',
    fbClientPath: 'C:\\Program Files\\Firebird\\Firebird_5_0\\fbclient.dll',
    wireCrypt: 'Required',
    sshTunnel: { enabled: false, host: '10.0.10.25', port: 22, user: 'firebird' },
    nbackupState: 'NORMAL',
    nbackupLevel: 0,
    replicationMode: 'ASYNC',
    replicationJournalSeq: 412,
    charset: 'UTF8',
    dialect: 3,
    pageSize: 16384,
    odsVersion: '13.1',
    serverVersion: 'Firebird 5.0.1 (WI-V5.0.1.1469)',
    username: 'SYSDBA',
    role: 'RDB$ADMIN',
    connected: true,
    createdAt: '2026-01-12 08:30:00',
    sweepInterval: 20000,
    pageBuffers: 2048,
    oldestTransaction: 14820,
    oldestActive: 14835,
    nextTransaction: 14842,
    domains: [
      {
        name: 'DM_ID',
        dataType: 'INTEGER',
        notNull: true,
        description: 'Identificador numérico sequencial padrão',
      },
      {
        name: 'DM_NOME',
        dataType: 'VARCHAR(120)',
        notNull: true,
        charset: 'UTF8',
        collation: 'UNICODE_CI_AI',
        description: 'Nome ou razão social com busca case-insensitive',
      },
      {
        name: 'DM_EMAIL',
        dataType: 'VARCHAR(160)',
        notNull: false,
        charset: 'UTF8',
        checkConstraint: "VALUE CONTAINING '@'",
        description: 'Endereço de e-mail validado',
      },
      {
        name: 'DM_VALOR',
        dataType: 'NUMERIC(15,2)',
        notNull: true,
        defaultValue: '0.00',
        checkConstraint: 'VALUE >= 0',
        description: 'Valor monetário em BRL',
      },
      {
        name: 'DM_ATIVO',
        dataType: 'CHAR(1)',
        notNull: true,
        defaultValue: "'S'",
        checkConstraint: "VALUE IN ('S', 'N')",
        description: 'Indicador booleano Firebird (S/N)',
      },
      {
        name: 'DM_DATAHORA',
        dataType: 'TIMESTAMP',
        notNull: true,
        defaultValue: 'CURRENT_TIMESTAMP',
        description: 'Carimbo de data e hora do servidor',
      },
      {
        name: 'DM_OBS',
        dataType: 'BLOB SUB_TYPE TEXT',
        notNull: false,
        charset: 'UTF8',
        description: 'Observações extensas em BLOB textual',
      },
    ],
    generators: [
      { name: 'GEN_CLIENTES_ID', value: 6, increment: 1, description: 'Sequência da tabela CLIENTES' },
      { name: 'GEN_CATEGORIAS_ID', value: 4, increment: 1, description: 'Sequência da tabela CATEGORIAS' },
      { name: 'GEN_PRODUTOS_ID', value: 8, increment: 1, description: 'Sequência da tabela PRODUTOS' },
      { name: 'GEN_PEDIDOS_ID', value: 1007, increment: 1, description: 'Sequência da tabela PEDIDOS' },
      { name: 'GEN_ITENS_PEDIDO_ID', value: 14, increment: 1, description: 'Sequência da tabela ITENS_PEDIDO' },
      { name: 'GEN_AUDITORIA_ID', value: 5, increment: 1, description: 'Sequência de log de auditoria' },
    ],
    tables: [
      {
        name: 'CATEGORIAS',
        description: 'Cadastro de categorias fiscais e comerciais de produtos',
        columns: [
          { name: 'ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
          { name: 'NOME', domain: 'DM_NOME', dataType: 'VARCHAR(120)', notNull: true },
          { name: 'MARGEM_PADRAO', dataType: 'NUMERIC(5,2)', notNull: true, defaultValue: '25.00' },
          { name: 'ATIVO', domain: 'DM_ATIVO', dataType: 'CHAR(1)', notNull: true, defaultValue: "'S'" },
        ],
        constraints: [
          { name: 'PK_CATEGORIAS', type: 'PRIMARY KEY', columns: ['ID'] },
          { name: 'UQ_CATEGORIAS_NOME', type: 'UNIQUE', columns: ['NOME'] },
        ],
        indices: [
          { name: 'PK_CATEGORIAS', tableName: 'CATEGORIAS', columns: ['ID'], unique: true, descending: false, active: true, selectivity: 0.25 },
          { name: 'UQ_CATEGORIAS_NOME', tableName: 'CATEGORIAS', columns: ['NOME'], unique: true, descending: false, active: true, selectivity: 0.25 },
        ],
        rows: [
          { ID: 1, NOME: 'Servidores & Hardware', MARGEM_PADRAO: 22.5, ATIVO: 'S' },
          { ID: 2, NOME: 'Licenciamento Corporativo', MARGEM_PADRAO: 45.0, ATIVO: 'S' },
          { ID: 3, NOME: 'Redes & Segurança', MARGEM_PADRAO: 30.0, ATIVO: 'S' },
          { ID: 4, NOME: 'Serviços Especializados', MARGEM_PADRAO: 55.0, ATIVO: 'S' },
        ],
      },
      {
        name: 'CLIENTES',
        description: 'Carteira de clientes corporativos ativos e inativos',
        columns: [
          { name: 'ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
          { name: 'NOME', domain: 'DM_NOME', dataType: 'VARCHAR(120)', notNull: true },
          { name: 'CNPJ', dataType: 'VARCHAR(18)', notNull: true },
          { name: 'EMAIL', domain: 'DM_EMAIL', dataType: 'VARCHAR(160)', notNull: false },
          { name: 'CIDADE', dataType: 'VARCHAR(60)', notNull: true },
          { name: 'UF', dataType: 'CHAR(2)', notNull: true },
          { name: 'LIMITE_CREDITO', domain: 'DM_VALOR', dataType: 'NUMERIC(15,2)', notNull: true, defaultValue: '5000.00' },
          { name: 'ATIVO', domain: 'DM_ATIVO', dataType: 'CHAR(1)', notNull: true, defaultValue: "'S'" },
          { name: 'OBSERVACOES', domain: 'DM_OBS', dataType: 'BLOB SUB_TYPE TEXT', notNull: false },
          { name: 'CRIADO_EM', domain: 'DM_DATAHORA', dataType: 'TIMESTAMP', notNull: true, defaultValue: 'CURRENT_TIMESTAMP' },
        ],
        constraints: [
          { name: 'PK_CLIENTES', type: 'PRIMARY KEY', columns: ['ID'] },
          { name: 'UQ_CLIENTES_CNPJ', type: 'UNIQUE', columns: ['CNPJ'] },
          { name: 'CHK_CLIENTES_LIMITE', type: 'CHECK', columns: ['LIMITE_CREDITO'], checkExpression: 'LIMITE_CREDITO >= 0' },
        ],
        indices: [
          { name: 'PK_CLIENTES', tableName: 'CLIENTES', columns: ['ID'], unique: true, descending: false, active: true, selectivity: 0.1667 },
          { name: 'UQ_CLIENTES_CNPJ', tableName: 'CLIENTES', columns: ['CNPJ'], unique: true, descending: false, active: true, selectivity: 0.1667 },
          { name: 'IDX_CLIENTES_UF_CIDADE', tableName: 'CLIENTES', columns: ['UF', 'CIDADE'], unique: false, descending: false, active: true, selectivity: 0.2 },
          { name: 'IDX_CLIENTES_NOME', tableName: 'CLIENTES', columns: ['NOME'], unique: false, descending: false, active: true, selectivity: 0.1667 },
        ],
        rows: [
          {
            ID: 1,
            NOME: 'Metalúrgica Araucária Ltda',
            CNPJ: '12.345.678/0001-90',
            EMAIL: 'compras@araucaria.ind.br',
            CIDADE: 'Curitiba',
            UF: 'PR',
            LIMITE_CREDITO: 85000.0,
            ATIVO: 'S',
            OBSERVACOES: 'Contrato SLA Ouro ativo.\nFaturamento 30/60 dias via boleto bancário.\nContato técnico: Eng. Marcos Ribeiro.',
            CRIADO_EM: '2025-11-10 09:15:00',
          },
          {
            ID: 2,
            NOME: 'Distribuidora Horizonte S/A',
            CNPJ: '23.456.789/0001-01',
            EMAIL: 'ti@horizonte.com.br',
            CIDADE: 'São Paulo',
            UF: 'SP',
            LIMITE_CREDITO: 140000.0,
            ATIVO: 'S',
            OBSERVACOES: 'Migração Firebird 3.0 -> 5.0 concluída em Janeiro/2026.\nPrioridade máxima de atendimento.',
            CRIADO_EM: '2025-11-18 14:22:00',
          },
          {
            ID: 3,
            NOME: 'Clínica Vida Plena Diagnósticos',
            CNPJ: '34.567.890/0001-12',
            EMAIL: 'financeiro@vidaplena.med.br',
            CIDADE: 'Belo Horizonte',
            UF: 'MG',
            LIMITE_CREDITO: 42000.0,
            ATIVO: 'S',
            OBSERVACOES: 'Exige nota fiscal emitida até o dia 25 de cada mês.',
            CRIADO_EM: '2025-12-03 11:05:00',
          },
          {
            ID: 4,
            NOME: 'AgroTech Cerrado Comércio',
            CNPJ: '45.678.901/0001-23',
            EMAIL: 'erp@agrotechcerrado.com.br',
            CIDADE: 'Goiânia',
            UF: 'GO',
            LIMITE_CREDITO: 95000.0,
            ATIVO: 'S',
            OBSERVACOES: 'Replicação assíncrona entre matriz e 4 filiais.',
            CRIADO_EM: '2026-01-09 16:40:00',
          },
          {
            ID: 5,
            NOME: 'Transportadora Atlântico Sul',
            CNPJ: '56.789.012/0001-34',
            EMAIL: 'operacoes@atlanticosul.log.br',
            CIDADE: 'Joinville',
            UF: 'SC',
            LIMITE_CREDITO: 60000.0,
            ATIVO: 'S',
            OBSERVACOES: 'Integração CTE/MDF-e direta no ERP.',
            CRIADO_EM: '2026-01-22 10:12:00',
          },
          {
            ID: 6,
            NOME: 'Comercial Norte Ferragens',
            CNPJ: '67.890.123/0001-45',
            EMAIL: 'contato@norteferragens.com.br',
            CIDADE: 'Recife',
            UF: 'PE',
            LIMITE_CREDITO: 18000.0,
            ATIVO: 'N',
            OBSERVACOES: 'Cadastro suspenso temporariamente aguardando atualização cadastral.',
            CRIADO_EM: '2025-08-14 08:50:00',
          },
        ],
      },
      {
        name: 'PRODUTOS',
        description: 'Catálogo de itens comercializados e controle de estoque',
        columns: [
          { name: 'ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
          { name: 'CODIGO', dataType: 'VARCHAR(20)', notNull: true },
          { name: 'DESCRICAO', domain: 'DM_NOME', dataType: 'VARCHAR(120)', notNull: true },
          { name: 'CATEGORIA_ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true },
          { name: 'PRECO_UNITARIO', domain: 'DM_VALOR', dataType: 'NUMERIC(15,2)', notNull: true },
          { name: 'ESTOQUE', dataType: 'INTEGER', notNull: true, defaultValue: '0' },
          { name: 'ATIVO', domain: 'DM_ATIVO', dataType: 'CHAR(1)', notNull: true, defaultValue: "'S'" },
        ],
        constraints: [
          { name: 'PK_PRODUTOS', type: 'PRIMARY KEY', columns: ['ID'] },
          { name: 'UQ_PRODUTOS_CODIGO', type: 'UNIQUE', columns: ['CODIGO'] },
          {
            name: 'FK_PRODUTOS_CATEGORIA',
            type: 'FOREIGN KEY',
            columns: ['CATEGORIA_ID'],
            refTable: 'CATEGORIAS',
            refColumns: ['ID'],
            onUpdate: 'CASCADE',
            onDelete: 'NO ACTION',
          },
        ],
        indices: [
          { name: 'PK_PRODUTOS', tableName: 'PRODUTOS', columns: ['ID'], unique: true, descending: false, active: true, selectivity: 0.125 },
          { name: 'FK_PRODUTOS_CATEGORIA', tableName: 'PRODUTOS', columns: ['CATEGORIA_ID'], unique: false, descending: false, active: true, selectivity: 0.25 },
          { name: 'IDX_PRODUTOS_PRECO', tableName: 'PRODUTOS', columns: ['PRECO_UNITARIO'], unique: false, descending: true, active: true, selectivity: 0.125 },
        ],
        rows: [
          { ID: 1, CODIGO: 'SRV-R750', DESCRICAO: 'Servidor Rack 2U Xeon Dual 128GB NVMe', CATEGORIA_ID: 1, PRECO_UNITARIO: 28900.0, ESTOQUE: 6, ATIVO: 'S' },
          { ID: 2, CODIGO: 'STO-NAS12', DESCRICAO: 'Storage NAS Enterprise 12 Baias RAID-10', CATEGORIA_ID: 1, PRECO_UNITARIO: 16450.0, ESTOQUE: 9, ATIVO: 'S' },
          { ID: 3, CODIGO: 'LIC-FB5-ENT', DESCRICAO: 'Suporte Enterprise Firebird 5.0 Anual', CATEGORIA_ID: 2, PRECO_UNITARIO: 7800.0, ESTOQUE: 99, ATIVO: 'S' },
          { ID: 4, CODIGO: 'LIC-ERP-MOD', DESCRICAO: 'Módulo Fiscal SPED & NF-e Corporativo', CATEGORIA_ID: 2, PRECO_UNITARIO: 4200.0, ESTOQUE: 99, ATIVO: 'S' },
          { ID: 5, CODIGO: 'NET-FW400', DESCRICAO: 'Appliance Firewall UTM 10Gbps Redundante', CATEGORIA_ID: 3, PRECO_UNITARIO: 11200.0, ESTOQUE: 11, ATIVO: 'S' },
          { ID: 6, CODIGO: 'NET-SW48', DESCRICAO: 'Switch Gerenciável L3 48 Portas PoE+', CATEGORIA_ID: 3, PRECO_UNITARIO: 5690.0, ESTOQUE: 14, ATIVO: 'S' },
          { ID: 7, CODIGO: 'SVC-TUNING', DESCRICAO: 'Consultoria Tuning & Otimização SQL (20h)', CATEGORIA_ID: 4, PRECO_UNITARIO: 6400.0, ESTOQUE: 50, ATIVO: 'S' },
          { ID: 8, CODIGO: 'SVC-BACKUP', DESCRICAO: 'Implantação Disaster Recovery & Replicação', CATEGORIA_ID: 4, PRECO_UNITARIO: 8900.0, ESTOQUE: 30, ATIVO: 'S' },
        ],
      },
      {
        name: 'PEDIDOS',
        description: 'Cabeçalho dos pedidos de venda faturados e em aberto',
        columns: [
          { name: 'ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
          { name: 'CLIENTE_ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true },
          { name: 'DATA_PEDIDO', dataType: 'DATE', notNull: true },
          { name: 'STATUS', dataType: 'VARCHAR(20)', notNull: true, defaultValue: "'ABERTO'" },
          { name: 'VALOR_TOTAL', domain: 'DM_VALOR', dataType: 'NUMERIC(15,2)', notNull: true, defaultValue: '0.00' },
          { name: 'VENDEDOR', dataType: 'VARCHAR(60)', notNull: true },
          { name: 'OBSERVACAO', domain: 'DM_OBS', dataType: 'BLOB SUB_TYPE TEXT', notNull: false },
        ],
        constraints: [
          { name: 'PK_PEDIDOS', type: 'PRIMARY KEY', columns: ['ID'] },
          {
            name: 'FK_PEDIDOS_CLIENTE',
            type: 'FOREIGN KEY',
            columns: ['CLIENTE_ID'],
            refTable: 'CLIENTES',
            refColumns: ['ID'],
            onUpdate: 'CASCADE',
            onDelete: 'NO ACTION',
          },
          {
            name: 'CHK_PEDIDOS_STATUS',
            type: 'CHECK',
            columns: ['STATUS'],
            checkExpression: "STATUS IN ('ABERTO', 'FATURADO', 'ENTREGUE', 'CANCELADO')",
          },
        ],
        indices: [
          { name: 'PK_PEDIDOS', tableName: 'PEDIDOS', columns: ['ID'], unique: true, descending: false, active: true, selectivity: 0.1429 },
          { name: 'FK_PEDIDOS_CLIENTE', tableName: 'PEDIDOS', columns: ['CLIENTE_ID'], unique: false, descending: false, active: true, selectivity: 0.2 },
          { name: 'IDX_PEDIDOS_DATA', tableName: 'PEDIDOS', columns: ['DATA_PEDIDO'], unique: false, descending: true, active: true, selectivity: 0.1667 },
          { name: 'IDX_PEDIDOS_STATUS', tableName: 'PEDIDOS', columns: ['STATUS'], unique: false, descending: false, active: true, selectivity: 0.3333 },
        ],
        rows: [
          { ID: 1001, CLIENTE_ID: 1, DATA_PEDIDO: '2026-02-04', STATUS: 'ENTREGUE', VALOR_TOTAL: 36700.0, VENDEDOR: 'Ana Paula Costa', OBSERVACAO: 'Entrega agendada na doca 2.' },
          { ID: 1002, CLIENTE_ID: 2, DATA_PEDIDO: '2026-02-11', STATUS: 'FATURADO', VALOR_TOTAL: 45350.0, VENDEDOR: 'Carlos Eduardo', OBSERVACAO: 'Projeto expansão datacenter SP.' },
          { ID: 1003, CLIENTE_ID: 3, DATA_PEDIDO: '2026-02-19', STATUS: 'ENTREGUE', VALOR_TOTAL: 15400.0, VENDEDOR: 'Ana Paula Costa', OBSERVACAO: 'Instalação remota validada.' },
          { ID: 1004, CLIENTE_ID: 4, DATA_PEDIDO: '2026-03-02', STATUS: 'FATURADO', VALOR_TOTAL: 32590.0, VENDEDOR: 'Roberto Silva', OBSERVACAO: 'Envio aéreo expresso.' },
          { ID: 1005, CLIENTE_ID: 2, DATA_PEDIDO: '2026-03-14', STATUS: 'ABERTO', VALOR_TOTAL: 20100.0, VENDEDOR: 'Carlos Eduardo', OBSERVACAO: 'Aguardando aprovação final do comitê.' },
          { ID: 1006, CLIENTE_ID: 5, DATA_PEDIDO: '2026-03-21', STATUS: 'ABERTO', VALOR_TOTAL: 12090.0, VENDEDOR: 'Roberto Silva', OBSERVACAO: 'Renovação anual de licenças e switch.' },
          { ID: 1007, CLIENTE_ID: 1, DATA_PEDIDO: '2026-03-28', STATUS: 'CANCELADO', VALOR_TOTAL: 6400.0, VENDEDOR: 'Ana Paula Costa', OBSERVACAO: 'Cancelado a pedido do cliente — reagendado para Q2.' },
        ],
      },
      {
        name: 'ITENS_PEDIDO',
        description: 'Itens detalhados vinculados a cada pedido de venda',
        columns: [
          { name: 'ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
          { name: 'PEDIDO_ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true },
          { name: 'PRODUTO_ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true },
          { name: 'QUANTIDADE', dataType: 'INTEGER', notNull: true, defaultValue: '1' },
          { name: 'PRECO_UNITARIO', domain: 'DM_VALOR', dataType: 'NUMERIC(15,2)', notNull: true },
          { name: 'SUBTOTAL', domain: 'DM_VALOR', dataType: 'NUMERIC(15,2)', notNull: true },
        ],
        constraints: [
          { name: 'PK_ITENS_PEDIDO', type: 'PRIMARY KEY', columns: ['ID'] },
          {
            name: 'FK_ITENS_PEDIDO',
            type: 'FOREIGN KEY',
            columns: ['PEDIDO_ID'],
            refTable: 'PEDIDOS',
            refColumns: ['ID'],
            onUpdate: 'CASCADE',
            onDelete: 'CASCADE',
          },
          {
            name: 'FK_ITENS_PRODUTO',
            type: 'FOREIGN KEY',
            columns: ['PRODUTO_ID'],
            refTable: 'PRODUTOS',
            refColumns: ['ID'],
            onUpdate: 'CASCADE',
            onDelete: 'NO ACTION',
          },
        ],
        indices: [
          { name: 'PK_ITENS_PEDIDO', tableName: 'ITENS_PEDIDO', columns: ['ID'], unique: true, descending: false, active: true, selectivity: 0.0833 },
          { name: 'FK_ITENS_PEDIDO', tableName: 'ITENS_PEDIDO', columns: ['PEDIDO_ID'], unique: false, descending: false, active: true, selectivity: 0.1429 },
          { name: 'FK_ITENS_PRODUTO', tableName: 'ITENS_PEDIDO', columns: ['PRODUTO_ID'], unique: false, descending: false, active: true, selectivity: 0.1667 },
        ],
        rows: [
          { ID: 1, PEDIDO_ID: 1001, PRODUTO_ID: 1, QUANTIDADE: 1, PRECO_UNITARIO: 28900.0, SUBTOTAL: 28900.0 },
          { ID: 2, PEDIDO_ID: 1001, PRODUTO_ID: 3, QUANTIDADE: 1, PRECO_UNITARIO: 7800.0, SUBTOTAL: 7800.0 },
          { ID: 3, PEDIDO_ID: 1002, PRODUTO_ID: 1, QUANTIDADE: 1, PRECO_UNITARIO: 28900.0, SUBTOTAL: 28900.0 },
          { ID: 4, PEDIDO_ID: 1002, PRODUTO_ID: 2, QUANTIDADE: 1, PRECO_UNITARIO: 16450.0, SUBTOTAL: 16450.0 },
          { ID: 5, PEDIDO_ID: 1003, PRODUTO_ID: 5, QUANTIDADE: 1, PRECO_UNITARIO: 11200.0, SUBTOTAL: 11200.0 },
          { ID: 6, PEDIDO_ID: 1003, PRODUTO_ID: 4, QUANTIDADE: 1, PRECO_UNITARIO: 4200.0, SUBTOTAL: 4200.0 },
          { ID: 7, PEDIDO_ID: 1004, PRODUTO_ID: 2, QUANTIDADE: 1, PRECO_UNITARIO: 16450.0, SUBTOTAL: 16450.0 },
          { ID: 8, PEDIDO_ID: 1004, PRODUTO_ID: 6, QUANTIDADE: 1, PRECO_UNITARIO: 5690.0, SUBTOTAL: 5690.0 },
          { ID: 9, PEDIDO_ID: 1004, PRODUTO_ID: 8, QUANTIDADE: 1, PRECO_UNITARIO: 8900.0, SUBTOTAL: 8900.0 },
          { ID: 10, PEDIDO_ID: 1005, PRODUTO_ID: 5, QUANTIDADE: 1, PRECO_UNITARIO: 11200.0, SUBTOTAL: 11200.0 },
          { ID: 11, PEDIDO_ID: 1005, PRODUTO_ID: 8, QUANTIDADE: 1, PRECO_UNITARIO: 8900.0, SUBTOTAL: 8900.0 },
          { ID: 12, PEDIDO_ID: 1006, PRODUTO_ID: 6, QUANTIDADE: 1, PRECO_UNITARIO: 5690.0, SUBTOTAL: 5690.0 },
          { ID: 13, PEDIDO_ID: 1006, PRODUTO_ID: 7, QUANTIDADE: 1, PRECO_UNITARIO: 6400.0, SUBTOTAL: 6400.0 },
          { ID: 14, PEDIDO_ID: 1007, PRODUTO_ID: 7, QUANTIDADE: 1, PRECO_UNITARIO: 6400.0, SUBTOTAL: 6400.0 },
        ],
      },
      {
        name: 'AUDITORIA_LOG',
        description: 'Trilha de auditoria gravada automaticamente por triggers PSQL',
        columns: [
          { name: 'ID', domain: 'DM_ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
          { name: 'TABELA', dataType: 'VARCHAR(40)', notNull: true },
          { name: 'OPERACAO', dataType: 'VARCHAR(12)', notNull: true },
          { name: 'CHAVE_REGISTRO', dataType: 'VARCHAR(40)', notNull: true },
          { name: 'USUARIO', dataType: 'VARCHAR(31)', notNull: true },
          { name: 'DATA_EVENTO', domain: 'DM_DATAHORA', dataType: 'TIMESTAMP', notNull: true },
          { name: 'DETALHES', dataType: 'VARCHAR(255)', notNull: false },
        ],
        constraints: [{ name: 'PK_AUDITORIA_LOG', type: 'PRIMARY KEY', columns: ['ID'] }],
        indices: [
          { name: 'PK_AUDITORIA_LOG', tableName: 'AUDITORIA_LOG', columns: ['ID'], unique: true, descending: false, active: true, selectivity: 0.2 },
          { name: 'IDX_AUDITORIA_TABELA', tableName: 'AUDITORIA_LOG', columns: ['TABELA', 'DATA_EVENTO'], unique: false, descending: true, active: true, selectivity: 0.25 },
        ],
        rows: [
          { ID: 1, TABELA: 'CLIENTES', OPERACAO: 'INSERT', CHAVE_REGISTRO: '1', USUARIO: 'SYSDBA', DATA_EVENTO: '2026-02-01 09:00:00', DETALHES: 'Inclusão inicial da carteira ativa' },
          { ID: 2, TABELA: 'PEDIDOS', OPERACAO: 'INSERT', CHAVE_REGISTRO: '1001', USUARIO: 'APP_VENDAS', DATA_EVENTO: '2026-02-04 10:15:00', DETALHES: 'Pedido #1001 gerado via ERP' },
          { ID: 3, TABELA: 'PEDIDOS', OPERACAO: 'UPDATE', CHAVE_REGISTRO: '1002', USUARIO: 'FINANCEIRO', DATA_EVENTO: '2026-02-12 16:42:00', DETALHES: 'Status alterado ABERTO -> FATURADO' },
          { ID: 4, TABELA: 'PRODUTOS', OPERACAO: 'UPDATE', CHAVE_REGISTRO: '1', USUARIO: 'SYSDBA', DATA_EVENTO: '2026-03-01 08:20:00', DETALHES: 'Ajuste de estoque após inventário' },
          { ID: 5, TABELA: 'PEDIDOS', OPERACAO: 'UPDATE', CHAVE_REGISTRO: '1007', USUARIO: 'APP_VENDAS', DATA_EVENTO: '2026-03-28 17:10:00', DETALHES: 'Pedido #1007 cancelado' },
        ],
      },
    ],
    views: [
      {
        name: 'VW_VENDAS_POR_CLIENTE',
        description: 'Consolidado de pedidos e faturamento por cliente ativo',
        columns: ['CLIENTE_ID', 'NOME', 'UF', 'QTD_PEDIDOS', 'TOTAL_COMPRADO'],
        sql: `SELECT
  c.ID AS CLIENTE_ID,
  c.NOME,
  c.UF,
  COUNT(p.ID) AS QTD_PEDIDOS,
  SUM(p.VALOR_TOTAL) AS TOTAL_COMPRADO
FROM CLIENTES c
LEFT JOIN PEDIDOS p ON p.CLIENTE_ID = c.ID
WHERE c.ATIVO = 'S'
GROUP BY c.ID, c.NOME, c.UF
ORDER BY TOTAL_COMPRADO DESC`,
      },
      {
        name: 'VW_ESTOQUE_CATALOGO',
        description: 'Catálogo de produtos enriquecido com nome da categoria',
        columns: ['ID', 'CODIGO', 'DESCRICAO', 'CATEGORIA', 'PRECO_UNITARIO', 'ESTOQUE'],
        sql: `SELECT
  p.ID,
  p.CODIGO,
  p.DESCRICAO,
  cat.NOME AS CATEGORIA,
  p.PRECO_UNITARIO,
  p.ESTOQUE
FROM PRODUTOS p
INNER JOIN CATEGORIAS cat ON cat.ID = p.CATEGORIA_ID
WHERE p.ATIVO = 'S'
ORDER BY cat.NOME, p.DESCRICAO`,
      },
    ],
    procedures: [
      {
        name: 'SP_RESUMO_CLIENTE',
        description: 'Retorna resumo financeiro e quantidade de pedidos de um cliente (Selectable Procedure)',
        params: [
          { name: 'P_CLIENTE_ID', dataType: 'INTEGER', direction: 'IN', defaultValue: '2' },
          { name: 'O_NOME', dataType: 'VARCHAR(120)', direction: 'OUT' },
          { name: 'O_QTD_PEDIDOS', dataType: 'INTEGER', direction: 'OUT' },
          { name: 'O_TOTAL_COMPRAS', dataType: 'NUMERIC(15,2)', direction: 'OUT' },
          { name: 'O_LIMITE_DISPONIVEL', dataType: 'NUMERIC(15,2)', direction: 'OUT' },
        ],
        body: `DECLARE VARIABLE V_LIMITE NUMERIC(15,2);
BEGIN
  O_QTD_PEDIDOS = 0;
  O_TOTAL_COMPRAS = 0;
  SELECT NOME, LIMITE_CREDITO
    FROM CLIENTES
   WHERE ID = :P_CLIENTE_ID
    INTO :O_NOME, :V_LIMITE;

  IF (O_NOME IS NULL) THEN
    EXCEPTION EX_CLIENTE_NAO_ENCONTRADO;

  SELECT COUNT(ID), COALESCE(SUM(VALOR_TOTAL), 0)
    FROM PEDIDOS
   WHERE CLIENTE_ID = :P_CLIENTE_ID
     AND STATUS <> 'CANCELADO'
    INTO :O_QTD_PEDIDOS, :O_TOTAL_COMPRAS;

  O_LIMITE_DISPONIVEL = V_LIMITE - O_TOTAL_COMPRAS;
  SUSPEND;
END`,
      },
      {
        name: 'SP_REAJUSTAR_PRECO_CATEGORIA',
        description: 'Aplica reajuste percentual sobre todos os produtos de uma categoria',
        params: [
          { name: 'P_CATEGORIA_ID', dataType: 'INTEGER', direction: 'IN', defaultValue: '1' },
          { name: 'P_PERCENTUAL', dataType: 'NUMERIC(5,2)', direction: 'IN', defaultValue: '5.00' },
          { name: 'O_ATUALIZADOS', dataType: 'INTEGER', direction: 'OUT' },
        ],
        body: `DECLARE VARIABLE V_FATOR NUMERIC(10,4);
BEGIN
  IF (P_PERCENTUAL <= -50) THEN
    EXCEPTION EX_PERCENTUAL_INVALIDO;

  V_FATOR = 1 + (P_PERCENTUAL / 100);
  SELECT COUNT(ID)
    FROM PRODUTOS
   WHERE CATEGORIA_ID = :P_CATEGORIA_ID
    INTO :O_ATUALIZADOS;

  UPDATE PRODUTOS
     SET PRECO_UNITARIO = PRECO_UNITARIO * :V_FATOR
   WHERE CATEGORIA_ID = :P_CATEGORIA_ID;

  SUSPEND;
END`,
      },
      {
        name: 'SP_TOP_VENDEDORES',
        description: 'Lista o ranking de faturamento por vendedor',
        params: [
          { name: 'O_VENDEDOR', dataType: 'VARCHAR(60)', direction: 'OUT' },
          { name: 'O_PEDIDOS', dataType: 'INTEGER', direction: 'OUT' },
          { name: 'O_FATURAMENTO', dataType: 'NUMERIC(15,2)', direction: 'OUT' },
        ],
        body: `BEGIN
  FOR SELECT VENDEDOR, COUNT(ID), SUM(VALOR_TOTAL)
        FROM PEDIDOS
       WHERE STATUS <> 'CANCELADO'
       GROUP BY VENDEDOR
       ORDER BY SUM(VALOR_TOTAL) DESC
        INTO :O_VENDEDOR, :O_PEDIDOS, :O_FATURAMENTO
  DO
  BEGIN
    SUSPEND;
  END
END`,
      },
    ],
    triggers: [
      {
        name: 'TRG_CLIENTES_BI',
        tableName: 'CLIENTES',
        active: true,
        timing: 'BEFORE',
        events: ['INSERT'],
        position: 0,
        description: 'Preenche automaticamente a chave primária ID via GEN_CLIENTES_ID',
        body: `BEGIN
  IF (NEW.ID IS NULL) THEN
    NEW.ID = GEN_ID(GEN_CLIENTES_ID, 1);
  IF (NEW.CRIADO_EM IS NULL) THEN
    NEW.CRIADO_EM = CURRENT_TIMESTAMP;
END`,
      },
      {
        name: 'TRG_PEDIDOS_BI',
        tableName: 'PEDIDOS',
        active: true,
        timing: 'BEFORE',
        events: ['INSERT'],
        position: 0,
        description: 'Atribui ID automático do pedido usando GEN_PEDIDOS_ID',
        body: `BEGIN
  IF (NEW.ID IS NULL) THEN
    NEW.ID = GEN_ID(GEN_PEDIDOS_ID, 1);
END`,
      },
      {
        name: 'TRG_PEDIDOS_AUDIT_AIU',
        tableName: 'PEDIDOS',
        active: true,
        timing: 'AFTER',
        events: ['INSERT', 'UPDATE'],
        position: 10,
        description: 'Registra inclusões e alterações de pedidos na tabela AUDITORIA_LOG',
        body: `DECLARE VARIABLE V_OP VARCHAR(12);
BEGIN
  IF (INSERTING) THEN
    V_OP = 'INSERT';
  ELSE
    V_OP = 'UPDATE';

  INSERT INTO AUDITORIA_LOG (ID, TABELA, OPERACAO, CHAVE_REGISTRO, USUARIO, DATA_EVENTO, DETALHES)
  VALUES (GEN_ID(GEN_AUDITORIA_ID, 1), 'PEDIDOS', :V_OP, CAST(NEW.ID AS VARCHAR(40)), CURRENT_USER, CURRENT_TIMESTAMP, 'Alteração automática via trigger');
END`,
      },
      {
        name: 'TRG_DB_ON_CONNECT',
        active: true,
        timing: 'ON',
        events: ['CONNECT'],
        position: 0,
        description: 'Database Trigger disparada em novas conexões ao banco Firebird',
        body: `BEGIN
  /* Registra contexto de sessão para auditoria */
  RDB$SET_CONTEXT('USER_SESSION', 'APP_IDE', 'IBForge Studio');
END`,
      },
    ],
    exceptions: [
      {
        name: 'EX_CLIENTE_NAO_ENCONTRADO',
        message: 'Cliente informado não foi localizado na base de dados.',
        description: 'Disparada por SP_RESUMO_CLIENTE quando ID é inexistente',
      },
      {
        name: 'EX_PERCENTUAL_INVALIDO',
        message: 'Percentual de reajuste fora da faixa permitida (> -50%).',
        description: 'Validação de política comercial em SP_REAJUSTAR_PRECO_CATEGORIA',
      },
      {
        name: 'EX_LIMITE_CREDITO_EXCEDIDO',
        message: 'O valor do pedido ultrapassa o limite de crédito aprovado para o cliente.',
        description: 'Proteção de risco financeiro na emissão de pedidos',
      },
    ],
    functions: [
      {
        name: 'FN_CALCULA_MARGEM',
        kind: 'PSQL',
        params: [
          { name: 'P_CUSTO', dataType: 'NUMERIC(15,2)', direction: 'IN' },
          { name: 'P_VENDA', dataType: 'NUMERIC(15,2)', direction: 'IN' },
        ],
        returnType: 'NUMERIC(8,2)',
        body: `BEGIN
  IF (P_VENDA IS NULL OR P_VENDA = 0) THEN
    RETURN 0;
  RETURN ((P_VENDA - P_CUSTO) / P_VENDA) * 100;
END`,
        description: 'Função PSQL Firebird 3+ para cálculo de margem líquida (%)',
      },
      {
        name: 'UDF_REMOVE_ACENTOS',
        kind: 'UDF',
        params: [{ name: 'TEXTO', dataType: 'CSTRING(255)', direction: 'IN' }],
        returnType: 'CSTRING(255)',
        moduleName: 'ib_udf_br',
        entryPoint: 'fn_remove_acentos',
        description: 'Função externa legada (UDF) para normalização ASCII',
      },
    ],
    packages: [
      {
        name: 'PKG_FINANCEIRO',
        description: 'Pacote Firebird 3+ de rotinas de crédito e cobrança',
        header: `CREATE OR ALTER PACKAGE PKG_FINANCEIRO
AS
BEGIN
  PROCEDURE VERIFICAR_CREDITO (P_CLIENTE_ID INTEGER, P_VALOR NUMERIC(15,2))
    RETURNS (APROVADO CHAR(1), SALDO_RESTANTE NUMERIC(15,2));
  FUNCTION CALCULAR_JUROS (P_VALOR NUMERIC(15,2), P_DIAS INTEGER)
    RETURNS NUMERIC(15,2);
END`,
        body: `RECREATE PACKAGE BODY PKG_FINANCEIRO
AS
BEGIN
  PROCEDURE VERIFICAR_CREDITO (P_CLIENTE_ID INTEGER, P_VALOR NUMERIC(15,2))
    RETURNS (APROVADO CHAR(1), SALDO_RESTANTE NUMERIC(15,2))
  AS
    DECLARE VARIABLE V_LIMITE NUMERIC(15,2);
  BEGIN
    SELECT LIMITE_CREDITO FROM CLIENTES WHERE ID = :P_CLIENTE_ID INTO :V_LIMITE;
    SALDO_RESTANTE = COALESCE(V_LIMITE, 0) - COALESCE(P_VALOR, 0);
    IF (SALDO_RESTANTE >= 0) THEN APROVADO = 'S'; ELSE APROVADO = 'N';
    SUSPEND;
  END

  FUNCTION CALCULAR_JUROS (P_VALOR NUMERIC(15,2), P_DIAS INTEGER)
    RETURNS NUMERIC(15,2)
  AS
  BEGIN
    RETURN P_VALOR * (0.00033 * COALESCE(P_DIAS, 0));
  END
END`,
      },
    ],
    roles: [
      { name: 'RDB$ADMIN', owner: 'SYSDBA', description: 'Papel administrativo completo do servidor Firebird' },
      { name: 'ROLE_VENDAS', owner: 'SYSDBA', description: 'Acesso operacional de vendas, clientes e pedidos' },
      { name: 'ROLE_FINANCEIRO', owner: 'SYSDBA', description: 'Consulta e faturamento de pedidos e auditoria' },
      { name: 'ROLE_LEITURA', owner: 'SYSDBA', description: 'Acesso somente leitura para BI e relatórios' },
    ],
    users: [
      { username: 'SYSDBA', firstName: 'Administrador', lastName: 'Firebird', admin: true, active: true, roles: ['RDB$ADMIN'] },
      { username: 'APP_VENDAS', firstName: 'Serviço', lastName: 'Comercial ERP', admin: false, active: true, roles: ['ROLE_VENDAS'] },
      { username: 'FINANCEIRO', firstName: 'Equipe', lastName: 'Controladoria', admin: false, active: true, roles: ['ROLE_FINANCEIRO'] },
      { username: 'AUDITOR_BI', firstName: 'Analista', lastName: 'Auditoria', admin: false, active: true, roles: ['ROLE_LEITURA'] },
    ],
    grants: [
      { id: 'g-1', objectType: 'TABLE', objectName: 'CLIENTES', grantee: 'ROLE_VENDAS', privileges: ['SELECT', 'INSERT', 'UPDATE'], withGrantOption: false },
      { id: 'g-2', objectType: 'TABLE', objectName: 'PEDIDOS', grantee: 'ROLE_VENDAS', privileges: ['SELECT', 'INSERT', 'UPDATE'], withGrantOption: false },
      { id: 'g-3', objectType: 'TABLE', objectName: 'PRODUTOS', grantee: 'ROLE_VENDAS', privileges: ['SELECT'], withGrantOption: false },
      { id: 'g-4', objectType: 'TABLE', objectName: 'PEDIDOS', grantee: 'ROLE_FINANCEIRO', privileges: ['SELECT', 'UPDATE'], withGrantOption: true },
      { id: 'g-5', objectType: 'TABLE', objectName: 'AUDITORIA_LOG', grantee: 'ROLE_FINANCEIRO', privileges: ['SELECT'], withGrantOption: false },
      { id: 'g-6', objectType: 'VIEW', objectName: 'VW_VENDAS_POR_CLIENTE', grantee: 'ROLE_LEITURA', privileges: ['SELECT'], withGrantOption: false },
      { id: 'g-7', objectType: 'PROCEDURE', objectName: 'SP_RESUMO_CLIENTE', grantee: 'ROLE_VENDAS', privileges: ['EXECUTE'], withGrantOption: false },
    ],
    diagramPositions: {
      CLIENTES: { x: 40, y: 40 },
      PEDIDOS: { x: 420, y: 40 },
      ITENS_PEDIDO: { x: 790, y: 40 },
      PRODUTOS: { x: 790, y: 310 },
      CATEGORIAS: { x: 420, y: 340 },
      AUDITORIA_LOG: { x: 40, y: 370 },
    },
  };

  // Clone prodDb to create ERP_HOMOLOGACAO.FDB with intentional schema & data differences
  // so Database Comparer and Table Data Comparer show genuine real-world diffs immediately!
  const stagingDb: FirebirdDatabase = JSON.parse(JSON.stringify(prodDb));
  stagingDb.id = 'db-homolog';
  stagingDb.alias = 'ERP_HOMOLOGACAO.FDB';
  stagingDb.environment = 'HOMOLOGACAO';
  stagingDb.filePath = 'C:\\Firebird\\Dados\\ERP_HOMOLOGACAO.FDB';
  stagingDb.fbClientPath = 'C:\\Program Files\\Firebird\\Firebird_4_0\\fbclient.dll';
  stagingDb.wireCrypt = 'Enabled';
  stagingDb.replicationMode = 'NONE';
  stagingDb.oldestTransaction = 4102;
  stagingDb.oldestActive = 4110;
  stagingDb.nextTransaction = 4115;

  // Intentional schema differences in HOMOLOGACAO:
  // 1. Missing domain DM_OBS in staging, extra domain DM_TELEFONE in staging
  stagingDb.domains = stagingDb.domains.filter((d) => d.name !== 'DM_OBS');
  stagingDb.domains.push({
    name: 'DM_TELEFONE',
    dataType: 'VARCHAR(20)',
    notNull: false,
    description: 'Novo domínio em testes na homologação',
  });

  // 2. CLIENTES missing OBSERVACOES column, has extra TELEFONE column, different LIMITE_CREDITO default
  const stgClientes = stagingDb.tables.find((t) => t.name === 'CLIENTES')!;
  stgClientes.columns = stgClientes.columns.filter((c) => c.name !== 'OBSERVACOES');
  stgClientes.columns.push({
    name: 'TELEFONE',
    domain: 'DM_TELEFONE',
    dataType: 'VARCHAR(20)',
    notNull: false,
  });
  // Modify data row in staging so Table Data Comparer shows UPDATE, INSERT, DELETE diffs
  stgClientes.rows = stgClientes.rows
    .filter((r) => r.ID !== 6)
    .map((r) => {
      const copy = { ...r };
      delete copy.OBSERVACOES;
      copy.TELEFONE = '(11) 99999-0000';
      if (copy.ID === 2) {
        copy.LIMITE_CREDITO = 165000.0; // Modified limit
      }
      return copy;
    });
  stgClientes.rows.push({
    ID: 7,
    NOME: 'Cliente Piloto Homologação SA',
    CNPJ: '99.888.777/0001-66',
    EMAIL: 'qa@piloto.com.br',
    CIDADE: 'Campinas',
    UF: 'SP',
    LIMITE_CREDITO: 25000.0,
    ATIVO: 'S',
    CRIADO_EM: '2026-03-30 12:00:00',
    TELEFONE: '(19) 98888-1111',
  });

  // 3. Staging missing IDX_PEDIDOS_STATUS index & missing TRG_PEDIDOS_AUDIT_AIU trigger
  const stgPedidos = stagingDb.tables.find((t) => t.name === 'PEDIDOS')!;
  stgPedidos.indices = stgPedidos.indices.filter((idx) => idx.name !== 'IDX_PEDIDOS_STATUS');
  stagingDb.triggers = stagingDb.triggers.filter((t) => t.name !== 'TRG_PEDIDOS_AUDIT_AIU');

  // 4. Staging has a new table PARAMETROS_SISTEMA not yet promoted to production
  stagingDb.tables.push({
    name: 'PARAMETROS_SISTEMA',
    description: 'Tabela nova em homologação para configurações globais',
    columns: [
      { name: 'CHAVE', dataType: 'VARCHAR(60)', notNull: true, primaryKey: true },
      { name: 'VALOR', dataType: 'VARCHAR(255)', notNull: false },
      { name: 'ATUALIZADO_EM', dataType: 'TIMESTAMP', notNull: true, defaultValue: 'CURRENT_TIMESTAMP' },
    ],
    constraints: [{ name: 'PK_PARAMETROS_SISTEMA', type: 'PRIMARY KEY', columns: ['CHAVE'] }],
    indices: [
      { name: 'PK_PARAMETROS_SISTEMA', tableName: 'PARAMETROS_SISTEMA', columns: ['CHAVE'], unique: true, descending: false, active: true, selectivity: 0.5 },
    ],
    rows: [
      { CHAVE: 'VERSAO_SCHEMA', VALOR: '2026.04.RC1', ATUALIZADO_EM: '2026-03-29 10:00:00' },
      { CHAVE: 'TAXA_JUROS_DIA', VALOR: '0.033', ATUALIZADO_EM: '2026-03-29 10:00:00' },
    ],
  });
  stagingDb.diagramPositions.PARAMETROS_SISTEMA = { x: 400, y: 540 };

  return [prodDb, stagingDb];
}
