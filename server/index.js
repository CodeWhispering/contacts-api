/**
 * Inicia a API de contatos. Variáveis (veja .env.example):
 *   PORT, HOST, DATABASE_FILE, API_TOKEN, TIME_ZONE, CORS_ORIGINS, RATE_LIMIT, TRUST_PROXY, SERVE_STATIC
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// O módulo node:sqlite ainda é marcado como experimental no Node 22: esconde só esse aviso.
const emitWarning = process.emitWarning;
process.emitWarning = (warning, ...args) => (String(warning).includes('SQLite') ? undefined : emitWarning.call(process, warning, ...args));

const { loadEnvFile } = await import('./http.js');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
await loadEnvFile(resolve(root, '.env'));

const { createContactStore } = await import('./contacts.js');
const { createContactsServer } = await import('./app.js');

const port = Number(process.env.PORT || 3009);
const host = process.env.HOST || '127.0.0.1';
const dbFile = resolve(root, process.env.DATABASE_FILE || 'data/contacts.db');
const apiToken = (process.env.API_TOKEN ?? '').trim();
const timeZone = process.env.TIME_ZONE || 'America/Sao_Paulo';
const dist = resolve(root, 'dist');
const staticDir = process.env.SERVE_STATIC !== 'false' && existsSync(dist) ? dist : null;
const corsOrigins = (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

if (apiToken && apiToken.length < 16) {
  console.error('API_TOKEN precisa ter pelo menos 16 caracteres. Gere um com: node -e "console.log(crypto.randomBytes(24).toString(\'base64url\'))"');
  process.exit(1);
}

try {
  Intl.DateTimeFormat('pt-BR', { timeZone });
} catch {
  console.error(`TIME_ZONE inválido: ${timeZone}`);
  process.exit(1);
}

const store = createContactStore(dbFile, { timeZone });
const server = createContactsServer({
  store,
  apiToken,
  staticDir,
  corsOrigins,
  trustProxy: process.env.TRUST_PROXY === 'true',
  rateLimit: { limit: Number(process.env.RATE_LIMIT || 120), windowMs: 60_000 },
});

// exposto na rede sem chave, não sobe: avisar no console não basta
if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !apiToken) {
  console.error('HOST não é local: defina API_TOKEN (16+ caracteres). Sem ele, qualquer um na rede lê e altera os contatos.');
  process.exit(1);
}
server.listen(port, host, () => {
  const base = `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`;
  console.log(`API de contatos em ${base}/api (banco: ${dbFile}, ${store.counts().total} contatos)`);
  if (!apiToken) console.log('API_TOKEN não definido: a API está aberta. Defina um token antes de expor na rede.');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () =>
    server.close(() => {
      store.close();
      process.exit(0);
    }),
  );
}
