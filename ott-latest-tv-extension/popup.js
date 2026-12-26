import {
  getSettings,
  saveSettings,
  getWatchlist,
  toggleWatchlistItem
} from './storage.js';
import {
  loadTvmazeSeries,
  loadTmdbSeries,
  fetchTmdbShowProviders,
  formatRelativeDate,
  sanitizeUrl,
  getProviderColor
} from './api.js';
import {
  askGeminiAboutFeedStream,
  explainSeriesWithGeminiStream
} from './gemini.js';

const isTabMode = new URLSearchParams(window.location.search).get('mode') === 'tab';
if (isTabMode) {
  document.body.classList.add('tab-mode');
}

const el = {
  sourcePill: document.getElementById('sourcePill'),
  sourceLabel: document.getElementById('sourceLabel'),
  refreshBtn: document.getElementById('refreshBtn'),
  expandBtn: document.getElementById('expandBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  watchlistToggle: document.getElementById('watchlistToggle'),
  watchlistCount: document.getElementById('watchlistCount'),
  providerChips: document.getElementById('providerChips'),
  windowTabs: document.getElementById('windowTabs'),
  countrySelect: document.getElementById('countrySelect'),
  genreSelect: document.getElementById('genreSelect'),
  sortSelect: document.getElementById('sortSelect'),
  viewToggle: document.getElementById('viewToggle'),
  viewIcon: document.getElementById('viewIcon'),
  statusText: document.getElementById('statusText'),
  updatedText: document.getElementById('updatedText'),
  feed: document.getElementById('feed'),
  statePanel: document.getElementById('statePanel'),
  detailModal: document.getElementById('detailModal'),
  modalCloseBtn: document.getElementById('modalCloseBtn'),
  modalBody: document.getElementById('modalBody'),
  aiToggleBtn: document.getElementById('aiToggleBtn'),
  aiDrawer: document.getElementById('aiDrawer'),
  aiCloseBtn: document.getElementById('aiCloseBtn'),
  aiSettingsBtn: document.getElementById('aiSettingsBtn'),
  aiModelTag: document.getElementById('aiModelTag'),
  aiGroundingTag: document.getElementById('aiGroundingTag'),
  aiPrompts: document.getElementById('aiPrompts'),
  aiBody: document.getElementById('aiBody'),
  aiResponse: document.getElementById('aiResponse'),
  aiForm: document.getElementById('aiForm'),
  aiInput: document.getElementById('aiInput'),
  aiSendBtn: document.getElementById('aiSendBtn')
};

const state = {
  settings: null,
  watchlist: {},
  allItems: [],
  providers: [],
  genres: [],
  countries: [],
  updatedAt: null,
  fromCache: false,
  selectedProvider: 'ALL',
  selectedGenre: 'ALL',
  selectedCountry: 'ALL',
  windowMode: '3',
  sortBy: 'newest',
  search: '',
  watchlistOnly: false,
  viewMode: 'grid',
  loading: false,
  error: null,
  tmdbEnrichToken: 0,
  aiLoading: false,
  aiAbortController: null,
  modalAiAbortController: null
};

if (isTabMode) {
  el.expandBtn.classList.add('hidden');
}

function getWindowOptions(source) {
  if (source === 'tmdb') {
    return [
      { id: '30', label: '30 Days' },
      { id: '90', label: '90 Days' },
      { id: 'trending', label: 'Trending' }
    ];
  }
  return [
    { id: '1', label: 'Today' },
    { id: '3', label: '3 Days' },
    { id: '7', label: '7 Days' }
  ];
}

function normalizeWindowForSource(source, val) {
  const opts = getWindowOptions(source);
  if (opts.some((o) => o.id === String(val))) return String(val);
  return opts[source === 'tmdb' ? 0 : 1].id;
}

function getInitials(title) {
  if (!title) return 'TV';
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function timeAgo(ts) {
  if (!ts) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function makeEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function createBookmarkSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z');
  svg.appendChild(path);
  return svg;
}

function updateHeaderPill() {
  const isTmdb = state.settings.dataSource === 'tmdb' && Boolean(state.settings.tmdbKey);
  el.sourcePill.classList.toggle('tmdb', isTmdb);
  el.sourceLabel.textContent = isTmdb ? `TMDB · ${state.settings.region}` : 'TVmaze Live';

  const hasGemini = Boolean((state.settings.geminiApiKey || '').trim());
  el.aiToggleBtn.classList.toggle('connected', hasGemini);
  el.aiModelTag.textContent = state.settings.geminiModel || 'gemini-flash-latest';
  const groundingOn = state.settings.geminiGrounding !== false;
  el.aiGroundingTag.textContent = groundingOn ? 'Search ON' : 'Feed Only';
  el.aiGroundingTag.classList.toggle('off', !groundingOn);
}

// Safely render lightweight Markdown (**bold** and "- " bullets) without innerHTML
function appendFormattedText(container, rawText) {
  const appendInline = (parent, text) => {
    const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        parent.appendChild(makeEl('strong', '', part.slice(2, -2)));
      } else {
        parent.appendChild(document.createTextNode(part));
      }
    }
  };

  const lines = String(rawText || '').split(/\r?\n/);
  let listEl = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      listEl = null;
      continue;
    }
    if (/^[-*•]\s+/.test(line)) {
      if (!listEl) {
        listEl = document.createElement('ul');
        container.appendChild(listEl);
      }
      const li = document.createElement('li');
      appendInline(li, line.replace(/^[-*•]\s+/, ''));
      listEl.appendChild(li);
    } else {
      listEl = null;
      const p = document.createElement('p');
      appendInline(p, line);
      container.appendChild(p);
    }
  }
}

function appendSourcesRow(container, sources) {
  if (!Array.isArray(sources) || sources.length === 0) return;
  const row = makeEl('div', 'ai-sources');
  row.appendChild(makeEl('span', 'ai-sources-label', 'Sources'));
  for (const src of sources) {
    const safe = sanitizeUrl(src.url);
    if (!safe) continue;
    const a = makeEl('a', 'ai-source-link', src.title || safe);
    a.href = safe;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    row.appendChild(a);
  }
  if (row.children.length > 1) container.appendChild(row);
}

function openGeminiSettings() {
  const url = chrome.runtime.getURL('options.html#gemini');
  chrome.tabs.create({ url });
}

