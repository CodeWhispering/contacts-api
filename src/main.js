import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource/public-sans/400.css';
import '@fontsource/public-sans/600.css';
import '@fontsource/public-sans/700.css';
import '@fontsource/courier-prime/400.css';
import '@fontsource/courier-prime/700.css';
import './style.css';

import { EMAIL_LABELS, PHONE_LABELS } from '../server/shared/contact.js';
import { EmailError, parseEmail, suggestEmail } from '../server/shared/email.js';
import { PhoneError, parsePhone } from '../server/shared/phone.js';
import { initials } from '../server/shared/text.js';
import { ApiError, download, onTokenNeeded, request } from './lib/api.js';
import { readFileText } from './lib/files.js';
import { EMAIL_LABEL, GROUP_COLORS, MONTHS, PHONE_LABEL, birthdayText, plural, shortDate, whenText } from './lib/format.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'];
const PAGE_SIZE = 50;
const MAX_FILE = 2 * 1024 * 1024;

const state = {
  q: '',
  letter: '',
  group: null,
  favorites: false,
  sort: 'name',
  page: 1,
  pages: 1,
  items: [],
  letters: {},
  groups: [],
  selected: null, // id aberto
  contact: null,
  mode: 'empty', // empty | view | edit | new
};

/** Cria elementos sem innerHTML (os dados vêm de pessoas). */
function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

let toastTimer;
function toast(message) {
  const t = $('#toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
}

function showError(error) {
  toast(error instanceof ApiError ? error.message : 'Algo deu errado. Tente de novo.');
  if (!(error instanceof ApiError)) console.error(error);
}

const groupById = (id) => state.groups.find((g) => g.id === id);
const swatch = (color) => h('span', { class: 'dot', style: `--c:${GROUP_COLORS[color] ?? GROUP_COLORS.slate}`, 'aria-hidden': 'true' });

// ------------------------------------------------------------------ lateral

async function loadGroups() {
  state.groups = (await request('/api/groups')).items;
  renderGroups();
}

function renderGroups() {
  $('#group-filters').replaceChildren(
    ...state.groups.map((g) =>
      h(
        'button',
        { type: 'button', class: `filter${state.group === g.id ? ' is-active' : ''}`, dataset: { group: g.id } },
        h('span', {}, swatch(g.color), g.name),
        h('span', { class: 'filter__count' }, String(g.count)),
      ),
    ),
    state.groups.length ? '' : h('p', { class: 'side__hint' }, 'Nenhum grupo ainda.'),
  );
  $$('#filters [data-filter]').forEach((b) => b.classList.toggle('is-active', (b.dataset.filter === 'all' && !state.favorites && state.group === null) || (b.dataset.filter === 'favorites' && state.favorites)));
}

async function loadBirthdays() {
  const { items } = await request('/api/birthdays?days=30');
  $('#birthdays').replaceChildren(
    ...items.slice(0, 6).map((b) =>
      h(
        'li',
        {},
        h(
          'button',
          { type: 'button', class: `bday${b.inDays === 0 ? ' is-today' : ''}`, dataset: { open: b.id } },
          h('span', { class: 'bday__date' }, shortDate(b.date)),
          h('span', { class: 'bday__name' }, b.name),
          h('span', { class: 'bday__when' }, b.inDays === 0 ? 'hoje' : b.inDays === 1 ? 'amanhã' : `em ${b.inDays} dias`),
        ),
      ),
    ),
    items.length ? '' : h('li', { class: 'side__hint' }, 'Nenhum nos próximos 30 dias.'),
  );
}

// ------------------------------------------------------------------ lista

function listQuery(page) {
  const p = new URLSearchParams({ sort: state.sort, page: String(page), pageSize: String(PAGE_SIZE) });
  if (state.q) p.set('q', state.q);
  if (state.letter) p.set('letter', state.letter);
  if (state.group !== null) p.set('group', String(state.group));
  if (state.favorites) p.set('favorites', 'true');
  return `/api/contacts?${p}`;
}

let listRequest = 0;
async function loadList({ append = false } = {}) {
  const ticket = ++listRequest;
  const page = append ? state.page + 1 : 1;
  const data = await request(listQuery(page));
  if (ticket !== listRequest) return; // resposta velha (a pessoa continuou digitando)
  state.items = append ? [...state.items, ...data.items] : data.items;
  state.page = data.page;
  state.pages = data.pages;
  state.letters = data.letters;
  $('#count-all').textContent = data.counts.total.toLocaleString('pt-BR');
  $('#count-fav').textContent = data.counts.favorites.toLocaleString('pt-BR');
  renderList(data);
}

function renderList({ total, counts }) {
  const rows = [];
  let lastLetter = null;
  for (const c of state.items) {
    if (state.sort === 'name' && c.letter !== lastLetter) {
      rows.push(h('li', { class: 'contacts__letter', 'aria-hidden': 'true' }, c.letter));
      lastLetter = c.letter;
    }
    const first = c.groups.map(groupById).find(Boolean);
    rows.push(
      h(
        'li',
        {},
        h(
          'button',
          { type: 'button', class: `row${state.selected === c.id ? ' is-selected' : ''}`, dataset: { open: c.id }, 'aria-current': state.selected === c.id ? 'true' : null },
          h('span', { class: 'avatar', style: first ? `--c:${GROUP_COLORS[first.color]}` : null, 'aria-hidden': 'true' }, initials(c.name)),
          h(
            'span',
            { class: 'row__main' },
            h('span', { class: 'row__name' }, c.name, c.favorite ? h('span', { class: 'star', title: 'Favorito' }, ' ★') : ''),
            h('span', { class: 'row__sub' }, [c.jobTitle, c.company].filter(Boolean).join(' · ') || c.email || ''),
          ),
          c.phone ? h('span', { class: 'row__phone' }, c.phone.display) : '',
        ),
      ),
    );
  }
  $('#contacts').replaceChildren(...rows);
  $('#more').hidden = state.page >= state.pages;

  const filtered = state.q || state.letter || state.group !== null || state.favorites;
  const parts = [plural(total, 'contato', 'contatos')];
  if (state.q) parts.push(`para “${state.q}”`);
  if (state.letter) parts.push(`na letra ${state.letter}`);
  if (state.group !== null) parts.push(`em ${groupById(state.group)?.name ?? 'grupo'}`);
  if (state.favorites) parts.push('favoritos');
  $('#summary').replaceChildren(parts.join(' '), filtered ? h('button', { type: 'button', class: 'link', id: 'clear-filters' }, 'limpar') : '');

  const empty = $('#empty');
  empty.hidden = total > 0;
  if (!total) {
    empty.replaceChildren(
      counts.total
        ? h('p', {}, 'Nada encontrado com esses filtros.')
        : h('div', {}, h('p', { class: 'empty__title' }, 'O fichário está vazio.'), h('p', {}, 'Crie o primeiro contato ou importe o arquivo .vcf/.csv do seu celular ou do Google.')),
    );
  }

  $('#rail').replaceChildren(
    ...LETTERS.map((l) =>
      h('button', { type: 'button', class: state.letter === l ? 'is-active' : '', disabled: !state.letters[l] && state.letter !== l, dataset: { letter: l }, 'aria-pressed': String(state.letter === l), title: state.letters[l] ? plural(state.letters[l], 'contato', 'contatos') : null }, l),
    ),
  );
}

let searchTimer;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = e.target.value.trim();
    loadList().catch(showError);
  }, 200);
});

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) {
    e.preventDefault();
    $('#search').focus();
  }
});

