// Manifest V3 service worker: keeps the optional toolbar badge fresh with today's OTT drop count.

import { getSettings } from './storage.js';
import { loadTvmazeSeries, loadTmdbSeries } from './api.js';

const ALARM_NAME = 'streampulse_badge_refresh';

async function updateBadge() {
  try {
    const settings = await getSettings();
    if (!settings.showBadge) {
      await chrome.action.setBadgeText({ text: '' });
      return;
    }

    let count = 0;
    if (settings.dataSource === 'tmdb' && settings.tmdbKey) {
      const res = await loadTmdbSeries({
        tmdbKey: settings.tmdbKey,
        region: settings.region,
        windowMode: '30',
        providerId: 'ALL',
        cacheMinutes: Math.max(15, settings.cacheMinutes || 30),
        forceRefresh: false
      });
      count = res.items.length;
    } else {
      const res = await loadTvmazeSeries({
        days: 1,
        country: settings.tvmazeCountry || 'ALL',
        cacheMinutes: Math.max(15, settings.cacheMinutes || 30),
        forceRefresh: false
      });
      count = res.items.length;
    }

    const text = count > 99 ? '99+' : (count > 0 ? String(count) : '');
    await chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
    await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    await chrome.action.setBadgeText({ text });
  } catch {
    // Keep silent in background if offline or API temporarily unavailable
  }
}

function scheduleAlarm() {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 120 });
}

chrome.runtime.onInstalled.addListener(() => {
  scheduleAlarm();
  updateBadge();
});

chrome.runtime.onStartup.addListener(() => {
  scheduleAlarm();
  updateBadge();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    updateBadge();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'UPDATE_BADGE') {
    updateBadge().then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  return false;
});
