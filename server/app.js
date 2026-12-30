/**
 * API REST de contatos (Fichário).
 *
 * Contatos:  GET/POST /api/contacts · GET/PATCH/DELETE /api/contacts/:id · GET /api/contacts/:id/vcard
 * Grupos:    GET/POST /api/groups · PATCH/DELETE /api/groups/:id
 * Arquivos:  GET /api/export?format=vcf|csv · POST /api/import (text/vcard ou text/csv; ?dryRun=true)
 * Outros:    GET /api/birthdays · GET /api/health · GET /api/openapi.json (os dois últimos sempre públicos)
 *
 * Com API_TOKEN definido, as rotas exigem "Authorization: Bearer <token>".
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { MAX_IMPORT, SORTS } from './contacts.js';
import { parseContactsCsv, toCsv } from './csv.js';
import { HttpError, createHttpServer, createRouter, intParam, readJson, readText, sendJson, sendText } from './http.js';
import { openApiSpec } from './openapi.js';
import { fold } from './shared/text.js';
import { parseVCards, toVCard } from './vcard.js';

const PUBLIC = new Set(['/api/health', '/api/openapi.json']);
const digest = (s) => createHash('sha256').update(String(s)).digest();
const IMPORT_LIMIT = 2 * 1024 * 1024;

export function createAuth(token) {
  const expected = token ? digest(token) : null;
  return (req, pathname) => {
    if (!expected || PUBLIC.has(pathname)) return;
    const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
    if (!m) throw new HttpError(401, 'missing_token', 'Envie o token no cabeçalho Authorization: Bearer <token>.');
    if (!timingSafeEqual(digest(m[1].trim()), expected)) throw new HttpError(401, 'invalid_token', 'Token inválido.');
  };
}

function parseId(raw, what = 'id') {
  if (!/^\d{1,9}$/.test(String(raw))) throw new HttpError(400, 'invalid_id', `O ${what} deve ser um número inteiro.`);
  return Number(raw);
}

function boolParam(query, name) {
  const raw = query.get(name);
  if (raw === null || raw === '' || raw === 'false' || raw === '0') return false;
  if (raw === 'true' || raw === '1') return true;
  throw new HttpError(400, 'invalid_parameter', `"${name}" deve ser true ou false.`, { parameter: name });
}

function optionalId(query, name) {
  const raw = query.get(name);
  return raw === null || raw === '' ? undefined : parseId(raw, name);
}

/** "Ana Conceição" → "ana-conceicao" (nome de arquivo seguro). */
export function fileSlug(name) {
  return fold(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'contato';
}

const attachment = (filename) => ({ 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });

/** Formato da importação: ?format, depois Content-Type. Exige um tipo que formulários de outros sites não enviam. */
function importFormat(req, query) {
  const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  const allowed = { 'text/vcard': 'vcf', 'text/x-vcard': 'vcf', 'text/directory': 'vcf', 'text/csv': 'csv', 'application/octet-stream': null };
  if (!Object.hasOwn(allowed, type)) {
    throw new HttpError(415, 'unsupported_media_type', 'Envie o arquivo com Content-Type text/vcard, text/csv ou application/octet-stream.');
  }
  const format = query.get('format') || allowed[type];
  if (format && !['vcf', 'csv'].includes(format)) throw new HttpError(400, 'invalid_parameter', '"format" deve ser vcf ou csv.', { parameter: 'format' });
  return format;
}

export function createContactsServer({ store, apiToken = '', staticDir = null, corsOrigins = [], rateLimit, trustProxy = false, now }) {
  const auth = createAuth(apiToken);
  const guard =
    (handler) =>
    async (ctx) => {
      auth(ctx.req, ctx.url.pathname);
      return handler(ctx);
    };

  const router = createRouter()
    .get('/api/health', ({ res }) => sendJson(res, 200, { status: 'ok', today: store.today(), auth: Boolean(apiToken) }))
    .get('/api/openapi.json', ({ res }) => sendJson(res, 200, openApiSpec, { 'Cache-Control': 'public, max-age=3600' }))

    // ------------------------------------------------------------ contatos
    .get(
      '/api/contacts',
      guard(({ res, query }) => {
        const sort = query.get('sort') || 'name';
        if (!SORTS.includes(sort)) throw new HttpError(400, 'invalid_parameter', `"sort" deve ser um de: ${SORTS.join(', ')}.`, { parameter: 'sort' });
        const letter = (query.get('letter') ?? '').toUpperCase();
        if (letter && !/^[A-Z#]$/.test(letter)) throw new HttpError(400, 'invalid_parameter', '"letter" deve ser uma letra de A a Z ou #.', { parameter: 'letter' });
        const q = (query.get('q') ?? '').trim();
        if (q.length > 100) throw new HttpError(400, 'invalid_parameter', '"q" pode ter no máximo 100 caracteres.', { parameter: 'q' });
        const result = store.listContacts({
          q,
          letter: letter || undefined,
          sort,
          group: optionalId(query, 'group'),
          favorites: boolParam(query, 'favorites'),
          page: intParam(query, 'page', { min: 1, max: 10_000, fallback: 1 }),
          pageSize: intParam(query, 'pageSize', { min: 1, max: 100, fallback: 50 }),
        });
        sendJson(res, 200, { ...result, counts: store.counts() });
      }),
    )
    .post(
      '/api/contacts',
      guard(async ({ req, res, query }) => {
        const contact = store.createContact(await readJson(req, { limit: 32 * 1024 }), { allowDuplicates: boolParam(query, 'allowDuplicates') });
        sendJson(res, 201, contact, { Location: `/api/contacts/${contact.id}` });
      }),
    )
    .get(
      '/api/contacts/:id',
      guard(({ res, params }) => sendJson(res, 200, store.getContact(parseId(params.id)))),
    )
    .patch(
      '/api/contacts/:id',
      guard(async ({ req, res, params, query }) => {
        sendJson(res, 200, store.updateContact(parseId(params.id), await readJson(req, { limit: 32 * 1024 }), { allowDuplicates: boolParam(query, 'allowDuplicates') }));
      }),
    )
    .delete(
      '/api/contacts/:id',
      guard(({ res, params }) => {
        store.deleteContact(parseId(params.id));
        res.writeHead(204).end();
      }),
    )
    .get(
      '/api/contacts/:id/vcard',
      guard(({ res, params }) => {
        const contact = store.getContact(parseId(params.id));
        sendText(res, 200, toVCard(contact), 'text/vcard; charset=utf-8', attachment(`${fileSlug(contact.name)}.vcf`));
      }),
    )

    // ------------------------------------------------------------ grupos
    .get(
      '/api/groups',
      guard(({ res }) => sendJson(res, 200, { items: store.listGroups() })),
    )
    .post(
      '/api/groups',
      guard(async ({ req, res }) => {
        const group = store.createGroup(await readJson(req));
        sendJson(res, 201, group, { Location: `/api/groups/${group.id}` });
      }),
    )
    .patch(
      '/api/groups/:id',
      guard(async ({ req, res, params }) => sendJson(res, 200, store.updateGroup(parseId(params.id), await readJson(req)))),
    )
    .delete(
      '/api/groups/:id',
      guard(({ res, params }) => {
        store.deleteGroup(parseId(params.id));
        res.writeHead(204).end();
      }),
    )

    // ------------------------------------------------------------ aniversários
    .get(
      '/api/birthdays',
      guard(({ res, query }) => {
        const days = intParam(query, 'days', { min: 1, max: 366, fallback: 30 });
        sendJson(res, 200, { today: store.today(), days, items: store.birthdays({ days }) });
      }),
    )

    // ------------------------------------------------------------ arquivos
    .get(
      '/api/export',
      guard(({ res, query }) => {
        const format = query.get('format') || 'vcf';
        if (!['vcf', 'csv'].includes(format)) throw new HttpError(400, 'invalid_parameter', '"format" deve ser vcf ou csv.', { parameter: 'format' });
        const contacts = store.exportContacts({ group: optionalId(query, 'group') });
        const name = `contatos-${store.today()}.${format}`;
        if (format === 'csv') sendText(res, 200, toCsv(contacts), 'text/csv; charset=utf-8', attachment(name));
        else sendText(res, 200, contacts.map(toVCard).join(''), 'text/vcard; charset=utf-8', attachment(name));
      }),
    )
    .post(
      '/api/import',
      guard(async ({ req, res, query }) => {
        let format = importFormat(req, query);
        const dryRun = boolParam(query, 'dryRun');
        const text = await readText(req, { limit: IMPORT_LIMIT });
        if (!text.trim()) throw new HttpError(400, 'empty_file', 'O arquivo está vazio.');
        format ??= /^\s*BEGIN:VCARD/im.test(text.slice(0, 2000)) ? 'vcf' : 'csv';
        const parsed = format === 'vcf' ? parseVCards(text) : parseContactsCsv(text);
        if (!parsed.cards.length && !parsed.errors.some((e) => /ignorad/.test(e.message))) {
          const reason = parsed.errors[0]?.message ?? (format === 'vcf' ? 'Nenhum cartão BEGIN:VCARD encontrado.' : 'Nenhuma linha de contato encontrada.');
          throw new HttpError(422, 'nothing_to_import', reason, { format });
        }
        const report = store.importCards(parsed, { dryRun });
        sendJson(res, dryRun ? 200 : 201, { format, maxContacts: MAX_IMPORT, ...report });
      }),
    );

  return createHttpServer({ router, staticDir, corsOrigins, rateLimit, trustProxy, now });
}

export { createContactStore } from './contacts.js';