$('#sort').addEventListener('change', (e) => {
  state.sort = e.target.value;
  loadList().catch(showError);
});

$('#more').addEventListener('click', () => loadList({ append: true }).catch(showError));

$('#rail').addEventListener('click', (e) => {
  const b = e.target.closest('[data-letter]');
  if (!b) return;
  state.letter = state.letter === b.dataset.letter ? '' : b.dataset.letter;
  loadList().catch(showError);
});

$('.list').addEventListener('click', (e) => {
  if (e.target.closest('#clear-filters')) {
    Object.assign(state, { q: '', letter: '', group: null, favorites: false });
    $('#search').value = '';
    renderGroups();
    loadList().catch(showError);
  }
});

$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter],[data-group]');
  if (!b) return;
  if (b.dataset.filter === 'all') Object.assign(state, { group: null, favorites: false });
  else if (b.dataset.filter === 'favorites') Object.assign(state, { favorites: !state.favorites, group: null });
  else state.group = state.group === Number(b.dataset.group) ? null : Number(b.dataset.group);
  if (b.dataset.group) state.favorites = false;
  renderGroups();
  loadList().catch(showError);
});

document.addEventListener('click', (e) => {
  const open = e.target.closest('[data-open]');
  if (open) location.hash = `#/c/${open.dataset.open}`;
});

// ------------------------------------------------------------------ ficha

function setView(view) {
  $('#app').dataset.view = view;
}

