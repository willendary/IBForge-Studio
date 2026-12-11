import test from 'node:test';
import assert from 'node:assert/strict';
import { generateFunctionDDL, generateProcedureDDL, generateTriggerDDL } from './ddlGenerator';
import type { FunctionDef, ProcedureDef, TriggerDef } from './types';

function countAsLines(ddl: string): number {
  return ddl.split('\n').filter((line) => line.trim().toUpperCase() === 'AS').length;
}

test('trigger DDL does not duplicate AS when metadata source already starts with AS', () => {
  const trigger = {
    name: 'ENCAMINHARECIBOS_AI1',
    tableName: 'ENCAMINHARECIBOS',
    active: true,
    timing: 'AFTER',
    events: ['INSERT'],
    position: 0,
    body: 'AS\nbegin\n  POST_EVENT \'x\';\nend',
  } as unknown as TriggerDef;

  const ddl = generateTriggerDDL(trigger, true);
  assert.equal(countAsLines(ddl), 1);
  assert.match(ddl, /begin\n  POST_EVENT 'x';\nend\^$/);
});

test('procedure DDL does not duplicate AS when metadata source already starts with AS', () => {
  const procedure = {
    name: 'P_X',
    params: [],
    body: 'AS\nbegin\n  exit;\nend',
  } as unknown as ProcedureDef;

  const ddl = generateProcedureDDL(procedure, true);
  assert.equal(countAsLines(ddl), 1);
});

test('function DDL does not duplicate AS when metadata source already starts with AS', () => {
  const fn = {
    name: 'F_X',
    kind: 'PSQL',
    params: [],
    returnType: 'INTEGER',
    body: 'AS\nbegin\n  return 1;\nend',
  } as unknown as FunctionDef;

  const ddl = generateFunctionDDL(fn);
  assert.equal(countAsLines(ddl), 1);
});