function renderAiPrompts() {
  el.aiPrompts.textContent = '';
  const hasGemini = Boolean((state.settings.geminiApiKey || '').trim());
  if (!hasGemini) return;

  const regionLabel = state.settings.region || 'US';
  const prompts = [
    'Best shows to binge tonight from this feed',
    'Top new premieres across all OTT networks',
    'Pick 3 hidden gems with high ratings',
    `Newest trending OTT series in ${regionLabel} this week`
  ];
  for (const text of prompts) {
    const chip = makeEl('button', 'ai-prompt-chip', text);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      el.aiInput.value = text;
      submitGeminiQuery(text);
    });
    el.aiPrompts.appendChild(chip);
  }
}

function openAiDrawer() {
  el.aiDrawer.classList.remove('hidden');
  updateHeaderPill();
  renderAiPrompts();

  const hasGemini = Boolean((state.settings.geminiApiKey || '').trim());
  if (!hasGemini) {
    el.aiForm.classList.add('hidden');
    el.aiResponse.textContent = '';
    const card = makeEl('div', 'ai-setup-card');
    card.appendChild(makeEl('h3', '', 'Connect Gemini Flash'));
    card.appendChild(makeEl('p', '', 'Add your free Google AI Studio API key in Settings to get AI binge picks, spoiler-free verdicts, and live Google Search–grounded OTT recommendations.'));
    const btn = makeEl('button', 'primary-btn', 'Open Gemini Settings');
    btn.type = 'button';
    btn.addEventListener('click', openGeminiSettings);
    card.appendChild(btn);
    el.aiResponse.appendChild(card);
    return;
  }

  el.aiForm.classList.remove('hidden');
  if (el.aiResponse.children.length === 0) {
    const bubble = makeEl('div', 'ai-bubble');
    appendFormattedText(bubble, 'Ask me to recommend shows from your **loaded OTT feed**, compare platforms, or search for the **newest releases** across all streaming services.');
    el.aiResponse.appendChild(bubble);
  }
  el.aiInput.focus();
}

function closeAiDrawer() {
  if (state.aiAbortController) {
    state.aiAbortController.abort();
    state.aiAbortController = null;
  }
  el.aiDrawer.classList.add('hidden');
}

function appendJsonDetails(container, data) {
  const details = makeEl('details', 'ai-json-details');
  details.appendChild(makeEl('summary', '', 'View validated JSON'));
  details.appendChild(makeEl('pre', 'ai-stream-json', JSON.stringify(data, null, 2)));
  container.appendChild(details);
}

function appendValidationBadges(container, { retried, firstError, grounded }) {
  const row = makeEl('div', 'ai-status-row');
  row.appendChild(makeEl('span', 'ai-badge valid', 'Schema Valid'));
  if (retried) {
    const r = makeEl('span', 'ai-badge retried', 'Retried 1×');
    if (firstError) r.title = `Attempt 1 error: ${firstError}`;
    row.appendChild(r);
  }
  if (grounded) {
    row.appendChild(makeEl('span', 'ai-model-tag', 'Grounded'));
  }
  container.appendChild(row);
}

function renderStreamingJsonPreview(bubble, rawText, { attempt = 1, retryError = null } = {}) {
  bubble.textContent = '';
  if (retryError) {
    bubble.appendChild(makeEl('div', 'ai-retry-banner', `Attempt 1 failed validation (${retryError}). Retrying once with error feedback…`));
  } else {
    const label = attempt > 1
      ? 'Streaming retry JSON…'
      : `Streaming schema JSON from ${state.settings.geminiModel || 'gemini-flash-latest'}…`;
    const row = makeEl('div', 'ai-status-row');
    row.appendChild(makeEl('span', 'ai-model-tag', label));
    bubble.appendChild(row);
  }
  const pre = makeEl('pre', 'ai-stream-json', rawText || '');
  pre.appendChild(makeEl('span', 'ai-stream-cursor'));
  bubble.appendChild(pre);
}

function renderValidatedFeedReply(bubble, result) {
  bubble.textContent = '';
  const data = result.data;

  appendValidationBadges(bubble, result);

  if (result.retried && result.firstError) {
    bubble.appendChild(makeEl('div', 'ai-retry-banner', `Fixed after retry. Previous error: ${result.firstError}`));
  }

  bubble.appendChild(makeEl('p', '', data.summary));

  if (data.recommendations.length > 0) {
    const list = makeEl('div', 'ai-rec-list');
    for (const rec of data.recommendations) {
      const card = makeEl('div', 'ai-rec-card');
      const head = makeEl('div', 'ai-rec-head');
      head.appendChild(makeEl('span', 'ai-rec-title', rec.title));
      if (rec.is_from_feed) {
        head.appendChild(makeEl('span', 'ai-in-feed', 'In Feed'));
      }
      card.appendChild(head);

      const tags = makeEl('div', 'ai-rec-tags');
      const plat = makeEl('span', 'ai-rec-platform');
      const dot = makeEl('span', 'ott-dot');
      dot.style.background = getProviderColor(rec.platform);
      plat.appendChild(dot);
      plat.appendChild(makeEl('span', '', rec.platform));
      tags.appendChild(plat);
      tags.appendChild(makeEl('span', 'ai-rec-genre', rec.genre));
      card.appendChild(tags);

      card.appendChild(makeEl('p', 'ai-rec-reason', rec.reason));
      list.appendChild(card);
    }
    bubble.appendChild(list);
  }

  bubble.appendChild(makeEl('div', 'ai-tip', data.follow_up_tip));

  if (result.note) {
    bubble.appendChild(makeEl('div', 'ai-note', result.note));
  }

  appendSourcesRow(bubble, result.sources);
  appendJsonDetails(bubble, data);
}

function getVerdictClass(verdict) {
  if (verdict === 'Must Watch') return 'verdict-must';
  if (verdict === 'Worth a Try') return 'verdict-worth';
  if (verdict === 'Niche Pick') return 'verdict-niche';
  return 'verdict-skip';
}

