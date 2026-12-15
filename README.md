# IBForge Studio

**IBForge Studio** é uma IDE desktop profissional para desenvolvimento, administração, comparação e diagnóstico de bancos de dados **Firebird (2.5, 3.0, 4.0 e 5.0)** e **InterBase**, construída com Electron, React, TypeScript e `node-firebird`.

## Principais Recursos

- **Editor SQL Profissional**: realce de sintaxe, autocomplete contextual de tabelas/colunas/domínios, *Go to Definition*, formatação SQL, execução parcial ou de múltiplas instruções (`Ctrl+Shift+F9`), suporte completo a `SET TERM` e `EXECUTE BLOCK`, lint estático pré-execução, diagnóstico offline de erros Firebird (`ISC`/`GDS`) e grade de resultados editável com `Commit` / `Rollback` / `Retaining`.
- **Database Explorer & Metadados Completos**: suporte a Firebird 2.5–5.0 (`DECFLOAT`, `INT128`, tipos com fuso horário, `BOOLEAN`, `DECIMAL`/`NUMERIC`, índices parciais e por expressão, `GEN_ID`, `RDB$FUNCTIONS`, `SEC$USERS`, grants por coluna), subnós expansíveis por tabela, atualização seletiva por categoria e grafo real via `RDB$DEPENDENCIES`.
- **Comparador de Bancos (Estrutura & Dados)**: comparação de 14 tipos de objetos Firebird (Domínios, Generators, Exceptions, Tabelas, Colunas, Constraints, Índices, Views, Funções, Packages, Procedures, Triggers, Roles e Grants), diff DDL lado a lado, seleção granular de itens, ordenação topológica por FK/dependência e comparador de dados paginado ao vivo (`SELECT FIRST/SKIP ORDER BY <PK>`).
- **Central DBA & Monitoramento Real (`MON$`)**: sessões (`MON$ATTACHMENTS`), transações (`MON$TRANSACTIONS` + OIT/OAT/OST/Next), consultas ativas (`MON$STATEMENTS`), I/O & memória (`MON$IO_STATS`/`MON$MEMORY_USAGE`), polling configurável com pausa automática em segundo plano, encerramento real de conexões/consultas com confirmação, `SET STATISTICS INDEX`, comandos oficiais `gbak`/`nbackup`/`gfix` e analisador de `firebird.log`.
- **Engenharia de Dados & Documentação**: gerador de documentação em Markdown (com diagrama Mermaid ER) e HTML com índice navegável, exportação Git-per-Object em pasta local, pesquisa global SQL, gerador de massa com `INSERT` real e refatoração segura de colunas.
- **Importação automática do IBExpert**: no primeiro uso em estações com IBExpert, lê `IBExpert.stg` ou o User Database (`ibexpert.udb`/`config.fdb`, descoberto pelo registro/INI do IBExpert via Firebird) e cadastra os bancos já registrados (alias, servidor/porta, caminho, usuário, role, charset e senha criptografada via `safeStorage`), com deduplicação e pasta `IBExpert` dedicada; também pode ser reexecutada manualmente pelo menu Banco de Dados ou pelo Explorer.
- **Produtividade & Segurança**: atalhos customizáveis, snippets importáveis/exportáveis em JSON, logs estruturados rotativos com redação de segredos e exportação de pacote de diagnóstico, criptografia de credenciais via sistema operacional (`safeStorage`), isolamento de processo Electron (`sandbox: true`) e assistente IA opcional (**desativado por padrão**, com suporte a Ollama local ou API HTTPS).

## Desenvolvimento Local

```bash
npm install
npm run dev          # Inicia o preview web na porta 3000
npm run electron     # Abre o aplicativo desktop Electron
```

## Testes e Qualidade

```bash
npm run lint             # Verificação de tipos TypeScript (tsc --noEmit)
npm run test:engine      # Testes unitários do motor Electron / Firebird / segurança
npm run test:src         # Testes unitários dos módulos de engine (src/engine/*.test.ts)
npm run test:integration # Testes de integração contra Firebird real (via IBFORGE_FB_TEST_*)
npm run build            # Build de produção Vite
npm run build:exe        # Empacotamento Windows NSIS (.exe)
```

## Documentação Adicional

- [Política de Segurança](SECURITY.md)
- [Guia de Contribuição](CONTRIBUTING.md)
- [Licença MIT](LICENSE)
