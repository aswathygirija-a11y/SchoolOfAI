// Shared storage helpers for settings, watchlist, and compact TTL cache.

export const DEFAULT_SETTINGS = {
  dataSource: 'tvmaze',       // 'tvmaze' (zero-config live) | 'tmdb' (region OTT catalog)
  tmdbKey: '',                // TMDB v4 Bearer token or v3 API key
  region: 'US',               // ISO-3166-1 country code for TMDB & optional badge/defaults
  tvmazeCountry: 'ALL',       // 'ALL' or 2-letter code (e.g. 'US', 'GB', 'IN', 'KR', 'JP')
  defaultWindow: '3',         // TVmaze: '1' | '3' | '7'; TMDB: '30' | '90' | 'trending'
  cacheMinutes: 30,           // TTL for cached API results
  showBadge: true,            // Show today's OTT drop count on toolbar icon
  viewMode: 'grid',           // 'grid' | 'list'
  geminiApiKey: '',           // Google AI Studio Gemini API key
  geminiModel: 'gemini-flash-latest', // Default Flash rolling alias
  geminiGrounding: true       // Enable Google Search grounding when available
};

export const REGIONS = [
  { code: 'US', name: 'United States' },
  { code: 'IN', name: 'India' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'CA', name: 'Canada' },
  { code: 'AU', name: 'Australia' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'JP', name: 'Japan' },
  { code: 'KR', name: 'South Korea' },
  { code: 'BR', name: 'Brazil' },
  { code: 'ES', name: 'Spain' },
  { code: 'IT', name: 'Italy' },
  { code: 'MX', name: 'Mexico' },
  { code: 'SG', name: 'Singapore' },
  { code: 'NL', name: 'Netherlands' }
];

const KEYS = {
  SETTINGS: 'sp_settings',
  WATCHLIST: 'sp_watchlist',
  CACHE_PREFIX: 'sp_cache_'
};

export async function getSettings() {
  const data = await chrome.storage.local.get(KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(data[KEYS.SETTINGS] || {}) };
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ [KEYS.SETTINGS]: next });
  return next;
}

export async function getWatchlist() {
  const data = await chrome.storage.local.get(KEYS.WATCHLIST);
  const map = data[KEYS.WATCHLIST];
  return map && typeof map === 'object' ? map : {};
}

export async function toggleWatchlistItem(item) {
  const map = await getWatchlist();
  let saved = false;
  if (map[item.uid]) {
    delete map[item.uid];
    saved = false;
  } else {
    map[item.uid] = { ...item, savedAt: Date.now() };
    saved = true;
  }
  await chrome.storage.local.set({ [KEYS.WATCHLIST]: map });
  return { saved, map };
}

export async function getCache(cacheKey, maxAgeMs) {
  const fullKey = KEYS.CACHE_PREFIX + cacheKey;
  const data = await chrome.storage.local.get(fullKey);
  const entry = data[fullKey];
  if (!entry || !entry.ts) return null;
  if (maxAgeMs > 0 && Date.now() - entry.ts > maxAgeMs) return null;
  return entry;
}

export async function setCache(cacheKey, payload) {
  const fullKey = KEYS.CACHE_PREFIX + cacheKey;
  await chrome.storage.local.set({
    [fullKey]: { ts: Date.now(), data: payload }
  });
}

export async function clearAllCache() {
  const all = await chrome.storage.local.get(null);
  const toRemove = Object.keys(all).filter((k) => k.startsWith(KEYS.CACHE_PREFIX));
  if (toRemove.length > 0) {
    await chrome.storage.local.remove(toRemove);
  }
  return toRemove.length;
}
