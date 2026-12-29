# Contribuindo para o IBForge Studio

Guia oficial de fluxo de trabalho, revisão de Pull Requests e liberação de versões do **IBForge Studio**.

---

## 1. Fluxo do Colaborador (Dia a Dia)

As branches `main` e as tags de versão `v*` são protegidas no GitHub. **Nunca programe direto na `main`** e **não altere o número de versão do aplicativo** (`package.json`, `src/engine/autoUpdater.ts` ou `src/data/changelog.ts`) em tarefas normais — o bump de versão é feito apenas pelo mantenedor no momento do release.

### Passo a passo para cada tarefa

1. **Clone o repositório (apenas na primeira vez):**
   ```bash
   git clone https://github.com/willendary/IBForge-Studio.git
   cd IBForge-Studio
   npm install
   ```

2. **Atualize sua `main` e crie uma branch para a tarefa:**
   Use prefixos claros como `feat/` (nova funcionalidade), `fix/` (correção de bug), `refactor/` ou `docs/`:
   ```bash
   git checkout main
   git pull origin main
   git checkout -b feat/nome-da-tarefa
   ```

3. **Desenvolva seguindo os padrões do projeto:**
   - Mantenha lógica pura de domínio (parsers, comparadores, formatadores, diagnósticos) desacoplada de React e coberta por testes unitários (`node:test`).
   - **Nunca** inclua credenciais, chaves de API, arquivos `.env` ou bancos `.fdb`/`.gdb` reais nos commits.

4. **Valide tudo localmente antes de enviar:**
   ```bash
   npm run release:verify
   npm run lint
   npm run test:engine
   npm run test:src
   npm run build
   ```

5. **Faça commit e envie sua branch para o GitHub:**
   ```bash
   git add .
   git commit -m "feat: descrição objetiva do que foi implementado"
   git push -u origin feat/nome-da-tarefa
   ```

6. **Abra o Pull Request:**
   - No GitHub, abra um **Pull Request** da sua branch (`feat/nome-da-tarefa`) apontando para `main`.
   - Descreva o que mudou e como testar.
   - Aguarde os **5 checks automáticos** do GitHub Actions ficarem verdes (`Lint, Unit Tests, Build & Audit`, `Firebird 3.0 / 4.0 / 5.0 Integration` e `build-windows`).
   - Se o revisor pedir ajustes, faça novos commits na **mesma branch** e rode `git push` — o Pull Request será atualizado automaticamente.

---

## 2. Testes de Integração com Firebird Real (Opcional Local)

O CI já executa a suíte de integração contra Firebird 3.0, 4.0 e 5.0 em todo Pull Request. Para rodar localmente (instância local ou Docker):

```bash
export IBFORGE_FB_TEST_HOST=127.0.0.1
export IBFORGE_FB_TEST_PORT=3050
export IBFORGE_FB_TEST_DB=/firebird/data/test.fdb
export IBFORGE_FB_TEST_USER=SYSDBA
export IBFORGE_FB_TEST_PASSWORD=masterkey
npm run test:integration
```

---

## 3. Guia do Mantenedor (Revisão, Merge e Release)

### Revisar e aprovar tarefas de colaboradores

1. **Testar localmente antes de aprovar (opcional):**
   ```powershell
   git fetch origin
   git checkout feat/nome-da-tarefa
   npm install
   npm run electron
   ```
   *(Ao terminar o teste, volte para a `main` com `git checkout main`.)*

2. **Aprovar e fazer Merge no GitHub:**
   - Confira se todos os checks do CI estão verdes (`5/5`).
   - Na aba **Files changed**, clique em **Review changes** → **Approve** → **Submit review**.
   - Clique em **Squash and merge** e depois em **Delete branch**.
   - Atualize sua `main` local:
     ```powershell
     git checkout main
     git pull origin main
     ```
   > Mergear Pull Requests na `main` gera apenas um artefato temporário de desenvolvimento no Actions e **não publica versão nova** para os usuários.

### Liberar uma nova versão oficial (Release + Auto-Updater)

As versões oficiais são publicadas **exclusivamente quando o Administrador envia uma tag `vX.Y.Z`**.

1. **Prepare os arquivos da nova versão** (sincroniza `package.json`, `package-lock.json`, `src/engine/autoUpdater.ts` e cria o bloco em `src/data/changelog.ts`):
   ```powershell
   git checkout main
   git pull origin main
   npm run release -- 1.22.0
   ```
   *(Você também pode usar `npm run release -- patch`, `minor` ou `major`.)*

2. **Preencha as notas da versão** em `src/data/changelog.ts` (substituindo os campos `[PREENCHER...]`).

3. **Publique a versão** (roda lint e testes, cria o commit `release: vX.Y.Z`, cria a tag `vX.Y.Z` e faz push da `main` e da tag):
   ```powershell
   npm run release:publish
   ```
   O workflow **Build Windows EXE** detectará a tag `vX.Y.Z`, gerará os instaladores `Setup.exe` e `Portable.exe` e publicará a **GitHub Release** oficial para o auto-updater.