function renderValidatedSeriesTake(container, result) {
  container.textContent = '';
  const data = result.data;

  const statusRow = makeEl('div', 'ai-status-row');
  statusRow.appendChild(makeEl('span', `ai-badge ${getVerdictClass(data.verdict)}`, data.verdict));
  statusRow.appendChild(makeEl('span', 'ai-badge valid', 'Schema Valid'));
  if (result.retried) {
    const r = makeEl('span', 'ai-badge retried', 'Retried 1×');
    if (result.firstError) r.title = `Attempt 1 error: ${result.firstError}`;
    statusRow.appendChild(r);
  }
  container.appendChild(statusRow);

  if (result.retried && result.firstError) {
    container.appendChild(makeEl('div', 'ai-retry-banner', `Fixed after retry. Previous error: ${result.firstError}`));
  }

  container.appendChild(makeEl('p', '', data.why_watch));

  const vibeRow = makeEl('div', 'ai-take-row');
  vibeRow.appendChild(makeEl('span', 'ai-take-label', 'Vibe'));
  const vibePills = makeEl('div', 'ai-pill-row');
  for (const v of data.vibe) {
    vibePills.appendChild(makeEl('span', 'ai-mini-pill', v));
  }
  vibeRow.appendChild(vibePills);
  container.appendChild(vibeRow);

  const simRow = makeEl('div', 'ai-take-row');
  simRow.appendChild(makeEl('span', 'ai-take-label', 'If you liked'));
  const simPills = makeEl('div', 'ai-pill-row');
  for (const s of data.similar_shows) {
    simPills.appendChild(makeEl('span', 'ai-mini-pill', s));
  }
  simRow.appendChild(simPills);
  container.appendChild(simRow);

  appendSourcesRow(container, result.sources);
  appendJsonDetails(container, data);
}

function setAiSendButtonState(streaming) {
  state.aiLoading = streaming;
  el.aiSendBtn.disabled = false;
  el.aiSendBtn.classList.toggle('stop-mode', streaming);
  el.aiSendBtn.textContent = streaming ? 'Stop' : 'Ask';
  el.aiSendBtn.type = streaming ? 'button' : 'submit';
}

async function submitGeminiQuery(queryText) {
  const query = String(queryText || '').trim();
  if (!query) return;

  if (state.aiAbortController) {
    state.aiAbortController.abort();
    state.aiAbortController = null;
  }

  const hasGemini = Boolean((state.settings.geminiApiKey || '').trim());
  if (!hasGemini) {
    openAiDrawer();
    return;
  }

  const abortController = new AbortController();
  state.aiAbortController = abortController;
  setAiSendButtonState(true);

  el.aiResponse.textContent = '';
  const bubble = makeEl('div', 'ai-bubble');
  renderStreamingJsonPreview(bubble, '', { attempt: 1 });
  el.aiResponse.appendChild(bubble);

  let latestText = '';
  let retryError = null;

  try {
    const items = getFilteredItems();
    const res = await askGeminiAboutFeedStream({
      apiKey: state.settings.geminiApiKey,
      model: state.settings.geminiModel || 'gemini-flash-latest',
      query,
      items: items.length > 0 ? items : state.allItems,
      region: state.settings.region || 'US',
      selectedProvider: state.selectedProvider,
      useGrounding: state.settings.geminiGrounding !== false,
      signal: abortController.signal,
      onRetry: ({ error }) => {
        if (state.aiAbortController !== abortController) return;
        retryError = error;
        latestText = '';
        renderStreamingJsonPreview(bubble, '', { attempt: 2, retryError });
      },
      onChunk: ({ text, attempt }) => {
        if (state.aiAbortController !== abortController) return;
        latestText = text;
        const nearBottom = el.aiBody.scrollHeight - el.aiBody.scrollTop - el.aiBody.clientHeight < 64;
        renderStreamingJsonPreview(bubble, latestText, { attempt, retryError });
        if (nearBottom) {
          el.aiBody.scrollTop = el.aiBody.scrollHeight;
        }
      }
    });

    if (state.aiAbortController !== abortController) return;
    renderValidatedFeedReply(bubble, res);
    el.aiBody.scrollTop = 0;
  } catch (err) {
    if (state.aiAbortController !== abortController) return;
    if (err.name === 'AbortError') {
      bubble.textContent = '';
      if (latestText) {
        bubble.appendChild(makeEl('pre', 'ai-stream-json', latestText));
        bubble.appendChild(makeEl('div', 'ai-note', 'Stopped before validation finished.'));
      } else {
        bubble.textContent = 'Generation stopped.';
      }
    } else {
      el.aiResponse.textContent = '';
      const errBubble = makeEl('div', 'ai-bubble error', err?.message || 'Gemini stream failed.');
      if (err.rawText) {
        const details = makeEl('details', 'ai-json-details');
        details.appendChild(makeEl('summary', '', 'View invalid reply'));
        details.appendChild(makeEl('pre', 'ai-stream-json', err.rawText));
        errBubble.appendChild(details);
      }
      el.aiResponse.appendChild(errBubble);
    }
  } finally {
    if (state.aiAbortController === abortController) {
      state.aiAbortController = null;
      setAiSendButtonState(false);
    }
  }
}

function updateWatchlistUI() {
  const count = Object.keys(state.watchlist).length;
  el.watchlistCount.textContent = String(count);
  el.watchlistToggle.classList.toggle('active', state.watchlistOnly);
}

function updateViewToggle() {
  el.feed.classList.toggle('grid-view', state.viewMode === 'grid');
  el.feed.classList.toggle('list-view', state.viewMode === 'list');
  el.viewIcon.textContent = '';
  if (state.viewMode === 'grid') {
    // Show list icon (to switch to list)
    const lines = [
      ['line', { x1: '8', y1: '6', x2: '21', y2: '6' }],
      ['line', { x1: '8', y1: '12', x2: '21', y2: '12' }],
      ['line', { x1: '8', y1: '18', x2: '21', y2: '18' }],
      ['circle', { cx: '4', cy: '6', r: '1' }],
      ['circle', { cx: '4', cy: '12', r: '1' }],
      ['circle', { cx: '4', cy: '18', r: '1' }]
    ];
    for (const [tag, attrs] of lines) {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      el.viewIcon.appendChild(node);
    }
  } else {
    // Show grid icon (to switch to grid)
    const rects = [
      { x: '3', y: '3', width: '7', height: '7', rx: '1' },
      { x: '14', y: '3', width: '7', height: '7', rx: '1' },
      { x: '3', y: '14', width: '7', height: '7', rx: '1' },
      { x: '14', y: '14', width: '7', height: '7', rx: '1' }
    ];
    for (const attrs of rects) {
      const node = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      el.viewIcon.appendChild(node);
    }
  }
}

