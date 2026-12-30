import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { csvBirthday, csvCell, detectDelimiter, parseContactsCsv, parseCsv, toCsv } from '../server/csv.js';
import { escapeValue, foldLine, parseVCards, splitName, toVCard } from '../server/vcard.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const contact = {
  name: 'Ana Maria Souza',
  company: 'Estúdio Aurora; Design',
  jobTitle: 'Designer',
  notes: 'Prefere WhatsApp, só depois das 14h\nTem dois sócios',
  favorite: true,
  birthday: '--07-21',
  phones: [
    { label: 'celular', number: '+5511987654321' },
    { label: 'trabalho', number: '+551133334444' },
  ],
  emails: [{ label: 'trabalho', address: 'ana@estudioaurora.com.br' }],
  groups: [{ id: 1, name: 'Trabalho' }, { id: 2, name: 'Freelance, 2026' }],
  updatedAt: '2026-12-03T13:00:00.000Z',
};

describe('vCard', () => {
  it('exporta 3.0 com escape, CRLF e tipos', () => {
    const v = toVCard(contact);
    expect(v.startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n')).toBe(true);
    expect(v).toContain('N:Souza;Ana Maria;;;\r\n');
    expect(v).toContain('ORG:Estúdio Aurora\\; Design\r\n');
    expect(v).toContain('TEL;TYPE=CELL:+5511987654321\r\n');
    expect(v).toContain('TEL;TYPE=WORK,VOICE:+551133334444\r\n');
    expect(v).toContain('EMAIL;TYPE=INTERNET,WORK:ana@estudioaurora.com.br\r\n');
    expect(v).toContain('BDAY:--07-21\r\n');
    expect(v).toContain('CATEGORIES:Trabalho,Freelance\\, 2026\r\n');
    expect(v).toContain('NOTE:Prefere WhatsApp\\, só depois das 14h\\nTem dois sócios\r\n');
    expect(v).toContain('REV:2026-12-03T13:00:00Z\r\n');
    expect(v.endsWith('END:VCARD\r\n')).toBe(true);
  });

  it('dobra linhas longas em 75 bytes sem partir acentos', () => {
    const line = `NOTE:${'ção '.repeat(40)}`;
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join('')).toBe(line);
    expect(escapeValue('a\\b')).toBe('a\\\\b');
    expect(splitName('Zé')).toEqual({ given: 'Zé', family: '' });
  });

  it('ida e volta preserva os dados', () => {
    const { cards, errors } = parseVCards(toVCard({ ...contact, notes: 'x'.repeat(300) + ' fim' }));
    expect(errors).toEqual([]);
    expect(cards[0].contact).toMatchObject({
      name: 'Ana Maria Souza',
      company: 'Estúdio Aurora; Design',
      notes: 'x'.repeat(300) + ' fim',
      birthday: '--07-21',
      phones: [
        { label: 'celular', number: '+5511987654321' },
        { label: 'trabalho', number: '+551133334444' },
      ],
    });
    expect(cards[0].categories).toEqual(['Trabalho', 'Freelance, 2026']);
  });

  it('lê exportação de Android 2.1 (quoted-printable com acento e quebra soft)', () => {
    const { cards, errors } = parseVCards(fixture('android-2.1.vcf'));
    expect(cards).toHaveLength(2);
    expect(cards[0].contact).toMatchObject({
      name: 'João Conceição',
      notes: 'Conheci na palestra de segurança, falar sobre o projeto de redes.',
      phones: [
        { label: 'celular', number: '+55 19 99876-5432' },
        { label: 'casa', number: '1934331234' },
      ],
      emails: [{ label: 'pessoal', address: 'joao.conceicao@exemplo.com.br' }],
    });
    expect(cards[1].contact.phones).toEqual([
      { label: 'trabalho', number: '(19) 3422-0000' },
      { label: 'celular', number: '12345' },
    ]);
    expect(errors).toEqual([{ line: 18, message: 'Cartão sem nome (FN, N ou ORG) ignorado.' }]);
  });

  it('lê iPhone 3.0 (item1., aniversário sem ano) e 4.0 (tel: URI)', () => {
    const { cards } = parseVCards(fixture('iphone-3.0.vcf'));
    expect(cards[0].contact).toMatchObject({
      name: 'Ana Maria Souza',
      company: 'Estúdio Aurora',
      jobTitle: 'Designer',
      birthday: '--07-21',
      notes: 'Prefere WhatsApp, só depois das 14h\nTem dois sócios',
      phones: [{ label: '', number: '(11) 98765-4321' }],
      emails: [{ label: 'trabalho', address: 'ana@estudioaurora.com.br' }],
    });
    expect(cards[0].categories).toEqual(['Trabalho', 'Freelance']);
    expect(cards[1].contact).toMatchObject({ name: 'Rafael Lima', birthday: '1995-02-10', phones: [{ label: 'celular', number: '+55-21-99999-0000' }] });
  });

  it('avisa sobre cartão sem END', () => {
    expect(parseVCards('BEGIN:VCARD\nFN:Sem fim\n').errors).toEqual([{ line: 1, message: 'Cartão sem END:VCARD no fim do arquivo ignorado.' }]);
  });
});

