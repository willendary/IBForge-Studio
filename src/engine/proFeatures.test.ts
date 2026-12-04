import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDatabases } from './seedData.ts';
import {
  compareSemver,
  parseGitHubRelease,
  createSimulatedRelease,
  isValidGithubRepo,
} from './autoUpdater.ts';
import {
  formatFirebirdSql,
  getContextSuggestions,
  analyzeSqlSafety,
  extractNamedParameters,
  bindNamedParameters,
  executeBlockSql,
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

    const sim = createSimulatedRelease('1.0.0');
    assert.equal(sim.hasUpdate, true);
    assert.equal(sim.latestVersion, '1.1.0');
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

  it('extracts and binds EXECUTE BLOCK named parameters and executes query', () => {
    const [prod] = createInitialDatabases();
    const block = `EXECUTE BLOCK (P_UF CHAR(2) = :P_UF)
RETURNS (ID INTEGER, NOME VARCHAR(120))
AS
BEGIN
  SELECT ID, NOME FROM CLIENTES WHERE UF = :P_UF;
END`;
    const params = extractNamedParameters(block);
    assert.deepEqual(params, ['P_UF']);

    const bound = bindNamedParameters(block, { P_UF: 'SP' });
    assert.ok(bound.includes("WHERE UF = 'SP'"));

    const res = executeBlockSql(prod, block, { P_UF: 'SP' });
    assert.equal(res.success, true);
    assert.ok(res.rows.length >= 1);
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
