// Injected into instagram.com at document start.
// Instagram obfuscates its CSS class names, so everything here keys off
// stable things: link hrefs, URL paths and short visible labels.
(() => {
  if (window.__followingFeed) return;
  window.__followingFeed = true;

  const HOME = '/?variant=following';

  // Stories playback state (see section 7).
  const QUEUE_KEY = 'ffStoryQueue';
  let closeIntentAt = 0;
  let prevIntentAt = 0;
  let pathChanges = 0;        // counts URL path changes (see noteNavigation)
  let pathSeen = location.pathname;
  let lastStoryUser = '';

  // Exact text labels that mark a feed item we don't want.
  const FEED_LABELS = new Set([
    'Suggested for you',
    'Suggested posts',
    'Suggested reels',
    'Suggested threads',
    'Sponsored',
  ]);

  // Exact text labels on "use the app" nag buttons/banners.
  const NAG_LABELS = new Set([
    'Open app',
    'Open Instagram',
    'Use the app',
    'Use app',
    'Get the app',
    'Not now',
  ]);
  // "Not now" is only hidden when it sits inside an app-install banner (see below).


  // ---- 1. CSS: hide Reels / Explore / Threads entry points -------------------
  // The search icon links to /explore/, so that one link stays. Hashtag and
  // location pages (/explore/tags/..., /explore/locations/...) stay hidden.
  // On the search page (html[data-ff-search]) every post/reel tile is hidden,
  // which removes the Explore grid but keeps the search bar and people results.
  const css = `
    a[href="/reels/"], a[href="/reels"], a[href^="/reels/?"], a[href^="/reels/audio/"],
    a[href^="/explore/"]:not([href="/explore/"]):not([href^="/explore/search"]),
    a[href*="threads.net"], a[href*="threads.com"],
    a[href*="apps.apple.com"], a[href*="itunes.apple.com"],
    html[data-ff-search] a[href*="/p/"],
    html[data-ff-search] a[href*="/reel/"],
    html[data-ff-search] div:has(> a[href*="/p/"]),
    html[data-ff-search] div:has(> a[href*="/reel/"]),
    html[data-ff-search] video,
    html[data-ff-search] [data-visualcompletion="loading-state"],
    html[data-ff-search] [role="progressbar"],
    [data-ff-hide] { display: none !important; }

    /* Following feed header: Instagram shows "< Following" (a back link to
       its For You feed, which we block). Show a plain "Following" title
       instead. Matched by the Back icon, not the link: its href has changed
       before ("/" then "/?variant=home"). */
    html[data-ff-feed] h1 a:has(svg[aria-label="Back"]) > div > * { display: none !important; }
    html[data-ff-feed] h1 a:has(svg[aria-label="Back"]),
    html[data-ff-feed] h1 a:has(svg[aria-label="Back"]) > div { color: inherit !important; text-decoration: none !important; }
    html[data-ff-feed] h1 a:has(svg[aria-label="Back"]) > div::before {
      content: 'Following'; display: block;
      font: 700 24px/32px -apple-system, system-ui, sans-serif; letter-spacing: -0.3px;
    }

    /* Bottom nav bar floats above the keyboard while typing: hide it then. */
    html[data-ff-typing] [data-ff-nav] { display: none !important; }

    /* Apple's versions of these are showing (section 13). Ours and Instagram's
       keep their place, so we can read from them, but aren't seen. */
    [data-ff-native] { opacity: 0 !important; }
    [data-ff-clear] { background-color: transparent !important; border-color: transparent !important; box-shadow: none !important; }
    /* Comments: no tab bar, and the box to write in goes down to the edge. */
    html[data-ff-comments] [data-ff-no-bar] { display: none !important; }
    html[data-ff-comments] [data-ff-comments-page] { height: calc(var(--ff-comments-screen, 100dvh) - 45px) !important; max-height: none !important; }
    html[data-ff-comments] [data-ff-no-gap] { margin-bottom: 0 !important; }
    html[data-ff-profile-hold] body { min-height: var(--ff-profile-hold) !important; }
    [data-ff-native="menu"], [data-ff-native="menu"] * { pointer-events: none !important; }
    /* Room to scroll the last chats clear of the tab bar. */
    [data-ff-inbox-list] { padding-bottom: 90px !important; }

    /* Stories row we add to the top of the Following feed. */
    #ff-stories {
      display: flex; gap: 14px; overflow-x: auto; overflow-y: hidden;
      padding: 10px 12px 12px; scrollbar-width: none;
      border-bottom: 1px solid rgba(128, 128, 128, 0.25);
      -webkit-overflow-scrolling: touch;
    }
    #ff-stories::-webkit-scrollbar { display: none; }
    #ff-stories a {
      flex: 0 0 auto; width: 66px; text-decoration: none; color: inherit;
      display: flex; flex-direction: column; align-items: center; gap: 4px;
      font: 12px/1.2 -apple-system, system-ui, sans-serif;
    }
    #ff-stories .ff-ring {
      width: 62px; height: 62px; border-radius: 50%; padding: 2.5px; box-sizing: border-box;
      background: linear-gradient(45deg, #f9ce34, #ee2a7b 55%, #6228d7);
    }
    #ff-stories a.ff-seen .ff-ring { background: rgba(128, 128, 128, 0.45); padding: 1.5px; }
    #ff-stories img {
      width: 100%; height: 100%; border-radius: 50%; object-fit: cover; display: block;
      border: 2.5px solid var(--ff-bg, #fff); box-sizing: border-box; background: #8883;
    }
    #ff-stories span {
      max-width: 66px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    #ff-stories a.ff-seen span { opacity: 0.6; }

    /* Pinch-to-zoom layer (section 10). */
    #ff-zoom {
      position: fixed; inset: 0; z-index: 2147483646; pointer-events: none;
      background-color: rgba(0, 0, 0, 0);
    }
    #ff-zoom > * { position: absolute; display: block; transform-origin: 0 0; will-change: transform; }
    #ff-zoom.ff-zoom-out { transition: background-color 0.22s ease-out; }
    #ff-zoom.ff-zoom-out > * { transition: transform 0.22s ease-out; }

    /* Dark screen between one person's stories and the next. */
    #ff-cover {
      position: fixed; inset: 0; z-index: 2147483647; background: rgb(12, 16, 20);
      pointer-events: none; opacity: 1;
    }
    #ff-cover.ff-fade { opacity: 0; transition: opacity 0.15s ease-out; }

    /* Following / Friends tabs above the posts. */
    /* A segmented control: one track, a pill that slides to the chosen tab. */
    #ff-tabbar { padding: 10px 12px; border-bottom: 1px solid rgba(128, 128, 128, 0.25); }
    #ff-tabs {
      position: relative; display: flex; padding: 3px; border-radius: 11px;
      background: rgba(128, 128, 128, 0.14);
      font: 600 14px/1 -apple-system, system-ui, sans-serif;
    }
    #ff-tabs .ff-pill {
      position: absolute; top: 3px; bottom: 3px; left: 3px; width: calc(50% - 3px);
      border-radius: 8px; background: rgb(0, 149, 246);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
      transition: transform 0.32s cubic-bezier(0.25, 1, 0.3, 1);
    }
    #ff-tabs[data-active="friends"] .ff-pill { transform: translateX(100%); }
    #ff-tabs button {
      position: relative; flex: 1; padding: 9px 0; border-radius: 8px; border: 0; cursor: pointer;
      background: transparent; color: inherit; font: inherit;
      transition: color 0.25s;
      touch-action: manipulation; -webkit-tap-highlight-color: transparent;
    }
    #ff-tabs button[aria-pressed="true"] { color: #fff; }

    /* App, not website: no tap flashes, text selection or "save image"
       callouts on the interface; text boxes (and chats) keep them. */
    html { -webkit-tap-highlight-color: transparent; }
    html:not([data-ff-chat]) body { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
    input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable] * {
      -webkit-user-select: text !important; user-select: text !important; -webkit-touch-callout: default !important;
    }
    img, a { -webkit-user-drag: none; }
    a:focus, button:focus, [role="button"]:focus, [tabindex]:focus { outline: none !important; }
    [data-ff-pressed] { opacity: 0.45 !important; }
    #ff-friends-note {
      padding: 14px 16px; text-align: center; opacity: 0.7;
      font: 13px/1.4 -apple-system, system-ui, sans-serif;
    }
    /* Friends tab: hide Instagram's feed, show our list of friends' posts. */
    html[data-ff-friends] main article:not(.ff-post),
    html[data-ff-friends] main [data-visualcompletion="loading-state"] { visibility: hidden !important; opacity: 0 !important; }
    /* Until it can sleep (see showFriends), Instagram's feed stays laid out,
       unseen, with our list floating over it. It loads more when a marker at
       the end of the page comes near, and the Friends check is copied from
       that request: with our list in the way, it was never sent. */
    html[data-ff-friends] #ff-friends-view ~ * { visibility: hidden !important; opacity: 0 !important; pointer-events: none !important; }
    html[data-ff-friends]:not([data-ff-asleep]) #ff-friends-view { position: absolute; left: 0; right: 0; z-index: 1; }
    html[data-ff-asleep] #ff-friends-view ~ *,
    html:not([data-ff-friends]) #ff-friends-view,
    html:not([data-ff-friends]) #ff-friends-note { display: none !important; }
    /* Friend posts, drawn like the feed's posts. Off-screen cards skip
       layout and painting (content-visibility) so the list costs little. */
    .ff-post {
      padding-bottom: 14px; font: 14px/1.35 -apple-system, system-ui, sans-serif;
      content-visibility: auto; contain-intrinsic-size: auto 640px;
    }
    .ff-post-head { display: flex; align-items: center; gap: 8px; padding: 8px 4px 8px 12px; }
    .ff-post-head img { width: 32px; height: 32px; border-radius: 50%; object-fit: cover; background: #8883; }
    .ff-post-head .ff-name { font-weight: 600; color: inherit; text-decoration: none; }
    .ff-post-head .ff-when { opacity: 0.55; }
    .ff-post-head .ff-more { margin-left: auto; }
    .ff-icon-btn {
      border: 0; background: none; color: inherit; padding: 8px; margin: 0; line-height: 0;
      cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent;
    }
    .ff-post-media-wrap { position: relative; }
    .ff-post-media {
      display: flex; overflow-x: auto; scroll-snap-type: x mandatory; background: rgba(128, 128, 128, 0.12);
      scrollbar-width: none; overscroll-behavior-x: contain;
    }
    .ff-post-media::-webkit-scrollbar { display: none; }
    .ff-slide { flex: 0 0 100%; width: 100%; height: 100%; scroll-snap-align: start; scroll-snap-stop: always; position: relative; }
    .ff-slide > img, .ff-slide > video { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ff-slide > img.ff-expired { background: rgba(128, 128, 128, 0.25); }
    .ff-mute {
      position: absolute; right: 10px; bottom: 10px; width: 28px; height: 28px; padding: 5px; border: 0;
      border-radius: 50%; background: rgba(0, 0, 0, 0.55); color: #fff; line-height: 0; pointer-events: none;
    }
    .ff-mute svg { width: 18px; height: 18px; }
    .ff-post-count {
      position: absolute; top: 12px; right: 12px; padding: 3px 8px; border-radius: 12px;
      background: rgba(0, 0, 0, 0.6); color: #fff; font: 12px/1.4 -apple-system, system-ui, sans-serif;
      pointer-events: none;
    }
    .ff-heart-pop {
      position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); opacity: 0;
      color: #fff; pointer-events: none; filter: drop-shadow(0 2px 10px rgba(0, 0, 0, 0.35));
    }
    .ff-heart-pop svg { width: 96px; height: 96px; fill: #fff; stroke: none; }
    .ff-dots { display: flex; justify-content: center; gap: 4px; margin-top: 10px; height: 6px; }
    .ff-dots i { width: 6px; height: 6px; border-radius: 50%; background: rgba(128, 128, 128, 0.4); transition: background 0.2s; }
    .ff-dots i.ff-on { background: rgb(0, 149, 246); }
    .ff-dots + .ff-actions { margin-top: -18px; }
    .ff-actions { display: flex; align-items: center; padding: 2px 4px 0; }
    .ff-like.ff-liked { color: rgb(255, 48, 64); }
    .ff-like.ff-liked svg { fill: currentColor; }
    .ff-save.ff-saved svg { fill: currentColor; }
    .ff-likes { padding: 0 12px; font-weight: 600; }
    .ff-post-meta { padding: 4px 12px 0; }
    .ff-post-caption {
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      white-space: pre-wrap; word-break: break-word;
    }
    .ff-post-caption.ff-open { display: block; }
    .ff-comments { display: block; margin-top: 4px; color: inherit; opacity: 0.55; text-decoration: none; }
    .ff-date { margin-top: 4px; font-size: 11px; opacity: 0.5; }
    #ff-toast {
      position: fixed; left: 50%; bottom: calc(80px + env(safe-area-inset-bottom)); z-index: 2147483000;
      transform: translate(-50%, 12px); opacity: 0; pointer-events: none;
      padding: 10px 16px; border-radius: 20px; background: rgba(38, 38, 38, 0.92); color: #fff;
      font: 14px/1.3 -apple-system, system-ui, sans-serif; transition: opacity 0.2s, transform 0.2s;
    }
    #ff-toast.ff-show { opacity: 1; transform: translate(-50%, 0); }

  `;
  function addStyle() {
    const root = document.head || document.documentElement;
    if (!root) return requestAnimationFrame(addStyle);
    const style = document.createElement('style');
    style.textContent = css;
    root.appendChild(style);
  }
  addStyle();

  // ---- 2. Route guard: never sit on Reels, Explore, or the "For you" feed ----
  // /explore/ and /explore/search/ are allowed because that's where search
  // lives; the CSS above strips their post grid.
  const SEARCH_PATH = /^\/explore(\/|$)/;
  const SEARCH_ONLY = /^\/explore\/?$|^\/explore\/search(\/|$)/;

  function isBlocked() {
    const p = location.pathname;
    if (/^\/reels(\/|$)/.test(p)) return true;
    if (SEARCH_PATH.test(p) && !SEARCH_ONLY.test(p)) return true; // tags, locations, etc.
    if (p === '/' && !/(^|[?&])variant=following(&|$)/.test(location.search.slice(1))) return true;
    return false;
  }

  function markSearchPage() {
    const root = document.documentElement;
    if (!root) return;
    if (SEARCH_ONLY.test(location.pathname)) root.setAttribute('data-ff-search', '');
    else root.removeAttribute('data-ff-search');
    if (onFollowingFeed()) root.setAttribute('data-ff-feed', '');
    else root.removeAttribute('data-ff-feed');
    // Chats keep text selection (to copy a message).
    root.toggleAttribute('data-ff-chat', location.pathname.startsWith('/direct/'));
  }

  // Instagram's own in-page router (it has go/goBack/goTo). Navigating with it
  // avoids full page reloads. Found by walking React's context values; if
  // Instagram changes this we fall back to normal page loads.
  let router = null;
  function findRouter() {
    if (router) return router;
    return walkForRouter();
  }
  function walkForRouter() {
    const el = document.querySelector('main') || document.body && document.body.firstElementChild;
    const key = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    let fiber = key && el[key];
    while (fiber && fiber.return) fiber = fiber.return;
    const stack = fiber ? [fiber] : [];
    let visited = 0;
    while (stack.length && visited++ < 50000) {
      const f = stack.pop();
      for (let c = f.dependencies && f.dependencies.firstContext; c; c = c.next) {
        const v = c.memoizedValue;
        if (!v || typeof v !== 'object') continue;
        for (const x of Object.values(v)) {
          if (x && typeof x.go === 'function' && typeof x.goBack === 'function') return (router = x);
        }
      }
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
    return null;
  }

  // Go to `url` in-page if possible, else with a normal page load.
  function navigate(url, { replace = true } = {}) {
    const r = findRouter();
    if (r) {
      try {
        r.go(url, { replace });
        // If the router didn't take us there, do a real load.
        setTimeout(() => { if (location.pathname + location.search !== url && isBlocked()) location.replace(url); }, 1500);
        return;
      } catch (_) { router = null; }
    }
    if (replace) location.replace(url);
    else location.href = url;
  }

  // Open someone's stories the way Instagram's own stories row does: with
  // the list of people to play through (passthroughProps.reelIds). Given a
  // list, Instagram's viewer runs as a gallery: it preloads the next person
  // and moves between people itself, with no exit, cover or reload. Without
  // the list it only knows that one person and leaves after their last story.
  let inGallery = false;
  function openStories(user, { replace = false } = {}) {
    const href = `/stories/${encodeURIComponent(user)}/`;
    const queue = readQueue();
    const me = queue.find(([name]) => name === user);
    const r = findRouter();
    if (!r || !me || !me[3]) return navigate(href, { replace });
    // Unwatched people play through unwatched ones; watched through watched.
    const reelIds = queue.filter(([, seen, , id]) => seen === me[1] && id).map((e) => e[3]);
    try {
      r.go(href, { replace, passthroughProps: { isSmallScreen: true, initialReelId: me[3], reelIds } });
      inGallery = true;
    } catch (_) {
      router = null;
      navigate(href, { replace });
    }
  }

  let lastPath = location.pathname;

  function checkRoute() {
    markSearchPage();
    const from = lastPath;
    lastPath = location.pathname;
    if (location.pathname.startsWith('/stories/')) {
      const u = storyUserOf(location.pathname);
      if (isInQueue(u)) lastStoryUser = u;
      hideCoverWhenReady();
    }
    // The story viewer leaves when it runs out of stories for this person (it
    // doesn't know our stories row): either back to the feed, or to / when
    // opened as a fresh page. Carry on to the next person unless you closed
    // it yourself.
    if (!location.pathname.startsWith('/stories/')) {
      // Left the viewer. Instagram's gallery ends after the last person in
      // its list, which is our row's end: back to the feed is right.
      if (inGallery && from.startsWith('/stories/')) {
        inGallery = false;
        if (isBlocked()) navigate(HOME);
        return;
      }
      inGallery = false;
    }
    if (from.startsWith('/stories/') && location.pathname === '/') {
      if (continueStories(from)) return;
      if (isBlocked()) navigate(HOME); // in-page, no reload
      return;
    }
    if (!isBlocked()) return;
    // Loop guard: if Instagram keeps bouncing us back, give up for a bit
    // (e.g. logged-out pages that strip the query string).
    try {
      const now = Date.now();
      const hist = JSON.parse(sessionStorage.getItem('__ffRedirects') || '[]')
        .filter((t) => now - t < 10000);
      if (hist.length >= 3) return;
      hist.push(now);
      sessionStorage.setItem('__ffRedirects', JSON.stringify(hist));
    } catch (_) {}
    navigate(HOME);
  }

  // Counts every change of URL path, synchronously, so a back tap can tell
  // whether Instagram moved at all while it was being handled (two quick
  // moves, e.g. an auto-advance then back, look like no move at all).
  function noteNavigation() {
    if (location.pathname === pathSeen) return;
    pathSeen = location.pathname;
    pathChanges++;
  }

  // When the story viewer exits on its own and we're about to open the next
  // person, cover the screen right away (before the feed can paint) so it
  // looks like a straight jump to the next story.
  function coverStoryExit() {
    if (inGallery) return; // Instagram's gallery moves between people itself
    if (!lastPath.startsWith('/stories/') || location.pathname.startsWith('/stories/')) return;
    if (Date.now() - closeIntentAt < 1500) return;
    if (!storyExitTarget(lastPath)) return;
    showCover();
  }

  // Instagram is a single-page app: catch in-page navigations too.
  for (const method of ['pushState', 'replaceState']) {
    const original = history[method];
    history[method] = function (...args) {
      const from = location.pathname;
      if (method === 'pushState') rememberScroll();
      const result = original.apply(this, args);
      markSearchPage(); // before the new screen is drawn, not after
      if (method === 'pushState') screenChange(from, 'push');
      syncFriendsAttr();
      noteNavigation();
      coverStoryExit();
      setTimeout(checkRoute, 0);
      return result;
    };
  }
  addEventListener('popstate', () => {
    markSearchPage();
    screenChange(pathSeen, 'pop');
    restoreProfileScroll();
    syncFriendsAttr();
    noteNavigation();
    coverStoryExit();
    setTimeout(checkRoute, 0); // after Instagram's own handler
  });
  setInterval(() => { checkRoute(); if (moving()) return; updateFriends(); updateTray(); reportBarColors(); }, 1000);
  checkRoute();

  // ---- 3. Hide suggested posts, ads and app nags ----------------------------

  // For a label that isn't inside an <article>, climb to the largest ancestor
  // that still doesn't contain any other feed post: that's the feed "slot".
  // Only Instagram's own posts count. It takes off-screen posts off the page,
  // so there may be none around; our Friends list's posts must not stand in for
  // them, or the "slot" would be Instagram's whole feed.
  function feedSlot(el) {
    let node = el;
    while (node.parentElement && node.parentElement !== document.body) {
      const parent = node.parentElement;
      for (const article of parent.querySelectorAll('article:not(.ff-post)')) {
        if (!node.contains(article)) return node;
      }
      node = parent;
    }
    return null; // no feed around us (e.g. a profile page): leave it alone
  }

  function hide(el) {
    if (el && !el.hasAttribute('data-ff-hide')) el.setAttribute('data-ff-hide', '');
  }

  // Instagram can reuse a hidden element for something else (even for the list
  // of posts itself). Show it again once the label it was hidden for is gone.
  function unhideReused() {
    for (const el of document.querySelectorAll('[data-ff-hide]')) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let labelled = false;
      let node;
      while (!labelled && (node = walker.nextNode())) {
        const text = node.nodeValue.trim();
        labelled = FEED_LABELS.has(text) || NAG_LABELS.has(text);
      }
      const posts = el.querySelectorAll('article:not(.ff-post)').length;
      if (!labelled || (posts && el.tagName !== 'ARTICLE')) el.removeAttribute('data-ff-hide');
    }
  }

  function scan() {
    if (!document.body) return;
    unhideReused();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const feedHits = [];
    const nagHits = [];
    let node;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue.trim();
      if (!text || text.length > 30) continue;
      if (FEED_LABELS.has(text)) feedHits.push(node.parentElement);
      else if (NAG_LABELS.has(text)) nagHits.push(node.parentElement);
    }

    const inStories = location.pathname.startsWith('/stories/');
    for (const el of feedHits) {
      if (!el || el.closest('[data-ff-hide]')) continue;
      if (inStories) {
        if (el.textContent.trim() === 'Sponsored') skipStoryAd();
        continue;
      }
      hide(el.closest('article') || feedSlot(el));
    }

    for (const el of nagHits) {
      if (!el || el.closest('[data-ff-hide]') || el.closest('[role="dialog"]')) continue;
      const button = el.closest('a, button, [role="button"]');
      if (!button) continue;
      if (el.textContent.trim() === 'Not now') continue; // only remove alongside an Open-app button
      // On a banner of its own: hide all of it, not just the button, or its
      // close button stays behind.
      let layer = button;
      while (layer && layer !== document.body && getComputedStyle(layer).position !== 'fixed') layer = layer.parentElement;
      const banner = layer && layer !== document.body && layer.getBoundingClientRect().height < 160 &&
        !layer.querySelector('a[href="/explore/"], a[href^="/direct/"]');
      hide(banner ? layer : button);
    }
  }

  // ---- 4. Single-reel lock ---------------------------------------------------
  // A reel opened from a DM plays in a full-screen overlay: a vertical
  // scroll-snap container (scroll-snap-type: y mandatory) whose first item is
  // the reel your friend sent, followed by an endless Reels feed. The URL never
  // changes, so the route guard can't catch it. Instead, freeze that scroller
  // on the reel it opened on. We cancel swipe gestures rather than changing its
  // overflow, because Instagram re-sizes the reel when the scroller's
  // overflow changes (it showed up as a gap on the right and bottom).
  const lockedScrollers = new WeakSet();

  function hasOwnScroll(node) {
    return node.scrollHeight > node.clientHeight + 1 &&
      /(auto|scroll)/.test(getComputedStyle(node).overflowY);
  }

  function lockScroller(el) {
    lockedScrollers.add(el);
    const top = el.scrollTop; // the reel it opened on

    // Block swipes, except inside a scrollable area within the reel
    // (e.g. an expanded caption).
    el.addEventListener('touchmove', (e) => {
      for (let n = e.target; n && n !== el; n = n.parentElement) {
        if (hasOwnScroll(n)) return;
      }
      e.preventDefault();
    }, { passive: false });

    // Undo any scroll that still happens (momentum, auto-advance when a video ends).
    el.addEventListener('scroll', () => {
      if (Math.abs(el.scrollTop - top) > 1) el.scrollTop = top;
    }, { passive: true });
  }

  // Instagram wraps each reel in an overflow:hidden box ~8px narrower than the
  // viewer, which crops the video and leaves a dark strip on the right.
  // Stretch any such slightly-too-narrow wrapper back to full width.
  function fillWidth(video, scroller) {
    const full = scroller.clientWidth;
    for (let el = video.parentElement; el && el !== scroller; el = el.parentElement) {
      const w = el.getBoundingClientRect().width;
      if (w < full - 0.5 && w > full - 24) el.style.setProperty('width', '100%', 'important');
    }
  }

  function lockReelViewers() {
    // The overlay comes from DMs, never the Following feed, where checking
    // every video's ancestors several times a second was a big, useless cost.
    if (onFollowingFeed()) return;
    for (const video of document.querySelectorAll('video')) {
      if (video.closest('.ff-post')) continue;
      for (let el = video.parentElement; el && el !== document.body; el = el.parentElement) {
        if (!/^(y|block|both)\b/.test(getComputedStyle(el).scrollSnapType)) continue;
        if (!lockedScrollers.has(el)) lockScroller(el);
        fillWidth(video, el);
        break;
      }
    }
  }

  // ---- 5. Hide the bottom nav while the keyboard is up -----------------------
  const TEXT_INPUT = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, [contenteditable=""], [contenteditable="true"]';

  // The bottom tab bar: the fixed bar along the bottom edge holding the
  // search/DM links. Only that bar: in a chat, the first /direct/ link sits
  // in a full-screen fixed layer that also holds the message box, and hiding
  // that hid the box mid-tap, so the keyboard never opened.
  function markNav(field) {
    for (const el of document.querySelectorAll('[data-ff-nav]')) el.removeAttribute('data-ff-nav');
    for (const link of document.querySelectorAll('a[href="/explore/"], a[href^="/direct/inbox"]')) {
      for (let el = link; el && el !== document.body; el = el.parentElement) {
        if (getComputedStyle(el).position !== 'fixed') continue;
        const r = el.getBoundingClientRect();
        if (r.height < 120 && r.bottom >= window.innerHeight - 4 && !el.contains(field)) {
          el.setAttribute('data-ff-nav', '');
          return;
        }
        break; // the link's fixed layer isn't the tab bar; try the next link
      }
    }
  }

  document.addEventListener('focusin', (e) => {
    if (!(e.target instanceof Element) || !e.target.matches(TEXT_INPUT)) return;
    markNav(e.target);
    document.documentElement.setAttribute('data-ff-typing', '');
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      const active = document.activeElement;
      if (!(active instanceof Element) || !active.matches(TEXT_INPUT)) {
        document.documentElement.removeAttribute('data-ff-typing');
      }
    }, 100);
  });

  // iOS only opens the keyboard for a focus that happens during your tap.
  // Instagram's message box sometimes focuses itself a moment later (e.g. when
  // you tap its placeholder text), or is still "focused" from before with the
  // keyboard closed; either way no keyboard. So on a tap inside a text box,
  // focus it ourselves while the tap is still in progress.
  function keyboardOpen() {
    const vv = window.visualViewport;
    // Newer iOS shrinks innerHeight along with the keyboard too; the root
    // element's clientHeight keeps the full height.
    const full = Math.max(window.innerHeight, document.documentElement.clientHeight);
    return !!vv && vv.height < full - 120;
  }

  function textFieldAt(target, x, y) {
    const direct = target.closest(TEXT_INPUT);
    if (direct) return direct;
    // Tapped the placeholder or padding: look for a text box right there.
    for (let el = target, depth = 0; el && depth < 5; el = el.parentElement, depth++) {
      for (const field of el.querySelectorAll(TEXT_INPUT)) {
        const r = field.getBoundingClientRect();
        if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 12 && y <= r.bottom + 12) return field;
      }
    }
    return null;
  }

  let tapStart = null;
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    tapStart = t && e.touches.length === 1 ? [t.clientX, t.clientY, Date.now()] : null;
  }, { capture: true, passive: true });

  document.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    if (!t || !tapStart || !(e.target instanceof Element)) return;
    // Only taps, not scrolls or long presses that happen to end on a text box.
    const moved = Math.hypot(t.clientX - tapStart[0], t.clientY - tapStart[1]);
    if (moved > 10 || Date.now() - tapStart[2] > 600) return;
    // Leave the composer's buttons (mic, photo, send…) alone.
    const control = e.target.closest('button, [role="button"], a');
    const field = textFieldAt(e.target, t.clientX, t.clientY);
    if (!field || (control && !control.contains(field) && !field.contains(control))) return;
    if (document.activeElement === field) {
      if (keyboardOpen()) return; // already typing: let the tap place the cursor
      field.blur(); // focused but keyboard closed: re-focus so iOS shows it
    }
    field.focus({ preventScroll: true });
  }, { capture: true, passive: true });

  // When the keyboard closes, iOS sometimes leaves the page shifted, so
  // Instagram's fixed bottom bar floats halfway up the screen. Nudge the
  // scroll position to make it lay out again.
  if (window.visualViewport) {
    let wasOpen = false;
    visualViewport.addEventListener('resize', () => {
      const open = keyboardOpen();
      if (wasOpen && !open) {
        requestAnimationFrame(() => {
          window.scrollBy(0, 1);
          window.scrollBy(0, -1);
        });
      }
      if (open) {
        fitScreenToKeyboard();
        // Again after iOS's own scroll-into-view has settled.
        setTimeout(fitScreenToKeyboard, 50);
        setTimeout(fitScreenToKeyboard, 350);
      } else {
        unfitScreen();
      }
      wasOpen = open;
    });
    // The message box grows as you type more lines.
    document.addEventListener('input', () => requestAnimationFrame(fitScreenToKeyboard), true);
    // While a chat is fitted above the keyboard, the page itself must not
    // scroll (dragging past the end of the messages would otherwise slide
    // the header off the top again).
    addEventListener('scroll', () => {
      if ((fittedLayer || commentsFitted) && keyboardOpen() && window.scrollY !== 0) window.scrollTo(0, 0);
    }, { passive: true });
  }

  // Chats are a full-screen fixed layer (header, messages, message box). iOS
  // doesn't resize the page for the keyboard: it scrolls the whole page up
  // to show the box, which pushes the header (and its back button) off the
  // top. Instead, shrink that layer to the space above the keyboard and keep
  // the page at the top, like the app.
  let fittedLayer = null;
  let commentsFitted = false;
  function fullScreenLayerOf(field) {
    const full = document.documentElement.clientHeight;
    for (let el = field.parentElement; el && el !== document.body; el = el.parentElement) {
      if (getComputedStyle(el).position !== 'fixed') continue;
      return el.getBoundingClientRect().height >= full * 0.9 || el === fittedLayer ? el : null;
    }
    return null;
  }

  function fitScreenToKeyboard() {
    const field = document.activeElement;
    if (!(field instanceof Element) || !field.matches(TEXT_INPUT) || !keyboardOpen()) return;
    // Comments: the list and box fill what's left above the keyboard, and the
    // title stays where it is.
    if (field.closest('[data-ff-comments-page]')) {
      commentsFitted = true;
      document.documentElement.style.setProperty('--ff-comments-screen', `${Math.round(window.visualViewport.height)}px`);
      return window.scrollTo(0, 0);
    }
    const layer = fullScreenLayerOf(field);
    if (!layer) return keepBoxAboveKeyboard(); // e.g. a comment box in the page
    if (fittedLayer && fittedLayer !== layer) unfitScreen();
    fittedLayer = layer;
    // With top, bottom and height all set, a fixed element ignores bottom.
    // Instagram also gives it min-height: 100%, so pin all three.
    const h = `${Math.round(window.visualViewport.height)}px`;
    for (const prop of ['height', 'min-height', 'max-height']) layer.style.setProperty(prop, h, 'important');
    window.scrollTo(0, 0);
    // Some screens size their content from the window height, not the
    // layer's (the story viewer sets a fixed pixel height), so shrinking the
    // layer leaves the box under the keyboard and cuts off the top. Leave
    // those full size and lift just the box above the keyboard instead.
    unliftBox();
    if (boxBelowKeyboard(field) > 0) {
      unfitScreen();
      fittedLayer = layer; // still keep the page from scrolling
      liftBox(field);
    }
  }

  function unfitScreen() {
    unliftBox();
    if (commentsFitted) {
      commentsFitted = false;
      document.documentElement.style.removeProperty('--ff-comments-screen');
    }
    if (!fittedLayer) return;
    for (const prop of ['height', 'min-height', 'max-height']) fittedLayer.style.removeProperty(prop);
    fittedLayer = null;
  }

  // The bar holding the text box: its nearest positioned (absolute/fixed)
  // ancestor, e.g. the story viewer's reply bar along its bottom edge.
  function barOf(field) {
    for (let el = field.parentElement; el && el !== document.body; el = el.parentElement) {
      const pos = getComputedStyle(el).position;
      if (pos === 'absolute' || pos === 'fixed') return el;
    }
    return field;
  }

  // How far the text box's bar reaches below the space above the keyboard.
  function boxBelowKeyboard(field) {
    const vv = window.visualViewport;
    return barOf(field).getBoundingClientRect().bottom - (vv.offsetTop + vv.height);
  }

  let liftedBar = null;
  function liftBox(field) {
    const bar = barOf(field);
    const over = boxBelowKeyboard(field);
    if (over <= 0) return;
    bar.style.setProperty('transform', `translateY(${-Math.ceil(over)}px)`, 'important');
    liftedBar = bar;
  }

  function unliftBox() {
    if (!liftedBar) return;
    liftedBar.style.removeProperty('transform');
    liftedBar = null;
  }

  // When the keyboard opens, iOS scrolls just the text line into view, so the
  // bottom of the rounded box around it (e.g. Instagram's message box) ends
  // up under the keyboard. Scroll the rest of the box into view.
  function keepBoxAboveKeyboard() {
    const field = document.activeElement;
    if (!(field instanceof Element) || !field.matches(TEXT_INPUT) || !keyboardOpen()) return;
    // The box: the outermost ancestor that's still a small, inset element.
    let box = field;
    for (let el = field; el && el !== document.body; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (r.height >= 120 || r.width >= window.innerWidth - 8) break;
      box = el;
    }
    const vv = window.visualViewport;
    // Bottom of what's visible above the keyboard, in the same coordinates
    // as getBoundingClientRect (iOS reports the keyboard scroll in pageTop).
    const visibleBottom = vv.pageTop - window.scrollY + vv.height;
    const hidden = box.getBoundingClientRect().bottom + 8 - visibleBottom;
    if (hidden > 0 && hidden < 150) window.scrollBy(0, hidden);
  }

  // ---- 5b. Chats you open show as read right away --------------------------
  // Instagram keeps the inbox on the page while a chat is open, but only
  // clears a chat's unread look once its server has heard you read it, a
  // second or so after you come back. So when you open an unread chat, draw
  // its row as read ourselves (no bold, no blue dot) until Instagram catches
  // up, or something new arrives in it.
  document.head ? addReadStyle() : document.addEventListener('DOMContentLoaded', addReadStyle);
  function addReadStyle() {
    const style = document.createElement('style');
    style.textContent = `
      [data-ff-read] [data-ff-bold] { font-weight: 400 !important; }
      [data-ff-read] [data-ff-dim] { color: var(--ff-read-dim) !important; }
      [data-ff-read] [data-ff-dot] { visibility: hidden !important; }
    `;
    document.head.appendChild(style);
  }

  const inInbox = () => location.pathname.startsWith('/direct/') && !location.pathname.startsWith('/direct/t/');
  const leafTexts = (row) => [...row.querySelectorAll('span, div')].filter((e) => !e.firstElementChild);
  const unreadLabel = (row) => leafTexts(row).find((e) => e.textContent.trim() === 'Unread');
  // The row's text without its "2m" age, to notice a new message. (Not
  // innerText: the inbox is hidden while a chat is open, which changes it.)
  const rowKey = (row) => row.textContent.replace(/\d+\s*[smhdw]\b/g, '');

  function markRead(row) {
    if (!unreadLabel(row) || row.hasAttribute('data-ff-read')) return;
    const rowBox = row.getBoundingClientRect();
    let dim = null;
    const bold = [];
    for (const el of leafTexts(row)) {
      if (!el.textContent.trim()) continue;
      const cs = getComputedStyle(el);
      if (+cs.fontWeight >= 600) bold.push(el);
      else if (!dim && el.textContent.trim() !== 'Unread' && el.textContent.trim() !== '·') dim = cs.color;
    }
    bold.forEach((el, i) => {
      el.setAttribute('data-ff-bold', '');
      if (i > 0) el.setAttribute('data-ff-dim', ''); // the preview line, not the name
    });
    if (dim) row.style.setProperty('--ff-read-dim', dim);
    // The blue dot: a small filled circle at the row's right end (not the
    // green "active" dot on the picture, at the left).
    for (const el of row.querySelectorAll('div, span')) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.width > 14 || Math.abs(r.width - r.height) > 2) continue;
      if (r.left < rowBox.left + rowBox.width * 0.6) continue;
      const bg = getComputedStyle(el).backgroundColor;
      if (bg && !/rgba\(.*, 0\)$/.test(bg) && bg !== 'transparent') el.setAttribute('data-ff-dot', '');
    }
    row.setAttribute('data-ff-read', rowKey(row));
    watchReadRows();
  }

  function clearRead(row) {
    row.removeAttribute('data-ff-read');
    for (const el of row.querySelectorAll('[data-ff-bold], [data-ff-dim], [data-ff-dot]')) {
      el.removeAttribute('data-ff-bold');
      el.removeAttribute('data-ff-dim');
      el.removeAttribute('data-ff-dot');
    }
  }

  // Drop our marks once Instagram shows the row as read itself, or the row
  // changes (a new message, or React reused it for another chat).
  let readWatch = null;
  function watchReadRows() {
    if (readWatch) return;
    const started = Date.now();
    readWatch = setInterval(() => {
      const rows = document.querySelectorAll('[data-ff-read]');
      for (const row of rows) {
        if (!unreadLabel(row) || rowKey(row) !== row.getAttribute('data-ff-read') || Date.now() - started > 120000) clearRead(row);
      }
      if (!document.querySelector('[data-ff-read]')) {
        clearInterval(readWatch);
        readWatch = null;
      }
    }, 300);
  }

  // Mark it before Instagram opens the chat, and hold the opening for two
  // frames so the read look is drawn first: iOS keeps a picture of the inbox
  // as you leave it and shows that during the swipe back.
  let reclick = false;
  document.addEventListener('click', (e) => {
    if (reclick || !inInbox() || !(e.target instanceof Element)) return;
    const row = e.target.closest('[role="button"]');
    if (!row || row.hasAttribute('data-ff-read') || !unreadLabel(row)) return;
    markRead(row);
    e.stopImmediatePropagation();
    e.preventDefault();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      reclick = true;
      try { e.target.isConnected ? e.target.click() : row.click(); } finally { reclick = false; }
    }));
  }, true);

  // ---- 6. Stories row on the Following feed ---------------------------------
  // The Following feed has no stories tray, so build one from the same
  // endpoint instagram.com's own home page uses. Only accounts you follow
  // appear in it. Tapping one opens Instagram's normal story viewer.
  let storyTray = null;      // last fetched list
  let trayFetchedAt = 0;
  let trayLoading = false;

  function onFollowingFeed() {
    return location.pathname === '/' && /variant=following/.test(location.search);
  }

  async function fetchTray() {
    if (trayLoading) return;
    trayLoading = true;
    try {
      const csrf = (document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || '';
      const res = await fetch('/api/v1/feed/reels_tray/', {
        credentials: 'include',
        headers: { 'x-ig-app-id': '936619743392459', 'x-csrftoken': csrf, 'x-requested-with': 'XMLHttpRequest' },
      });
      if (!res.ok) return;
      // Story ids are bigger than JavaScript numbers can hold exactly: quote
      // them before parsing so they survive as strings.
      const text = (await res.text()).replace(/"media_ids":\[([\d,\s]*)\]/g, (_, ids) =>
        `"media_ids":[${ids.split(',').map((x) => x.trim()).filter(Boolean).map((x) => `"${x}"`).join(',')}]`);
      const body = JSON.parse(text);
      const items = (body.tray || [])
        .filter((t) => t.user && t.user.username && t.reel_type === 'user_reel' && !t.muted)
        .map((t) => ({
          username: t.user.username,
          pic: t.user.profile_pic_url,
          seen: !!(t.seen && t.latest_reel_media && t.seen >= t.latest_reel_media),
          // Last story's id, so going back to this person lands on their
          // last story (like the app) instead of their first.
          last: String((t.media_ids || []).slice(-1)[0] || ''),
          // Reel id (the person's user id), for the viewer's play list.
          id: String(t.id || t.user.pk || t.user.id || ''),
        }));
      // Unseen first, keeping Instagram's order within each group.
      storyTray = [...items.filter((i) => !i.seen), ...items.filter((i) => i.seen)];
      trayFetchedAt = Date.now();
      const row = document.getElementById('ff-stories');
      if (row) fillTray(row);
      else renderTray();
    } catch (_) {
      // Endpoint changed or offline: just no stories row.
    } finally {
      trayLoading = false;
    }
  }

  // People's circles are kept and reused, so their photos don't have to load
  // again each time the row is put back or its order changes.
  const storyCircles = new Map();
  function storyCircle(s) {
    const known = storyCircles.get(s.username);
    if (known) return known;
    const a = document.createElement('a');
    a.href = `/stories/${encodeURIComponent(s.username)}/`;
    a.addEventListener('click', (e) => {
      // Play order is fixed when you tap: the row refreshes in the background
      // (e.g. during the split second the viewer exits between people) and
      // must not reshuffle the people you're playing through.
      saveQueue();
      // Open in-page via Instagram's router: no reload, no "View as" prompt.
      if (!findRouter()) return; // fall back to the plain link
      e.preventDefault();
      openStories(s.username, { replace: false });
    });
    const ring = document.createElement('div');
    ring.className = 'ff-ring';
    const img = document.createElement('img');
    img.src = s.pic;
    img.alt = '';
    ring.appendChild(img);
    const name = document.createElement('span');
    name.textContent = s.username;
    a.append(ring, name);
    storyCircles.set(s.username, a);
    return a;
  }
  function fillTray(row) {
    const circles = storyTray.map((s) => {
      const a = storyCircle(s);
      a.className = s.seen ? 'ff-seen' : '';
      return a;
    });
    if (circles.length === row.children.length && circles.every((a, i) => a === row.children[i])) return;
    const at = row.scrollLeft;
    row.replaceChildren(...circles);
    row.scrollLeft = at;
    for (const name of [...storyCircles.keys()]) if (!storyTray.some((s) => s.username === name)) storyCircles.delete(name);
  }

  function renderTray() {
    if (!onFollowingFeed() || !storyTray || !storyTray.length) return;
    if (document.getElementById('ff-stories')) return;
    const firstPost = document.querySelector('main article:not(.ff-post)');
    const list = firstPost && firstPost.parentElement;
    if (!list || !list.parentElement) return;

    const bg = [list, document.querySelector('main'), document.body]
      .map((el) => el && getComputedStyle(el).backgroundColor)
      .find((c) => c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent');
    const row = document.createElement('div');
    row.id = 'ff-stories';
    row.style.setProperty('--ff-bg', bg || '#fff');
    fillTray(row);
    // Stories row goes above the Following/Friends tabs.
    const tabs = document.getElementById('ff-tabbar');
    list.parentElement.insertBefore(row, tabs && tabs.parentElement === list.parentElement ? tabs : list);
  }

  let wasOnFeed = false;
  function updateTray() {
    const onFeed = onFollowingFeed();
    // Refetch whenever you come back to the feed, so stories you just watched
    // move to the end and lose their ring.
    if (onFeed && (!wasOnFeed || !storyTray || Date.now() - trayFetchedAt > 5 * 60000)) fetchTray();
    if (onFeed) renderTray(); // what we know already; the new list updates it
    wasOnFeed = onFeed;
  }

  // ---- 7. Play through the stories row ---------------------------------------
  // Instagram's viewer, opened from our row, has no "next person" and exits
  // to / after someone's last story. We remember the row's order and open the
  // next person instead (in-page). Unwatched stories continue through
  // unwatched ones; watched through watched.

  function saveQueue() {
    try {
      sessionStorage.setItem(QUEUE_KEY, JSON.stringify(storyTray.map((s) => [s.username, s.seen, s.last, s.id])));
    } catch (_) {}
  }

  // Dark screen shown between one person's stories and the next.
  let coverTimer = 0;
  function showCover() {
    let cover = document.getElementById('ff-cover');
    if (!cover) {
      cover = document.createElement('div');
      cover.id = 'ff-cover';
      (document.body || document.documentElement).appendChild(cover);
    }
    clearTimeout(coverTimer);
    coverTimer = setTimeout(hideCover, 4000); // never leave it up
  }
  function hideCover() {
    clearTimeout(coverTimer);
    const cover = document.getElementById('ff-cover');
    if (!cover || cover.classList.contains('ff-fade')) return;
    cover.classList.add('ff-fade'); // fade out rather than blink
    setTimeout(() => cover.remove(), 160);
  }
  function hideCoverWhenReady() {
    if (!document.getElementById('ff-cover')) return;
    // Wait until the next person's story has something on screen.
    let tries = 0;
    const check = () => {
      const media = document.querySelector('video, img[draggable="false"], img[decoding]');
      if ((media && tries > 0) || tries++ > 20) return hideCover();
      setTimeout(check, 100);
    };
    check();
  }

  function storyUserOf(path) {
    return decodeURIComponent(path.split('/')[2] || '');
  }

  function isInQueue(user) {
    try { return JSON.parse(sessionStorage.getItem(QUEUE_KEY) || '[]').some(([n]) => n === user); } catch (_) { return false; }
  }

  function readQueue() {
    try { return JSON.parse(sessionStorage.getItem(QUEUE_KEY) || '[]'); } catch (_) { return []; }
  }

  // Next person after `current` in our row, or null at the end.
  function nextStoryUser(current) {
    const queue = readQueue();
    const i = queue.findIndex(([name]) => name === current);
    if (i < 0) return null;
    const next = queue.slice(i + 1).find(([, seen]) => seen === queue[i][1]);
    return next ? next[0] : null;
  }

  // Person before `current` in our row (same watched/unwatched group, so
  // back mirrors forward), or null at the start.
  function prevStoryUser(current) {
    const queue = readQueue();
    const i = queue.findIndex(([name]) => name === current);
    if (i < 0) return null;
    const prev = queue.slice(0, i).reverse().find(([, seen]) => seen === queue[i][1]);
    return prev ? prev[0] : null;
  }

  // Their last story if we know its id, else wherever Instagram starts them.
  function storyUrlForLast(user) {
    const entry = readQueue().find(([name]) => name === user);
    const last = entry && entry[2];
    return `/stories/${encodeURIComponent(user)}/${last ? `${last}/` : ''}`;
  }

  // Where the viewer should go when it exits on its own: the previous person
  // if you just tapped back on someone's first story, else the next person.
  function storyExitTarget(fromPath) {
    const user = storyUserOf(fromPath);
    if (Date.now() - prevIntentAt < 1500) {
      const prev = prevStoryUser(user);
      return prev ? storyUrlForLast(prev) : null;
    }
    const next = nextStoryUser(user);
    return next ? `/stories/${encodeURIComponent(next)}/` : null;
  }

  function continueStories(fromPath) {
    if (Date.now() - closeIntentAt < 1500) return false; // you closed it: back to the feed
    const target = storyExitTarget(fromPath);
    if (!target) return false;
    // Replace Instagram's "/" exit; if it went back to the feed, push so that
    // going back from the next person still lands on the feed.
    const replace = isBlocked();
    // Wait for Instagram to finish its own navigation first: our listeners run
    // before its router handles the same event, and it would override us.
    setTimeout(() => {
      if (location.pathname.startsWith('/stories/')) return; // already somewhere else
      navigate(target, { replace });
    }, 150);
    return true;
  }

  // Going back past someone's first story. Instagram's viewer, opened from
  // our row, doesn't know about the person before, so a "back" tap on the
  // first story just restarts it. Each story has its own URL, so: if a back
  // tap leaves the URL unchanged, you were on their first story and we open
  // the previous person's last story instead.
  function onBackTap(changesBefore = pathChanges) {
    if (inGallery) return; // the gallery goes back to the previous person itself
    const path = location.pathname;
    prevIntentAt = Date.now();
    // Instagram moves back a story ~250ms after the tap; wait longer than that.
    setTimeout(() => {
      noteNavigation();
      // Instagram moved (went back a story, or the story ended mid-tap).
      if (pathChanges !== changesBefore || location.pathname !== path) return;
      const prev = prevStoryUser(storyUserOf(path));
      if (!prev) return; // first person in the row: nothing before
      prevIntentAt = 0;
      // Story to story inside the viewer: no cover needed (it only flashed).
      navigate(storyUrlForLast(prev), { replace: true });
    }, 400);
  }

  // Swipe left / right on a story = next / previous person, like the app.
  // Instagram's viewer, opened from our row, ignores horizontal swipes.
  function onSwipe(dir, changesBefore) {
    if (inGallery) return; // the gallery handles swipes itself
    const path = location.pathname;
    const user = storyUserOf(path);
    if (!isInQueue(user)) return;
    // Give Instagram a moment in case it handled the swipe itself.
    setTimeout(() => {
      noteNavigation();
      if (pathChanges !== changesBefore || location.pathname !== path) return;
      const target = dir > 0 ? nextStoryUser(user) : prevStoryUser(user);
      if (!target) return; // ends of the row: stay put
      navigate(dir > 0 ? `/stories/${encodeURIComponent(target)}/` : storyUrlForLast(target), { replace: true });
    }, 120);
  }

  // A quick tap on the left third of the viewer (not on a button/link) is
  // Instagram's "previous story" gesture.
  let tapStartAt = 0;
  let tapStartChanges = 0;
  function isBackTap(e, x) {
    if (!location.pathname.startsWith('/stories/') || !isInQueue(storyUserOf(location.pathname))) return false;
    if (x < 20 || x > innerWidth / 3) return false; // edge = iOS swipe-back
    const target = e.target instanceof Element ? e.target : null;
    if (target && target.closest('button, a, input, textarea, [role="button"], [role="link"]')) return false;
    return true;
  }

  // The logo in the feed header (see the CSS) scrolls to the top, like the
  // app, instead of following Instagram's link to the For You feed.
  document.addEventListener('click', (e) => {
    if (!onFollowingFeed() || !(e.target instanceof Element)) return;
    if (!e.target.closest('h1 a')) return;
    e.preventDefault();
    e.stopPropagation();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, true);

  // Close (X) button, or swipe down on the viewer = you meant to leave.
  document.addEventListener('click', (e) => {
    if (!location.pathname.startsWith('/stories/') || !(e.target instanceof Element)) return;
    const control = e.target.closest('button, [role="button"], a') || e.target;
    const isClose = (el) => el && /^(close|back|go back)$/i.test((el.getAttribute('aria-label') || '').trim());
    if (isClose(e.target.closest('[aria-label]')) || isClose(control.querySelector('[aria-label]'))) {
      closeIntentAt = Date.now();
    }
    // A link to the home page (e.g. the logo) is a deliberate exit too.
    const link = e.target.closest('a[href]');
    if (link && new URL(link.href, location.origin).pathname === '/') closeIntentAt = Date.now();
    // Desktop-style "Previous" arrow.
    const isPrev = (el) => el && /^previous$/i.test((el.getAttribute('aria-label') || '').trim());
    if (isPrev(e.target.closest('[aria-label]')) || isPrev(control.querySelector('[aria-label]'))) onBackTap();
  }, true);
  let touchStart = null;
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    touchStart = t ? [t.clientX, t.clientY] : null;
    tapStartAt = Date.now();
    noteNavigation();
    tapStartChanges = pathChanges;
    // A touch at the very left edge starts iOS's swipe-back gesture.
    if (t && t.clientX < 20 && location.pathname.startsWith('/stories/')) closeIntentAt = Date.now() + 1500;
  }, { capture: true, passive: true });
  // Swipe-down-to-close is decided while the finger is still moving, since
  // Instagram may act on it before our touchend runs.
  document.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (!touchStart || !t || e.touches.length !== 1 || !location.pathname.startsWith('/stories/')) return;
    const dx = t.clientX - touchStart[0];
    const dy = t.clientY - touchStart[1];
    if (dy > 60 && dy > Math.abs(dx)) closeIntentAt = Date.now();
  }, { capture: true, passive: true });
  document.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    if (!touchStart || !t || !location.pathname.startsWith('/stories/')) return;
    if (zoomBusy()) return; // end of a pinch-to-zoom, not a tap or swipe
    const dx = t.clientX - touchStart[0];
    const dy = t.clientY - touchStart[1];
    if (dy > 80 && Math.abs(dx) < dy) closeIntentAt = Date.now();
    // Sideways swipe (not from the left edge: that's iOS's swipe-back).
    else if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && touchStart[0] >= 20 &&
             Date.now() - tapStartAt < 800) onSwipe(dx < 0 ? 1 : -1, tapStartChanges);
    // Quick, still tap (not a hold-to-pause) on the left = back a story.
    else if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && Date.now() - tapStartAt < 350 &&
             isBackTap(e, touchStart[0])) onBackTap(tapStartChanges);
  }, { capture: true, passive: true });

  // ---- 8. Skip sponsored stories ---------------------------------------------
  // Instagram ignores synthetic taps, so instead of "tapping next" we jump
  // straight to the next real person in our row.
  let lastSkip = 0;
  function skipStoryAd() {
    if (Date.now() - lastSkip < 2000) return;
    lastSkip = Date.now();
    const next = lastStoryUser && nextStoryUser(lastStoryUser);
    if (next) openStories(next, { replace: true });
    else navigate(HOME);
  }

  // ---- 9. Friends tab ---------------------------------------------------------
  // "Friends" = people you follow who also follow you. Friends post far less
  // than brands and meme pages, so filtering the visible feed doesn't work
  // (their posts are hundreds of posts down). Instead we page through the
  // Following feed's data in the background, using the same request
  // Instagram's page makes, keep only friends' posts and draw them ourselves.
  // Tapping one opens Instagram's normal post page.
  const TAB_KEY = 'ffTab';
  const FOLLOWERS_KEY = 'ffFollowers';
  const FOLLOWERS_MAX_AGE = 24 * 3600 * 1000; // older: still used, but refreshed in the background
  let followers = null;          // Set of usernames who follow you
  let followersLoading = false;
  let followersFailed = false;
  let followersChecked = 0;
  let followersTriedAt = 0;
  let followersAt = 0;

  // Template of Instagram's own "load more of the Following feed" request
  // (it carries the page's session tokens). Captured as Instagram makes it.
  let feedRequestTemplate = null;
  const FEED_TIMEOUT = 30 * 1000;
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__ffUrl = String(url);
    return origOpen.apply(this, arguments);
  };
  // On the Friends tab Instagram's own feed is hidden, so it's only a few
  // pixels tall and Instagram thinks you've scrolled to its end: it kept
  // loading page after page of posts nobody could see, which froze the app.
  // While the Friends tab is showing, its "load more" requests wait here and
  // go out when you switch back to Following (or leave the feed).
  let heldFeedSends = [];
  function releaseFeedSends() {
    const held = heldFeedSends;
    heldFeedSends = [];
    for (const send of held) { try { send(); } catch (_) {} }
  }
  XMLHttpRequest.prototype.send = function (body) {
    try {
      if (String(this.__ffUrl || '').includes('/graphql/query') && typeof body === 'string' &&
          /fb_api_req_friendly_name=PolarisFeedRoot/.test(body)) {
        const vars = JSON.parse(new URLSearchParams(body).get('variables') || '{}');
        if (vars.variant === 'following') {
          // Instagram retries a failed "load more", but waits forever for one
          // that never answers (say, a dropped connection), and the feed just
          // stops. Give up on those after a while so that it does retry.
          if (!this.timeout) this.timeout = FEED_TIMEOUT;
          // Anything Following shows, Friends must show too.
          this.addEventListener('load', () => {
            try { harvestFeedPage(parseFeedResponse(this.responseText)); } catch (_) {}
          });
          const haveTemplate = !!feedRequestTemplate;
          feedRequestTemplate = body;
          if (haveTemplate && document.documentElement.hasAttribute('data-ff-friends')) {
            const xhr = this, args = arguments;
            heldFeedSends.push(() => origSend.apply(xhr, args));
            return;
          }
        }
      }
    } catch (_) {}
    return origSend.apply(this, arguments);
  };

  // posts: friend posts found so far, newest first.
  // segments: stretches of the feed already checked, newest first. Each is
  // { top, bottom, cursor, end }: from time `top` back to `bottom`, with the
  // cursor to continue below it (end: nothing below). Whatever lies between
  // two segments hasn't been checked yet, so an interrupted check leaves a gap
  // we know about and fill in later, never one we forget.
  // skipped: authors passed over because they don't follow you.
  const FRIENDS_CACHE_KEY = 'ffFriendsCache';
  const FRIENDS_CACHE_MAX_AGE = 7 * 24 * 3600 * 1000;
  const FRIENDS_LOOKBACK = 7 * 24 * 3600; // seconds: don't dig further back than a week
  const friendsFeed = {
    posts: [], segments: [], skipped: new Set(), checkedTo: 0,
    done: false, loading: false, error: '', restored: false,
  };

  // Keep only what the cards need, so the cache stays small.
  function trimMedia(m) {
    const img = (x) => x.image_versions2 && { candidates: (x.image_versions2.candidates || []).slice(0, 3) };
    const item = (x) => ({
      image_versions2: img(x),
      video_versions: x.video_versions && x.video_versions.slice(0, 1),
      accessibility_caption: x.accessibility_caption,
    });
    return {
      ...item(m),
      pk: m.pk, code: m.code, taken_at: m.taken_at,
      has_liked: !!m.has_liked, has_viewer_saved: !!m.has_viewer_saved,
      organic_tracking_token: m.organic_tracking_token, inventory_source: m.inventory_source,
      logging_info_token: m.logging_info_token,
      user: { username: m.user.username, profile_pic_url: m.user.profile_pic_url },
      coauthor_producers: (m.coauthor_producers || []).map((u) => ({ username: u.username })),
      caption: m.caption && { text: m.caption.text },
      like_count: m.like_count, comment_count: m.comment_count,
      like_and_view_counts_disabled: m.like_and_view_counts_disabled,
      original_width: m.original_width, original_height: m.original_height,
      carousel_media: m.carousel_media && m.carousel_media.map(item),
    };
  }

  function saveFriendsCache() {
    const st = friendsFeed;
    try {
      localStorage.setItem(FRIENDS_CACHE_KEY, JSON.stringify({
        savedAt: Date.now(), posts: st.posts, segments: st.segments, skipped: [...st.skipped],
      }));
    } catch (_) {}
  }

  function restoreFriendsCache() {
    const st = friendsFeed;
    if (st.restored) return;
    st.restored = true;
    try {
      const c = JSON.parse(localStorage.getItem(FRIENDS_CACHE_KEY) || 'null');
      if (!c || Date.now() - c.savedAt > FRIENDS_CACHE_MAX_AGE) return;
      const cutoff = Date.now() / 1000 - FRIENDS_LOOKBACK;
      st.posts = (c.posts || []).filter((p) => p.taken_at >= cutoff);
      // Caches from before segments existed have none, so the week is rechecked.
      st.segments = (c.segments || []).filter((g) => g.top >= cutoff);
      st.skipped = new Set(c.skipped || []);
      rerenderFriendPosts();
    } catch (_) {}
  }

  function currentTab() {
    try { return localStorage.getItem(TAB_KEY) === 'friends' ? 'friends' : 'following'; } catch (_) { return 'following'; }
  }

  function setTab(tab) {
    const from = currentTab();
    try { localStorage.setItem(TAB_KEY, tab); } catch (_) {}
    native('ffHaptic', 'selection');
    // Stay where the tabs are (just below the stories row) rather than
    // jumping to the very top, if you'd scrolled past them.
    const bar = document.getElementById('ff-tabbar');
    const barTop = bar ? bar.getBoundingClientRect().top + scrollY : 0;
    updateFriends();
    if (tab === 'friends') checkNewestPosts();
    if (scrollY > barTop) window.scrollTo(0, barTop);
    if (from === tab) return;
    // Slide the new list in from the side its tab is on.
    const dx = tab === 'friends' ? 28 : -28;
    const view = tab === 'friends'
      ? document.getElementById('ff-friends-view')
      : document.querySelector('main article:not(.ff-post)')?.parentElement;
    for (const el of [view, document.getElementById('ff-friends-note')]) {
      if (!el || !el.animate) continue;
      el.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: 'none' }],
        { duration: 260, easing: 'cubic-bezier(0.25, 1, 0.3, 1)' });
    }
  }

  function igHeaders(extra = {}) {
    const csrf = (document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || '';
    return { 'x-ig-app-id': '936619743392459', 'x-csrftoken': csrf, 'x-requested-with': 'XMLHttpRequest', ...extra };
  }

  function loadFollowers() {
    if (followersLoading) return;
    if (!followers) {
      try {
        const cached = JSON.parse(localStorage.getItem(FOLLOWERS_KEY) || 'null');
        if (cached) {
          followers = new Set(cached.users);
          followersAt = cached.at;
        }
      } catch (_) {}
    }
    if (followers && Date.now() - followersAt < FOLLOWERS_MAX_AGE) return;
    if (Date.now() - followersTriedAt < 5 * 60 * 1000) return;
    followersTriedAt = Date.now();
    fetchFollowers();
  }

  // Someone we passed over has followed you back since: check the week again,
  // as their posts were skipped.
  function recheckIfNewFriends() {
    const st = friendsFeed;
    restoreFriendsCache();
    if (![...st.skipped].some((name) => followers.has(name))) return;
    st.segments = [];
    st.skipped = new Set();
    scannerStartedAt = 0;
    scanGeneration++;
  }

  async function fetchFollowers() {
    followersLoading = true;
    followersFailed = false;
    followersChecked = 0;
    renderFriendsStatus();
    const uid = (document.cookie.match(/ds_user_id=(\d+)/) || [])[1];
    const users = [];
    try {
      if (!uid) throw new Error('not logged in');
      let maxId = '';
      let pages = 0;
      do {
        const query = `count=200${maxId ? '&max_id=' + encodeURIComponent(maxId) : ''}`;
        const res = await fetch(`/api/v1/friendships/${uid}/followers/?${query}`, { credentials: 'include', headers: igHeaders() });
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json();
        for (const u of body.users || []) users.push(u.username);
        maxId = body.next_max_id || '';
        followersChecked = users.length;
        if (++pages % 4 === 0) renderFriendsStatus();
        await new Promise((r) => setTimeout(r, 250)); // be gentle
      } while (maxId && pages < 400);
      followers = new Set(users);
      followersAt = Date.now();
      recheckIfNewFriends();
      try { localStorage.setItem(FOLLOWERS_KEY, JSON.stringify({ at: Date.now(), users })); } catch (_) {}
    } catch (_) {
      followersFailed = true;
    } finally {
      followersLoading = false;
      renderFriendsStatus();
      if (followers) runFriendsScanner();
    }
  }

  // Make Instagram's page load one more feed page so we can copy its request.
  async function ensureFeedTemplate() {
    // Wait for the feed itself to be on the page first.
    for (let i = 0; i < 40 && !document.querySelector('main article:not(.ff-post)'); i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    for (let i = 0; i < 40 && !feedRequestTemplate; i++) {
      dispatchEvent(new Event('scroll'));
      document.dispatchEvent(new Event('scroll'));
      await new Promise((r) => setTimeout(r, 500));
    }
    return !!feedRequestTemplate;
  }

  async function fetchFeedPage(cursor) {
    const params = new URLSearchParams(feedRequestTemplate);
    const vars = JSON.parse(params.get('variables'));
    vars.after = cursor;
    vars.before = null;
    vars.first = 50; // fewer, larger requests: friends' posts are sparse
    params.set('variables', JSON.stringify(vars));
    const res = await fetch('/graphql/query', {
      method: 'POST',
      credentials: 'include',
      headers: igHeaders({
        'content-type': 'application/x-www-form-urlencoded',
        'x-fb-friendly-name': params.get('fb_api_req_friendly_name') || '',
        'x-fb-lsd': params.get('lsd') || '',
      }),
      body: params.toString(),
    });
    if (!res.ok) throw new Error(String(res.status));
    const conn = parseFeedResponse(await res.text());
    if (!conn) throw new Error('unexpected response');
    return conn;
  }

  function parseFeedResponse(text) {
    // The response can be several JSON chunks, one per line.
    for (const line of text.replace(/^for \(;;\);/, '').split('\n')) {
      try {
        const conn = JSON.parse(line)?.data?.xdt_api__v1__feed__timeline__connection;
        if (conn) return conn;
      } catch (_) {}
    }
    return null;
  }

  // Judge each author separately: on a post made together, the first author can
  // be someone you don't follow while the other one is your friend.
  function isFriendPost(m) {
    if (!m || !m.user || m.ad_id) return false;
    return [m.user, ...(m.coauthor_producers || [])]
      .some((u) => followers.has(u.username) && u.friendship_status?.following !== false);
  }

  // Add the friends' posts among these to the list, in date order.
  function addFriendPosts(medias) {
    const st = friendsFeed;
    const found = [];
    for (const m of medias) {
      if (!m || !m.user || m.ad_id) continue;
      if (!isFriendPost(m)) {
        for (const u of [m.user, ...(m.coauthor_producers || [])]) if (!followers.has(u.username)) st.skipped.add(u.username);
        continue;
      }
      if (m.taken_at < Date.now() / 1000 - FRIENDS_LOOKBACK) continue;
      if (st.posts.some((p) => p.pk === m.pk)) continue;
      const post = trimMedia(m);
      let i = st.posts.findIndex((p) => p.taken_at < post.taken_at);
      if (i < 0) i = st.posts.length;
      st.posts.splice(i, 0, post);
      found.push([post, i]);
    }
    if (found.length) insertFriendCards(found);
    return found.length;
  }

  const feedMedias = (conn) => (conn.edges || []).map((e) => e.node && e.node.media).filter(Boolean);

  // Posts Instagram loaded for its own Following list.
  let harvestWaiting = []; // seen before we knew who your followers are
  function harvestFeedPage(conn) {
    if (!conn) return;
    harvestWaiting.push(...feedMedias(conn));
    if (!followers) return;
    restoreFriendsCache();
    const medias = harvestWaiting;
    harvestWaiting = [];
    if (addFriendPosts(medias)) saveFriendsCache();
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Instagram only honours a big page size on the first request; later pages
  // come back ~4 posts at a time. So the scan runs quietly in the background
  // whenever the app is open (at about the pace of normal scrolling), saving
  // its progress, and the Friends tab shows whatever it has found so far.
  let scannerRunning = false;
  let scannerStartedAt = 0;
  let scannerFailures = 0;
  let scanGeneration = 0;
  const SCAN_EVERY = 10 * 60 * 1000;
  const SCAN_OVERLAP = 3600; // seconds

  async function runFriendsScanner() {
    const st = friendsFeed;
    if (scannerRunning || !followers) return;
    if (Date.now() - scannerStartedAt < SCAN_EVERY) return; // check for new posts every 10 min at most
    scannerRunning = true;
    scannerStartedAt = Date.now();
    st.loading = true;
    st.error = '';
    restoreFriendsCache();
    harvestFeedPage({});
    renderFriendsStatus();
    try {
      if (!(await ensureFeedTemplate())) throw new Error('no template');
      await scanFeed();
      scannerFailures = 0;
    } catch (e) {
      window.__ffScanError = String(e && e.message || e); // for debugging from Safari's inspector
      // Try again in a minute; only mention it if it keeps failing.
      scannerStartedAt = Date.now() - SCAN_EVERY + 60 * 1000;
      if (++scannerFailures >= 3) st.error = "Couldn't check your feed for new posts. Pull down to refresh to try again.";
    } finally {
      st.loading = false;
      scannerRunning = false;
      saveFriendsCache();
      renderFriendsStatus();
    }
  }

  // A quick look at just the newest page, for when you open Friends or pull to
  // refresh: a post from a minute ago shouldn't wait for the next full check.
  // Resolves to false if it couldn't look.
  const TOP_CHECK_EVERY = 20 * 1000;
  let topCheckedAt = 0;
  let topCheck = null;
  function checkNewestPosts({ force = false } = {}) {
    if (topCheck) return topCheck;
    if (!followers || !feedRequestTemplate) return Promise.resolve(false); // the full check starts at the top anyway
    if (!force && Date.now() - topCheckedAt < TOP_CHECK_EVERY) return Promise.resolve(true);
    topCheckedAt = Date.now();
    topCheck = (async () => {
      try {
        const st = friendsFeed;
        restoreFriendsCache();
        const medias = feedMedias(await fetchFeedPage(null));
        if (!medias.length) return false;
        if (addFriendPosts(medias)) saveFriendsCache();
        // More new posts than fit on one page: have the full check get the rest.
        if (!scannerRunning && !(st.segments[0] && pageTime(medias) <= st.segments[0].top)) scannerStartedAt = 0;
        return true;
      } catch (_) {
        topCheckedAt = 0;
        return false;
      } finally {
        topCheck = null;
      }
    })();
    return topCheck;
  }

  // Where in time a page of the feed is. Instagram's order isn't strict (a post
  // can turn up hours away from its neighbours), so go by the middle one
  // instead of letting a single stray post decide.
  function pageTime(medias) {
    const times = medias.filter((m) => !m.ad_id).map((m) => m.taken_at).sort((a, b) => a - b);
    return times.length ? times[times.length >> 1] : 0;
  }

  // Walk down from the top of the feed to a week back, jumping over stretches
  // checked before. Every page is kept as soon as it's in.
  async function scanFeed() {
    const st = friendsFeed;
    const generation = scanGeneration;
    const started = Date.now();
    const cutoff = () => Date.now() / 1000 - FRIENDS_LOOKBACK;
    const complete = (g) => g.end || g.bottom <= cutoff();
    let head = null;
    st.done = false;
    while (!head || !complete(head)) {
      if (document.hidden) { await sleep(5000); continue; }
      // On a long check, start again from the top now and then for new posts;
      // it jumps straight back to where this one got to.
      if (head && Date.now() - started > SCAN_EVERY) return;

      // Reached a stretch we've checked (plus some overlap for stray posts)?
      let jump = null;
      if (head) {
        st.segments = st.segments.filter((g) => g === head || g.bottom < head.bottom);
        const next = st.segments[1];
        if (next && head.bottom <= next.top - SCAN_OVERLAP) {
          if (complete(next)) {
            Object.assign(head, { bottom: next.bottom, cursor: next.cursor, end: next.end });
            st.segments.splice(1, 1);
            break;
          }
          if (next.cursor) jump = next;
        }
      }

      let conn;
      if (jump) {
        try {
          conn = await fetchFeedPage(jump.cursor);
          const t = pageTime(feedMedias(conn));
          if (!t || t > jump.bottom + 6 * 3600) throw new Error('position expired');
        } catch (e) {
          if (e instanceof TypeError) throw e; // offline: try again later
          jump.cursor = null; // expired: walk through that stretch instead
          await sleep(1500);
          continue;
        }
      } else {
        conn = await fetchFeedPage(head ? head.cursor : null);
      }
      if (generation !== scanGeneration) return;

      const medias = feedMedias(conn);
      const time = pageTime(medias);
      addFriendPosts(medias);
      if (!head) {
        if (!time) throw new Error('empty feed');
        head = { top: time, bottom: time, cursor: null, end: false };
        st.segments.unshift(head);
      }
      if (jump) st.segments.splice(st.segments.indexOf(jump), 1);
      if (time) head.bottom = Math.min(head.bottom, time, jump ? jump.bottom : Infinity);
      head.cursor = conn.page_info?.end_cursor || null;
      head.end = !conn.page_info?.has_next_page || !head.cursor;
      st.checkedTo = head.bottom;
      saveFriendsCache();
      renderFriendsStatus();
      await sleep(1500); // be gentle
    }
    st.done = true;
  }

  // ---- Drawing friend posts ----
  // Each friend post is drawn as a full post, like the feed's: carousel with
  // dots, videos that play muted on screen, like / comment / share / save,
  // likes, caption and comments link. Likes and saves go through Instagram's
  // own code (its Relay environment and the same mutations its heart and
  // bookmark buttons use), so they're the same requests as on its site.
  function timeAgo(seconds) {
    const s = Math.max(0, Date.now() / 1000 - seconds);
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
    if (s < 86400) return `${Math.round(s / 3600)}h`;
    if (s < 604800) return `${Math.round(s / 86400)}d`;
    return `${Math.round(s / 604800)}w`;
  }
  function timeAgoLong(seconds) {
    const s = Math.max(0, Date.now() / 1000 - seconds);
    const unit = (n, w) => `${n} ${w}${n === 1 ? '' : 's'} ago`;
    if (s < 3600) return unit(Math.max(1, Math.round(s / 60)), 'minute');
    if (s < 86400) return unit(Math.round(s / 3600), 'hour');
    return unit(Math.round(s / 86400), 'day');
  }

  function bestImage(item) {
    const c = item.image_versions2?.candidates || [];
    const want = Math.min(1080, innerWidth * (devicePixelRatio || 2));
    return (c.filter((x) => x.width >= want).sort((a, b) => a.width - b.width)[0] || c[0] || {}).url || '';
  }

  function openPost(code) {
    navigate(`/p/${code}/`, { replace: false });
  }

  // Icons (simple outline glyphs, drawn in the text colour).
  const ICON = {
    heart: '<path d="M12 20.3 10.6 19C5.6 14.5 2.5 11.7 2.5 8.3 2.5 5.6 4.6 3.5 7.3 3.5c1.6 0 3.1.7 4.1 1.9h1.2c1-1.2 2.5-1.9 4.1-1.9 2.7 0 4.8 2.1 4.8 4.8 0 3.4-3.1 6.2-8.1 10.7L12 20.3Z"/>',
    comment: '<path d="M20.6 16.2A9.3 9.3 0 1 0 12 21.3a9.3 9.3 0 0 0 4.7-1.3l4.3 1.2-1.2-4.1.8-.9Z"/>',
    share: '<path d="M21.5 3 3 10.2l7 3.1L21.5 3ZM10 13.3 13.1 21 21.5 3"/>',
    save: '<path d="M19 21.5 12 15.6 5 21.5V3.5h14v18Z"/>',
    more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    soundOff: '<path d="M11 5 6.5 8.5H3v7h3.5L11 19V5Z"/><path d="m16 9.5 5 5m0-5-5 5"/>',
    soundOn: '<path d="M11 5 6.5 8.5H3v7h3.5L11 19V5Z"/><path d="M15.5 8.8a4.5 4.5 0 0 1 0 6.4M18.3 6a8.5 8.5 0 0 1 0 12"/>',
  };
  function icon(name, cls) {
    const filled = name === 'more';
    return `<svg class="${cls || ''}" viewBox="0 0 24 24" width="24" height="24" fill="${filled ? 'currentColor' : 'none'}" stroke="${filled ? 'none' : 'currentColor'}" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${ICON[name]}</svg>`;
  }

  // Run one of Instagram's own GraphQL mutations through its own client.
  function igMutation(moduleName, variables) {
    return new Promise((resolve, reject) => {
      try {
        const req = window.require;
        const relay = req('CometRelay');
        relay.commitMutation(req('PolarisRelayEnvironment'), {
          mutation: req(moduleName),
          variables,
          onCompleted: (res, errors) => (errors && errors.length ? reject(errors) : resolve(res)),
          onError: reject,
        });
      } catch (e) { reject(e); }
    });
  }

  async function copyLink(link) {
    try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch (_) { toast("Couldn't copy the link"); }
  }

  function toast(text) {
    let t = document.getElementById('ff-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'ff-toast';
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.classList.add('ff-show');
    clearTimeout(t.__timer);
    t.__timer = setTimeout(() => t.classList.remove('ff-show'), 2200);
  }

  // Liked / saved / counts are as of the scan that found the post: refresh
  // them (one post at a time) when a card first comes on screen.
  const stateQueue = [];
  let stateBusy = false;
  function refreshPostState(m, card) {
    if (m.stateAt && Date.now() - m.stateAt < 15 * 60000) return;
    m.stateAt = Date.now();
    stateQueue.push([m, card]);
    if (!stateBusy) drainStateQueue();
  }
  async function drainStateQueue() {
    stateBusy = true;
    while (stateQueue.length) {
      const [m, card] = stateQueue.shift();
      try {
        const res = await fetch(`/api/v1/media/${m.pk}/info/`, { credentials: 'include', headers: igHeaders() });
        const it = res.ok && (await res.json()).items?.[0];
        if (it) {
          if (!card.__likeBusy) {
            m.has_liked = !!it.has_liked;
            if (typeof it.like_count === 'number') m.like_count = it.like_count;
          }
          if (typeof it.comment_count === 'number') m.comment_count = it.comment_count;
          if (typeof it.has_viewer_saved === 'boolean' && !card.__saveBusy) m.has_viewer_saved = it.has_viewer_saved;
          card.__sync();
        }
      } catch (_) {}
      await sleep(400);
    }
    stateBusy = false;
    saveFriendsCache();
  }

  let soundOn = false; // like the app: videos start muted; one tap unmutes them all
  const cardObserver = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) e.target.__visible();
  }, { rootMargin: '800px 0px' });
  const videoObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = e.target;
      if (e.isIntersecting && e.intersectionRatio >= 0.6 && document.documentElement.hasAttribute('data-ff-friends')) {
        v.muted = !soundOn;
        v.play().catch(() => {});
      } else v.pause();
    }
  }, { threshold: [0, 0.6] });

  function friendPostCard(m) {
    const card = document.createElement('article');
    card.className = 'ff-post';
    const items = m.carousel_media && m.carousel_media.length ? m.carousel_media : [m];

    // Header
    const head = document.createElement('div');
    head.className = 'ff-post-head';
    const avatar = document.createElement('img');
    avatar.src = m.user.profile_pic_url;
    avatar.alt = '';
    avatar.loading = 'lazy';
    const name = document.createElement('a');
    name.className = 'ff-name';
    name.href = `/${m.user.username}/`;
    name.textContent = m.user.username;
    const when = document.createElement('span');
    when.className = 'ff-when';
    when.textContent = `• ${timeAgo(m.taken_at)}`;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'ff-icon-btn ff-more';
    more.innerHTML = icon('more');
    head.append(avatar, name, when, more);
    for (const el of [avatar, name]) {
      el.addEventListener('click', (e) => { e.preventDefault(); navigate(`/${m.user.username}/`, { replace: false }); });
    }
    const menu = () => [
      ['View Post', 'rectangle.portrait', () => openPost(m.code)],
      ['View Profile', 'person.crop.circle', () => navigate(`/${m.user.username}/`, { replace: false })],
      [m.has_viewer_saved ? 'Remove from Saved' : 'Save', m.has_viewer_saved ? 'bookmark.slash' : 'bookmark', () => card.querySelector('.ff-save').click()],
      ['Copy Link', 'link', () => copyLink(`https://www.instagram.com/p/${m.code}/`)],
      ['Share…', 'square.and.arrow.up', () => card.querySelector('.ff-share').click()],
    ];
    card.__pressMenu = menu;
    more.addEventListener('click', () => {
      const shown = nativeMenu(more, menu().map(([title, , action]) => [title, action]));
      if (!shown) openPost(m.code);
    });

    // Media: one slide per photo/video; each loads only when needed.
    const wrap = document.createElement('div');
    wrap.className = 'ff-post-media-wrap';
    const media = document.createElement('div');
    media.className = 'ff-post-media';
    const ratio = m.original_width && m.original_height ? m.original_height / m.original_width : 1;
    media.style.aspectRatio = `1 / ${Math.min(1.25, Math.max(0.52, ratio))}`;
    const slides = items.map((item) => {
      const slide = document.createElement('div');
      slide.className = 'ff-slide';
      slide.__item = item;
      media.appendChild(slide);
      return slide;
    });
    wrap.appendChild(media);

    const loadSlide = (i) => {
      const slide = slides[i];
      if (!slide || slide.firstChild) return;
      const item = slide.__item;
      if (item.video_versions && item.video_versions.length) {
        const v = document.createElement('video');
        v.poster = bestImage(item);
        v.src = item.video_versions[0].url;
        v.playsInline = true;
        v.muted = true;
        v.loop = true;
        v.preload = 'metadata';
        slide.appendChild(v);
        videoObserver.observe(v);
        const mute = document.createElement('button');
        mute.type = 'button';
        mute.className = 'ff-mute';
        mute.innerHTML = icon(soundOn ? 'soundOn' : 'soundOff');
        slide.appendChild(mute);
      } else {
        const img = document.createElement('img');
        img.decoding = 'async';
        img.alt = item.accessibility_caption || '';
        img.src = bestImage(item);
        // Saved posts' image links expire after a while: offer the post instead.
        img.addEventListener('error', () => { img.classList.add('ff-expired'); img.removeAttribute('src'); }, { once: true });
        slide.appendChild(img);
      }
    };

    let index = 0;
    let count, dots;
    if (items.length > 1) {
      count = document.createElement('div');
      count.className = 'ff-post-count';
      count.textContent = `1/${items.length}`;
      wrap.appendChild(count);
      if (items.length <= 12) {
        dots = document.createElement('div');
        dots.className = 'ff-dots';
        for (let i = 0; i < items.length; i++) dots.appendChild(document.createElement('i'));
        dots.firstChild.className = 'ff-on';
      }
      media.addEventListener('scroll', () => {
        const i = Math.round(media.scrollLeft / media.clientWidth);
        loadSlide(i + 1);
        if (i === index) return;
        index = i;
        count.textContent = `${i + 1}/${items.length}`;
        if (dots) [...dots.children].forEach((d, j) => { d.className = j === i ? 'ff-on' : ''; });
        loadSlide(i);
      }, { passive: true });
    }

    // Double tap = like (with the big heart); single tap on a video = sound.
    const pop = document.createElement('div');
    pop.className = 'ff-heart-pop';
    pop.innerHTML = icon('heart');
    wrap.appendChild(pop);
    let lastTapAt = 0;
    let singleTimer = 0;
    media.addEventListener('click', (e) => {
      const now = Date.now();
      if (now - lastTapAt < 300) {
        clearTimeout(singleTimer);
        lastTapAt = 0;
        pop.animate([
          { opacity: 0, transform: 'translate(-50%, -50%) scale(0.3)' },
          { opacity: 1, transform: 'translate(-50%, -50%) scale(1.15)', offset: 0.25 },
          { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.45 },
          { opacity: 0, transform: 'translate(-50%, -50%) scale(1.05)' },
        ], { duration: 900, easing: 'ease-out' });
        if (!m.has_liked) setLiked(true);
        return;
      }
      lastTapAt = now;
      const slide = e.target.closest('.ff-slide');
      const video = slide && slide.querySelector('video');
      if (!video) return;
      singleTimer = setTimeout(() => {
        soundOn = !soundOn;
        for (const v of document.querySelectorAll('#ff-friends-view video')) v.muted = !soundOn || v !== video;
        for (const b of document.querySelectorAll('#ff-friends-view .ff-mute')) b.innerHTML = icon(soundOn ? 'soundOn' : 'soundOff');
        if (video.paused) video.play().catch(() => {});
      }, 300);
    });

    // Actions
    const actions = document.createElement('div');
    actions.className = 'ff-actions';
    const btn = (cls, name) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ff-icon-btn ${cls}`;
      b.innerHTML = icon(name);
      return b;
    };
    const likeBtn = btn('ff-like', 'heart');
    const commentBtn = btn('ff-comment', 'comment');
    const shareBtn = btn('ff-share', 'share');
    const saveBtn = btn('ff-save', 'save');
    const spacer = document.createElement('span');
    spacer.style.flex = '1';
    actions.append(likeBtn, commentBtn, shareBtn, spacer, saveBtn);

    const likes = document.createElement('div');
    likes.className = 'ff-likes';

    const meta = document.createElement('div');
    meta.className = 'ff-post-meta';
    const text = m.caption?.text;
    if (text) {
      const cap = document.createElement('div');
      cap.className = 'ff-post-caption';
      const who = document.createElement('b');
      who.textContent = m.user.username + ' ';
      cap.append(who, document.createTextNode(text));
      cap.addEventListener('click', () => cap.classList.add('ff-open'));
      meta.appendChild(cap);
    }
    const comments = document.createElement('a');
    comments.className = 'ff-comments';
    comments.href = `/p/${m.code}/`;
    comments.addEventListener('click', (e) => { e.preventDefault(); openPost(m.code); });
    const date = document.createElement('div');
    date.className = 'ff-date';
    date.textContent = timeAgoLong(m.taken_at);
    meta.append(comments, date);

    // Draw liked/saved/counts from `m`.
    card.__sync = () => {
      likeBtn.classList.toggle('ff-liked', !!m.has_liked);
      likeBtn.setAttribute('aria-label', m.has_liked ? 'Unlike' : 'Like');
      saveBtn.classList.toggle('ff-saved', !!m.has_viewer_saved);
      const n = m.like_count || 0;
      likes.textContent = m.like_and_view_counts_disabled ? '' : `${n.toLocaleString()} like${n === 1 ? '' : 's'}`;
      likes.hidden = !likes.textContent;
      const c = m.comment_count || 0;
      comments.textContent = c ? (c === 1 ? 'View 1 comment' : `View all ${c.toLocaleString()} comments`) : 'Add a comment…';
    };
    card.__sync();

    const setLiked = async (liked) => {
      if (card.__likeBusy) return;
      card.__likeBusy = true;
      const before = { has_liked: m.has_liked, like_count: m.like_count };
      m.has_liked = liked;
      m.like_count = Math.max(0, (m.like_count || 0) + (liked ? 1 : -1));
      card.__sync();
      haptic('light');
      likeBtn.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
      try {
        if (liked) {
          await igMutation('usePolarisLikeMediaXIGLikeMutation.graphql', {
            include_hidden_likes_string_variant: false,
            input: { container_module: 'feed_timeline', media_id: String(m.pk), tracking_token: m.organic_tracking_token || null },
          });
        } else {
          await igMutation('usePolarisLikeMediaXIGUnlikeMutation.graphql', {
            include_hidden_likes_string_variant: false,
            input: { media_id: String(m.pk), tracking_token: m.organic_tracking_token || null },
          });
        }
        saveFriendsCache();
      } catch (_) {
        Object.assign(m, before);
        card.__sync();
        toast(liked ? "Couldn't like this post" : "Couldn't unlike this post");
      } finally {
        card.__likeBusy = false;
      }
    };
    likeBtn.addEventListener('click', () => setLiked(!m.has_liked));

    saveBtn.addEventListener('click', async () => {
      if (card.__saveBusy) return;
      card.__saveBusy = true;
      const save = !m.has_viewer_saved;
      m.has_viewer_saved = save;
      card.__sync();
      haptic('light');
      try {
        if (save) {
          let navChain = null;
          try { navChain = window.require('IGNavChain').getInstance()?.getNavChainForSend() || null; } catch (_) {}
          await igMutation('usePolarisSaveMediaSaveMutation.graphql', {
            input: { container_module: 'feed_timeline', inventory_source: m.inventory_source || null, logging_info_token: m.logging_info_token || null, media_id: String(m.pk), nav_chain: navChain },
          });
        } else {
          await igMutation('usePolarisSaveMediaUnsaveMutation.graphql', { input: { media_id: String(m.pk) } });
        }
        saveFriendsCache();
      } catch (_) {
        m.has_viewer_saved = !save;
        card.__sync();
        toast(save ? "Couldn't save this post" : "Couldn't unsave this post");
      } finally {
        card.__saveBusy = false;
      }
    });

    commentBtn.addEventListener('click', () => openPost(m.code));
    shareBtn.addEventListener('click', async () => {
      const url = `https://www.instagram.com/p/${m.code}/`;
      try {
        if (navigator.share) await navigator.share({ url });
        else { await navigator.clipboard.writeText(url); toast('Link copied'); }
      } catch (_) {}
    });

    card.__visible = () => {
      loadSlide(index);
      loadSlide(index + 1);
      refreshPostState(m, card);
    };
    cardObserver.observe(card);

    card.append(head, wrap);
    if (dots) card.appendChild(dots);
    card.append(actions, likes, meta);
    return card;
  }

  // The Friends list is built once (ahead of time, while you're still on
  // Following) and kept: Instagram throws its feed away when you leave it,
  // and we put the same list back when you return, instead of rebuilding.
  let friendsView = null;
  let friendsList = null;
  function buildFriendsView() {
    if (friendsView) return friendsView;
    friendsView = document.createElement('div');
    friendsView.id = 'ff-friends-view';
    // After every screen change, Instagram's speed statistics measure each thing
    // added to the page. Measuring our off-screen cards (content-visibility)
    // lays the page out again every time, which froze the app for many seconds
    // on coming back to Friends. This is Instagram's own mark for "skip this".
    friendsView.setAttribute('data-visualcompletion', 'ignore');
    friendsList = document.createElement('div');
    friendsList.id = 'ff-friends-list';
    friendsList.append(...friendsFeed.posts.map(friendPostCard));
    friendsView.append(friendsList);
    // The list starts hidden (on Following), where nothing in it loads. Get
    // the first posts' photos in now, so the first switch shows them at once.
    setTimeout(() => {
      for (const card of [...friendsList.children].slice(0, 3)) if (card.__visible) card.__visible();
    }, 1500);
    return friendsView;
  }

  function rerenderFriendPosts() {
    if (!friendsList) return;
    friendsList.replaceChildren(...friendsFeed.posts.map(friendPostCard));
  }

  // found: [post, its place in the list], in the order they were added.
  function insertFriendCards(found) {
    if (!friendsList) return;
    // If you've scrolled into the list, keep what you're looking at in place.
    const reading = document.documentElement.hasAttribute('data-ff-friends') && friendsList.isConnected &&
      friendsList.getBoundingClientRect().top < 0;
    const anchor = reading && [...friendsList.children].find((c) => c.getBoundingClientRect().bottom > 0);
    const before = anchor && anchor.getBoundingClientRect().top;
    for (const [post, i] of found) friendsList.insertBefore(friendPostCard(post), friendsList.children[i] || null);
    if (!anchor) return;
    const moved = anchor.getBoundingClientRect().top - before;
    if (Math.abs(moved) > 1) window.scrollBy(0, moved);
  }

  function renderFriendsStatus() {
    const note = document.getElementById('ff-friends-note');
    if (!note) return;
    const st = friendsFeed;
    let text = '';
    if (followersLoading && !followers) text = `Finding your friends… (${followersChecked} followers checked)`;
    else if (followersFailed && !followers) text = "Couldn't load your followers list. Pull down to refresh and try again.";
    else if (st.error) text = st.error;
    else if (st.loading && st.checkedTo) text = `Still checking your feed: back to ${timeAgo(st.checkedTo)} ago so far.`;
    else if (st.loading) text = 'Checking your feed for posts from friends…';
    else if (st.done && !st.posts.length) text = 'No posts from friends in the past week.';
    if (!text && !st.posts.length && !st.done) text = 'Checking your feed for posts from friends…';
    // Only touch the page when something changed: rewriting the same text
    // counted as a page change, which re-ran all of our checks, which
    // rewrote the text again, four times a second, forever.
    if (note.textContent !== text) note.textContent = text;
    if (note.hidden !== !text) note.hidden = !text;
  }

  function renderFriendsView() {
    const bar = document.getElementById('ff-tabbar');
    if (!bar) return;
    const view = buildFriendsView();
    if (bar.nextSibling !== view) bar.after(view);
  }

  function renderTabs() {
    if (document.getElementById('ff-tabbar')) return;
    const firstPost = document.querySelector('main article:not(.ff-post)');
    const list = firstPost && firstPost.parentElement;
    if (!list || !list.parentElement) return;

    const bar = document.createElement('div');
    bar.id = 'ff-tabbar';
    const tabs = document.createElement('div');
    tabs.id = 'ff-tabs';
    tabs.dataset.active = currentTab();
    const pill = document.createElement('div');
    pill.className = 'ff-pill';
    tabs.appendChild(pill);
    for (const [id, label] of [['following', 'Following'], ['friends', 'Friends']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.tab = id;
      b.textContent = label;
      tabs.appendChild(b); // taps are handled on window, below
    }
    const note = document.createElement('div');
    note.id = 'ff-friends-note';
    note.hidden = true;
    bar.append(tabs, note);
    list.parentElement.insertBefore(bar, list);
  }

  // Tab taps are caught on window, before Instagram's own handlers (its feed
  // sits around the tabs and could swallow or delay the tap).
  addEventListener('click', (e) => {
    const b = e.target instanceof Element && e.target.closest('#ff-tabs button[data-tab]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    if (b.dataset.tab !== currentTab() || b.getAttribute('aria-pressed') !== 'true') setTab(b.dataset.tab);
  }, true);

  // Set the Friends state the moment the URL changes, before Instagram draws
  // the feed, so coming back never flashes the Following list first.
  function syncFriendsAttr() {
    showFriends(onFollowingFeed() && currentTab() === 'friends');
  }

  // While Friends is showing, Instagram's own feed is hidden, so all its posts
  // measure 0px tall. It took that as room for more, and on every scroll drew
  // several more posts nobody could see, freezing the page each time (for ~20s
  // after coming back from a post). So its feed sleeps meanwhile: it takes no
  // space and hears no scrolling. Not before we've copied its "load more"
  // request, though: that takes a feed that's awake.
  function showFriends(on) {
    const root = document.documentElement;
    const wasAsleep = root.hasAttribute('data-ff-asleep');
    root.toggleAttribute('data-ff-friends', on);
    root.toggleAttribute('data-ff-asleep', on && !!feedRequestTemplate);
    // Awake again: have it draw the posts for where the page is now.
    if (wasAsleep && !on) requestAnimationFrame(() => dispatchEvent(new Event('scroll')));
  }
  addEventListener('scroll', (e) => {
    if ((e.target === document || e.target === window) && document.documentElement.hasAttribute('data-ff-asleep')) {
      e.stopImmediatePropagation();
    }
  }, true);

  function updateFriends() {
    const onFeed = onFollowingFeed();
    const friends = onFeed && currentTab() === 'friends';
    showFriends(friends);
    if (!friends && heldFeedSends.length) releaseFeedSends();
    if (!onFeed) return;
    renderTabs();
    const tabsEl = document.getElementById('ff-tabs');
    if (tabsEl && tabsEl.dataset.active !== currentTab()) tabsEl.dataset.active = currentTab();
    for (const b of document.querySelectorAll('#ff-tabs button')) {
      const pressed = String(b.dataset.tab === currentTab());
      if (b.getAttribute('aria-pressed') !== pressed) b.setAttribute('aria-pressed', pressed);
    }
    // Placed on Following too (hidden), once there's something to show, so
    // switching tabs is only a style change.
    if (friends || friendsFeed.posts.length) renderFriendsView();
    loadFollowers();
    if (followers) runFriendsScanner();
    renderFriendsStatus();
  }

  // ---- 10. Pinch to zoom on photos and videos --------------------------------
  // Like the app: pinch a post's or story's photo/video to zoom into it, and it
  // springs back when you let go. Only the media zooms, never the page. The
  // zoomed copy is drawn in a layer above the page (an <img> for photos, a
  // canvas mirroring the playing frames for videos), so Instagram's own
  // elements are never moved or resized and nothing clips the zoom.
  const ZOOM_MAX = 5;
  let zoom = null;        // the pinch in progress
  let zoomEndedAt = 0;

  // A pinch is in progress or just ended: its touches aren't taps or swipes.
  function zoomBusy() {
    return !!zoom || Date.now() - zoomEndedAt < 600;
  }

  // The post/story photo or video under a point: big media only, so avatars
  // and icons don't count.
  function mediaAt(x, y) {
    for (const el of document.elementsFromPoint(x, y)) {
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') continue;
      const r = el.getBoundingClientRect();
      if (r.width >= window.innerWidth * 0.6 && r.height >= 100) return el;
    }
    return null;
  }

  const touchDistance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

  // Draws the video's current frame into the canvas the way the <video>
  // shows it (object-fit cover or contain).
  function drawVideoFrame(video, canvas, fit) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return;
    const cw = canvas.width, ch = canvas.height;
    const ctx = canvas.getContext('2d');
    const scale = fit === 'contain' ? Math.min(cw / vw, ch / vh) : Math.max(cw / vw, ch / vh);
    const w = vw * scale, h = vh * scale;
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(video, (cw - w) / 2, (ch - h) / 2, w, h);
  }

  function startZoom(a, b) {
    const mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
    const media = mediaAt(mx, my) || mediaAt(a.clientX, a.clientY) || mediaAt(b.clientX, b.clientY);
    if (!media) return false;
    const r = media.getBoundingClientRect();
    const style = getComputedStyle(media);
    const layer = document.createElement('div');
    layer.id = 'ff-zoom';
    let copy, frame = 0;
    if (media.tagName === 'IMG') {
      copy = document.createElement('img');
      copy.src = media.currentSrc || media.src; // already loaded: shows at once
      copy.style.objectFit = style.objectFit;
      copy.style.objectPosition = style.objectPosition;
    } else {
      copy = document.createElement('canvas');
      const dpr = window.devicePixelRatio || 1;
      copy.width = Math.round(r.width * dpr);
      copy.height = Math.round(r.height * dpr);
      const fit = style.objectFit === 'contain' ? 'contain' : 'cover';
      const draw = () => { drawVideoFrame(media, copy, fit); frame = requestAnimationFrame(draw); };
      draw();
    }
    Object.assign(copy.style, {
      left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
      borderRadius: style.borderRadius,
    });
    layer.appendChild(copy);
    document.body.appendChild(layer);
    zoom = { layer, copy, r, d0: touchDistance(a, b) || 1, mx0: mx, my0: my, frame: () => frame };
    return true;
  }

  function moveZoom(a, b) {
    const { copy, layer, r, d0, mx0, my0 } = zoom;
    const s = Math.min(ZOOM_MAX, Math.max(1, touchDistance(a, b) / d0));
    const mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
    // Keep the spot you pinched under your fingers as they move.
    const tx = mx - r.left - s * (mx0 - r.left);
    const ty = my - r.top - s * (my0 - r.top);
    copy.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    layer.style.backgroundColor = `rgba(0, 0, 0, ${Math.min(0.75, (s - 1) * 0.75)})`;
  }

  function endZoom() {
    const { layer, copy, frame } = zoom;
    zoom = null;
    zoomEndedAt = Date.now();
    layer.classList.add('ff-zoom-out');
    copy.style.transform = '';
    layer.style.backgroundColor = '';
    setTimeout(() => { cancelAnimationFrame(frame()); layer.remove(); }, 230);
  }

  // On window, capturing: runs before Instagram's handlers and ours on
  // document, so during a pinch nothing else sees the finger movement
  // (no carousel swipe, no story swipe-down, no page zoom).
  addEventListener('touchstart', (e) => {
    if (zoom || e.touches.length !== 2) return;
    if (startZoom(e.touches[0], e.touches[1])) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, { capture: true, passive: false });
  addEventListener('touchmove', (e) => {
    if (!zoom) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.touches.length >= 2) moveZoom(e.touches[0], e.touches[1]);
  }, { capture: true, passive: false });
  for (const type of ['touchend', 'touchcancel']) {
    addEventListener(type, (e) => {
      if (zoom && e.touches.length < 2) endZoom();
    }, { capture: true, passive: true });
  }
  addEventListener('pointermove', (e) => {
    if (zoom && e.pointerType === 'touch') e.stopPropagation();
  }, true);
  // iOS's own pinch gesture events: no page zoom while pinching media.
  for (const type of ['gesturestart', 'gesturechange']) {
    addEventListener(type, (e) => { if (zoom) e.preventDefault(); }, { capture: true, passive: false });
  }
  // No tap/click on what's underneath right after a pinch.
  addEventListener('click', (e) => {
    if (!zoomBusy()) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // ---- 11. Match the phone's top and bottom bars to the page ---------------
  // The strips behind the status bar and the home indicator are drawn by the
  // app, not the page. Tell the app the colour at the page's top and bottom
  // edges (Instagram's dark grey, a story's black…) so they blend in. Only a
  // colour that suits light/dark mode is used, so the clock and battery
  // icons stay readable; otherwise the app keeps its default.
  function edgeColor(y) {
    for (const el of document.elementsFromPoint(window.innerWidth / 2, y)) {
      if (el.closest('#ff-zoom, #ff-cover')) continue;
      const m = /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(getComputedStyle(el).backgroundColor);
      if (!m) continue;
      if (m[4] !== undefined && +m[4] < 0.95) continue; // see-through: look further down
      return [+m[1], +m[2], +m[3]].map(Math.round);
    }
    return null;
  }

  let lastBars = '';
  function reportBarColors() {
    const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ffBars;
    if (!handler || !document.body) return;
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const suits = (c) => c && (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 128) === dark;
    const top = edgeColor(1), bottom = edgeColor(window.innerHeight - 1);
    const msg = JSON.stringify({ top: suits(top) ? top : null, bottom: suits(bottom) ? bottom : null });
    if (msg === lastBars) return;
    lastBars = msg;
    handler.postMessage(msg);
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', reportBarColors);

  // ---- 12. Feel like an app, not a website -----------------------------------
  // The app draws native screen transitions over the page (see
  // ScreenTransitions.swift); this side says when a screen change starts and
  // when the new screen has drawn. Plus: haptics, pressed states on buttons,
  // the Home tab behaving like the app's, and refreshing the feed in place.
  const native = (name, body) => {
    const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers[name];
    if (h) try { h.postMessage(body); } catch (_) {}
  };
  const haptic = (kind) => native('ffHaptic', kind);

  // The fixed bar along the bottom edge holding the tab links, if any.
  function bottomBarOf(el) {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      if (getComputedStyle(n).position !== 'fixed') continue;
      const r = n.getBoundingClientRect();
      return r.height < 120 && r.bottom >= innerHeight - 4 ? n : null;
    }
    return null;
  }
  function pageColor() {
    for (const el of [document.body, document.documentElement]) {
      const m = el && /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(getComputedStyle(el).backgroundColor);
      if (m && (m[4] === undefined || +m[4] > 0.9)) return [+m[1], +m[2], +m[3]];
    }
    return matchMedia('(prefers-color-scheme: dark)').matches ? [0, 0, 0] : [255, 255, 255];
  }

  // What you last tapped, to tell a tab switch or a Back tap from other changes.
  let lastTap = { at: 0, tab: false, back: false };
  let edgeTouchAt = 0;
  addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (t && t.clientX < 24) edgeTouchAt = Date.now(); // iOS's swipe-back
  }, { capture: true, passive: true });

  // How many screens you've opened on top of the tab's first one.
  let depth = 0;
  // The tab this is the first screen of, or null.
  function tabRoot(path) {
    if (path === '/') return 'home';
    if (path === '/explore/') return 'search';
    if (path === '/direct/inbox/') return 'messages';
    return lastLinks.profile && path === lastLinks.profile ? 'profile' : null;
  }
  // The app followed your swipe from the edge and is showing the last screen.
  let swipedBackAt = 0;
  window.__ffSwipeBack = () => {
    swipedBackAt = Date.now();
    haptic('light');
    history.back();
    // Nowhere else to go, or the same screen again: just show it.
    setTimeout(() => {
      if (!swipedBackAt) return;
      swipedBackAt = 0;
      const id = ++navSeq;
      native('ffNav', JSON.stringify({ type: 'start', id, kind: 'swipe', bg: pageColor() }));
      native('ffNav', JSON.stringify({ type: 'ready', id }));
    }, 1500);
  };

  // Start loading what a link leads to while your finger is still on it (but
  // not when it's the start of a scroll).
  const warmed = new Map();
  let warmTimer = 0;
  function warm(link) {
    const url = new URL(link.href, location.origin);
    const path = url.pathname;
    if (url.origin !== location.origin || path === location.pathname || path === '/' || /^\/(stories|reels|explore)\//.test(path)) return;
    if (Date.now() - (warmed.get(path) || 0) < 60000) return;
    const r = findRouter();
    if (!r || typeof r.prefetchRouteQueries !== 'function') return;
    warmed.set(path, Date.now());
    try { r.prefetchRouteQueries(path + url.search); } catch (_) {}
  }
  addEventListener('touchstart', (e) => {
    clearTimeout(warmTimer);
    const link = e.touches.length === 1 && e.target instanceof Element && e.target.closest('a[href]');
    if (link) warmTimer = setTimeout(() => warm(link), 45);
  }, { capture: true, passive: true });
  addEventListener('touchmove', () => clearTimeout(warmTimer), { capture: true, passive: true });

  let navSeq = 0;
  // Instagram sometimes leaves a profile you open scrolled as far as the
  // screen you came from. Hold it at the top until it settles or you touch it.
  function startAtTop(path) {
    const from = document.querySelector('main')?.firstElementChild;
    const t0 = Date.now();
    let drawnAt = 0;
    let stop = false;
    const touched = () => { stop = true; };
    const step = () => {
      if (!drawnAt && pageProfileTabs() && document.querySelector('main')?.firstElementChild !== from) {
        drawnAt = Date.now();
        // From here on, a touch is on the new screen.
        addEventListener('touchstart', touched, { capture: true, passive: true });
      }
      if (stop || location.pathname !== path || Date.now() - t0 > 6000 || (drawnAt && Date.now() - drawnAt > 800)) {
        return removeEventListener('touchstart', touched, true);
      }
      if (drawnAt && scrollY > 0) window.scrollTo(0, 0);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // While a new screen is being put up, the page has enough to do: our own
  // looking around waits until it's there.
  let movingUntil = 0;
  const moving = () => Date.now() < movingUntil;
  function screenChange(from, kind) {
    const to = location.pathname;
    if (to === from) return; // same screen (e.g. only the query changed)
    // The story viewer has its own presentation.
    if (from.startsWith('/stories/') || to.startsWith('/stories/')) return;
    if (profileOf(from) && profileOf(from) === profileOf(to)) return; // another tab of the same profile
    const recentTap = Date.now() - lastTap.at < 1000;
    if (kind === 'push' && recentTap && lastTap.tab) kind = 'tab';
    // Some of Instagram's Back buttons open the previous page as a new one
    // instead of going back in history. It's still Back to whoever tapped it.
    if (kind === 'push' && recentTap && lastTap.back) kind = 'pop';
    // Back by iOS's edge swipe: it animated already. A Back tap near the
    // edge is still a tap (it comes with a click).
    const ours = kind === 'pop' && Date.now() - swipedBackAt < 2000;
    if (ours || (kind === 'pop' && !recentTap && Date.now() - edgeTouchAt < 2000)) kind = 'swipe';
    swipedBackAt = 0;
    depth = kind === 'tab' ? 0 : Math.max(0, depth + (kind === 'push' ? 1 : -1));
    const id = ++navSeq;
    native('ffNav', JSON.stringify({
      type: 'start', id, kind, bg: pageColor(),
      from: scrollY < 4 ? tabRoot(from) : null, to: kind === 'tab' ? tabRoot(to) : null,
    }));
    if (kind === 'push' && profileOf(to)) startAtTop(to);
    if (ours || kind !== 'swipe') { movingUntil = Date.now() + 3600; whenScreenDrawn(id); }
    else nativeBarsSoon();
  }

  // Instagram keeps the old screen up until the new one is ready, then
  // replaces <main> (or its contents). Report once that's on screen.
  function whenScreenDrawn(id) {
    const main0 = document.querySelector('main');
    const first0 = main0 && main0.firstElementChild;
    const t0 = performance.now();
    let bigAdd = false;
    // Some screens are only covered by the next one, not replaced (the list of
    // chats, under a chat). Going back adds nothing to the page: what was in
    // the middle of the screen goes, and something else is there.
    const middle = () => document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    const middle0 = middle();
    const uncoveredOld = () => {
      if (!middle0 || (middle0.isConnected && middle0.getClientRects().length)) return false;
      const now = middle();
      if (!now || now === document.body || now === document.documentElement) return false;
      const m = document.querySelector('main'); // (chats have none)
      return !m || (now !== m && m.contains(now));
    };
    const root = main0 || document.body;
    const mo = new MutationObserver((records) => {
      for (const rec of records) for (const n of rec.addedNodes) {
        if (n.nodeType === 1 && n.getBoundingClientRect().height > 150) { bigAdd = true; return; }
      }
    });
    if (root) mo.observe(root, { childList: true, subtree: true });
    const done = () => {
      mo.disconnect();
      movingUntil = 0;
      scan(); // hide what shouldn't be seen before it's shown
      reportNativeBars();
      // Two frames: the new screen has been painted before the cover lifts.
      requestAnimationFrame(() => requestAnimationFrame(() => native('ffNav', JSON.stringify({ type: 'ready', id }))));
    };
    // On the feed, our own parts (stories, tabs, Friends) belong to it.
    const complete = () => {
      if (!onFollowingFeed()) return true;
      if (!document.querySelector('main article:not(.ff-post)')) return false;
      updateFriends();
      updateTray();
      return !!document.getElementById('ff-tabbar') && (!storyTray || !storyTray.length || !!document.getElementById('ff-stories'));
    };
    const check = () => {
      if (id !== navSeq) return mo.disconnect();
      const m = document.querySelector('main');
      if (restoringScroll && performance.now() - t0 < 2500) return requestAnimationFrame(check);
      if (m !== main0 || (m && m.firstElementChild !== first0) || bigAdd || uncoveredOld() || performance.now() - t0 > 3500) {
        if (performance.now() - t0 > 2500 || complete()) return done();
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }

  // Tell the app when the page's layout is first up, so its launch cover
  // can lift (and again after any full reload).
  (function reportLoaded() {
    const t0 = Date.now();
    const check = () => {
      // The page's layout is up (header, and its loading placeholders):
      // that's what an app shows while it loads, too.
      const main = document.querySelector('main');
      const ready = !!(main && main.getBoundingClientRect().height > 200);
      if (ready || Date.now() - t0 > 8000) {
        requestAnimationFrame(() => requestAnimationFrame(() => native('ffLoaded', '1')));
        return;
      }
      setTimeout(check, 100);
    };
    check();
  })();

  // Pull to refresh on the feed: Instagram's own in-page refresh, as when
  // you tap its "new posts" pill. Resolves once the new feed is up.
  window.__ffRefresh = async () => {
    if (!onFollowingFeed()) return false;
    // On Friends, refresh our list; Instagram's hidden feed is asleep. If that
    // fails, returning false reloads the page.
    if (currentTab() === 'friends') {
      if (friendsFeed.error) return false;
      storyTray = null;
      return checkNewestPosts({ force: true });
    }
    const r = findRouter();
    if (!r) return false;
    const old = document.querySelector('main article:not(.ff-post)');
    try { r.go(HOME, { replace: true, passthroughProps: { refreshFeed: true } }); } catch (_) { return false; }
    storyTray = null; // fetch the stories row again too
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      const first = document.querySelector('main article:not(.ff-post)');
      if (first && first !== old && first.isConnected) break;
    }
    return true;
  };

  // Taps on the tab bar: haptic tick; tapping the tab you're on scrolls to
  // the top (then refreshes, on the feed), like the app. Home goes straight
  // to the Following feed instead of via Instagram's For You feed.
  addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const link = target.closest('a[href]');
    const tab = !!(link && bottomBarOf(link));
    const control = target.closest('a, button, [role="button"]');
    const back = !tab && !!(control && control.querySelector('svg[aria-label="Back"]'));
    lastTap = { at: Date.now(), tab, back };
    const like = target.closest('[role="button"], button');
    if (like && like.querySelector('svg[aria-label="Like"]')) haptic('light');
    if (!tab) return;
    haptic('selection');
    const href = link.getAttribute('href');
    const path = new URL(href, location.origin).pathname;
    const isHome = path === '/';
    if (isHome ? onFollowingFeed() : path === location.pathname) {
      e.preventDefault();
      e.stopPropagation();
      if (scrollY > 10) window.scrollTo({ top: 0, behavior: 'smooth' });
      else if (isHome) window.__ffRefresh();
      return;
    }
    if (isHome) {
      e.preventDefault();
      e.stopPropagation();
      navigate(HOME, { replace: false });
    }
  }, true);

  // ---- 13. Apple's tab bar and Following / Friends switch ---------------------
  // Drawn by the app (NativeBars.swift) over the page's own, which stay there
  // unseen. We tell it what to show; it calls __ffOpenTab and __ffShowFeed.
  const TAB_ORDER = ['home', 'search', 'messages', 'profile'];
  function tabKind(a) {
    const path = new URL(a.href, location.origin).pathname;
    if (path === '/') return 'home';
    if (path === '/explore/' || path.startsWith('/explore/search')) return 'search';
    if (path.startsWith('/direct/')) return 'messages';
    if (/^\/[\w.]+\/$/.test(path) && a.querySelector('img')) return 'profile';
    return null;
  }
  // Instagram's bar and its links: { bar, links: { home, search… } }, or null
  // if it isn't there or isn't what we expect.
  function pageTabs() {
    for (const a of document.querySelectorAll('a[href="/explore/"], a[href^="/direct/inbox"]')) {
      const bar = bottomBarOf(a);
      if (!bar) continue;
      const links = {};
      for (const link of bar.querySelectorAll('a[href]')) {
        const kind = link.getBoundingClientRect().width > 0 && tabKind(link);
        if (kind && !links[kind]) links[kind] = link;
      }
      if (TAB_ORDER.every((k) => links[k])) return { bar, links };
    }
    return null;
  }
  // Is `el` what you'd touch at its middle, or is something (a sheet) over it?
  function uncovered(el) {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !hit || el.contains(hit) || hit.contains(el);
  }
  // Bottom edge of the header that stays at the top of the screen.
  function headerBottom() {
    for (let el = document.elementFromPoint(innerWidth / 2, 4); el && el !== document.body; el = el.parentElement) {
      if (!/fixed|sticky/.test(getComputedStyle(el).position)) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 160) return Math.max(0, r.bottom);
    }
    return 0;
  }

  function markNative(name, el) {
    for (const old of document.querySelectorAll(`[data-ff-native="${name}"]`)) if (old !== el) old.removeAttribute('data-ff-native');
    if (el && !el.hasAttribute('data-ff-native')) el.setAttribute('data-ff-native', name);
  }

  // The inbox is a tab, but Instagram shows no bar there. We keep ours, with
  // the links as last seen. (Not in chats: those have the message box there.)
  const INBOX = /^\/direct\/(inbox|general|requests)\/?$/;
  function markInboxList(on) {
    const old = document.querySelector('[data-ff-inbox-list]');
    if (!on) return old && old.removeAttribute('data-ff-inbox-list');
    if (old) return;
    for (let el = document.elementFromPoint(innerWidth / 2, innerHeight - 110); el && el !== document.body; el = el.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el.setAttribute('data-ff-inbox-list', '');
    }
  }
  const dialogOpen = () => [...document.querySelectorAll('[role="dialog"]')].some((d) => d.getBoundingClientRect().height > 0);

  // The row of icons on a profile, by the last part of their links. One we
  // don't know, and the row stays Instagram's.
  const PROFILE_TABS = {
    posts: ['Posts', 'squareshape.split.3x3'], reels: ['Reels', 'play.rectangle'], saved: ['Saved', 'bookmark'],
    reposts: ['Reposts', 'arrow.2.squarepath'], tagged: ['Tagged', 'person.crop.square'],
  };
  function pageProfileTabs() {
    if (!/^\/[\w.]+\/(\w+\/)?$/.test(location.pathname)) return null;
    const list = [...document.querySelectorAll('[role="tablist"]')].find((l) => l.getBoundingClientRect().width > 0 && l.querySelector('a[href]'));
    if (!list) return null;
    const links = [...list.querySelectorAll('a[href]')];
    const kinds = links.map((a) => new URL(a.href).pathname.split('/')[2] || 'posts');
    const selected = links.findIndex((a) => a.getAttribute('aria-selected') === 'true');
    const r = list.getBoundingClientRect();
    if (links.length < 2 || selected < 0 || kinds.some((k) => !Object.hasOwn(PROFILE_TABS, k))) return null;
    const onScreen = r.top > headerBottom() && r.bottom < innerHeight - 90;
    if (onScreen && !uncovered(list)) return null;
    return { list, links, kinds, selected, r };
  }
  // Whose profile this is, if it's one of a profile's tabs: '/name/' or ''.
  function profileOf(path) {
    const [, name, kind, rest] = /^\/([\w.]+)\/(?:(\w+)\/)?(.*)$/.exec(path) || [];
    return name && !rest && (!kind || (kind !== 'posts' && Object.hasOwn(PROFILE_TABS, kind))) ? `/${name}/` : '';
  }
  // Switching tabs only changes the grid. It takes the current tab's place in
  // the history, so Back leaves the profile instead of going through the tabs.
  window.__ffProfileTab = (index) => {
    haptic('selection');
    const link = pageProfileTabs()?.links[index];
    if (!link) return;
    // Keep the page long enough to stay scrolled where it is while the new
    // grid loads, or if it's short.
    document.documentElement.style.setProperty('--ff-profile-hold', `${Math.ceil(scrollY + innerHeight)}px`);
    document.documentElement.setAttribute('data-ff-profile-hold', profileOf(location.pathname));
    try { findRouter().go(link.getAttribute('href'), { replace: true }); } catch (_) { link.click(); }
    nativeBarsSoon();
  };
  // Instagram opens a profile at the top when you go back to it. Go back to
  // where you were, as far down as there are posts; reaching the last of them
  // makes Instagram load more, so follow along until we're there.
  let restoringScroll = false; // the app keeps its picture of the old screen up meanwhile
  const scrollByEntry = new Map(); // Instagram's key for a history entry -> scrollY
  function rememberScroll() {
    const key = history.state && history.state.key;
    if (key && profileOf(location.pathname)) scrollByEntry.set(key, scrollY);
  }
  let restoreSeq = 0;
  function restoreProfileScroll() {
    const path = location.pathname;
    const y = profileOf(path) ? scrollByEntry.get(history.state && history.state.key) : null;
    if (typeof y !== 'number') return; // (the top counts too: the last screen's scroll carries over)
    const until = Date.now() + 6000;
    let stop = false;
    restoringScroll = true;
    const id = ++restoreSeq;
    const touched = () => { stop = true; };
    addEventListener('touchstart', touched, { capture: true, passive: true, once: true });
    const step = () => {
      if (stop || Date.now() > until || location.pathname !== path || id !== restoreSeq) {
        if (id === restoreSeq) restoringScroll = false;
        return removeEventListener('touchstart', touched, true);
      }
      // Not before the profile itself is back: until then this is still the
      // screen you're leaving.
      if (pageProfileTabs()) {
        const reach = Math.min(y, document.documentElement.scrollHeight - innerHeight);
        if (Math.abs(scrollY - reach) > 1) window.scrollTo(0, reach);
        if (reach >= y) stop = true;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // Load the other tabs' first posts once you've been on a profile a moment,
  // so they're there when you switch. Again after a while, in case they expire.
  const profilePreloads = new Map();
  let profileSeen = { of: '', at: 0 };
  function preloadProfileTabs(tabs) {
    const of = tabs ? profileOf(location.pathname) : '';
    if (of !== profileSeen.of) profileSeen = { of, at: Date.now() };
    if (!of || document.hidden || Date.now() - profileSeen.at < 1500 || Date.now() - (profilePreloads.get(of) || 0) < 5 * 60000) return;
    const r = findRouter();
    if (!r || typeof r.prefetchRouteQueries !== 'function') return;
    profilePreloads.set(of, Date.now());
    tabs.links.filter((_, i) => i !== tabs.selected).forEach((link, i) => setTimeout(() => {
      if (profileOf(location.pathname) !== of) return;
      try { r.prefetchRouteQueries(link.getAttribute('href')); } catch (_) {}
    }, i * 300));
  }

  // The comments screen: the bar would sit on the box you write in.
  function markComments() {
    const root = document.documentElement;
    const form = /\/comments\/$/.test(location.pathname) && document.querySelector('main form textarea');
    if (!form) {
      if (root.hasAttribute('data-ff-comments')) {
        root.removeAttribute('data-ff-comments');
        root.style.removeProperty('--ff-comments-screen');
        for (const name of ['data-ff-no-bar', 'data-ff-comments-page', 'data-ff-no-gap']) for (const el of document.querySelectorAll(`[${name}]`)) el.removeAttribute(name);
      }
      return false;
    }
    if (!root.hasAttribute('data-ff-comments') || !document.querySelector('[data-ff-comments-page]')) {
      const tabs = pageTabs();
      const main = form.closest('main');
      const top = main.getBoundingClientRect().top;
      // The column that fills the screen down to where the bar was.
      const column = [];
      for (let el = form; el !== main; el = el.parentElement) {
        const q = el.getBoundingClientRect();
        if (Math.abs(q.top - top) < 2 && q.height > innerHeight * 0.6) column.push(el);
      }
      if (!tabs || !column.length) return false; // not as expected: leave it all alone
      tabs.bar.setAttribute('data-ff-no-bar', '');
      for (const el of column) el.setAttribute('data-ff-comments-page', '');
      // Instagram leaves room below the page for its bar; the keyboard would
      // push that up along with the box.
      for (let el = main.parentElement; el && el !== document.body; el = el.parentElement) {
        const gap = parseFloat(getComputedStyle(el).marginBottom);
        if (gap > 0 && gap < 100) el.setAttribute('data-ff-no-gap', '');
      }
      root.setAttribute('data-ff-comments', '');
    }
    return true;
  }

  let lastTabs = [];
  let lastLinks = {};
  let hadTabs = false;
  let lastSelected = null;
  let lastNativeBars = '';
  function reportNativeBars() {
    reportNativeHeader();
    if (!window.webkit?.messageHandlers?.ffNativeBars || !document.body) return;
    // A text box taken off the page while focused doesn't say it lost focus.
    if (!document.activeElement?.matches(TEXT_INPUT)) document.documentElement.removeAttribute('data-ff-typing');
    const typing = document.documentElement.hasAttribute('data-ff-typing');
    const zooming = !!document.getElementById('ff-zoom');
    const inStory = location.pathname.startsWith('/stories/');

    const inComments = markComments();
    const found = inStory || inComments ? null : pageTabs();
    if (found) {
      const here = location.pathname;
      const profile = new URL(found.links.profile.href).pathname;
      const at = here === '/' ? 0 : here.startsWith('/explore/') ? 1 : here.startsWith('/direct/') ? 2 : here === profile ? 3 : -1;
      if (at >= 0) lastSelected = at; // on a post or someone's profile: the tab you came from
      lastTabs = TAB_ORDER.map((kind) => ({
        kind,
        label: { home: 'Home', search: 'Search', messages: 'Messages', profile: 'Profile' }[kind],
        badge: kind === 'messages' ? (/\d+\+?/.exec(found.links[kind].textContent) || [null])[0] : null,
        image: kind === 'profile' ? found.links[kind].querySelector('img').src : null,
      }));
      for (const kind of TAB_ORDER) lastLinks[kind] = found.links[kind].getAttribute('href');
    }
    const inbox = !found && lastTabs.length > 0 && INBOX.test(location.pathname);
    if (inbox) lastSelected = TAB_ORDER.indexOf('messages');
    markInboxList(inbox);
    // While you type, the page's bar is taken away but the screen still has one.
    const inChat = location.pathname.startsWith('/direct/') && !INBOX.test(location.pathname);
    const tabs = found || inbox || (typing && hadTabs && !inStory && !inChat && !inComments) ? lastTabs : [];
    hadTabs = tabs.length > 0;

    let feedSwitch = null;
    const el = document.getElementById('ff-tabs');
    if (el && onFollowingFeed() && !zooming) {
      const r = el.getBoundingClientRect();
      const clipTop = headerBottom();
      const onScreen = r.top > clipTop && r.bottom < innerHeight - 90;
      if (r.width > 0 && (!onScreen || uncovered(el))) {
        feedSwitch = {
          x: r.left, y: Math.round(r.top + scrollY), width: r.width, height: r.height,
          clipTop: Math.round(clipTop), selected: currentTab() === 'friends' ? 1 : 0,
          items: [{ label: 'Following' }, { label: 'Friends' }],
        };
      }
    }

    const profile = zooming ? null : pageProfileTabs();
    preloadProfileTabs(profile);
    const held = document.documentElement.getAttribute('data-ff-profile-hold');
    if (held && held !== profileOf(location.pathname)) document.documentElement.removeAttribute('data-ff-profile-hold');
    let profileTabs = null;
    if (profile) {
      profileTabs = {
        x: 16, y: Math.round(profile.r.top + scrollY + (profile.r.height - 34) / 2), width: profile.r.width - 32, height: 34,
        clipTop: Math.round(headerBottom()), selected: profile.selected,
        items: profile.kinds.map((k) => ({ label: PROFILE_TABS[k][0], symbol: PROFILE_TABS[k][1] })),
      };
    }

    const tabsVisible = !typing && !zooming && (found ? uncovered(found.bar) : inbox && !dialogOpen());
    // Hide the page's versions only while Apple's are showing, so there's
    // never neither.
    markNative('tabs', tabsVisible && found ? found.bar : null);
    markNative('switch', feedSwitch ? el : null);
    markNative('profile', profile ? profile.list : null);

    const state = JSON.stringify({ tabs, selected: lastSelected, tabsVisible, feedSwitch, profileTabs,
      backSwipe: inStory ? 'web' : depth > 0 || !tabRoot(location.pathname) ? 'own' : 'none' });
    if (state === lastNativeBars) return;
    lastNativeBars = state;
    native('ffNativeBars', state);
  }
  let nativeBarsDue = false;
  function nativeBarsSoon() {
    if (nativeBarsDue) return;
    nativeBarsDue = true;
    setTimeout(() => { nativeBarsDue = false; if (!moving()) reportNativeBars(); }, 80);
  }
  for (const type of ['focusin', 'focusout', 'resize']) addEventListener(type, () => setTimeout(nativeBarsSoon, 110));
  setInterval(() => { if (!moving()) reportNativeBars(); }, 1000);

  window.__ffOpenTab = (kind) => {
    const found = pageTabs();
    if (found) return found.links[kind]?.click(); // on through the tap handler above
    // No links on this screen (the inbox): go there ourselves.
    haptic('selection');
    if (kind === 'messages' && INBOX.test(location.pathname)) return document.querySelector('[data-ff-inbox-list]')?.scrollTo({ top: 0, behavior: 'smooth' });
    if (!lastLinks[kind]) return;
    lastTap = { at: Date.now(), tab: true, back: false };
    navigate(kind === 'home' ? HOME : lastLinks[kind], { replace: false });
  };
  // ---- 14. Apple's search box and header buttons ------------------------------
  // Drawn by the app (NativeHeader.swift) over the page's own.
  const HEADER_ICONS = {
    Back: 'back', Create: 'create', 'New post': 'create', Notifications: 'notifications',
    Options: 'options', Settings: 'options', 'New message': 'compose', 'New Message': 'compose',
  };
  let headerButtons = {};
  // The header's icon buttons we have an Apple version of. Chats and stories
  // keep their own headers.
  function pageHeaderButtons() {
    const found = {};
    const p = location.pathname;
    if (p.startsWith('/stories/') || (p.startsWith('/direct/') && !INBOX.test(p))) return found;
    for (const svg of document.querySelectorAll('svg[aria-label]')) {
      const id = HEADER_ICONS[svg.getAttribute('aria-label')];
      if (!id || found[id] || svg.closest('article')) continue;
      const r = svg.getBoundingClientRect();
      if (!r.width || r.top < 0 || r.bottom > 60) continue;
      const button = svg.closest('a, button, [role="button"]');
      // On the feed, Back is the hidden arrow beside the title.
      if (!button || (id === 'back' && onFollowingFeed()) || !uncovered(svg)) continue;
      found[id] = { button, svg, r };
    }
    return found;
  }
  // A new-activity dot next to an icon: something small and red.
  function hasDot(button) {
    return [...button.querySelectorAll('div, span')].some((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 3 || r.width > 24 || r.height > 24) return false;
      const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?/.exec(getComputedStyle(el).backgroundColor);
      return !!m && +m[1] > 200 && +m[2] < 100 && +m[3] < 120 && m[4] !== '0';
    });
  }
  function pageSearchBox() {
    if (INBOX.test(location.pathname)) return inboxSearchBox();
    if (!SEARCH_ONLY.test(location.pathname)) return scrollingSearchBox();
    const input = document.querySelector('input[type="search"]');
    const box = input && (input.closest('label') || input);
    const r = box && box.getBoundingClientRect();
    if (!r || !r.width || r.top < 0 || r.top > 60 || !uncovered(box)) return null;
    const cancel = [...document.querySelectorAll('button, [role="button"]')].find((b) => {
      const c = b.getBoundingClientRect();
      return b.textContent.trim() === 'Cancel' && c.width > 0 && c.bottom < 70;
    });
    return { input, box, cancel, r };
  }

  function inboxSearchBox() {
    const input = [...document.querySelectorAll('input[name="searchInput"]')].find((i) => i.getBoundingClientRect().width > 0);
    const box = input && (input.closest('label') || input);
    const r = box && box.getBoundingClientRect();
    if (!r || r.top < 60 || r.top > 200 || !uncovered(box)) return null;
    // While searching, an arrow beside the box closes it.
    const arrow = [...document.querySelectorAll('svg[aria-label="Back"]')].find((s) => {
      const a = s.getBoundingClientRect();
      return a.width > 0 && a.top > r.top - 10 && a.bottom < r.bottom + 10;
    });
    return { input, box, cancel: arrow && arrow.closest('a, button, [role="button"]'), r };
  }
  function pageInboxTabs() {
    if (!INBOX.test(location.pathname)) return null;
    const list = document.querySelector('[role="tablist"]');
    const r = list && list.getBoundingClientRect();
    const tabs = list ? [...list.querySelectorAll('[role="tab"]')] : [];
    if (!r || !r.width || r.top > 120 || tabs.length < 2 || !uncovered(list)) return null;
    return { list, tabs, r };
  }

  // The name of the screen, in the bar fixed at the top. (Not where it's a
  // button, as on your own profile and in Messages.)
  function pageTitle() {
    if (onFollowingFeed() || /^\/(stories|direct)\//.test(location.pathname)) return null;
    for (const header of document.querySelectorAll('header')) {
      const r = header.getBoundingClientRect();
      if (getComputedStyle(header).position !== 'fixed' || r.top !== 0 || r.width < innerWidth - 2 || r.height < 30 || r.height > 60) continue;
      const el = [...header.querySelectorAll('h1, h2')].find((h) => h.getBoundingClientRect().width > 0 && h.innerText.trim());
      if (!el || el.closest('button, a, [role="button"]') || el.querySelector('button, a, [role="button"], input') || !uncovered(el)) return null;
      return { header, el, text: el.innerText.trim(), height: r.height };
    }
    return null;
  }
  // Search boxes that scroll with the page: in Settings and lists of people.
  function scrollingSearchBox() {
    const p = location.pathname;
    const input = /^\/[\w.]+\/(followers|following)\/$/.test(p) ? document.querySelector('main input[aria-label="Search input"]')
      : /^\/accounts\/settings\/$/.test(p) ? document.querySelector('main input[name="SearchBar"]') : null;
    if (!input) return null;
    let box = input;
    while (box.parentElement && box.parentElement.getBoundingClientRect().height < 50 && box.parentElement.tagName !== 'MAIN') box = box.parentElement;
    const r = box.getBoundingClientRect();
    if (!r.width || (r.top > 50 && !uncovered(input))) return null;
    return { input, box, cancel: null, r, scrolls: true };
  }

  let lastNativeHeader = '';
  function reportNativeHeader() {
    if (!window.webkit?.messageHandlers?.ffNativeHeader || !document.body) return;
    const zooming = !!document.getElementById('ff-zoom');
    headerButtons = zooming ? {} : pageHeaderButtons();
    const search = zooming ? null : pageSearchBox();
    const inboxTabs = zooming ? null : pageInboxTabs();

    const title = zooming ? null : pageTitle();
    for (const old of document.querySelectorAll('[data-ff-clear]')) if (!title || old !== title.header) old.removeAttribute('data-ff-clear');
    if (title && !title.header.hasAttribute('data-ff-clear')) title.header.setAttribute('data-ff-clear', '');

    const hidden = new Set(Object.values(headerButtons).map((b) => b.svg));
    if (inboxTabs) hidden.add(inboxTabs.list);
    if (title) hidden.add(title.el);
    if (search) { hidden.add(search.box); if (search.cancel) hidden.add(search.cancel); }
    for (const old of document.querySelectorAll('[data-ff-native="header"]')) if (!hidden.has(old)) old.removeAttribute('data-ff-native');
    for (const el of hidden) if (!el.hasAttribute('data-ff-native')) el.setAttribute('data-ff-native', 'header');

    const state = JSON.stringify({
      title: title && { text: title.text, height: Math.round(title.height), color: pageColor() },
      buttons: Object.entries(headerButtons).map(([id, { button, svg, r }]) => ({
        id, label: svg.getAttribute('aria-label'), dot: hasDot(button),
        x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
      })),
      search: search && {
        y: Math.round(search.r.top + (search.scrolls ? scrollY : 0)), height: search.r.height, text: search.input.value,
        scrolls: !!search.scrolls, active: !!search.cancel || (!!search.scrolls && !!search.input.value),
      },
      tabs: inboxTabs && {
        y: inboxTabs.r.top, height: inboxTabs.r.height, titles: inboxTabs.tabs.map((t) => t.textContent.trim()),
        selected: inboxTabs.tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true'),
      },
    });
    if (state === lastNativeHeader) return;
    lastNativeHeader = state;
    native('ffNativeHeader', state);
  }

  // Apple's menu at a button of ours: items are [title, what to do]. Returns
  // false where the app can't show one.
  let menuActions = [];
  let menuCancelled = null;
  function nativeMenu(button, items) {
    if (!window.webkit?.messageHandlers?.ffMenu) return false;
    menuCancelled = null;
    menuActions = items.map(([, action]) => action);
    const r = button.getBoundingClientRect();
    native('ffMenu', JSON.stringify({
      items: items.map(([title], i) => ({ id: String(i), title })),
      x: r.left + r.width / 2, y: r.top + r.height / 2,
    }));
    return true;
  }
  window.__ffMenuPick = (id) => { menuActions[+id]?.(); };
  // `shown` is false if the app couldn't show the menu at all.
  window.__ffMenuCancel = (shown) => { menuCancelled?.(shown); };

  // Instagram's own pop-ups that are nothing but a list of buttons (the "…"
  // menus) become Apple's too. Theirs stays open, unseen, and gets the choice.
  let pageMenu = null; // the one being stood in for: { dialog, key }
  let creatingUntil = 0; // our + menu is going through Instagram's
  let tapPoint = { x: 0, y: 0, at: 0 };
  addEventListener('pointerdown', (e) => { tapPoint = { x: e.clientX, y: e.clientY, at: Date.now() }; }, true);
  const squeezed = (text) => text.replace(/\s+/g, '');
  const menuTitle = (el) => el.innerText.trim();
  function menuItems(dialog) {
    if (!dialog.getBoundingClientRect().height || dialog.querySelector('input, textarea, img, video, [contenteditable], [role="dialog"]')) return null;
    const all = [...dialog.querySelectorAll('button, a[href], [role="button"]')];
    if (all.length > 14) return null;
    const items = all.filter((el) => menuTitle(el) && !all.some((o) => o !== el && o.contains(el)));
    const rest = items.reduce((text, el) => text.replace(squeezed(el.textContent), ''), squeezed(dialog.textContent));
    return items.length < 2 || rest || items.some((el) => /\n/.test(menuTitle(el))) ? null : items;
  }
  const isRed = (el) => [el, ...el.querySelectorAll('*')].some((e) => {
    const m = /rgba?\((\d+), (\d+), (\d+)/.exec(getComputedStyle(e).color);
    return !!m && +m[1] > 180 && +m[2] < 110 && +m[3] < 130;
  });
  // Something of Instagram's that Apple's can stand in for: { el, choices,
  // title, message, alert, close }, or null.
  function menuOf(dialog) {
    const items = menuItems(dialog);
    if (!items) return null;
    const cancel = items.find((el) => menuTitle(el) === 'Cancel');
    return {
      el: dialog, close: () => (cancel && cancel.isConnected ? cancel.click() : pressEscape(dialog)),
      choices: items.filter((el) => el !== cancel).map((el) => ({ el, title: menuTitle(el), danger: isRed(el) })),
    };
  }
  function pressEscape(el) {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
  }
  // A question with a couple of buttons ("Remove follower?").
  function alertOf(dialog) {
    if (!dialog.getBoundingClientRect().height || dialog.querySelector('input, textarea, video, [contenteditable], [role="dialog"]')) return null;
    const heading = dialog.querySelector('h1, h2, h3, [role="heading"]');
    const text = dialog.innerText;
    const buttons = [...dialog.querySelectorAll('button, [role="button"]')];
    if (!heading || text.length > 400 || buttons.length < 2 || buttons.length > 3 || dialog.querySelectorAll('img').length > 1) return null;
    if (buttons.some((b) => !menuTitle(b) || /\n/.test(menuTitle(b)) || menuTitle(b).length > 30 || b.contains(heading))) return null;
    if ([...dialog.querySelectorAll('a[href]')].some((a) => a.innerText.trim())) return null;
    const backsOut = (b) => /^(cancel|not now|keep|go back|no\b)/i.test(menuTitle(b));
    // One way out, so it's clear which button that is.
    if (buttons.filter(backsOut).length !== 1) return null;
    const title = heading.innerText.trim();
    const message = text.split('\n').map((l) => l.trim()).filter((l) => l && l !== title && !buttons.some((b) => menuTitle(b) === l)).join('\n');
    return {
      el: dialog, alert: true, title, message: message || null, close: () => buttons.find(backsOut).click(),
      choices: buttons.map((el) => ({
        el, title: menuTitle(el), cancel: backsOut(el),
        danger: !backsOut(el) && (isRed(el) || /^(remove|delete|discard|unfollow|block|log out|leave)/i.test(menuTitle(el))),
      })),
    };
  }
  // The list of your accounts, from your name at the top of your profile.
  function switcherOf() {
    const heading = [...document.querySelectorAll('[role="presentation"] h1')].find((h) => h.textContent.trim() === 'Switch accounts');
    const sheet = heading && heading.closest('[role="presentation"]');
    if (!sheet) return null;
    const choices = [];
    for (const img of sheet.querySelectorAll('img')) {
      const name = /^([\w.]+)'s profile picture$/.exec(img.alt || '');
      if (!name) return null;
      let row = img;
      while (row.parentElement && row.parentElement.querySelectorAll('img').length === 1 && !row.parentElement.contains(heading)) row = row.parentElement;
      const here = !!sheet.querySelector('input[type="checkbox"]') && !!row.querySelector('input[aria-checked="true"], input[checked]');
      const button = row.matches('button, [role="button"]') ? row : row.querySelector('button, [role="button"]') || img.closest('button, [role="button"]');
      if (!here && !button) return null; // can't tell how to switch to it
      choices.push({ el: here ? row : button, title: here ? `✓ ${name[1]}` : name[1], disabled: here });
    }
    for (const el of sheet.querySelectorAll('[role="button"], button')) {
      if (choices.some((c) => c.el === el || c.el.contains(el) || el.contains(c.el)) || !menuTitle(el)) continue;
      choices.push({ el, title: menuTitle(el) });
    }
    return choices.length < 2 ? null : {
      el: sheet, title: 'Switch accounts', choices,
      close: () => { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) sheet.dispatchEvent(new MouseEvent(t, { bubbles: true, clientX: innerWidth / 2, clientY: 100 })); },
    };
  }
  function checkPageMenu() {
    let found = null;
    // Chats keep their own menus.
    if (window.webkit?.messageHandlers?.ffMenu && !location.pathname.startsWith('/direct/')) {
      for (const d of document.querySelectorAll('[role="dialog"]')) if ((found = menuOf(d) || alertOf(d))) break;
      found = found || switcherOf();
    }
    if (!found) {
      if (pageMenu) { pageMenu = null; markNative('menu', null); }
      return;
    }
    const { el: dialog, choices, close } = found;
    const key = [found.title || '', ...choices.map((c) => c.title)].join('\n');
    if (pageMenu && pageMenu.dialog === dialog && pageMenu.key === key) return;
    const menu = pageMenu = { dialog, key };
    markNative('menu', dialog);
    if (Date.now() < creatingUntil) return;

    // If it's still there a while after a choice, let it be seen.
    const showIfStuck = () => setTimeout(() => { if (pageMenu === menu) markNative('menu', null); }, 1200);
    const leave = () => { close(); showIfStuck(); };
    const texts = choices.map((c) => c.el.innerText);
    menuActions = choices.map(({ el, title, disabled }, i) => () => {
      if (disabled) return leave();
      const post = title === 'Copy link' && choices.find((c) => /^\/[\w./]*(p|reel)\/[\w-]+/.test(c.el.getAttribute('href') || ''));
      if (post) { // Instagram's own can't reach the clipboard from here
        copyLink(new URL(post.el.getAttribute('href'), location.origin).href);
        return leave();
      }
      const go = () => {
        if (el.isConnected && el.innerText === texts[i]) el.click();
        showIfStuck();
      };
      if (title !== 'Unfollow' || found.alert) return go();
      // One stray tap shouldn't unfollow. (After the menu has gone away: the
      // app shows one at a time.)
      setTimeout(() => { if (confirm('Unfollow this account?')) go(); else leave(); }, 700);
    });
    menuCancelled = (shown) => {
      if (pageMenu !== menu) return;
      if (!shown) return markNative('menu', null);
      leave();
    };
    const r = dialog.getBoundingClientRect();
    const tapped = Date.now() - tapPoint.at < 5000;
    native('ffMenu', JSON.stringify({
      items: choices.map(({ title, danger, cancel, disabled }, i) => ({ id: String(i), title, danger, cancel, disabled })),
      title: found.title, message: found.message, alert: found.alert,
      x: tapped ? tapPoint.x : r.left + r.width / 2, y: tapped ? tapPoint.y : r.top,
    }));
  }

  // ---- 15. Long press on a post -----------------------------------------------
  // Apple's preview and menu (NativePress.swift). The app has to know what
  // you're pressing before the press is a long one, so say so on every touch.
  let pressItems = [];
  let pressReported = false;
  let pressHoldsClick = 0; // ignore taps until then
  const postCode = (href) => (/\/(?:p|reel)\/([\w-]+)/.exec(href || '') || [])[1];
  function pressTarget(target, x, y) {
    if (/^\/(direct|stories)\//.test(location.pathname) || document.getElementById('ff-zoom') || dialogOpen()) return null;
    const share = (code) => [
      ['Copy Link', 'link', () => copyLink(`https://www.instagram.com/p/${code}/`)],
      ['Share…', 'square.and.arrow.up', async () => { try { await navigator.share({ url: `https://www.instagram.com/p/${code}/` }); } catch (_) {} }],
    ];
    const tile = target.closest('main a[href]');
    if (tile && postCode(tile.getAttribute('href')) && !tile.closest('article') && tile.querySelector('img')) {
      const r = tile.getBoundingClientRect();
      if (r.width < 90 || r.height < 90) return null;
      return { r, radius: 6, items: [['View Post', 'rectangle.portrait', () => tile.click()], ...share(postCode(tile.getAttribute('href')))] };
    }
    const article = target.closest('article');
    if (!article || target.closest('textarea, input, button:not(:has(img)):not(:has(video))')) return null;
    const media = [...article.querySelectorAll('img, video')].find((m) => {
      const r = m.getBoundingClientRect();
      return r.width > innerWidth * 0.5 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    });
    if (!media) return null;
    const m = media.getBoundingClientRect();
    const r = { left: Math.max(0, m.left), top: m.top, height: m.height };
    r.width = Math.min(innerWidth, m.right) - r.left;
    if (article.__pressMenu) return { r, radius: 12, items: article.__pressMenu() };
    const link = [...article.querySelectorAll('a[href]')].find((a) => postCode(a.getAttribute('href')));
    const code = postCode(location.pathname) || postCode(link && link.getAttribute('href'));
    if (!code) return null;
    const saveIcon = [...article.querySelectorAll('svg[aria-label="Save"], svg[aria-label="Remove"]')].pop();
    const save = saveIcon && saveIcon.closest('button, [role="button"]');
    const saved = save && saveIcon.getAttribute('aria-label') === 'Remove';
    return { r, radius: 12, items: [
      ...(postCode(location.pathname) ? [] : [['View Post', 'rectangle.portrait', () => openPost(code)]]),
      ...(save ? [[saved ? 'Remove from Saved' : 'Save', saved ? 'bookmark.slash' : 'bookmark', () => save.click()]] : []),
      ...share(code),
    ] };
  }
  addEventListener('touchstart', (e) => {
    if (!window.webkit?.messageHandlers?.ffPress) return;
    const t = e.touches[0];
    const found = e.touches.length === 1 && e.target instanceof Element ? pressTarget(e.target, t.clientX, t.clientY) : null;
    if (!found && !pressReported) return;
    pressReported = !!found;
    if (!found) return native('ffPress', '');
    pressItems = found.items;
    const { left, top, width, height } = found.r;
    native('ffPress', JSON.stringify({
      x: left, y: top, width, height, radius: found.radius, items: pressItems.map(([title, symbol]) => ({ title, symbol })),
    }));
  }, { capture: true, passive: true });
  window.__ffPressBegan = () => { pressHoldsClick = Infinity; };
  window.__ffPressEnded = () => { pressHoldsClick = Date.now() + 350; };
  window.__ffPressPick = (index) => {
    pressHoldsClick = 0;
    pressItems[index]?.[2]();
  };
  addEventListener('touchstart', () => { pressHoldsClick = 0; }, { capture: true, passive: true });
  addEventListener('click', (e) => {
    if (!e.isTrusted || Date.now() > pressHoldsClick) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  // Picked from Apple's + menu: pick the same in Instagram's, once the app has
  // opened that. Must click right away, not after waiting: the photo picker
  // only opens straight from a tap. Returns whether it was there.
  window.__ffCreate = (name, last) => {
    const label = [...document.querySelectorAll('span, div')].find((el) => {
      if (el.childElementCount || el.textContent.trim() !== name || el.closest(OWN_UI)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.top < 200;
    });
    const item = label && label.closest('a, button, [role="button"], [role="menuitem"]');
    if (item) item.click();
    else if (last) { creatingUntil = 0; markNative('menu', null); } // choose from Instagram's then
    return !!item;
  };

  window.__ffHeaderTap = (id) => {
    const found = headerButtons[id] && headerButtons[id].button.isConnected ? headerButtons[id] : pageHeaderButtons()[id];
    if (!found) return;
    haptic('light');
    // Really go back, where we know there's a screen to go back to: some of
    // Instagram's Back buttons open the previous page anew instead.
    if (id === 'back' && depth > 0) {
      lastTap = { at: Date.now(), tab: false, back: true };
      return history.back();
    }
    if (id === 'create') creatingUntil = Date.now() + 4000;
    found.button.click();
  };
  // While you type in Apple's box, the page's own mustn't take the keyboard.
  let appleTyping = false;
  const focusInput = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (...args) {
    if (appleTyping && this.name === 'searchInput') return;
    return focusInput.apply(this, args);
  };

  window.__ffInboxTab = (index) => {
    haptic('selection');
    pageInboxTabs()?.tabs[index]?.click();
    nativeBarsSoon();
  };
  window.__ffSearch = (action, text) => {
    const search = pageSearchBox();
    if (!search) return;
    const { input } = search;
    if (action === 'end') { appleTyping = false; return; }
    if (action === 'begin') appleTyping = true;
    if (action === 'begin' && input.name === 'searchInput') {
      // In Messages this swaps the box for a new one, which then takes focus
      // (see below); so only tell the page about it.
      input.dispatchEvent(new FocusEvent('focus'));
      input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      input.click();
    } else if (action === 'begin') {
      // Shows recent searches. Focus only on the page's side: the keyboard
      // belongs to Apple's box.
      input.focus({ preventScroll: true });
      input.click();
    } else if (action === 'text') {
      // The way React hears about typing.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (action === 'cancel') {
      appleTyping = false;
      if (search.cancel) { input.blur(); search.cancel.click(); }
      else {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.blur();
      }
    }
    nativeBarsSoon();
  };

  window.__ffShowFeed = (tab) => { if (tab !== currentTab()) setTab(tab); };

  // Pressed state on buttons and icons (not on big areas like photos), the
  // way native controls dim while your finger is on them.
  let pressed = null;
  let pressStart = null;
  function release() {
    const el = pressed;
    pressed = null;
    if (!el) return;
    el.style.transition = 'opacity 0.2s';
    el.removeAttribute('data-ff-pressed');
    setTimeout(() => { el.style.transition = ''; }, 250);
  }
  addEventListener('touchstart', (e) => {
    release();
    const t = e.touches[0];
    if (!t || e.touches.length !== 1 || !(e.target instanceof Element)) return;
    const el = e.target.closest('a, button, [role="button"]');
    if (!el || el.closest('#ff-zoom')) return;
    const r = el.getBoundingClientRect();
    if (r.width > 160 || r.height > 90) return;
    pressStart = [t.clientX, t.clientY];
    pressed = el;
    el.setAttribute('data-ff-pressed', '');
  }, { capture: true, passive: true });
  addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (pressed && t && Math.hypot(t.clientX - pressStart[0], t.clientY - pressStart[1]) > 10) release();
  }, { capture: true, passive: true });
  addEventListener('touchend', () => setTimeout(release, 60), { capture: true, passive: true });
  addEventListener('touchcancel', release, { capture: true, passive: true });

  // Load the code for the other tabs ahead of time, so the first visit to
  // each doesn't wait on it.
  setTimeout(function preloadTabs() {
    const r = findRouter();
    if (!r || typeof r.prefetchRouteDefinition !== 'function') return;
    for (const a of document.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (href === '/' || !bottomBarOf(a)) continue;
      try { r.prefetchRouteDefinition(href); } catch (_) {}
    }
  }, 4000);

  let pending = false;
  function scheduleScan() {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      lockReelViewers();
      if (moving()) return; // again once the screen is up
      reportBarColors();
      updateFriends();
      updateTray();
      scan();
    }, 250);
  }

  // Changes we make ourselves (stories row, tabs, friends' posts, zoom layer,
  // cover) must not trigger another round of checks.
  const OWN_UI = '#ff-stories, #ff-tabbar, #ff-friends-view, #ff-zoom, #ff-cover';
  function isOwnNode(n) {
    const el = n && (n.nodeType === 1 ? n : n.parentElement);
    return !!(el && el.closest(OWN_UI));
  }
  function onlyOwnChanges(mutations) {
    return mutations.every((m) => isOwnNode(m.target) ||
      (m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every(isOwnNode)));
  }

  function observe() {
    if (!document.body) return requestAnimationFrame(observe);
    new MutationObserver((mutations) => {
      checkPageMenu(); // now, before it's drawn
      nativeBarsSoon();
      if (onlyOwnChanges(mutations)) return;
      // Back on the feed: put the stories row, tabs and Friends list in
      // place in this same frame, not 250ms later.
      if (onFollowingFeed() && !document.getElementById('ff-tabbar') && document.querySelector('main article:not(.ff-post)')) {
        updateFriends();
        updateTray();
      }
      scheduleScan();
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    scan();
  }
  observe();
})();
