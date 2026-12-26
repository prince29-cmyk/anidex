/* =========================================================
   AnimeVerse — Anime character encyclopedia
   Data:  AniList GraphQL API (free, no key)  https://anilist.co
   Character identification: Claude vision via /api/identify (your own key)
   ========================================================= */

const ANILIST = "https://graphql.anilist.co";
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

function displayTitle(title) {
  return title.english || title.romaji || title.native || "Unknown";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let onRateLimit = null;   // optional callback(seconds) to show a "waiting" message

async function anilist(query, variables = {}, attempt = 0) {
  // AniList treats an explicit null filter as "match nothing", so drop empty ones
  variables = Object.fromEntries(Object.entries(variables).filter(([, v]) => v !== null && v !== undefined && v !== ""));
  const res = await fetch(ANILIST, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
  });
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
query ($id: Int) {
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
        voiceActors(language: JAPANESE) { name { full } }
        node { id title { romaji english } coverImage { medium } }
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
  $("#charGrid").innerHTML = "";
  $("#status").innerHTML = '<div class="spinner"></div>';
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
}

function characterCard(edge, i = 0) {
  const c = edge.node;
  return `
    <article class="card" data-char="${c.id}" style="animation-delay:${Math.min(i, 20) * 30}ms">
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
async function openCharacter(id) {
  const modal = $("#modal");
  const content = $("#modalContent");
  modal.hidden = false;
  document.body.style.overflow = "hidden";
  content.innerHTML = '<div class="spinner"></div>';

  try {
    let c = characterCache.get(id);
    if (!c) {
      c = (await anilist(CHARACTER_QUERY, { id })).Character;
      characterCache.set(id, c);
    }
    const dob = c.dateOfBirth;
    const months = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const birthday = dob?.month ? `${dob.day || ""} ${months[dob.month]}${dob.year ? " " + dob.year : ""}`.trim() : null;

    const facts = [
      ["Gender", c.gender], ["Age", c.age], ["Birthday", birthday],
      ["Blood type", c.bloodType], ["Favourites", c.favourites?.toLocaleString()],
    ].filter(([, v]) => v);

    const vas = new Set();
    c.media.edges.forEach((e) => e.voiceActors.forEach((v) => vas.add(v.name.full)));

    content.innerHTML = `
      <div class="char-detail">
        <img src="${escapeHtml(c.image.large)}" alt="${escapeHtml(c.name.full)}" />
        <div class="body">
          <h2>${escapeHtml(c.name.full)}</h2>
          <div class="native">${escapeHtml(c.name.native || "")}
            ${c.name.alternative?.filter(Boolean).length ? " · aka " + escapeHtml(c.name.alternative.filter(Boolean).join(", ")) : ""}</div>
          <div class="facts">${facts.map(([k, v]) => `<div><b>${k}</b>${escapeHtml(v)}</div>`).join("")}
            ${vas.size ? `<div><b>Voice (JP)</b>${escapeHtml([...vas].slice(0, 2).join(", "))}</div>` : ""}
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
          <p style="margin-top:1rem"><a href="${escapeHtml(c.siteUrl)}" target="_blank" rel="noopener">View full profile on AniList →</a></p>
        </div>
      </div>
      <section class="abilities" id="abilities">
        <h3 class="ab-title">⚔️ Abilities &amp; Attacks</h3>
        <div class="spinner"></div>
        <p class="status">Searching the fan wiki for ${escapeHtml(c.name.full)}'s powers and techniques…</p>
      </section>`;
    loadAbilities(c);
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

    const conf = data.confidence || 0;
    const low = conf < 55;
    const mid = conf >= 55 && conf < 80;
    const aka = (data.alsoKnownAs || []).filter((a) => normName(a) !== normName(data.character));

    out.innerHTML = `
      <div class="match">
        <div>
          <h3>${escapeHtml(data.character || "Unknown character")}</h3>
          <div class="meta">${data.anime ? "from " + escapeHtml(data.anime) : ""}${
            aka.length ? ` · also known as ${escapeHtml(aka.join(", "))}` : ""
          }</div>
          <div>Claude's confidence: <b>${conf}%</b></div>
          <div class="similarity"><div style="width:${conf}%"></div></div>
          ${data.description ? `<p class="status" style="text-align:left">${escapeHtml(data.description)}</p>` : ""}
          ${low
            ? '<p class="error">Low confidence — this is a guess. A clearer, face-on picture of one character helps.</p>'
            : mid
              ? '<p class="error" style="color:#ffcf66">Fairly sure, but double-check. The anime and characters below are from this best guess.</p>'
              : ""}
          ${data.note ? `<p class="status" style="text-align:left"><em>${escapeHtml(data.note)}</em></p>` : ""}
          <div id="matchAction"></div>
        </div>
      </div>
      <div id="matchCharsWrap"></div>`;

    // Switch the whole site (background + character list) to the detected anime,
    // then try to pinpoint the exact character and offer a one-click open.
    if (!data.anime) return;
    const wrap = $("#matchCharsWrap");
    wrap.innerHTML = '<div class="spinner"></div>';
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
  } catch (err) {
    out.innerHTML = `<p class="error">⚠ ${escapeHtml(err.message)}</p>`;
  }
}

/* ---------- Views (Home / Characters / All Anime / News / Identify) ---------- */
let currentView = "home";
// Map a URL hash (#characters, #identify…) to a view name, and back.
const HASH_TO_VIEW = { home: "home", characters: "characters", browse: "browse", news: "news", upload: "upload", identify: "upload" };
const VIEW_TO_HASH = { home: "home", characters: "characters", browse: "browse", news: "news", upload: "identify" };
function viewFromHash() { return HASH_TO_VIEW[location.hash.slice(1).toLowerCase()]; }

function showView(name) {
  const changed = name !== currentView;
  currentView = name;
  const hash = VIEW_TO_HASH[name] || name;
  if (location.hash.slice(1) !== hash) history.replaceState(null, "", "#" + hash);
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== `view-${name}`));
  document.querySelectorAll("#mainNav button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (name === "browse" && !browse.started) startBrowse();
  if (name === "news" && !news.loaded) loadNews();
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
    const msg = `<p class="error">⚠ ${escapeHtml(err.message)}</p>`;
    $("#airingGrid").innerHTML = msg;
    $("#episodeList").innerHTML = msg;
  }
}

async function showPeriod(period) {
  home.period = period;
  document.querySelectorAll("#airingTabs button").forEach((b) => b.classList.toggle("active", b.dataset.period === period));
  const grid = $("#airingGrid");

  if (!home.lists[period]) {           // month / year come from a date-range query
    grid.innerHTML = '<div class="spinner"></div>';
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
      <img src="${escapeHtml(s.media.coverImage?.large || "")}" alt="" loading="lazy" />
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
      coverImage { large }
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
  $("#animeGrid").innerHTML = "";
  $("#browseCount").textContent = "";
  browseNext();
}

async function browseNext() {
  const token = browse.token;
  $("#browseMore").hidden = true;
  $("#browseStatus").innerHTML = '<div class="spinner"></div>';
  try {
    const { Page } = await anilist(BROWSE_QUERY, { ...browse.vars, page: browse.page + 1 });
    if (token !== browse.token) return;
    browse.page++;
    browse.hasNext = Page.pageInfo.hasNextPage;
    const total = Page.pageInfo.total;   // AniList caps this at 5000
    const start = $("#animeGrid").children.length;
    $("#animeGrid").insertAdjacentHTML("beforeend", Page.media.map((m, i) => animeCard(m, start + i)).join(""));
    const shown = start + Page.media.length;
    $("#browseCount").textContent = !shown ? "" : total && total < 5000
      ? `Showing ${shown} of ${total.toLocaleString()} anime`
      : `Showing ${shown} anime · thousands more available, keep loading or use the filters`;
    $("#browseMore").hidden = !browse.hasNext;
    $("#browseStatus").textContent = Page.media.length || start ? "" : "No anime match these filters.";
  } catch (err) {
    if (token === browse.token) $("#browseStatus").innerHTML = `<span class="error">⚠ ${escapeHtml(err.message)}</span>`;
  }
}

function animeCard(m, i, tag = null) {
  const meta = [m.format?.replace("_", " "), m.seasonYear, m.episodes ? `${m.episodes} ep` : null].filter(Boolean).join(" · ");
  return `
    <article class="card anime-card" data-anime="${m.id}" style="animation-delay:${(i % 30) * 25}ms">
      ${m.averageScore ? `<span class="score">⭐ ${m.averageScore}%</span>` : ""}
      <img src="${escapeHtml(m.coverImage?.large || "")}" alt="${escapeHtml(displayTitle(m.title))}" loading="lazy" />
      <div class="info">
        <div class="name">${escapeHtml(displayTitle(m.title))}</div>
        <div class="meta">${escapeHtml(meta)}</div>
        ${tag ? `<div class="ep-tag">${escapeHtml(tag)}</div>` : ""}
      </div>
    </article>`;
}

/* ---------- Daily anime news (served by server.py) ---------- */
const news = { loaded: false, items: [], source: "ALL", filter: "" };

async function loadNews(refresh = false) {
  const list = $("#newsList");
  if (!news.items.length || refresh) list.innerHTML = '<div class="spinner"></div>';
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
      (news needs the included server) and open http://127.0.0.1:8080</p>`;
  }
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

/* ---------- Event wiring ---------- */
function init() {
  renderTabs();
  setupBrowseFilters();
  loadNews();   // fills the top news + headline ticker straight away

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
    if (q) { selectAnime({ search: q }); showView("characters"); }
  });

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
    const card = e.target.closest(".card[data-char]");
    if (card) openCharacter(Number(card.dataset.char));

    const animeLink = e.target.closest("[data-anime]");
    if (animeLink) {
      e.preventDefault();
      closeModal();
      selectAnime({ id: Number(animeLink.dataset.anime) });
      showView("characters");
    }
  });

  $("#modalClose").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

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

  // Deep-linking: open the view named in the URL hash, and react to back/forward.
  window.addEventListener("hashchange", () => { const v = viewFromHash(); if (v && v !== currentView) showView(v); });
  const initial = viewFromHash();
  if (initial && initial !== "home") showView(initial);

  loadHome();
}

init();