async function openContact(id) {
  try {
    state.contact = await request(`/api/contacts/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      toast('Esse contato não existe mais.');
      location.hash = '#/';
      return;
    }
    throw error;
  }
  state.selected = id;
  state.mode = 'view';
  renderCard();
  $$('#contacts .row').forEach((r) => {
    const on = Number(r.dataset.open) === id;
    r.classList.toggle('is-selected', on);
    if (on) r.setAttribute('aria-current', 'true');
    else r.removeAttribute('aria-current');
  });
  setView('detail');
}

function renderEmptyCard() {
  state.mode = 'empty';
  state.selected = null;
  state.contact = null;
  $('#card').className = 'card card--empty';
  $('#card').replaceChildren(
    h('p', { class: 'card__kicker' }, 'Fichário'),
    h('p', { class: 'card__blank' }, 'Escolha um contato na lista ou crie um novo.'),
    h('p', { class: 'muted' }, 'Dica: aperte / para buscar. A busca acha nomes sem acento e pedaços do número, como “98765”.'),
  );
  setView('list');
}

function section(title, ...content) {
  return h('section', { class: 'card__section' }, h('h3', {}, title), ...content);
}

function copyButton(text, label) {
  return h(
    'button',
    {
      type: 'button',
      class: 'chip-btn',
      'aria-label': `Copiar ${label}`,
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(text);
          toast('Copiado.');
        } catch {
          toast('Não deu para copiar. Selecione e copie à mão.');
        }
      },
    },
    'copiar',
  );
}

function renderCard() {
  const c = state.contact;
  $('#card').className = 'card';
  $('#card').replaceChildren(
    h('span', { class: 'card__tab', 'aria-hidden': 'true' }, c.letter),
    h(
      'header',
      { class: 'card__head' },
      h('div', {}, h('h2', { class: 'card__name', id: 'card-name' }, c.name), [c.jobTitle, c.company].some(Boolean) ? h('p', { class: 'card__role' }, [c.jobTitle, c.company].filter(Boolean).join(' · ')) : ''),
      h(
        'button',
        { type: 'button', class: `fav${c.favorite ? ' is-on' : ''}`, id: 'toggle-fav', 'aria-pressed': String(c.favorite), title: c.favorite ? 'Tirar dos favoritos' : 'Marcar como favorito' },
        c.favorite ? '★' : '☆',
      ),
    ),
    c.phones.length
      ? section(
          'Telefones',
          h(
            'ul',
            { class: 'lines' },
            c.phones.map((p) =>
              h(
                'li',
                {},
                h('a', { class: 'typed', href: `tel:${p.number}` }, p.display),
                h('span', { class: 'label' }, PHONE_LABEL[p.label] ?? p.label),
                h('span', { class: 'line__actions' }, p.whatsapp ? h('a', { class: 'chip-btn', href: p.whatsapp, target: '_blank', rel: 'noopener' }, 'WhatsApp') : '', copyButton(p.display, p.display)),
              ),
            ),
          ),
        )
      : '',
    c.emails.length
      ? section(
          'E-mails',
          h(
            'ul',
            { class: 'lines' },
            c.emails.map((e) => h('li', {}, h('a', { class: 'typed', href: `mailto:${e.address}` }, e.address), h('span', { class: 'label' }, EMAIL_LABEL[e.label] ?? e.label), h('span', { class: 'line__actions' }, copyButton(e.address, e.address)))),
          ),
        )
      : '',
    c.birthday ? section('Aniversário', h('p', { class: 'typed' }, birthdayText(c.birthday)), h('p', { class: `when${c.nextBirthday.inDays === 0 ? ' is-today' : ''}` }, whenText(c.nextBirthday))) : '',
    c.groups.length ? section('Grupos', h('p', { class: 'tags' }, c.groups.map((g) => h('span', { class: 'tag', style: `--c:${GROUP_COLORS[g.color]}` }, g.name)))) : '',
    c.notes ? section('Notas', h('p', { class: 'notes' }, c.notes)) : '',
    !c.phones.length && !c.emails.length && !c.birthday && !c.notes ? h('p', { class: 'muted card__section' }, 'Sem telefone, e-mail ou notas ainda.') : '',
    h(
      'footer',
      { class: 'card__foot' },
      h('button', { type: 'button', class: 'btn btn--ink', id: 'edit-contact' }, 'Editar'),
      h('button', { type: 'button', class: 'btn', id: 'vcard-contact' }, 'Baixar vCard'),
      h('button', { type: 'button', class: 'btn btn--danger', id: 'delete-contact' }, 'Apagar'),
      h('p', { class: 'card__meta' }, `Atualizado em ${new Date(c.updatedAt).toLocaleDateString('pt-BR')}`),
    ),
  );
}

$('#card').addEventListener('click', async (e) => {
  const c = state.contact;
  try {
    if (e.target.closest('#toggle-fav')) {
      state.contact = await request(`/api/contacts/${c.id}`, { method: 'PATCH', body: { favorite: !c.favorite } });
      renderCard();
      await loadList();
    } else if (e.target.closest('#edit-contact')) {
      renderForm(c);
    } else if (e.target.closest('#vcard-contact')) {
      toast(`Baixado: ${await download(`/api/contacts/${c.id}/vcard`)}`);
    } else if (e.target.closest('#delete-contact')) {
      if (!confirm(`Apagar ${c.name}? Não dá para desfazer.`)) return;
      await request(`/api/contacts/${c.id}`, { method: 'DELETE' });
      toast(`${c.name} foi apagado.`);
      location.hash = '#/';
      await Promise.all([loadList(), loadGroups(), loadBirthdays()]);
    } else if (e.target.closest('#cancel-edit')) {
      if (state.contact) {
        state.mode = 'view';
        renderCard();
      } else location.hash = '#/';
    }
  } catch (error) {
    showError(error);
  }
});

$('#back').addEventListener('click', () => (location.hash = '#/'));

// ------------------------------------------------------------------ formulário

function phoneRow(phone = { label: '', number: '' }) {
  const row = h(
    'div',
    { class: 'repeat__row', dataset: { kind: 'phone' } },
    h('select', { class: 'f-label', 'aria-label': 'Tipo de telefone', dataset: { touched: phone.label ? '1' : '' } }, PHONE_LABELS.map((l) => h('option', { value: l, selected: l === (phone.label || 'celular') }, PHONE_LABEL[l]))),
    h('input', { class: 'f-value typed', inputmode: 'tel', autocomplete: 'off', 'aria-label': 'Número', placeholder: '(11) 98765-4321', value: phone.display ?? phone.number }),
    h('button', { type: 'button', class: 'remove', 'aria-label': 'Remover telefone' }, '×'),
    h('small', { class: 'hint' }),
  );
  return row;
}

function emailRow(email = { label: 'pessoal', address: '' }) {
  return h(
    'div',
    { class: 'repeat__row', dataset: { kind: 'email' } },
    h('select', { class: 'f-label', 'aria-label': 'Tipo de e-mail' }, EMAIL_LABELS.map((l) => h('option', { value: l, selected: l === email.label }, EMAIL_LABEL[l]))),
    h('input', { class: 'f-value typed', type: 'email', inputmode: 'email', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'E-mail', placeholder: 'nome@exemplo.com.br', value: email.address }),
    h('button', { type: 'button', class: 'remove', 'aria-label': 'Remover e-mail' }, '×'),
    h('small', { class: 'hint' }),
  );
}

function field(label, input, errorKey) {
  return h('label', { class: 'field' }, h('span', { class: 'field__label' }, label), input, h('small', { class: 'field-error', dataset: { error: errorKey } }));
}

function renderForm(contact) {
  state.mode = contact ? 'edit' : 'new';
  if (!contact) {
    state.selected = null;
    state.contact = null;
    $$('#contacts .row.is-selected').forEach((r) => {
      r.classList.remove('is-selected');
      r.removeAttribute('aria-current');
    });
  }
  const c = contact ?? { name: '', company: '', jobTitle: '', notes: '', favorite: false, birthday: null, phones: [], emails: [], groups: [] };
  const bm = /^(?:(\d{4})|-)-(\d{2})-(\d{2})$/.exec(c.birthday ?? '') ?? [];
  const memberOf = new Set(c.groups.map((g) => g.id));
  $('#card').className = 'card card--form';
  $('#card').replaceChildren(
    h('p', { class: 'card__kicker' }, contact ? 'Editando' : 'Novo contato'),
    h(
      'form',
      { class: 'form', id: 'contact-form', novalidate: true },
      field('Nome', h('input', { id: 'f-name', maxlength: '120', autocomplete: 'off', value: c.name }), 'name'),
      h('div', { class: 'form__pair' }, field('Cargo', h('input', { id: 'f-job', maxlength: '120', value: c.jobTitle }), 'jobTitle'), field('Empresa', h('input', { id: 'f-company', maxlength: '120', value: c.company }), 'company')),
      h('fieldset', { class: 'repeat', id: 'f-phones' }, h('legend', {}, 'Telefones'), h('div', { class: 'repeat__rows' }, (c.phones.length ? c.phones : [undefined]).map((p) => phoneRow(p))), h('button', { type: 'button', class: 'link', dataset: { add: 'phone' } }, '+ telefone')),
      h('fieldset', { class: 'repeat', id: 'f-emails' }, h('legend', {}, 'E-mails'), h('div', { class: 'repeat__rows' }, (c.emails.length ? c.emails : [undefined]).map((e) => emailRow(e))), h('button', { type: 'button', class: 'link', dataset: { add: 'email' } }, '+ e-mail')),
      h(
        'fieldset',
        { class: 'birthday' },
        h('legend', {}, 'Aniversário'),
        h('select', { id: 'f-day', 'aria-label': 'Dia' }, h('option', { value: '' }, 'dia'), Array.from({ length: 31 }, (_, i) => h('option', { value: String(i + 1).padStart(2, '0'), selected: Number(bm[3]) === i + 1 }, String(i + 1)))),
        h('select', { id: 'f-month', 'aria-label': 'Mês' }, h('option', { value: '' }, 'mês'), MONTHS.map((m, i) => h('option', { value: String(i + 1).padStart(2, '0'), selected: Number(bm[2]) === i + 1 }, m))),
        h('input', { id: 'f-year', inputmode: 'numeric', maxlength: '4', placeholder: 'ano (opcional)', 'aria-label': 'Ano', value: bm[1] ?? '' }),
        h('small', { class: 'field-error', dataset: { error: 'birthday' } }),
      ),
      state.groups.length
        ? h('fieldset', { class: 'groups-pick' }, h('legend', {}, 'Grupos'), state.groups.map((g) => h('label', { class: 'pick', style: `--c:${GROUP_COLORS[g.color]}` }, h('input', { type: 'checkbox', value: String(g.id), checked: memberOf.has(g.id) }), h('span', {}, g.name))))
        : '',
      field('Notas', h('textarea', { id: 'f-notes', rows: '3', maxlength: '2000' }, c.notes), 'notes'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'f-fav', checked: c.favorite }), ' Favorito'),
      h('div', { class: 'dup', id: 'dup', hidden: true, role: 'alert' }),
      h('p', { class: 'field-error', id: 'form-error', role: 'alert' }),
      h('div', { class: 'card__foot' }, h('button', { type: 'submit', class: 'btn btn--ink' }, contact ? 'Salvar' : 'Criar contato'), h('button', { type: 'button', class: 'btn', id: 'cancel-edit' }, 'Cancelar')),
    ),
  );
  setView('detail');
  $('#f-name').focus();
}

function checkPhoneRow(row, { final = false } = {}) {
  const input = $('.f-value', row);
  const hint = $('.hint', row);
  hint.classList.remove('is-error');
  hint.replaceChildren();
  if (!input.value.trim()) return { ok: true, empty: true };
  try {
    const phone = parsePhone(input.value);
    hint.textContent = `${phone.display} · ${phone.kind === 'servico' ? 'serviço' : phone.kind}`;
    const label = $('.f-label', row);
    if (!label.dataset.touched) label.value = phone.kind === 'fixo' ? 'casa' : phone.kind === 'celular' ? 'celular' : 'outro';
    if (final) input.value = phone.display;
    return { ok: true, value: { label: label.value, number: input.value } };
  } catch (error) {
    if (!(error instanceof PhoneError)) throw error;
    if (final) {
      hint.textContent = error.message;
      hint.classList.add('is-error');
    }
    return { ok: false };
  }
}

function checkEmailRow(row, { final = false } = {}) {
  const input = $('.f-value', row);
  const hint = $('.hint', row);
  hint.classList.remove('is-error');
  hint.replaceChildren();
  if (!input.value.trim()) return { ok: true, empty: true };
  try {
    const email = parseEmail(input.value);
    const suggestion = suggestEmail(email);
    if (suggestion && final) {
      hint.append(
        'Você quis dizer ',
        h(
          'button',
          {
            type: 'button',
            class: 'link',
            onclick: () => {
              input.value = suggestion;
              hint.replaceChildren();
            },
          },
          suggestion,
        ),
        '?',
      );
    }
    return { ok: true, value: { label: $('.f-label', row).value, address: email } };
  } catch (error) {
    if (!(error instanceof EmailError)) throw error;
    if (final) {
      hint.textContent = error.message;
      hint.classList.add('is-error');
    }
    return { ok: false };
  }
}

$('#card').addEventListener('input', (e) => {
  const row = e.target.closest('.repeat__row');
  if (row && e.target.classList.contains('f-value')) (row.dataset.kind === 'phone' ? checkPhoneRow : checkEmailRow)(row);
  if (e.target.id === 'f-year') e.target.value = e.target.value.replace(/\D/g, '');
});

$('#card').addEventListener('change', (e) => {
  if (e.target.classList.contains('f-label')) e.target.dataset.touched = '1';
});

$('#card').addEventListener(
  'blur',
  (e) => {
    const row = e.target.closest?.('.repeat__row');
    if (row && e.target.classList.contains('f-value')) (row.dataset.kind === 'phone' ? checkPhoneRow : checkEmailRow)(row, { final: true });
  },
  true,
);

$('#card').addEventListener('click', (e) => {
  const add = e.target.closest('[data-add]');
  if (add) {
    const rows = $('.repeat__rows', add.closest('.repeat'));
    if (rows.children.length >= 10) return toast('No máximo 10.');
    const row = add.dataset.add === 'phone' ? phoneRow() : emailRow();
    rows.append(row);
    $('.f-value', row).focus();
  }
  const remove = e.target.closest('.remove');
  if (remove) {
    const rows = remove.closest('.repeat__rows');
    const row = remove.closest('.repeat__row');
    if (rows.children.length === 1) {
      $('.f-value', row).value = '';
      $('.hint', row).replaceChildren();
    } else row.remove();
  }
});

/** Lê o formulário. Devolve { body, rows } ou null se houver erro local. */
function readForm() {
  const form = $('#contact-form');
  $$('[data-error]', form).forEach((n) => (n.textContent = ''));
  let ok = true;
  const name = $('#f-name').value.trim();
  if (!name) {
    $('[data-error="name"]', form).textContent = 'Informe o nome.';
    ok = false;
  }
  const phoneRows = [];
  const phones = [];
  for (const row of $$('#f-phones .repeat__row')) {
    const r = checkPhoneRow(row, { final: true });
    if (!r.ok) ok = false;
    else if (!r.empty) {
      phones.push(r.value);
      phoneRows.push(row);
    }
  }
  const emailRows = [];
  const emails = [];
  for (const row of $$('#f-emails .repeat__row')) {
    const r = checkEmailRow(row, { final: true });
    if (!r.ok) ok = false;
    else if (!r.empty) {
      emails.push(r.value);
      emailRows.push(row);
    }
  }
  const day = $('#f-day').value;
  const month = $('#f-month').value;
  const year = $('#f-year').value;
  let birthday = null;
  if (day || month || year) {
    if (!day || !month) {
      $('[data-error="birthday"]', form).textContent = 'Escolha o dia e o mês.';
      ok = false;
    } else if (year && year.length !== 4) {
      $('[data-error="birthday"]', form).textContent = 'O ano tem 4 dígitos.';
      ok = false;
    } else birthday = year ? `${year}-${month}-${day}` : `--${month}-${day}`;
  }
  if (!ok) return null;
  return {
    rows: { phones: phoneRows, emails: emailRows },
    body: {
      name,
      jobTitle: $('#f-job').value,
      company: $('#f-company').value,
      phones,
      emails,
      birthday,
      groups: $$('.groups-pick input:checked').map((i) => Number(i.value)),
      notes: $('#f-notes').value,
      favorite: $('#f-fav').checked,
    },
  };
}

/** Mostra os erros que a API devolveu (por campo, inclusive "phones.1.number"). */
function showFieldErrors(details, rows) {
  const form = $('#contact-form');
  let shown = false;
  for (const [key, message] of Object.entries(details ?? {})) {
    const m = /^(phones|emails)\.(\d+)\./.exec(key);
    const target = m ? $('.hint', rows[m[1]][Number(m[2])]) : $(`[data-error="${key}"]`, form);
    if (target) {
      target.textContent = message;
      target.classList?.add('is-error');
      shown = true;
    }
  }
  if (!shown) $('#form-error').textContent = Object.values(details ?? {})[0] ?? 'Confira os campos.';
}

async function submitForm({ allowDuplicates = false } = {}) {
  const read = readForm();
  $('#form-error').textContent = '';
  if (!read) {
    $('#form-error').textContent = 'Confira os campos destacados.';
    return;
  }
  const editing = state.mode === 'edit';
  const path = editing ? `/api/contacts/${state.contact.id}` : '/api/contacts';
  const button = $('#contact-form [type="submit"]');
  button.disabled = true;
  try {
    const saved = await request(`${path}${allowDuplicates ? '?allowDuplicates=true' : ''}`, { method: editing ? 'PATCH' : 'POST', body: read.body });
    toast(editing ? 'Contato salvo.' : `${saved.name} entrou no fichário.`);
    state.contact = saved;
    await Promise.all([loadList(), loadGroups(), loadBirthdays()]);
    if (location.hash === `#/c/${saved.id}`) await openContact(saved.id);
    else location.hash = `#/c/${saved.id}`;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'possible_duplicate') {
      const match = error.details.matches[0];
      $('#dup').hidden = false;
      $('#dup').replaceChildren(
        h('p', {}, error.message),
        h('div', { class: 'dup__actions' }, h('button', { type: 'button', class: 'btn', dataset: { open: match.id } }, `Abrir ${match.name}`), h('button', { type: 'button', class: 'btn btn--ink', id: 'save-anyway' }, 'Salvar mesmo assim')),
      );
    } else if (error instanceof ApiError && error.status === 422) showFieldErrors(error.details, read.rows);
    else showError(error);
  } finally {
    button.disabled = false;
  }
}

