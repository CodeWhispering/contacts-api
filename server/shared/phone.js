/**
 * Telefones brasileiros (e internacionais com +).
 *
 * Aceita o que as pessoas digitam: "(11) 98765-4321", "11987654321", "+55 11 98765-4321",
 * "0 11 3333-4444", "0800 123 4567", "4004-1234", "+1 415 555 2671".
 * Guarda numa forma canônica: "+5511987654321", "08001234567", "40041234" ou "+14155552671".
 * Código puro (sem node:*): usado pelo servidor e pela página.
 */

/** DDDs em uso no Brasil (Anatel). */
export const DDDS = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55,
  61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

export class PhoneError extends Error {}

/**
 * @returns {{ number: string, kind: 'celular'|'fixo'|'servico'|'internacional', display: string }}
 * @throws {PhoneError} com a mensagem para a pessoa
 */
export function parsePhone(input) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new PhoneError('Informe o número.');
  if (raw.length > 40) throw new PhoneError('Número longo demais.');
  if (/[^\d\s()+\-./]/.test(raw)) throw new PhoneError('Use só números, espaços, parênteses, hífen e +.');
  const plus = raw.startsWith('+');
  let digits = raw.replace(/\D/g, '');
  if (!digits) throw new PhoneError('Informe o número.');

  // 00 + país (discagem internacional) é o mesmo que +
  if (!plus && /^00[1-9]/.test(digits) && digits.length >= 10) return parsePhone(`+${digits.slice(2)}`);

  if (plus) {
    if (digits.startsWith('55')) return brazilian(digits.slice(2));
    if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) throw new PhoneError('Número internacional inválido: use + código do país e o número (8 a 15 dígitos).');
    return { number: `+${digits}`, kind: 'internacional', display: `+${digits}` };
  }

  // Serviços sem DDD: 0800/0300/0500/0900 (11 dígitos) e 3003/4003/4004/4020/4062 (8 dígitos)
  if (/^0[3589]00\d{7}$/.test(digits)) return { number: digits, kind: 'servico', display: formatPhone(digits) };
  if (/^(300[0-9]|400[0-9]|40[2-9]\d)\d{4}$/.test(digits) && digits.length === 8) return { number: digits, kind: 'servico', display: formatPhone(digits) };

  // Prefixo de discagem nacional: "0 11 ..." ou "0 + operadora (2 dígitos) + DDD + número"
  if (digits.startsWith('0') && (digits.length === 11 || digits.length === 12)) digits = digits.slice(1);
  else if (digits.startsWith('0') && (digits.length === 13 || digits.length === 14)) digits = digits.slice(3);
  // Quem digita 55 sem o +
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13) && DDDS.has(Number(digits.slice(2, 4)))) digits = digits.slice(2);
  return brazilian(digits);
}

function brazilian(digits) {
  if (digits.length === 8 || digits.length === 9) throw new PhoneError('Inclua o DDD, por exemplo (11).');
  if (digits.length !== 10 && digits.length !== 11) throw new PhoneError('Telefone brasileiro tem DDD + 8 ou 9 dígitos.');
  const ddd = Number(digits.slice(0, 2));
  if (!DDDS.has(ddd)) throw new PhoneError(`O DDD ${digits.slice(0, 2)} não existe.`);
  const local = digits.slice(2);
  if (local.length === 9) {
    if (local[0] !== '9') throw new PhoneError('Celular com 9 dígitos começa com 9.');
    return { number: `+55${digits}`, kind: 'celular', display: formatPhone(`+55${digits}`) };
  }
  if (/^[2-5]/.test(local)) return { number: `+55${digits}`, kind: 'fixo', display: formatPhone(`+55${digits}`) };
  if (/^[6-9]/.test(local)) throw new PhoneError('Celular precisa do 9 na frente: são 9 dígitos depois do DDD.');
  throw new PhoneError('Número de telefone fixo inválido.');
}

/** Forma canônica → como mostrar. Desconhecido é devolvido como veio. */
export function formatPhone(number) {
  const n = String(number ?? '');
  let m = /^\+55(\d{2})(9\d{4})(\d{4})$/.exec(n) ?? /^\+55(\d{2})(\d{4})(\d{4})$/.exec(n);
  if (m) return `(${m[1]}) ${m[2]}-${m[3]}`;
  m = /^(0[3589]00)(\d{3})(\d{4})$/.exec(n);
  if (m) return `${m[1]} ${m[2]} ${m[3]}`;
  m = /^(\d{4})(\d{4})$/.exec(n);
  if (m) return `${m[1]}-${m[2]}`;
  return n;
}

/** Celular brasileiro → link do WhatsApp; outros → null. */
export function whatsappLink(number) {
  return /^\+55\d{2}9\d{8}$/.test(number) ? `https://wa.me/${number.slice(1)}` : null;
}

/** Só os dígitos significativos, para busca: "+5511987654321" → "11987654321". */
export function searchDigits(number) {
  const n = String(number ?? '');
  return n.startsWith('+55') ? n.slice(3) : n.replace(/\D/g, '');
}
