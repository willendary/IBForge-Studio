import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDatabases } from './seedData.ts';
import {
  compareSemver,
  parseGitHubRelease,
  isValidGithubRepo,
} from './autoUpdater.ts';
import {
  formatFirebirdSql,
  getContextSuggestions,
  analyzeSqlSafety,
  extractNamedParameters,
  bindNamedParameters,
  isPsqlBlockStatement,
  analyzeIndexRecommendations,
  computeTableFragmentation,
  searchDatabaseData,
  generateTestRows,
  computeLineDiff,
  generateDatabaseDocMarkdown,
  generateGitObjectBundle,
  planColumnRename,
} from './proFeatures.ts';

describe('IBForge Studio — Auto-Updater & Pro Engine Suite', () => {
  it('compares SemVer versions accurately and parses GitHub Releases', () => {
    assert.equal(compareSemver('1.1.0', '1.0.0'), 1);
    assert.equal(compareSemver('v2.0.1', '1.9.9'), 1);
    assert.equal(compareSemver('1.0.0', 'v1.0.0'), 0);
    assert.equal(compareSemver('1.0.0', '1.0.1'), -1);
    assert.equal(isValidGithubRepo('owner/ibforge-studio'), true);
    assert.equal(isValidGithubRepo('http://evil.com/x'), false);

    const parsed = parseGitHubRelease(
      {
        tag_name: 'v1.2.0',
        name: 'IBForge Studio v1.2.0',
        body: 'Notas de release',
        published_at: '2026-12-04T12:00:00Z',
        html_url: 'https://github.com/owner/repo/releases/tag/v1.2.0',
        assets: [
          { name: 'IBForge-Studio-1.2.0-Portable.exe', browser_download_url: 'https://example.com/portable.exe', size: 60000000 },
          { name: 'IBForge-Studio-1.2.0-Setup.exe', browser_download_url: 'https://example.com/setup.exe', size: 65000000 },
        ],
      },
      '1.0.0'
    );
    assert.equal(parsed.hasUpdate, true);
    assert.equal(parsed.latestVersion, '1.2.0');
    assert.equal(parsed.assetName, 'IBForge-Studio-1.2.0-Setup.exe');
  });

  it('formats Firebird SQL & PSQL while preserving string literals', () => {
    const raw = "select c.id, c.nome from clientes c where c.cidade = 'from select' and c.ativo = 'S' order by c.nome";
    const formatted = formatFirebirdSql(raw, { uppercaseKeywords: true, indentSpaces: 2 });
    assert.ok(formatted.includes('SELECT'));
    assert.ok(formatted.includes('\nFROM clientes c'));
    assert.ok(formatted.includes("'from select'"));
  });

  it('provides alias-aware column autocomplete suggestions', () => {
    const [prod] = createInitialDatabases();
    const suggestions = getContextSuggestions(prod, 'SELECT c.NOME FROM CLIENTES c WHERE c.');
    assert.ok(suggestions.includes('c.ID'));
    assert.ok(suggestions.includes('c.LIMITE_CREDITO'));
    assert.ok(suggestions.includes('c.UF'));
  });

  it('flags destructive SQL in production databases via Safety Guard', () => {
    const [prod, homolog] = createInitialDatabases();
    prod.environment = 'PRODUCAO';
    homolog.environment = 'HOMOLOGACAO';

    const dropWarn = analyzeSqlSafety(prod, 'DROP TABLE CLIENTES;');
    assert.equal(dropWarn.dangerous, true);
    assert.equal(dropWarn.severity, 'CRITICAL');

    const delNoWhere = analyzeSqlSafety(prod, 'DELETE FROM PEDIDOS;');
    assert.equal(delNoWhere.dangerous, true);

    const delWithWhere = analyzeSqlSafety(prod, 'DELETE FROM PEDIDOS WHERE ID = 999;');
    assert.equal(delWithWhere.dangerous, false);

    const homologWarn = analyzeSqlSafety(homolog, 'DELETE FROM PEDIDOS;');
    assert.equal(homologWarn.dangerous, false);
  });

  it('ignores PSQL local variables (:var) while still extracting explicit EXECUTE BLOCK header and DSQL parameters', () => {
    const anonPsql = `execute block as
  declare v_valor numeric(15,2) = 222.80;
  declare v_base integer;
begin
  select coalesce(max(id), 0) from clientes into :v_base;
  insert into pedidos (id, valor) values (:v_base, :v_valor);
end`;
    assert.equal(isPsqlBlockStatement(anonPsql), true);
    assert.deepEqual(extractNamedParameters(anonPsql), []);

    const headerBlock = `EXECUTE BLOCK (P_UF CHAR(2) = :P_UF)
RETURNS (ID INTEGER, NOME VARCHAR(120))
AS
BEGIN
  FOR SELECT ID, NOME FROM CLIENTES WHERE UF = :P_UF INTO :ID, :NOME DO SUSPEND;
END`;
    assert.deepEqual(extractNamedParameters(headerBlock), ['P_UF']);
    const boundHeader = bindNamedParameters(headerBlock, { P_UF: 'SP' });
    assert.ok(boundHeader.includes("EXECUTE BLOCK (P_UF CHAR(2) = 'SP')"));
    assert.ok(boundHeader.includes('WHERE UF = :P_UF'), 'Internal PSQL :P_UF must remain untouched');

    const dsql = `SELECT * FROM CLIENTES WHERE UF = :P_UF AND OBS <> ':NAO_PARAM' /* :IGNORED */ -- :COMENTARIO`;
    assert.deepEqual(extractNamedParameters(dsql), ['P_UF']);
    const boundDsql = bindNamedParameters(dsql, { P_UF: 'PR' });
    assert.ok(boundDsql.includes("WHERE UF = 'PR'"));
    assert.ok(boundDsql.includes("':NAO_PARAM'"));

    // IBExpert-compatible date/timestamp parameter binding (never emits raw '05/12/2026' -> MM/DD/YYYY!)
    const dateSql = `SELECT * FROM RECIBOS WHERE DATA BETWEEN :D1 AND :D2 AND CRIADO_EM >= :TS AND OBS = :TXT`;
    const boundDates = bindNamedParameters(
      dateSql,
      { D1: '05/12/2026', D2: '15.12.2026', TS: '15/12/2026 22:30', TXT: '05/12/2026' },
      { TXT: 'STRING' }
    );
    assert.ok(boundDates.includes("BETWEEN DATE '2026-12-05' AND DATE '2026-12-15'"));
    assert.ok(boundDates.includes("TIMESTAMP '2026-12-15 22:30:00'"));
    assert.ok(boundDates.includes("OBS = '05/12/2026'"));
  });

  it('analyzes index recommendations, table fragmentation, and global data search', () => {
    const [prod] = createInitialDatabases();
    const recs = analyzeIndexRecommendations(prod, []);
    assert.ok(recs.length >= 1);
    assert.ok(recs.every((r) => r.ddl.startsWith('CREATE INDEX ')));

    const frags = computeTableFragmentation(prod);
    assert.equal(frags.length, prod.tables.length);
    assert.ok(frags.every((f) => f.dataPages >= 1 && f.fillPercent >= 40));

    const matches = searchDatabaseData(prod, 'Curitiba');
    assert.ok(matches.length >= 1);
    assert.equal(matches[0].tableName, 'CLIENTES');
  });

  it('generates FK-respecting test rows, line diffs, technical docs, Git bundles, and refactor plans', () => {
    const [prod] = createInitialDatabases();
    const rows = generateTestRows(prod, 'PEDIDOS', 10);
    assert.equal(rows.length, 10);
    const validClientIds = new Set(prod.tables.find((t) => t.name === 'CLIENTES')!.rows.map((r) => r.ID));
    assert.ok(rows.every((r) => validClientIds.has(r.CLIENTE_ID)));

    const diff = computeLineDiff('LINE 1\nOLD LINE\nLINE 3', 'LINE 1\nNEW LINE\nLINE 3');
    assert.ok(diff.some((d) => d.type === 'removed' && d.text === 'OLD LINE'));
    assert.ok(diff.some((d) => d.type === 'added' && d.text === 'NEW LINE'));

    const docMd = generateDatabaseDocMarkdown(prod);
    assert.ok(docMd.includes('# Documentação Técnica — ERP_PRODUCAO.FDB'));
    assert.ok(docMd.includes('### CLIENTES'));

    const gitFiles = generateGitObjectBundle(prod);
    assert.ok(gitFiles.some((f) => f.path === 'metadata/tables/CLIENTES.sql'));
    assert.ok(gitFiles.some((f) => f.path === 'metadata/procedures/SP_RESUMO_CLIENTE.sql'));

    const plan = planColumnRename(prod, 'CLIENTES', 'LIMITE_CREDITO', 'LIMITE_MAXIMO');
    assert.ok(plan.impacts.length >= 1);
    assert.ok(plan.migrationSql.includes('ALTER TABLE CLIENTES ALTER COLUMN LIMITE_CREDITO TO LIMITE_MAXIMO;'));
  });
});
