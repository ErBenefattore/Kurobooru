# Changelog

All notable changes and downloadable Android APK builds of **Kurobooru** are documented here and archived under [GitHub Releases](https://github.com/ErBenefattore/Kurobooru/releases).

---

## v1.5.2 (versionCode 29)
- **Fixed Missing Videos & GIFs in Media Filter Selectors:**
  - **Gelbooru:** Fixed broken OR group spacing (`{ video ~ webm ~ mp4 }` and `{ animated_gif ~ gif }`) so Gelbooru no longer treats `{video`, `mp4}`, `{animated_gif`, and `gif}` as invalid literal tags, and added `-gif` to the Images filter.
  - **Rule34.xxx & TBIB:** Removed destructive upstream tag negations (`-gif -animated_gif` on Video queries and `-video -webm -mp4` on GIF queries) that were excluding dual-tagged videos and GIFs before client-side file-extension filtering, raised filtered page limits to 60, and merged secondary tags (`animated_gif` on Rule34.xxx, `gif` & `webm` on TBIB) whenever primary results have fewer than 30 posts.

## v1.5.1 (versionCode 28)
- **Clean Autocomplete Counts (No `0` Flash):** Hid unknown/zero counts on instant local tag autocomplete matches and cached known tag counts/categories client-side so counts never jump from `0` to the full post count as live results arrive.

## v1.5.0 (versionCode 27)
- **Fixed Global & Parent/Child Scroll Freezes:** Eliminated all overlapping `document.body.style.overflow` lock/restore races across `LightboxModal`, `PoolReaderModal`, `ReelsView`, and `scrollPostIntoView` by consolidating scroll locking into a single deterministic owner in `App.tsx`, memoizing Lightbox callbacks, and auto-clamping `lightboxIndex` if the post list shrinks.
- **In-App Offline Downloads Vault:** Added a dedicated **Downloads** feed in the header Feeds menu (and Settings → Privacy) backed by a new native Android `/api/local-media` HTTP Range streaming endpoint in `LocalProxyServer.kt` and device download scanner in `MainActivity.kt` — letting you browse, filter, shuffle, and watch all saved public and private `.nomedia` images and HD videos 100% offline in Gallery, Feed, Reels, and Lightbox.
- **Fixed Parent/Child Swipe Direction:** Aligned `parent:<id>` search ordering with the left-to-right Variant Strip, added variant-strip horizontal swipe stepping in Lightbox, and guarded `PoolReaderModal` against post-swipe synthetic clicks so swiping right-to-left always moves cleanly to the post on the right.
- **Seamless Instant Tag Autocomplete:** Added 0ms client-side LRU exact & prefix caching plus a local tag pool from loaded posts/favourites/history, cut debounce to 45ms, propagated `AbortSignal` cancellation to upstreams, and added a fast-board race window in `All Sites` mode so slow straggler boards never stall suggestions.
- **Sticky Search Bar Auto-Dismiss:** Resuming scrolling (>45px) or tapping outside the floating sticky search bar now automatically dismisses it without having to scroll back to the top.
- **Organic Multi-Board Home Mixing:** Added `mixBoardPostsOrganic` (and coalesced multi-board page 2+ appends) so the All Sites home feed blends boards naturally with occasional 2-post clusters while strictly capping consecutive same-board streaks instead of repeating rigid 1-by-1 patterns or dumping 10+ posts from one board in a row.
- **Silent Auto-Retry & Auto-Hide Broken Images:** `ResilientImage` now silently auto-retries failed image loads across direct CDN and proxy candidates with backoff, and permanently dead images are automatically hidden from browse feeds instead of showing "Image unavailable" boxes.
- **Silent Pre-Categorized Tag Drawers & Removed Tag Wiki:** Proactively hydrates tag categories in the background for visible cards, Lightbox, and Reels, sorts tags neatly inside each category without any visible "Organizing categories…" banner, and removed the Tag Wiki lookup from `TagActionMenu`.

## v1.4.1 (versionCode 26)
- **Eliminated UI Freezes & Slimmed Core Loops:** Debounced `localStorage` persistence for favourites and browsing history (fixing synchronous main-thread JSON stalls on swipe), broke reactive feedback loops between view-history recording, `Hide Seen` filtering, and `For You` fetching, and replaced per-slide `IntersectionObserver` churn in Reels with a lightweight RAF scroll listener.
- **Faster, Cleaner Reels View:** Switched Reels images to instant `previewUrl` with 5-ahead prefetching and fast video pre-warming, removed the top-right counter, completely hid the right-edge scrollbar (`.kuro-hide-scrollbar`), shrank the right action rail to unobtrusive translucent icon pills with tap-to-hide HUD, and removed `scroll-smooth` momentum drag.
- **Uncongested Header & Compact For You / Following / Favourites Bars:** Consolidated Browse, For You, Following, Favourites, and History into a clean **Feeds** dropdown so the Kurobooru logo has full breathing room; collapsed For You's tag list into an optional pill while expanding taste detection to **40 affinity tags & 8 diverse seeds** across your full library; collapsed Following's artist list into a compact dropdown; and added a **Shuffle** button to Favourites.
- **Fixed Parent/Child Variant Thumbnails & Chain Detection:** Upgraded Variant Strip thumbnails to use `ResilientImage` (`no-referrer` + proxy fallback), added native single-post ID fetching (`&id=` for Gelbooru/Rule34/TBIB and `/posts/<id>.json` for Danbooru/ATFBooru), and added grandparent chain walking for multi-page comics.
- **Strict Tag Verification & Seamless 1500px Image Prefetching:** Added `filterPostsByIncludedTags` on Gelbooru, Rule34, TBIB, and Paheal so boards never leak posts missing your searched tags, and added a single shared `1500px` lookahead observer in `ResilientImage` plus a 48-image decoded bitmap warm ring in `authHeader.ts` to eliminate blank loading placeholders while scrolling.

## v1.4.0 (versionCode 25)
- **Vertical Reels / TikTok-Style Discovery Mode:** Converted the Gallery/Feed switcher into a Material 3 layout dropdown featuring **Gallery**, **Feed**, and **Reels** (full-screen vertical swipe feed with instant video pre-warming, double-tap favourite bursts, right-side action rail, and bottom tag drawer).
- **Dedicated Pool / Comic Reader & Parent/Child Variant Strip:** Added a full-featured **Pool / Comic Reader** (Webtoon vertical scroll & horizontal page-by-page with RTL toggle, scrubber, and saved reading progress), added a horizontal **Parent / Child Variant Strip** inside Lightbox with one-tap switching, and fixed cross-board ID collisions so `parent:` and `pool:` lookups stay strictly scoped to the post's board.
- **Cross-Board Deduplication & Local "For You" Feed:** Added a **Cross-Board Deduplication** toggle in Settings (collapsing MD5 duplicates across boards while keeping the highest resolution and linking mirrors), plus a 100% on-device **For You** feed built from your favourites, subscriptions, and history.
- **Tag Wiki Preview, Smart Collections & Unlimited Favourites:** Added Danbooru **Tag Wiki** summaries right inside the Tag Action Menu, added dynamic tag-query **Smart Collections**, raised the localStorage favourites cap from 500 to **10,000** with graceful quota compaction, and added a **Dead-Link & Duplicate Favourites Cleaner** in Settings.
- **Browsing History, Hide Seen, Hide from Gallery & In-App Updater:** Added **Record Browsing History**, **Hide Seen Posts**, and **Hide Downloads from Gallery** (`.nomedia` private folder on Android) toggles in Settings, plus a native **In-App APK Updater** that downloads and launches Android's package installer directly without sending you to Chrome.
- **Faster Post Loading & Seamless Scroll Prefetching:** Added speculative next-page prefetching (0ms instant append when scrolling), widened lookahead image decoding (`900px`) and pagination (`2200px`), raised concurrent preview prefetching to 5 lanes, tightened All-Sites initial paint coalescing to `65ms`, and streamed For You seeds progressively.

## v1.3.6 (versionCode 24)
- **Eliminated 20-Second Video Stalls & Progressive Slowdown:** Switched `/api/video` to `Cache-Control: no-store` to avoid Chromium's 20-second `HttpCache` exclusive entry lock and WebView disk-cache thrashing, and fixed inline and fullscreen `<video>` cleanup so scrolled-past and swiped-past videos immediately abort HTTP streams and release Android hardware `MediaCodec` decoders.
- **Leak-Free Android Proxy & Dedicated Warm Lane:** Fixed `DeferredTailInputStream` response leaks and lazy `moov`-at-tail handling, wired immediate `Call.cancel()` on mid-stream closes, pooled NanoHTTPD threads with a 15s idle timeout, expanded video/API worker ports, isolated background video warming to its own LIFO lane, and paused background preloads while an active video is cold-loading.
- **Faster Post & Image Loading:** Fixed the `ResilientImage` global 4-slot upgrade deadlock, propagated `AbortSignal` through the Android API shim to cancel stale searches, replaced sequential Rule34Video tag-verification barriers with a concurrency-8 pool with early exit, made Gelbooru/Rule34 pacing non-blocking across retries, and added a 6.5s per-board timeout in All Sites mode.

## v1.3.5 (versionCode 23)
- Fullscreen hold-to-2× gives one haptic pulse when fast-forward starts.
- Media filters apply alongside tag searches. Gelbooru video results include WebM uploads, and Rule34Video checks required and excluded tags against each video's tags.
- Video preloading starts earlier, prioritizes playback requests, and retries failed warmups.

## v1.3.4 (versionCode 22)
- **Eliminated WebView IO Thread Serialization:** Made Android `shouldInterceptRequest` strictly memory-only (0ms) so `/api/image`, `/api/video`, and `/__relay` requests never serialize behind blocking network or probe calls on Chromium's internal IO thread.
- **Multi-Lane Sharded Loopback Proxy & `TCP_NODELAY`:** Added dedicated sharded `127.0.0.1` worker ports for API, image, and video lanes (eliminating HTTP/1.1 6-socket head-of-line blocking), enabled `TCP_NODELAY`, and shared OkHttp's HTTP/2 TLS connection pool with `videoOkHttp`.
- **Instant Video Playback & `moov`-at-Tail Caching:** Added 0ms `DeferredTailInputStream` stitching for pre-warmed 384 KB video heads, 256 KB `moov`-at-tail caching for non-faststart MP4s, on-the-fly cold head caching, in-flight deduplication across Kotlin & JS, and Danbooru `sample` video variant selection for inline scroll previews.
- **Progressive Multi-Board Feed Loading & Bandwidth Protection:** Fanned out `All` board loads in parallel with 140ms fast-board coalescing (rendering posts in ~300–400ms without waiting for the slowest board), removed passive 180ms dwell full-res PNG prefetching while scrolling, and made Google Fonts non-render-blocking.

## v1.3.3 (versionCode 21)
- **Dropdown Media & Score Filters:** Converted the Media (`All / Images / Videos / GIFs`) and Score (`Any / 25+ / 50+ / 100+`) pills into clean Material 3 dropdown menus.
- **Fullscreen Polish:** Single-tapping anywhere outside the tag sheet now closes the tags with haptic feedback; swipe-only navigation between posts (removed tap-left/right); double-tap toggles zoom on/off cleanly.
- **Toggleable Silent Downloads:** Tapping the download icon saves the post silently (no Toast popup) and highlights the icon; tapping it again deletes the downloaded file.

## v1.3.2 (versionCode 20)
- **Subscription ("Following") Feed:** Follow favorite artists and tag queries from the search bar or fullscreen tag drawer, and browse a dedicated **Following** feed in the header.
- **Unified Fullscreen Tag Dismissal & Seamless Preloading:** Tapping or swiping down anywhere on the screen while the tag sheet is open now closes only the tags (swiping down with tags closed exits fullscreen); visible feed/gallery images also preload their full-resolution versions on dwell and `pointerdown` for instant fullscreen transitions.
- **Single-Line Compact Top Controls:** Condensed Sort, Media filter, Score filter, and Gallery/Feed view into one sleek horizontal row.

## v1.3.1 (versionCode 19)
- **120fps Fullscreen Gestures & Responsiveness:** Removed full-screen `backdrop-blur-md` GPU thrashing, switched swipe-down dismiss to zero-rerender direct DOM transforms, deferred background scroll sync by 120ms so fullscreen swipes paint instantly, and moved Android cache-size measurement off the main thread.
- **Major Image Rendering Speedup:** Added in-process Android `shouldInterceptRequest` `/api/image` interception (bypassing WebView's 6-socket HTTP/1.1 loopback bottleneck), a 96 MB OkHttp disk cache + 48 MB RAM LRU cache, 384 KB progressive streaming, and instant synchronous reveal for non-staged images.
- **Fixed Multi-Column Mobile Gallery Rendering:** Removed `content-visibility: auto` from cards (which deadlocked lazy images in multi-column flex masonry), switched 2/3-column mobile tiles to fast `previewUrl`/`thumbUrl` loading with eager top-row priority, and compacted 3-column card footers so text never clips.
- **Smooth 120fps GPU Pinch Zoom & Fixed Right-Edge Bar:** Removed `overflow-auto` on zoomed images, switched pinch/pan to direct GPU `translate3d`/`scale` transforms with clamped bounds, and enabled reliable double-tap zoom anywhere on the image.
- **Cohesive In-Fullscreen Tag Sheet & Swipe Gestures:** Matched the in-fullscreen tag sheet to the Feed/Gallery dropdown design with a top drag handle, made swipe-up consistently open it, swipe-down on the sheet close it, and swipe-down outside the sheet dismiss fullscreen.
- **Hidden Background Scrollbar in Fullscreen & Polished Settings:** Hid native Android WebView & CSS scrollbars while fullscreen is open, hid the PWA install card on native Android, and upgraded Mobile Gallery Columns to a full-width 3-card visual selector.

## v1.3.0 (versionCode 18)
- **Fullscreen Upgrades:** Added multi-touch pinch-to-zoom & pan, double-tap zoom, swipe-down to dismiss, swipe-up for the in-fullscreen tag & related drawer (with artist, pool, parent/child, and collection actions), infinite pagination inside fullscreen, native Save to Device & Share sheet, and press-and-hold `2×` video playback.
- **Search, Filters & Favourites Collections:** Added Saved Searches, Recent Search history, quick Media (`All / Images / Videos / GIFs`) & Min Score (`25+ / 50+ / 100+`) filters, clickable "More by artist" & Pool/Related links, and custom Favourites Collections.
- **Android Privacy, Security, Storage & Updates:** Added Privacy Mode (`FLAG_SECURE`), App Lock (PIN + Android device biometrics), Cache Manager (size readout + one-tap clear), full JSON Backup & Restore, Mobile Gallery Column density (`1 / 2 / 3`), and automatic GitHub Releases update checker.
- **Broken Image Fix & Performance Pass:** Fixed broken-image icon/alt-text flashes in `ResilientImage`, added `React.memo` + `content-visibility: auto` on cards, `requestAnimationFrame`-throttled scroll handling, deferred update checks, and an instant 2-minute client-side page-1 cache for board switches & repeat searches.

## v1.2.12 (versionCode 17)
- **Seamless Fullscreen Scroll Sync:** Preloaded and synced the underlying feed/gallery scroll position live as you swipe/navigate inside fullscreen, eliminating any post-exit scroll jump.

## v1.2.11 (versionCode 16)
- **Fullscreen Exit Scroll Sync:** Scrolling through posts in fullscreen and exiting now scrolls the feed/gallery directly to the post you exited from.
- **Exact Position Restore on Nested Tag Back:** Stepping back through nested tag searches now restores the previous feed snapshot (loaded pages, expanded tags) and scrolls back to the exact spot where you added the tag.

## v1.2.10 (versionCode 15)
- **Instant Fullscreen Black-Bar Zoom:** Detected baked-in black bars from the cached poster image before playback begins, cached detected bounds per video URL, and removed the CSS `transform` transition so videos open directly at full zoomed size with zero stretching animation.

## v1.2.9 (versionCode 14)
- **Auto-Zoom Past Baked-In Black Bars:** Added lightweight frame sampling in `VideoPlayer` to detect symmetric baked-in pillarbox/letterbox bars (common on 16:9-encoded portrait videos) and automatically scale the video to fill the screen without cropping any real content.

## v1.2.8 (versionCode 13)
- **Edge-to-Edge Mobile Fullscreen Video:** Made fullscreen video on mobile portrait use the full screen width and height (`h-full w-full`) with `object-contain` and screen-edge-anchored controls, giving square, vertical, and 4:3 videos maximum uncropped size.

## v1.2.7 (versionCode 12)
- **Aspect-Ratio-Aware Fullscreen Video:** Replaced the fixed 16:9-biased fullscreen video box with dynamic viewport fitting (`min(98vw, 92dvh * ratio)` × `min(92dvh, 98vw / ratio)`) driven by post dimensions and live `videoWidth / videoHeight` metadata so portrait, square, 4:3, 16:9, and ultrawide videos fill the screen cleanly.

## v1.2.6 (versionCode 11)
- **Instant Fullscreen Loading & Gelbooru Image Fix:** Removed direct `no-referrer` hotlinking for `img*.gelbooru.com` (which required a `Referer` header and caused a failed round-trip before falling back to `/api/image`), and added `immediate` mode to `ResilientImage` in `LightboxModal` so fullscreen images bypass the feed's 2-slot queue and start loading immediately.

## v1.2.5 (versionCode 10)
- **Fixed Double Vibration on Back Gesture:** Removed the app-side haptic tap in `__kurobooruHandleBack` so Android's system back gesture only triggers the OS haptic once (tapping outside the image in fullscreen still triggers normal tap feedback).
- **Faster Gelbooru Loading:** Enabled direct CDN image loading for `img*.gelbooru.com` (with automatic `/api/image` fallback) and reduced Gelbooru API pacing delay from 220ms to 80ms.

## v1.2.4 (versionCode 9)
- **Faster First-Boot Image Loading:** Kept staged preview-first loading active for above-the-fold priority cards, prioritized top cards in a 2-slot full-resolution upgrade queue, and released queued slots when cards scroll out of view.
- **Eliminated Black Placeholder & Scroll Flashes:** Awaited `img.decode()` before revealing full-resolution images and kept the preview placeholder painted underneath during the 240ms crossfade while preserving `aspectRatio`.

## v1.2.3 (versionCode 8)
- **Fixed Android Swipe-Back in Fullscreen Viewer:** Disabled predictive-back bypass (`enableOnBackInvokedCallback="false"`), stopped permanently disabling `OnBackPressedCallback`, and read live overlay state via ref so swiping back cleanly exits fullscreen image/video view instead of closing the app.
- **Gelbooru Reliability & Auto-Recovery:** Added `withGelbooruPace` request pacing, 2-attempt retry on transient 429/5xx/timeouts/HTML responses, native `rating:general`/`rating:sensitive` tokens, JSON-first parsing (avoiding false `api_key` errors), 6.8s All Sites deadline, silent 1.2s per-board auto-retry, and a compact **Retry** pill for transiently unavailable boards.

## v1.2.2 (versionCode 7)
- **Haptic Feedback Polish:** Enabled crisp haptic feedback when opening videos in fullscreen and on double-tap ±10s seek (including rapid seek bursts).
- **Scroll-to-Top on Search & Back:** Automatically scrolls back to the top whenever adding/changing tags, stepping back to a previous search, or switching boorus.
- **Much Faster Post Loading:** Aborts stale background video warms/image prefetches immediately on new searches, prioritizes Android `/__relay` API calls, defers background tag-type warmups so they don't compete for sockets, extends posts cache TTL to 3 minutes for instant back-navigation, and caps slow straggler boards at 4.8s in All Sites mode.

## v1.2.1 (versionCode 6)
- **Fixed Android Haptic Feedback:** Fixed the WebView JavaScript bridge invocation (`Illegal invocation` on detached bridge method) and upgraded native Android vibration to use Gboard's crisp `VibrationEffect.Composition.PRIMITIVE_CLICK` (API 30+) with `VibrationAttributes.USAGE_TOUCH` (API 33+) and tuned fallback for older motors.
- **Complete Click Haptics (Except Fullscreen Video):** Haptics now trigger cleanly on selecting tags, favouriting, opening settings/menus, switching boorus, dropdowns, and switches — while intentionally skipping haptics when opening videos in fullscreen.
- **Cleaner Header Favourites Icon:** The favourites count badge in the top bar now only shows when Favourites view is selected.

## v1.2.0 (versionCode 5)
- **Nested Tag Search History:** Pressing Back (Android system back, browser back, or the search bar back button) steps through your previous tag searches (`tagA tagB` → `tagA` → all posts) instead of clearing to zero tags.
- **Gboard-Style Haptic Feedback:** Added native Android `VibrationEffect` crisp short taps across app interactions with an On/Off toggle, `10%–100%` strength slider, and **Light / Firm / Strong** presets in **Settings → General**.
- **Single-Video Smart Playback:** Strictly 1 inline video loads and plays at a time — hover-to-play on PC, viewport-center focus with scroll-settle debounce & hysteresis on mobile, backed by FIFO 768 KB server pre-warming for fast startup.
- **Persistent Inline Audio & Auto-Fade Indicator:** Enabling audio on one video keeps audio enabled for the next autoplaying/hovered video; the audio icon appears only on the actively playing video and smoothly fades out after ~1.6s.
- **Rule34Video Fixes:** Fixed blank dark video posters before hover (instant thumbnail backdrop + cached-image check) and fixed 24 KB HTML truncation so all tags on tag-heavy Rule34Video posts are parsed verbatim.

## v1.1.2 (versionCode 4)
- **Faster Full-Size & Post Loading:** Added staged viewport-aware 3-slot full-size image upgrades, enabled direct CDN loading on Android (`cdn.donmai.us`, `tbib.org`), boosted Android OkHttp per-host concurrency, and switched `>1 MB` / full-size images to direct streaming.
- **Per-Category Content Ratings:** Added individual toggles for **General / Safe**, **Sensitive**, **Questionable**, and **Explicit** in **Settings → General** (applied both upstream and client-side).

## v1.1.1 (versionCode 3)
- **ATFBooru Browser Verification & Auth Fix:** Added Danbooru `login` + `api_key` query parameters, one-tap native Android **"Verify in browser"** WebView dialog in **Settings → Accounts**, and automatic `User-Agent` + `CookieManager` forwarding for `allthefallen.moe` API and media requests.
- **AI Filter Accuracy:** Switched **Block AI posts** to instant client-side filtering (no re-fetch or dropped boards on toggle) and fixed false positives (`not_ai_generated`, `ai_assisted`, negated titles).

## v1.1.0 (versionCode 2)
- Added **TBIB** (`tbib.org`) and **ATFBooru** (`booru.allthefallen.moe`) with Settings login options and fast TBIB loading.
- Added searched-tag highlighting in every post's tag dropdown and auto-hydrated Rule34Video tag counts.
- Added video quality selector (defaulting to **Max**), mobile Lightbox swipe navigation, auto-hiding desktop arrows, sticky scrolled search bar, and removed visual clutter (center play button, hover tag overlay, buffering/starting video prompts, post counters).
- Fixed double top safe-area inset on Android and upgraded native Kotlin video proxy with 768 KB head-chunk caching and CDN redirect caching.

## v1.0.0 (versionCode 1)
- Initial Android & Web release of Kurobooru with Danbooru, Paheal, Rule34.xxx, Gelbooru, and Rule34Video support, Material 3 Lush Green / Android dynamic color theming, favourites, and blacklists.
