/**
 * Sobe a API real com banco em memória para os testes de interface (jsdom).
 * Roda em processo separado porque o ambiente jsdom não carrega node:sqlite.
 * TEST_NOW (opcional) fixa a data; escreve a porta na saída padrão.
 */
process.emitWarning = () => {};
const { createContactStore, createContactsServer } = await import('../../server/app.js');

const now = process.env.TEST_NOW ? () => new Date(process.env.TEST_NOW) : undefined;
const store = createContactStore(':memory:', { now });
const server = createContactsServer({ store, apiToken: process.env.TEST_API_TOKEN ?? '', rateLimit: { limit: 10_000, windowMs: 60_000 } });
server.listen(0, '127.0.0.1', () => console.log(`PORT=${server.address().port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