$('#card').addEventListener('submit', (e) => {
  if (e.target.id !== 'contact-form') return;
  e.preventDefault();
  submitForm();
});

$('#card').addEventListener('click', (e) => {
  if (e.target.closest('#save-anyway')) submitForm({ allowDuplicates: true });
});

$('#new-contact').addEventListener('click', () => {
  if (location.hash === '#/novo') renderForm(null);
  else location.hash = '#/novo';
});

// ------------------------------------------------------------------ exportar

$('#export-button').addEventListener('click', (e) => {
  const menu = $('#export-menu');
  menu.hidden = !menu.hidden;
  e.currentTarget.setAttribute('aria-expanded', String(!menu.hidden));
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.menu')) {
    $('#export-menu').hidden = true;
    $('#export-button').setAttribute('aria-expanded', 'false');
  }
});

$('#export-menu').addEventListener('click', async (e) => {
  const item = e.target.closest('[data-export]');
  if (!item) return;
  $('#export-menu').hidden = true;
  const group = state.group !== null ? `&group=${state.group}` : '';
  try {
    toast(`Baixado: ${await download(`/api/export?format=${item.dataset.export}${group}`)}${group ? ` (só ${groupById(state.group)?.name})` : ''}`);
  } catch (error) {
    showError(error);
  }
});