function renderWindowTabs() {
  const effectiveSource = state.settings.dataSource === 'tmdb' && state.settings.tmdbKey ? 'tmdb' : 'tvmaze';
  const opts = getWindowOptions(effectiveSource);
  el.windowTabs.textContent = '';

  for (const opt of opts) {
    const btn = makeEl('button', `seg-btn${state.windowMode === opt.id ? ' active' : ''}`, opt.label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      if (state.windowMode === opt.id) return;
      state.windowMode = opt.id;
      renderWindowTabs();
      if (state.watchlistOnly) return;
      loadData(false);
    });
    el.windowTabs.appendChild(btn);
  }
}

function renderCountrySelect() {
  const isTmdb = state.settings.dataSource === 'tmdb' && state.settings.tmdbKey;
  if (isTmdb) {
    el.countrySelect.classList.add('hidden');
    return;
  }
  el.countrySelect.classList.remove('hidden');
  const current = state.selectedCountry;
  el.countrySelect.textContent = '';
  const allOpt = makeEl('option', '', 'Global');
  allOpt.value = 'ALL';
  el.countrySelect.appendChild(allOpt);

  for (const code of state.countries) {
    const opt = makeEl('option', '', code);
    opt.value = code;
    el.countrySelect.appendChild(opt);
  }
  el.countrySelect.value = state.countries.includes(current) ? current : 'ALL';
  state.selectedCountry = el.countrySelect.value;
}

function renderGenreSelect() {
  const current = state.selectedGenre;
  el.genreSelect.textContent = '';
  const allOpt = makeEl('option', '', 'All Genres');
  allOpt.value = 'ALL';
  el.genreSelect.appendChild(allOpt);

  for (const g of state.genres) {
    const opt = makeEl('option', '', g);
    opt.value = g;
    el.genreSelect.appendChild(opt);
  }
  el.genreSelect.value = state.genres.includes(current) ? current : 'ALL';
  state.selectedGenre = el.genreSelect.value;
}

function renderProviderChips() {
  el.providerChips.textContent = '';

  const allChip = makeEl('button', `chip${state.selectedProvider === 'ALL' ? ' active' : ''}`);
  allChip.type = 'button';
  allChip.setAttribute('role', 'tab');
  allChip.appendChild(makeEl('span', '', 'All OTTs'));
  if (!state.watchlistOnly && state.allItems.length > 0) {
    allChip.appendChild(makeEl('span', 'chip-count', String(state.allItems.length)));
  }
  allChip.addEventListener('click', () => selectProvider('ALL'));
  el.providerChips.appendChild(allChip);

  const isTmdb = state.settings.dataSource === 'tmdb' && state.settings.tmdbKey && !state.watchlistOnly;

  for (const p of state.providers) {
    const chip = makeEl('button', `chip${state.selectedProvider === p.id ? ' active' : ''}`);
    chip.type = 'button';
    chip.setAttribute('role', 'tab');

    if (p.logo) {
      const img = makeEl('img', 'chip-logo');
      img.src = p.logo;
      img.alt = '';
      img.loading = 'lazy';
      chip.appendChild(img);
    } else {
      const dot = makeEl('span', 'chip-dot');
      dot.style.background = p.color || '#818cf8';
      chip.appendChild(dot);
    }

    chip.appendChild(makeEl('span', '', p.name));
    if (typeof p.count === 'number') {
      chip.appendChild(makeEl('span', 'chip-count', String(p.count)));
    }
    chip.addEventListener('click', () => selectProvider(p.id));
    el.providerChips.appendChild(chip);
  }

  // Keep selected chip visible when switching in TMDB mode
  if (isTmdb) {
    const active = el.providerChips.querySelector('.chip.active');
    active?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }
}

function selectProvider(providerId) {
  if (state.selectedProvider === providerId) return;
  state.selectedProvider = providerId;
  renderProviderChips();

  const isTmdb = state.settings.dataSource === 'tmdb' && state.settings.tmdbKey && !state.watchlistOnly;
  if (isTmdb) {
    loadData(false);
  } else {
    renderFeed();
  }
}

function renderSkeletons() {
  el.feed.textContent = '';
  el.statePanel.classList.add('hidden');
  el.feed.classList.remove('hidden');

  const count = isTabMode ? 12 : 6;
  for (let i = 0; i < count; i++) {
    const card = makeEl('div', 'skeleton-card');
    card.appendChild(makeEl('div', 'skeleton-box skeleton-poster'));
    card.appendChild(makeEl('div', 'skeleton-box skeleton-line'));
    card.appendChild(makeEl('div', 'skeleton-box skeleton-line short'));
    el.feed.appendChild(card);
  }
}

function showStatePanel({ title, description, primaryAction, secondaryAction }) {
  el.feed.classList.add('hidden');
  el.statePanel.classList.remove('hidden');
  el.statePanel.textContent = '';

  el.statePanel.appendChild(makeEl('h2', 'state-title', title));
  if (description) {
    el.statePanel.appendChild(makeEl('p', 'state-desc', description));
  }

  if (primaryAction || secondaryAction) {
    const row = makeEl('div', 'modal-actions');
    if (primaryAction) {
      const btn = makeEl('button', 'primary-btn', primaryAction.label);
      btn.type = 'button';
      btn.addEventListener('click', primaryAction.onClick);
      row.appendChild(btn);
    }
    if (secondaryAction) {
      const btn = makeEl('button', 'secondary-btn', secondaryAction.label);
      btn.type = 'button';
      btn.addEventListener('click', secondaryAction.onClick);
      row.appendChild(btn);
    }
    el.statePanel.appendChild(row);
  }
}

