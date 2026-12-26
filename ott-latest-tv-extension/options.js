import { getSettings, saveSettings, clearAllCache, REGIONS } from './storage.js';
import { testTmdbConnection } from './api.js';
import { testGeminiConnection, GEMINI_MODEL_OPTIONS } from './gemini.js';

const el = {
  radios: Array.from(document.querySelectorAll('input[name="dataSource"]')),
  sourceTvmazeCard: document.getElementById('sourceTvmazeCard'),
  sourceTmdbCard: document.getElementById('sourceTmdbCard'),
  tmdbSection: document.getElementById('tmdbSection'),
  tmdbKey: document.getElementById('tmdbKey'),
  toggleKeyBtn: document.getElementById('toggleKeyBtn'),
  testTmdbBtn: document.getElementById('testTmdbBtn'),
  testResult: document.getElementById('testResult'),
  regionSelect: document.getElementById('regionSelect'),
  geminiApiKey: document.getElementById('geminiApiKey'),
  toggleGeminiKeyBtn: document.getElementById('toggleGeminiKeyBtn'),
  testGeminiBtn: document.getElementById('testGeminiBtn'),
  geminiTestResult: document.getElementById('geminiTestResult'),
  geminiModelSelect: document.getElementById('geminiModelSelect'),
  geminiCustomModelWrap: document.getElementById('geminiCustomModelWrap'),
  geminiCustomModel: document.getElementById('geminiCustomModel'),
  geminiGroundingCheckbox: document.getElementById('geminiGroundingCheckbox'),
  defaultWindowSelect: document.getElementById('defaultWindowSelect'),
  tvmazeCountrySelect: document.getElementById('tvmazeCountrySelect'),
  cacheMinutesSelect: document.getElementById('cacheMinutesSelect'),
  showBadgeCheckbox: document.getElementById('showBadgeCheckbox'),
  clearCacheBtn: document.getElementById('clearCacheBtn'),
  saveBtn: document.getElementById('saveBtn'),
  saveStatus: document.getElementById('saveStatus')
};

function populateRegions() {
  el.regionSelect.textContent = '';
  for (const r of REGIONS) {
    const opt = document.createElement('option');
    opt.value = r.code;
    opt.textContent = `${r.name} (${r.code})`;
    el.regionSelect.appendChild(opt);
  }
}

function getSelectedSource() {
  const checked = el.radios.find((r) => r.checked);
  return checked ? checked.value : 'tvmaze';
}

function populateDefaultWindows(source, selectedValue) {
  el.defaultWindowSelect.textContent = '';
  const options = source === 'tmdb'
    ? [
        { value: '30', label: 'Last 30 days' },
        { value: '90', label: 'Last 90 days' },
        { value: 'trending', label: 'Trending (6 mo)' }
      ]
    : [
        { value: '1', label: 'Today' },
        { value: '3', label: 'Last 3 days' },
        { value: '7', label: 'Last 7 days' }
      ];

  for (const o of options) {
    const opt = document.createElement('option');
    opt.value = o.value;
    opt.textContent = o.label;
    el.defaultWindowSelect.appendChild(opt);
  }
  const hasVal = options.some((o) => o.value === String(selectedValue));
  el.defaultWindowSelect.value = hasVal ? String(selectedValue) : options[source === 'tmdb' ? 0 : 1].value;
}

function syncSourceCards() {
  const source = getSelectedSource();
  el.sourceTvmazeCard.classList.toggle('selected', source === 'tvmaze');
  el.sourceTmdbCard.classList.toggle('selected', source === 'tmdb');
  el.tmdbSection.style.opacity = source === 'tmdb' ? '1' : '0.68';
}

function populateGeminiModels(savedModel) {
  el.geminiModelSelect.textContent = '';
  for (const m of GEMINI_MODEL_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    el.geminiModelSelect.appendChild(opt);
  }
  const known = GEMINI_MODEL_OPTIONS.some((m) => m.id !== '__custom__' && m.id === savedModel);
  if (known) {
    el.geminiModelSelect.value = savedModel;
    el.geminiCustomModelWrap.classList.add('hidden');
  } else {
    el.geminiModelSelect.value = '__custom__';
    el.geminiCustomModel.value = savedModel || '';
    el.geminiCustomModelWrap.classList.remove('hidden');
  }
}

function getSelectedGeminiModel() {
  if (el.geminiModelSelect.value === '__custom__') {
    return el.geminiCustomModel.value.trim() || 'gemini-flash-latest';
  }
  return el.geminiModelSelect.value || 'gemini-flash-latest';
}

function showInlineStatus(message, isError = false, targetEl = el.testResult) {
  targetEl.textContent = message;
  targetEl.classList.remove('hidden', 'ok', 'err');
  targetEl.classList.add(isError ? 'err' : 'ok');
}

function flashSaveStatus(message, isError = false) {
  el.saveStatus.textContent = message;
  el.saveStatus.style.color = isError ? '#fb7185' : '#34d399';
  setTimeout(() => {
    if (el.saveStatus.textContent === message) {
      el.saveStatus.textContent = '';
    }
  }, 3500);
}

