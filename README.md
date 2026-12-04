<div align="center">
  <img src="docs/kurobooru-banner.svg" alt="Kurobooru — Multi-Board Visual Browser" width="100%" />

  <p>
    <img src="public/icon.svg" alt="Kurobooru Logo" width="56" height="56" />
  </p>

  <p>
    <strong>A fast, Material 3 multi-board visual browser for Android &amp; Desktop</strong><br />
    Browse images, GIFs, and HD videos across 7 boorus with unified tag autocomplete, categorized tags, per-rating filters, smart video streaming, and native Android haptics.
  </p>

  <p>
    <a href="https://github.com/ErBenefattore/Kurobooru/releases/latest"><strong>Download Latest Android APK</strong></a> ·
    <a href="https://github.com/ErBenefattore/Kurobooru/releases">All Versions &amp; Releases</a> ·
    <a href="CHANGELOG.md">Changelog</a>
  </p>
</div>

---

## Supported Boards

| Board | Domain | Media | Account Support |
| --- | --- | --- | --- |
| **Danbooru** | `danbooru.donmai.us` | Images, GIFs, Videos | Optional Username + API Key |
| **Paheal** | `rule34.paheal.net` | Images, GIFs, Videos | Optional Username + Session Cookie |
| **Rule34.xxx** | `rule34.xxx` | Images, GIFs, Videos | User ID + API Key |
| **Gelbooru** | `gelbooru.com` | Images, GIFs, Videos | User ID + API Key |
| **TBIB** | `tbib.org` | Images, GIFs, Videos | Optional User ID + API Key / Cookie |
| **ATFBooru** | `booru.allthefallen.moe` | Images, GIFs, Videos | Username + API Key + In-App Browser Verification |
| **Rule34Video** | `rule34video.com` | Multi-quality HD Videos (up to 4K) | Optional Username + Session Cookie |

---

## Key Features

- **Unified & Per-Board Browsing:** Switch seamlessly between **All Sites** or any individual board in **Gallery** (responsive masonry) or **Feed** layout, with 6 sort modes (`Most Recent`, `Top Score`, `Popular`, `Most Views`, `Oldest`, `Random`).
- **Nested Tag Search & Autocomplete:** Smart multi-board tag suggestions with counts & categories, active tag highlighting in every post's tag drawer, and **nested search history** (Back steps to your previous tag query instead of resetting to zero tags).
- **Content Filtering:**
  - Individual per-category **Content Ratings** toggles (**General / Safe**, **Sensitive**, **Questionable**, **Explicit**).
  - Accurate client-side **Block AI posts** switch (instant toggle with zero re-fetch).
  - Global and per-site **Tag Blacklist**.
- **Optimized Media & Video Playback:**
  - Strictly **1 inline video** loads/plays at a time — hover-to-play on PC, viewport-center focus with scroll-settle debounce on mobile.
  - Persistent inline audio across autoplaying videos with auto-fading audio indicator.
  - 768 KB head-chunk pre-warm buffer, CDN redirect cache, fullscreen quality selector (defaulting to **Max** available resolution), double-tap ±10s seek, and mobile swipe navigation in Lightbox.
  - Staged progressive **Full size images** loading with direct CDN bypass (`cdn.donmai.us`, `tbib.org`) and streaming proxy for multi-MB originals.
- **Native Android Experience:**
  - Built-in local Kotlin proxy (`LocalProxyServer.kt`) with native range streaming, Material You dynamic system accent sync, edge-to-edge layout, in-app browser verification for ATFBooru, and **Gboard-style haptic feedback** with adjustable strength (`10%–100%`) or off switch.

---

## Installing on Android

1. Open the [**Releases**](https://github.com/ErBenefattore/Kurobooru/releases) page and download the latest `Kurobooru-vX.Y.Z.apk` (every release stays archived and downloadable).
2. Install the APK on your Android device (Android 7.0+ / API 24+).
3. Upgrading from any previous Kurobooru release installs cleanly in place without erasing your saved favourites, accounts, or settings.

---

## Development & Building Locally

### Prerequisites
- **Node.js** 20+ (`npm install --legacy-peer-deps`)
- **JDK 17** & **Android SDK (API 35)** + **Gradle 8.11+** (for Android APK builds)

### Run Desktop / Web Dev Server
```bash
npm install --legacy-peer-deps
npm run dev
# Opens on http://localhost:3000
```

### Run Type Checks & Unit Tests
```bash
npm run lint
npx tsx --test src/utils/tagQuery.test.ts src/server/urlSafety.test.ts
```

### Build Android Release APK
```bash
npm run build
# Sync dist/ into android/app/src/main/assets/www/
cd android
gradle assembleRelease --no-daemon
```

---

## Release Versioning Policy

Every version is tagged (`vX.Y.Z`) and published to [**GitHub Releases**](https://github.com/ErBenefattore/Kurobooru/releases) with its signed APK attached so every version remains permanently downloadable. See [CHANGELOG.md](CHANGELOG.md) for full release notes.
