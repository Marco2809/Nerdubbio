import { formatApiError, getApiLocale, parseApiErrorBody } from './api-errors';

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const TOKEN_KEY = 'nb_token';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

/** Errore dell'API, con lo stato HTTP (0 = rete assente): solo un 401 vuol dire «sessione finita». */
class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Chiamata con il gettone di chi è collegato; ogni errore arriva già nella sua lingua. */
export async function request(path: string, init: { method: Method; headers?: Record<string, string>; body?: BodyInit }): Promise<Response> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    throw new ApiError(formatApiError('network'), 0);
  }

  if (!res.ok) {
    let msg = formatApiError('server_error');
    try {
      const body = await res.json();
      const { code, vars } = parseApiErrorBody(body);
      msg = formatApiError(code, vars);
    } catch {
      /* ignore */
    }
    throw new ApiError(msg, res.status);
  }
  return res;
}

async function api<T = unknown>(path: string, method: Method = 'GET', body?: unknown): Promise<T> {
  const res = await request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export type AppRole = 'admin' | 'user';

export interface AuthUser {
  id: string;
  email: string | null;
  handle: string;
  display_name: string | null;
  avatar_url?: string | null;
  bio?: string | null;
  roles?: AppRole[];
  /** Se è falso, cosa guarda lo vedono solo gli amici. */
  is_public?: boolean;
  terms_accepted?: boolean;
}

export interface AuthResult {
  token: string;
  user: AuthUser;
}

let inflightMe: Promise<AuthUser | null> | null = null;

export const auth = {
  /** Si chiama solo sotto la riga che chiede di accettare i termini: da qui `terms`. */
  async signup(email: string, password: string, displayName: string): Promise<AuthResult> {
    const r = await api<AuthResult>('/api/auth.php?action=signup', 'POST', {
      email,
      password,
      display_name: displayName,
      terms: true,
    });
    setToken(r.token);
    return r;
  },

  async login(email: string, password: string): Promise<AuthResult> {
    const r = await api<AuthResult>('/api/auth.php?action=login', 'POST', { email, password });
    setToken(r.token);
    return r;
  },

  async google(credential: string): Promise<AuthResult> {
    const r = await api<AuthResult>('/api/auth.php?action=google', 'POST', { credential, terms: true });
    setToken(r.token);
    return r;
  },

  /** null = non collegato. Se il server non risponde lancia un errore e la sessione resta. */
  async me(): Promise<AuthUser | null> {
    if (!getToken()) return null;
    if (inflightMe) return inflightMe;
    inflightMe = (async () => {
      try {
        return await api<AuthUser>('/api/auth.php?action=me');
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 401) throw e;
        clearToken();
        return null;
      } finally {
        inflightMe = null;
      }
    })();
    return inflightMe;
  },

  async forgotPassword(email: string): Promise<void> {
    await api('/api/auth.php?action=forgot', 'POST', { email, lang: getApiLocale() });
  },

  /** Manda per posta il link che elimina l'account senza dover entrare. */
  async requestDeletion(email: string): Promise<void> {
    await api('/api/auth.php?action=delete_request', 'POST', { email, lang: getApiLocale() });
  },

  async confirmDeletion(token: string): Promise<void> {
    await api('/api/auth.php?action=delete_confirm', 'POST', { token });
  },

  async resetPassword(token: string, password: string): Promise<AuthResult> {
    const r = await api<AuthResult>('/api/auth.php?action=reset', 'POST', { token, password });
    setToken(r.token);
    return r;
  },

  async updateProfile(patch: Partial<Pick<AuthUser, 'display_name' | 'bio' | 'avatar_url' | 'handle' | 'is_public'>>): Promise<AuthUser> {
    return api<AuthUser>('/api/auth.php?action=profile', 'PATCH', patch);
  },

  logout(): void {
    clearToken();
  },

  /** Tutti i dati dell'utente in JSON (GDPR art. 20). */
  exportData(): Promise<unknown> {
    return api('/api/auth.php?action=export');
  },

  /** Elimina definitivamente l'account e tutti i dati collegati. */
  deleteAccount(): Promise<{ ok: true }> {
    return api('/api/auth.php?action=delete_account', 'POST', { confirm: 'DELETE_MY_ACCOUNT' });
  },
};

export { api };
