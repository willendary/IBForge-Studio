# Roadmap: IBForge Studio Multibanco

> **Status:** Planejamento aprovado para execução por fases  
> **Branch de documentação:** `main`  
> **Escopo:** evolução arquitetural sem reescrita desnecessária e sem regressão dos recursos existentes.

## 1. Visão do produto

Evoluir o IBForge Studio de uma IDE desktop focada no ecossistema Firebird/InterBase para uma plataforma desktop de desenvolvimento, administração, diagnóstico e manutenção de múltiplos bancos de dados.

### Bancos no escopo

- **Firebird:** suporte existente; preservar e adaptar ao contrato comum.
- **InterBase:** o README atual também declara suporte; preservar e validar explicitamente, sem tratá-lo como Firebird genérico.
- **PostgreSQL:** primeiro novo provider.
- **MySQL:** provider próprio.
- **MariaDB:** provider próprio, com testes separados de MySQL.
- **Microsoft SQL Server:** provider próprio.
- **SQLite:** provider próprio, considerando sua natureza embutida e baseada em arquivo.

A ordem de implementação dos novos bancos será PostgreSQL, MySQL/MariaDB, SQL Server e SQLite. A ordem poderá ser revista após a auditoria técnica, mediante justificativa registrada.

## 2. Princípios não negociáveis

1. Não reescrever o projeto inteiro sem evidência técnica.
2. Não remover, degradar ou simplificar funcionalidades existentes de Firebird ou InterBase.
3. Não iniciar a refatoração antes de concluir e revisar a auditoria.
4. Não declarar um banco suportado com base apenas em conexão bem-sucedida.
5. Não simular recursos que o servidor ou provider não oferece.
6. Não misturar dialetos SQL nem pressupor que bancos da mesma família sejam idênticos.
7. Não expor credenciais no renderer, logs, arquivos em texto puro ou serviços remotos.
8. Não executar testes destrutivos em bancos reais.
9. Não avançar de fase com regressões conhecidas ou critérios de aceite pendentes.
10. Não adicionar dependências sem avaliar manutenção, compatibilidade, licença, empacotamento e segurança.
11. Preservar a arquitetura e convenções existentes sempre que forem adequadas.
12. Registrar decisões arquiteturais relevantes (ADRs) quando houver alternativas com impactos significativos.

## 3. Arquitetura-alvo

A aplicação deve depender de contratos internos estáveis, e não de APIs específicas de um driver.

Camadas conceituais:

- **Interface:** conexão ativa, Database Explorer, editor SQL, abas, resultados e ferramentas.
- **Aplicação/orquestração:** casos de uso, validação, sessões, cancelamento e políticas de execução.
- **Contratos de banco:** interfaces, modelos normalizados e capacidades.
- **Providers:** Firebird, InterBase, PostgreSQL, MySQL, MariaDB, SQL Server e SQLite.
- **Drivers/adaptadores:** bibliotecas específicas isoladas dentro dos respectivos providers.

O desenho exato deve respeitar a arquitetura real encontrada na Fase 1. Não impor camadas artificiais se o projeto já possuir uma estrutura equivalente.

### Contrato e capacidades

Definir contratos para conexão, desconexão, teste, execução, transações, metadados e introspecção. Separar operações comuns de operações específicas.

Cada provider deve declarar capacidades explicitamente, por exemplo:

- schemas e databases;
- tabelas, views e materialized views;
- colunas, tipos, constraints e relacionamentos;
- índices e estatísticas;
- procedures, functions, packages, triggers e events;
- sequences/generators;
- explain/plan;
- backup/restore;
- cancelamento de consulta;
- transações e recursos específicos.

Capacidade não suportada deve ser informada como indisponível, não implementada ou dependente de versão/permissão. A UI deve refletir isso.

### Modelos normalizados

Avaliar e definir modelos tipados para conexão, metadados, tabela, coluna, índice, chave primária, chave estrangeira, constraint, view, procedure, function, trigger, resultado de consulta, erro e capacidades.

Preservar também metadados específicos do banco quando a normalização perder informação importante. O modelo comum não deve apagar particularidades.

## 4. Fases e critérios de aceite

### Fase 1 — Auditoria técnica (sem alteração de código)