// ------------------------------------------------------------------ importar

const importState = { text: '', type: '', name: '' };

function resetImport() {
  Object.assign(importState, { text: '', type: '', name: '' });
  $('#import-file').value = '';
  $('#drop-text').textContent = 'Escolha um arquivo ou arraste aqui';
  $('#import-error').textContent = '';
  $('#import-report').hidden = true;
  $('#import-report').replaceChildren();
  $('#import-confirm').disabled = true;
  $('#import-confirm').textContent = 'Importar';
}

$('#open-import').addEventListener('click', () => {
  resetImport();
  $('#import-dialog').showModal();
});
$('#import-cancel').addEventListener('click', () => $('#import-dialog').close());

async function chooseFile(file) {
  resetImport();
  if (!file) return;
  if (file.size > MAX_FILE) {
    $('#import-error').textContent = 'O arquivo passa de 2 MB. Divida em partes menores.';
    return;
  }
  importState.name = file.name;
  importState.type = /\.vcf$/i.test(file.name) ? 'text/vcard' : /\.csv$/i.test(file.name) ? 'text/csv' : 'application/octet-stream';
  importState.text = await readFileText(file);
  $('#drop-text').textContent = file.name;
  try {
    renderReport(await request('/api/import?dryRun=true', { method: 'POST', body: importState.text, type: importState.type }));
  } catch (error) {
    $('#import-error').textContent = error.message;
  }
}

