/* =========================================================
   AniDex — Anime character encyclopedia
   Data:  AniList GraphQL API (free, no key)  https://anilist.co
   Character identification: Claude vision via /api/identify (your own key)
   ========================================================= */

const ANILIST = "https://graphql.anilist.co";
const ANILIST_PROXY = "/api/anilist";   // server.py shared cache; falls back to direct AniList
let anilistMode = "proxy";
const PER_PAGE = 25;   // AniList returns at most 25 characters per request

// Anime categories shown as tabs (AniList IDs). Add your favourites here!
const CATEGORIES = [
  { id: 20,     name: "Naruto",            color: "#f58a1f" },
  { id: 21,     name: "One Piece",         color: "#e63946" },
  { id: 16498,  name: "Attack on Titan",   color: "#8d6e4f" },
  { id: 101922, name: "Demon Slayer",      color: "#2a9d8f" },
  { id: 113415, name: "Jujutsu Kaisen",    color: "#6c4ee3" },
  { id: 21459,  name: "My Hero Academia",  color: "#2ecc71" },
  { id: 1535,   name: "Death Note",        color: "#b0b0b0" },
  { id: 813,    name: "Dragon Ball Z",     color: "#ffb703" },
  { id: 5114,   name: "Fullmetal Alchemist", color: "#c0392b" },
  { id: 11061,  name: "Hunter x Hunter",   color: "#43aa8b" },
  { id: 140960, name: "Spy x Family",      color: "#ff6f91" },
  { id: 127230, name: "Chainsaw Man",      color: "#ff5400" },
  { id: 154587, name: "Frieren",           color: "#7fb7e8" },
];

/* ---------- State ---------- */
const state = {
  anime: null,          // current anime info
  characters: [],       // loaded characters for current anime
  page: 1,
  hasNext: false,
  role: "ALL",
  filter: "",
  activeBg: "bgA",
  requestToken: 0,      // ignores stale responses when switching quickly
};
const animeCache = new Map();     // id -> { info, pages: { [page]: {edges, hasNext} } }
const characterCache = new Map(); // id -> character details

/* ---------- Helpers ---------- */
const $ = (sel) => document.querySelector(sel);

/* ---------- Light / dark theme ---------- */
const THEME_KEY = "animeverse:theme";
function setTheme(theme, save = true) {
  const dark = theme === "dark";
  document.documentElement.classList.toggle("dark", dark);
  const btn = $("#themeToggle");
  if (btn) {
    btn.textContent = dark ? "☀️" : "🌙";
    btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#16130d" : "#574A24");
  if (save) { try { localStorage.setItem(THEME_KEY, theme); } catch {} }
}
function applyStoredTheme() {
  let theme;
  try { theme = localStorage.getItem(THEME_KEY); } catch {}
  if (!theme) theme = window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  setTheme(theme, false);
}

/* ---------- User settings (title language, VA language, spoilers) ---------- */
const SETTINGS_KEY = "animeverse:settings";
const DEFAULT_SETTINGS = { titleLang: "english", vaLang: "JAPANESE", spoilers: false };
function loadSettingsObj() {
  try { return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}) }; }
  catch { return { ...DEFAULT_SETTINGS }; }
}
let settings = loadSettingsObj();
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {} }

/* ---------- Favourites (saved in this browser) ---------- */
const FAV_KEY = "animeverse:favs";
function loadFavs() {
  try { return JSON.parse(localStorage.getItem(FAV_KEY)) || []; } catch { return []; }
}
function saveFavs(list) {
  try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch {}
}
function isFav(type, id) {
  return loadFavs().some((f) => f.type === type && String(f.id) === String(id));
}
function toggleFav(obj) {
  const list = loadFavs();
  const i = list.findIndex((f) => f.type === obj.type && String(f.id) === String(obj.id));
  const added = i < 0;
  if (added) list.unshift(obj); else list.splice(i, 1);
  saveFavs(list);
  updateFavNav();
  return added;
}
function favButton(type, id, name, img, sub) {
  const on = isFav(type, id);
  return `<button class="fav-btn ${on ? "on" : ""}" type="button"
    data-fav-type="${type}" data-fav-id="${escapeHtml(String(id))}"
    data-fav-name="${escapeHtml(name || "")}" data-fav-img="${escapeHtml(img || "")}"
    data-fav-sub="${escapeHtml(sub || "")}"
    aria-pressed="${on}" aria-label="${on ? "Remove from" : "Add to"} My List">${on ? "★" : "☆"}</button>`;
}
function updateFavNav() {
  const btn = document.querySelector('#mainNav button[data-view="favorites"] span:last-child');
  if (btn) { const n = loadFavs().length; btn.textContent = n ? `My List (${n})` : "My List"; }
}

/* ---------- Loading skeletons ---------- */
function skeletonGrid(kind, n) {
  const cardKind = kind === "anime" ? "anime" : kind === "news" ? "news" : "";
  const card = `<div class="skel ${cardKind}"><span class="shimmer"></span>` +
    `<div class="pad"><span class="skel-line"></span><span class="skel-line short"></span></div></div>`;
  return `<div class="skeleton-grid ${kind}">${Array.from({ length: n }, () => card).join("")}</div>`;
}
function retryBox(message, retryFnName) {
  return `<div class="retry-box"><p class="error">⚠ ${escapeHtml(message)}</p>
    <button class="btn" type="button" onclick="${retryFnName}">↻ Try again</button></div>`;
}

/* ---------- Toast + copy-to-clipboard ---------- */
let _toastTimer = null;
function toast(msg) {
  let el = document.querySelector(".toast");
  if (!el) { el = document.createElement("div"); el.className = "toast"; document.body.appendChild(el); }
  el.textContent = msg;
  requestAnimationFrame(() => el.classList.add("show"));
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}
async function copyLink(hash, label = "Link copied to clipboard") {
  const url = location.origin + location.pathname + hash;
  try { await navigator.clipboard.writeText(url); toast(label); }
  catch { toast(url); }
}

