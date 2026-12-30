import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createContactStore, createContactsServer } from '../server/app.js';
import { nextBirthday } from '../server/contacts.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
let clock = new Date('2026-12-03T13:00:00Z');
const now = () => clock;

async function start(options = {}) {
  const store = createContactStore(':memory:', { now });
  const server = createContactsServer({ store, rateLimit: { limit: 10_000, windowMs: 60_000 }, ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { body, type, headers = {} } = {}) => {
    const init = { method, headers: { ...headers } };
    if (body !== undefined) {
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
      init.headers['Content-Type'] = type ?? 'application/json';
    }
    const res = await fetch(base + path, init);
    const text = await res.text();
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // texto (vCard, CSV)
    }
    return { status: res.status, headers: res.headers, body: parsed };
  };
  return { store, server, call };
}

describe('contatos', () => {
  let api;
  beforeAll(async () => (api = await start()));
  afterAll(() => api.server.close());

  it('cria com telefones e e-mails normalizados', async () => {
    const r = await api.call('POST', '/api/contacts', {
      body: { name: 'João Conceição', company: 'Rede Sul', phones: ['(19) 99876-5432', { label: 'trabalho', number: '19 3433-1234' }], emails: ['Joao@Exemplo.com.br'], birthday: '1990-12-10' },
    });
    expect(r.status).toBe(201);
    expect(r.headers.get('location')).toBe(`/api/contacts/${r.body.id}`);
    expect(r.body).toMatchObject({
      name: 'João Conceição',
      letter: 'J',
      phones: [
        { label: 'celular', number: '+5519998765432', display: '(19) 99876-5432', whatsapp: 'https://wa.me/5519998765432' },
        { label: 'trabalho', number: '+551934331234', display: '(19) 3433-1234', whatsapp: null },
      ],
      emails: [{ label: 'pessoal', address: 'joao@exemplo.com.br' }],
      nextBirthday: { date: '2026-12-10', inDays: 7, turns: 36 },
    });
    expect((await api.call('GET', `/api/contacts/${r.body.id}`)).body.name).toBe('João Conceição');
  });

  it('422 com o erro de cada campo, 415 sem JSON, 404 e 400', async () => {
    const r = await api.call('POST', '/api/contacts', { body: { name: '', phones: ['(11) 8765-4321'], emails: ['ana@'] } });
    expect(r.status).toBe(422);
    expect(r.body.error.details).toEqual({
      name: 'Informe o nome.',
      'phones.0.number': 'Celular precisa do 9 na frente: são 9 dígitos depois do DDD.',
      'emails.0.address': 'E-mail precisa ter nome, @ e domínio, como ana@exemplo.com.br.',
    });
    expect((await api.call('POST', '/api/contacts', { body: 'name=Ana', type: 'application/x-www-form-urlencoded' })).status).toBe(415);
    expect((await api.call('GET', '/api/contacts/999')).status).toBe(404);
    expect((await api.call('GET', '/api/contacts/abc')).status).toBe(400);
    expect((await api.call('POST', '/api/contacts', { body: { name: 'X', groups: [99] } })).body.error.details).toEqual({ groups: 'Grupo inexistente: 99.' });
  });

  it('avisa sobre duplicado (409) e salva mesmo assim quando pedido', async () => {
    const dup = await api.call('POST', '/api/contacts', { body: { name: 'João C.', phones: ['+55 19 99876-5432'] } });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('possible_duplicate');
    expect(dup.body.error.message).toBe('João Conceição já tem o telefone (19) 99876-5432. Abra o contato existente ou salve mesmo assim.');
    expect(dup.body.error.details.matches).toEqual([{ id: 1, name: 'João Conceição', by: 'phone', value: '(19) 99876-5432' }]);
    const byEmail = await api.call('POST', '/api/contacts', { body: { name: 'Outro', emails: ['JOAO@exemplo.com.br'] } });
    expect(byEmail.body.error.details.matches[0].by).toBe('email');
    const forced = await api.call('POST', '/api/contacts?allowDuplicates=true', { body: { name: 'João C.', phones: ['+55 19 99876-5432'] } });
    expect(forced.status).toBe(201);
    // Editar o duplicado aceito não avisa de novo; um número novo que já é de outro contato, sim
    expect((await api.call('PATCH', `/api/contacts/${forced.body.id}`, { body: { phones: ['(19) 99876-5432', '(11) 97000-0000'] } })).status).toBe(200);
    expect((await api.call('PATCH', `/api/contacts/${forced.body.id}`, { body: { emails: ['joao@exemplo.com.br'] } })).status).toBe(409);
    await api.call('DELETE', `/api/contacts/${forced.body.id}`);
  });

  it('lista com busca sem acento, por dígitos, letra, favoritos e paginação', async () => {
    for (const body of [
      { name: 'Ângela Prado', company: 'Clínica Vida', favorite: true, phones: ['11 98765-4321'] },
      { name: 'Bruno Alves', emails: ['bruno@gmail.com'], notes: 'Conheci no meetup de Node' },
      { name: 'Ana Lúcia', company: 'Aurora', phones: ['21 2555-0000'] },
      { name: '3M do Brasil', company: '3M' },
    ]) {
      expect((await api.call('POST', '/api/contacts', { body })).status).toBe(201);
    }
    const all = (await api.call('GET', '/api/contacts')).body;
    expect(all.items.map((c) => c.name)).toEqual(['3M do Brasil', 'Ana Lúcia', 'Ângela Prado', 'Bruno Alves', 'João Conceição']);
    expect(all).toMatchObject({ total: 5, page: 1, pages: 1, letters: { '#': 1, A: 2, B: 1, J: 1 }, counts: { total: 5, favorites: 1, withBirthday: 1 } });
    expect(all.items[2]).toMatchObject({ phone: { display: '(11) 98765-4321' }, favorite: true, email: null });

    const names = async (qs) => (await api.call('GET', `/api/contacts?${qs}`)).body.items.map((c) => c.name);
    expect(await names('q=conceicao')).toEqual(['João Conceição']);
    expect(await names('q=ANGELA clinica')).toEqual(['Ângela Prado']);
    expect(await names('q=98765')).toEqual(['João Conceição', 'Ângela Prado'].sort((a, b) => a.localeCompare(b)));
    expect(await names(`q=${encodeURIComponent('+55 11 98765')}`)).toEqual(['Ângela Prado']);
    expect(await names('q=meetup')).toEqual(['Bruno Alves']);
    expect(await names('q=gmail')).toEqual(['Bruno Alves']);
    expect(await names('q=100%25')).toEqual([]);
    expect(await names('letter=a')).toEqual(['Ana Lúcia', 'Ângela Prado']);
    expect(await names('favorites=true')).toEqual(['Ângela Prado']);
    expect(await names('sort=company')).toEqual(['3M do Brasil', 'Ana Lúcia', 'Ângela Prado', 'João Conceição', 'Bruno Alves']);
    const page = (await api.call('GET', '/api/contacts?pageSize=2&page=3')).body;
    expect(page).toMatchObject({ total: 5, pages: 3, items: [{ name: 'João Conceição' }] });
    expect((await api.call('GET', '/api/contacts?letter=AB')).status).toBe(400);
    expect((await api.call('GET', '/api/contacts?sort=idade')).status).toBe(400);
    expect((await api.call('GET', '/api/contacts?favorites=talvez')).status).toBe(400);
  });

  it('altera só o que veio e checa duplicado nos números novos', async () => {
    const bruno = (await api.call('GET', '/api/contacts?q=bruno')).body.items[0];
    clock = new Date('2026-12-03T14:00:00Z');
    const r = await api.call('PATCH', `/api/contacts/${bruno.id}`, { body: { jobTitle: 'Dev back-end', birthday: '--02-29' } });
    expect(r.body).toMatchObject({ name: 'Bruno Alves', jobTitle: 'Dev back-end', emails: [{ address: 'bruno@gmail.com' }], nextBirthday: { date: '2027-02-28', turns: null }, updatedAt: '2026-12-03T14:00:00.000Z' });
    expect((await api.call('PATCH', `/api/contacts/${bruno.id}`, { body: { phones: ['(11) 98765-4321'] } })).status).toBe(409);
    expect((await api.call('PATCH', `/api/contacts/${bruno.id}`, { body: { birthday: null } })).body.birthday).toBeNull();
    expect((await api.call('GET', '/api/contacts?sort=recent')).body.items[0].name).toBe('Bruno Alves');
    clock = new Date('2026-12-03T13:00:00Z');
  });

  it('grupos: nomes únicos sem acento/caixa, contagem e apagar mantém os contatos', async () => {
    const g = await api.call('POST', '/api/groups', { body: { name: 'Família', color: 'tomato' } });
    expect(g.status).toBe(201);
    expect((await api.call('POST', '/api/groups', { body: { name: 'familia' } })).status).toBe(409);
    expect((await api.call('POST', '/api/groups', { body: { name: 'X', color: 'roxo' } })).status).toBe(422);
    const ana = (await api.call('GET', '/api/contacts?q=ana lucia')).body.items[0];
    await api.call('PATCH', `/api/contacts/${ana.id}`, { body: { groups: [g.body.id] } });
    expect((await api.call('GET', `/api/contacts?group=${g.body.id}`)).body.items.map((c) => c.name)).toEqual(['Ana Lúcia']);
    expect((await api.call('GET', '/api/groups')).body.items).toEqual([{ id: g.body.id, name: 'Família', color: 'tomato', count: 1 }]);
    expect((await api.call('PATCH', `/api/groups/${g.body.id}`, { body: { name: 'Família Souza', color: 'teal' } })).body).toMatchObject({ name: 'Família Souza', color: 'teal', count: 1 });
    expect((await api.call('DELETE', `/api/groups/${g.body.id}`)).status).toBe(204);
    expect((await api.call('GET', `/api/contacts/${ana.id}`)).body.groups).toEqual([]);
  });

  it('próximos aniversários', async () => {
    const angela = (await api.call('GET', '/api/contacts?q=angela')).body.items[0];
    await api.call('PATCH', `/api/contacts/${angela.id}`, { body: { birthday: '--12-03' } });
    const r = await api.call('GET', '/api/birthdays?days=10');
    expect(r.body).toMatchObject({ today: '2026-12-03', days: 10 });
    expect(r.body.items.map((b) => [b.name, b.inDays, b.turns])).toEqual([
      ['Ângela Prado', 0, null],
      ['João Conceição', 7, 36],
    ]);
    expect(nextBirthday('1990-01-05', '2026-12-31')).toEqual({ date: '2027-01-05', inDays: 5, turns: 37 });
    expect((await api.call('GET', '/api/birthdays?days=0')).status).toBe(400);
  });

  it('exporta vCard e CSV como anexo', async () => {
    const vcf = await api.call('GET', '/api/export?format=vcf');
    expect(vcf.headers.get('content-type')).toBe('text/vcard; charset=utf-8');
    expect(vcf.headers.get('content-disposition')).toBe('attachment; filename="contatos-2026-12-03.vcf"');
    expect(vcf.body.match(/BEGIN:VCARD/g)).toHaveLength(5);
    const csv = await api.call('GET', '/api/export?format=csv');
    expect(csv.body.split('\r\n')[2]).toMatch(/^Ana Lúcia;Aurora;;casa: \(21\) 2555-0000;/);
    const joao = (await api.call('GET', '/api/contacts?q=joao')).body.items[0];
    const one = await api.call('GET', `/api/contacts/${joao.id}/vcard`);
    expect(one.headers.get('content-disposition')).toBe('attachment; filename="joao-conceicao.vcf"');
    expect(one.body).toContain('FN:João Conceição');
    expect((await api.call('GET', '/api/export?format=pdf')).status).toBe(400);
  });

  it('apaga', async () => {
    const m = (await api.call('GET', '/api/contacts?q=3m')).body.items[0];
    expect((await api.call('DELETE', `/api/contacts/${m.id}`)).status).toBe(204);
    expect((await api.call('DELETE', `/api/contacts/${m.id}`)).status).toBe(404);
  });
});

