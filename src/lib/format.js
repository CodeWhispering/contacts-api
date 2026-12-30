/** Textos e cores da interface. */

export const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export const GROUP_COLORS = {
  tomato: '#c8553d',
  ochre: '#b7841c',
  olive: '#667a2c',
  teal: '#2b7a72',
  indigo: '#43509e',
  plum: '#8a3f78',
  slate: '#5b6573',
};

export const PHONE_LABEL = { celular: 'celular', whatsapp: 'WhatsApp', trabalho: 'trabalho', casa: 'casa', outro: 'outro' };
export const EMAIL_LABEL = { pessoal: 'pessoal', trabalho: 'trabalho', outro: 'outro' };

export const plural = (n, one, many) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;

/** "1990-07-21" → "21 de julho de 1990"; "--07-21" → "21 de julho". */
export function birthdayText(birthday) {
  const m = /^(?:(\d{4})|-)-(\d{2})-(\d{2})$/.exec(birthday ?? '');
  if (!m) return '';
  const base = `${Number(m[3])} de ${MONTHS[Number(m[2]) - 1]}`;
  return m[1] ? `${base} de ${m[1]}` : base;
}

/** { inDays, turns } → "hoje · faz 36 anos", "amanhã", "em 12 dias · faz 30". */
export function whenText({ inDays, turns }) {
  const when = inDays === 0 ? 'hoje' : inDays === 1 ? 'amanhã' : `em ${inDays} dias`;
  if (turns === null || turns === undefined) return when;
  return `${when} · ${inDays === 0 ? 'faz' : 'fará'} ${turns} ${turns === 1 ? 'ano' : 'anos'}`;
}

/** "--07-21" → "21/07" (lista curta de aniversários). */
export function shortDate(date) {
  const m = /(\d{2})-(\d{2})$/.exec(date ?? '');
  return m ? `${m[2]}/${m[1]}` : '';
}
