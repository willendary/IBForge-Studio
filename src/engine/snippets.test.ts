import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_SNIPPETS,
  createCustomSnippet,
  extractSnippetPlaceholders,
  filterSnippets,
  loadCustomSnippets,
  renderSnippetBody,
  saveCustomSnippets,
} from './snippets';

test('extractSnippetPlaceholders deduplicates placeholders in order', () => {
  const keys = extractSnippetPlaceholders(
    'SELECT {{col}}, {{col}} FROM {{tabela}} WHERE {{col}} = {{valor}};'
  );
  assert.deepEqual(keys, ['col', 'tabela', 'valor']);
});

test('renderSnippetBody replaces provided placeholders and keeps unfilled ones visible', () => {
  const out = renderSnippetBody('SELECT FIRST {{limite}} * FROM {{tabela}};', {
    tabela: 'CLIENTES',
  });
  assert.equal(out, 'SELECT FIRST {{limite}} * FROM CLIENTES;');
});

test('createCustomSnippet + saveCustomSnippets + loadCustomSnippets round-trips cleanly', () => {
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };

  const custom = createCustomSnippet({
    trigger: '  Rel Vendas ',
    title: 'Relatório de Vendas',
    body: 'SELECT * FROM PEDIDOS WHERE UF = {{uf}};',
  });
  assert.equal(custom.trigger, 'rel_vendas');
  saveCustomSnippets([...BUILTIN_SNIPPETS, custom], mockStorage);

  const loaded = loadCustomSnippets(mockStorage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].title, 'Relatório de Vendas');
});

test('filterSnippets filters by trigger, body, and category', () => {
  const found = filterSnippets(BUILTIN_SNIPPETS, 'montx', 'Monitoramento');
  assert.equal(found.length, 1);
  assert.equal(found[0].id, 'builtin-mon-tx');
});