$('#import-file').addEventListener('change', (e) => chooseFile(e.target.files[0]));
$('#drop').addEventListener('dragover', (e) => {
  e.preventDefault();
  $('#drop').classList.add('is-over');
});
$('#drop').addEventListener('dragleave', () => $('#drop').classList.remove('is-over'));
$('#drop').addEventListener('drop', (e) => {
  e.preventDefault();
  $('#drop').classList.remove('is-over');
  chooseFile(e.dataTransfer.files[0]);
});

function issueList(title, items, render) {
  if (!items.length) return '';
  return h('details', { class: 'issues' }, h('summary', {}, `${title} (${items.length})`), h('ul', {}, items.slice(0, 50).map((i) => h('li', {}, h('span', { class: 'typed' }, `linha ${i.line}`), ' ', render(i)))));
}

function renderReport(r) {
  const box = $('#import-report');
  box.hidden = false;
  box.replaceChildren(
    h(
      'dl',
      { class: 'report__stats' },
      h('div', {}, h('dt', {}, 'novos'), h('dd', {}, String(r.created))),
      h('div', {}, h('dt', {}, 'já existiam'), h('dd', {}, String(r.duplicates.length))),
      h('div', {}, h('dt', {}, 'inválidos'), h('dd', {}, String(r.invalid.length))),
      h('div', {}, h('dt', {}, 'avisos'), h('dd', {}, String(r.warnings.length))),
    ),
    r.groupsCreated.length ? h('p', {}, 'Grupos que serão criados: ', r.groupsCreated.map((g, i) => [i ? ', ' : '', h('strong', {}, g)])) : '',
    r.preview.length
      ? h(
          'ul',
          { class: 'report__preview' },
          r.preview.map((p) => h('li', {}, h('strong', {}, p.name), h('span', { class: 'typed' }, p.phone ?? p.email ?? '—'))),
          r.created > r.preview.length ? h('li', { class: 'muted' }, `e mais ${r.created - r.preview.length}…`) : '',
        )
      : '',
    issueList('Já existiam', r.duplicates, (d) => `${d.name} — ${d.by === 'arquivo' ? `repete ${d.match} no próprio arquivo` : `mesmo ${d.by === 'phone' ? 'telefone' : 'e-mail'} de ${d.match}`}`),
    issueList('Inválidos', r.invalid, (i) => [i.name ? `${i.name}: ` : '', i.message]),
    issueList('Avisos', r.warnings, (w) => [w.name ? `${w.name}: ` : '', w.message]),
  );
  $('#import-confirm').disabled = r.created === 0;
  $('#import-confirm').textContent = r.created ? `Importar ${plural(r.created, 'contato', 'contatos')}` : 'Nada novo para importar';
}

