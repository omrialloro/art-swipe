/* =====================================================================
   Art Swipe — results dashboard
   Gets ALL its numbers from one database function, dashboard_stats()
   (see supabase/dashboard.sql), which returns aggregates only.
   Add ?sample to the URL to see it filled with fake sample data.
   ===================================================================== */

const $ = (s) => document.querySelector(s);
const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.APP_CONFIG || {};
const SAMPLE = !SUPABASE_URL || !SUPABASE_ANON_KEY || new URLSearchParams(location.search).has('sample');
const supa = SAMPLE ? null : window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const REFRESH_MS = 20000;

/* ---------- formatting ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
const pct = (n, digits = 0) => (n == null ? '—' : `${Number(n).toFixed(digits)}%`);
const secs = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`);

/* ---------- tooltip ---------- */
const tip = $('#tip');
function showTip(e, title, rows) {
  tip.innerHTML = `<b>${esc(title)}</b>` + rows.map(([k, v]) => `<div class="r"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join('');
  tip.hidden = false;
  const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + pad, y = e.clientY + pad;
  if (x + w > innerWidth - 8) x = e.clientX - w - pad;
  if (y + h > innerHeight - 8) y = e.clientY - h - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}
const hideTip = () => (tip.hidden = true);

/* ---------- table view (every chart has one) ---------- */
function tableView(rows, cols) {
  return `<details><summary>Show table</summary><table>
    <thead><tr>${cols.map(c => `<th>${esc(c[0])}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${cols.map(c => `<td>${esc(c[1](r))}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></details>`;
}

/* ---------- horizontal bar chart (single series) ---------- */
function bars(el, rows, o) {
  if (!rows.length || rows.every(r => o.value(r) == null)) {
    el.innerHTML = '<div class="empty">No data yet</div>';
    return;
  }
  const max = o.max ?? Math.max(...rows.map(r => o.value(r) ?? 0), 1);
  el.innerHTML = `<div class="bars">${rows.map((r, i) => {
    const v = o.value(r);
    const frac = v == null ? 0 : Math.max(0, v) / max;
    return `<div class="bar-row" data-i="${i}">
      <div class="bar-label"><b>${esc(o.label(r))}</b>${o.sub ? `<span>${esc(o.sub(r))}</span>` : ''}</div>
      <div class="bar-track">
        <div class="bar-fill" style="width:calc((100% - 92px) * ${frac.toFixed(4)})"></div>
        <span class="bar-value">${esc(o.fmt(v, r))}</span>
      </div>
    </div>`;
  }).join('')}</div>` + tableView(rows, o.table);

  el.querySelectorAll('.bar-row').forEach(row => {
    const r = rows[row.dataset.i];
    row.addEventListener('mousemove', e => showTip(e, o.label(r), o.tip(r)));
    row.addEventListener('mouseleave', hideTip);
  });
}

/* ---------- stacked horizontal bars (2 segments) ---------- */
function stackedBars(el, rows, o) {
  if (!rows.length) {
    el.innerHTML = '<div class="empty">No data yet</div>';
    return;
  }
  const total = (r) => (o.a(r) ?? 0) + (o.b(r) ?? 0);
  const max = Math.max(...rows.map(total), 1);
  el.innerHTML = `<div class="bars">${rows.map((r, i) => {
    const fa = (o.a(r) ?? 0) / max, fb = (o.b(r) ?? 0) / max;
    return `<div class="bar-row" data-i="${i}">
      <div class="bar-label"><b>${esc(o.label(r))}</b><span>${esc(o.sub(r))}</span></div>
      <div class="bar-track">
        <div class="bar-stack" style="width:calc((100% - 92px) * ${(fa + fb).toFixed(4)})">
          <div class="bar-fill" style="flex:${(fa / (fa + fb || 1)).toFixed(4)}"></div>
          ${fb > 0 ? `<div class="bar-fill s2" style="flex:${(fb / (fa + fb)).toFixed(4)}"></div>` : ''}
        </div>
        <span class="bar-value">${esc(o.fmt(total(r)))}</span>
      </div>
    </div>`;
  }).join('')}</div>` + tableView(rows, o.table);

  el.querySelectorAll('.bar-row').forEach(row => {
    const r = rows[row.dataset.i];
    row.addEventListener('mousemove', e => showTip(e, o.label(r), o.tip(r)));
    row.addEventListener('mouseleave', hideTip);
  });
}

/* ---------- line chart (single series, with crosshair) ---------- */
function niceStep(max, target = 4) {
  const raw = max / target, mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
}

function line(el, rows, o) {
  if (rows.length < 2) {
    el.innerHTML = '<div class="empty">Not enough data yet</div>';
    return;
  }
  const W = Math.max(280, el.clientWidth || 480), H = 220;
  const m = { t: 12, r: 12, b: 28, l: 44 };
  const xs = rows.map(o.x), ys = rows.map(o.y);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const step = niceStep(Math.max(...ys, 1));
  const yMax = Math.ceil(Math.max(...ys, 1) / step) * step;
  const X = (v) => m.l + (xMax === xMin ? 0 : (v - xMin) / (xMax - xMin)) * (W - m.l - m.r);
  const Y = (v) => H - m.b - (v / yMax) * (H - m.t - m.b);

  let g = '';
  for (let v = 0; v <= yMax + 1e-9; v += step) {
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)" stroke-width="1"/>`;
    g += `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${esc(o.yTick(v))}</text>`;
  }
  const xEvery = Math.ceil(rows.length / 8);
  rows.forEach((r, i) => {
    if (i % xEvery === 0 || i === rows.length - 1)
      g += `<text x="${X(o.x(r))}" y="${H - 8}" text-anchor="middle">${esc(o.x(r))}</text>`;
  });
  const pts = rows.map(r => `${X(o.x(r))},${Y(o.y(r))}`);
  const area = `M${X(xs[0])},${Y(0)} L${pts.join(' L')} L${X(xs.at(-1))},${Y(0)} Z`;
  const last = rows.at(-1);

  el.innerHTML = `<div class="line"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria)}">
    ${g}
    <line x1="${m.l}" x2="${W - m.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--axis)" stroke-width="1"/>
    <path d="${area}" fill="var(--series)" opacity=".10"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="var(--series)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${X(o.x(last))}" cy="${Y(o.y(last))}" r="4" fill="var(--series)" stroke="var(--surface)" stroke-width="2"/>
    <g class="hover" visibility="hidden">
      <line class="xh" y1="${m.t}" y2="${H - m.b}" stroke="var(--axis)" stroke-width="1"/>
      <circle class="dot" r="5" fill="var(--series)" stroke="var(--surface)" stroke-width="2"/>
    </g>
    <rect x="${m.l}" y="0" width="${W - m.l - m.r}" height="${H}" fill="transparent"/>
  </svg></div>` + tableView(rows, o.table);

  const svg = el.querySelector('svg'), hover = svg.querySelector('.hover');
  svg.querySelector('rect').addEventListener('mousemove', e => {
    const b = svg.getBoundingClientRect();
    const px = (e.clientX - b.left) * (W / b.width);
    const r = rows.reduce((best, r) => Math.abs(X(o.x(r)) - px) < Math.abs(X(o.x(best)) - px) ? r : best);
    hover.setAttribute('visibility', 'visible');
    hover.querySelector('.xh').setAttribute('x1', X(o.x(r)));
    hover.querySelector('.xh').setAttribute('x2', X(o.x(r)));
    hover.querySelector('.dot').setAttribute('cx', X(o.x(r)));
    hover.querySelector('.dot').setAttribute('cy', Y(o.y(r)));
    showTip(e, o.tipTitle(r), o.tip(r));
  });
  svg.querySelector('rect').addEventListener('mouseleave', () => { hover.setAttribute('visibility', 'hidden'); hideTip(); });
}

/* ---------- labels ---------- */
const GENDER = { female: 'Female', male: 'Male', non_binary: 'Non-binary', prefer_not_say: 'Prefer not to say' };
const PANEL = { artwork: 'Artwork', about: 'About', artist: 'Artist' };
const INPUT = { drag: 'Drag', button: 'Button', keyboard: 'Keyboard' };
const DEVICE = { mobile: 'Mobile', tablet: 'Tablet', desktop: 'Desktop', unknown: 'Unknown' };

/* ---------- render everything ---------- */
let lastData = null;

function render(d) {
  lastData = d;
  const t = d.totals || {};
  const tiles = [
    ['Participants', num(t.participants), ''],
    ['Swipes', num(t.swipes), ''],
    ['Like rate', pct(t.like_pct), 'of all swipes'],
    ['Decision time', secs(t.median_decision_ms), 'median, image → swipe'],
    ['Opened details', pct(t.opened_details_pct), 'of cards swiped'],
    ['Detail panel views', num(t.detail_events), 'inner swipes'],
  ];
  $('#tiles').innerHTML = tiles.map(([l, v, h]) =>
    `<div class="tile"><div class="label">${l}</div><div class="value">${v}</div><div class="hint">${h}&nbsp;</div></div>`).join('');

  bars($('#c-artworks'), (d.artworks || []).filter(a => a.swipes > 0), {
    label: a => a.title, sub: a => a.artist, value: a => a.like_pct, max: 100,
    fmt: (v, a) => `${pct(v)} · ${a.swipes} swipes`,
    tip: a => [['Like rate', pct(a.like_pct, 1)], ['Swipes', num(a.swipes)], ['Median decision', secs(a.median_ms)], ['Opened details', pct(a.opened_pct, 1)]],
    table: [['Artwork', a => a.title], ['Artist', a => a.artist], ['Swipes', a => a.swipes], ['Like %', a => a.like_pct], ['Median ms', a => a.median_ms], ['Opened details %', a => a.opened_pct]],
  });

  const timed = (d.artworks || []).filter(a => a.swipes > 0 && a.avg_card_ms != null)
    .sort((x, y) => (y.avg_card_ms + y.avg_details_ms) - (x.avg_card_ms + x.avg_details_ms));
  stackedBars($('#c-time'), timed, {
    label: a => a.title, sub: a => a.artist,
    a: a => a.avg_card_ms, b: a => a.avg_details_ms, fmt: v => secs(v),
    tip: a => [['Total (average)', secs(a.avg_card_ms + a.avg_details_ms)], ['Looking at the card', secs(a.avg_card_ms)],
               ['Reading the details', secs(a.avg_details_ms)], ['Median total', secs(a.median_ms)], ['Opened details', pct(a.opened_pct, 1)], ['Swipes', num(a.swipes)]],
    table: [['Artwork', a => a.title], ['Swipes', a => a.swipes], ['Avg card ms', a => a.avg_card_ms], ['Avg details ms', a => a.avg_details_ms],
            ['Avg total ms', a => a.avg_card_ms + a.avg_details_ms], ['Median total ms', a => a.median_ms]],
  });

  line($('#c-position'), d.by_position || [], {
    x: r => r.position, y: r => r.median_ms, yTick: v => `${(v / 1000).toFixed(v % 1000 ? 1 : 0)} s`,
    aria: 'Median decision time by card position',
    tipTitle: r => `Card #${r.position}`,
    tip: r => [['Median decision', secs(r.median_ms)], ['Like rate', pct(r.like_pct, 1)], ['Swipes', num(r.swipes)]],
    table: [['Position', r => r.position], ['Swipes', r => r.swipes], ['Median ms', r => r.median_ms], ['Like %', r => r.like_pct]],
  });

  bars($('#c-panels'), d.panels || [], {
    label: r => PANEL[r.panel] ?? r.panel, sub: r => `${num(r.visits)} visits`, value: r => r.median_ms,
    fmt: v => secs(v),
    tip: r => [['Median time', secs(r.median_ms)], ['Visits', num(r.visits)]],
    table: [['Panel', r => PANEL[r.panel] ?? r.panel], ['Visits', r => r.visits], ['Median ms', r => r.median_ms]],
  });

  bars($('#c-details'), d.details_effect || [], {
    label: r => (r.opened_details ? 'Opened details' : 'Not opened'), sub: r => `${num(r.swipes)} swipes`,
    value: r => r.like_pct, max: 100, fmt: v => pct(v),
    tip: r => [['Like rate', pct(r.like_pct, 1)], ['Swipes', num(r.swipes)]],
    table: [['Group', r => (r.opened_details ? 'Opened' : 'Not opened')], ['Swipes', r => r.swipes], ['Like %', r => r.like_pct]],
  });

  bars($('#c-hesitation'), d.hesitation || [], {
    label: r => (r.hesitated ? 'Changed direction' : 'Straight swipe'), sub: r => `${num(r.swipes)} swipes · ${pct(r.like_pct)} likes`,
    value: r => r.median_ms, fmt: v => secs(v),
    tip: r => [['Median decision', secs(r.median_ms)], ['Like rate', pct(r.like_pct, 1)], ['Swipes', num(r.swipes)]],
    table: [['Group', r => (r.hesitated ? 'Changed direction' : 'Straight')], ['Swipes', r => r.swipes], ['Median ms', r => r.median_ms], ['Like %', r => r.like_pct]],
  });

  bars($('#c-interest'), d.art_interest || [], {
    label: r => `Interest ${r.level}`, sub: r => `${num(r.participants)} participants`,
    value: r => r.like_pct, max: 100, fmt: v => pct(v),
    tip: r => [['Like rate', pct(r.like_pct, 1)], ['Participants', num(r.participants)]],
    table: [['Interest', r => r.level], ['Participants', r => r.participants], ['Like %', r => r.like_pct]],
  });

  bars($('#c-age'), d.age_groups || [], {
    label: r => `${r.age_group}–${r.age_group + 9}`, sub: r => `${pct(r.like_pct)} likes · ${secs(r.median_ms)} median`,
    value: r => r.participants, fmt: v => num(v),
    tip: r => [['Participants', num(r.participants)], ['Swipes', num(r.swipes)], ['Like rate', pct(r.like_pct, 1)], ['Median decision', secs(r.median_ms)]],
    table: [['Age', r => `${r.age_group}–${r.age_group + 9}`], ['Participants', r => r.participants], ['Swipes', r => r.swipes], ['Like %', r => r.like_pct], ['Median ms', r => r.median_ms]],
  });

  bars($('#c-gender'), d.gender || [], {
    label: r => GENDER[r.gender] ?? r.gender, sub: r => `${pct(r.like_pct)} likes · ${secs(r.median_ms)} median`,
    value: r => r.participants, fmt: v => num(v),
    tip: r => [['Participants', num(r.participants)], ['Swipes', num(r.swipes)], ['Like rate', pct(r.like_pct, 1)], ['Median decision', secs(r.median_ms)]],
    table: [['Gender', r => GENDER[r.gender] ?? r.gender], ['Participants', r => r.participants], ['Swipes', r => r.swipes], ['Like %', r => r.like_pct], ['Median ms', r => r.median_ms]],
  });

  bars($('#c-input'), d.input_methods || [], {
    label: r => INPUT[r.input_method] ?? r.input_method, sub: () => 'swipes', value: r => r.swipes, fmt: v => num(v),
    tip: r => [['Swipes', num(r.swipes)]],
    table: [['Input', r => INPUT[r.input_method] ?? r.input_method], ['Swipes', r => r.swipes]],
  });
  bars($('#c-devices'), d.devices || [], {
    label: r => DEVICE[r.device_type] ?? r.device_type, sub: () => 'participants', value: r => r.participants, fmt: v => num(v),
    tip: r => [['Participants', num(r.participants)]],
    table: [['Device', r => DEVICE[r.device_type] ?? r.device_type], ['Participants', r => r.participants]],
  });

  $('#updated').textContent = `Updated ${new Date().toLocaleTimeString()}` + (SAMPLE ? '' : ` · refreshes every ${REFRESH_MS / 1000}s`);
}

/* ---------- load ---------- */
async function load() {
  if (SAMPLE) {
    const notice = $('#notice');
    notice.innerHTML = 'Showing <b>sample data</b> (made-up participants).' +
      (SUPABASE_URL ? ' <a href="dashboard.html">See the real results</a>.' : ' Add your Supabase keys in <code>config.js</code> to see real results.');
    notice.hidden = false;
    return render(await (await fetch('data/sample-dashboard.json')).json());
  }
  const { data, error } = await supa.rpc('dashboard_stats');
  if (error) {
    console.error(error);
    const n = $('#notice');
    n.innerHTML = error.code === 'PGRST202'
      ? 'The dashboard function is missing. Run <code>supabase/dashboard.sql</code> in the Supabase SQL Editor, then reload. <a href="?sample">Preview with sample data</a>.'
      : `Could not load results: ${esc(error.message)}`;
    n.hidden = false;
    $('#updated').textContent = 'Not loaded';
    return;
  }
  $('#notice').hidden = true;
  render(data);
}

load();
if (!SAMPLE) setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);

// the line chart is drawn to its container's width: redraw on resize
let rt;
addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => lastData && render(lastData), 150); });