describe('CSV', () => {
  it('lê aspas, aspas duplas, quebras de linha e detecta o separador', () => {
    expect(detectDelimiter('a;b;c\n1,5;2;3')).toBe(';');
    expect(detectDelimiter('"a;b",c,d')).toBe(',');
    expect(parseCsv('nome;nota\r\n"Ana";"disse ""oi""\nduas vezes"\r\n\r\nBia;')).toEqual([
      ['nome', 'nota'],
      ['Ana', 'disse "oi"\nduas vezes'],
      ['Bia', ''],
    ]);
  });

  it('protege contra fórmulas e exporta para o Excel', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('+5511987654321')).toBe("'+5511987654321");
    expect(csvCell('a;b')).toBe('"a;b"');
    const out = toCsv([{ ...contact, groups: [{ name: 'Trabalho' }] }]);
    expect(out.startsWith('﻿Nome;Empresa;Cargo;Telefones;E-mails;Grupos;Aniversário;Favorito;Notas\r\n')).toBe(true);
    expect(out).toContain('celular: (11) 98765-4321 | trabalho: (11) 3333-4444');
    expect(out).toContain(';sim;');
  });

  it('ida e volta pelo próprio formato', () => {
    const { cards } = parseContactsCsv(toCsv([contact]));
    expect(cards[0].contact).toMatchObject({
      name: 'Ana Maria Souza',
      company: 'Estúdio Aurora; Design',
      favorite: true,
      birthday: '--07-21',
      notes: contact.notes,
      phones: [
        { label: 'celular', number: '(11) 98765-4321' },
        { label: 'trabalho', number: '(11) 3333-4444' },
      ],
      emails: [{ label: 'trabalho', address: 'ana@estudioaurora.com.br' }],
    });
  });

  it('lê exportação do Google Contatos', () => {
    const { cards } = parseContactsCsv(fixture('google.csv'));
    expect(cards[0]).toMatchObject({
      line: 2,
      contact: {
        name: 'Carla Mendes',
        company: 'Padaria Trigo',
        jobTitle: 'Gerente',
        birthday: '1988-11-05',
        phones: [
          { label: 'celular', number: '+55 19 98888-7777' },
          { label: 'celular', number: '+55 19 98888-6666' },
          { label: 'trabalho', number: '(19) 3401-2020' },
        ],
        emails: [{ label: 'trabalho', address: 'carla@padariatrigo.com.br' }],
      },
      categories: ['Clientes'],
    });
    expect(cards[1].contact).toMatchObject({ name: 'Diego', birthday: '--04-30', notes: 'Mora em Piracicaba\nJoga RPG' });
    expect(cards[1].categories).toEqual([]);
  });

  it('lê exportação do Outlook (data em inglês)', () => {
    const { cards } = parseContactsCsv(fixture('outlook.csv'));
    expect(cards[0].contact).toMatchObject({
      name: 'Helena Rocha',
      birthday: '1979-03-25',
      phones: [
        { label: 'celular', number: '(11) 96666-5555' },
        { label: 'trabalho', number: '(11) 3555-4444' },
      ],
    });
    expect(cards[0].categories).toEqual(['Fornecedores']);
    expect(cards[1].contact).toMatchObject({ name: 'Igor Prado', emails: [{ address: 'igor@' }] });
    expect(cards[1].contact.birthday).toBeUndefined();
  });

  it('datas de planilha e cabeçalho sem nome', () => {
    expect(csvBirthday('15/03/1990')).toBe('1990-03-15');
    expect(csvBirthday('5/3')).toBe('--03-05');
    expect(parseContactsCsv('telefone;email\n11 98765-4321;a@b.com').errors[0].message).toMatch(/coluna de nome/);
  });
});
