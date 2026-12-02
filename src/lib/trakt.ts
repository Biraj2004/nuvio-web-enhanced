import { config } from "./config";

/**
 * Trakt integration mirrored from NuvioMobile TraktAuthRepository.
 * Authorization-code OAuth flow with token refresh + CSRF state validation.
 *  - Authorize: https://trakt.tv/oauth/authorize
 *  - Token:     {API}/oauth/token  (grant_type authorization_code | refresh_token)
 *  - Revoke:    {API}/oauth/revoke
 * Token state persisted in localStorage so the user stays connected.
 */

export const TRAKT_API_URL = config.traktApiUrl || "https://api.trakt.tv";
export const TRAKT_AUTHORIZE_URL = "https://trakt.tv/oauth/authorize";
export const TRAKT_CLIENT_ID = config.traktClientId;
export const TRAKT_REDIRECT_URI = config.traktRedirectUri;

import { getLibraryScope } from "./library";
import { deviceStorageKey } from "./deviceStorage";

const STATE_KEY = "nuvio_trakt_oauth_state";
const AUTH_KEY = "nuvio_trakt_auth";

export interface TraktAuthState {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  createdAt: number;   // seconds
  expiresIn: number;   // seconds
  username?: string;
}

export async function hasTraktCredentials(signal?: AbortSignal): Promise<boolean> {
  if (!TRAKT_CLIENT_ID || !TRAKT_REDIRECT_URI) return false;
  try {
    const response = await fetch("/api/trakt/oauth", { signal });
    return response.ok && (await response.json()).configured === true;
  } catch {
    return false;
  }
}

function requestTraktOAuth(action: "exchange" | "refresh" | "revoke", value: string) {
  return fetch("/api/trakt/oauth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, value }),
  });
}

export function loadTraktAuth(): TraktAuthState | null {
  if (typeof window === "undefined") return null;
  try {
    const key = deviceStorageKey(AUTH_KEY, getLibraryScope());
    const raw = key ? localStorage.getItem(key) : null;
    return raw ? (JSON.parse(raw) as TraktAuthState) : null;
  } catch {
    return null;
  }
}

function saveTraktAuth(state: TraktAuthState | null, key: string | null) {
  if (typeof window === "undefined" || !key) return;
  if (state) localStorage.setItem(key, JSON.stringify(state));
  else localStorage.removeItem(key);
}

export function isTraktConnected(): boolean {
  const s = loadTraktAuth();
  return !!s?.accessToken;
}

function generateState(): string {
  return crypto.randomUUID();
}

/** Build the authorize URL and stash the CSRF state for callback validation. */
export function beginTraktAuth(): string {
  const state = generateState();
  const key = deviceStorageKey(STATE_KEY, getLibraryScope());
  if (typeof window !== "undefined" && key) localStorage.setItem(key, state);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: TRAKT_CLIENT_ID,
    redirect_uri: TRAKT_REDIRECT_URI,
    state,
  });
  return `${TRAKT_AUTHORIZE_URL}?${params.toString()}`;
}

interface TraktTokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  created_at: number;
}

/** Exchange the authorization code for tokens (called from the callback page). */
export async function completeTraktAuth(code: string, returnedState: string | null): Promise<boolean> {
  const scope = getLibraryScope();
  const authKey = deviceStorageKey(AUTH_KEY, scope);
  const stateKey = deviceStorageKey(STATE_KEY, scope);
  if (!authKey || !stateKey) return false;
  if (typeof window !== "undefined") {
    const expected = localStorage.getItem(stateKey);
    if (!expected || expected !== returnedState) {
      console.error("Trakt OAuth state mismatch");
      return false;
    }
    localStorage.removeItem(stateKey);
  }
  try {
    const res = await requestTraktOAuth("exchange", code);
    if (!res.ok || authKey !== deviceStorageKey(AUTH_KEY, getLibraryScope())) return false;
    const token = (await res.json()) as TraktTokenResponse;
    saveTraktAuth({
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      tokenType: token.token_type,
      createdAt: token.created_at,
      expiresIn: token.expires_in,
    }, authKey);
    await refreshTraktUserSettings();
    return true;
  } catch (e) {
    console.error("completeTraktAuth failed", e);
    return false;
  }
}