async function init() {
  populateRegions();
  const s = await getSettings();

  for (const r of el.radios) {
    r.checked = r.value === s.dataSource;
    r.addEventListener('change', () => {
      syncSourceCards();
      populateDefaultWindows(getSelectedSource(), el.defaultWindowSelect.value);
    });
  }

  el.tmdbKey.value = s.tmdbKey || '';
  el.regionSelect.value = s.region || 'US';
  el.geminiApiKey.value = s.geminiApiKey || '';
  el.geminiGroundingCheckbox.checked = s.geminiGrounding !== false;
  populateGeminiModels(s.geminiModel || 'gemini-flash-latest');
  el.tvmazeCountrySelect.value = s.tvmazeCountry || 'ALL';
  el.cacheMinutesSelect.value = String(s.cacheMinutes || 30);
  el.showBadgeCheckbox.checked = Boolean(s.showBadge);

  populateDefaultWindows(s.dataSource, s.defaultWindow);
  syncSourceCards();

  el.geminiModelSelect.addEventListener('change', () => {
    const isCustom = el.geminiModelSelect.value === '__custom__';
    el.geminiCustomModelWrap.classList.toggle('hidden', !isCustom);
    if (isCustom) el.geminiCustomModel.focus();
  });

  el.toggleGeminiKeyBtn.addEventListener('click', () => {
    const isPassword = el.geminiApiKey.type === 'password';
    el.geminiApiKey.type = isPassword ? 'text' : 'password';
    el.toggleGeminiKeyBtn.textContent = isPassword ? 'Hide' : 'Show';
  });

  el.testGeminiBtn.addEventListener('click', async () => {
    const key = el.geminiApiKey.value.trim();
    const model = getSelectedGeminiModel();
    if (!key) {
      showInlineStatus('Please paste a Gemini API key first.', true, el.geminiTestResult);
      return;
    }
    el.testGeminiBtn.disabled = true;
    el.testGeminiBtn.textContent = 'Testing…';
    try {
      const res = await testGeminiConnection(key, model);
      const retryNote = res.retried ? ' (schema validated after 1 retry)' : ' (schema validated)';
      showInlineStatus(`Connected to ${res.model} successfully${retryNote}.`, false, el.geminiTestResult);
    } catch (err) {
      showInlineStatus(`Connection failed: ${err.message}`, true, el.geminiTestResult);
    } finally {
      el.testGeminiBtn.disabled = false;
      el.testGeminiBtn.textContent = 'Test';
    }
  });

  el.toggleKeyBtn.addEventListener('click', () => {
    const isPassword = el.tmdbKey.type === 'password';
    el.tmdbKey.type = isPassword ? 'text' : 'password';
    el.toggleKeyBtn.textContent = isPassword ? 'Hide' : 'Show';
  });

  el.testTmdbBtn.addEventListener('click', async () => {
    const key = el.tmdbKey.value.trim();
    if (!key) {
      showInlineStatus('Please paste a TMDB API Read Access Token or v3 API key first.', true);
      return;
    }
    el.testTmdbBtn.disabled = true;
    el.testTmdbBtn.textContent = 'Testing…';
    try {
      await testTmdbConnection(key);
      showInlineStatus('Connected to TMDB successfully.');
    } catch (err) {
      showInlineStatus(`Connection failed: ${err.message}`, true);
    } finally {
      el.testTmdbBtn.disabled = false;
      el.testTmdbBtn.textContent = 'Test';
    }
  });

  el.clearCacheBtn.addEventListener('click', async () => {
    const removed = await clearAllCache();
    flashSaveStatus(`Cleared ${removed} cached ${removed === 1 ? 'entry' : 'entries'}.`);
  });

  el.saveBtn.addEventListener('click', async () => {
    const dataSource = getSelectedSource();
    const tmdbKey = el.tmdbKey.value.trim();

    if (dataSource === 'tmdb' && !tmdbKey) {
      showInlineStatus('Add a TMDB token/key before activating TMDB Catalog mode.', true);
      flashSaveStatus('TMDB key required for TMDB mode.', true);
      return;
    }

    await saveSettings({
      dataSource,
      tmdbKey,
      region: el.regionSelect.value,
      geminiApiKey: el.geminiApiKey.value.trim(),
      geminiModel: getSelectedGeminiModel(),
      geminiGrounding: el.geminiGroundingCheckbox.checked,
      defaultWindow: el.defaultWindowSelect.value,
      tvmazeCountry: el.tvmazeCountrySelect.value,
      cacheMinutes: Number(el.cacheMinutesSelect.value) || 30,
      showBadge: el.showBadgeCheckbox.checked
    });

    chrome.runtime.sendMessage({ type: 'UPDATE_BADGE' }).catch(() => {});
    flashSaveStatus('Settings saved.');
  });
}

init();
