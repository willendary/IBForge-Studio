import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const { createAiProvider } = require('./electron/aiProvider.cjs');
const DATA_DIR = process.env.IBFORGE_DATA_DIR
  ? path.resolve(process.env.IBFORGE_DATA_DIR)
  : path.resolve(__dirname, '.local');
const WORKSPACE_FILE = path.join(DATA_DIR, 'workspace.json');
const AI_CONFIG_FILE = path.join(DATA_DIR, 'ai-config.json');

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const LOCAL_TOKEN_COOKIE = 'ibforge_local_token';
const LOCAL_TOKEN = crypto.randomBytes(32).toString('hex');

function hostnameFromHostHeader(hostHeader: string): string {
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function cookieValue(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return '';
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || '127.0.0.1';

  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  // Only answer requests addressed to this machine. This blocks DNS-rebinding
  // and LAN access even if the server is accidentally bound to another interface.
  app.use((req, res, next) => {
    const hostname = hostnameFromHostHeader(String(req.headers.host || ''));
    if (!LOCAL_HOSTS.has(hostname)) {
      res.status(403).json({ error: 'Origem não permitida.' });
      return;
    }
    if (!cookieValue(req.headers.cookie, LOCAL_TOKEN_COOKIE)) {
      res.cookie(LOCAL_TOKEN_COOKIE, LOCAL_TOKEN, {
        httpOnly: true,
        sameSite: 'strict',
        secure: false,
        path: '/',
      });
    }
    next();
  });

  // The API is only reachable by a browser that already holds the local token
  // cookie set above; cross-site pages cannot read or send it (SameSite=Strict).
  app.use('/api', (req, res, next) => {
    if (cookieValue(req.headers.cookie, LOCAL_TOKEN_COOKIE) !== LOCAL_TOKEN) {
      res.status(401).json({ error: 'Sessão local inválida. Recarregue a página.' });
      return;
    }
    next();
  });

  // Persistent Firebird workspace API (stores registered .fdb catalogs & SQL history on disk)
  app.get('/api/workspace', (_req, res) => {
    try {
      ensureDataDir();
      if (!fs.existsSync(WORKSPACE_FILE)) {
        res.status(204).end();
        return;
      }
      const raw = fs.readFileSync(WORKSPACE_FILE, 'utf-8');
      res.json(JSON.parse(raw));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao ler workspace.' });
    }
  });

  app.put('/api/workspace', (req, res) => {
    try {
      ensureDataDir();
      const { databases, databaseFolders, sqlHistory } = req.body || {};
      if (!Array.isArray(databases)) {
        res.status(400).json({ error: 'Payload inválido: databases deve ser um array.' });
        return;
      }
      const nextWorkspace = {
        databases,
        databaseFolders: Array.isArray(databaseFolders) ? databaseFolders : [],
        sqlHistory: Array.isArray(sqlHistory) ? sqlHistory : [],
        updatedAt: new Date().toISOString(),
      };
      const tmpWorkspaceFile = `${WORKSPACE_FILE}.tmp`;
      fs.writeFileSync(tmpWorkspaceFile, JSON.stringify(nextWorkspace, null, 2), 'utf-8');
      fs.renameSync(tmpWorkspaceFile, WORKSPACE_FILE);
      res.json({ ok: true, savedAt: nextWorkspace.updatedAt });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao gravar workspace.' });
    }
  });

  // Safe GitHub Releases proxy for Auto-Updater in Web mode
  app.get('/api/check-update', async (req, res) => {
    try {
      const repo = String(req.query.repo || '').trim();
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
        res.status(400).json({ ok: false, error: 'Repositório inválido. Use o formato usuario/repositorio.' });
        return;
      }
      const ghRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: {
          'User-Agent': 'IBForge-Studio-Updater',
          Accept: 'application/vnd.github+json',
        },
      });
      if (!ghRes.ok) {
        res.status(ghRes.status).json({
          ok: false,
          error:
            ghRes.status === 404
              ? 'Nenhuma Release publicada neste repositório ainda (crie uma tag v1.1.0 no GitHub para publicar o .exe).'
              : `GitHub API retornou HTTP ${ghRes.status}.`,
        });
        return;
      }
      const release = await ghRes.json();
      res.json({ ok: true, release });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Erro ao consultar atualizações.' });
    }
  });

  // Real OpenCode / Ollama / OpenAI-compatible AI Assistant proxy routes
  const aiProvider = createAiProvider({
    configFile: AI_CONFIG_FILE,
    allowLocalCipher: true,
    env: process.env,
  });

  app.get('/api/ai/config', (_req, res) => {
    try {
      res.json({ ok: true, config: aiProvider.getConfig() });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Erro ao ler configuração IA.' });
    }
  });

  app.post('/api/ai/config', (req, res) => {
    try {
      ensureDataDir();
      const result = aiProvider.setConfig(req.body || {});
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Erro ao salvar configuração IA.' });
    }
  });

  app.post('/api/ai/test', async (req, res) => {
    try {
      const result = await aiProvider.testConnection(req.body || {});
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Erro ao testar conexão IA.' });
    }
  });

  app.post('/api/ai/models', async (req, res) => {
    try {
      const result = await aiProvider.listModels(req.body || {});
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Erro ao listar modelos IA.' });
    }
  });

  app.post('/api/ai/chat', async (req, res) => {
    try {
      const result = await aiProvider.chat(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Erro na requisição de chat IA.' });
    }
  });

  app.post('/api/ai/cancel', (req, res) => {
    const requestId = req.body && typeof req.body.requestId === 'string' ? req.body.requestId : '';
    res.json(aiProvider.cancelRequest(requestId));
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`IBForge Studio server listening on http://${HOST}:${PORT}`);
  });
}

startServer();