- Mapear arquitetura, processos e fronteiras frontend/backend.
- Inventariar drivers, dependências e versões suportadas.
- Mapear recursos atuais de Firebird **e InterBase**.
- Identificar SQL/catálogos/tipos/erros específicos de cada engine.
- Mapear conexões, armazenamento de credenciais, sessões, transações e concorrência.
- Mapear editor, autocomplete, formatter, lint, resultados, IA, exportação e ferramentas DBA.
- Avaliar testes, CI, empacotamento e compatibilidade desktop.
- Propor arquitetura e plano incremental com riscos, dependências e estimativas relativas.

**Aceite:** relatório baseado em arquivos e símbolos reais; nenhuma alteração funcional ou de código nesta fase.

### Fase 2 — Contratos e arquitetura de providers

- Definir interfaces e tipos compartilhados.
- Definir sistema de capacidades e versionamento de capacidades.
- Definir ciclo de vida de conexão/sessão, erros normalizados, cancelamento e timeouts.
- Criar registro/factory de providers.
- Definir fronteiras seguras entre renderer e processos privilegiados.
- Criar testes dos contratos e documentação/ADR.

**Aceite:** contratos testáveis e provider de teste/fake restrito a testes; nenhum driver novo ou funcionalidade anunciada sem implementação real.

### Fase 3 — Adaptar e preservar Firebird e InterBase

- Adaptar Firebird ao contrato sem remover recursos atuais.
- Tratar InterBase separadamente, identificando compatibilidade e divergências reais.
- Preservar operações, metadados, PSQL, transações, monitoramento e utilitários existentes.
- Criar testes de regressão com engines/versões reais suportadas.
- Documentar qualquer limitação anterior descoberta durante a migração.

**Aceite:** paridade com o comportamento anterior comprovada por testes; regressões bloqueiam a conclusão.

### Fase 4 — Infraestrutura universal de conexões

- Criar cadastro tipado por provider.
- Campos e validações específicos por banco.
- Testar, salvar, editar, duplicar, agrupar, favoritar, reconectar e desconectar.
- Suportar configurações de TLS/SSL e autenticação conforme provider.
- Proteger credenciais com armazenamento seguro do sistema operacional quando disponível.
- Migrar conexões antigas sem perda e com estratégia de compatibilidade.
- Isolar sessões e conexões entre abas e janelas.

**Aceite:** conexões antigas continuam funcionando; credenciais não ficam em texto puro nem são expostas ao renderer/logs.

### Fase 5 — PostgreSQL

- Selecionar driver após avaliar maturidade, licença, segurança, manutenção e empacotamento.
- Conexão, autenticação, TLS, timeout, cancelamento e encerramento.
- Introspecção de databases/schemas, tabelas, colunas, views, materialized views, índices, constraints, FKs, sequences, functions, procedures e triggers.
- Execução parametrizada, transações e resultados.
- PL/pgSQL, DDL e metadados específicos.
- Explain e recursos DBA somente quando suportados e autorizados.
- Testes reais nas versões declaradas como suportadas e com permissões limitadas.

**Aceite:** fluxo de trabalho utilizável de ponta a ponta; não basta abrir conexão e executar SELECT.

### Fase 6 — MySQL e MariaDB

- Criar providers separados e detectar versão/servidor.
- Conexão, TLS, timeout, cancelamento e autenticação.
- Introspecção e execução SQL.
- Procedures, functions, triggers, events e recursos específicos.
- Tratar engines, charset/collation, AUTO_INCREMENT, delimitadores e diferenças de versão.
- Testes reais independentes para MySQL e MariaDB.

**Aceite:** os dois produtos são testados e documentados separadamente; não assumir equivalência integral.

### Fase 7 — SQL Server e SQLite

**SQL Server:** conexão, autenticação disponível, criptografia/TLS, databases, schemas, metadados, T-SQL, procedures, functions, triggers, transações e planos quando disponíveis.

**SQLite:** abertura/criação de arquivos, read-only, metadados, tabelas, views, índices, triggers, transações e particularidades de arquivo/locking.

**Aceite:** provider completo dentro do escopo anunciado, com testes reais e limitações explícitas.

### Fase 8 — Editor SQL multidialeto

- Selecionar dialeto a partir da conexão/aba, nunca de uma configuração global ambígua.
- Syntax highlighting, autocomplete, snippets, formatter e lint específicos.
- Autocomplete baseado em metadados da conexão ativa.
- Isolar conexão, dialeto, conteúdo, resultados, histórico e estado de execução por aba.
- Padronizar resultados sem perder tipos, NULL, BLOB/binários, datas e precisão.
- Paginação/virtualização, exportação e cancelamento.
- Evitar execução acidental na conexão errada.

