const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseFileArgFromArgv } = require('./fileAssociation.cjs');

describe('fileAssociation.parseFileArgFromArgv', () => {
  it('extracts .sql file from Windows double-click argv', () => {
    const res = parseFileArgFromArgv([
      'C:\\Users\\Dev\\AppData\\Local\\Programs\\IBForge Studio\\IBForge Studio.exe',
      'C:\\Projects\\migrations\\001_init.sql',
    ]);
    assert.deepEqual(res, {
      kind: 'sql',
      filePath: 'C:\\Projects\\migrations\\001_init.sql',
      fileName: '001_init.sql',
      extension: '.sql',
    });
  });

  it('extracts .fdb and .gdb database files and skips Chromium flags', () => {
    const res = parseFileArgFromArgv([
      'IBForge Studio.exe',
      '--allow-file-access-from-files',
      '--original-process-start-time=1234',
      '"D:\\Bancos\\ERP_PROD.FDB"',
    ]);
    assert.equal(res.kind, 'database');
    assert.equal(res.filePath, 'D:\\Bancos\\ERP_PROD.FDB');
    assert.equal(res.extension, '.fdb');
  });

  it('returns null when no supported file is present', () => {
    assert.equal(parseFileArgFromArgv(['electron.exe', 'electron/main.cjs', '--dev']), null);
    assert.equal(parseFileArgFromArgv(['IBForge.exe', 'notes.docx']), null);
    assert.equal(parseFileArgFromArgv(null), null);
  });
});
