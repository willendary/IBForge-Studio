import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTableDataLive } from './dataComparer';
import { QueryResult, RowRecord, TableDef } from './types';

const SAMPLE_TABLE: TableDef = {
  name: 'ITENS',
  columns: [
    { name: 'EMPRESA_ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
    { name: 'CODIGO', dataType: 'VARCHAR(20)', notNull: true, primaryKey: true },
    { name: 'DESCRICAO', dataType: 'VARCHAR(100)', notNull: false },
    { name: 'TOTAL_CALC', dataType: 'NUMERIC(15,2)', notNull: false, computedBy: '1 + 1' },
  ],
  constraints: [{ name: 'PK_ITENS', type: 'PRIMARY KEY', columns: ['EMPRESA_ID', 'CODIGO'] }],
  indices: [],
  rows: [],
};

function makeRunner(rows: RowRecord[]) {
  return async (sql: string): Promise<QueryResult> => {
    const m = sql.match(/FIRST\s+(\d+)\s+SKIP\s+(\d+)/i);
    const first = m ? Number(m[1]) : rows.length;
    const skip = m ? Number(m[2]) : 0;
    const slice = rows.slice(skip, skip + first);
    return {
      success: true,
      statementType: 'SELECT',
      columns: [],
      rows: slice,
      rowsAffected: slice.length,
      message: `${slice.length} rows`,
      durationMs: 1,
      prepareMs: 0,
      perfStats: [],
    };
  };
}

test('compareTableDataLive skips COMPUTED BY columns, distinguishes NULL vs empty string, and supports sync modes', async () => {
  const srcRows: RowRecord[] = [
    { EMPRESA_ID: 1, CODIGO: 'A|B', DESCRICAO: '' },
    { EMPRESA_ID: 1, CODIGO: 'C', DESCRICAO: 'Novo' },
  ];
  const tgtRows: RowRecord[] = [
    { EMPRESA_ID: 1, CODIGO: 'A|B', DESCRICAO: null },
    { EMPRESA_ID: 2, CODIGO: 'OLD', DESCRICAO: 'Remover' },
  ];

  const full = await compareTableDataLive(
    makeRunner(srcRows),
    makeRunner(tgtRows),
    SAMPLE_TABLE,
    SAMPLE_TABLE,
    { pageSize: 50, syncMode: 'FULL' }
  );

  assert.equal(full.error, undefined);
  assert.deepEqual(full.comparedColumns, ['EMPRESA_ID', 'CODIGO', 'DESCRICAO']);
  assert.equal(full.diffs.length, 3);
  assert.ok(full.diffs.some((d) => d.status === 'UPDATE' && d.changedColumns?.includes('DESCRICAO')));
  assert.ok(full.diffs.some((d) => d.status === 'INSERT' && d.syncSql.includes("'Novo'")));
  assert.ok(full.diffs.some((d) => d.status === 'DELETE' && d.syncSql.includes("'OLD'")));

  const insertOnly = await compareTableDataLive(
    makeRunner(srcRows),
    makeRunner(tgtRows),
    SAMPLE_TABLE,
    SAMPLE_TABLE,
    { syncMode: 'INSERT_ONLY' }
  );
  assert.equal(insertOnly.diffs.length, 1);
  assert.equal(insertOnly.diffs[0].status, 'INSERT');
});