**Aceite:** alternar entre bancos/abas não mistura dialetos, metadados ou destinos de execução.

### Fase 9 — IA multibanco

- Fornecer à IA engine, versão, dialeto, schema e metadados relevantes.
- Gerar SQL compatível com a conexão ativa.
- Explicar, revisar e otimizar consultas e objetos.
- Enviar apenas contexto necessário, evitando despejar bancos inteiros.
- Separar provider de banco do provider de IA.
- Aplicar política de execução por risco, com confirmação explícita e resumo do destino/impacto.
- Não confiar apenas no prefixo SQL para classificar risco: funções, blocos, scripts múltiplos e comandos indiretos podem ter efeitos colaterais.
- Usar permissões reais do banco, parâmetros e transações quando apropriado.
- Nunca executar automaticamente operações destrutivas.

**Aceite:** testes por dialeto e testes de segurança demonstram que contexto, geração e execução respeitam engine, conexão e política.

### Fase 10 — Qualidade, segurança e comercialização

- Testes unitários de contratos/providers e testes de integração com bancos reais.
- Matriz documentada de engines/versões/OS.
- Segurança de credenciais, IPC, logs, permissões e dependências.
- Desempenho com árvores grandes, consultas longas, cancelamento e conexões simultâneas.
- Documentação de instalação, configuração, limitações e suporte.
- Controle comercial/licenciamento desacoplado dos providers e sem espalhar regras de plano pelo código de acesso ao banco.
- Verificar licenças de dependências e obrigações de distribuição.
- Preparar release gradual e plano de rollback.

**Aceite:** matriz de testes aprovada, documentação atualizada, sem regressões críticas e suporte anunciado apenas para combinações verificadas.

## 5. Requisitos transversais

### Segurança de conexão e execução

- Credenciais nunca devem ser persistidas em texto puro.
- Não registrar senhas, connection strings completas ou tokens.
- Não enviar credenciais de banco para Supabase ou serviços de IA.
- Usar parâmetros para valores SQL; identificadores devem ser validados/quotados conforme o dialeto.
- Respeitar permissões do usuário no banco.
- Não elevar privilégios automaticamente.
- Distinguir consulta de leitura de comandos com efeitos colaterais; não assumir que todo SELECT é inofensivo.
- Exigir confirmação para ações de alto risco e exibir conexão/servidor/database antes de executar.
- Aplicar timeout, cancelamento e limites de resultados.
- Não compartilhar sessão entre abas sem decisão explícita.

### Compatibilidade e drivers

Antes de adotar um driver, verificar documentação oficial, manutenção, licença, suporte a versões, TLS, autenticação, cancelamento, binários nativos, Electron/Node e empacotamento Windows/macOS/Linux conforme escopo do produto.

Não escolher dependência apenas por popularidade ou facilidade de prototipagem.

### Testes

Testes unitários não substituem testes de integração. Utilizar containers/instâncias descartáveis e fixtures controladas sempre que possível. Nunca apontar testes destrutivos para bancos de clientes.

## 6. Dependências entre fases

- Fase 1 precede todas as alterações.
- Fase 2 depende da aprovação da Fase 1.
- Fase 3 depende da Fase 2 e bloqueia a expansão se houver regressões.
- Fase 4 depende dos contratos e da estratégia de credenciais.
- Fases 5, 6 e 7 dependem da arquitetura e podem ser executadas em sequência.
- Fase 8 depende de contratos estáveis e providers funcionais.
- Fase 9 depende de contexto/dialetos confiáveis e política de segurança.
- Fase 10 acompanha todas as fases e fecha a preparação de release.

## 7. Como executar cada fase

Para cada issue:

1. Inspecionar o código atual e os testes relacionados.
2. Apresentar plano de arquivos e alterações.
3. Implementar em mudanças pequenas e revisáveis.
4. Executar lint, typecheck, build e testes relevantes.
5. Executar testes reais de integração quando aplicável.
6. Registrar resultados reais, falhas e limitações.
7. Atualizar documentação.
8. Não marcar como concluída sem evidências.

A Fase 1 é estritamente investigativa: não modificar código, dependências, configurações ou banco de dados.

## 8. Resultado esperado

O IBForge Studio deverá oferecer uma experiência unificada para administrar múltiplos bancos, mantendo a profundidade das ferramentas existentes de Firebird/InterBase e adicionando providers independentes, editor multidialeto, IA contextual e controles de segurança.

**A prioridade é qualidade e confiança, não quantidade de logos na tela.**