function getFilteredItems() {
  const sourceItems = state.watchlistOnly
    ? Object.values(state.watchlist)
    : state.allItems;

  const q = state.search.trim().toLowerCase();
  const isTmdbLive = state.settings.dataSource === 'tmdb' && state.settings.tmdbKey && !state.watchlistOnly;

  const filtered = sourceItems.filter((item) => {
    if (!isTmdbLive && state.selectedProvider !== 'ALL') {
      const matchPrimary = item.provider === state.selectedProvider;
      const matchAny = Array.isArray(item.providers) && item.providers.includes(state.selectedProvider);
      if (!matchPrimary && !matchAny) return false;
    }

    if (state.selectedGenre !== 'ALL') {
      if (!Array.isArray(item.genres) || !item.genres.includes(state.selectedGenre)) return false;
    }

    if (!isTmdbLive && state.selectedCountry !== 'ALL' && !state.watchlistOnly) {
      if (item.country !== state.selectedCountry) return false;
    }

    if (q) {
      const hay = [
        item.title,
        item.provider,
        ...(item.providers || []),
        ...(item.genres || []),
        item.episodeLabel || '',
        item.country || '',
        item.language || ''
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (state.sortBy === 'rating') {
      const diff = (b.rating || 0) - (a.rating || 0);
      if (diff !== 0) return diff;
    } else if (state.sortBy === 'title') {
      return a.title.localeCompare(b.title);
    }
    // default: newest
    if ((b.airDate || '') !== (a.airDate || '')) {
      return (b.airDate || '').localeCompare(a.airDate || '');
    }
    return (b.rating || 0) - (a.rating || 0);
  });

  return sorted;
}

function buildPosterNode(item) {
  const wrap = makeEl('div', 'poster-wrap');

  const createFallback = () => {
    const fb = makeEl('div', 'poster-fallback');
    fb.style.background = `radial-gradient(circle at 25% 20%, ${item.providerColor || '#6366f1'}44, #0f172a 72%)`;
    fb.appendChild(makeEl('div', 'poster-initials', getInitials(item.title)));
    fb.appendChild(makeEl('div', 'poster-fallback-sub', item.provider || 'OTT'));
    return fb;
  };

  if (item.poster) {
    const img = makeEl('img', 'poster-img');
    img.src = item.poster;
    img.alt = `${item.title} poster`;
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      img.replaceWith(createFallback());
    }, { once: true });
    wrap.appendChild(img);
  } else {
    wrap.appendChild(createFallback());
  }

  wrap.appendChild(makeEl('div', 'poster-scrim'));

  // OTT Badge (top-left)
  const ottBadge = makeEl('span', 'ott-badge');
  ottBadge.dataset.uid = item.uid;
  if (item.providerLogo) {
    const logo = makeEl('img', 'ott-logo-mini');
    logo.src = item.providerLogo;
    logo.alt = '';
    ottBadge.appendChild(logo);
  } else {
    const dot = makeEl('span', 'ott-dot');
    dot.style.background = item.providerColor || '#818cf8';
    ottBadge.appendChild(dot);
  }
  ottBadge.appendChild(makeEl('span', 'ott-badge-text', item.provider || 'OTT'));
  wrap.appendChild(ottBadge);

  // Bookmark button (top-right)
  const saved = Boolean(state.watchlist[item.uid]);
  const saveBtn = makeEl('button', `save-btn${saved ? ' saved' : ''}`);
  saveBtn.type = 'button';
  saveBtn.title = saved ? 'Remove from watchlist' : 'Save to watchlist';
  saveBtn.setAttribute('aria-label', saveBtn.title);
  saveBtn.appendChild(createBookmarkSvg());
  saveBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const res = await toggleWatchlistItem(item);
    state.watchlist = res.map;
    updateWatchlistUI();
    saveBtn.classList.toggle('saved', res.saved);
    saveBtn.title = res.saved ? 'Remove from watchlist' : 'Save to watchlist';
    if (state.watchlistOnly) renderFeed();
  });
  wrap.appendChild(saveBtn);

  // Rating & New Premiere badges (bottom)
  const bottom = makeEl('div', 'poster-bottom');
  if (item.rating) {
    bottom.appendChild(makeEl('span', 'rating-pill', `★ ${item.rating.toFixed(1)}`));
  } else {
    bottom.appendChild(makeEl('span', ''));
  }
  if (item.isNewPremiere) {
    bottom.appendChild(makeEl('span', 'new-pill', 'NEW'));
  }
  wrap.appendChild(bottom);

  return wrap;
}

function buildCard(item) {
  const card = makeEl('article', 'card');
  card.tabIndex = 0;
  card.dataset.uid = item.uid;

  card.appendChild(buildPosterNode(item));

  const body = makeEl('div', 'card-body');

  if (state.viewMode === 'list') {
    const topRow = makeEl('div', 'list-top-row');
    const tag = makeEl('span', 'list-provider-tag');
    const dot = makeEl('span', 'ott-dot');
    dot.style.background = item.providerColor || '#818cf8';
    tag.appendChild(dot);
    tag.appendChild(makeEl('span', '', item.provider || 'OTT'));
    topRow.appendChild(tag);
    if (item.rating) {
      topRow.appendChild(makeEl('span', 'list-rating', `★ ${item.rating.toFixed(1)}`));
    }
    body.appendChild(topRow);
  }

  body.appendChild(makeEl('h3', 'card-title', item.title));
  body.appendChild(makeEl('div', 'card-ep', item.episodeLabel || 'New release'));

  const meta = makeEl('div', 'card-meta');
  const genreText = item.genres?.length ? item.genres.slice(0, 2).join(' · ') : (item.country || '');
  meta.appendChild(makeEl('span', 'card-genre', genreText));
  meta.appendChild(makeEl('span', 'card-date', formatRelativeDate(item.airDate)));
  body.appendChild(meta);

  card.appendChild(body);

  card.addEventListener('click', () => openModal(item));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openModal(item);
    }
  });

  return card;
}