/* ---------- Recently viewed (saved in this browser) ---------- */
const RECENT_KEY = "animeverse:recent";
function pushRecent(item) {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch {}
  list = list.filter((x) => !(x.type === item.type && String(x.id) === String(item.id)));
  list.unshift({ ...item, time: Date.now() });
  list = list.slice(0, 12);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch {}
  renderRecent();
}
function renderRecent() {
  const sec = $("#recentSection"), strip = $("#recentStrip");
  if (!sec || !strip) return;
  let list = [];
  try { list = JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch {}
  if (!list.length) { sec.hidden = true; return; }
  sec.hidden = false;
  strip.innerHTML = list.map((x) => `
    <button class="recent-item" ${x.type === "char" ? `data-char="${escapeHtml(String(x.id))}"` : `data-anime="${escapeHtml(String(x.id))}"`}
            type="button" aria-label="Open ${escapeHtml(x.name)}">
      <img src="${escapeHtml(x.img || "")}" alt="" loading="lazy" />
      <span class="rn">${escapeHtml(x.name)}<span class="rk">${x.type === "char" ? "Character" : "Anime"}</span></span>
    </button>`).join("");
}

/* ---------- Identify history + usage counter ---------- */
const IDHIST_KEY = "animeverse:idhist";
const IDCOUNT_KEY = "animeverse:idcount";
function makeThumb(file) {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const size = 64;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      const scale = Math.max(size / img.width, size / img.height);
      const w = img.width * scale, h = img.height * scale;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      URL.revokeObjectURL(url);
      try { resolve(canvas.toDataURL("image/jpeg", 0.7)); } catch { resolve(""); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(""); };
    img.src = url;
  });
}
function pushIdentifyHistory(entry) {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(IDHIST_KEY)) || []; } catch {}
  list.unshift({ ...entry, time: Date.now() });
  list = list.slice(0, 8);
  try { localStorage.setItem(IDHIST_KEY, JSON.stringify(list)); } catch {}
  try { localStorage.setItem(IDCOUNT_KEY, String((Number(localStorage.getItem(IDCOUNT_KEY)) || 0) + 1)); } catch {}
  renderIdentifyHistory();
}
function renderIdentifyHistory() {
  const sec = $("#identifyHistory");
  if (!sec) return;
  let list = [];
  try { list = JSON.parse(localStorage.getItem(IDHIST_KEY)) || []; } catch {}
  const count = Number(localStorage.getItem(IDCOUNT_KEY)) || 0;
  if (!list.length) { sec.hidden = true; return; }
  sec.hidden = false;
  sec.innerHTML = `<h3>Recent identifications</h3>
    <p class="ih-count">You've identified ${count} character${count === 1 ? "" : "s"} on this device.</p>
    <div class="ih-row">${list.map((x) => `
      <button class="ih-item" type="button" data-id-anime="${escapeHtml(x.anime || "")}" data-id-char="${escapeHtml(x.character || "")}">
        ${x.thumb ? `<img src="${escapeHtml(x.thumb)}" alt="" />` : ""}
        <span><span class="ihn">${escapeHtml(x.character || "Unknown")}</span>
        <span class="ihs">${escapeHtml(x.anime || "")}</span></span>
      </button>`).join("")}</div>`;
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Turns AniList's markdown-ish text into safe, simple HTML (spoilers removed)
function cleanDescription(text) {
  if (!text) return "No description available.";
  let t = text
    .replace(/~!([\s\S]*?)!~/g, "")          // remove spoilers
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")                  // drop any HTML tags
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  t = escapeHtml(t)
    .replace(/__(.+?)__/g, "<b>$1</b>")
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");  // keep link text only
  return t || "No description available.";
}

// Best available cover image (prefer the sharpest source for hi-DPI screens).
function coverUrl(m) {
  const c = m && m.coverImage;
  return (c && (c.extraLarge || c.large || c.medium)) || "";
}

function displayTitle(title) {
  if (!title) return "Unknown";
  const order = settings.titleLang === "native" ? ["native", "english", "romaji"]
    : settings.titleLang === "romaji" ? ["romaji", "english", "native"]
      : ["english", "romaji", "native"];
  for (const k of order) if (title[k]) return title[k];
  return "Unknown";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let onRateLimit = null;   // optional callback(seconds) to show a "waiting" message

/* Cache AniList responses (they're read-only) so re-visiting a view, re-opening
   a character, or retrying after a rate-limit is instant and spares the API. */
const QCACHE_TTL = 10 * 60 * 1000;   // 10 minutes
const _qmem = new Map();
function _qhash(str) { let h = 0; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0; return "av:q:" + h; }
function _qget(key) {
  const m = _qmem.get(key);
  if (m && Date.now() - m.t < QCACHE_TTL) return m.v;
  try {
    const s = sessionStorage.getItem(_qhash(key));
    if (s) { const o = JSON.parse(s); if (Date.now() - o.t < QCACHE_TTL) { _qmem.set(key, o); return o.v; } }
  } catch {}
  return null;
}
function _qset(key, v) {
  const o = { t: Date.now(), v };
  _qmem.set(key, o);
  try { const s = JSON.stringify(o); if (s.length < 300000) sessionStorage.setItem(_qhash(key), s); } catch {}
}

async function anilist(query, variables = {}, attempt = 0) {
  // AniList treats an explicit null filter as "match nothing", so drop empty ones
  variables = Object.fromEntries(Object.entries(variables).filter(([, v]) => v !== null && v !== undefined && v !== ""));
  const cacheKey = JSON.stringify([query, variables]);
  if (attempt === 0) { const hit = _qget(cacheKey); if (hit) return hit; }
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
  };
  let res;
  if (anilistMode === "proxy") {
    try {
      res = await fetch(ANILIST_PROXY, init);
      if (res.status === 404) throw new Error("no proxy");   // opened without server.py
    } catch {
      anilistMode = "direct";
      res = null;
    }
  }
  if (!res) res = await fetch(ANILIST, init);
  if (res.status === 429) {
    // AniList allows ~30-90 requests/minute. Wait and retry instead of failing.
    if (attempt >= 2) throw new Error("Too many requests. Please wait a minute and try again.");
    const reset = Number(res.headers.get("X-RateLimit-Reset"));
    const wait = Math.min(65, Math.max(5, reset ? reset - Date.now() / 1000 : Number(res.headers.get("Retry-After")) || 60));
    onRateLimit?.(Math.ceil(wait));
    await sleep(wait * 1000);
    return anilist(query, variables, attempt + 1);
  }
  const json = await res.json();
  if (json.errors) throw new Error(json.errors[0].message);
  _qset(cacheKey, json.data);
  return json.data;
}

/* ---------- GraphQL queries ---------- */
const MEDIA_QUERY = `
query ($id: Int, $search: String, $page: Int, $perPage: Int) {
  Media(id: $id, search: $search, type: ANIME) {
    id
    title { romaji english native }
    bannerImage
    coverImage { extraLarge color }
    description(asHtml: false)
    episodes
    seasonYear
    status
    averageScore
    genres
    isAdult
    relations {
      edges { relationType node { id type title { romaji english } coverImage { large extraLarge } format } }
    }
    recommendations(perPage: 10, sort: RATING_DESC) {
      nodes { mediaRecommendation { id type title { romaji english } coverImage { large extraLarge } format } }
    }
    characters(page: $page, perPage: $perPage, sort: [ROLE, RELEVANCE, ID]) {
      pageInfo { hasNextPage }
      edges {
        role
        node { id name { full native } image { large } }
      }
    }
  }
}`;

const CHARACTER_QUERY = `
query ($id: Int, $va: StaffLanguage) {
  Character(id: $id) {
    id
    name { full native alternative }
    image { large }
    description(asHtml: false)
    gender
    age
    bloodType
    dateOfBirth { year month day }
    favourites
    siteUrl
    media(perPage: 8, sort: POPULARITY_DESC, type: ANIME) {
      edges {
        characterRole
        voiceActors(language: $va) { id name { full } }
        node { id title { romaji english } coverImage { medium } }
      }
    }
  }
}`;

const STAFF_QUERY = `
query ($id: Int) {
  Staff(id: $id) {
    id
    name { full native }
    image { large }
    languageV2
    primaryOccupations
    description(asHtml: false)
    siteUrl
    characters(perPage: 18, sort: FAVOURITES_DESC) {
      edges {
        node { id name { full } image { medium } }
        media { title { romaji english } }
      }
    }
  }
}`;

/* ---------- Data loading ---------- */
async function fetchAnimePage({ id, search }, page) {
  const cached = id && animeCache.get(id);
  if (cached && cached.pages[page]) return { info: cached.info, ...cached.pages[page] };

  const vars = { page, perPage: PER_PAGE };
  if (id) vars.id = id; else vars.search = search;
  const { Media } = await anilist(MEDIA_QUERY, vars);
  if (!Media) throw new Error("Anime not found.");

  const { characters, ...info } = Media;
  const entry = animeCache.get(info.id) || { info, pages: {} };
  entry.pages[page] = { edges: characters.edges, hasNext: characters.pageInfo.hasNextPage };
  animeCache.set(info.id, entry);
  return { info, ...entry.pages[page] };
}

async function selectAnime(target) {
  const token = ++state.requestToken;
  setActiveTab(target.id);
  $("#charGrid").innerHTML = skeletonGrid("chars", 12);
  $("#status").textContent = "";
  $("#loadMore").hidden = $("#loadAll").hidden = true;

  try {
    const { info, edges, hasNext } = await fetchAnimePage(target, 1);
    if (token !== state.requestToken) return;   // user already switched

    if (info.isAdult) throw new Error("This title is marked adult-only and isn't shown here.");

    state.anime = info;
    state.characters = edges;
    state.page = 1;
    state.hasNext = hasNext;

    // Searched anime that isn't a tab yet gets its own temporary tab
    if (!CATEGORIES.some((c) => c.id === info.id)) addSearchTab(info);
    setActiveTab(info.id);

    applyTheme(info);
    renderHero(info);
    renderCharacters();
    pushRecent({ type: "anime", id: info.id, name: displayTitle(info.title), img: info.coverImage?.extraLarge });
    if (currentView === "characters") setHash("#characters/" + info.id);
    return info;
  } catch (err) {
    if (token !== state.requestToken) return;
    $("#status").innerHTML = `<span class="error">⚠ ${escapeHtml(err.message)}</span>`;
  }
}

async function loadMore() {
  if (!state.anime || !state.hasNext) return;
  const btn = $("#loadMore");
  btn.disabled = true;
  btn.textContent = "Loading…";
  try {
    await loadNextPage();
    renderCharacters();
  } catch (err) {
    $("#status").innerHTML = `<span class="error">⚠ ${escapeHtml(err.message)}</span>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Load more characters";
  }
}

async function loadNextPage() {
  const animeId = state.anime.id;
  const next = state.page + 1;
  const { edges, hasNext } = await fetchAnimePage({ id: animeId }, next);
  if (state.anime?.id !== animeId || state.page + 1 !== next) return false;  // switched anime meanwhile
  state.page = next;
  state.hasNext = hasNext;
  state.characters = state.characters.concat(edges);
  return true;
}

// Fetch every page of characters (big shows like One Piece have 1000+)
async function loadAll() {
  if (!state.anime || !state.hasNext) return;
  const token = state.requestToken;
  const btnAll = $("#loadAll"), btnMore = $("#loadMore");
  btnAll.disabled = btnMore.disabled = true;
  onRateLimit = (s) => { $("#status").textContent = `AniList speed limit reached, continuing in ${s}s… (${state.characters.length} loaded so far)`; };
  try {
    while (state.hasNext && token === state.requestToken) {
      btnAll.textContent = `Loading… ${state.characters.length} characters`;
      const ok = await loadNextPage();
      if (!ok) break;
      if (token === state.requestToken) renderCharacters();
      await sleep(700);   // be gentle with the free API
    }
  } catch (err) {
    $("#status").innerHTML = `<span class="error">⚠ ${escapeHtml(err.message)}</span>`;
  } finally {
    onRateLimit = null;
    btnAll.disabled = btnMore.disabled = false;
    btnAll.textContent = "Load ALL characters";
    if (token === state.requestToken) renderCharacters();
  }
}

/* ---------- Theme / background switching ---------- */
function applyTheme(info) {
  const cat = CATEGORIES.find((c) => c.id === info.id);
  const accent = info.coverImage?.color || cat?.color || "#ff4d8d";
  document.documentElement.style.setProperty("--accent", accent);

  const image = info.bannerImage || info.coverImage?.extraLarge;
  const nextId = state.activeBg === "bgA" ? "bgB" : "bgA";
  const next = document.getElementById(nextId);
  const prev = document.getElementById(state.activeBg);

  // Preload so the cross-fade is smooth
  const img = new Image();
  img.onload = img.onerror = () => {
    next.style.backgroundImage = image ? `url("${image}")` : "none";
    next.classList.add("visible");
    prev.classList.remove("visible");
    state.activeBg = nextId;
  };
  img.src = image || "";
  if (!image) img.onload();
}

/* ---------- Rendering ---------- */
function renderTabs() {
  const nav = $("#categories");
  nav.innerHTML = CATEGORIES.map(
    (c) => `<button class="cat" data-id="${c.id}">
              <span class="dot" style="background:${c.color}"></span>${escapeHtml(c.name)}
            </button>`
  ).join("");
}

function addSearchTab(info) {
  const nav = $("#categories");
  nav.querySelector(".cat.search-tab")?.remove();
  const btn = document.createElement("button");
  btn.className = "cat search-tab";
  btn.dataset.id = info.id;
  btn.innerHTML = `<span class="dot" style="background:${escapeHtml(info.coverImage?.color || "#888")}"></span>🔎 ${escapeHtml(displayTitle(info.title))}`;
  nav.prepend(btn);
}

function setActiveTab(id) {
  document.querySelectorAll(".cat").forEach((b) => b.classList.toggle("active", Number(b.dataset.id) === id));
  document.querySelector(".cat.active")?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
}

function renderHero(info) {
  $("#heroCover").src = info.coverImage?.extraLarge || "";
  $("#heroTitle").textContent = displayTitle(info.title);
  const bits = [
    info.title.native,
    info.seasonYear,
    info.episodes ? `${info.episodes} episodes` : null,
    info.averageScore ? `⭐ ${info.averageScore}%` : null,
    info.status ? info.status.replace(/_/g, " ").toLowerCase() : null,
  ].filter(Boolean);
  $("#heroSub").textContent = bits.join(" · ");
  $("#heroGenres").innerHTML = (info.genres || []).map((g) => `<span>${escapeHtml(g)}</span>`).join("");
  $("#heroDesc").innerHTML = cleanDescription(info.description);
  const hero = $("#hero");
  hero.style.animation = "none";
  void hero.offsetWidth;  // restart animation
  hero.style.animation = "";
  renderWatchControl(info);
  renderRelated(info);
}

function relatedCard(m, tag) {
  const title = displayTitle(m.title);
  return `<button class="related-card" type="button" data-anime="${m.id}" aria-label="Open ${escapeHtml(title)}">
    ${tag ? `<span class="rtag">${escapeHtml(tag)}</span>` : ""}
    <img src="${escapeHtml(coverUrl(m))}" alt="" loading="lazy" />
    <span class="rn">${escapeHtml(title)}</span>
  </button>`;
}

const REL_LABEL = { PREQUEL: "Prequel", SEQUEL: "Sequel", SIDE_STORY: "Side story", SPIN_OFF: "Spin-off",
  PARENT: "Parent", ALTERNATIVE: "Alternative", SUMMARY: "Summary", CHARACTER: "Shares cast" };

function renderRelated(info) {
  const wrap = $("#relatedWrap");
  if (!wrap) return;
  const seen = new Set([info.id]);
  const relations = (info.relations?.edges || [])
    .filter((e) => e.node?.type === "ANIME" && e.node.id && !seen.has(e.node.id) && seen.add(e.node.id))
    .map((e) => ({ m: e.node, tag: REL_LABEL[e.relationType] || null }))
    .slice(0, 12);
  const recs = (info.recommendations?.nodes || [])
    .map((n) => n.mediaRecommendation)
    .filter((m) => m && m.type === "ANIME" && m.id && !seen.has(m.id) && seen.add(m.id))
    .map((m) => ({ m, tag: null }))
    .slice(0, 12);

  wrap.innerHTML =
    (relations.length ? `<div class="related-block"><h3>🔗 Related anime</h3>
       <div class="related-row">${relations.map((r) => relatedCard(r.m, r.tag)).join("")}</div></div>` : "") +
    (recs.length ? `<div class="related-block"><h3>👍 If you liked this…</h3>
       <div class="related-row">${recs.map((r) => relatedCard(r.m, r.tag)).join("")}</div></div>` : "");
}

function characterCard(edge, i = 0) {
  const c = edge.node;
  return `
    <article class="card" data-char="${c.id}" tabindex="0" role="button"
             aria-label="Open details for ${escapeHtml(c.name.full)}" style="animation-delay:${Math.min(i, 20) * 30}ms">
      ${favButton("char", c.id, c.name.full, c.image?.large, c.name.native || edge.role)}
      <span class="badge ${edge.role}">${escapeHtml(edge.role)}</span>
      <img src="${escapeHtml(c.image?.large || "")}" alt="${escapeHtml(c.name.full)}" loading="lazy" />
      <div class="info">
        <div class="name">${escapeHtml(c.name.full)}</div>
        <div class="native">${escapeHtml(c.name.native || "")}</div>
      </div>
    </article>`;
}

function renderCharacters() {
  const q = state.filter.toLowerCase();
  const list = state.characters.filter((e) => {
    const roleOk = state.role === "ALL" || e.role === state.role;
    const n = `${e.node.name.full} ${e.node.name.native || ""}`.toLowerCase();
    return roleOk && (!q || n.includes(q));
  });

  $("#charGrid").innerHTML = list.map(characterCard).join("");
  $("#loadMore").hidden = !state.hasNext;
  $("#loadAll").hidden = !state.hasNext;
  $("#status").textContent = list.length
    ? `Showing ${list.length} of ${state.characters.length} loaded characters${state.hasNext ? ". More available" : ". All characters loaded ✓"}`
    : "No characters match. Try loading more or clearing the filter.";
}

/* ---------- Character details modal ---------- */
// Light markdown → safe HTML for Claude's text answers.
function mdLite(text) {
  return escapeHtml(text || "").split(/\n{2,}/).map((block) =>
    `<p>${block.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>")}</p>`).join("");
}

async function getCharacter(id) {
  let c = characterCache.get(id);
  if (!c) { c = (await anilist(CHARACTER_QUERY, { id, va: settings.vaLang })).Character; characterCache.set(id, c); }
  return c;
}

function primaryAnimeName(c) {
  if (state.anime && state.characters.some((e) => e.node.id === c.id)) return displayTitle(state.anime.title);
  return displayTitle(c.media?.edges?.[0]?.node.title || {});
}

async function openCharacter(id) {
  const modal = $("#modal");
  const content = $("#modalContent");
  showModal();
  content.innerHTML = '<div class="spinner"></div>';

  try {
    const c = await getCharacter(id);
    pushRecent({ type: "char", id: c.id, name: c.name.full, img: c.image?.large });
    setHash("#character/" + c.id);
    const animeName = primaryAnimeName(c);
    const dob = c.dateOfBirth;
    const months = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const birthday = dob?.month ? `${dob.day || ""} ${months[dob.month]}${dob.year ? " " + dob.year : ""}`.trim() : null;

    const facts = [
      ["Gender", c.gender], ["Age", c.age], ["Birthday", birthday],
      ["Blood type", c.bloodType], ["Favourites", c.favourites?.toLocaleString()],
    ].filter(([, v]) => v);

    const vaMap = new Map();
    c.media.edges.forEach((e) => e.voiceActors.forEach((v) => { if (v?.id && !vaMap.has(v.id)) vaMap.set(v.id, v.name.full); }));
    const vaList = [...vaMap].slice(0, 3);

    content.innerHTML = `
      <div class="char-detail">
        <img class="zoomable" src="${escapeHtml(c.image.large)}" alt="${escapeHtml(c.name.full)}" />
        <div class="body">
          <h2>${escapeHtml(c.name.full)}</h2>
          <div class="native">${escapeHtml(c.name.native || "")}
            ${c.name.alternative?.filter(Boolean).length ? " · aka " + escapeHtml(c.name.alternative.filter(Boolean).join(", ")) : ""}</div>
          <div class="facts">${facts.map(([k, v]) => `<div><b>${k}</b>${escapeHtml(v)}</div>`).join("")}
            ${vaList.length ? `<div><b>Voice (JP)</b>${vaList.map(([vid, n]) => `<span class="va-link" data-staff="${vid}" tabindex="0" role="button">${escapeHtml(n)}</span>`).join(", ")}</div>` : ""}
          </div>
          <div class="bio">${cleanDescription(c.description)}</div>
          <div class="section-label">Appears in</div>
          <div class="appears">
            ${c.media.edges.map((e) => `
              <a href="#" data-anime="${e.node.id}">
                <img src="${escapeHtml(e.node.coverImage.medium)}" alt="" />
                <span>${escapeHtml(displayTitle(e.node.title))}<br><small>${escapeHtml(e.characterRole)}</small></span>
              </a>`).join("")}
          </div>
          <p style="margin-top:1rem"><a href="${escapeHtml(c.siteUrl)}" target="_blank" rel="noopener">View full profile on AniList →</a>
            <button class="btn btn-outline share-char" data-id="${c.id}" type="button">🔗 Share</button>
            <button class="btn btn-outline add-compare" data-id="${c.id}" data-name="${escapeHtml(c.name.full)}"
              data-img="${escapeHtml(c.image.large)}" data-anime-name="${escapeHtml(animeName)}" type="button">⚖ Compare</button></p>
        </div>
      </div>
      <section class="ask-claude" id="askClaude">
        <h3 class="ab-title">💬 Ask about ${escapeHtml(c.name.full)}</h3>
        <div class="ask-chips">
          <button class="ask-chip" type="button" data-ask="What is their personality like?">Personality</button>
          <button class="ask-chip" type="button" data-ask="Give a spoiler-free overview of their powers and abilities.">Powers (no spoilers)</button>
          <button class="ask-chip" type="button" data-ask="Who are their main allies and rivals?">Allies &amp; rivals</button>
          <button class="ask-chip" type="button" data-ask="Why are they popular with fans?">Why popular?</button>
        </div>
        <form class="ask-form" id="askForm">
          <input id="askInput" type="text" maxlength="500" autocomplete="off"
                 placeholder="Ask anything about ${escapeHtml(c.name.full)}…" aria-label="Ask about this character" />
          <button class="btn" type="submit">Ask Claude</button>
        </form>
        <div class="ask-answer" id="askAnswer"></div>
      </section>
      <section class="abilities" id="abilities">
        <h3 class="ab-title">⚔️ Abilities &amp; Attacks</h3>
        <div class="spinner"></div>
        <p class="status">Searching the fan wiki for ${escapeHtml(c.name.full)}'s powers and techniques…</p>
      </section>`;
    loadAbilities(c);
    wireAsk(c.name.full, animeName);
  } catch (err) {
    content.innerHTML = `<p class="error">⚠ ${escapeHtml(err.message)}</p>`;
  }
}

/* ---------- Ask Claude about a character ---------- */
function wireAsk(character, anime) {
  const form = $("#askForm"), input = $("#askInput");
  if (!form) return;
  form.addEventListener("submit", (e) => { e.preventDefault(); askClaude(input.value.trim(), character, anime); });
  document.querySelectorAll("#askClaude .ask-chip").forEach((chip) => {
    chip.addEventListener("click", () => { input.value = chip.dataset.ask; askClaude(chip.dataset.ask, character, anime); });
  });
}

async function askClaude(question, character, anime) {
  const ans = $("#askAnswer");
  if (!ans || !question) return;
  ans.innerHTML = '<div class="spinner"></div><p class="status" style="text-align:center">Claude is thinking…</p>';
  try {
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "qa", question, character, anime }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.reason || "Couldn't get an answer.");
    ans.innerHTML = `<div class="answer-box">${mdLite(data.answer)}</div>`;
  } catch (err) {
    ans.innerHTML = `<p class="error">⚠ ${escapeHtml(err.message)}</p>`;
  }
}

