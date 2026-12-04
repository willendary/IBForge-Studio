import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, 'data');
const WORKSPACE_FILE = path.join(DATA_DIR, 'workspace.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '25mb' }));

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
      const { databases, sqlHistory } = req.body || {};
      if (!Array.isArray(databases)) {
        res.status(400).json({ error: 'Payload inválido: databases deve ser um array.' });
        return;
      }
      fs.writeFileSync(
        WORKSPACE_FILE,
        JSON.stringify({ databases, sqlHistory: Array.isArray(sqlHistory) ? sqlHistory : [] }, null, 2),
        'utf-8'
      );
      res.json({ ok: true, savedAt: new Date().toISOString() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao gravar workspace.' });
    }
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`IBForge Studio server listening on http://localhost:${PORT}`);
  });
}

startServer();