function renderFeed() {
  const items = getFilteredItems();

  // Status bar text
  if (state.watchlistOnly) {
    el.statusText.textContent = `Watchlist · ${items.length} saved series`;
    el.updatedText.textContent = '';
  } else {
    const netCount = new Set(items.map((i) => i.provider)).size;
    const isTmdbAll = state.settings.dataSource === 'tmdb' && state.selectedProvider === 'ALL';
    if (isTmdbAll) {
      el.statusText.textContent = `Showing ${items.length} series across ${state.settings.region} OTT networks`;
    } else {
      el.statusText.textContent = `Showing ${items.length} series · ${netCount} OTT ${netCount === 1 ? 'network' : 'networks'}`;
    }
    el.updatedText.textContent = state.updatedAt ? `Updated ${timeAgo(state.updatedAt)}` : '';
  }

  if (items.length === 0) {
    if (state.watchlistOnly) {
      showStatePanel({
        title: 'Your watchlist is empty',
        description: 'Click the bookmark icon on any TV series to save it here for quick access.',
        primaryAction: {
          label: 'Browse Latest Releases',
          onClick: () => {
            state.watchlistOnly = false;
            updateWatchlistUI();
            renderFeed();
          }
        }
      });
    } else {
      showStatePanel({
        title: 'No matching TV series found',
        description: 'Try clearing your search or choosing a wider date window or "All OTTs".',
        primaryAction: {
          label: 'Reset Filters',
          onClick: () => {
            state.search = '';
            state.selectedGenre = 'ALL';
            state.selectedCountry = 'ALL';
            state.selectedProvider = 'ALL';
            el.searchInput.value = '';
            el.clearSearchBtn.classList.add('hidden');
            el.genreSelect.value = 'ALL';
            el.countrySelect.value = 'ALL';
            renderProviderChips();
            if (state.settings.dataSource === 'tmdb' && state.settings.tmdbKey) {
              loadData(false);
            } else {
              renderFeed();
            }
          }
        }
      });
    }
    return;
  }

  el.statePanel.classList.add('hidden');
  el.feed.classList.remove('hidden');
  el.feed.textContent = '';

  const fragment = document.createDocumentFragment();
  for (const item of items) {
    fragment.appendChild(buildCard(item));
  }
  el.feed.appendChild(fragment);

  // In TMDB "All OTTs" mode, enrich visible top cards with their real streaming provider badges
  if (
    !state.watchlistOnly &&
    state.settings.dataSource === 'tmdb' &&
    state.settings.tmdbKey &&
    state.selectedProvider === 'ALL'
  ) {
    enrichVisibleTmdbProviders(items.slice(0, isTabMode ? 24 : 12));
  }
}

