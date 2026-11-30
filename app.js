/* =====================================================================
   Art Swipe — app logic (plain JavaScript, no build step)

   Sections:
     1. Database layer (Supabase, or console in demo mode)
     2. Stopwatch      (measures time, ignores time the tab was hidden)
     3. Onboarding     (collect participant details)
     4. Deck           (outer swipe: like / dislike)
     5. Detail view    (inner swipe: artwork / about / artist)
   ===================================================================== */

const $ = (sel) => document.querySelector(sel);
const show = (id) => document.querySelectorAll('.screen').forEach(s => (s.hidden = s.id !== id));

const PANELS = ['artwork', 'about', 'artist'];

/* ---------------------------------------------------------------------
   1. DATABASE LAYER
   --------------------------------------------------------------------- */
const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.APP_CONFIG || {};
const DEMO = !SUPABASE_URL || !SUPABASE_ANON_KEY;
// separate saved ids for demo vs. each real project (a demo id doesn't exist in the real DB)
const LS_PARTICIPANT = `artswipe.participant_id.${DEMO ? 'demo' : SUPABASE_URL}`;
const supa = DEMO ? null : window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
window.demoRows = []; // in demo mode every "insert" lands here too (handy for teaching)

const db = {
  // Insert ONE row. We never ask for the row back (.select()), because the
  // anon key has no SELECT permission on research tables — see schema.sql.
  async insert(table, row) {
    if (DEMO) {
      console.log(`%cINSERT ${table}`, 'color:#e9b949;font-weight:bold', row);
      window.demoRows.push({ table, ...row });
      return { error: null };
    }
    const { error } = await supa.from(table).insert(row);
    if (error) {
      console.error(`insert into ${table} failed`, error);
      toast(`Could not save (${table})`);
    }
    return { error };
  },

  // Load all artworks together with their artist (a SQL join via the foreign key).
  async loadArtworks() {
    if (DEMO) {
      const cat = await (await fetch('data/catalogue.json')).json();
      const byId = Object.fromEntries(cat.artists.map(a => [a.id, a]));
      return cat.artworks.map(w => ({
        ...w,
        image_url: `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(w.file)}?width=800`,
        source_url: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(w.file)}`,
        artist: byId[w.artist_id],
      }));
    }
    const { data, error } = await supa.from('artworks').select('*, artist:artists(*)');
    if (error) throw error;
    return data;
  },
};

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 3000);
}

/* ---------------------------------------------------------------------
   2. STOPWATCH — counts only time while the page is visible
   --------------------------------------------------------------------- */
const runningWatches = new Set();

class Stopwatch {
  constructor() { this.total = 0; this.since = null; }
  start() {
    if (this.since !== null) return;
    if (document.hidden) { pausedByVisibility.add(this); return; } // starts when tab is visible
    this.since = performance.now();
    runningWatches.add(this);
  }
  stop() {
    if (this.since !== null) this.total += performance.now() - this.since;
    this.since = null;
    runningWatches.delete(this);
    pausedByVisibility.delete(this);
    return Math.round(this.total);
  }
  get ms() {
    return Math.round(this.total + (this.since !== null ? performance.now() - this.since : 0));
  }
  get running() { return this.since !== null; }
}

// When the tab is hidden, pause every running stopwatch; resume on return.
const pausedByVisibility = new Set();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    runningWatches.forEach(w => { w.stop(); pausedByVisibility.add(w); });
  } else {
    pausedByVisibility.forEach(w => w.start());
    pausedByVisibility.clear();
  }
});

/* ---------------------------------------------------------------------
   3. ONBOARDING
   --------------------------------------------------------------------- */
let participantId = localStorage.getItem(LS_PARTICIPANT);
let sessionId = crypto.randomUUID(); // new on each page load

function deviceType() {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const shortSide = Math.min(screen.width, screen.height);
  if (coarse && shortSide < 600) return 'mobile';
  if (coarse) return 'tablet';
  return 'desktop';
}

$('#form-profile').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const err = $('#form-error');
  const birthYear = Number(f.get('birth_year'));

  const problems = [];
  if (!f.get('gender')) problems.push('gender');
  if (!(birthYear >= 1920 && birthYear <= 2015)) problems.push('birth year (1920–2015)');
  if (!f.get('museum_visits')) problems.push('museum visits');
  if (!f.get('art_education')) problems.push('art education');
  if (!f.get('consent')) problems.push('consent');
  if (problems.length) {
    err.textContent = 'Please fill in: ' + problems.join(', ');
    err.hidden = false;
    return;
  }
  err.hidden = true;

  // The id is created HERE, in the browser, so we never need to read it back.
  const id = crypto.randomUUID();
  const row = {
    id,
    consent: true,
    gender: f.get('gender'),
    birth_year: birthYear,
    country: (f.get('country') || '').trim() || null,
    art_interest: Number(f.get('art_interest')),
    museum_visits: f.get('museum_visits'),
    art_education: f.get('art_education'),
    // implicit, collected silently
    device_type: deviceType(),
    screen_w: screen.width,
    screen_h: screen.height,
    language: navigator.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    user_agent: navigator.userAgent,
  };

  const btn = e.target.querySelector('button');
  btn.disabled = true;
  const { error } = await db.insert('participants', row);
  btn.disabled = false;
  if (error) {
    err.textContent = 'Could not save your profile. Check the console.';
    err.hidden = false;
    return;
  }
  participantId = id;
  localStorage.setItem(LS_PARTICIPANT, id);
  startDeck();
});

/* ---------------------------------------------------------------------
   4. DECK — outer swipe
   --------------------------------------------------------------------- */
let artworks = [];
let deck = [];        // shuffled copy for this round
let index = 0;        // which card we're on
let likes = 0;
let current = null;   // per-card measurement state (see newCardState)

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function newCardState(art) {
  return {
    art,
    decision: new Stopwatch(),  // starts when the image has actually loaded
    details: new Stopwatch(),   // total time inside the detail view
    openedDetails: false,
    panelsSeen: new Set(),
    dragReversals: 0,
  };
}

function startDeck() {
  deck = shuffle(artworks);
  index = 0;
  likes = 0;
  show('screen-deck');
  renderDeck();
}

function cardEl(art) {
  const el = document.createElement('div');
  el.className = 'card';
  el.innerHTML = `
    <img alt="${art.title}" draggable="false" />
    <div class="stamp like">LIKE</div>
    <div class="stamp dislike">NOPE</div>
    <span class="hint">tap for details</span>
    <div class="caption"><b></b><span></span></div>`;
  el.querySelector('b').textContent = art.title;
  el.querySelector('.caption span').textContent = `${art.artist.name}, ${art.year}`;
  return el;
}

function renderDeck() {
  const box = $('#deck');
  box.innerHTML = '';
  if (index >= deck.length) return finish();

  $('#progress').textContent = `${index + 1} / ${deck.length}`;

  // card underneath (next one) — also preloads its image
  if (index + 1 < deck.length) {
    const behind = cardEl(deck[index + 1]);
    behind.classList.add('behind');
    const img = behind.querySelector('img');
    img.onload = () => img.classList.add('loaded');
    img.src = deck[index + 1].image_url;
    box.appendChild(behind);
  }

  const art = deck[index];
  const el = cardEl(art);
  box.appendChild(el);
  const state = newCardState(art);
  state.el = el;
  current = state;

  // Start the decision timer only once the picture is really on screen,
  // otherwise slow network would count as "thinking time".
  const img = el.querySelector('img');
  const begin = () => { img.classList.add('loaded'); if (!state.decision.total) state.decision.start(); };
  img.onload = () => img.decode().catch(() => {}).then(begin);
  img.onerror = begin;
  img.src = art.image_url;

  attachDrag(el);
}

function attachDrag(el) {
  let startX = 0, startY = 0, dx = 0, startT = 0, pointerId = null;
  let lastDir = 0, extremeX = 0;
  const likeStamp = el.querySelector('.stamp.like');
  const nopeStamp = el.querySelector('.stamp.dislike');

  el.addEventListener('pointerdown', (e) => {
    pointerId = e.pointerId;
    el.setPointerCapture(pointerId);
    startX = e.clientX; startY = e.clientY; dx = 0; startT = performance.now();
    lastDir = 0; extremeX = 0;
    el.classList.add('dragging');
    el.classList.remove('animating');
  });

  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointerId) return;
    dx = e.clientX - startX;
    // Hesitation: count direction changes bigger than 15px
    if (lastDir >= 0 && dx < extremeX - 15) { if (lastDir) current.dragReversals++; lastDir = -1; }
    else if (lastDir <= 0 && dx > extremeX + 15) { if (lastDir) current.dragReversals++; lastDir = 1; }
    if ((lastDir > 0 && dx > extremeX) || (lastDir < 0 && dx < extremeX)) extremeX = dx;

    el.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
    likeStamp.style.opacity = Math.max(0, Math.min(1, dx / 100));
    nopeStamp.style.opacity = Math.max(0, Math.min(1, -dx / 100));
  });

  const end = (e) => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    el.classList.remove('dragging');
    const dt = performance.now() - startT;
    const moved = Math.hypot(dx, e.clientY - startY);
    const velocity = Math.abs(dx) / dt; // px per ms

    if (moved < 6 && dt < 400) {           // a tap → open the details
      el.style.transform = '';
      return openDetail();
    }
    if (Math.abs(dx) > 110 || (velocity > 0.6 && Math.abs(dx) > 40)) {
      return decide(dx > 0 ? 'like' : 'dislike', 'drag');
    }
    // not far enough: snap back
    el.classList.add('animating');
    el.style.transform = '';
    likeStamp.style.opacity = nopeStamp.style.opacity = 0;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

let deciding = false;
async function decide(direction, inputMethod) {
  if (!current || deciding) return;
  deciding = true;
  const c = current;

  if (!c.decision.running && !c.decision.total) c.decision.start(); // image never loaded: fall back
  const row = {
    participant_id: participantId,
    session_id: sessionId,
    artwork_id: c.art.id,
    direction,
    position: index + 1,
    input_method: inputMethod,
    decision_ms: c.decision.stop(),
    opened_details: c.openedDetails,
    details_ms: c.details.stop(),
    panels_viewed: c.panelsSeen.size,
    drag_reversals: c.dragReversals,
  };
  if (direction === 'like') likes++;

  // fly-out animation
  const el = c.el;
  el.classList.add('animating');
  el.querySelector(`.stamp.${direction}`).style.opacity = 1;
  const sign = direction === 'like' ? 1 : -1;
  el.style.transform = `translateX(${sign * window.innerWidth * 1.2}px) rotate(${sign * 30}deg)`;

  db.insert('swipes', row).then(({ error }) => {
    // the participant row is gone (e.g. the database was reset) → start over
    if (error?.code === '23503') { localStorage.removeItem(LS_PARTICIPANT); location.reload(); }
  });

  await new Promise(r => setTimeout(r, 250));
  index++;
  deciding = false;
  renderDeck();
}

function finish() {
  current = null;
  $('#done-summary').textContent = `You liked ${likes} of ${deck.length} artworks.`;
  show('screen-done');
}

$('#btn-like').onclick = () => decide('like', 'button');
$('#btn-dislike').onclick = () => decide('dislike', 'button');
$('#btn-info').onclick = () => openDetail();
$('#btn-restart').onclick = () => { sessionId = crypto.randomUUID(); startDeck(); };

/* ---------------------------------------------------------------------
   5. DETAIL VIEW — inner swipe between 3 panels
   --------------------------------------------------------------------- */
const detail = $('#detail');
const track = $('#detail-track');
let panelIndex = 0;
let panelWatch = null;
let panelOrder = 0;

function fillDetail(art) {
  const a = art.artist;
  $('#d-img').src = art.image_url;
  $('#d-img').alt = art.title;
  $('#d-about').innerHTML = `
    <h2></h2><p class="sub"></p>
    <dl>
      <dt>Year</dt><dd data-f="year"></dd>
      <dt>Medium</dt><dd data-f="medium"></dd>
      <dt>Size</dt><dd data-f="dimensions"></dd>
      <dt>Where</dt><dd data-f="location"></dd>
    </dl>
    <p data-f="description"></p>
    <a target="_blank" rel="noopener">Image source (Wikimedia Commons)</a>`;
  $('#d-about h2').textContent = art.title;
  $('#d-about .sub').textContent = a.name;
  $('#d-about').querySelectorAll('[data-f]').forEach(n => (n.textContent = art[n.dataset.f] ?? '—'));
  $('#d-about a').href = art.source_url;

  const years = a.death_year ? `${a.birth_year}–${a.death_year}` : `born ${a.birth_year}`;
  $('#d-artist').innerHTML = `
    <h2></h2><p class="sub"></p>
    <dl>
      <dt>Nationality</dt><dd data-f="nationality"></dd>
      <dt>Movement</dt><dd data-f="movement"></dd>
    </dl>
    <p data-f="bio"></p>`;
  $('#d-artist h2').textContent = a.name;
  $('#d-artist .sub').textContent = years;
  $('#d-artist').querySelectorAll('[data-f]').forEach(n => (n.textContent = a[n.dataset.f] ?? '—'));
}

function openDetail() {
  if (!current || deciding) return;
  current.openedDetails = true;
  current.details.start();
  fillDetail(current.art);
  panelOrder = 0;
  detail.hidden = false;
  goToPanel(0, null);
}

// Record how long the user stayed on the panel they are leaving.
function logPanelExit(exitVia) {
  if (!panelWatch) return;
  db.insert('detail_events', {
    participant_id: participantId,
    session_id: sessionId,
    artwork_id: current.art.id,
    panel: PANELS[panelIndex],
    panel_order: panelOrder,
    dwell_ms: panelWatch.stop(),
    exit_via: exitVia,
  });
  panelWatch = null;
}

function goToPanel(i, exitVia) {
  i = Math.max(0, Math.min(PANELS.length - 1, i));
  if (exitVia && i === panelIndex) {   // swiped past the first/last panel: just snap back
    track.style.transform = `translateX(${-panelIndex * 100}%)`;
    return;
  }
  if (exitVia) logPanelExit(exitVia);
  panelIndex = i;
  panelOrder++;
  current.panelsSeen.add(PANELS[i]);
  panelWatch = new Stopwatch();
  panelWatch.start();
  track.style.transform = `translateX(${-i * 100}%)`;
  document.querySelectorAll('#detail-dots button').forEach((b, k) => b.classList.toggle('active', k === i));
}

function closeDetail() {
  if (detail.hidden) return;
  logPanelExit('close');
  current.details.stop();
  detail.hidden = true;
}

$('#detail-close').onclick = closeDetail;
document.querySelectorAll('#detail-dots button').forEach(b => (b.onclick = () => goToPanel(Number(b.dataset.i), 'tap')));
$('#d-like').onclick = () => { closeDetail(); decide('like', 'button'); };
$('#d-dislike').onclick = () => { closeDetail(); decide('dislike', 'button'); };

// Horizontal drag inside the detail view (vertical scroll stays native: touch-action: pan-y)
(() => {
  const vp = $('#detail-viewport');
  let sx = 0, sy = 0, dx = 0, id = null, horizontal = null;
  vp.addEventListener('pointerdown', (e) => {
    id = e.pointerId; sx = e.clientX; sy = e.clientY; dx = 0; horizontal = null;
  });
  vp.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    dx = e.clientX - sx;
    if (horizontal === null && Math.hypot(dx, e.clientY - sy) > 8) {
      horizontal = Math.abs(dx) > Math.abs(e.clientY - sy);
      if (horizontal) { vp.setPointerCapture(id); track.classList.add('dragging'); }
    }
    if (horizontal) track.style.transform = `translateX(calc(${-panelIndex * 100}% + ${dx}px))`;
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    track.classList.remove('dragging');
    if (!horizontal) return;
    if (Math.abs(dx) > 60) goToPanel(panelIndex + (dx < 0 ? 1 : -1), 'swipe');
    else track.style.transform = `translateX(${-panelIndex * 100}%)`;
  };
  vp.addEventListener('pointerup', end);
  vp.addEventListener('pointercancel', end);
})();

/* ---------------------------------------------------------------------
   Keyboard: ← dislike, → like, Enter/i details  |  in details: ← → panels, Esc close
   --------------------------------------------------------------------- */
document.addEventListener('keydown', (e) => {
  if ($('#screen-deck').hidden) return;
  if (!detail.hidden) {
    if (e.key === 'Escape') closeDetail();
    if (e.key === 'ArrowRight') goToPanel(panelIndex + 1, 'swipe');
    if (e.key === 'ArrowLeft') goToPanel(panelIndex - 1, 'swipe');
    return;
  }
  if (e.key === 'ArrowRight') decide('like', 'keyboard');
  if (e.key === 'ArrowLeft') decide('dislike', 'keyboard');
  if ((e.key === 'Enter' && e.target.tagName !== 'BUTTON') || e.key === 'i') openDetail();
});

/* ---------------------------------------------------------------------
   Boot
   --------------------------------------------------------------------- */
(async function boot() {
  $('#demo-banner').hidden = !DEMO;
  try {
    artworks = await db.loadArtworks();
  } catch (err) {
    console.error(err);
    document.body.innerHTML = '<p style="padding:20px">Could not load artworks. Did you run schema.sql and seed.sql?</p>';
    return;
  }
  if (participantId) startDeck();      // returning visitor: skip the form
  else show('screen-onboarding');
})();