$('#import-confirm').addEventListener('click', async () => {
  $('#import-confirm').disabled = true;
  try {
    const r = await request('/api/import', { method: 'POST', body: importState.text, type: importState.type });
    $('#import-dialog').close();
    toast(`${plural(r.created, 'contato importado', 'contatos importados')} de ${importState.name}.`);
    await Promise.all([loadList(), loadGroups(), loadBirthdays()]);
  } catch (error) {
    $('#import-error').textContent = error.message;
    $('#import-confirm').disabled = false;
  }
});

// ------------------------------------------------------------------ grupos

function renderGroupEditor() {
  $('#group-editor').replaceChildren(
    ...state.groups.map((g) =>
      h(
        'li',
        { dataset: { id: g.id } },
        h('select', { class: 'g-color', 'aria-label': `Cor de ${g.name}`, style: `--c:${GROUP_COLORS[g.color]}` }, Object.keys(GROUP_COLORS).map((c) => h('option', { value: c, selected: c === g.color }, c))),
        h('input', { class: 'g-name', value: g.name, maxlength: '40', 'aria-label': 'Nome do grupo' }),
        h('span', { class: 'muted' }, plural(g.count, 'contato', 'contatos')),
        h('button', { type: 'button', class: 'remove', 'aria-label': `Apagar o grupo ${g.name}` }, '×'),
      ),
    ),
    state.groups.length ? '' : h('li', { class: 'muted' }, 'Crie grupos como Família, Clientes ou Faculdade.'),
  );
}