async function enrichVisibleTmdbProviders(itemsToEnrich) {
  const token = ++state.tmdbEnrichToken;
  const targets = itemsToEnrich.filter((item) => item.source === 'tmdb' && (!item.providers || item.providers.length === 0));
  if (targets.length === 0) return;

  let cursor = 0;
  const concurrency = 4;

  async function worker() {
    while (cursor < targets.length) {
      if (token !== state.tmdbEnrichToken) return;
      const item = targets[cursor++];
      try {
        const res = await fetchTmdbShowProviders(state.settings.tmdbKey, item.sourceId, state.settings.region);
        if (token !== state.tmdbEnrichToken) return;
        if (res.providers && res.providers.length > 0) {
          const primary = res.providers[0];
          item.provider = primary.name;
          item.providers = res.providers.map((p) => p.name);
          item.providerLogo = primary.logo;
          item.providerColor = primary.color;
          if (res.link) item.watchUrl = res.link;

          const badge = el.feed.querySelector(`.ott-badge[data-uid="${CSS.escape(item.uid)}"]`);
          if (badge) {
            badge.textContent = '';
            if (primary.logo) {
              const logo = makeEl('img', 'ott-logo-mini');
              logo.src = primary.logo;
              logo.alt = '';
              badge.appendChild(logo);
            } else {
              const dot = makeEl('span', 'ott-dot');
              dot.style.background = primary.color;
              badge.appendChild(dot);
            }
            const extra = res.providers.length > 1 ? ` +${res.providers.length - 1}` : '';
            badge.appendChild(makeEl('span', 'ott-badge-text', `${primary.name}${extra}`));
          }
        }
      } catch {
        // Ignore individual enrichment failures
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
}

async function openModal(item) {
  el.detailModal.classList.remove('hidden');
  el.modalBody.textContent = '';

  const hero = makeEl('div', 'modal-hero');
  if (item.backdrop || item.poster) {
    const img = makeEl('img');
    img.src = item.backdrop || item.poster;
    img.alt = '';
    hero.appendChild(img);
  }
  hero.appendChild(makeEl('div', 'modal-hero-scrim'));
  el.modalBody.appendChild(hero);

  const head = makeEl('div', 'modal-head');
  if (item.poster) {
    const poster = makeEl('img', 'modal-poster');
    poster.src = item.poster;
    poster.alt = `${item.title} poster`;
    head.appendChild(poster);
  }
  const titleBlock = makeEl('div', 'modal-title-block');
  const titleEl = makeEl('h2', 'modal-title', item.title);
  titleEl.id = 'modalTitle';
  titleBlock.appendChild(titleEl);

  const sub = makeEl('div', 'modal-sub');
  if (item.rating) sub.appendChild(makeEl('span', '', `★ ${item.rating.toFixed(1)}/10`));
  if (item.airDate) sub.appendChild(makeEl('span', '', formatRelativeDate(item.airDate)));
  if (item.runtime) sub.appendChild(makeEl('span', '', `${item.runtime}m`));
  if (item.language && item.language !== 'Unknown') sub.appendChild(makeEl('span', '', item.language));
  if (item.status) sub.appendChild(makeEl('span', '', item.status));
  titleBlock.appendChild(sub);
  head.appendChild(titleBlock);
  el.modalBody.appendChild(head);

  const content = makeEl('div', 'modal-content');

  // Genres
  if (item.genres && item.genres.length > 0) {
    const grow = makeEl('div', 'genre-row');
    for (const g of item.genres) {
      grow.appendChild(makeEl('span', 'genre-tag', g));
    }
    content.appendChild(grow);
  }

  // Summary
  const summaryText = item.summary || 'No synopsis available for this series yet.';
  content.appendChild(makeEl('p', 'modal-summary', summaryText));

  // Streaming Networks section
  const provSection = makeEl('div');
  provSection.appendChild(makeEl('h3', 'detail-section-title', 'Available On'));
  const provPills = makeEl('div', 'provider-pills');

  const renderProviderPills = (list) => {
    provPills.textContent = '';
    for (const p of list) {
      const pill = makeEl('span', 'provider-pill');
      if (p.logo) {
        const img = makeEl('img');
        img.src = p.logo;
        img.alt = '';
        pill.appendChild(img);
      } else {
        const dot = makeEl('span', 'ott-dot');
        dot.style.background = p.color || '#818cf8';
        pill.appendChild(dot);
      }
      pill.appendChild(makeEl('span', '', p.name));
      provPills.appendChild(pill);
    }
  };

  renderProviderPills([{
    name: item.provider,
    logo: item.providerLogo,
    color: item.providerColor
  }]);
  provSection.appendChild(provPills);
  content.appendChild(provSection);

  // Recent episodes list for TVmaze drops
  if (item.episodes && item.episodes.length > 0) {
    const epSection = makeEl('div');
    epSection.appendChild(makeEl('h3', 'detail-section-title', item.episodes.length === 1 ? 'Latest Episode' : `Recent Drop (${item.episodes.length} Episodes)`));
    const epList = makeEl('div', 'ep-list');
    const sortedEps = [...item.episodes].sort((a, b) => {
      if (b.airdate !== a.airdate) return (b.airdate || '').localeCompare(a.airdate || '');
      if ((b.season || 0) !== (a.season || 0)) return (b.season || 0) - (a.season || 0);
      return (b.number || 0) - (a.number || 0);
    });
    for (const ep of sortedEps.slice(0, 12)) {
      const row = makeEl('div', 'ep-item');
      const code = [ep.season ? `S${ep.season}` : '', ep.number ? `E${ep.number}` : ''].filter(Boolean).join('');
      const label = [code, ep.name].filter(Boolean).join(' · ') || 'New Episode';
      row.appendChild(makeEl('span', 'ep-item-title', label));
      row.appendChild(makeEl('span', 'ep-item-date', formatRelativeDate(ep.airdate)));
      epList.appendChild(row);
    }
    epSection.appendChild(epList);
    content.appendChild(epSection);
  }

  // Action buttons
  const actions = makeEl('div', 'modal-actions');
  const isSaved = Boolean(state.watchlist[item.uid]);
  const saveAction = makeEl('button', isSaved ? 'secondary-btn' : 'primary-btn', isSaved ? 'Remove from Watchlist' : 'Save to Watchlist');
  saveAction.type = 'button';
  saveAction.addEventListener('click', async () => {
    const res = await toggleWatchlistItem(item);
    state.watchlist = res.map;
    updateWatchlistUI();
    saveAction.textContent = res.saved ? 'Remove from Watchlist' : 'Save to Watchlist';
    saveAction.className = res.saved ? 'secondary-btn' : 'primary-btn';
    renderFeed();
  });
  actions.appendChild(saveAction);

  const safeExternal = sanitizeUrl(item.externalUrl);
  if (safeExternal) {
    const extLink = makeEl('a', 'secondary-btn', item.source === 'tmdb' ? 'View on TMDB' : 'View on TVmaze');
    extLink.href = safeExternal;
    extLink.target = '_blank';
    extLink.rel = 'noopener noreferrer';
    actions.appendChild(extLink);
  }

  const safeWatch = sanitizeUrl(item.watchUrl);
  if (safeWatch) {
    const watchLink = makeEl('a', 'secondary-btn', item.source === 'tmdb' ? 'Where to Watch' : 'Official Site');
    watchLink.href = safeWatch;
    watchLink.target = '_blank';
    watchLink.rel = 'noopener noreferrer';
    actions.appendChild(watchLink);
  }

  content.appendChild(actions);

  // Inline Gemini Flash streaming spoiler-free verdict inside the detail modal
  const geminiWrap = makeEl('div');
  const askItemBtn = makeEl('button', 'ai-mini-btn', '✦ Why watch? (Gemini Flash)');
  askItemBtn.type = 'button';
  askItemBtn.addEventListener('click', async () => {
    if (!state.settings.geminiApiKey?.trim()) {
      openGeminiSettings();
      return;
    }

    if (state.modalAiAbortController) {
      state.modalAiAbortController.abort();
    }
    const abortController = new AbortController();
    state.modalAiAbortController = abortController;

    geminiWrap.textContent = '';
    const box = makeEl('div', 'ai-inline-box');
    const hdr = makeEl('div', 'ai-inline-header');
    hdr.appendChild(makeEl('span', '', '✦ Gemini Flash Take'));
    const stopBtn = makeEl('button', 'ai-inline-stop', 'Stop');
    stopBtn.type = 'button';
    stopBtn.addEventListener('click', () => abortController.abort());
    hdr.appendChild(stopBtn);
    box.appendChild(hdr);

    const body = makeEl('div', 'ai-bubble');
    body.style.padding = '0';
    body.style.border = 'none';
    body.style.background = 'transparent';
    renderStreamingJsonPreview(body, '', { attempt: 1 });
    box.appendChild(body);
    geminiWrap.appendChild(box);

    let latestText = '';
    let retryError = null;

    try {
      const res = await explainSeriesWithGeminiStream({
        apiKey: state.settings.geminiApiKey,
        model: state.settings.geminiModel || 'gemini-flash-latest',
        item,
        region: state.settings.region || 'US',
        useGrounding: state.settings.geminiGrounding !== false,
        signal: abortController.signal,
        onRetry: ({ error }) => {
          if (state.modalAiAbortController !== abortController) return;
          retryError = error;
          latestText = '';
          renderStreamingJsonPreview(body, '', { attempt: 2, retryError });
        },
        onChunk: ({ text, attempt }) => {
          if (state.modalAiAbortController !== abortController) return;
          latestText = text;
          renderStreamingJsonPreview(body, latestText, { attempt, retryError });
        }
      });
      if (state.modalAiAbortController !== abortController) return;
      stopBtn.remove();
      renderValidatedSeriesTake(body, res);
    } catch (err) {
      if (state.modalAiAbortController !== abortController) return;
      stopBtn.remove();
      if (err.name === 'AbortError') {
        if (latestText) {
          body.textContent = '';
          body.appendChild(makeEl('pre', 'ai-stream-json', latestText));
          body.appendChild(makeEl('div', 'ai-note', 'Stopped before validation finished.'));
        } else {
          geminiWrap.textContent = '';
          askItemBtn.disabled = false;
          askItemBtn.textContent = '✦ Why watch? (Gemini Flash)';
          geminiWrap.appendChild(askItemBtn);
        }
      } else {
        geminiWrap.textContent = '';
        askItemBtn.disabled = false;
        askItemBtn.textContent = '✦ Retry Gemini Flash';
        geminiWrap.appendChild(askItemBtn);
        const errNote = makeEl('div', 'ai-note', err?.message || 'Gemini stream failed.');
        errNote.style.color = '#fb7185';
        geminiWrap.appendChild(errNote);
      }
    } finally {
      if (state.modalAiAbortController === abortController) {
        state.modalAiAbortController = null;
      }
    }
  });
  geminiWrap.appendChild(askItemBtn);
  content.appendChild(geminiWrap);

  el.modalBody.appendChild(content);

  // Lazy-fetch complete OTT watch providers in TMDB mode
  if (item.source === 'tmdb' && state.settings.tmdbKey) {
    try {
      const wp = await fetchTmdbShowProviders(state.settings.tmdbKey, item.sourceId, state.settings.region);
      if (wp.providers && wp.providers.length > 0) {
        renderProviderPills(wp.providers);
      }
      if (wp.link && !safeWatch) {
        const watchLink = makeEl('a', 'secondary-btn', 'Where to Watch');
        watchLink.href = wp.link;
        watchLink.target = '_blank';
        watchLink.rel = 'noopener noreferrer';
        actions.appendChild(watchLink);
      }
    } catch {
      // Keep default badge if watch providers lookup fails
    }
  }
}

function closeModal() {
  if (state.modalAiAbortController) {
    state.modalAiAbortController.abort();
    state.modalAiAbortController = null;
  }
  el.detailModal.classList.add('hidden');
}

async function loadData(forceRefresh = false) {
  if (state.loading) return;
  state.loading = true;
  state.error = null;
  el.refreshBtn.classList.add('spinning');
  renderSkeletons();
  el.statusText.textContent = 'Fetching latest OTT TV series…';

  try {
    const useTmdb = state.settings.dataSource === 'tmdb' && Boolean(state.settings.tmdbKey);
    let result;

    if (useTmdb) {
      result = await loadTmdbSeries({
        tmdbKey: state.settings.tmdbKey,
        region: state.settings.region,
        windowMode: state.windowMode,
        providerId: state.selectedProvider,
        cacheMinutes: state.settings.cacheMinutes,
        forceRefresh
      });
    } else {
      result = await loadTvmazeSeries({
        days: Number(state.windowMode) || 3,
        country: state.selectedCountry,
        cacheMinutes: state.settings.cacheMinutes,
        forceRefresh
      });
    }

    state.allItems = result.items;
    state.providers = result.providers;
    state.genres = result.genres;
    state.countries = result.countries;
    state.updatedAt = result.updatedAt;
    state.fromCache = result.fromCache;

    // If previously selected provider disappeared from TVmaze window, reset to ALL
    if (
      !useTmdb &&
      state.selectedProvider !== 'ALL' &&
      !state.providers.some((p) => p.id === state.selectedProvider)
    ) {
      state.selectedProvider = 'ALL';
    }

    renderProviderChips();
    renderCountrySelect();
    renderGenreSelect();
    renderFeed();

    if (!result.fromCache) {
      chrome.runtime.sendMessage({ type: 'UPDATE_BADGE' }).catch(() => {});
    }
  } catch (err) {
    state.error = err?.message || 'Unable to load TV series data.';
    el.statusText.textContent = 'Failed to load releases';
    showStatePanel({
      title: 'Could not load OTT releases',
      description: state.error,
      primaryAction: {
        label: 'Retry',
        onClick: () => loadData(true)
      },
      secondaryAction: {
        label: 'Open Settings',
        onClick: () => chrome.runtime.openOptionsPage()
      }
    });
  } finally {
    state.loading = false;
    el.refreshBtn.classList.remove('spinning');
  }
}

function bindEvents() {
  el.sourcePill.addEventListener('click', () => chrome.runtime.openOptionsPage());
  el.settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());
  el.aiToggleBtn.addEventListener('click', openAiDrawer);
  el.aiCloseBtn.addEventListener('click', closeAiDrawer);
  el.aiSettingsBtn.addEventListener('click', openGeminiSettings);
  el.aiDrawer.addEventListener('click', (e) => {
    if (e.target === el.aiDrawer) closeAiDrawer();
  });
  el.aiForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (state.aiLoading) return;
    submitGeminiQuery(el.aiInput.value);
  });
  el.aiSendBtn.addEventListener('click', (e) => {
    if (state.aiLoading && state.aiAbortController) {
      e.preventDefault();
      state.aiAbortController.abort();
    }
  });

  el.expandBtn.addEventListener('click', () => {
    const url = chrome.runtime.getURL('popup.html?mode=tab');
    chrome.tabs.create({ url });
  });

  el.refreshBtn.addEventListener('click', () => loadData(true));

  el.searchInput.addEventListener('input', () => {
    state.search = el.searchInput.value;
    el.clearSearchBtn.classList.toggle('hidden', !state.search);
    renderFeed();
  });

  el.clearSearchBtn.addEventListener('click', () => {
    state.search = '';
    el.searchInput.value = '';
    el.clearSearchBtn.classList.add('hidden');
    el.searchInput.focus();
    renderFeed();
  });

  el.watchlistToggle.addEventListener('click', () => {
    state.watchlistOnly = !state.watchlistOnly;
    updateWatchlistUI();
    renderProviderChips();
    renderFeed();
  });

  el.countrySelect.addEventListener('change', () => {
    state.selectedCountry = el.countrySelect.value;
    renderFeed();
  });

  el.genreSelect.addEventListener('change', () => {
    state.selectedGenre = el.genreSelect.value;
    renderFeed();
  });

  el.sortSelect.addEventListener('change', () => {
    state.sortBy = el.sortSelect.value;
    renderFeed();
  });

  el.viewToggle.addEventListener('click', async () => {
    state.viewMode = state.viewMode === 'grid' ? 'list' : 'grid';
    updateViewToggle();
    renderFeed();
    await saveSettings({ viewMode: state.viewMode });
  });

  el.modalCloseBtn.addEventListener('click', closeModal);
  el.detailModal.addEventListener('click', (e) => {
    if (e.target === el.detailModal) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!el.detailModal.classList.contains('hidden')) {
        closeModal();
      } else if (!el.aiDrawer.classList.contains('hidden')) {
        closeAiDrawer();
      }
    }
  });
}

async function init() {
  state.settings = await getSettings();
  state.watchlist = await getWatchlist();

  const effectiveSource = state.settings.dataSource === 'tmdb' && state.settings.tmdbKey ? 'tmdb' : 'tvmaze';
  state.windowMode = normalizeWindowForSource(effectiveSource, state.settings.defaultWindow);
  state.selectedCountry = state.settings.tvmazeCountry || 'ALL';
  state.viewMode = state.settings.viewMode || 'grid';

  updateHeaderPill();
  updateWatchlistUI();
  updateViewToggle();
  renderWindowTabs();
  bindEvents();

  await loadData(false);
}

init();
