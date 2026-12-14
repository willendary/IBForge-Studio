const test = require('node:test');
const assert = require('node:assert/strict');
const { FirebirdEngine } = require('./firebirdEngine.cjs');

const TEST_HOST = process.env.IBFORGE_FB_TEST_HOST || '';
const TEST_PORT = Number(process.env.IBFORGE_FB_TEST_PORT || 3050);
const TEST_DB = process.env.IBFORGE_FB_TEST_DB || '';
const TEST_USER = process.env.IBFORGE_FB_TEST_USER || 'SYSDBA';
const TEST_PASSWORD = process.env.IBFORGE_FB_TEST_PASSWORD || '';

const SKIP_REASON =
  !TEST_HOST || !TEST_DB
    ? 'Set IBFORGE_FB_TEST_HOST and IBFORGE_FB_TEST_DB to run live Firebird integration tests'
    : false;

test('Firebird live integration suite (connect, MON$DATABASE, EXECUTE BLOCK, metadata, COMMIT RETAINING)', { skip: SKIP_REASON }, async () => {
  const engine = new FirebirdEngine();
  const dbId = 'ci-fb-test';
  const profile = {
    id: dbId,
    alias: 'CI_TEST',
    server: TEST_HOST,
    port: TEST_PORT,
    filePath: TEST_DB,
    charset: 'UTF8',
    dialect: 3,
  };
  const creds = {
    username: TEST_USER,
    password: TEST_PASSWORD,
  };

  try {
    const conn = await engine.connect(dbId, profile, creds);
    assert.equal(conn.ok, true, `Connect failed: ${conn.error}`);
    assert.ok(conn.info.serverVersion, 'Expected serverVersion from MON$DATABASE');

    // 1. Test glued SET TERM + EXECUTE BLOCK (#53)
    const blockScript = `
set term ^;
execute block returns (out_val integer) as
  declare v_i integer = 0;
begin
  v_i = 42;
  out_val = v_i;
  suspend;
end^
set term ;^
`;
    const scriptRes = await engine.executeScript(dbId, blockScript, true, true);
    assert.equal(scriptRes.success, true, `EXECUTE BLOCK script failed: ${scriptRes.error}`);

    // 2. Test MON$DATABASE stats refresh (#59)
    const stats = await engine.refreshDatabaseStats(dbId);
    assert.equal(stats.ok, true);
    assert.ok(typeof stats.info.pageSize === 'number' && stats.info.pageSize > 0);

    // 3. Test metadata loading & selective category refresh (#58, #65)
    const meta = await engine.loadMetadata(dbId);
    assert.equal(meta.ok, true);
    assert.ok(Array.isArray(meta.metadata.tables));

    const catRes = await engine.loadMetadataCategory(dbId, 'GENERATOR');
    assert.equal(catRes.ok, true);

    // 4. Test COMMIT RETAINING (#63)
    const q = await engine.executeQuery(dbId, 'SELECT 1 AS OK_COL FROM RDB$DATABASE', false);
    assert.equal(q.success, true);
    assert.equal(q.rows[0].OK_COL, 1);
    const commitRet = await engine.commit(dbId, true);
    assert.equal(commitRet.ok, true);
  } finally {
    await engine.disconnectAll();
  }
});
