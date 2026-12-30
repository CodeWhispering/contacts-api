import { describe, expect, it } from 'vitest';
import { ValidationError, parseBirthday, validateContact } from '../server/shared/contact.js';
import { parseEmail, suggestEmail } from '../server/shared/email.js';
import { formatPhone, parsePhone, searchDigits, whatsappLink } from '../server/shared/phone.js';
import { fold, indexLetter, initials } from '../server/shared/text.js';

const error = (fn) => {
  try {
    fn();
  } catch (e) {
    return e.message;
  }
  return null;
};

describe('telefones', () => {
  it('aceita os jeitos comuns de digitar e guarda a forma canônica', () => {
    for (const input of ['(11) 98765-4321', '11987654321', '+55 11 98765-4321', '55 11 98765-4321', '011 98765-4321', '0 21 11 98765-4321', '0055 11 98765 4321']) {
      expect(parsePhone(input), input).toEqual({ number: '+5511987654321', kind: 'celular', display: '(11) 98765-4321' });
    }
    expect(parsePhone('(19) 3433-1234')).toEqual({ number: '+551934331234', kind: 'fixo', display: '(19) 3433-1234' });
    expect(parsePhone('0800 123 4567')).toEqual({ number: '08001234567', kind: 'servico', display: '0800 123 4567' });
    expect(parsePhone('4004-1234')).toEqual({ number: '40041234', kind: 'servico', display: '4004-1234' });
    expect(parsePhone('+1 (415) 555-2671')).toEqual({ number: '+14155552671', kind: 'internacional', display: '+14155552671' });
  });

  it('explica o que está errado', () => {
    expect(error(() => parsePhone(''))).toBe('Informe o número.');
    expect(error(() => parsePhone('98765-4321'))).toBe('Inclua o DDD, por exemplo (11).');
    expect(error(() => parsePhone('(20) 98765-4321'))).toBe('O DDD 20 não existe.');
    expect(error(() => parsePhone('(11) 8765-4321'))).toBe('Celular precisa do 9 na frente: são 9 dígitos depois do DDD.');
    expect(error(() => parsePhone('(11) 88765-4321'))).toBe('Celular com 9 dígitos começa com 9.');
    expect(error(() => parsePhone('(11) 1234-5678'))).toBe('Número de telefone fixo inválido.');
    expect(error(() => parsePhone('11 9876'))).toBe('Telefone brasileiro tem DDD + 8 ou 9 dígitos.');
    expect(error(() => parsePhone('ligar pra ele'))).toBe('Use só números, espaços, parênteses, hífen e +.');
    expect(error(() => parsePhone('+12'))).toMatch(/^Número internacional inválido/);
  });

  it('formata, liga ao WhatsApp e extrai dígitos para busca', () => {
    expect(formatPhone('+5511987654321')).toBe('(11) 98765-4321');
    expect(formatPhone('+551934331234')).toBe('(19) 3433-1234');
    expect(whatsappLink('+5511987654321')).toBe('https://wa.me/5511987654321');
    expect(whatsappLink('+551934331234')).toBeNull();
    expect(searchDigits('+5511987654321')).toBe('11987654321');
    expect(searchDigits('+14155552671')).toBe('14155552671');
  });
});

describe('e-mails', () => {
  it('normaliza e valida', () => {
    expect(parseEmail('  Ana.Souza+trabalho@Empresa.COM.br ')).toBe('ana.souza+trabalho@empresa.com.br');
    expect(parseEmail('mailto:joao@exemplo.com')).toBe('joao@exemplo.com');
    for (const bad of ['ana', 'ana@', '@exemplo.com', 'ana@exemplo', 'ana..b@exemplo.com', 'ana@-exemplo.com', 'ana@exemplo.c0m', 'a b@exemplo.com']) {
      expect(() => parseEmail(bad), bad).toThrow();
    }
  });

  it('sugere domínios comuns digitados errado', () => {
    expect(suggestEmail('ana@gmial.com')).toBe('ana@gmail.com');
    expect(suggestEmail('ana@hotmal.com')).toBe('ana@hotmail.com');
    expect(suggestEmail('ana@outlok.com')).toBe('ana@outlook.com');
    expect(suggestEmail('ana@gmail.com')).toBeNull();
    expect(suggestEmail('ana@ig.com.br')).toBeNull();
    expect(suggestEmail('ana@minhaempresa.com.br')).toBeNull();
  });
});

describe('texto', () => {
  it('busca sem acentos, letra do índice e iniciais', () => {
    expect(fold('  Conceição  DA Silva ')).toBe('conceicao da silva');
    expect(indexLetter('Ângela')).toBe('A');
    expect(indexLetter('Øyvind')).toBe('#');
    expect(indexLetter('3M Brasil')).toBe('#');
    expect(initials('Maria da Silva')).toBe('MS');
    expect(initials('Zé')).toBe('Z');
  });
});

describe('validação do contato', () => {
  it('normaliza telefones, e-mails e rótulos', () => {
    const c = validateContact({ name: '  Ana   Souza ', phones: ['(11) 98765-4321', { label: 'trabalho', number: '11 3333-4444' }, '(19) 3433-1234'], emails: [{ address: 'ANA@X.COM' }] });
    expect(c.name).toBe('Ana Souza');
    expect(c.phones).toEqual([
      { label: 'celular', number: '+5511987654321' },
      { label: 'trabalho', number: '+551133334444' },
      { label: 'casa', number: '+551934331234' },
    ]);
    expect(c.emails).toEqual([{ label: 'pessoal', address: 'ana@x.com' }]);
    expect(c).toMatchObject({ company: '', notes: '', favorite: false, birthday: null, groups: [] });
  });

  it('junta todos os erros por campo', () => {
    let e;
    try {
      validateContact({ name: ' ', phones: ['11 98765-4321', '(11) 98765-4321', '123'], emails: ['x@'], birthday: '2026-02-30', groups: ['a'], cor: 'azul' });
    } catch (err) {
      e = err;
    }
    expect(e).toBeInstanceOf(ValidationError);
    expect(e.fields).toEqual({
      body: 'Campos desconhecidos: cor.',
      name: 'Informe o nome.',
      'phones.1.number': 'Número repetido.',
      'phones.2.number': 'Telefone brasileiro tem DDD + 8 ou 9 dígitos.',
      'emails.0.address': 'E-mail precisa ter nome, @ e domínio, como ana@exemplo.com.br.',
      birthday: 'Essa data não existe.',
      'groups.0': 'Use o id numérico do grupo.',
    });
  });

  it('alteração parcial valida só o que veio', () => {
    expect(validateContact({ favorite: true }, { partial: true })).toEqual({ favorite: true });
    expect(validateContact({ birthday: '' }, { partial: true })).toEqual({ birthday: null });
  });

  it('aniversário com e sem ano', () => {
    expect(parseBirthday('1990-03-15', { today: '2026-12-03' })).toBe('1990-03-15');
    expect(parseBirthday('--02-29')).toBe('--02-29');
    expect(() => parseBirthday('2027-01-01', { today: '2026-12-03' })).toThrow('entre 1900 e hoje');
    expect(() => parseBirthday('15/03/1990')).toThrow('AAAA-MM-DD');
    expect(() => parseBirthday('1991-02-29')).toThrow('não existe');
  });
});
