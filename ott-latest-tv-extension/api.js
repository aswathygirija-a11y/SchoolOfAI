// Live OTT TV series API client supporting:
// 1. TVmaze Web Schedule API (default, zero API key required, global OTT drops)
// 2. TMDB API v3/v4 (optional key/token, full regional OTT watch provider catalog)

import { getCache, setCache } from './storage.js';

const TVMAZE_BASE = 'https://api.tvmaze.com';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG_POSTER = 'https://image.tmdb.org/t/p/w342';
const TMDB_IMG_BACKDROP = 'https://image.tmdb.org/t/p/w780';
const TMDB_IMG_LOGO = 'https://image.tmdb.org/t/p/w92';

// Brand accent colors for well-known OTT networks
const PROVIDER_COLORS = [
  [/netflix/i, '#e50914'],
  [/amazon|prime video/i, '#00a8e1'],
  [/apple tv/i, '#cbd5e1'],
  [/disney/i, '#3b82f6'],
  [/hotstar|jiostar|jiocinema/i, '#ec4899'],
  [/hbo|\bmax\b/i, '#8b5cf6'],
  [/hulu/i, '#1ce783'],
  [/paramount/i, '#0064ff'],
  [/peacock/i, '#eab308'],
  [/crunchyroll/i, '#f47521'],
  [/youtube/i, '#ff3333'],
  [/bbc iplayer/i, '#ff4c98'],
  [/itvx/i, '#06b6d4'],
  [/sonyliv|sony liv/i, '#6366f1'],
  [/zee5/i, '#a855f7'],
  [/hoichoi/i, '#ef4444'],
  [/aha\b/i, '#f97316'],
  [/mubi/i, '#38bdf8'],
  [/shudder/i, '#dc2626'],
  [/starz/i, '#0ea5e9'],
  [/mgm\+/i, '#f59e0b'],
  [/viki|rakuten/i, '#2dd4bf'],
  [/tving|wavve|coupang/i, '#fb7185'],
  [/abema|u-next|tver/i, '#22c55e'],
  [/stan\b/i, '#2563eb'],
  [/crave/i, '#0284c7'],
  [/now\b/i, '#10b981'],
  [/tubi/i, '#facc15'],
  [/pluto/i, '#eab308'],
  [/roku/i, '#9333ea']
];

export function getProviderColor(name) {
  if (!name) return '#818cf8';
  for (const [pattern, color] of PROVIDER_COLORS) {
    if (pattern.test(name)) return color;
  }
  // Deterministic soft hue fallback for any smaller OTT network
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  const hue = hash % 360;
  return `hsl(${hue}, 72%, 62%)`;
}

export function sanitizeUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function stripHtml(html) {
  if (!html || typeof html !== 'string') return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  }
  // Fallback for service worker context where DOMParser is unavailable
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatLocalDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getRecentDates(daysCount) {
  const count = Math.max(1, Math.min(7, Number(daysCount) || 1));
  const dates = [];
  const now = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    dates.push(formatLocalDate(d));
  }
  return dates;
}