describe('importação', () => {
  let api;
  beforeAll(async () => {
    api = await start();
    await api.call('POST', '/api/contacts', { body: { name: 'Carla (já salva)', emails: ['carla@padariatrigo.com.br'] } });
  });
  afterAll(() => api.server.close());

  it('prévia (dryRun) não grava nada', async () => {
    const r = await api.call('POST', '/api/import?dryRun=true', { body: fixture('android-2.1.vcf'), type: 'text/vcard' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ format: 'vcf', dryRun: true, total: 3, created: 2, duplicates: [], groupsCreated: [] });
    expect(r.body.invalid).toEqual([{ line: 18, name: '', message: 'Cartão sem nome (FN, N ou ORG) ignorado.' }]);
    expect(r.body.warnings).toEqual([{ line: 11, name: 'Pizzaria Bella', message: 'Telefone "12345" ignorado: Telefone brasileiro tem DDD + 8 ou 9 dígitos.' }]);
    expect(r.body.preview[0]).toEqual({ name: 'João Conceição', phone: '(19) 99876-5432', email: 'joao.conceicao@exemplo.com.br' });
    expect((await api.call('GET', '/api/contacts')).body.total).toBe(1);
  });

  it('importa vCard do iPhone criando os grupos', async () => {
    const r = await api.call('POST', '/api/import', { body: fixture('iphone-3.0.vcf'), type: 'text/x-vcard' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ created: 2, groupsCreated: ['Trabalho', 'Freelance'] });
    const ana = (await api.call('GET', '/api/contacts?q=ana maria')).body.items[0];
    const full = (await api.call('GET', `/api/contacts/${ana.id}`)).body;
    expect(full).toMatchObject({ birthday: '--07-21', phones: [{ label: 'celular', number: '+5511987654321' }] });
    expect(full.groups.map((g) => g.name)).toEqual(['Freelance', 'Trabalho']);
  });

  it('importa CSV do Google pulando duplicados (do banco e do próprio arquivo)', async () => {
    const r = await api.call('POST', '/api/import', { body: fixture('google.csv'), type: 'text/csv' });
    expect(r.body).toMatchObject({ format: 'csv', total: 2, created: 1, groupsCreated: [] });
    expect(r.body.duplicates).toEqual([{ line: 2, name: 'Carla Mendes', match: 'Carla (já salva)', by: 'email' }]);
    const again = await api.call('POST', '/api/import?dryRun=true', { body: 'nome;celular\nEva;19 95555-0000\nEva B.;(19) 95555-0000', type: 'text/csv' });
    expect(again.body.duplicates).toEqual([{ line: 3, name: 'Eva B.', match: 'Eva', by: 'arquivo' }]);
  });

  it('detecta o formato em application/octet-stream e avisa dados ruins', async () => {
    const r = await api.call('POST', '/api/import?dryRun=true', { body: fixture('outlook.csv'), type: 'application/octet-stream' });
    expect(r.body.format).toBe('csv');
    expect(r.body.warnings).toEqual([{ line: 3, name: 'Igor Prado', message: 'E-mail "igor@" ignorado: E-mail precisa ter nome, @ e domínio, como ana@exemplo.com.br.' }]);
    expect((await api.call('POST', '/api/import?dryRun=true', { body: 'BEGIN:VCARD\nFN:Zé\nEND:VCARD', type: 'application/octet-stream' })).body.format).toBe('vcf');
  });

  it('recusa tipo de formulário, arquivo vazio e arquivo sem contatos', async () => {
    expect((await api.call('POST', '/api/import', { body: 'nome\nAna', type: 'text/plain' })).status).toBe(415);
    expect((await api.call('POST', '/api/import', { body: '   ', type: 'text/csv' })).status).toBe(400);
    const none = await api.call('POST', '/api/import', { body: 'olá, mundo', type: 'text/vcard' });
    expect(none.status).toBe(422);
    expect(none.body.error.message).toBe('Nenhum cartão BEGIN:VCARD encontrado.');
    expect((await api.call('POST', '/api/import', { body: 'telefone\n11 98765-4321', type: 'text/csv' })).body.error.message).toMatch(/coluna de nome/);
  });
});

describe('token e documentação', () => {
  let api;
  beforeAll(async () => (api = await start({ apiToken: 'segredo-de-teste-123456' })));
  afterAll(() => api.server.close());

  it('exige Bearer quando API_TOKEN existe; health e OpenAPI ficam públicos', async () => {
    expect((await api.call('GET', '/api/contacts')).status).toBe(401);
    expect((await api.call('GET', '/api/contacts', { headers: { Authorization: 'Bearer errado' } })).body.error.code).toBe('invalid_token');
    expect((await api.call('GET', '/api/contacts', { headers: { Authorization: 'Bearer segredo-de-teste-123456' } })).status).toBe(200);
    expect((await api.call('GET', '/api/health')).body).toEqual({ status: 'ok', today: '2026-12-03', auth: true });
    const spec = (await api.call('GET', '/api/openapi.json')).body;
    expect(spec.openapi).toBe('3.1.0');
    expect(Object.keys(spec.paths)).toContain('/api/import');
  });
});
