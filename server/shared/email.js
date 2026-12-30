/**
 * E-mails: validação prática (o que os provedores aceitam de fato) e
 * sugestão para erros de digitação comuns em domínios populares no Brasil.
 * Código puro (sem node:*): usado pelo servidor e pela página.
 */

export class EmailError extends Error {}

const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Devolve o e-mail normalizado (minúsculas, sem espaços nas pontas) ou lança EmailError. */
export function parseEmail(input) {
  let email = String(input ?? '').trim();
  if (!email) throw new EmailError('Informe o e-mail.');
  email = email.replace(/^mailto:/i, '').toLowerCase();
  if (email.length > 254) throw new EmailError('E-mail longo demais.');
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) throw new EmailError('E-mail precisa ter nome, @ e domínio, como ana@exemplo.com.br.');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || !LOCAL.test(local)) throw new EmailError('A parte antes do @ tem caracteres inválidos.');
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) throw new EmailError('O domínio do e-mail é inválido.');
  if (!/^[a-z]{2,24}$/.test(labels.at(-1))) throw new EmailError('O domínio precisa terminar em algo como .com ou .br.');
  return email;
}

const KNOWN = ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com.br', 'yahoo.com', 'icloud.com', 'live.com', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'msn.com', 'proton.me', 'ig.com.br', 'globo.com'];

/** Distância de edição (Damerau, transposição simples) limitada a strings curtas. */
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** "ana@gmial.com" → "ana@gmail.com"; sem sugestão → null. */
export function suggestEmail(email) {
  const at = String(email ?? '').lastIndexOf('@');
  if (at < 1) return null;
  const domain = email.slice(at + 1).toLowerCase();
  if (!domain || KNOWN.includes(domain)) return null;
  let best = null;
  let bestDistance = 3;
  for (const known of KNOWN) {
    const dist = distance(domain, known);
    if (dist < bestDistance) [best, bestDistance] = [known, dist];
  }
  return best ? `${email.slice(0, at)}@${best}` : null;
}
