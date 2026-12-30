/**
 * vCard (RFC 2426 / RFC 6350).
 *
 * Exporta em 3.0, a versão que Google Contatos, iPhone, Android e Outlook importam sem
 * surpresas. Importa 2.1, 3.0 e 4.0, incluindo o que celulares Android costumam gerar:
 * nomes com acento em QUOTED-PRINTABLE, linhas dobradas, grupos "item1.TEL" e
 * aniversário sem ano no formato da Apple (X-APPLE-OMIT-YEAR).
 */

const CRLF = '\r\n';

/** Escapa um valor de texto (\\ , ; e quebras de linha). */
export function escapeValue(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/** Dobra a linha em pedaços de até 75 bytes sem partir caracteres UTF-8. */
export function foldLine(line) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const max = parts.length ? 74 : 75; // as continuações começam com um espaço
    if (size + bytes > max) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

/** "Maria Clara da Silva" → { given: "Maria Clara da", family: "Silva" } (sobrenome = última palavra). */
export function splitName(name) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { given: words[0] ?? '', family: '' };
  return { given: words.slice(0, -1).join(' '), family: words.at(-1) };
}

const TEL_TYPE = { celular: 'CELL', whatsapp: 'CELL', trabalho: 'WORK,VOICE', casa: 'HOME,VOICE', outro: 'VOICE' };
const EMAIL_TYPE = { pessoal: 'INTERNET,HOME', trabalho: 'INTERNET,WORK', outro: 'INTERNET' };

/** Um contato (como a API devolve) → texto vCard 3.0 com CRLF. */
export function toVCard(contact) {
  const { given, family } = splitName(contact.name);
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', 'PRODID:-//CodeWhispering//Fichario contacts-api//PT', `N:${escapeValue(family)};${escapeValue(given)};;;`, `FN:${escapeValue(contact.name)}`];
  if (contact.company) lines.push(`ORG:${escapeValue(contact.company)}`);
  if (contact.jobTitle) lines.push(`TITLE:${escapeValue(contact.jobTitle)}`);
  for (const phone of contact.phones ?? []) lines.push(`TEL;TYPE=${TEL_TYPE[phone.label] ?? 'VOICE'}:${phone.number}`);
  for (const email of contact.emails ?? []) lines.push(`EMAIL;TYPE=${EMAIL_TYPE[email.label] ?? 'INTERNET'}:${email.address}`);
  if (contact.birthday) lines.push(`BDAY:${contact.birthday}`);
  if (contact.groups?.length) lines.push(`CATEGORIES:${contact.groups.map((g) => escapeValue(g.name)).join(',')}`);
  if (contact.notes) lines.push(`NOTE:${escapeValue(contact.notes)}`);
  if (contact.updatedAt) lines.push(`REV:${contact.updatedAt.replace(/\.\d{3}Z$/, 'Z')}`);
  lines.push('END:VCARD');
  return lines.map(foldLine).join(CRLF) + CRLF;
}

// ---------------------------------------------------------------- leitura

/** Divide em partes por um separador, respeitando o escape com barra invertida. */
function splitEscaped(value, separator) {
  const parts = [];
  let current = '';
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '\\' && i + 1 < value.length) {
      current += c + value[i + 1];
      i += 1;
    } else if (c === separator) {
      parts.push(current);
      current = '';
    } else current += c;
  }
  parts.push(current);
  return parts;
}

