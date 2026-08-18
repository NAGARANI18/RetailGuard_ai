/**
 * RetailGuard AI
 * Auth client (Phase 8 — authentication & roles)
 *
 * Every route the backend serves except /auth/* and /health now
 * requires a logged-in user (a Bearer token in the Authorization
 * header). Rather than editing the 20+ existing `fetch(...)` call
 * sites scattered across App.jsx and several page components — and
 * risking one of them silently going unauthenticated because of a
 * typo — this module installs a single interceptor over the global
 * `fetch` once, at app startup. Every request this app already makes
 * to its own backend gets the header automatically, including
 * whatever new call sites get added later.
 */

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

const TOKEN_KEY = "retailguard.token";
const USER_KEY = "retailguard.user";

// Fired whenever the session changes (login, logout, or the
// interceptor discovering a token is no longer valid) so App.jsx can
// react without polling localStorage.
export const AUTH_CHANGED_EVENT = "retailguard-auth-changed";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser() {
  const raw = localStorage.getItem(USER_KEY);

  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

let installed = false;

/**
 * Wrap window.fetch so every request aimed at this app's own API
 * carries the current Bearer token, and a 401 response (an
 * expired/invalid/missing token, discovered mid-session) clears the
 * stored session so the UI falls back to the login screen instead of
 * silently failing every subsequent request. Safe to call more than
 * once — only the first call actually installs the wrapper.
 */
export function installAuthFetch() {
  if (installed) {
    return;
  }

  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input, init = {}) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof Request
        ? input.url
        : String(input);

    if (!url.startsWith(API_BASE_URL)) {
      return originalFetch(input, init);
    }

    const token = getToken();

    const headers = new Headers(
      init.headers ||
        (input instanceof Request ? input.headers : undefined)
    );

    if (token && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${token}`);
    }

    const response = await originalFetch(input, {
      ...init,
      headers,
    });

    if (response.status === 401 && getToken()) {
      clearSession();
    }

    return response;
  };
}
