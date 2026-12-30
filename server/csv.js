/**
 * CSV de contatos.
 *
 * Exporta no formato que o Excel em português abre direto (separador ";", BOM UTF-8),
 * com proteção contra injeção de fórmulas. Importa o próprio formato e os CSVs
 * exportados pelo Google Contatos e pelo Outlook, com "," ";" ou tab.
 */
import { formatPhone } from './shared/phone.js';
import { fold } from './shared/text.js';

/** Lê CSV (RFC 4180): aspas, "" dentro de aspas e quebras de linha dentro de campos. */
export function parseCsv(text, delimiter = detectDelimiter(text)) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text ?? '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

/** Escolhe ";", "," ou tab pelo que mais aparece fora de aspas na primeira linha. */
export function detectDelimiter(text) {
  const firstLine = [];
  let quoted = false;
  for (const c of String(text ?? '').replace(/^﻿/, '')) {
    if (c === '"') quoted = !quoted;
    else if ((c === '\n' || c === '\r') && !quoted) break;
    else if (!quoted) firstLine.push(c);
  }
  const count = (d) => firstLine.filter((c) => c === d).length;
  return [';', ',', '\t'].sort((a, b) => count(b) - count(a))[0];
}

/** Valor seguro para planilhas: aspas quando precisa e ' antes de = + - @ (injeção de fórmula). */
export function csvCell(value) {
  let v = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const HEADER = ['Nome', 'Empresa', 'Cargo', 'Telefones', 'E-mails', 'Grupos', 'Aniversário', 'Favorito', 'Notas'];

/** Contatos (como a API devolve) → CSV com BOM, ";" e CRLF. */
export function toCsv(contacts) {
  const lines = [HEADER.join(';')];
  for (const c of contacts) {
    lines.push(
      [
        c.name,
        c.company,
        c.jobTitle,
        c.phones.map((p) => `${p.label}: ${formatPhone(p.number)}`).join(' | '),
        c.emails.map((e) => `${e.label}: ${e.address}`).join(' | '),
        c.groups.map((g) => g.name).join(' | '),
        c.birthday ?? '',
        c.favorite ? 'sim' : '',
        c.notes,
      ]
        .map(csvCell)
        .join(';'),
    );
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- importação

const clean = (v) => String(v ?? '').replace(/^'(?=[=+\-@])/, '').trim();

/** Rótulo de telefone a partir do nome da coluna ou do "Phone 1 - Label" do Google. */
function phoneLabel(text) {
  const t = fold(text);
  if (/mobile|celular|cel\b|cell/.test(t)) return 'celular';
  if (/whats/.test(t)) return 'whatsapp';
  if (/work|business|trabalho|comercial/.test(t)) return 'trabalho';
  if (/home|casa|residencial/.test(t)) return 'casa';
  if (/other|outro/.test(t)) return 'outro';
  return ''; // sem pista: a validação escolhe pelo tipo do número
}

function emailLabel(text) {
  return /work|business|trabalho/.test(fold(text)) ? 'trabalho' : 'pessoal';
}

/** "celular: (11) 98765-4321 | casa: (11) 3333-4444" (formato do próprio export) ou valores soltos. */
function splitMulti(value, defaultLabel, labelOf, labels) {
  return clean(value)
    .split(/\s*(?:\||:::|\n)\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = /^([\p{L} ]{2,20}):\s*(.+)$/u.exec(part);
      if (m && labels.includes(fold(m[1]))) return { label: fold(m[1]), value: m[2].trim() };
      return { label: labelOf ? labelOf(defaultLabel) : defaultLabel, value: part };
    });
}

/** Data de aniversário em formatos de planilha: 15/03/1990, 1990-03-15, 3/15/1990 (Outlook em inglês), --03-15. */
export function csvBirthday(value) {
  const v = clean(value);
  if (!v || v === '0/0/00') return '';
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) ?? /^--(\d{2})-(\d{2})$/.exec(v);
  if (m) return v;
  m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(v);
  if (m) {
    let [, a, b, year] = m;
    // dd/mm é o padrão; se o "mês" passar de 12, a planilha está em mm/dd
    let [day, month] = [a, b];
    if (Number(b) > 12 && Number(a) <= 12) [day, month] = [b, a];
    const mmdd = `${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    return year ? `${year}-${mmdd}` : `--${mmdd}`;
  }
  return v; // a validação explica o problema
}

/**
 * CSV → contatos para importar.
 * @returns {{ cards: { line: number, contact: object, categories: string[] }[], errors: { line: number, message: string }[] }}
 */
export function parseContactsCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { cards: [], errors: [{ line: 1, message: 'Arquivo vazio.' }] };
  const header = rows[0].map((h) => fold(h));
  const col = (...names) => header.findIndex((h) => names.includes(h));
  const idx = {
    name: col('nome', 'name', 'nome completo', 'full name', 'display name'),
    first: col('first name', 'given name', 'primeiro nome'),
    middle: col('middle name', 'additional name', 'nome do meio'),
    last: col('last name', 'family name', 'sobrenome'),
    company: col('empresa', 'company', 'organization name', 'organization 1 - name', 'organizacao'),
    title: col('cargo', 'job title', 'organization title', 'organization 1 - title'),
    birthday: col('aniversario', 'birthday', 'data de nascimento', 'nascimento'),
    notes: col('notas', 'notes', 'observacoes', 'observacao'),
    groups: col('grupos', 'grupo', 'labels', 'group membership', 'categories', 'categorias'),
    favorite: col('favorito', 'favorite'),
  };
  // Telefones e e-mails podem vir em várias colunas
  const phoneCols = [];
  const emailCols = [];
  header.forEach((h, i) => {
    let m = /^phone (\d+) - value$/.exec(h);
    if (m) return phoneCols.push({ i, labelCol: header.indexOf(`phone ${m[1]} - label`) >= 0 ? header.indexOf(`phone ${m[1]} - label`) : header.indexOf(`phone ${m[1]} - type`) });
    m = /^e-mail (\d+) - value$/.exec(h);
    if (m) return emailCols.push({ i, labelCol: header.indexOf(`e-mail ${m[1]} - label`) >= 0 ? header.indexOf(`e-mail ${m[1]} - label`) : header.indexOf(`e-mail ${m[1]} - type`) });
    if (/^(telefones?|celular|whatsapp|fone|phone|mobile phone|business phone|business phone 2|home phone|home phone 2|other phone|primary phone|telefone (comercial|residencial|celular))$/.test(h)) phoneCols.push({ i, label: h });
    if (/^(e-?mails?|e-?mail address|e-?mail \d address|e-?mail (pessoal|comercial))$/.test(h)) emailCols.push({ i, label: h });
  });

  if (idx.name === -1 && idx.first === -1 && idx.last === -1 && idx.company === -1) {
    return { cards: [], errors: [{ line: 1, message: 'Não encontrei a coluna de nome. Use um cabeçalho como "Nome", "Name" ou "First Name".' }] };
  }

  const cards = [];
  const errors = [];
  rows.slice(1).forEach((row, r) => {
    const line = r + 2;
    const at = (i) => (i >= 0 ? clean(row[i]) : '');
    const name = at(idx.name) || [at(idx.first), at(idx.middle), at(idx.last)].filter(Boolean).join(' ') || at(idx.company);
    if (!name) {
      errors.push({ line, message: 'Linha sem nome ignorada.' });
      return;
    }
    const contact = { name };
    if (at(idx.company)) contact.company = at(idx.company);
    if (at(idx.title)) contact.jobTitle = at(idx.title);
    if (at(idx.notes)) contact.notes = at(idx.notes);
    const birthday = csvBirthday(at(idx.birthday));
    if (birthday) contact.birthday = birthday;
    if (/^(sim|s|yes|y|true|1|x)$/i.test(at(idx.favorite))) contact.favorite = true;
    contact.phones = phoneCols.flatMap(({ i, label, labelCol }) =>
      splitMulti(row[i], label ?? (labelCol >= 0 ? at(labelCol) : ''), phoneLabel, ['celular', 'whatsapp', 'trabalho', 'casa', 'outro']).map((p) => ({ label: p.label, number: p.value })),
    );
    contact.emails = emailCols.flatMap(({ i, label, labelCol }) =>
      splitMulti(row[i], label ?? (labelCol >= 0 ? at(labelCol) : ''), emailLabel, ['pessoal', 'trabalho', 'outro']).map((e) => ({ label: e.label, address: e.value })),
    );
    const categories = idx.groups >= 0 ? at(idx.groups).split(/\s*(?::::|\||;|,)\s*/).filter((g) => g && !g.startsWith('*')) : [];
    cards.push({ line, contact, categories });
  });
  return { cards, errors };
}
