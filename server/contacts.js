/**
 * Repositório de contatos em SQLite (node:sqlite).
 *
 * Um contato tem vários telefones e e-mails (tabelas próprias, em ordem) e pode estar
 * em vários grupos. A coluna "search" guarda o texto sem acentos e os dígitos dos
 * telefones, para a busca achar "conceicao", "98765" ou "gmail" com um LIKE simples.
 */
import { openDatabase, transaction } from './db.js';
import { HttpError } from './http.js';
import { ValidationError, parseBirthday, validateContact } from './shared/contact.js';
import { EmailError, parseEmail } from './shared/email.js';
import { PhoneError, formatPhone, parsePhone, searchDigits, whatsappLink } from './shared/phone.js';
import { cleanLine, fold, indexLetter } from './shared/text.js';

export const SORTS = ['name', 'recent', 'company'];
export const GROUP_COLORS = ['tomato', 'ochre', 'olive', 'teal', 'indigo', 'plum', 'slate'];
export const MAX_IMPORT = 5000;

const MIGRATIONS = [
  `CREATE TABLE contacts (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     sort_name TEXT NOT NULL,
     letter TEXT NOT NULL,
     company TEXT NOT NULL DEFAULT '',
     job_title TEXT NOT NULL DEFAULT '',
     notes TEXT NOT NULL DEFAULT '',
     favorite INTEGER NOT NULL DEFAULT 0,
     birthday TEXT,
     search TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX contacts_sort ON contacts (sort_name, id);
   CREATE INDEX contacts_letter ON contacts (letter);
   CREATE TABLE phones (
     id INTEGER PRIMARY KEY,
     contact_id INTEGER NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
     position INTEGER NOT NULL,
     label TEXT NOT NULL,
     number TEXT NOT NULL
   );
   CREATE INDEX phones_contact ON phones (contact_id, position);
   CREATE INDEX phones_number ON phones (number);
   CREATE TABLE emails (
     id INTEGER PRIMARY KEY,
     contact_id INTEGER NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
     position INTEGER NOT NULL,
     label TEXT NOT NULL,
     address TEXT NOT NULL
   );
   CREATE INDEX emails_contact ON emails (contact_id, position);
   CREATE INDEX emails_address ON emails (address);
   CREATE TABLE contact_groups (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     name_key TEXT NOT NULL UNIQUE,
     color TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE TABLE memberships (
     contact_id INTEGER NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
     group_id INTEGER NOT NULL REFERENCES contact_groups (id) ON DELETE CASCADE,
     PRIMARY KEY (contact_id, group_id)
   );
   CREATE INDEX memberships_group ON memberships (group_id);`,
];

