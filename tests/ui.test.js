// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileText } from '../src/lib/files.js';
import { birthdayText, shortDate, whenText } from '../src/lib/format.js';
import { spawnTestServer } from './helpers/spawn-server.js';

const nodeFetch = globalThis.fetch;
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const submit = (form) => form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
const type = (input, value) => {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const blur = (input) => input.dispatchEvent(new FocusEvent('blur'));
let server;

describe('funções da interface', () => {
  it('textos de aniversário', () => {
    expect(birthdayText('1990-07-21')).toBe('21 de julho de 1990');
    expect(birthdayText('--03-01')).toBe('1 de março');
    expect(whenText({ inDays: 0, turns: 25 })).toBe('hoje · faz 25 anos');
    expect(whenText({ inDays: 1, turns: null })).toBe('amanhã');
    expect(whenText({ inDays: 12, turns: 1 })).toBe('em 12 dias · fará 1 ano');
    expect(shortDate('2026-12-24')).toBe('24/12');
  });

  it('lê CSV salvo pelo Excel (Windows-1252) sem estragar acentos', async () => {
    const latin1 = new Uint8Array([...'Nome;Notas\nJo'].map((c) => c.charCodeAt(0)).concat([0xe3, 0x6f, 0x3b, 0x63, 0xe9, 0x75]));
    expect(await readFileText(new File([latin1], 'excel.csv'))).toBe('Nome;Notas\nJoão;céu');
    expect(await readFileText(new File(['Conceição'], 'utf8.csv'))).toBe('Conceição');
  });
});

describe('página', () => {
  beforeAll(async () => {
    server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'), { TEST_NOW: '2026-12-03T13:00:00Z' });
    globalThis.fetch = (p, init) => nodeFetch(server.base + p, init);
    // jsdom não implementa <dialog> modal nem URLs de blob
    Object.assign(HTMLDialogElement.prototype, {
      showModal() {
        this.setAttribute('open', '');
      },
      close() {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      },
    });
    URL.createObjectURL = vi.fn(() => 'blob:teste');
    URL.revokeObjectURL = vi.fn();
    HTMLAnchorElement.prototype.click = vi.fn();
    window.confirm = vi.fn(() => true);
    // dados iniciais direto na API
    const post = (p, body) => nodeFetch(server.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    const fam = await post('/api/groups', { name: 'Família', color: 'tomato' });
    await post('/api/contacts', { name: 'Ana Maria Souza', company: 'Estúdio Aurora', phones: ['(11) 98765-4321'], emails: ['ana@aurora.com.br'], birthday: '--12-03', groups: [fam.id], favorite: true });
    await post('/api/contacts', { name: 'Bruno Alves', phones: ['(19) 3433-1234'] });
    document.documentElement.innerHTML = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
    await import('../src/main.js');
    await vi.waitFor(() => expect($('#app').dataset.state).toBe('ready'));
  });
  afterAll(() => server?.stop());

  it('lista, contadores, grupos e aniversário de hoje', () => {
    expect($$('#contacts .row__name').map((n) => n.textContent)).toEqual(['Ana Maria Souza ★', 'Bruno Alves']);
    expect($$('#contacts .contacts__letter').map((n) => n.textContent)).toEqual(['A', 'B']);
    expect($('#count-all').textContent).toBe('2');
    expect($('#count-fav').textContent).toBe('1');
    expect($('#group-filters').textContent).toContain('Família1');
    expect($('.bday.is-today .bday__name').textContent).toBe('Ana Maria Souza');
    expect($$('#rail button:not(:disabled)').map((b) => b.textContent)).toEqual(['A', 'B']);
    expect($('#card').classList.contains('card--empty')).toBe(true);
  });

  it('abre a ficha com links de ligar, WhatsApp e e-mail', async () => {
    $('#contacts .row').click();
    await vi.waitFor(() => expect($('#card-name')?.textContent).toBe('Ana Maria Souza'));
    expect(location.hash).toMatch(/^#\/c\/\d+$/);
    expect($('a[href^="tel:"]').getAttribute('href')).toBe('tel:+5511987654321');
    expect($('a[href^="https://wa.me"]').getAttribute('href')).toBe('https://wa.me/5511987654321');
    expect($('a[href^="mailto:"]').textContent).toBe('ana@aurora.com.br');
    expect($('.when').textContent).toBe('hoje');
    expect($('.tag').textContent).toBe('Família');
    expect($('#app').dataset.view).toBe('detail');
  });

  it('busca por pedaço do número e por letra', async () => {
    type($('#search'), '3433');
    await vi.waitFor(() => expect($$('#contacts .row__name').map((n) => n.textContent)).toEqual(['Bruno Alves']));
    expect($('#summary').textContent).toContain('1 contato para “3433”');
    $('#clear-filters').click();
    await vi.waitFor(() => expect($$('#contacts .row')).toHaveLength(2));
    expect($('#search').value).toBe('');
    $('#rail [data-letter="B"]').click();
    await vi.waitFor(() => expect($$('#contacts .row')).toHaveLength(1));
    $('#rail [data-letter="B"]').click();
    await vi.waitFor(() => expect($$('#contacts .row')).toHaveLength(2));
  });

  it('novo contato: valida telefone, sugere e-mail, avisa duplicado e salva mesmo assim', async () => {
    $('#new-contact').click();
    await vi.waitFor(() => expect($('#contact-form')).not.toBeNull());
    expect($('#contacts .row.is-selected')).toBeNull();

    submit($('#contact-form'));
    expect($('[data-error="name"]').textContent).toBe('Informe o nome.');

    $('#f-name').value = 'Ana Souza';
    const phone = $('#f-phones .f-value');
    type(phone, '11 8765-4321');
    expect($('#f-phones .hint').textContent).toBe(''); // não reclama enquanto digita
    blur(phone);
    expect($('#f-phones .hint').textContent).toBe('Celular precisa do 9 na frente: são 9 dígitos depois do DDD.');
    type(phone, '11987654321');
    expect($('#f-phones .hint').textContent).toBe('(11) 98765-4321 · celular');
    blur(phone);
    expect(phone.value).toBe('(11) 98765-4321');

    const email = $('#f-emails .f-value');
    type(email, 'ana@gmial.com');
    blur(email);
    expect($('#f-emails .hint').textContent).toBe('Você quis dizer ana@gmail.com?');
    $('#f-emails .hint .link').click();
    expect(email.value).toBe('ana@gmail.com');

    $('#f-month').value = '07';
    submit($('#contact-form'));
    expect($('[data-error="birthday"]').textContent).toBe('Escolha o dia e o mês.');
    $('#f-day').value = '21';
    $('.groups-pick input').checked = true;

    submit($('#contact-form'));
    await vi.waitFor(() => expect($('#dup').hidden).toBe(false));
    expect($('#dup').textContent).toContain('Ana Maria Souza já tem o telefone (11) 98765-4321');
    $('#save-anyway').click();
    await vi.waitFor(() => expect($('#card-name')?.textContent).toBe('Ana Souza'));
    expect($('.card__section p.typed').textContent).toBe('21 de julho');
    expect($$('#contacts .row')).toHaveLength(3);
    expect($('#group-filters').textContent).toContain('Família2');
  });

  it('erro de campo vindo da API aparece na linha certa', async () => {
    $('#edit-contact').click();
    await vi.waitFor(() => expect($('#contact-form')).not.toBeNull());
    $('[data-add="phone"]').click();
    const rows = $$('#f-phones .repeat__row');
    expect(rows).toHaveLength(2);
    $('.f-value', rows[1]).value = '+12';
    // a validação local também pega; aqui confirmamos a mensagem na segunda linha
    submit($('#contact-form'));
    expect($('.hint', rows[1]).textContent).toMatch(/^Número internacional inválido/);
    expect($('#form-error').textContent).toBe('Confira os campos destacados.');
    $('.remove', rows[1]).click();
    $('#f-notes').value = 'Celular novo';
    submit($('#contact-form'));
    // Ana Souza já foi salva de propósito com o mesmo celular de outra pessoa: editar não avisa de novo
    await vi.waitFor(() => expect($('.notes')?.textContent).toBe('Celular novo'));
  });

  it('favorita, baixa vCard e apaga', async () => {
    $('#toggle-fav').click();
    await vi.waitFor(() => expect($('#toggle-fav').getAttribute('aria-pressed')).toBe('true'));
    expect($('#count-fav').textContent).toBe('2');
    $('#vcard-contact').click();
    await vi.waitFor(() => expect($('#toast').textContent).toBe('Baixado: ana-souza.vcf'));
    $('#delete-contact').click();
    await vi.waitFor(() => expect($$('#contacts .row')).toHaveLength(2));
    expect(window.confirm).toHaveBeenCalledWith('Apagar Ana Souza? Não dá para desfazer.');
    expect(location.hash).toBe('#/');
  });

  it('importa com prévia e cria o grupo do arquivo', async () => {
    $('#open-import').click();
    const vcf = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Carla Mendes\r\nTEL;TYPE=CELL:(19) 98888-7777\r\nCATEGORIES:Clientes\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ana de novo\r\nEMAIL:ana@aurora.com.br\r\nEND:VCARD\r\n';
    const input = $('#import-file');
    Object.defineProperty(input, 'files', { value: [new File([vcf], 'celular.vcf', { type: 'text/vcard' })], configurable: true });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect($('#import-report').hidden).toBe(false));
    expect($$('.report__stats dd').map((d) => d.textContent)).toEqual(['1', '1', '0', '0']);
    expect($('#import-report > p').textContent).toBe('Grupos que serão criados: Clientes');
    expect($('#import-confirm').textContent).toBe('Importar 1 contato');
    expect($$('#contacts .row')).toHaveLength(2); // a prévia não grava
    $('#import-confirm').click();
    await vi.waitFor(() => expect($$('#contacts .row')).toHaveLength(3));
    expect($('#import-dialog').hasAttribute('open')).toBe(false);
    expect($('#toast').textContent).toBe('1 contato importado de celular.vcf.');
    expect($('#group-filters').textContent).toContain('Clientes1');
  });

  it('organiza grupos: cria, renomeia e apaga', async () => {
    $('#manage-groups').click();
    $('#group-name').value = 'Faculdade';
    submit($('#group-new'));
    await vi.waitFor(() => expect($$('#group-editor li[data-id]')).toHaveLength(3));
    const fac = $$('#group-editor li[data-id]').find((li) => $('.g-name', li).value === 'Faculdade');
    $('.g-name', fac).value = 'UNINTER';
    $('.g-name', fac).dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect($('#group-filters').textContent).toContain('UNINTER0'));
    $('#group-name').value = 'uninter';
    submit($('#group-new'));
    await vi.waitFor(() => expect($('#group-error').textContent).toBe('Já existe o grupo "uninter".'));
    const uni = $$('#group-editor li[data-id]').find((li) => $('.g-name', li).value === 'UNINTER');
    $('.remove', uni).click();
    await vi.waitFor(() => expect($('#group-filters').textContent).not.toContain('UNINTER'));
  });

  it('filtra por grupo e por favoritos', async () => {
    $$('#group-filters .filter').find((b) => b.textContent.startsWith('Clientes')).click();
    await vi.waitFor(() => expect($$('#contacts .row__name').map((n) => n.textContent)).toEqual(['Carla Mendes']));
    $('[data-filter="favorites"]').click();
    await vi.waitFor(() => expect($$('#contacts .row__name').map((n) => n.textContent)).toEqual(['Ana Maria Souza ★']));
    $('[data-filter="all"]').click();
    await vi.waitFor(() => expect($$('#contacts .row')).toHaveLength(3));
  });
});

describe('com API_TOKEN', () => {
  let locked;
  beforeAll(async () => {
    locked = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'), { TEST_API_TOKEN: 'token-da-interface-123' });
  });
  afterAll(() => locked?.stop());

  it('pede o token uma vez para várias requisições e o guarda na aba', async () => {
    globalThis.fetch = vi.fn((p, init) => nodeFetch(locked.base + p, init));
    const { request, onTokenNeeded } = await import('../src/lib/api.js');
    const ask = vi.fn(async () => 'token-da-interface-123');
    onTokenNeeded(ask);
    sessionStorage.clear();
    const [a, b] = await Promise.all([request('/api/contacts'), request('/api/groups')]);
    expect(a.total).toBe(0);
    expect(b.items).toEqual([]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('fichario:token')).toBe('token-da-interface-123');
  });
});