/* ---------- Compare two characters (with Claude's breakdown) ---------- */
let comparePick = [];
function addCompare(obj) {
  if (comparePick.some((p) => String(p.id) === String(obj.id))) { toast(obj.name + " is already in compare"); return; }
  comparePick.push(obj);
  if (comparePick.length > 2) comparePick.shift();
  renderCompareTray();
  toast(comparePick.length < 2 ? "Added — pick one more to compare" : "Two picked — hit Compare →");
}
function renderCompareTray() {
  const tray = $("#compareTray");
  if (!tray) return;
  if (!comparePick.length) { tray.hidden = true; tray.innerHTML = ""; return; }
  tray.hidden = false;
  tray.innerHTML =
    `<span class="ct-label">⚖ Compare</span>` +
    comparePick.map((p, i) => `<span class="ct-chip"><img src="${escapeHtml(p.img || "")}" alt="" />${escapeHtml(p.name)}
      <button class="ct-x" type="button" data-cmp-remove="${i}" aria-label="Remove ${escapeHtml(p.name)}">×</button></span>`).join("") +
    (comparePick.length >= 2 ? `<button class="btn" id="compareGo" type="button">Compare →</button>`
                             : `<span class="ct-hint">pick one more</span>`) +
    `<button class="btn btn-outline" id="compareClear" type="button">Clear</button>`;
  $("#compareGo")?.addEventListener("click", openCompare);
  $("#compareClear")?.addEventListener("click", () => { comparePick = []; renderCompareTray(); });
  tray.querySelectorAll("[data-cmp-remove]").forEach((b) =>
    b.addEventListener("click", () => { comparePick.splice(Number(b.dataset.cmpRemove), 1); renderCompareTray(); }));
}

function compareColumn(c) {
  const fav = c.favourites?.toLocaleString();
  const appears = c.media?.edges?.length || 0;
  const top = displayTitle(c.media?.edges?.[0]?.node.title || {});
  return `
    <div class="cmp-col">
      <img src="${escapeHtml(c.image.large)}" alt="${escapeHtml(c.name.full)}" />
      <h3 data-char="${c.id}" role="button" tabindex="0">${escapeHtml(c.name.full)}</h3>
      <div class="native">${escapeHtml(c.name.native || "")}</div>
      <ul class="cmp-facts">
        <li><b>Top anime</b> ${escapeHtml(top)}</li>
        <li><b>Gender</b> ${escapeHtml(c.gender || "—")}</li>
        <li><b>Age</b> ${escapeHtml(c.age || "—")}</li>
        <li><b>Favourites</b> ${escapeHtml(fav || "—")}</li>
        <li><b>Appears in</b> ${appears} anime</li>
      </ul>
    </div>`;
}

async function openCompare() {
  if (comparePick.length < 2) return;
  const [a, b] = comparePick;
  const modal = $("#modal"), content = $("#modalContent");
  showModal();
  content.innerHTML = '<div class="spinner"></div>';
  try {
    const [ca, cb] = await Promise.all([getCharacter(a.id), getCharacter(b.id)]);
    content.innerHTML = `
      <h2 class="cmp-title">⚔️ ${escapeHtml(ca.name.full)} vs ${escapeHtml(cb.name.full)}</h2>
      <div class="cmp-grid">${compareColumn(ca)}${compareColumn(cb)}</div>
      <section class="abilities"><h3 class="ab-title">🤖 Claude's comparison</h3>
        <div id="compareAnalysis"><div class="spinner"></div>
          <p class="status" style="text-align:center">Claude is comparing them…</p></div></section>`;
    const box = $("#compareAnalysis");
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "compare", character: ca.name.full, anime: a.anime, characterB: cb.name.full, animeB: b.anime }),
    });
    const data = await res.json();
    box.innerHTML = data.ok
      ? `<div class="answer-box">${mdLite(data.answer)}</div>`
      : `<p class="error">⚠ ${escapeHtml(data.reason || "Comparison unavailable.")}</p>`;
  } catch (err) {
    content.innerHTML = `<p class="error">⚠ ${escapeHtml(err.message)}</p>`;
  }
}

/* ---------- Abilities & attacks (from the anime's Fandom wiki via server.py) ---------- */
let abilitiesToken = 0;

async function loadAbilities(c) {
  const token = ++abilitiesToken;
  // Which anime is this character from? Prefer the one being browsed.
  const inCurrent = state.anime && state.characters.some((e) => e.node.id === c.id);
  const anime = inCurrent
    ? { id: state.anime.id, title: state.anime.title }
    : c.media.edges[0] && { id: c.media.edges[0].node.id, title: c.media.edges[0].node.title };
  const box = () => document.getElementById("abilities");
  if (!anime) { box().innerHTML = '<h3 class="ab-title">⚔️ Abilities &amp; Attacks</h3><p class="status">No anime linked to this character.</p>'; return; }

  const titles = [anime.title.english, anime.title.romaji].filter(Boolean).join("|");
  const url = `/api/abilities?anime=${anime.id}&name=${encodeURIComponent(c.name.full)}&titles=${encodeURIComponent(titles)}`;
  try {
    const res = await fetch(url);
    const data = await res.json();
    if (token !== abilitiesToken || !box()) return;   // another character was opened
    renderAbilities(data, c);
  } catch {
    if (token !== abilitiesToken || !box()) return;
    box().innerHTML = `<h3 class="ab-title">⚔️ Abilities &amp; Attacks</h3>
      <p class="error">⚠ Abilities need the included server: run <code>python server.py</code> and open http://127.0.0.1:8080</p>`;
  }
}

const WIKI_IMG = /^https:\/\/static\.wikia\.nocookie\.net\//;
const imgSize = (src, w) => src.replace(/\/scale-to-width-down\/\d+/, `/scale-to-width-down/${w}`);
const fullImg = (src) => src.replace(/\/revision\/latest\/.*?(\?|$)/, "/revision/latest$1");
const txt = (el) => (el?.textContent || "").replace(/\[\d+\]|\[edit\]|\[citation needed\]/gi, "").replace(/\s+/g, " ").trim();
const NOT_A_TECHNIQUE = /^(introduction|personality|relationships?|history|synopsis|gallery|image gallery|abilities( and powers)?|appearance|trivia|misc(ellaneous)?|references|quotes|plot)$/i;
const clip = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "…" : s);

// Turn wiki HTML into groups: { title, text, figures: [{src, caption}], techniques: [{name, desc, img}] }
function parseAbilities(data) {
  const groups = [];
  const seenImg = new Set(), seenTech = new Set();
  const basePage = data.page.split("/")[0];

  for (const sec of data.sections) {
    const doc = new DOMParser().parseFromString(sec.html, "text/html");
    doc.querySelectorAll("script, style, sup, .reference, .mw-editsection, .toc, .navbox, aside, .portable-infobox, noscript")
      .forEach((e) => e.remove());
    const root = doc.querySelector(".mw-parser-output") || doc.body;
    let g = { title: sec.title, text: "", figures: [], techniques: [], headImg: null };
    groups.push(g);

    root.querySelectorAll("h2, h3, h4, h5, p, li, figure, .thumb, .gallerybox, .wikia-gallery-item, img").forEach((el) => {
      const tag = el.tagName;
      if (/^H[2-5]$/.test(tag)) {
        const title = txt(el.querySelector(".mw-headline") || el);
        if (!title || title === sec.title) return;
        const link = el.querySelector("a[title]");
        g = { title, text: "", figures: [], techniques: [], headImg: link ? data.images[link.getAttribute("title")] : null };
        groups.push(g);
        return;
      }
      if (tag === "P") {
        if (g.text.length < 500 && !el.closest("figure, .thumb, li")) g.text = (g.text + " " + txt(el)).trim();
        return;
      }
      if (tag === "LI") {
        if (el.closest(".gallery, .wikia-gallery, figure")) return;
        // A technique list item starts with a link: "<a>Rasengan</a>: a spinning ball of chakra…"
        let first = el.firstChild;
        while (first && first.nodeType === 3 && !first.textContent.trim()) first = first.nextSibling;
        const a = first?.nodeType === 1 && (first.tagName === "A" ? first : first.querySelector?.(":scope > a"));
        if (!a || first.tagName !== "A" && !/^(B|I|STRONG|EM|SPAN)$/.test(first.tagName)) return;
        const title = a.getAttribute("title");
        const img = title && data.images[title];
        const name = txt(a);
        if (!img || !name || seenTech.has(name.toLowerCase())) return;
        // Skip the wiki's own page tabs ("Introduction", "Relationships"…) and links back to this character
        if (title === basePage || title.startsWith(basePage + "/") || NOT_A_TECHNIQUE.test(name)) return;
        seenTech.add(name.toLowerCase());
        const desc = txt(el).replace(name, "").replace(/^[\s:—–-]+/, "");
        g.techniques.push({ name, desc: clip(desc, 200), img, link: title });
        return;
      }
      // Pictures: figures, thumbnails, galleries, and big loose images
      const img = tag === "IMG" ? el : el.querySelector("img");
      if (!img) return;
      const src = img.getAttribute("data-src") || img.getAttribute("src") || "";
      if (!WIKI_IMG.test(src) || seenImg.has(src)) return;
      if (tag === "IMG" && (Number(img.getAttribute("width")) || 0) < 100) return;
      const holder = el.closest("figure, .thumb, .gallerybox, .wikia-gallery-item") || el;
      const caption = txt(holder.querySelector("figcaption, .thumbcaption, .gallerytext, .lightbox-caption")) || img.getAttribute("alt") || "";
      seenImg.add(src);
      g.figures.push({ src, caption: clip(caption, 160) });
    });
  }
  return groups
    .map((x) => ({ ...x, text: clip(x.text, 450) }))
    .filter((x) => x.figures.length || x.techniques.length || x.text.length > 40);
}