function isExpiringOrExpired(state: TraktAuthState): boolean {
  const expiresAt = state.createdAt + state.expiresIn;
  const now = Math.floor(Date.now() / 1000);
  return now >= expiresAt - 60;
}

async function refreshTokenIfNeeded(state: TraktAuthState, key: string): Promise<TraktAuthState | null> {
  if (!isExpiringOrExpired(state)) return state;
  try {
    const res = await requestTraktOAuth("refresh", state.refreshToken);
    if (!res.ok || key !== deviceStorageKey(AUTH_KEY, getLibraryScope())) return null;
    const token = (await res.json()) as TraktTokenResponse;
    const next: TraktAuthState = {
      ...state,
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      tokenType: token.token_type,
      createdAt: token.created_at,
      expiresIn: token.expires_in,
    };
    saveTraktAuth(next, key);
    return next;
  } catch (e) {
    console.error("Trakt token refresh failed", e);
    return null;
  }
}

export async function authorizedTraktHeaders(): Promise<Record<string, string> | null> {
  const key = deviceStorageKey(AUTH_KEY, getLibraryScope());
  let state = loadTraktAuth();
  if (!key || !state?.accessToken) return null;
  state = await refreshTokenIfNeeded(state, key);
  if (!state || key !== deviceStorageKey(AUTH_KEY, getLibraryScope())) return null;
  return {
    "trakt-api-version": "2",
    "trakt-api-key": TRAKT_CLIENT_ID,
    Authorization: `Bearer ${state.accessToken}`,
  };
}

export async function refreshTraktUserSettings(): Promise<string | null> {
  const key = deviceStorageKey(AUTH_KEY, getLibraryScope());
  const headers = await authorizedTraktHeaders();
  if (!headers) return null;
  try {
    const res = await fetch(`${TRAKT_API_URL}/users/settings`, { headers });
    if (!res.ok || key !== deviceStorageKey(AUTH_KEY, getLibraryScope())) return null;
    const data = await res.json();
    const username = data?.user?.username;
    const state = loadTraktAuth();
    if (state && username) {
      saveTraktAuth({ ...state, username }, key);
    }
    return username || null;
  } catch {
    return null;
  }
}

export async function disconnectTrakt(): Promise<void> {
  const key = deviceStorageKey(AUTH_KEY, getLibraryScope());
  const state = loadTraktAuth();
  saveTraktAuth(null, key);
  if (state?.accessToken) {
    try {
      await requestTraktOAuth("revoke", state.accessToken);
    } catch { /* ignore */ }
  }
}

/** Scrobble start/stop. ids should contain at least imdb or tmdb. */
export async function traktScrobble(
  action: "start" | "stop" | "pause",
  payload: {
    type: "movie" | "episode";
    ids: { imdb?: string; tmdb?: number };
    title?: string;
    season?: number;
    episode?: number;
    progress: number; // 0..100
  },
): Promise<boolean> {
  const headers = await authorizedTraktHeaders();
  if (!headers) return false;
  const body: {
    progress: number;
    movie?: { ids: { imdb?: string; tmdb?: number } };
    show?: { ids: { imdb?: string; tmdb?: number } };
    episode?: { season?: number; number?: number };
  } = { progress: payload.progress };
  if (payload.type === "movie") {
    body.movie = { ids: payload.ids };
  } else {
    body.show = { ids: payload.ids };
    body.episode = { season: payload.season, number: payload.episode };
  }
  try {
    const res = await fetch(`${TRAKT_API_URL}/scrobble/${action}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok || res.status === 409;
  } catch {
    return false;
  }
}
