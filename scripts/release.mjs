import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const pkgPath = path.join(rootDir, 'package.json');
const lockPath = path.join(rootDir, 'package-lock.json');
const updaterPath = path.join(rootDir, 'src', 'engine', 'autoUpdater.ts');
const changelogPath = path.join(rootDir, 'src', 'data', 'changelog.ts');

const PLACEHOLDER_MARKER = '[PREENCHER';
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function fail(message) {
  console.error(`\n[release] ERRO: ${message}\n`);
  process.exit(1);
}

function runGit(args, options = {}) {
  return execFileSync('git', args, {
    cwd: rootDir,
    encoding: 'utf-8',
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });
}

function runNpm(scriptName) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npmCmd, ['run', scriptName], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

function readCurrentVersions() {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
  const pkgVersion = String(pkg.version || '').trim();

  const updaterSrc = fs.readFileSync(updaterPath, 'utf-8');
  const updaterMatch = updaterSrc.match(/export\s+const\s+APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
  const updaterVersion = updaterMatch ? updaterMatch[1].trim() : '';

  const changelogSrc = fs.readFileSync(changelogPath, 'utf-8');
  const arrayIdx = changelogSrc.indexOf('CHANGELOG_RELEASES');
  const afterArray = arrayIdx >= 0 ? changelogSrc.slice(arrayIdx) : changelogSrc;
  const changelogMatch = afterArray.match(/version:\s*['"]([^'"]+)['"]/);
  const changelogVersion = changelogMatch ? changelogMatch[1].trim() : '';

  return {
    pkg,
    pkgVersion,
    updaterSrc,
    updaterVersion,
    changelogSrc,
    changelogVersion,
  };
}

function verifyConsistency(expectedTag = '') {
  const { pkgVersion, updaterVersion, changelogSrc, changelogVersion } = readCurrentVersions();

  if (!SEMVER_RE.test(pkgVersion)) {
    fail(`Versão inválida em package.json: "${pkgVersion}" (esperado X.Y.Z).`);
  }
  if (updaterVersion !== pkgVersion) {
    fail(
      `Versões divergentes: package.json está em "${pkgVersion}", mas src/engine/autoUpdater.ts está em "${updaterVersion}".`
    );
  }
  if (changelogVersion !== pkgVersion) {
    fail(
      `Versões divergentes: package.json está em "${pkgVersion}", mas o topo de src/data/changelog.ts está em "${changelogVersion}".`
    );
  }

  if (expectedTag) {
    const cleanExpected = expectedTag.replace(/^refs\/tags\//, '').trim();
    const expectedTagName = `v${pkgVersion}`;
    if (cleanExpected !== expectedTagName) {
      fail(
        `A tag "${cleanExpected}" não corresponde à versão "${pkgVersion}" configurada nos arquivos (esperado "${expectedTagName}").`
      );
    }
    if (changelogSrc.includes(PLACEHOLDER_MARKER)) {
      fail(
        `src/data/changelog.ts ainda contém texto de rascunho (${PLACEHOLDER_MARKER}). Preencha o changelog antes de publicar.`
      );
    }
  }

  console.log(`[release] OK: versão sincronizada em ${pkgVersion} (package.json, autoUpdater.ts e changelog.ts).`);
  return pkgVersion;
}

function computeNextVersion(current, targetArg) {
  if (SEMVER_RE.test(targetArg)) {
    return targetArg;
  }
  const match = current.match(SEMVER_RE);
  if (!match) {
    fail(`Versão atual "${current}" não segue X.Y.Z.`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (targetArg === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (targetArg === 'minor') return `${major}.${minor + 1}.0`;
  if (targetArg === 'major') return `${major + 1}.0.0`;

  fail(
    `Argumento inválido "${targetArg}". Use X.Y.Z (ex: 1.22.0) ou patch | minor | major.`
  );
}

function prepareRelease(targetArg) {
  const { pkg, pkgVersion, updaterSrc, changelogSrc, changelogVersion } = readCurrentVersions();
  const nextVersion = computeNextVersion(pkgVersion, targetArg);

  // 1. package.json
  pkg.version = nextVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf-8');

  // 2. package-lock.json (root metadata only)
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf-8'));
    lock.version = nextVersion;
    if (lock.packages && lock.packages['']) {
      lock.packages[''].version = nextVersion;
    }
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n', 'utf-8');
  }

  // 3. src/engine/autoUpdater.ts
  const nextUpdaterSrc = updaterSrc.replace(
    /export\s+const\s+APP_VERSION\s*=\s*['"][^'"]+['"];/,
    `export const APP_VERSION = '${nextVersion}';`
  );
  if (nextUpdaterSrc === updaterSrc && pkgVersion !== nextVersion) {
    fail('Não foi possível atualizar APP_VERSION em src/engine/autoUpdater.ts.');
  }
  fs.writeFileSync(updaterPath, nextUpdaterSrc, 'utf-8');

  // 4. src/data/changelog.ts
  if (changelogVersion !== nextVersion) {
    const today = new Date().toISOString().slice(0, 10);
    const eol = changelogSrc.includes('\r\n') ? '\r\n' : '\n';
    const marker = 'export const CHANGELOG_RELEASES: ChangelogRelease[] = [';
    const idx = changelogSrc.indexOf(marker);
    if (idx < 0) {
      fail('Não foi possível localizar CHANGELOG_RELEASES em src/data/changelog.ts.');
    }

    const templateBlock = [
      '',
      '  {',
      `    version: '${nextVersion}',`,
      `    date: '${today}',`,
      `    headline: '${PLACEHOLDER_MARKER}: resumo principal da versão ${nextVersion}]',`,
      '    items: [',
      '      {',
      "        kind: 'feature',",
      `        title: '${PLACEHOLDER_MARKER}: título da novidade ou correção]',`,
      `        description: '${PLACEHOLDER_MARKER}: descrição clara do que mudou para o usuário]',`,
      '      },',
      '    ],',
      '  },',
    ].join(eol);

    const insertPos = idx + marker.length;
    const nextChangelog = changelogSrc.slice(0, insertPos) + templateBlock + changelogSrc.slice(insertPos);
    fs.writeFileSync(changelogPath, nextChangelog, 'utf-8');
  }

  console.log(`\n[release] Versão preparada para v${nextVersion}!`);
  console.log('Arquivos atualizados:');
  console.log('  - package.json');
  console.log('  - package-lock.json');
  console.log('  - src/engine/autoUpdater.ts');
  console.log('  - src/data/changelog.ts');
  console.log('\nPróximos passos:');
  console.log('  1. Edite as notas da versão em src/data/changelog.ts (remova os textos [PREENCHER...]).');
  console.log('  2. Rode: npm run release:publish');
  console.log('     (ele valida os testes, faz o commit, cria a tag v' + nextVersion + ' e envia para o GitHub).\n');
}

function publishRelease() {
  const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (branch !== 'main') {
    fail(`Você está na branch "${branch}". Troque para a branch "main" antes de publicar uma versão.`);
  }

  const version = verifyConsistency();
  const tagName = `v${version}`;

  const { changelogSrc } = readCurrentVersions();
  if (changelogSrc.includes(PLACEHOLDER_MARKER)) {
    fail(
      `src/data/changelog.ts ainda contém rascunho (${PLACEHOLDER_MARKER}). Preencha as notas da versão ${version} antes de publicar.`
    );
  }

  // Ensure only release files are modified (no accidental unrelated dirty files)
  const allowedFiles = new Set([
    'package.json',
    'package-lock.json',
    'src/engine/autoUpdater.ts',
    'src/data/changelog.ts',
  ]);
  const statusLines = runGit(['status', '--porcelain'])
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const unexpected = [];
  for (const line of statusLines) {
    const filePath = line.slice(2).trim().replace(/\\/g, '/');
    if (!allowedFiles.has(filePath)) {
      unexpected.push(filePath);
    }
  }
  if (unexpected.length > 0) {
    fail(
      `Existem alterações não comitadas fora dos arquivos de release:\n  - ${unexpected.join('\n  - ')}\nFaça commit ou reverta esses arquivos antes de rodar release:publish.`
    );
  }

  // Check if tag already exists locally or remotely
  const existingLocalTag = runGit(['tag', '-l', tagName]).trim();
  if (existingLocalTag === tagName) {
    fail(`A tag local "${tagName}" já existe.`);
  }
  const existingRemoteTag = runGit(['ls-remote', '--tags', 'origin', `refs/tags/${tagName}`]).trim();
  if (existingRemoteTag) {
    fail(`A tag "${tagName}" já existe no GitHub (origin).`);
  }

  console.log('[release] Executando validações locais (lint + testes unitários)...');
  runNpm('lint');
  runNpm('test:engine');
  runNpm('test:src');

  if (statusLines.length > 0) {
    console.log(`[release] Criando commit de release para ${tagName}...`);
    const filesToAdd = ['package.json', 'src/engine/autoUpdater.ts', 'src/data/changelog.ts'];
    if (fs.existsSync(lockPath)) {
      filesToAdd.push('package-lock.json');
    }
    runGit(['add', ...filesToAdd], { inherit: true });
    runGit(['commit', '-m', `release: ${tagName}`], { inherit: true });
  }

  console.log(`[release] Criando tag ${tagName}...`);
  runGit(['tag', tagName], { inherit: true });

  console.log('[release] Enviando branch main e tag para o GitHub...');
  runGit(['push', 'origin', 'main'], { inherit: true });
  runGit(['push', 'origin', tagName], { inherit: true });

  console.log(`\n[release] Sucesso! ${tagName} enviada para o GitHub.`);
  console.log('O GitHub Actions agora vai gerar os instaladores (.exe) e publicar a GitHub Release automaticamente.\n');
}

const args = process.argv.slice(2);
if (args.includes('--verify')) {
  const tagIdx = args.indexOf('--tag');
  const expectedTag = tagIdx >= 0 ? args[tagIdx + 1] || '' : '';
  verifyConsistency(expectedTag);
} else if (args.includes('--publish')) {
  publishRelease();
} else if (args.length === 1 && !args[0].startsWith('-')) {
  prepareRelease(args[0].trim());
} else {
  console.log('Uso do utilitário de release do IBForge Studio:');
  console.log('  npm run release -- <X.Y.Z | patch | minor | major>   Prepara os arquivos para nova versão');
  console.log('  npm run release:publish                              Valida, faz commit, cria tag vX.Y.Z e dá push');
  console.log('  npm run release:verify                               Verifica se as versões estão sincronizadas');
  process.exit(args.length === 0 ? 0 : 1);
}