function renderAbilities(data, c) {
  const box = document.getElementById("abilities");
  const head = '<h3 class="ab-title">⚔️ Abilities &amp; Attacks</h3>';
  if (!data.found) {
    box.innerHTML = `${head}<p class="status">${escapeHtml(data.reason || "No abilities found.")}
      ${data.url ? ` <a href="${escapeHtml(data.url)}" target="_blank" rel="noopener">Open wiki page →</a>` : ""}</p>`;
    return;
  }
  const groups = parseAbilities(data);
  if (!groups.length) {
    box.innerHTML = `${head}<p class="status">The wiki page doesn't list ${escapeHtml(c.name.full)}'s abilities in detail.
      <a href="${escapeHtml(data.url)}" target="_blank" rel="noopener">Open wiki page →</a></p>`;
    return;
  }

  const imgTag = (src, alt, w) => `<img src="${escapeHtml(imgSize(src, w))}" alt="${escapeHtml(alt)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.closest('.ab-fig, .ab-tech')?.classList.add('noimg')" />`;
  const wikiLink = (t) => `https://${data.wiki}.fandom.com/wiki/${encodeURIComponent(t.replace(/ /g, "_"))}`;
  const nTech = groups.reduce((n, g) => n + g.techniques.length, 0);
  const nFig = groups.reduce((n, g) => n + g.figures.length, 0);
  const SHOW = 4;

  box.innerHTML = `
    ${head}
    <p class="status left">${groups.length} ability sections · ${nTech} techniques · ${nFig} images. Contains story spoilers.</p>
    ${groups.map((g, gi) => `
      <div class="ab-group" ${gi >= SHOW ? "hidden" : ""}>
        <div class="ab-head">
          ${g.headImg && !g.figures.length ? imgTag(g.headImg, g.title, 120) : ""}
          <div><h4>${escapeHtml(g.title)}</h4>${g.text ? `<p>${escapeHtml(g.text)}</p>` : ""}</div>
        </div>
        ${g.figures.length ? `<div class="ab-figs">${g.figures.slice(0, 12).map((f) => `
          <a class="ab-fig" href="${escapeHtml(fullImg(f.src))}" target="_blank" rel="noopener">
            ${imgTag(f.src, f.caption, 400)}<span>${escapeHtml(f.caption)}</span>
          </a>`).join("")}</div>` : ""}
        ${g.techniques.length ? `<div class="ab-techs">${g.techniques.slice(0, 40).map((t) => `
          <a class="ab-tech" href="${escapeHtml(wikiLink(t.link))}" target="_blank" rel="noopener">
            ${imgTag(t.img, t.name, 240)}
            <div><b>${escapeHtml(t.name)}</b>${t.desc ? `<span>${escapeHtml(t.desc)}</span>` : ""}</div>
          </a>`).join("")}</div>` : ""}
      </div>`).join("")}
    ${groups.length > SHOW ? `<div class="center"><button class="btn" id="abMore">Show all ${groups.length} ability sections</button></div>` : ""}
    <p class="ab-credit">Source: <a href="${escapeHtml(data.url)}" target="_blank" rel="noopener">${escapeHtml(data.wikiName)}: ${escapeHtml(data.page)}</a>
      (Fandom, text under CC BY-SA). Click any picture or technique to open it on the wiki.</p>`;

  box.querySelector("#abMore")?.addEventListener("click", (e) => {
    box.querySelectorAll(".ab-group[hidden]").forEach((el) => (el.hidden = false));
    e.target.remove();
  });
}

function closeModal() {
  $("#modal").hidden = true;
  document.body.style.overflow = "";
  if (parseHash().head === "character") setHash("#" + (VIEW_TO_HASH[currentView] || currentView));
  try { lastFocused?.focus?.(); } catch {}
}

/* ---------- Voice-actor / staff detail (shown in the same modal) ---------- */
async function openStaff(id) {
  const modal = $("#modal"), content = $("#modalContent");
  showModal();
  content.innerHTML = '<div class="spinner"></div>';
  try {
    const s = (await anilist(STAFF_QUERY, { id })).Staff;
    const roles = (s.characters?.edges || []).filter((e) => e.node?.image?.medium);
    content.innerHTML = `
      <div class="char-detail">
        <img src="${escapeHtml(s.image?.large || "")}" alt="${escapeHtml(s.name.full)}" />
        <div class="body">
          <h2>${escapeHtml(s.name.full)}</h2>
          <div class="native">${escapeHtml(s.name.native || "")}${
            s.primaryOccupations?.length ? " · " + escapeHtml(s.primaryOccupations.join(", ")) : ""}</div>
          <div class="bio">${cleanDescription(s.description)}</div>
          <p style="margin-top:1rem"><a href="${escapeHtml(s.siteUrl || "#")}" target="_blank" rel="noopener">View on AniList →</a></p>
        </div>
      </div>
      <section class="abilities">
        <h3 class="ab-title">🎙️ Notable roles</h3>
        <div class="staff-roles">${
          roles.length ? roles.slice(0, 18).map((e) => `
            <article class="card" data-char="${e.node.id}" tabindex="0" role="button" aria-label="Open ${escapeHtml(e.node.name.full)}">
              <img src="${escapeHtml(e.node.image.medium)}" alt="${escapeHtml(e.node.name.full)}" loading="lazy" />
              <div class="info"><div class="name">${escapeHtml(e.node.name.full)}</div>
                <div class="native">${escapeHtml(displayTitle(e.media?.[0]?.title || {}))}</div></div>
            </article>`).join("") : '<p class="status">No role data available.</p>'
        }</div>
      </section>`;
  } catch (err) {
    content.innerHTML = `<p class="error">⚠ ${escapeHtml(err.message)}</p>`;
  }
}

