'use strict';


// ---------- state ----------
let classes = [], layouts = [], cards = [];
let currentClassId = null;

// ---------- utils ----------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};
function renderMarkup(text) {
  return esc(text)
    .replace(/\*\*([\s\S]+?)\*\*/g, '<span class="b">$1</span>')
    .replace(/!!([\s\S]+?)!!/g, '<span class="r">$1</span>')
    .replace(/__([\s\S]+?)__/g, '<span class="p">$1</span>');
}
const isEmpty = v => v == null || v === '';
const parseYear = s => { const m = String(s ?? '').match(/\d{3,4}/); return m ? parseInt(m[0], 10) : null; };

function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}
async function api(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
// GET a paged list: follows the X-Next-After header until every page is loaded.
async function apiAll(url) {
  const out = [];
  let after = '';
  for (let i = 0; i < 1000; i++) {
    const res = await fetch(after ? `${url}?after=${encodeURIComponent(after)}` : url, { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    out.push(...data);
    after = res.headers.get('X-Next-After');
    if (!after) break;
  }
  return out;
}
const currentClass = () => classes.find(c => c.id === currentClassId);
const layoutById = id => layouts.find(l => l.id === id);
const currentLayout = () => layoutById(currentClass()?.layoutId);
const groupFields = layout => layout.fields.filter(f => f.group);

// ---------- card rendering (shared by grid, study, previews) ----------
function fieldText(f, v, isHtml) {
  if (isHtml) return String(v);
  return f.type === 'long' ? renderMarkup(v) : esc(v);
}
function groupValueLabel(f, v) {
  if (isEmpty(v)) return `No ${f.label.toLowerCase()}`;
  const name = f.names?.[v];
  return `${f.label} ${v}${name ? `: ${name}` : ''}`;
}
function cardInner(card, layout) {
  const F = card.fields, html = card.isHtml;
  const by = p => layout.fields.filter(f => f.place === p && !isEmpty(F[f.key]));
  const [main, ...moreFront] = by('front');
  const mainText = main ? fieldText(main, F[main.key], html) : '';
  const long = main && String(F[main.key]).length > 70;
  const sub = by('sub').map(f => f.type === 'number' ? `${esc(f.label)} ${esc(F[f.key])}` : esc(F[f.key])).join(' · ');
  const meta = by('meta').map(f => `<b>${esc(f.label)}:</b> ${esc(F[f.key])}`).join(' &nbsp;|&nbsp; ');
  const back = by('back').map((f, i) =>
    `<div class="back-field">${i > 0 ? `<div class="back-label">${esc(f.label)}</div>` : ''}${fieldText(f, F[f.key], html)}</div>`).join('');
  return `
    <div class="flip-inner">
      <div class="face front">
        <div class="body">
          <div class="term${long ? ' long' : ''}">${mainText}</div>
          ${moreFront.map(f => `<div class="front-extra">${fieldText(f, F[f.key], html)}</div>`).join('')}
          ${sub ? `<div class="period">${sub}</div>` : ''}
        </div>
      </div>
      <div class="face back">
        <div class="body">
          ${meta ? `<div class="meta">${meta}</div>` : ''}
          <div class="text">${back || '<span class="empty-back">(nothing on the back yet)</span>'}</div>
        </div>
      </div>
    </div>`;
}

// ---------- header logo ----------
function setLogo(name) {
  const logo = $('homeLink');
  logo.innerHTML = `${name ? esc(name) : 'Class'}<span>Cards</span>`;
}

// ---------- home ----------
// Full names for abbreviated classes, shown (lighter) under the tile name and searchable.
const FULL_NAMES = {
  APUSH: 'AP United States History', APWH: 'AP World History', APGOV: 'AP U.S. & Comparative Government and Politics',
  APHUG: 'AP Human Geography', APLANG: 'AP English Language and Composition', APLIT: 'AP English Literature and Composition',
  APCALC: 'AP Calculus AB/BC', APPRECALC: 'AP Precalculus', APSTATS: 'AP Statistics',
  APBIO: 'AP Biology', APCHEM: 'AP Chemistry', APES: 'AP Environmental Science',
  APPHYS1: 'AP Physics 1', APPHYS2: 'AP Physics 2', APPSYCH: 'AP Psychology',
  APMACRO: 'AP Macroeconomics', APMICRO: 'AP Microeconomics',
  APCSA: 'AP Computer Science A', APCSP: 'AP Computer Science Principles',
};
// Subjects for the filter chips on the home page. "AP" is added automatically for names starting with AP.
const SUBJECTS = {
  APUSH: ['Social Studies'], APWH: ['Social Studies'], APGOV: ['Social Studies'], APHUG: ['Social Studies'],
  APPSYCH: ['Social Studies'], APMACRO: ['Social Studies'], APMICRO: ['Social Studies'],
  APLANG: ['English'], APLIT: ['English'],
  APCALC: ['Math'], APPRECALC: ['Math'], APSTATS: ['Math'],
  APBIO: ['Science'], APCHEM: ['Science'], APES: ['Science'], APPHYS1: ['Science'], APPHYS2: ['Science'],
  APCSA: ['Computer Science'], APCSP: ['Computer Science'],
  'BIOLOGY': ['Science'], 'CHEMISTRY': ['Science'], 'PHYSICS': ['Science'],
  'ALGEBRA 1': ['Math'], 'GEOMETRY': ['Math'], 'ALGEBRA 2': ['Math'], 'PRECALCULUS': ['Math'],
  'AMERICAN GOVERNMENT': ['Social Studies'], 'WORLD HISTORY': ['Social Studies'], 'US HISTORY': ['Social Studies'],
  'MEDICAL TERMINOLOGY': ['Health Science'], 'SPANISH 1-2': ['Languages'], 'GERMAN 1': ['Languages'],
  'ENGLISH 9-12': ['English'],
  'SPANISH 1-5': ['Languages'], 'GERMAN 1-5': ['Languages'],
  'ASTRONOMY': ['Science'], 'GEOLOGY': ['Science'], 'METEOROLOGY': ['Science'], 'HUMAN ANATOMY': ['Science', 'Health Science'],
  'SOCIOLOGY': ['Social Studies'], 'PSYCHOLOGY': ['Social Studies'], 'INTRO TO ECONOMICS': ['Social Studies'],
};
const subjectsOf = c => {
  const key = c.name.toUpperCase();
  const list = [...(SUBJECTS[key] || [])];
  if (/^AP/i.test(c.name)) list.unshift('AP');
  else list.unshift('Core');
  return list;
};
let activeSubject = 'All';
function renderSubjectChips() {
  const bar = $('subjectChips');
  const set = new Set();
  classes.forEach(c => subjectsOf(c).forEach(x => set.add(x)));
  const order = ['AP', 'Core', 'Math', 'Science', 'English', 'Social Studies', 'Languages', 'Computer Science', 'Health Science'];
  const names = ['All', ...order.filter(x => set.has(x)), ...[...set].filter(x => !order.includes(x))];
  if (!names.includes(activeSubject)) activeSubject = 'All';
  bar.innerHTML = names.map(n => `<button type="button" class="subject-chip${n === activeSubject ? ' active' : ''}" data-s="${esc(n)}">${esc(n)}</button>`).join('');
}
// extra words people type that are not in the full name
const ALIASES = { APUSH: 'AP US History APUSH', APGOV: 'AP Gov US Government Comparative', APLANG: 'AP Lang', APLIT: 'AP Lit',
  APCSA: 'AP Comp Sci A Java', APCSP: 'AP Comp Sci Principles', APBIO: 'AP Bio', APCHEM: 'AP Chem', APPSYCH: 'AP Psych',
  APMACRO: 'AP Macro Econ', APMICRO: 'AP Micro Econ', APSTATS: 'AP Stats', APES: 'AP Enviro APES', APHUG: 'AP Human Geo' };
const searchText = c => `${c.name} ${fullName(c)} ${ALIASES[c.name.toUpperCase()] || ''}`;
const fullName = c => FULL_NAMES[c.name.toUpperCase()] || '';

function renderHome() {
  document.documentElement.style.removeProperty('--accent');
  document.title = 'ClassCards';
  setLogo(null);
  const total = classes.reduce((n, c) => n + c.cardCount, 0);
  $('homeSub').textContent = classes.length
    ? `${classes.length} ${classes.length === 1 ? 'class' : 'classes'} · ${total} cards. Pick a class to start studying.`
    : 'No classes yet.';
  // classes with cards first, empty ones last
  const q = $('classSearch').value.trim().toLowerCase();
  const norm = t => t.toLowerCase().replace(/[^a-z0-9]/g, '');
  renderSubjectChips();
  const inSubject = activeSubject === 'All' ? classes : classes.filter(c => subjectsOf(c).includes(activeSubject));
  const shown = q ? inSubject.filter(c => norm(searchText(c)).includes(norm(q)) || searchText(c).toLowerCase().includes(q)) : inSubject;
  const sorted = [...shown].sort((a, b) => (b.cardCount > 0) - (a.cardCount > 0) || a.name.localeCompare(b.name));
  $('homeGrid').innerHTML = sorted.map(c => `
    <a class="class-tile${c.cardCount ? '' : ' empty'}" href="#/class/${c.id}" style="--c:${esc(c.color)}">
      <span class="tile-name">${esc(c.name)}</span>
      ${fullName(c) ? `<span class="tile-full">${esc(fullName(c))}</span>` : ''}
      <span class="tile-meta">${c.cardCount ? `${c.cardCount} ${c.cardCount === 1 ? 'card' : 'cards'}` : 'No cards yet'}</span>
      <span class="tile-layout">${esc(layoutById(c.layoutId)?.name || '')}</span>
    </a>`).join('') || '<div class="no-results">No classes match.</div>';
}
$('classSearch').addEventListener('input', renderHome);
$('subjectChips').addEventListener('click', e => {
  const b = e.target.closest('.subject-chip');
  if (!b) return;
  activeSubject = b.dataset.s;
  renderHome();
});

function route() {
  const m = /^#\/class\/(\d+)/.exec(location.hash);
  const id = m ? Number(m[1]) : null;
  const isClass = id != null && classes.some(c => c.id === id);
  $('home').hidden = isClass;
  $('classView').hidden = !isClass;
  window.scrollTo(0, 0);
  if (isClass) selectClass(id); else renderHome();
}
window.addEventListener('hashchange', route);

async function selectClass(id) {
  if (!classes.some(c => c.id === id)) return;
  currentClassId = id;
  resetFilters(false);
  const cls = currentClass();
  document.documentElement.style.setProperty('--accent', cls?.color || '#2962ff');
  setLogo(cls ? cls.name : null);
  $('className').textContent = cls?.name || 'ClassCards';
  document.title = `${cls.name} · ClassCards`;
  $('classSub').textContent = cls ? `${layoutById(cls.layoutId)?.name || ''} layout · tap a card to flip` : '';
  $('root').innerHTML = '<div class="no-results">Loading…</div>';
  let loaded = [];
  try {
    if (cls) loaded = await apiAll(`/api/classes/${cls.id}/cards`);
  } catch (err) {
    if (id === currentClassId) $('root').innerHTML = `<div class="no-results">Couldn’t load cards: ${esc(err.message)}</div>`;
    return;
  }
  if (id !== currentClassId) return; // user switched again while loading
  cards = loaded;
  setupFilters();
  render();
}

// ---------- filters ----------
const searchEl = $('search');
let groupSelects = []; // [{ field, from, to }] or [{ field, eq }]

function setupFilters() {
  const layout = currentLayout(), cls = currentClass();
  const gf = layout ? groupFields(layout) : [];
  const wrap = $('groupFilters');
  wrap.innerHTML = '';
  groupSelects = gf.map(f => {
    const vals = [...new Set(cards.map(c => c.fields[f.key]).filter(v => !isEmpty(v)))]
      .sort((a, b) => (typeof a === 'number' && typeof b === 'number') ? a - b : String(a).localeCompare(String(b)));
    const opts = '<option value="">Any</option>' + vals.map(v => `<option value="${esc(v)}">${esc(f.names?.[v] ? `${v}: ${f.names[v]}` : v)}</option>`).join('');
    const label = document.createElement('label');
    label.className = 'range-label';
    if (f.type === 'number') {
      label.innerHTML = `${esc(f.label)} <select>${opts}</select><span class="range-to">to</span><select>${opts}</select>`;
      const [from, to] = label.querySelectorAll('select');
      from.onchange = to.onchange = render;
      wrap.appendChild(label);
      return { field: f, from, to };
    }
    label.innerHTML = `${esc(f.label)} <select>${opts}</select>`;
    const eq = label.querySelector('select');
    eq.onchange = render;
    wrap.appendChild(label);
    return { field: f, eq };
  });
  $('yearFilter').hidden = !layout?.fields.some(f => f.type === 'date');
  searchEl.placeholder = `Search ${cls?.name || ''} cards...`;
}

function resetFilters(rerender = true) {
  searchEl.value = '';
  $('yearFromFilter').value = $('yearToFilter').value = '';
  groupSelects.forEach(g => { (g.eq ? [g.eq] : [g.from, g.to]).forEach(s => { s.value = ''; }); });
  if (rerender) render();
}

function filtered() {
  const layout = currentLayout(); if (!layout) return [];
  const q = searchEl.value.trim().toLowerCase();
  const dateField = layout.fields.find(f => f.type === 'date');
  const yf = $('yearFromFilter').value ? +$('yearFromFilter').value : null;
  const yt = $('yearToFilter').value ? +$('yearToFilter').value : null;
  const list = cards.filter(c => {
    for (const g of groupSelects) {
      const v = c.fields[g.field.key];
      if (g.eq) { if (g.eq.value && String(v) !== g.eq.value) return false; continue; }
      if (g.from.value && (isEmpty(v) || v < +g.from.value)) return false;
      if (g.to.value && (isEmpty(v) || v > +g.to.value)) return false;
    }
    if (dateField && (yf != null || yt != null)) {
      const y = parseYear(c.fields[dateField.key]);
      if (y == null || (yf != null && y < yf) || (yt != null && y > yt)) return false;
    }
    if (q) {
      const hay = layout.fields.map(f => String(c.fields[f.key] ?? '')).join(' ').replace(/<[^>]+>/g, '').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const gf = groupFields(layout);
  const cmp = (a, b) => {
    if (isEmpty(a) && isEmpty(b)) return 0;
    if (isEmpty(a)) return 1; if (isEmpty(b)) return -1;
    return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
  };
  return list.sort((a, b) => {
    for (const f of gf) { const d = cmp(a.fields[f.key], b.fields[f.key]); if (d) return d; }
    return a.id - b.id;
  });
}

// ---------- grid ----------
function render() {
  const root = $('root'), layout = currentLayout(), list = filtered();
  root.innerHTML = '';
  $('count').textContent = `${list.length} ${list.length === 1 ? 'card' : 'cards'}`;
  if (!list.length) {
    root.innerHTML = `<div class="no-results">${cards.length ? 'No cards match your search.' : 'This class has no cards yet.'}</div>`;
    return;
  }
  const gf = groupFields(layout);
  const heads = ['period-title', 'module-title', 'sub-title'];
  let last = gf.map(() => Symbol()), grid = null;
  for (const c of list) {
    let changedAt = gf.findIndex((f, i) => c.fields[f.key] !== last[i]);
    if (changedAt !== -1 || !grid) {
      if (changedAt === -1) changedAt = gf.length;
      for (let i = changedAt; i < gf.length; i++) {
        const f = gf[i], v = c.fields[f.key];
        last[i] = v;
        const h = document.createElement('div');
        h.className = heads[i];
        h.textContent = groupValueLabel(f, v);
        root.appendChild(h);
      }
      grid = document.createElement('div'); grid.className = 'grid';
      root.appendChild(grid);
    }
    const el = document.createElement('div');
    el.className = 'flip-card';
    el.innerHTML = cardInner(c, layout);
    el.addEventListener('click', () => el.classList.toggle('flipped'));
    grid.appendChild(el);
  }
}

// ---------- study mode ----------
const overlay = $('studyOverlay'), studyCard = $('studyCard');
let deck = [], idx = 0;
function renderStudy() {
  studyCard.classList.remove('flipped');
  const c = deck[idx]; if (!c) return;
  studyCard.innerHTML = cardInner(c, currentLayout());
  $('studyCounter').textContent = `${idx + 1} / ${deck.length}`;
}
function openStudy() { deck = filtered(); if (!deck.length) return; idx = 0; renderStudy(); overlay.classList.add('open'); }
const closeStudy = () => overlay.classList.remove('open');
const step = d => { if (!deck.length) return; idx = (idx + d + deck.length) % deck.length; renderStudy(); };
$('studyBtn').onclick = openStudy;
$('studyClose').onclick = closeStudy;
$('studyPrev').onclick = () => step(-1);
$('studyNext').onclick = () => step(1);
$('studyShuffle').onclick = () => {
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  idx = 0; renderStudy(); toast('Shuffled');
};
studyCard.onclick = () => studyCard.classList.toggle('flipped');
document.addEventListener('keydown', e => {
  if (!overlay.classList.contains('open')) return;
  if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'Escape') closeStudy();
  else if (e.key === ' ') { e.preventDefault(); studyCard.classList.toggle('flipped'); }
});

// ---------- filter events ----------
searchEl.addEventListener('input', render);
[$('yearFromFilter'), $('yearToFilter')].forEach(el => el.addEventListener('input', render));
$('clearBtn').onclick = () => resetFilters();

// ---------- boot ----------
(async function init() {
  try {
    [classes, layouts] = await Promise.all([api('/api/classes'), api('/api/layouts')]);
  } catch (err) {
    $('root').innerHTML = `<div class="no-results">Couldn’t load: ${esc(err.message)}</div>`;
    return;
  }
  route();
})();
