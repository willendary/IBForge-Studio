# Contribuindo para o IBForge Studio

Obrigado pelo interesse em contribuir com o IBForge Studio!

## Fluxo de Trabalho

1. Crie uma branch a partir de `main`: `git checkout -b feat/minha-melhoria`.
2. Mantenha lógica pura de domínio (parsers, comparadores, formatadores, diagnósticos) desacoplada de React e coberta por testes unitários (`node:test`).
3. Antes de abrir um Pull Request, execute localmente:
   ```bash
   npm run lint
   npm run test:engine
   npm run test:src
   npm run build
   ```
4. Não inclua credenciais, bancos `.fdb` reais ou segredos no commit.

## Testes de Integração com Firebird Real

Para rodar a suíte de integração contra uma instância Firebird 3.0 / 4.0 / 5.0 (local ou Docker):

```bash
export IBFORGE_FB_TEST_HOST=127.0.0.1
export IBFORGE_FB_TEST_PORT=3050
export IBFORGE_FB_TEST_DB=/firebird/data/test.fdb
export IBFORGE_FB_TEST_USER=SYSDBA
export IBFORGE_FB_TEST_PASSWORD=masterkey
npm run test:integration
```