/* ---------- Picture upload → identify anime & characters ---------- */
// Normalise a name for loose matching: lower-case, strip accents and punctuation.
function normName(s) {
  return (s || "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

// Find the identified character among the loaded AniList character edges.
function findCharacterEdge(name, aliases) {
  const wanted = [name, ...(aliases || [])].map(normName).filter(Boolean);
  if (!wanted.length) return null;
  const tokens = (n) => new Set(normName(n).split(" ").filter(Boolean));
  let best = null, bestScore = 0;
  for (const edge of state.characters) {
    const names = [edge.node.name.full, edge.node.name.native, ...(edge.node.name.alternative || [])];
    for (const cand of names.map(normName).filter(Boolean)) {
      for (const w of wanted) {
        let score = 0;
        if (cand === w) score = 3;
        else if (cand.includes(w) || w.includes(cand)) score = 2;
        else {
          const a = tokens(cand), b = tokens(w);
          const shared = [...a].filter((t) => b.has(t) && t.length > 1).length;
          if (shared) score = 1 + shared * 0.1;
        }
        if (score > bestScore) { bestScore = score; best = edge; }
      }
    }
  }
  return bestScore >= 1 ? best : null;
}

async function identifyImage(file) {
  const okTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
  if (!file || !file.type.startsWith("image/")) {
    $("#uploadResult").innerHTML = '<p class="error">Please choose an image file.</p>';
    return;
  }
  if (!okTypes.includes(file.type)) {
    $("#uploadResult").innerHTML = '<p class="error">Please upload a JPEG, PNG, GIF or WebP image.</p>';
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    $("#uploadResult").innerHTML = '<p class="error">Image is too large (max 25 MB).</p>';
    return;
  }

  const preview = $("#previewImg");
  preview.src = URL.createObjectURL(file);
  preview.hidden = false;
  $("#dropText").innerHTML = "Click or drop another image to try again";
  const out = $("#uploadResult");
  out.innerHTML = '<div class="spinner"></div><p class="status" style="text-align:center">Claude is looking at your image…</p>';

  try {
    const res = await fetch("/api/identify", {
      method: "POST",
      headers: { "Content-Type": file.type },
      body: file,
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.reason || "Identification failed.");

    if (!data.isAnimeCharacter || (!data.character && !data.anime)) {
      out.innerHTML = `<p class="error">⚠ That doesn't look like an anime or manga character.${
        data.note ? " " + escapeHtml(data.note) : ""
      } Try a clearer picture of a single character.</p>`;
      return;
    }
    await renderIdentifyResult(data);
    if (data.character) {
      const thumb = await makeThumb(file).catch(() => "");
      pushIdentifyHistory({ character: data.character, anime: data.anime, thumb });
    }
  } catch (err) {
    out.innerHTML = `<p class="error">⚠ ${escapeHtml(err.message)}</p>`;
  }
}

// Render a single identification (Claude's best guess, or an alternative the
// user clicked), then switch the site to that anime and pinpoint the character.
async function renderIdentifyResult(data) {
  const out = $("#uploadResult");
  const conf = typeof data.confidence === "number" ? data.confidence : null;
  const low = conf !== null && conf < 55;
  const mid = conf !== null && conf >= 55 && conf < 80;
  const aka = (data.alsoKnownAs || []).filter((a) => normName(a) !== normName(data.character));
  const alts = (data.alternatives || []).filter((a) => a && a.character);

  out.innerHTML = `
    <div class="match">
      <div>
        <h3>${escapeHtml(data.character || "Unknown character")}</h3>
        <div class="meta">${data.anime ? "from " + escapeHtml(data.anime) : ""}${
          aka.length ? ` · also known as ${escapeHtml(aka.join(", "))}` : ""
        }</div>
        ${conf !== null ? `<div>Claude's confidence: <b>${conf}%</b></div>
          <div class="similarity"><div style="width:${conf}%"></div></div>` : ""}
        ${data.description ? `<p class="status" style="text-align:left">${escapeHtml(data.description)}</p>` : ""}
        ${low
          ? '<p class="error">Low confidence — this is a guess. A clearer, face-on picture of one character helps.</p>'
          : mid
            ? '<p class="error" style="color:#c98a00">Fairly sure, but double-check. The anime and characters below are from this best guess.</p>'
            : ""}
        ${data.note ? `<p class="status" style="text-align:left"><em>${escapeHtml(data.note)}</em></p>` : ""}
        ${alts.length ? `<div class="alt-guesses"><p class="status">Not who you meant? Other possibilities:</p>${
          alts.map((a) => `<button class="alt-chip" type="button" data-alt-char="${escapeHtml(a.character)}" data-alt-anime="${escapeHtml(a.anime || "")}">${
            escapeHtml(a.character)}${a.anime ? ` <small>· ${escapeHtml(a.anime)}</small>` : ""}${
            typeof a.confidence === "number" && a.confidence ? ` <small>${a.confidence}%</small>` : ""}</button>`).join("")
        }</div>` : ""}
        <div id="matchAction"></div>
      </div>
    </div>
    <div id="matchCharsWrap"></div>`;

  if (!data.anime) return;
  const wrap = $("#matchCharsWrap");
  wrap.innerHTML = skeletonGrid("chars", 6);
  const info = await selectAnime({ search: data.anime });
  if (!info) {
    wrap.innerHTML = `<p class="status">Couldn't open "${escapeHtml(data.anime)}" in the catalogue, but the name above should help you search.</p>`;
    return;
  }

  const match = findCharacterEdge(data.character, data.alsoKnownAs);
  if (match) {
    const act = $("#matchAction");
    if (act) act.innerHTML = `<button class="btn primary" id="openMatch" style="margin-top:.6rem">Read about ${escapeHtml(match.node.name.full)} →</button>`;
    $("#openMatch")?.addEventListener("click", () => openCharacter(match.node.id));
  }

  const ordered = state.characters
    .filter((e) => e.role === "MAIN")
    .concat(state.characters.filter((e) => e.role !== "MAIN"));
  const mains = (match ? [match, ...ordered.filter((e) => e.node.id !== match.node.id)] : ordered).slice(0, 12);
  wrap.innerHTML = `
    <p class="status" style="text-align:left">${
      match ? "Found them below (first). Other characters from this anime:" : "Characters from this anime — click one to read about them:"
    }</p>
    <div class="mini-grid">${
      mains.length ? mains.map(characterCard).join("") : '<p class="status">No character data available for this anime.</p>'
    }</div>`;
}

/* ---------- My List (favourites) ---------- */
function favCard(f) {
  const isChar = f.type === "char";
  return `
    <article class="card${isChar ? "" : " anime-card"}" ${isChar ? `data-char="${escapeHtml(String(f.id))}"` : `data-anime="${escapeHtml(String(f.id))}"`}
             tabindex="0" role="button" aria-label="Open ${escapeHtml(f.name)}">
      ${favButton(f.type, f.id, f.name, f.img, f.sub)}
      <img src="${escapeHtml(f.img || "")}" alt="${escapeHtml(f.name)}" loading="lazy" />
      <div class="info">
        <div class="name">${escapeHtml(f.name)}</div>
        <div class="${isChar ? "native" : "meta"}">${escapeHtml(f.sub || "")}</div>
      </div>
    </article>`;
}

let favFilter = "";
function favMatch(f) {
  const q = favFilter.toLowerCase();
  return !q || (f.name || "").toLowerCase().includes(q) || (f.sub || "").toLowerCase().includes(q);
}
function renderFavGrids() {
  const grids = $("#favGrids");
  if (!grids) return;
  const favs = loadFavs();
  const anime = favs.filter((f) => f.type === "anime" && favMatch(f));
  const chars = favs.filter((f) => f.type === "char" && favMatch(f));
  grids.innerHTML =
    (anime.length ? `<div class="fav-section-label">Anime (${anime.length})</div>
       <div class="anime-grid">${anime.map(favCard).join("")}</div>` : "") +
    (chars.length ? `<div class="fav-section-label">Characters (${chars.length})</div>
       <div class="grid">${chars.map(favCard).join("")}</div>` : "") +
    (!anime.length && !chars.length ? '<p class="status">Nothing matches your filter.</p>' : "");
}
function exportFavs() {
  const blob = new Blob([JSON.stringify(loadFavs(), null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "anidex-list.json";
  a.click();
  URL.revokeObjectURL(a.href);
  toast("List exported");
}
function importFavs(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const incoming = JSON.parse(reader.result);
      if (!Array.isArray(incoming)) throw new Error();
      const list = loadFavs();
      let added = 0;
      incoming.forEach((f) => {
        if (f && f.type && f.id && !list.some((x) => x.type === f.type && String(x.id) === String(f.id))) {
          list.push({ type: f.type, id: f.id, name: f.name || "", img: f.img || "", sub: f.sub || "" });
          added++;
        }
      });
      saveFavs(list);
      updateFavNav();
      renderFavorites();
      toast(added ? `Imported ${added} item${added === 1 ? "" : "s"}` : "Nothing new to import");
    } catch { toast("Couldn't read that file"); }
  };
  reader.readAsText(file);
  e.target.value = "";
}
function renderFavorites() {
  const favs = loadFavs();
  const box = $("#favContent");
  if (!box) return;
  const hasWatch = Object.keys(loadWatch()).length > 0;
  if (!favs.length && !hasWatch) {
    box.innerHTML = `<div class="empty-list"><span class="big">⭐</span>
      Your list is empty.<br>Click the ★ on any character or anime card to save it here,
      or set a watch status from an anime's page.</div>`;
    return;
  }
  box.innerHTML = `
    <div class="fav-toolbar">
      <input type="text" id="favFilter" placeholder="Filter your list…" aria-label="Filter My List" />
      <span class="count">${favs.length} saved</span>
      <button class="btn btn-outline" id="favExport" type="button">⬇ Export</button>
      <button class="btn btn-outline" id="favImport" type="button">⬆ Import</button>
      <input type="file" id="favImportFile" accept="application/json" hidden />
    </div>
    ${watchlistHTML()}
    <div id="favGrids"></div>`;
  const fi = $("#favFilter");
  fi.value = favFilter;
  fi.addEventListener("input", () => { favFilter = fi.value.trim(); renderFavGrids(); });
  $("#favExport").addEventListener("click", exportFavs);
  $("#favImport").addEventListener("click", () => $("#favImportFile").click());
  $("#favImportFile").addEventListener("change", importFavs);
  renderFavGrids();
}

/* ---------- Views (Home / Characters / All Anime / News / Identify / My List) ---------- */
let currentView = "home";
// Map a URL hash (#characters, #identify…) to a view name, and back.
const HASH_TO_VIEW = { home: "home", characters: "characters", anime: "characters", browse: "browse", news: "news", upload: "upload", identify: "upload", favorites: "favorites", mylist: "favorites", calendar: "calendar", quiz: "quiz", chat: "chat" };
const VIEW_TO_HASH = { home: "home", characters: "characters", browse: "browse", news: "news", upload: "identify", favorites: "favorites", calendar: "calendar", quiz: "quiz", chat: "chat" };

function parseHash() {
  const raw = decodeURIComponent(location.hash.slice(1));
  const [head, idStr] = raw.split("/");
  return { head: (head || "").toLowerCase(), id: idStr && /^\d+$/.test(idStr) ? Number(idStr) : null };
}
function setHash(hash) { if (location.hash !== hash) history.replaceState(null, "", hash || location.pathname); }

// Act on the URL hash: open a specific character, a specific anime, or a view.
function applyHash() {
  const { head, id } = parseHash();
  if (head === "character" && id) { openCharacter(id); return; }
  if (!$("#modal").hidden) closeModal();
  if ((head === "characters" || head === "anime") && id) { showView("characters"); selectAnime({ id }); return; }
  const view = HASH_TO_VIEW[head];
  if (view) { if (view !== currentView) showView(view); }
  else if (!head && currentView !== "home") showView("home");
}

function showView(name) {
  const changed = name !== currentView;
  currentView = name;
  const base = VIEW_TO_HASH[name] || name;
  const cur = parseHash();
  if (!(cur.head === base && cur.id)) setHash("#" + base);   // keep an existing id-qualified hash
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== `view-${name}`));
  document.querySelectorAll("#mainNav button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (name === "browse" && !browse.started) startBrowse();
  if (name === "news" && !news.loaded) loadNews();
  if (name === "favorites") renderFavorites();
  if (name === "calendar") loadCalendar();
  if (name === "chat") { renderChat(); setTimeout(() => $("#chatInput")?.focus(), 0); }
  $("#mainNav")?.classList.remove("open");   // collapse the mobile menu on navigation
  if (name === "characters") {
    if (!state.anime && !state.requestToken) selectAnime({ id: CATEGORIES[0].id });
    else if (changed && state.anime) applyTheme(state.anime);
  }
  if (name === "home" && changed && home.themeAnime) applyTheme(home.themeAnime);
}

/* ---------- Home: recently airing anime + latest episodes ---------- */
const MEDIA_FIELDS = `id title { romaji english } format seasonYear episodes averageScore popularity isAdult
                      bannerImage coverImage { large extraLarge color }`;
const AIRING_QUERY = `
query ($page: Int, $from: Int, $to: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME_DESC) {
      episode
      airingAt
      media { ${MEDIA_FIELDS} }
    }
  }
}`;
const RANGE_QUERY = `
query ($page: Int, $from: FuzzyDateInt, $to: FuzzyDateInt) {
  Page(page: $page, perPage: 30) {
    pageInfo { hasNextPage }
    media(type: ANIME, isAdult: false, startDate_greater: $from, startDate_lesser: $to, sort: POPULARITY_DESC) {
      ${MEDIA_FIELDS}
      nextAiringEpisode { episode }
    }
  }
}`;

const SHOW_STEP = 30;
const home = {
  schedules: [],          // episodes aired in the last 7 days, newest first
  period: "day",
  lists: {},              // period -> [{ media, tag }]
  ranges: {},             // month/year -> { page, hasNext }
  shown: 0,
  episodesShown: 0,
  themeAnime: null,
};

const ymd = (d) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();

const PERIODS = {
  day:   { note: (n) => `${n} anime aired a new episode in the last 24 hours, most popular first` },
  week:  { note: (n) => `${n} anime aired new episodes in the last 7 days, most popular first` },
  month: { note: () => "Anime that premiered in the last 30 days, most popular first",
           range: () => ({ from: ymd(new Date(Date.now() - 30 * 864e5)), to: ymd(new Date()) }) },
  year:  { note: () => `Anime released in ${new Date().getFullYear()} so far, most popular first`,
           range: () => ({ from: new Date().getFullYear() * 10000, to: ymd(new Date()) }) },
};

async function loadHome() {
  const now = Math.floor(Date.now() / 1000);
  $("#airingGrid").innerHTML = skeletonGrid("anime", 10);
  $("#episodeList").innerHTML = skeletonGrid("news", 6);
  try {
    let page = 0, hasNext = true, all = [];
    while (hasNext && page < 8) {       // ~100-250 episodes a week → 2-5 requests
      page++;
      const { Page } = await anilist(AIRING_QUERY, { page, from: now - 7 * 86400, to: now });
      hasNext = Page.pageInfo.hasNextPage;
      all = all.concat(Page.airingSchedules);
    }
    home.schedules = all.filter((s) => s.media && !s.media.isAdult);

    // One entry per anime with its latest episode, sorted by popularity
    const uniqueSince = (since) => {
      const seen = new Map();
      home.schedules.forEach((s) => { if (s.airingAt > since && !seen.has(s.media.id)) seen.set(s.media.id, s); });
      return [...seen.values()]
        .sort((a, b) => (b.media.popularity || 0) - (a.media.popularity || 0))
        .map((s) => ({ media: s.media, tag: `Ep ${s.episode} · ${timeAgo(s.airingAt)}` }));
    };
    home.lists.day = uniqueSince(now - 86400);
    home.lists.week = uniqueSince(now - 7 * 86400);

    showPeriod(home.period);
    renderEpisodes(true);
  } catch (err) {
    $("#airingGrid").innerHTML = retryBox(err.message, "loadHome()");
    $("#episodeList").innerHTML = "";
  }
}

async function showPeriod(period) {
  home.period = period;
  document.querySelectorAll("#airingTabs button").forEach((b) => b.classList.toggle("active", b.dataset.period === period));
  const grid = $("#airingGrid");

  if (!home.lists[period]) {           // month / year come from a date-range query
    grid.innerHTML = skeletonGrid("anime", 10);
    $("#airingMore").hidden = true;
    $("#airingNote").textContent = "";
    try {
      await fetchRangePage(period);
    } catch (err) {
      if (home.period === period) grid.innerHTML = `<p class="error">⚠ ${escapeHtml(err.message)}</p>`;
      return;
    }
    if (home.period !== period) return;  // user clicked another tab meanwhile
  }

  const list = home.lists[period];
  home.shown = Math.min(SHOW_STEP, list.length);
  $("#airingNote").textContent = PERIODS[period].note(list.length);
  grid.innerHTML = list.length
    ? list.slice(0, home.shown).map((x, i) => animeCard(x.media, i, x.tag)).join("")
    : '<p class="status">Nothing aired in this period.</p>';
  updateAiringMore();

  // Background follows the top anime of the selected period
  if (list[0]) {
    home.themeAnime = list[0].media;
    if (currentView === "home") applyTheme(list[0].media);
  }
}

async function fetchRangePage(period) {
  const r = home.ranges[period] || (home.ranges[period] = { page: 0, hasNext: true });
  const { Page } = await anilist(RANGE_QUERY, { ...PERIODS[period].range(), page: r.page + 1 });
  r.page++;
  r.hasNext = Page.pageInfo.hasNextPage;
  const items = Page.media.map((m) => ({
    media: m,
    tag: m.nextAiringEpisode ? `Airing · ep ${m.nextAiringEpisode.episode} next` : null,
  }));
  home.lists[period] = (home.lists[period] || []).concat(items);
}

function updateAiringMore() {
  const list = home.lists[home.period] || [];
  const r = home.ranges[home.period];
  $("#airingMore").hidden = !(home.shown < list.length || r?.hasNext);
}

async function airingMore() {
  const period = home.period;
  const btn = $("#airingMore");
  const list = home.lists[period];
  if (home.shown >= list.length && home.ranges[period]?.hasNext) {
    btn.disabled = true;
    try { await fetchRangePage(period); } catch (err) { $("#airingNote").textContent = `⚠ ${err.message}`; }
    btn.disabled = false;
    if (home.period !== period) return;
  }
  const all = home.lists[period];
  const next = Math.min(home.shown + SHOW_STEP, all.length);
  $("#airingGrid").insertAdjacentHTML("beforeend",
    all.slice(home.shown, next).map((x, i) => animeCard(x.media, i, x.tag)).join(""));
  home.shown = next;
  updateAiringMore();
}

function renderEpisodes(reset) {
  const list = home.schedules;
  const box = $("#episodeList");
  if (reset) { home.episodesShown = 0; box.innerHTML = ""; }
  if (!list.length) { box.innerHTML = '<p class="status">No episodes aired in the last week.</p>'; return; }
  const next = Math.min(home.episodesShown + 24, list.length);
  const now = Date.now() / 1000;
  box.insertAdjacentHTML("beforeend", list.slice(home.episodesShown, next).map((s, i) => `
    <div class="episode" data-anime="${s.media.id}" style="animation-delay:${i * 20}ms">
      <img src="${escapeHtml(coverUrl(s.media))}" alt="" loading="lazy" />
      <div>
        <div class="t">${escapeHtml(displayTitle(s.media.title))}</div>
        <div class="e">${now - s.airingAt < 6 * 3600 ? '<span class="new-dot"></span>' : ""}<b>Episode ${s.episode}${s.media.episodes ? ` / ${s.media.episodes}` : ""}</b>
          <span> · ${timeAgo(s.airingAt)}</span></div>
      </div>
    </div>`).join(""));
  home.episodesShown = next;
  $("#episodesMore").hidden = next >= list.length;
}

/* ---------- Browse the full anime catalogue ---------- */
const BROWSE_QUERY = `
query ($page: Int, $search: String, $genre: String, $year: Int, $season: MediaSeason,
       $format: MediaFormat, $status: MediaStatus, $sort: [MediaSort], $startAfter: FuzzyDateInt) {
  Page(page: $page, perPage: 30) {
    pageInfo { total hasNextPage }
    media(type: ANIME, isAdult: false, search: $search, genre: $genre, seasonYear: $year,
          season: $season, format: $format, status: $status, sort: $sort,
          startDate_greater: $startAfter) {
      id
      title { romaji english }
      coverImage { large extraLarge }
      format
      seasonYear
      episodes
      averageScore
    }
  }
}`;

const browse = { started: false, page: 0, hasNext: false, vars: {}, token: 0 };

async function setupBrowseFilters() {
  const yearSel = $("#bYear");
  const thisYear = new Date().getFullYear();
  for (let y = thisYear + 1; y >= 1917; y--) yearSel.add(new Option(y, y));
  try {
    const { GenreCollection } = await anilist("{ GenreCollection }");
    GenreCollection.filter((g) => g !== "Hentai").forEach((g) => $("#bGenre").add(new Option(g, g)));
  } catch { /* genres are optional */ }
}

function readBrowseFilters() {
  const v = (id) => $(id).value || null;
  const search = v("#bSearch");
  const sort = $("#bSort").value;
  return {
    search,
    genre: v("#bGenre"),
    year: v("#bYear") ? Number(v("#bYear")) : null,
    season: v("#bSeason"),
    format: v("#bFormat"),
    status: v("#bStatus"),
    sort: search ? ["SEARCH_MATCH", sort] : [sort],
    // "Oldest first" would otherwise start with anime whose date is unknown
    startAfter: sort === "START_DATE" ? 10000000 : null,
  };
}

function startBrowse() {
  browse.started = true;
  browse.vars = readBrowseFilters();
  browse.page = 0;
  browse.token++;
  $("#animeGrid").innerHTML = skeletonGrid("anime", 12);
  $("#browseCount").textContent = "";
  browseNext();
}

async function browseNext() {
  const token = browse.token;
  const firstLoad = browse.page === 0;
  $("#browseMore").hidden = true;
  $("#browseStatus").innerHTML = firstLoad ? "" : '<div class="spinner"></div>';
  try {
    const { Page } = await anilist(BROWSE_QUERY, { ...browse.vars, page: browse.page + 1 });
    if (token !== browse.token) return;
    browse.page++;
    browse.hasNext = Page.pageInfo.hasNextPage;
    const total = Page.pageInfo.total;   // AniList caps this at 5000
    if (firstLoad) $("#animeGrid").innerHTML = "";   // clear the skeletons
    const start = $("#animeGrid").children.length;
    $("#animeGrid").insertAdjacentHTML("beforeend", Page.media.map((m, i) => animeCard(m, start + i)).join(""));
    const shown = start + Page.media.length;
    $("#browseCount").textContent = !shown ? "" : total && total < 5000
      ? `Showing ${shown} of ${total.toLocaleString()} anime`
      : `Showing ${shown} anime · thousands more available, keep loading or use the filters`;
    $("#browseMore").hidden = !browse.hasNext;
    $("#browseStatus").textContent = Page.media.length || start ? "" : "No anime match these filters.";
  } catch (err) {
    if (token === browse.token) {
      if (firstLoad) $("#animeGrid").innerHTML = "";
      $("#browseStatus").innerHTML = `<span class="error">⚠ ${escapeHtml(err.message)}</span>`;
    }
  }
}

function animeCard(m, i, tag = null) {
  const meta = [m.format?.replace("_", " "), m.seasonYear, m.episodes ? `${m.episodes} ep` : null].filter(Boolean).join(" · ");
  const title = displayTitle(m.title);
  const cover = coverUrl(m);
  return `
    <article class="card anime-card" data-anime="${m.id}" tabindex="0" role="button"
             aria-label="View characters of ${escapeHtml(title)}" style="animation-delay:${(i % 30) * 25}ms">
      ${favButton("anime", m.id, title, cover, meta)}
      ${m.averageScore ? `<span class="score">⭐ ${m.averageScore}%</span>` : ""}
      <img src="${escapeHtml(cover)}" alt="${escapeHtml(title)}" loading="lazy" />
      <div class="info">
        <div class="name">${escapeHtml(title)}</div>
        <div class="meta">${escapeHtml(meta)}</div>
        ${tag ? `<div class="ep-tag">${escapeHtml(tag)}</div>` : ""}
      </div>
    </article>`;
}

/* ---------- Daily anime news (served by server.py) ---------- */
const news = { loaded: false, items: [], source: "ALL", filter: "" };

async function loadNews(refresh = false) {
  const list = $("#newsList");
  if (!news.items.length || refresh) list.innerHTML = skeletonGrid("news", 6);
  try {
    const res = await fetch(`/api/news${refresh ? "?refresh=1" : ""}`);
    if (!res.ok) throw new Error();
    const data = await res.json();
    news.items = data.items;
    news.loaded = true;
    const when = new Date(data.updated * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    $("#newsUpdated").textContent = `${data.items.length} stories from Anime News Network and MyAnimeList · updated at ${when}`
      + (data.errors.length ? ` · ⚠ ${data.errors.length} source(s) unavailable` : "");
    renderNews();
    renderTicker();
    renderTopNews();
  } catch {
    $("#topNews").innerHTML = '<p class="error">⚠ Top news needs the included server: run <code>python server.py</code> and open http://127.0.0.1:8080</p>';
    list.innerHTML = `<p class="error">⚠ Couldn't load news. Start the site with <code>python server.py</code>
      (news needs the included server) and open http://127.0.0.1:8080</p>
      <div class="center"><button class="btn" type="button" onclick="loadNews(true)">↻ Try again</button></div>`;
  }
}

/* ---------- Unified search suggestions (anime + characters) ---------- */
const SEARCH_SUGGEST_QUERY = `
query ($q: String) {
  anime: Page(perPage: 6) {
    media(search: $q, type: ANIME, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
      id title { romaji english } coverImage { medium } seasonYear format
    }
  }
  chars: Page(perPage: 6) {
    characters(search: $q, sort: [SEARCH_MATCH, FAVOURITES_DESC]) {
      id name { full native } image { medium }
    }
  }
}`;

const suggest = { items: [], active: -1, token: 0, timer: null };

function closeSuggest() {
  const box = $("#searchSuggest");
  box.hidden = true;
  box.innerHTML = "";
  suggest.items = [];
  suggest.active = -1;
  $("#searchInput").setAttribute("aria-expanded", "false");
}

function renderSuggest(anime, chars) {
  const box = $("#searchSuggest");
  suggest.items = [];
  let html = "";
  if (anime.length) {
    html += `<div class="suggest-head">Anime</div>`;
    anime.forEach((m) => {
      const idx = suggest.items.length;
      suggest.items.push({ kind: "anime", id: m.id });
      html += `<button class="suggest-item" type="button" role="option" data-idx="${idx}">
        <img src="${escapeHtml(m.coverImage?.medium || "")}" alt="" />
        <span><span class="s-name">${escapeHtml(displayTitle(m.title))}</span>
        <span class="s-sub">${escapeHtml([m.format?.replace("_", " "), m.seasonYear].filter(Boolean).join(" · "))}</span></span></button>`;
    });
  }
  if (chars.length) {
    html += `<div class="suggest-head">Characters</div>`;
    chars.forEach((c) => {
      const idx = suggest.items.length;
      suggest.items.push({ kind: "char", id: c.id });
      html += `<button class="suggest-item" type="button" role="option" data-idx="${idx}">
        <img src="${escapeHtml(c.image?.medium || "")}" alt="" />
        <span><span class="s-name">${escapeHtml(c.name.full)}</span>
        <span class="s-sub">${escapeHtml(c.name.native || "Character")}</span></span></button>`;
    });
  }
  if (!html) html = `<div class="suggest-head">No matches</div>`;
  box.innerHTML = html;
  box.hidden = false;
  suggest.active = -1;
  $("#searchInput").setAttribute("aria-expanded", "true");
}

async function runSuggest(q) {
  const token = ++suggest.token;
  try {
    const data = await anilist(SEARCH_SUGGEST_QUERY, { q });
    if (token !== suggest.token) return;
    renderSuggest(data.anime?.media || [], data.chars?.characters || []);
  } catch {
    if (token === suggest.token) closeSuggest();
  }
}

function chooseSuggest(idx) {
  const item = suggest.items[idx];
  if (!item) return;
  closeSuggest();
  if (item.kind === "anime") { selectAnime({ id: item.id }); showView("characters"); }
  else openCharacter(item.id);
}

function moveSuggest(delta) {
  const btns = [...$("#searchSuggest").querySelectorAll(".suggest-item")];
  if (!btns.length) return;
  suggest.active = (suggest.active + delta + btns.length) % btns.length;
  btns.forEach((b, i) => b.classList.toggle("active", i === suggest.active));
  btns[suggest.active]?.scrollIntoView({ block: "nearest" });
}

function dayLabel(ts) {
  const d = new Date(ts * 1000);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

function timeAgo(ts) {
  const s = Date.now() / 1000 - ts;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ts * 1000).toLocaleDateString();
}

function renderNews() {
  const q = news.filter.toLowerCase();
  const items = news.items.filter((n) =>
    (news.source === "ALL" || n.source === news.source) &&
    (!q || `${n.title} ${n.summary} ${n.category}`.toLowerCase().includes(q)));

  if (!items.length) { $("#newsList").innerHTML = '<p class="status">No news matches your search.</p>'; return; }

  // Group stories by day
  const groups = new Map();
  items.forEach((n) => {
    const label = dayLabel(n.time);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(n);
  });

  let i = 0;
  $("#newsList").innerHTML = [...groups].map(([label, list]) => `
    <h3 class="news-day">${escapeHtml(label)}</h3>
    <div class="news-grid">
      ${list.map((n) => `
        <a class="news-card" href="${escapeHtml(n.link)}" target="_blank" rel="noopener" style="animation-delay:${Math.min(i++, 15) * 30}ms">
          <div class="thumb" ${n.image ? `style="background-image:url('${escapeHtml(n.image)}')"` : ""}>${n.image ? "" : n.source === "MyAnimeList" ? "MAL" : "ANN"}</div>
          <div class="body">
            <div class="src"><b>${escapeHtml(n.source)}</b><span>${timeAgo(n.time)}</span>${n.category ? `<span>· ${escapeHtml(n.category)}</span>` : ""}</div>
            <h3>${escapeHtml(n.title)}</h3>
            <p>${escapeHtml(n.summary)}</p>
          </div>
        </a>`).join("")}
    </div>`).join("");
}

// Front page: newest story with a picture as the big lead, then the next 5 headlines
function renderTopNews() {
  const box = $("#topNews");
  if (!news.items.length) { box.innerHTML = '<p class="status">No news available right now.</p>'; return; }

  const recent = news.items.filter((n) => Date.now() / 1000 - n.time < 2 * 86400);
  const lead = recent.find((n) => n.image) || news.items[0];
  const side = news.items.filter((n) => n !== lead).slice(0, 5);
  const bg = (img) => img ? `background-image:url('${escapeHtml(img)}')` : "background-image:linear-gradient(135deg, color-mix(in srgb, var(--accent) 60%, #111), #15151f)";

  box.innerHTML = `
    <a class="lead-story" href="${escapeHtml(lead.link)}" target="_blank" rel="noopener" style="${bg(lead.image)}">
      <div class="body">
        <span class="tag">${dayLabel(lead.time) === "Today" ? "Breaking today" : "Top story"}</span>
        <h3>${escapeHtml(lead.title)}</h3>
        <p>${escapeHtml(lead.summary)}</p>
        <div class="src"><b>${escapeHtml(lead.source)}</b> · ${timeAgo(lead.time)}</div>
      </div>
    </a>
    <div class="side-stories">
      ${side.map((n, i) => `
        <a class="side-story" href="${escapeHtml(n.link)}" target="_blank" rel="noopener">
          ${n.image ? `<div class="img" style="${bg(n.image)}"></div>` : `<span class="num">${i + 1}</span>`}
          <div>
            <h4>${escapeHtml(n.title)}</h4>
            <div class="src"><b>${escapeHtml(n.source)}</b> · ${timeAgo(n.time)}</div>
          </div>
        </a>`).join("")}
    </div>`;
}

function renderTicker() {
  const top = news.items.slice(0, 12);
  if (!top.length) return;
  $("#tickerItems").innerHTML = top.map((n) =>
    `<a href="${escapeHtml(n.link)}" target="_blank" rel="noopener">🔥 ${escapeHtml(n.title)}</a>`).join("");
  $("#ticker").hidden = false;
}

/* ---------- Surprise me: open a random popular anime ---------- */
const RANDOM_QUERY = `query ($page: Int) {
  Page(page: $page, perPage: 1) { media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) { id } }
}`;
async function surpriseMe() {
  const btn = $("#surpriseBtn");
  btn.disabled = true;
  try {
    const { Page } = await anilist(RANDOM_QUERY, { page: 1 + Math.floor(Math.random() * 500) });
    const m = Page.media[0];
    if (m) { showView("characters"); selectAnime({ id: m.id }); }
  } catch { toast("Couldn't pick a random anime — try again"); }
  finally { btn.disabled = false; }
}

/* ---------- Modal helpers: show + focus trap ---------- */
let lastFocused = null;
function showModal() {
  lastFocused = document.activeElement;
  $("#modal").hidden = false;
  document.body.style.overflow = "hidden";
  setTimeout(() => $("#modalClose")?.focus(), 0);
}
function trapFocus(e) {
  if (e.key !== "Tab") return;
  const f = $("#modal").querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/* ---------- Image lightbox ---------- */
function openLightbox(src) { $("#lightboxImg").src = src; $("#lightbox").hidden = false; }
function closeLightbox() { $("#lightbox").hidden = true; $("#lightboxImg").src = ""; }

/* ---------- Settings panel ---------- */
function openSettings() {
  $("#setTitleLang").value = settings.titleLang;
  $("#setVaLang").value = settings.vaLang;
  $("#setSpoilers").checked = settings.spoilers;
  $("#settingsPanel").hidden = false;
}
function applySettings(prevVaLang) {
  saveSettings();
  if (settings.vaLang !== prevVaLang) characterCache.clear();   // VA list is baked into the cached character
  renderRecent();
  if (currentView === "characters" && state.anime) { renderHero(state.anime); renderCharacters(); }
  if (currentView === "favorites") renderFavorites();
}

/* ---------- Anime & character of the day ---------- */
function plainDesc(text, n = 150) {
  const t = (text || "").replace(/~!.*?!~/gs, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, "") + "…" : t;
}
const SPOTLIGHT_QUERY = `query ($page: Int) {
  Page(page: $page, perPage: 1) {
    media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) {
      ${MEDIA_FIELDS} description(asHtml: false)
      characters(perPage: 8, sort: [ROLE, FAVOURITES_DESC]) { edges { node { id name { full native } image { large } } } }
    }
  }
}`;
async function loadSpotlight() {
  const sec = $("#spotlightSection"), box = $("#spotlight");
  const day = Math.floor(Date.now() / 86400000);
  try {
    const { Page } = await anilist(SPOTLIGHT_QUERY, { page: (day % 200) + 1 });
    const m = Page.media[0];
    if (!m) { sec.hidden = true; return; }
    const edges = m.characters?.edges || [];
    const ch = edges.length ? edges[day % edges.length].node : null;
    box.innerHTML = `
      <button class="spot-card" data-anime="${m.id}" type="button">
        <img src="${escapeHtml(coverUrl(m))}" alt="" />
        <span><span class="sk">Anime of the day</span><span class="st">${escapeHtml(displayTitle(m.title))}</span>
        <span class="sd">${escapeHtml(plainDesc(m.description))}</span></span>
      </button>
      ${ch ? `<button class="spot-card" data-char="${ch.id}" type="button">
        <img src="${escapeHtml(ch.image?.large || "")}" alt="" />
        <span><span class="sk">Character of the day</span><span class="st">${escapeHtml(ch.name.full)}</span>
        <span class="sd">${escapeHtml(ch.name.native || "")} · from ${escapeHtml(displayTitle(m.title))}</span></span>
      </button>` : ""}`;
    sec.hidden = false;
  } catch { sec.hidden = true; }
}

/* ---------- Airing calendar (next 7 days, live countdown) ---------- */
const CAL_QUERY = `query ($page: Int, $from: Int, $to: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME) {
      episode airingAt media { ${MEDIA_FIELDS} }
    }
  }
}`;
const calendar = { loaded: false, items: [], timer: null };
function fmtCountdown(sec) {
  if (sec <= 0) return "airing now";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
async function loadCalendar() {
  if (calendar.loaded) { renderCalendar(); return; }
  const body = $("#calendarBody");
  body.innerHTML = '<div class="spinner"></div>';
  const now = Math.floor(Date.now() / 1000);
  try {
    let page = 0, hasNext = true, all = [];
    while (hasNext && page < 6) {
      page++;
      const { Page } = await anilist(CAL_QUERY, { page, from: now, to: now + 7 * 86400 });
      hasNext = Page.pageInfo.hasNextPage;
      all = all.concat(Page.airingSchedules);
    }
    calendar.items = all.filter((s) => s.media && !s.media.isAdult);
    calendar.loaded = true;
    renderCalendar();
  } catch (err) { body.innerHTML = retryBox(err.message, "loadCalendar()"); }
}
function renderCalendar() {
  const body = $("#calendarBody");
  if (!calendar.items.length) { body.innerHTML = '<p class="status">Nothing scheduled in the next 7 days.</p>'; return; }
  const now = Date.now() / 1000;
  const groups = new Map();
  calendar.items.slice().sort((a, b) => a.airingAt - b.airingAt).forEach((s) => {
    const label = dayLabel(s.airingAt);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(s);
  });
  body.innerHTML = [...groups].map(([label, list]) => `
    <div class="cal-day"><h3>${escapeHtml(label)}</h3><div class="cal-row">${list.map((s) => `
      <button class="cal-item" data-anime="${s.media.id}" type="button">
        <img src="${escapeHtml(coverUrl(s.media))}" alt="" loading="lazy" />
        <div><div class="ct">${escapeHtml(displayTitle(s.media.title))}</div>
        <div class="cc">Ep ${s.episode} · <span class="cd" data-airing="${s.airingAt}">${fmtCountdown(s.airingAt - now)}</span></div></div>
      </button>`).join("")}</div></div>`).join("");
  clearInterval(calendar.timer);
  calendar.timer = setInterval(() => {
    if (currentView !== "calendar") { clearInterval(calendar.timer); return; }
    const t = Date.now() / 1000;
    document.querySelectorAll("#calendarBody [data-airing]").forEach((el) => {
      el.textContent = fmtCountdown(Number(el.dataset.airing) - t);
    });
  }, 60000);
}

/* ---------- Quiz: guess the character ---------- */
const QUIZ_POOL_QUERY = `query ($page: Int) {
  Page(page: $page, perPage: 50) { characters(sort: FAVOURITES_DESC) { id name { full } image { large } } }
}`;
const quiz = { pool: [], score: 0, streak: 0, best: 0, answered: false };
async function startQuiz() {
  const body = $("#quizBody");
  body.innerHTML = '<div class="spinner"></div>';
  try {
    if (quiz.pool.length < 20) {
      const { Page } = await anilist(QUIZ_POOL_QUERY, { page: 1 + Math.floor(Math.random() * 6) });
      quiz.pool = (Page.characters || []).filter((c) => c.image?.large && c.name?.full);
    }
    nextQuiz();
  } catch (err) { body.innerHTML = retryBox(err.message, "startQuiz()"); }
}
function renderQuizScore() {
  $("#quizScore").innerHTML = `Score <b>${quiz.score}</b> · Streak ${quiz.streak} · Best ${quiz.best}`;
}
function nextQuiz() {
  const pool = quiz.pool;
  if (pool.length < 4) { $("#quizBody").innerHTML = '<p class="status">Not enough data for a quiz right now.</p>'; return; }
  quiz.answered = false;
  const picks = new Set();
  while (picks.size < 4) picks.add(Math.floor(Math.random() * pool.length));
  const opts = [...picks].map((i) => pool[i]);
  const correct = opts[Math.floor(Math.random() * opts.length)];
  renderQuizScore();
  const body = $("#quizBody");
  body.dataset.correctId = correct.id;
  body.innerHTML = `<div class="quiz-card">
    <img class="quiz-img zoomable" src="${escapeHtml(correct.image.large)}" alt="Mystery character" />
    <div class="quiz-options">${opts.map((o) =>
      `<button class="quiz-opt" type="button" data-correct="${o.id === correct.id}">${escapeHtml(o.name.full)}</button>`).join("")}</div>
    <div class="quiz-next"></div></div>`;
}
function answerQuiz(btn) {
  if (quiz.answered) return;
  quiz.answered = true;
  const correctId = $("#quizBody").dataset.correctId;
  const right = btn.dataset.correct === "true";
  document.querySelectorAll(".quiz-opt").forEach((b) => { b.disabled = true; if (b.dataset.correct === "true") b.classList.add("correct"); });
  if (right) { quiz.score++; quiz.streak++; quiz.best = Math.max(quiz.best, quiz.streak); }
  else { btn.classList.add("wrong"); quiz.streak = 0; }
  renderQuizScore();
  $("#quizBody .quiz-next").innerHTML =
    `<button class="btn" id="quizNext" type="button">Next →</button>
     <button class="btn btn-outline" data-char="${correctId}" type="button">About them</button>`;
  $("#quizNext").addEventListener("click", nextQuiz);
}

/* ---------- Watch-status tracker ---------- */
const WATCH_KEY = "animeverse:watch";
const WATCH_STATUS = { "": "— Not tracked", plan: "📌 Plan to watch", watching: "▶ Watching", completed: "✅ Completed", dropped: "✖ Dropped" };
function loadWatch() { try { return JSON.parse(localStorage.getItem(WATCH_KEY)) || {}; } catch { return {}; } }
function saveWatch(w) { try { localStorage.setItem(WATCH_KEY, JSON.stringify(w)); } catch {} }
function getWatch(id) { return loadWatch()[id] || null; }
function setWatch(id, data) {
  const w = loadWatch();
  if (!data || !data.status) delete w[id]; else w[id] = { ...w[id], ...data };
  saveWatch(w);
}
function renderWatchControl(info) {
  const el = $("#watchControl");
  if (!el) return;
  const rec = getWatch(info.id) || {};
  const total = info.episodes || rec.total || 0;
  const status = rec.status || "";
  el.innerHTML = `<select id="watchSelect" aria-label="Watch status">
      ${Object.entries(WATCH_STATUS).map(([v, l]) => `<option value="${v}" ${v === status ? "selected" : ""}>${escapeHtml(l)}</option>`).join("")}
    </select>${status === "watching" ? `<span class="watch-prog">
      <button type="button" id="watchMinus" aria-label="Watched one less">−</button>
      <span id="watchProg">${rec.progress || 0}${total ? ` / ${total}` : ""}</span>
      <button type="button" id="watchPlus" aria-label="Watched one more">+</button></span>` : ""}`;
  $("#watchSelect").addEventListener("change", (e) => {
    const s = e.target.value;
    setWatch(info.id, s ? { status: s, name: displayTitle(info.title), img: info.coverImage?.extraLarge || info.coverImage?.large, total } : null);
    renderWatchControl(info);
  });
  const step = (d) => {
    const r = getWatch(info.id) || { status: "watching", name: displayTitle(info.title), img: info.coverImage?.extraLarge || info.coverImage?.large, total };
    r.progress = Math.max(0, Math.min(total || 9999, (r.progress || 0) + d));
    setWatch(info.id, r);
    renderWatchControl(info);
  };
  $("#watchMinus")?.addEventListener("click", () => step(-1));
  $("#watchPlus")?.addEventListener("click", () => step(1));
}
function watchlistHTML() {
  const w = loadWatch();
  const ids = Object.keys(w);
  if (!ids.length) return "";
  let html = '<div class="fav-section-label">Watch list</div>';
  ["watching", "plan", "completed", "dropped"].forEach((st) => {
    const items = ids.filter((id) => w[id].status === st);
    if (!items.length) return;
    html += `<div class="wl-status">${escapeHtml(WATCH_STATUS[st])}</div><div class="anime-grid">` +
      items.map((id) => {
        const e = w[id];
        const pct = e.total ? Math.round((100 * (e.progress || 0)) / e.total) : 0;
        return `<article class="card anime-card" data-anime="${escapeHtml(id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(e.name || "")}">
          <img src="${escapeHtml(e.img || "")}" alt="${escapeHtml(e.name || "")}" loading="lazy" />
          <div class="info"><div class="name">${escapeHtml(e.name || "")}</div>
          ${st === "watching" && e.total
            ? `<div class="meta">${e.progress || 0} / ${e.total} eps</div><div class="wl-bar"><div style="width:${pct}%"></div></div>`
            : `<div class="meta">${escapeHtml(WATCH_STATUS[st])}</div>`}</div>
        </article>`;
      }).join("") + `</div>`;
  });
  return html;
}

/* ---------- Chat with Claude (streaming, multi-turn) ---------- */
const chat = { messages: [], busy: false };
function renderChat() {
  const win = $("#chatWindow");
  if (!win) return;
  if (!chat.messages.length) { win.innerHTML = '<p class="chat-empty">Ask me anything about anime — recommendations, lore, comparisons…</p>'; return; }
  win.innerHTML = chat.messages.map((m) =>
    `<div class="bubble ${m.role === "user" ? "user" : "bot"}">${m.role === "user" ? escapeHtml(m.content) : (m.content ? mdLite(m.content) : '<span class="typing"></span>')}</div>`).join("");
  win.scrollTop = win.scrollHeight;
}
async function sendChat(text) {
  text = (text || "").trim();
  if (!text || chat.busy) return;
  chat.busy = true;
  chat.messages.push({ role: "user", content: text });
  chat.messages.push({ role: "assistant", content: "" });
  const idx = chat.messages.length - 1;
  renderChat();
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: chat.messages.slice(0, idx), spoilers: settings.spoilers }),
    });
    if ((res.headers.get("Content-Type") || "").includes("application/json")) {
      const d = await res.json();
      throw new Error(d.reason || "Chat unavailable.");
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 2);
        if (!line.startsWith("data:")) continue;
        const payload = JSON.parse(line.slice(5).trim());
        if (payload.done) continue;
        if (payload.error) chat.messages[idx].content += (chat.messages[idx].content ? "\n\n" : "") + "⚠ " + (payload.reason || payload.error);
        else if (payload.text) chat.messages[idx].content += payload.text;
        renderChat();
      }
    }
    if (!chat.messages[idx].content) chat.messages[idx].content = "(no answer)";
    renderChat();
  } catch (err) {
    chat.messages[idx].content = "⚠ " + err.message;
    renderChat();
  } finally {
    chat.busy = false;
  }
}