export function unescapeValue(value) {
  return String(value).replace(/\\([nN\\,;:])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

function decodeQuotedPrintable(value, charset = 'utf-8') {
  const bytes = [];
  const text = value.replace(/=\r?\n/g, '');
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) {
      bytes.push(parseInt(text.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...new TextEncoder().encode(text[i]));
  }
  try {
    return new TextDecoder(charset).decode(new Uint8Array(bytes));
  } catch {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
  }
}

/** Separa "item1.TEL;TYPE=CELL;TYPE=pref:+55..." em nome, parâmetros e valor. */
export function parseLine(line) {
  let inQuotes = false;
  let colon = -1;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"') inQuotes = !inQuotes;
    else if (line[i] === ':' && !inQuotes) {
      colon = i;
      break;
    }
  }
  if (colon < 1) return null;
  const [rawName, ...rawParams] = line.slice(0, colon).split(';');
  const name = rawName.replace(/^[\w-]+\./, '').toUpperCase();
  const params = { TYPE: [] };
  for (const p of rawParams) {
    const eq = p.indexOf('=');
    if (eq === -1) params.TYPE.push(p.toLowerCase()); // vCard 2.1: TEL;CELL:...
    else {
      const key = p.slice(0, eq).toUpperCase();
      const values = p.slice(eq + 1).replace(/^"|"$/g, '');
      if (key === 'TYPE') params.TYPE.push(...values.toLowerCase().split(','));
      else params[key] = values;
    }
  }
  return { name, params, value: line.slice(colon + 1) };
}

function normalizeBirthday(value, params) {
  const v = value.trim();
  let m = /^(\d{4})-?(\d{2})-?(\d{2})(?:T.*)?$/.exec(v);
  if (m) return params['X-APPLE-OMIT-YEAR'] === m[1] || m[1] === '1604' ? `--${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`;
  m = /^--(\d{2})-?(\d{2})$/.exec(v);
  if (m) return `--${m[1]}-${m[2]}`;
  return v; // a validação explica o problema
}

function phoneLabel(types) {
  if (types.some((t) => ['cell', 'mobile', 'iphone', 'celular'].includes(t))) return 'celular';
  if (types.includes('work')) return 'trabalho';
  if (types.includes('home')) return 'casa';
  return ''; // sem pista: a validação escolhe pelo tipo do número
}

/**
 * Lê um arquivo .vcf com um ou mais cartões.
 * @returns {{ cards: { line: number, contact: object, categories: string[] }[], errors: { line: number, message: string }[] }}
 */
export function parseVCards(text) {
  const physical = String(text ?? '').replace(/^﻿/, '').split(/\r\n|\r|\n/);
  // Junta linhas dobradas (começam com espaço/tab) e quebras "soft" do quoted-printable (terminam com =)
  const logical = [];
  for (let i = 0; i < physical.length; i += 1) {
    const line = physical[i];
    const last = logical.at(-1);
    if (last && /^[ \t]/.test(line)) last.text += line.slice(1);
    else if (last && /ENCODING=QUOTED-PRINTABLE/i.test(last.text.split(':')[0]) && last.text.endsWith('=')) last.text = `${last.text.slice(0, -1)}${line.trimStart()}`;
    else logical.push({ text: line, line: i + 1 });
  }

  const cards = [];
  const errors = [];
  let card = null;
  for (const { text: raw, line } of logical) {
    if (!raw.trim()) continue;
    const prop = parseLine(raw);
    if (!prop) {
      if (card) errors.push({ line, message: 'Linha sem ":" pulada.' });
      continue;
    }
    if (prop.name === 'BEGIN' && prop.value.trim().toUpperCase() === 'VCARD') {
      card = { line, props: [] };
      continue;
    }
    if (prop.name === 'END' && prop.value.trim().toUpperCase() === 'VCARD') {
      if (card) cards.push(card);
      card = null;
      continue;
    }
    if (!card) continue;
    if (String(prop.params.ENCODING ?? '').toUpperCase() === 'QUOTED-PRINTABLE') prop.value = decodeQuotedPrintable(prop.value, prop.params.CHARSET ?? 'utf-8');
    card.props.push(prop);
  }
  if (card) errors.push({ line: card.line, message: 'Cartão sem END:VCARD no fim do arquivo ignorado.' });

  return {
    cards: cards
      .map((c) => toContactInput(c, errors))
      .filter(Boolean),
    errors,
  };
}

function toContactInput({ line, props }, errors) {
  const get = (name) => props.find((p) => p.name === name);
  const all = (name) => props.filter((p) => p.name === name);
  const fn = get('FN') ? unescapeValue(get('FN').value).trim() : '';
  const n = get('N') ? splitEscaped(get('N').value, ';').map((x) => unescapeValue(x).trim()) : [];
  const fromN = [n[3], n[1], n[2], n[0], n[4]].filter(Boolean).join(' ');
  const org = get('ORG') ? splitEscaped(get('ORG').value, ';').map((x) => unescapeValue(x).trim()).filter(Boolean) : [];
  const name = fn || fromN || org[0] || '';
  if (!name) {
    errors.push({ line, message: 'Cartão sem nome (FN, N ou ORG) ignorado.' });
    return null;
  }
  const contact = { name };
  if (org[0]) contact.company = org[0];
  if (get('TITLE')) contact.jobTitle = unescapeValue(get('TITLE').value).trim();
  if (get('NOTE')) contact.notes = unescapeValue(get('NOTE').value);
  if (get('BDAY')) contact.birthday = normalizeBirthday(get('BDAY').value, get('BDAY').params);
  contact.phones = all('TEL')
    .map((p) => ({ label: phoneLabel(p.params.TYPE), number: unescapeValue(p.value).replace(/^tel:/i, '').trim() }))
    .filter((p) => p.number);
  contact.emails = all('EMAIL')
    .map((p) => ({ label: p.params.TYPE.includes('work') ? 'trabalho' : 'pessoal', address: unescapeValue(p.value).replace(/^mailto:/i, '').trim() }))
    .filter((e) => e.address);
  const categories = all('CATEGORIES').flatMap((p) => splitEscaped(p.value, ',').map((x) => unescapeValue(x).trim()));
  return { line, contact, categories: categories.filter(Boolean) };
}