/** Data de hoje (AAAA-MM-DD) num fuso horário. */
export function todayIn(timeZone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Próximo aniversário a partir de hoje (29/02 vira 28/02 em anos não bissextos). */
export function nextBirthday(birthday, today) {
  const [, month, day] = /(\d{2})-(\d{2})$/.exec(birthday);
  const year = Number(today.slice(0, 4));
  const on = (y) => `${y}-${month}-${month === '02' && day === '29' && !isLeap(y) ? '28' : day}`;
  let date = on(year);
  if (date < today) date = on(year + 1);
  const inDays = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const born = /^(\d{4})-/.exec(birthday);
  return { date, inDays, turns: born ? Number(date.slice(0, 4)) - Number(born[1]) : null };
}

const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function toFieldErrors(error) {
  if (error instanceof ValidationError) return new HttpError(422, 'validation_failed', error.message, error.fields);
  return error;
}

/**
 * @param {string} file caminho do banco ou ":memory:"
 * @param {{ now?: () => Date, timeZone?: string }} [options]
 */
export function createContactStore(file, { now = () => new Date(), timeZone = 'America/Sao_Paulo' } = {}) {
  const db = openDatabase(file, MIGRATIONS);
  const today = () => todayIn(timeZone, now());

  const q = {
    contact: db.prepare('SELECT * FROM contacts WHERE id = ?'),
    phones: db.prepare('SELECT label, number FROM phones WHERE contact_id = ? ORDER BY position'),
    emails: db.prepare('SELECT label, address FROM emails WHERE contact_id = ? ORDER BY position'),
    groupsOf: db.prepare('SELECT g.id, g.name, g.color FROM memberships m JOIN contact_groups g ON g.id = m.group_id WHERE m.contact_id = ? ORDER BY g.name_key'),
    group: db.prepare('SELECT * FROM contact_groups WHERE id = ?'),
    groupByKey: db.prepare('SELECT * FROM contact_groups WHERE name_key = ?'),
  };

  function present(row) {
    const phones = q.phones.all(row.id).map((p) => ({ label: p.label, number: p.number, display: formatPhone(p.number), whatsapp: whatsappLink(p.number) }));
    const contact = {
      id: row.id,
      name: row.name,
      letter: row.letter,
      company: row.company,
      jobTitle: row.job_title,
      notes: row.notes,
      favorite: row.favorite === 1,
      birthday: row.birthday,
      phones,
      emails: q.emails.all(row.id).map((e) => ({ label: e.label, address: e.address })),
      groups: q.groupsOf.all(row.id).map((g) => ({ id: g.id, name: g.name, color: g.color })),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
    if (row.birthday) contact.nextBirthday = nextBirthday(row.birthday, today());
    return contact;
  }

  /** Resumo para listas: só o primeiro telefone e o primeiro e-mail. */
  function summary(row) {
    const phone = db.prepare('SELECT label, number FROM phones WHERE contact_id = ? ORDER BY position LIMIT 1').get(row.id);
    const email = db.prepare('SELECT address FROM emails WHERE contact_id = ? ORDER BY position LIMIT 1').get(row.id);
    return {
      id: row.id,
      name: row.name,
      letter: row.letter,
      company: row.company,
      jobTitle: row.job_title,
      favorite: row.favorite === 1,
      birthday: row.birthday,
      phone: phone ? { label: phone.label, number: phone.number, display: formatPhone(phone.number) } : null,
      email: email?.address ?? null,
      groups: q.groupsOf.all(row.id).map((g) => g.id),
      updatedAt: row.updated_at,
    };
  }

  function requireContact(id) {
    const row = q.contact.get(id);
    if (!row) throw new HttpError(404, 'not_found', 'Contato não encontrado.');
    return row;
  }

  function checkGroups(ids) {
    const missing = ids.filter((id) => !q.group.get(id));
    if (missing.length) throw new HttpError(422, 'validation_failed', 'Confira os campos destacados.', { groups: `Grupo inexistente: ${missing.join(', ')}.` });
  }

  /** Contatos que já têm algum destes telefones ou e-mails. */
  function findDuplicates({ phones = [], emails = [] }, excludeId = 0) {
    const matches = new Map();
    for (const { number } of phones) {
      for (const row of db.prepare('SELECT c.id, c.name FROM phones p JOIN contacts c ON c.id = p.contact_id WHERE p.number = ? AND c.id <> ?').all(number, excludeId)) {
        if (!matches.has(row.id)) matches.set(row.id, { id: row.id, name: row.name, by: 'phone', value: formatPhone(number) });
      }
    }
    for (const { address } of emails) {
      for (const row of db.prepare('SELECT c.id, c.name FROM emails e JOIN contacts c ON c.id = e.contact_id WHERE e.address = ? AND c.id <> ?').all(address, excludeId)) {
        if (!matches.has(row.id)) matches.set(row.id, { id: row.id, name: row.name, by: 'email', value: address });
      }
    }
    return [...matches.values()];
  }

  function duplicateError(matches) {
    const first = matches[0];
    const how = first.by === 'phone' ? `o telefone ${first.value}` : `o e-mail ${first.value}`;
    return new HttpError(409, 'possible_duplicate', `${first.name} já tem ${how}. Abra o contato existente ou salve mesmo assim.`, { matches });
  }

  function searchText(c) {
    const words = [c.name, c.company, c.jobTitle, ...c.emails.map((e) => e.address), c.notes].map(fold).join(' ');
    return `${words} ${c.phones.map((p) => searchDigits(p.number)).join(' ')}`.slice(0, 4000);
  }

  function writeChildren(id, c) {
    db.prepare('DELETE FROM phones WHERE contact_id = ?').run(id);
    db.prepare('DELETE FROM emails WHERE contact_id = ?').run(id);
    db.prepare('DELETE FROM memberships WHERE contact_id = ?').run(id);
    const phone = db.prepare('INSERT INTO phones (contact_id, position, label, number) VALUES (?, ?, ?, ?)');
    c.phones.forEach((p, i) => phone.run(id, i, p.label, p.number));
    const email = db.prepare('INSERT INTO emails (contact_id, position, label, address) VALUES (?, ?, ?, ?)');
    c.emails.forEach((e, i) => email.run(id, i, e.label, e.address));
    const member = db.prepare('INSERT INTO memberships (contact_id, group_id) VALUES (?, ?)');
    for (const g of c.groups) member.run(id, g);
  }

  function filters({ q: text = '', group, favorites = false, letter } = {}) {
    const where = [];
    const args = [];
    const query = String(text).trim();
    if (query) {
      const digits = query.replace(/\D/g, '');
      if (/^[\d\s()+\-.]+$/.test(query) && digits.length >= 3) {
        where.push("search LIKE ? ESCAPE '\\'");
        args.push(`%${likeEscape(query.startsWith('+55') ? digits.slice(2) : digits)}%`);
      } else {
        for (const word of fold(query).split(' ').slice(0, 8)) {
          where.push("search LIKE ? ESCAPE '\\'");
          args.push(`%${likeEscape(word)}%`);
        }
      }
    }
    if (group !== undefined) {
      where.push('id IN (SELECT contact_id FROM memberships WHERE group_id = ?)');
      args.push(group);
    }
    if (favorites) where.push('favorite = 1');
    const withLetter = letter ? [...where, 'letter = ?'] : where;
    const withLetterArgs = letter ? [...args, letter] : args;
    const sql = (w) => (w.length ? `WHERE ${w.join(' AND ')}` : '');
    return { where: sql(withLetter), args: withLetterArgs, whereNoLetter: sql(where), argsNoLetter: args };
  }

  const ORDER = {
    name: 'sort_name, id',
    recent: 'updated_at DESC, id DESC',
    company: "company = '', lower(company), sort_name, id",
  };

  const store = {
    db,
    today,

    /**
     * @param {{ q?: string, group?: number, favorites?: boolean, letter?: string, sort?: string, page?: number, pageSize?: number }} options
     */
    listContacts({ sort = 'name', page = 1, pageSize = 50, ...rest } = {}) {
      const f = filters(rest);
      const total = db.prepare(`SELECT COUNT(*) AS n FROM contacts ${f.where}`).get(...f.args).n;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const rows = db.prepare(`SELECT * FROM contacts ${f.where} ORDER BY ${ORDER[sort]} LIMIT ? OFFSET ?`).all(...f.args, pageSize, (page - 1) * pageSize);
      const letters = Object.fromEntries(db.prepare(`SELECT letter, COUNT(*) AS n FROM contacts ${f.whereNoLetter} GROUP BY letter`).all(...f.argsNoLetter).map((r) => [r.letter, r.n]));
      return { items: rows.map(summary), total, page, pageSize, pages, letters };
    },

    getContact(id) {
      return present(requireContact(id));
    },

    createContact(input, { allowDuplicates = false } = {}) {
      let c;
      try {
        c = validateContact(input, { today: today() });
      } catch (error) {
        throw toFieldErrors(error);
      }
      checkGroups(c.groups);
      if (!allowDuplicates) {
        const matches = findDuplicates(c);
        if (matches.length) throw duplicateError(matches);
      }
      const at = now().toISOString();
      const { lastInsertRowid } = db
        .prepare('INSERT INTO contacts (name, sort_name, letter, company, job_title, notes, favorite, birthday, search, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(c.name, fold(c.name), indexLetter(c.name), c.company, c.jobTitle, c.notes, c.favorite ? 1 : 0, c.birthday, searchText(c), at, at);
      const id = Number(lastInsertRowid);
      writeChildren(id, c);
      return present(q.contact.get(id));
    },

    updateContact(id, input, { allowDuplicates = false } = {}) {
      const row = requireContact(id);
      let patch;
      try {
        patch = validateContact(input, { partial: true, today: today() });
      } catch (error) {
        throw toFieldErrors(error);
      }
      const current = present(row);
      const c = {
        name: patch.name ?? current.name,
        company: patch.company ?? current.company,
        jobTitle: patch.jobTitle ?? current.jobTitle,
        notes: patch.notes ?? current.notes,
        favorite: patch.favorite ?? current.favorite,
        birthday: Object.hasOwn(patch, 'birthday') ? patch.birthday : current.birthday,
        phones: patch.phones ?? current.phones.map(({ label, number }) => ({ label, number })),
        emails: patch.emails ?? current.emails,
        groups: patch.groups ?? current.groups.map((g) => g.id),
      };
      checkGroups(c.groups);
      if (!allowDuplicates && (patch.phones || patch.emails)) {
        // Só confere o que é novo neste contato: um duplicado aceito antes não volta a ser avisado
        const hadPhone = new Set(current.phones.map((p) => p.number));
        const hadEmail = new Set(current.emails.map((e) => e.address));
        const matches = findDuplicates({ phones: (patch.phones ?? []).filter((p) => !hadPhone.has(p.number)), emails: (patch.emails ?? []).filter((e) => !hadEmail.has(e.address)) }, id);
        if (matches.length) throw duplicateError(matches);
      }
      db.prepare('UPDATE contacts SET name = ?, sort_name = ?, letter = ?, company = ?, job_title = ?, notes = ?, favorite = ?, birthday = ?, search = ?, updated_at = ? WHERE id = ?').run(
        c.name,
        fold(c.name),
        indexLetter(c.name),
        c.company,
        c.jobTitle,
        c.notes,
        c.favorite ? 1 : 0,
        c.birthday,
        searchText(c),
        now().toISOString(),
        id,
      );
      writeChildren(id, c);
      return present(q.contact.get(id));
    },

    deleteContact(id) {
      requireContact(id);
      db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
    },

    /** Contatos completos, em ordem alfabética (para exportar). */
    exportContacts({ group, ids } = {}) {
      const where = [];
      const args = [];
      if (group !== undefined) {
        where.push('id IN (SELECT contact_id FROM memberships WHERE group_id = ?)');
        args.push(group);
      }
      if (ids?.length) {
        where.push(`id IN (${ids.map(() => '?').join(',')})`);
        args.push(...ids);
      }
      return db
        .prepare(`SELECT * FROM contacts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sort_name, id`)
        .all(...args)
        .map(present);
    },

    /** Aniversários nos próximos `days` dias (hoje incluído), do mais próximo ao mais distante. */
    birthdays({ days = 30 } = {}) {
      const t = today();
      return db
        .prepare('SELECT id, name, birthday FROM contacts WHERE birthday IS NOT NULL')
        .all()
        .map((r) => ({ id: r.id, name: r.name, birthday: r.birthday, ...nextBirthday(r.birthday, t) }))
        .filter((b) => b.inDays < days)
        .sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name, 'pt-BR'));
    },

    counts() {
      return db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(favorite), 0) AS favorites, COUNT(birthday) AS withBirthday FROM contacts').get();
    },

    // ------------------------------------------------------------ grupos

    listGroups() {
      return db
        .prepare('SELECT g.id, g.name, g.color, COUNT(m.contact_id) AS count FROM contact_groups g LEFT JOIN memberships m ON m.group_id = g.id GROUP BY g.id ORDER BY g.name_key')
        .all()
        .map((g) => ({ id: g.id, name: g.name, color: g.color, count: g.count }));
    },

    createGroup(input) {
      const { name, color } = validateGroup(input);
      if (q.groupByKey.get(fold(name))) throw new HttpError(409, 'group_exists', `Já existe o grupo "${name}".`, { name: 'Já existe um grupo com esse nome.' });
      const { lastInsertRowid } = db.prepare('INSERT INTO contact_groups (name, name_key, color, created_at) VALUES (?, ?, ?, ?)').run(name, fold(name), color ?? GROUP_COLORS[0], now().toISOString());
      const row = q.group.get(Number(lastInsertRowid));
      return { id: row.id, name: row.name, color: row.color, count: 0 };
    },

    updateGroup(id, input) {
      const current = q.group.get(id);
      if (!current) throw new HttpError(404, 'not_found', 'Grupo não encontrado.');
      const patch = validateGroup(input, { partial: true });
      const name = patch.name ?? current.name;
      const other = q.groupByKey.get(fold(name));
      if (other && other.id !== id) throw new HttpError(409, 'group_exists', `Já existe o grupo "${name}".`, { name: 'Já existe um grupo com esse nome.' });
      db.prepare('UPDATE contact_groups SET name = ?, name_key = ?, color = ? WHERE id = ?').run(name, fold(name), patch.color ?? current.color, id);
      return store.listGroups().find((g) => g.id === id);
    },

    /** Apaga o grupo; os contatos continuam, só saem do grupo. */
    deleteGroup(id) {
      if (!q.group.get(id)) throw new HttpError(404, 'not_found', 'Grupo não encontrado.');
      db.prepare('DELETE FROM contact_groups WHERE id = ?').run(id);
    },

    // ------------------------------------------------------------ importação

    /**
     * Importa cartões lidos de vCard ou CSV. Telefones, e-mails e datas inválidos são
     * descartados com aviso (o contato entra sem eles). Contatos que repetem telefone
     * ou e-mail de alguém já salvo (ou de outra linha do arquivo) são pulados.
     * Com dryRun, nada é gravado: devolve o mesmo relatório como prévia.
     */
    importCards({ cards, errors = [] }, { dryRun = false } = {}) {
      if (cards.length > MAX_IMPORT) throw new HttpError(413, 'too_many_contacts', `O arquivo tem ${cards.length} contatos; o limite por importação é ${MAX_IMPORT}.`);
      const report = { dryRun, total: cards.length + errors.filter((e) => /ignorad/.test(e.message)).length, created: 0, duplicates: [], invalid: [], warnings: [], groupsCreated: [], preview: [] };
      for (const e of errors) (/ignorad/.test(e.message) ? report.invalid : report.warnings).push({ line: e.line, name: '', message: e.message });
      const plan = [];
      const seen = new Map();
      const t = today();
      for (const { line, contact: raw, categories = [] } of cards) {
        const name = cleanLine(raw.name).slice(0, 120) || '(sem nome)';
        const warn = (message) => report.warnings.push({ line, name, message });
        const input = { ...raw };
        input.phones = (raw.phones ?? []).filter((p) => {
          try {
            parsePhone(p.number);
            return true;
          } catch (error) {
            if (!(error instanceof PhoneError)) throw error;
            warn(`Telefone "${String(p.number).slice(0, 40)}" ignorado: ${error.message}`);
            return false;
          }
        });
        input.emails = (raw.emails ?? []).filter((e) => {
          try {
            parseEmail(e.address);
            return true;
          } catch (error) {
            if (!(error instanceof EmailError)) throw error;
            warn(`E-mail "${String(e.address).slice(0, 60)}" ignorado: ${error.message}`);
            return false;
          }
        });
        // Repetidos dentro do próprio contato: fica o primeiro
        const uniq = (list, key) => list.filter((item, i) => list.findIndex((o) => key(o) === key(item)) === i);
        input.phones = uniq(input.phones, (p) => parsePhone(p.number).number).slice(0, 10);
        input.emails = uniq(input.emails, (e) => parseEmail(e.address)).slice(0, 10);
        if (input.birthday) {
          try {
            parseBirthday(input.birthday, { today: t });
          } catch (error) {
            warn(`Aniversário "${input.birthday}" ignorado: ${error.message}`);
            delete input.birthday;
          }
        }
        if (typeof input.notes === 'string' && input.notes.length > 2000) {
          input.notes = input.notes.slice(0, 2000);
          warn('Notas cortadas em 2.000 caracteres.');
        }
        for (const field of ['company', 'jobTitle']) {
          if (typeof input[field] === 'string' && input[field].length > 120) input[field] = input[field].slice(0, 120);
        }
        let contact;
        try {
          contact = validateContact(input, { today: t });
        } catch (error) {
          if (!(error instanceof ValidationError)) throw error;
          report.invalid.push({ line, name, message: Object.values(error.fields)[0] });
          continue;
        }
        const keys = [...contact.phones.map((p) => `p:${p.number}`), ...contact.emails.map((e) => `e:${e.address}`)];
        const inFile = keys.map((k) => seen.get(k)).find(Boolean);
        const inDb = findDuplicates(contact)[0];
        if (inDb || inFile) {
          report.duplicates.push({ line, name: contact.name, match: inDb ? inDb.name : inFile, by: inDb ? inDb.by : 'arquivo' });
          continue;
        }
        for (const k of keys) seen.set(k, contact.name);
        plan.push({ contact, categories: [...new Set(categories.map((c) => cleanLine(c).slice(0, 40)).filter(Boolean))].slice(0, 20) });
      }

      const newGroups = new Map();
      for (const { categories } of plan) for (const c of categories) if (!q.groupByKey.get(fold(c)) && !newGroups.has(fold(c))) newGroups.set(fold(c), c);
      report.groupsCreated = [...newGroups.values()];
      report.created = plan.length;
      report.preview = plan.slice(0, 8).map(({ contact }) => ({ name: contact.name, phone: contact.phones[0] ? formatPhone(contact.phones[0].number) : null, email: contact.emails[0]?.address ?? null }));
      if (dryRun) return report;

      transaction(db, () => {
        for (const [key, name] of newGroups) {
          const color = GROUP_COLORS[db.prepare('SELECT COUNT(*) AS n FROM contact_groups').get().n % GROUP_COLORS.length];
          db.prepare('INSERT INTO contact_groups (name, name_key, color, created_at) VALUES (?, ?, ?, ?)').run(name, key, color, now().toISOString());
        }
        for (const { contact, categories } of plan) {
          contact.groups = categories.map((c) => q.groupByKey.get(fold(c)).id);
          store.createContact(contact, { allowDuplicates: true });
        }
      });
      return report;
    },

    close() {
      db.close();
    },
  };

  for (const key of ['createContact', 'updateContact', 'deleteContact', 'createGroup', 'updateGroup', 'deleteGroup']) {
    const fn = store[key];
    store[key] = (...args) => transaction(db, () => fn(...args));
  }
  return store;
}

function validateGroup(input, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(422, 'validation_failed', 'Envie um objeto com name e color.', {});
  const errors = {};
  const out = {};
  const unknown = Object.keys(input).filter((k) => !['name', 'color'].includes(k));
  if (unknown.length) errors.body = `Campos desconhecidos: ${unknown.join(', ')}.`;
  if (!partial || Object.hasOwn(input, 'name')) {
    out.name = typeof input.name === 'string' ? cleanLine(input.name) : '';
    if (!out.name) errors.name = 'Informe o nome do grupo.';
    else if (out.name.length > 40) errors.name = 'No máximo 40 caracteres.';
  }
  if (Object.hasOwn(input, 'color')) {
    if (!GROUP_COLORS.includes(input.color)) errors.color = `Use uma das cores: ${GROUP_COLORS.join(', ')}.`;
    else out.color = input.color;
  }
  if (Object.keys(errors).length) throw new HttpError(422, 'validation_failed', 'Confira os campos destacados.', errors);
  return out;
}