/* ---------- Event wiring ---------- */
function init() {
  applyStoredTheme();
  updateFavNav();
  renderRecent();
  renderIdentifyHistory();
  renderTabs();
  setupBrowseFilters();
  loadNews();   // fills the top news + headline ticker straight away

  $("#themeToggle").addEventListener("click", () => {
    setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark");
  });
  $("#surpriseBtn").addEventListener("click", surpriseMe);
  $("#shareAnime").addEventListener("click", () => {
    if (state.anime) copyLink("#characters/" + state.anime.id, "Anime link copied");
  });
  $("#clearRecent").addEventListener("click", () => {
    try { localStorage.removeItem(RECENT_KEY); } catch {}
    renderRecent();
  });

  const toTop = $("#toTop");
  window.addEventListener("scroll", () => { toTop.hidden = window.scrollY < 500; }, { passive: true });
  toTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }

  loadSpotlight();

  // Settings panel
  $("#settingsBtn").addEventListener("click", openSettings);
  $("#settingsClose").addEventListener("click", () => { $("#settingsPanel").hidden = true; });
  $("#settingsPanel").addEventListener("click", (e) => { if (e.target.id === "settingsPanel") $("#settingsPanel").hidden = true; });
  $("#setTitleLang").addEventListener("change", (e) => { settings.titleLang = e.target.value; applySettings(settings.vaLang); });
  $("#setVaLang").addEventListener("change", (e) => { const prev = settings.vaLang; settings.vaLang = e.target.value; applySettings(prev); });
  $("#setSpoilers").addEventListener("change", (e) => { settings.spoilers = e.target.checked; applySettings(settings.vaLang); });

  // Lightbox
  $("#lightbox").addEventListener("click", closeLightbox);

  // Mobile hamburger menu
  $("#navToggle").addEventListener("click", () => {
    const open = $("#mainNav").classList.toggle("open");
    $("#navToggle").setAttribute("aria-expanded", String(open));
  });

  // Modal focus trap
  $("#modal").addEventListener("keydown", trapFocus);

  // Quiz
  $("#quizStart").addEventListener("click", startQuiz);
  $("#quizBody").addEventListener("click", (e) => {
    const opt = e.target.closest(".quiz-opt");
    if (opt) answerQuiz(opt);
  });

  // Chat
  $("#chatForm").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#chatInput").value; $("#chatInput").value = ""; sendChat(v); });
  document.querySelector(".chat-hint")?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-chat]");
    if (!chip) return;
    if (chip.id === "chatReset") { chat.messages = []; renderChat(); return; }
    sendChat(chip.dataset.chat);
  });

  // Infinite scroll: auto-load more for Characters and All Anime
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      const t = en.target;
      if (t.id === "browseMore" && !t.hidden) browseNext();
      if (t.id === "loadMore" && !t.hidden && !t.disabled) loadMore();
    });
  }, { rootMargin: "400px" });
  io.observe($("#loadMore"));
  io.observe($("#browseMore"));

  $("#airingTabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-period]");
    if (btn && btn.dataset.period !== home.period) showPeriod(btn.dataset.period);
  });
  $("#airingMore").addEventListener("click", airingMore);
  $("#episodesMore").addEventListener("click", () => renderEpisodes(false));

  $("#mainNav").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-view]");
    if (btn) showView(btn.dataset.view);
  });

  $("#browseForm").addEventListener("submit", (e) => { e.preventDefault(); startBrowse(); });
  $("#bReset").addEventListener("click", () => { $("#browseForm").reset(); startBrowse(); });
  $("#browseMore").addEventListener("click", browseNext);

  $("#newsRefresh").addEventListener("click", () => loadNews(true));
  $("#seeAllNews").addEventListener("click", () => showView("news"));
  $("#newsFilter").addEventListener("input", (e) => { news.filter = e.target.value.trim(); renderNews(); });
  $("#newsSources").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    document.querySelectorAll("#newsSources button").forEach((b) => b.classList.toggle("active", b === btn));
    news.source = btn.dataset.source;
    renderNews();
  });

  $("#loadAll").addEventListener("click", loadAll);

  $("#categories").addEventListener("click", (e) => {
    const btn = e.target.closest(".cat");
    if (btn) selectAnime({ id: Number(btn.dataset.id) });
  });

  $("#searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("#searchInput").value.trim();
    closeSuggest();
    if (q) { selectAnime({ search: q }); showView("characters"); }
  });

  // Live search suggestions (anime + characters), debounced
  const sInput = $("#searchInput");
  sInput.addEventListener("input", () => {
    const q = sInput.value.trim();
    clearTimeout(suggest.timer);
    if (q.length < 2) { closeSuggest(); return; }
    suggest.timer = setTimeout(() => runSuggest(q), 220);
  });
  sInput.addEventListener("keydown", (e) => {
    if ($("#searchSuggest").hidden) return;
    if (e.key === "ArrowDown") { e.preventDefault(); moveSuggest(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); moveSuggest(-1); }
    else if (e.key === "Enter" && suggest.active >= 0) { e.preventDefault(); chooseSuggest(suggest.active); }
    else if (e.key === "Escape") { closeSuggest(); }
  });
  // mousedown (not click) so the choice registers before the input blurs
  $("#searchSuggest").addEventListener("mousedown", (e) => {
    const btn = e.target.closest(".suggest-item");
    if (btn) { e.preventDefault(); chooseSuggest(Number(btn.dataset.idx)); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".search")) closeSuggest(); });

  $("#logoLink").addEventListener("click", (e) => {
    e.preventDefault();
    showView("home");
  });

  $("#roleTabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    document.querySelectorAll("#roleTabs button").forEach((b) => b.classList.toggle("active", b === btn));
    state.role = btn.dataset.role;
    renderCharacters();
  });

  $("#charFilter").addEventListener("input", (e) => {
    state.filter = e.target.value.trim();
    renderCharacters();
  });

  $("#loadMore").addEventListener("click", loadMore);

  // Clicking any character card (main grid or upload results) opens details
  document.addEventListener("click", (e) => {
    // Zoom an image into the lightbox
    const zoom = e.target.closest("img.zoomable");
    if (zoom) { e.preventDefault(); openLightbox(zoom.src); return; }

    // ★ favourite toggle (must run before the card-open handlers)
    const fav = e.target.closest(".fav-btn");
    if (fav) {
      e.preventDefault();
      e.stopPropagation();
      const d = fav.dataset;
      const added = toggleFav({ type: d.favType, id: d.favId, name: d.favName, img: d.favImg, sub: d.favSub });
      document.querySelectorAll(`.fav-btn[data-fav-type="${d.favType}"][data-fav-id="${CSS.escape(d.favId)}"]`).forEach((b) => {
        b.classList.toggle("on", added);
        b.textContent = added ? "★" : "☆";
        b.setAttribute("aria-pressed", String(added));
        b.setAttribute("aria-label", (added ? "Remove from" : "Add to") + " My List");
      });
      if (currentView === "favorites" && !added) renderFavorites();
      return;
    }

    // Clicking an alternative identify guess re-runs the result for that guess
    const altChip = e.target.closest(".alt-chip");
    if (altChip) {
      renderIdentifyResult({
        ok: true, character: altChip.dataset.altChar, anime: altChip.dataset.altAnime || null,
        confidence: null, alsoKnownAs: [], alternatives: [], description: "",
        isAnimeCharacter: true, note: "You picked this from the alternatives.",
      });
      return;
    }

    // Share a character link
    const shareChar = e.target.closest(".share-char");
    if (shareChar) { copyLink("#character/" + shareChar.dataset.id, "Character link copied"); return; }

    // Add a character to the compare tray
    const addCmp = e.target.closest(".add-compare");
    if (addCmp) {
      e.preventDefault();
      e.stopPropagation();
      const d = addCmp.dataset;
      addCompare({ id: Number(d.id), name: d.name, img: d.img, anime: d.animeName });
      return;
    }

    // Open a voice actor's page
    const vaLink = e.target.closest(".va-link");
    if (vaLink) { openStaff(Number(vaLink.dataset.staff)); return; }

    // Re-open a past identification
    const ih = e.target.closest(".ih-item");
    if (ih) {
      showView("upload");
      renderIdentifyResult({
        ok: true, character: ih.dataset.idChar, anime: ih.dataset.idAnime || null,
        confidence: null, alsoKnownAs: [], alternatives: [], description: "",
        isAnimeCharacter: true, note: "From your recent identifications.",
      });
      return;
    }

    const card = e.target.closest("[data-char]");
    if (card) { openCharacter(Number(card.dataset.char)); return; }

    const animeLink = e.target.closest("[data-anime]");
    if (animeLink) {
      e.preventDefault();
      closeModal();
      selectAnime({ id: Number(animeLink.dataset.anime) });
      showView("characters");
    }
  });

  // Keyboard: Enter / Space activates a focused card or voice-actor link
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") &&
        (e.target.classList?.contains("card") || e.target.classList?.contains("va-link"))) {
      e.preventDefault();
      e.target.click();
    }
  });

  $("#modalClose").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("#lightbox").hidden) { closeLightbox(); return; }
    if (!$("#settingsPanel").hidden) { $("#settingsPanel").hidden = true; return; }
    closeModal();
  });

  // Upload: click, drag & drop, or paste
  const dz = $("#dropzone");
  $("#fileInput").addEventListener("change", (e) => identifyImage(e.target.files[0]));
  ["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("drag"); }));
  dz.addEventListener("drop", (e) => identifyImage(e.dataTransfer.files[0]));
  document.addEventListener("paste", (e) => {
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
    if (item) { showView("upload"); identifyImage(item.getAsFile()); }
  });

  // Deep-linking: open whatever the URL hash points at, and react to back/forward.
  window.addEventListener("hashchange", applyHash);
  applyHash();

  loadHome();
}

init();
