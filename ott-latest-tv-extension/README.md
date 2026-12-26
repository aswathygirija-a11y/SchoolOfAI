# StreamPulse — Latest OTT TV Series (Chrome Extension)

A clean, Manifest V3 Chrome extension that shows the latest TV series and new streaming drops across OTT networks — **Netflix, Prime Video, Apple TV+, Disney+, Max, Hulu, Paramount+, Peacock, Crunchyroll**, and more.

## Features

- **Works out of the box (no API key needed):** Uses the live [TVmaze Web Schedule API](https://www.tvmaze.com/api) to pull global streaming drops for Today / 3 Days / 7 Days and groups multi-episode season drops into one card per series.
- **Optional TMDB Mode (All OTTs by Country):** Add a free TMDB API Read Access Token (v4) or API Key (v3) in **Settings** to browse *all* streaming watch providers in your country (US, India, UK, Canada, Australia, Germany, France, Japan, South Korea, etc.) with official logos and JustWatch "Where to Watch" links.
- **Dynamic OTT Network Filter Chips:** Filter across every streaming platform found in the current window.
- **Instant Search, Genre, Country & Sort Filters:** Search by title, OTT network, genre, or language; sort by Newest, Top Rated, or A–Z.
- **Watchlist:** Bookmark series locally in `chrome.storage.local`.
- **Grid & Compact List Views** + **Full Browser Tab Mode** (`popup.html?mode=tab`).
- **Detail Modal:** View synopsis, rating, runtime, recent episode drops, streaming providers, and external links.
- **Gemini Flash AI Assistant (Schema-Validated JSON + SSE Streaming):** Connect your free Google AI Studio API key in **Settings → Gemini Flash AI**. Every Gemini reply uses `response_mime_type: "application/json"` with a strict `response_schema`, is validated against the schema on receipt, and automatically retries once with the exact validation error message if validation fails. Renders structured recommendation cards, verdict badges, and collapsible raw JSON previews.
- **Toolbar Badge & Smart Caching:** Compact TTL caching for instant reopening and optional badge count of today's OTT drops.

## Install in Chrome (Developer Mode)

1. Open Chrome and navigate to `chrome://extensions`.
2. Toggle **Developer mode** ON in the top-right corner.
3. Click **Load unpacked**.
4. Select this folder:
   `C:\Users\aswat\.gemini\antigravity\scratch\ott-latest-tv-extension`
5. Pin **StreamPulse** from the puzzle-piece extensions menu for one-click access.

## Optional: Enable TMDB Regional OTT Catalog

1. Create a free account at [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api).
2. Click the **Settings** gear icon inside StreamPulse.
3. Choose **TMDB Catalog**, paste your **API Read Access Token (v4)** or **API Key (v3)**, click **Test**, pick your country/region (e.g., `US` or `IN`), and click **Save Settings**.

## Optional: Connect Gemini Flash

1. Get a free API key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
2. Click the **Gemini** button (or Settings gear) inside StreamPulse → **Gemini Flash AI**.
3. Paste your key, choose a model (`gemini-flash-latest`, `gemini-2.5-flash`, `gemini-2.0-flash`, or a custom model ID), click **Test**, optionally leave **Google Search grounding** enabled, and click **Save Settings**.

## Files

- `manifest.json` — Manifest V3 configuration
- `popup.html`, `popup.css`, `popup.js` — Popup, full-tab UI & Gemini Flash drawer
- `api.js` — TVmaze & TMDB API clients with episode grouping & URL/HTML sanitization
- `gemini.js` — Gemini Flash REST client with optional Google Search grounding
- `storage.js` — Settings, watchlist, and compact TTL cache helpers
- `background.js` — MV3 service worker for periodic badge updates
- `options.html`, `options.css`, `options.js` — Settings page
- `icons/` — Generated 16px, 48px, and 128px PNG extension icons
