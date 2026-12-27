export class ApiError extends Error {
    status;
    constructor(message, status) {
        super(message);
        this.status = status;
        this.name = 'ApiError';
    }
}
const TOKEN_KEY = 'kricbuzz-live-token';
const LEGACY_TOKEN_KEY = 'krikbuzz-live-token';
const apiBase = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
export function getSavedToken() {
    const token = window.localStorage.getItem(TOKEN_KEY);
    if (token)
        return token;
    const legacyToken = window.localStorage.getItem(LEGACY_TOKEN_KEY);
    if (legacyToken) {
        window.localStorage.setItem(TOKEN_KEY, legacyToken);
        window.localStorage.removeItem(LEGACY_TOKEN_KEY);
    }
    return legacyToken;
}
export function saveToken(token) {
    if (token) {
        window.localStorage.setItem(TOKEN_KEY, token);
    }
    else {
        window.localStorage.removeItem(TOKEN_KEY);
        window.localStorage.removeItem(LEGACY_TOKEN_KEY);
    }
}
async function request(path, init = {}) {
    const headers = new Headers(init.headers);
    if (init.body)
        headers.set('Content-Type', 'application/json');
    const token = getSavedToken();
    if (token)
        headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(`${apiBase}${path}`, { ...init, headers });
    const data = (await response.json().catch(() => null));
    if (!response.ok) {
        throw new ApiError(data?.message || `Request failed (${response.status})`, response.status);
    }
    return data;
}
export const api = {
    signup: (input) => request('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify(input),
    }),
    login: (input) => request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(input),
    }),
    me: () => request('/api/auth/me'),
    matches: () => request('/api/matches'),
    balls: (matchId, since = 0) => request(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`),
    leaderboard: (matchId) => request(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`),
    predict: (matchId, input) => request(`/api/matches/${encodeURIComponent(matchId)}/predictions`, { method: 'POST', body: JSON.stringify(input) }),
    sendChat: (matchId, text) => request(`/api/matches/${encodeURIComponent(matchId)}/chat`, { method: 'POST', body: JSON.stringify({ text }) }),
    ask: (matchId, question) => request(`/api/matches/${encodeURIComponent(matchId)}/ask`, { method: 'POST', body: JSON.stringify({ question }) }),
    simulate: (matchId) => request(`/api/matches/${encodeURIComponent(matchId)}/simulate`, { method: 'POST' }),
};
export function getWebSocketUrl(matchId, since) {
    const configuredUrl = import.meta.env.VITE_WS_URL;
    const base = configuredUrl
        ? configuredUrl.replace(/\/$/, '')
        : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
    return `${base}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}
