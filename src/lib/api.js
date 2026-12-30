/**
 * Cliente da API. Guarda o token (quando o servidor exige) só na aba, em sessionStorage.
 * Vários 401 ao mesmo tempo compartilham um único pedido de token.
 */
const TOKEN_KEY = 'fichario:token';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details ?? null;
  }
}

function readToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveToken(token) {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // sem sessionStorage: o token vale só até recarregar
  }
  memoryToken = token;
}

let memoryToken = readToken();
let askToken = null; // (reason) => Promise<string|null>, definido pela página
let pending = null;

export function onTokenNeeded(fn) {
  askToken = fn;
}

/**
 * @param {string} path
 * @param {{ method?: string, body?: unknown, type?: string, blob?: boolean }} [options]
 */
export async function request(path, { method = 'GET', body, type, blob = false } = {}, retried = false) {
  const headers = {};
  const sentToken = memoryToken;
  if (memoryToken) headers.Authorization = `Bearer ${memoryToken}`;
  let payload;
  if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    headers['Content-Type'] = type ?? 'application/json';
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, 'network', 'Sem conexão com a API. Ela está rodando?');
  }
  if (res.status === 401 && askToken && !retried) {
    const data = await res.json().catch(() => ({}));
    // Outra requisição já conseguiu um token novo enquanto esta estava no ar: só repete
    if (memoryToken && memoryToken !== sentToken) return request(path, { method, body, type, blob }, true);
    pending ??= askToken(data.error?.code === 'invalid_token' ? 'Token inválido. Confira e tente de novo.' : '').finally(() => (pending = null));
    const token = await pending;
    if (token) {
      saveToken(token);
      return request(path, { method, body, type, blob }, true);
    }
    throw new ApiError(401, data.error?.code ?? 'missing_token', data.error?.message ?? 'Token necessário.');
  }
  if (res.status === 204) return null;
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error?.code ?? 'error', data.error?.message ?? `Erro ${res.status}.`, data.error?.details);
  }
  if (blob) return { blob: await res.blob(), filename: /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'contatos' };
  return res.json();
}

/** Baixa um arquivo da API (com o token, se houver). */
export async function download(path) {
  const { blob, filename } = await request(path, { blob: true });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
