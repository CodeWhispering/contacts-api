/**
 * Validação de um contato (cadastro completo ou alteração parcial).
 * Código puro (sem node:*): usado pelo servidor e pela página.
 */
import { EmailError, parseEmail } from './email.js';
import { PhoneError, parsePhone } from './phone.js';
import { cleanLine, cleanMultiline } from './text.js';

export const PHONE_LABELS = ['celular', 'whatsapp', 'trabalho', 'casa', 'outro'];
export const EMAIL_LABELS = ['pessoal', 'trabalho', 'outro'];
export const LIMITS = { name: 120, company: 120, jobTitle: 120, notes: 2000, phones: 10, emails: 10, groups: 20 };
const FIELDS = ['name', 'company', 'jobTitle', 'notes', 'favorite', 'birthday', 'phones', 'emails', 'groups'];

export class ValidationError extends Error {
  constructor(fields) {
    super('Confira os campos destacados.');
    this.fields = fields;
  }
}

/**
 * Aniversário: "1990-03-15" ou "--03-15" (sem o ano). Vazio → null.
 * @returns {string|null}
 */
export function parseBirthday(input, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const m = /^(?:(\d{4})|-)-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) throw new Error('Use AAAA-MM-DD, ou --MM-DD sem o ano.');
  const [, year, month, day] = m;
  const y = year ? Number(year) : 2000; // 2000 é bissexto: aceita 29/02 sem ano
  const date = new Date(Date.UTC(y, Number(month) - 1, Number(day)));
  if (date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) throw new Error('Essa data não existe.');
  if (year && (y < 1900 || raw > today)) throw new Error('O ano do aniversário deve estar entre 1900 e hoje.');
  return raw;
}

function text(value, field, max, errors, { required = false, multiline = false } = {}) {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    errors[field] = 'Deve ser um texto.';
    return '';
  }
  const clean = multiline ? cleanMultiline(value) : cleanLine(value);
  if (required && !clean) errors[field] = 'Informe o nome.';
  else if (clean.length > max) errors[field] = `No máximo ${max} caracteres.`;
  return clean;
}

function list(value, field, max, errors) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    errors[field] = 'Deve ser uma lista.';
    return [];
  }
  if (value.length > max) {
    errors[field] = `No máximo ${max} itens.`;
    return [];
  }
  return value;
}

/**
 * @param {object} input corpo recebido
 * @param {{ partial?: boolean, today?: string }} [options] partial: só os campos enviados
 * @returns {object} contato normalizado (só as chaves enviadas, se partial)
 * @throws {ValidationError}
 */
export function validateContact(input, { partial = false, today } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ValidationError({ body: 'Envie um objeto com os dados do contato.' });
  const errors = {};
  const unknown = Object.keys(input).filter((k) => !FIELDS.includes(k) && k !== 'id');
  if (unknown.length) errors.body = `Campos desconhecidos: ${unknown.join(', ')}.`;
  const has = (k) => !partial || Object.hasOwn(input, k);
  const out = {};

  if (has('name')) out.name = text(input.name, 'name', LIMITS.name, errors, { required: true });
  if (has('company')) out.company = text(input.company, 'company', LIMITS.company, errors);
  if (has('jobTitle')) out.jobTitle = text(input.jobTitle, 'jobTitle', LIMITS.jobTitle, errors);
  if (has('notes')) out.notes = text(input.notes, 'notes', LIMITS.notes, errors, { multiline: true });

  if (has('favorite')) {
    if (input.favorite !== undefined && typeof input.favorite !== 'boolean') errors.favorite = 'Deve ser true ou false.';
    out.favorite = input.favorite === true;
  }

  if (has('birthday')) {
    try {
      out.birthday = parseBirthday(input.birthday, today ? { today } : undefined);
    } catch (error) {
      errors.birthday = error.message;
    }
  }

  if (has('phones')) {
    const seen = new Set();
    out.phones = [];
    list(input.phones, 'phones', LIMITS.phones, errors).forEach((item, i) => {
      const number = typeof item === 'string' ? item : item?.number;
      const label = typeof item === 'string' ? undefined : item?.label;
      if (label !== undefined && label !== '' && !PHONE_LABELS.includes(label)) errors[`phones.${i}.label`] = `Use: ${PHONE_LABELS.join(', ')}.`;
      try {
        const phone = parsePhone(number);
        if (seen.has(phone.number)) errors[`phones.${i}.number`] = 'Número repetido.';
        seen.add(phone.number);
        out.phones.push({ label: label || (phone.kind === 'fixo' ? 'casa' : phone.kind === 'celular' ? 'celular' : 'outro'), number: phone.number });
      } catch (error) {
        if (!(error instanceof PhoneError)) throw error;
        errors[`phones.${i}.number`] = error.message;
      }
    });
  }

  if (has('emails')) {
    const seen = new Set();
    out.emails = [];
    list(input.emails, 'emails', LIMITS.emails, errors).forEach((item, i) => {
      const address = typeof item === 'string' ? item : item?.address;
      const label = typeof item === 'string' ? undefined : item?.label;
      if (label !== undefined && label !== '' && !EMAIL_LABELS.includes(label)) errors[`emails.${i}.label`] = `Use: ${EMAIL_LABELS.join(', ')}.`;
      try {
        const email = parseEmail(address);
        if (seen.has(email)) errors[`emails.${i}.address`] = 'E-mail repetido.';
        seen.add(email);
        out.emails.push({ label: label || 'pessoal', address: email });
      } catch (error) {
        if (!(error instanceof EmailError)) throw error;
        errors[`emails.${i}.address`] = error.message;
      }
    });
  }

  if (has('groups')) {
    out.groups = [];
    list(input.groups, 'groups', LIMITS.groups, errors).forEach((id, i) => {
      if (!Number.isInteger(id) || id < 1) errors[`groups.${i}`] = 'Use o id numérico do grupo.';
      else if (!out.groups.includes(id)) out.groups.push(id);
    });
  }

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}
