import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDatabases } from './seedData';
import {
  computeHierarchicalErdLayout,
  extractErdRelations,
  getConnectedTableNeighborhood,
} from './erdLayout';

test('extractErdRelations extracts foreign keys with cardinality', () => {
  const db = createInitialDatabases()[0];
  const rels = extractErdRelations(db);
  assert.ok(rels.length >= 2);
  const pedidosCli = rels.find((r) => r.fromTable === 'PEDIDOS' && r.toTable === 'CLIENTES');
  assert.ok(pedidosCli);
  assert.equal(pedidosCli.cardinality, 'N : 1');
  assert.deepEqual(pedidosCli.fromColumns, ['CLIENTE_ID']);
});

test('getConnectedTableNeighborhood finds incoming and outgoing FKs', () => {
  const db = createInitialDatabases()[0];
  const rels = extractErdRelations(db);
  const hood = getConnectedTableNeighborhood('PEDIDOS', rels);
  assert.equal(hood.connectedTables.has('PEDIDOS'), true);
  assert.equal(hood.connectedTables.has('CLIENTES'), true);
  assert.ok(hood.outgoing.some((r) => r.toTable === 'CLIENTES'));
  assert.ok(hood.incoming.some((r) => r.fromTable === 'ITENS_PEDIDO'));
});

test('computeHierarchicalErdLayout positions parent tables to the left of child tables', () => {
  const db = createInitialDatabases()[0];
  const rels = extractErdRelations(db);
  const layout = computeHierarchicalErdLayout(db, rels);
  assert.ok(layout['CLIENTES']);
  assert.ok(layout['PEDIDOS']);
  assert.ok(layout['ITENS_PEDIDO']);
  assert.ok(layout['CLIENTES'].x < layout['PEDIDOS'].x);
  assert.ok(layout['PEDIDOS'].x < layout['ITENS_PEDIDO'].x);
});