async function afterGroupChange() {
  await loadGroups();
  renderGroupEditor();
  await loadList();
  if (state.mode === 'view' && state.selected) await openContact(state.selected);
}

$('#manage-groups').addEventListener('click', () => {
  renderGroupEditor();
  $('#group-error').textContent = '';
  $('#groups-dialog').showModal();
});
$('#groups-close').addEventListener('click', () => $('#groups-dialog').close());

$('#group-new').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#group-name').value.trim();
  $('#group-error').textContent = '';
  if (!name) return ($('#group-error').textContent = 'Dê um nome ao grupo.');
  try {
    const colors = Object.keys(GROUP_COLORS);
    await request('/api/groups', { method: 'POST', body: { name, color: colors[state.groups.length % colors.length] } });
    $('#group-name').value = '';
    await afterGroupChange();
  } catch (error) {
    $('#group-error').textContent = error.message;
  }
});

$('#group-editor').addEventListener('change', async (e) => {
  const li = e.target.closest('li[data-id]');
  if (!li) return;
  const body = e.target.classList.contains('g-color') ? { color: e.target.value } : { name: e.target.value };
  $('#group-error').textContent = '';
  try {
    await request(`/api/groups/${li.dataset.id}`, { method: 'PATCH', body });
    await afterGroupChange();
  } catch (error) {
    $('#group-error').textContent = error.message;
  }
});

$('#group-editor').addEventListener('click', async (e) => {
  const li = e.target.closest('li[data-id]');
  if (!li || !e.target.closest('.remove')) return;
  const group = groupById(Number(li.dataset.id));
  if (!confirm(`Apagar o grupo ${group.name}? Os contatos continuam no fichário.`)) return;
  try {
    await request(`/api/groups/${group.id}`, { method: 'DELETE' });
    if (state.group === group.id) state.group = null;
    await afterGroupChange();
  } catch (error) {
    $('#group-error').textContent = error.message;
  }
});

// ------------------------------------------------------------------ token

onTokenNeeded(
  (reason) =>
    new Promise((resolve) => {
      const dialog = $('#token-dialog');
      $('#token-error').textContent = reason;
      $('#token-input').value = '';
      const done = (token) => {
        dialog.removeEventListener('close', onClose);
        $('#token-form').removeEventListener('submit', onSubmit);
        resolve(token);
      };
      const onSubmit = (e) => {
        e.preventDefault();
        const token = $('#token-input').value.trim();
        if (!token) return ($('#token-error').textContent = 'Cole o token.');
        dialog.close();
        done(token);
      };
      const onClose = () => done(null);
      $('#token-form').addEventListener('submit', onSubmit);
      dialog.addEventListener('close', onClose);
      if (!dialog.open) dialog.showModal();
    }),
);

// ------------------------------------------------------------------ rotas

async function route() {
  const m = /^#\/c\/(\d+)$/.exec(location.hash);
  if (m) return openContact(Number(m[1]));
  if (location.hash === '#/novo') return renderForm(null);
  renderEmptyCard();
  $$('#contacts .row.is-selected').forEach((r) => r.classList.remove('is-selected'));
}

window.addEventListener('hashchange', () => route().catch(showError));

async function init() {
  try {
    await loadGroups();
    await Promise.all([loadList(), loadBirthdays()]);
    await route();
    $('#app').dataset.state = 'ready';
  } catch (error) {
    $('#app').dataset.state = 'error';
    showError(error);
  }
}

init();