export function formatRelativeDate(isoDate) {
  if (!isoDate) return 'TBA';
  const todayStr = formatLocalDate(new Date());
  if (isoDate === todayStr) return 'Today';

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (isoDate === formatLocalDate(yesterday)) return 'Yesterday';

  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function buildEpisodeLabel(episodes) {
  if (!episodes || episodes.length === 0) return 'New episode';
  const sorted = [...episodes].sort((a, b) => {
    if ((a.season || 0) !== (b.season || 0)) return (a.season || 0) - (b.season || 0);
    return (a.number || 0) - (b.number || 0);
  });

  if (sorted.length === 1) {
    const ep = sorted[0];
    const s = ep.season ? `S${ep.season}` : '';
    const n = ep.number ? `E${ep.number}` : '';
    const code = [s, n].filter(Boolean).join(' ');
    if (ep.season === 1 && ep.number === 1) return `Premiere · ${code}`;
    if (code && ep.name && ep.name !== 'TBA') return `${code} · ${ep.name}`;
    return code || ep.name || 'New episode';
  }

  const seasons = [...new Set(sorted.map((e) => e.season).filter(Boolean))];
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (seasons.length === 1 && first.number && last.number) {
    return `S${seasons[0]} · E${first.number}–E${last.number} (${sorted.length})`;
  }
  return `${sorted.length} new episodes`;
}

function upgradeHttps(url) {
  if (!url || typeof url !== 'string') return null;
  const safe = sanitizeUrl(url.replace(/^http:\/\//i, 'https://'));
  return safe;
}

async function fetchJson(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) {
      let detail = '';
      try {
        const errBody = await res.json();
        detail = errBody.status_message || errBody.message || '';
      } catch {
        // ignore body parse failure
      }
      throw new Error(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status} (${res.statusText})`);
    }
    return await res.json();
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Request timed out. Please check your connection and try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- TVmaze Web Schedule (Default, No API Key) ----------

async function fetchTvmazeDay(dateStr, maxAgeMs, forceRefresh) {
  const cacheKey = `tvmaze_day_${dateStr}`;
  if (!forceRefresh) {
    const cached = await getCache(cacheKey, maxAgeMs);
    if (cached && Array.isArray(cached.data)) {
      return { items: cached.data, ts: cached.ts, fromCache: true };
    }
  }

  const url = `${TVMAZE_BASE}/schedule/web?date=${encodeURIComponent(dateStr)}&embed=show`;
  const raw = await fetchJson(url);
  if (!Array.isArray(raw)) {
    throw new Error('Unexpected response format from TVmaze.');
  }

  // Group episodes by show ID so full-season drops appear as a single series card
  const byShow = new Map();

  for (const ep of raw) {
    const show = ep._embedded?.show;
    if (!show || !show.id || !show.name) continue;

    // Skip noise entries without a streaming/web channel or network
    const channelObj = show.webChannel || show.network;
    const providerName = channelObj?.name?.trim() || 'Web Streaming';
    const countryCode = channelObj?.country?.code || show.network?.country?.code || 'Global';

    const epEntry = {
      id: ep.id,
      season: ep.season || null,
      number: ep.number || null,
      name: ep.name || '',
      airdate: ep.airdate || dateStr,
      airstamp: ep.airstamp || null,
      runtime: ep.runtime || show.runtime || null,
      summary: stripHtml(ep.summary || '')
    };

    if (!byShow.has(show.id)) {
      const poster = upgradeHttps(show.image?.medium || show.image?.original || ep.image?.medium);
      const backdrop = upgradeHttps(show.image?.original || ep.image?.original || show.image?.medium);
      byShow.set(show.id, {
        uid: `tvmaze:${show.id}`,
        source: 'tvmaze',
        sourceId: show.id,
        title: show.name,
        provider: providerName,
        providers: [providerName],
        providerLogo: null,
        providerColor: getProviderColor(providerName),
        country: countryCode,
        language: show.language || 'Unknown',
        genres: Array.isArray(show.genres) ? show.genres.slice(0, 4) : [],
        rating: typeof show.rating?.average === 'number' ? show.rating.average : null,
        airDate: ep.airdate || dateStr,
        premiered: show.premiered || null,
        type: show.type || null,
        status: show.status || null,
        runtime: show.runtime || ep.runtime || null,
        poster,
        backdrop,
        summary: stripHtml(show.summary || ep.summary || ''),
        externalUrl: sanitizeUrl(show.url),
        watchUrl: sanitizeUrl(show.officialSite),
        episodes: [epEntry],
        episodeCount: 1,
        episodeLabel: '',
        isNewPremiere: false
      });
    } else {
      const existing = byShow.get(show.id);
      if (existing.episodes.length < 30) {
        existing.episodes.push(epEntry);
      }
      existing.episodeCount += 1;
    }
  }

  const compact = Array.from(byShow.values()).map((item) => {
    item.episodeLabel = buildEpisodeLabel(item.episodes);
    item.isNewPremiere = item.episodes.some((e) => e.season === 1 && e.number === 1) || item.premiered === dateStr;
    return item;
  });

  await setCache(cacheKey, compact);
  return { items: compact, ts: Date.now(), fromCache: false };
}

export async function loadTvmazeSeries({ days = 3, country = 'ALL', cacheMinutes = 30, forceRefresh = false } = {}) {
  const maxAgeMs = cacheMinutes * 60 * 1000;
  const dates = getRecentDates(days);

  const dayResults = await Promise.all(
    dates.map((d) => fetchTvmazeDay(d, maxAgeMs, forceRefresh))
  );

  // Merge shows across days (a series airing Mon & Wed appears once with latest date & combined episodes)
  const merged = new Map();
  let oldestTs = Date.now();
  let allCached = true;

  for (const res of dayResults) {
    if (res.ts < oldestTs) oldestTs = res.ts;
    if (!res.fromCache) allCached = false;

    for (const show of res.items) {
      if (country && country !== 'ALL' && show.country !== country) {
        continue;
      }

      if (!merged.has(show.uid)) {
        merged.set(show.uid, { ...show, episodes: [...show.episodes] });
      } else {
        const existing = merged.get(show.uid);
        const seenEpIds = new Set(existing.episodes.map((e) => e.id));
        for (const ep of show.episodes) {
          if (!seenEpIds.has(ep.id) && existing.episodes.length < 40) {
            existing.episodes.push(ep);
          }
        }
        existing.episodeCount = existing.episodes.length;
        if (show.airDate > existing.airDate) existing.airDate = show.airDate;
        if (show.isNewPremiere) existing.isNewPremiere = true;
        existing.episodeLabel = buildEpisodeLabel(existing.episodes);
      }
    }
  }

  const items = Array.from(merged.values()).sort((a, b) => {
    if (b.airDate !== a.airDate) return b.airDate.localeCompare(a.airDate);
    if ((b.rating || 0) !== (a.rating || 0)) return (b.rating || 0) - (a.rating || 0);
    return a.title.localeCompare(b.title);
  });

  // Build dynamic OTT provider list sorted by count descending
  const providerCounts = new Map();
  for (const item of items) {
    providerCounts.set(item.provider, (providerCounts.get(item.provider) || 0) + 1);
  }
  const providers = Array.from(providerCounts.entries())
    .map(([name, count]) => ({
      id: name,
      name,
      count,
      color: getProviderColor(name),
      logo: null
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const countriesSet = new Set();
  for (const item of items) {
    if (item.country) countriesSet.add(item.country);
  }

  const genresSet = new Set();
  for (const item of items) {
    for (const g of item.genres) genresSet.add(g);
  }

  return {
    source: 'tvmaze',
    items,
    providers,
    genres: Array.from(genresSet).sort((a, b) => a.localeCompare(b)),
    countries: Array.from(countriesSet).sort((a, b) => a.localeCompare(b)),
    updatedAt: oldestTs,
    fromCache: allCached
  };
}

// ---------- TMDB API (Optional Token/Key, All Regional OTTs) ----------

function buildTmdbRequest(key, path, params = {}) {
  const trimmed = (key || '').trim();
  if (!trimmed) {
    throw new Error('TMDB API key or Read Access Token is missing. Add one in Settings or switch to TVmaze Live.');
  }

  const url = new URL(`${TMDB_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const headers = { accept: 'application/json' };
  // TMDB v4 Read Access Tokens are JWTs (start with "eyJ" and are long)
  if (trimmed.startsWith('eyJ') || trimmed.length > 45) {
    headers.Authorization = `Bearer ${trimmed}`;
  } else {
    url.searchParams.set('api_key', trimmed);
  }

  return { url: url.toString(), headers };
}

export async function testTmdbConnection(key) {
  const { url, headers } = buildTmdbRequest(key, '/configuration');
  await fetchJson(url, { headers }, 10000);
  return { ok: true };
}

export async function loadTmdbProviders(key, region = 'US', maxAgeMs = 24 * 60 * 60 * 1000, forceRefresh = false) {
  const cacheKey = `tmdb_providers_${region}`;
  if (!forceRefresh) {
    const cached = await getCache(cacheKey, maxAgeMs);
    if (cached && Array.isArray(cached.data)) return cached.data;
  }

  const { url, headers } = buildTmdbRequest(key, '/watch/providers/tv', {
    language: 'en-US',
    watch_region: region
  });
  const data = await fetchJson(url, { headers });
  const list = (data.results || [])
    .sort((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999))
    .slice(0, 36)
    .map((p) => ({
      id: String(p.provider_id),
      name: p.provider_name,
      count: null,
      color: getProviderColor(p.provider_name),
      logo: p.logo_path ? `${TMDB_IMG_LOGO}${p.logo_path}` : null
    }));

  await setCache(cacheKey, list);
  return list;
}

export async function loadTmdbGenres(key, maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
  const cacheKey = 'tmdb_tv_genres';
  const cached = await getCache(cacheKey, maxAgeMs);
  if (cached && Array.isArray(cached.data)) return cached.data;

  const { url, headers } = buildTmdbRequest(key, '/genre/tv/list', { language: 'en-US' });
  const data = await fetchJson(url, { headers });
  const genres = Array.isArray(data.genres) ? data.genres : [];
  await setCache(cacheKey, genres);
  return genres;
}

export async function loadTmdbSeries({
  tmdbKey,
  region = 'US',
  windowMode = '30',
  providerId = 'ALL',
  cacheMinutes = 30,
  forceRefresh = false
} = {}) {
  const maxAgeMs = cacheMinutes * 60 * 1000;
  const cacheKey = `tmdb_discover_${region}_${windowMode}_${providerId}`;

  const [providers, genresList] = await Promise.all([
    loadTmdbProviders(tmdbKey, region, 24 * 60 * 60 * 1000, false),
    loadTmdbGenres(tmdbKey)
  ]);

  if (!forceRefresh) {
    const cached = await getCache(cacheKey, maxAgeMs);
    if (cached && Array.isArray(cached.data)) {
      return {
        source: 'tmdb',
        items: cached.data,
        providers,
        genres: genresList.map((g) => g.name).sort((a, b) => a.localeCompare(b)),
        countries: [],
        updatedAt: cached.ts,
        fromCache: true
      };
    }
  }

  const genreById = new Map(genresList.map((g) => [g.id, g.name]));
  const selectedProvider = providers.find((p) => p.id === providerId) || null;

  const today = new Date();
  const params = {
    include_adult: 'false',
    include_null_first_air_dates: 'false',
    language: 'en-US',
    page: 1,
    watch_region: region,
    with_watch_monetization_types: 'flatrate|free|ads',
    'first_air_date.lte': formatLocalDate(today)
  };

  if (providerId && providerId !== 'ALL') {
    params.with_watch_providers = providerId;
  }

  if (windowMode === 'trending') {
    params.sort_by = 'popularity.desc';
    const since = new Date(today);
    since.setDate(today.getDate() - 180);
    params['first_air_date.gte'] = formatLocalDate(since);
  } else {
    const lookback = Number(windowMode) || 30;
    const since = new Date(today);
    since.setDate(today.getDate() - lookback);
    params['first_air_date.gte'] = formatLocalDate(since);
    params.sort_by = 'first_air_date.desc';
  }

  // Fetch page 1 and page 2 in parallel for richer discovery across OTT platforms
  const req1 = buildTmdbRequest(tmdbKey, '/discover/tv', { ...params, page: 1 });
  const req2 = buildTmdbRequest(tmdbKey, '/discover/tv', { ...params, page: 2 });
  const [page1, page2] = await Promise.all([
    fetchJson(req1.url, { headers: req1.headers }),
    fetchJson(req2.url, { headers: req2.headers }).catch(() => ({ results: [] }))
  ]);

  const combined = [...(page1.results || []), ...(page2.results || [])];
  const seen = new Set();
  const items = [];

  for (const show of combined) {
    if (!show || !show.id || seen.has(show.id)) continue;
    seen.add(show.id);

    const providerLabel = selectedProvider ? selectedProvider.name : `${region} OTT`;
    const genreNames = (show.genre_ids || [])
      .map((id) => genreById.get(id))
      .filter(Boolean)
      .slice(0, 4);

    items.push({
      uid: `tmdb:${show.id}`,
      source: 'tmdb',
      sourceId: show.id,
      title: show.name || show.original_name || 'Untitled',
      provider: providerLabel,
      providers: selectedProvider ? [selectedProvider.name] : [],
      providerLogo: selectedProvider ? selectedProvider.logo : null,
      providerColor: selectedProvider ? selectedProvider.color : '#818cf8',
      country: (show.origin_country && show.origin_country[0]) || region,
      language: (show.original_language || '').toUpperCase() || 'Unknown',
      genres: genreNames,
      rating: typeof show.vote_average === 'number' && show.vote_average > 0
        ? Math.round(show.vote_average * 10) / 10
        : null,
      airDate: show.first_air_date || '',
      premiered: show.first_air_date || null,
      episodeLabel: windowMode === 'trending' ? 'Trending Series' : 'New Series',
      episodeCount: 1,
      episodes: [],
      poster: show.poster_path ? `${TMDB_IMG_POSTER}${show.poster_path}` : null,
      backdrop: show.backdrop_path ? `${TMDB_IMG_BACKDROP}${show.backdrop_path}` : (show.poster_path ? `${TMDB_IMG_POSTER}${show.poster_path}` : null),
      summary: (show.overview || '').trim(),
      status: null,
      runtime: null,
      externalUrl: sanitizeUrl(`https://www.themoviedb.org/tv/${show.id}`),
      watchUrl: null,
      isNewPremiere: windowMode !== 'trending',
      voteCount: show.vote_count || 0
    });
  }

  await setCache(cacheKey, items);
  return {
    source: 'tmdb',
    items,
    providers,
    genres: genresList.map((g) => g.name).sort((a, b) => a.localeCompare(b)),
    countries: [],
    updatedAt: Date.now(),
    fromCache: false
  };
}

export async function fetchTmdbShowProviders(tmdbKey, showId, region = 'US') {
  const cacheKey = `tmdb_wp_${showId}_${region}`;
  const cached = await getCache(cacheKey, 24 * 60 * 60 * 1000);
  if (cached && cached.data) return cached.data;

  const { url, headers } = buildTmdbRequest(tmdbKey, `/tv/${showId}/watch/providers`);
  const data = await fetchJson(url, { headers });
  const regionData = data.results?.[region] || null;
  if (!regionData) {
    const empty = { link: null, providers: [] };
    await setCache(cacheKey, empty);
    return empty;
  }

  const seen = new Set();
  const merged = [];
  for (const bucket of ['flatrate', 'free', 'ads']) {
    for (const p of regionData[bucket] || []) {
      if (seen.has(p.provider_id)) continue;
      seen.add(p.provider_id);
      merged.push({
        id: String(p.provider_id),
        name: p.provider_name,
        type: bucket,
        color: getProviderColor(p.provider_name),
        logo: p.logo_path ? `${TMDB_IMG_LOGO}${p.logo_path}` : null
      });
    }
  }

  const result = {
    link: sanitizeUrl(regionData.link),
    providers: merged
  };
  await setCache(cacheKey, result);
  return result;
}
