const path = require('path');

const SQL_EXTENSIONS = new Set(['.sql', '.ddl', '.psql']);
const DB_EXTENSIONS = new Set(['.fdb', '.gdb', '.ib']);

/**
 * Parses process.argv or Electron second-instance commandLine to extract
 * a supported file path (.sql, .ddl, .psql, .fdb, .gdb, .ib) passed by OS file association.
 */
function parseFileArgFromArgv(argv = []) {
  if (!Array.isArray(argv)) return null;

  for (let i = 1; i < argv.length; i++) {
    const raw = String(argv[i] || '').trim();
    if (!raw || raw.startsWith('-')) continue;
    // Skip electron main script entry or dev flags
    if (/[\\/](main\.cjs|electron\.exe)$/i.test(raw)) continue;

    const cleaned = raw.replace(/^["']|["']$/g, '');
    const fileName = cleaned.split(/[\\/]/).pop() || path.basename(cleaned);
    const ext = path.extname(fileName).toLowerCase();

    if (SQL_EXTENSIONS.has(ext)) {
      return {
        kind: 'sql',
        filePath: cleaned,
        fileName,
        extension: ext,
      };
    }

    if (DB_EXTENSIONS.has(ext)) {
      return {
        kind: 'database',
        filePath: cleaned,
        fileName,
        extension: ext,
      };
    }
  }

  return null;
}

module.exports = {
  SQL_EXTENSIONS,
  DB_EXTENSIONS,
  parseFileArgFromArgv,
};
