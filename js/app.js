import { BANKS, bankById, bankUrl } from './banks.js';
import { prettyTopic, parseId } from './labels.js';
import { initMock } from './mock.js';

const $ = (s, el = document) => el.querySelector(s);
const PAGE = 10;
const DONE_QUIPS = ['Ground.', 'One fewer between you and a 7.', 'Ground. Hydrate.', 'Ground. The markscheme is proud of you.', 'Ground. Only a few hundred to go.'];
// Pestle mirrors that host the question images some banks link by relative path.
// If one is down or blocked, the next one is tried.
const IMG_HOSTS = ['https://pestle.pirateib.su/', 'https://pestle.pirateib.sh/', 'https://pestle.pages.dev/'];
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName !== 'IMG' || img.dataset.path == null) return;
  const next = Number(img.dataset.host) + 1;
  if (next < IMG_HOSTS.length) { img.dataset.host = String(next); img.src = IMG_HOSTS[next] + img.dataset.path; }
}, true);
const REPORT_EMAIL ='pirateib.qfz17@aleeas.com'; // listed on pirateIB's Pestle help page

/* ---------- Storage helpers (never throw) ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------- Worker RPC ---------- */
const worker = new Worker(new URL('./worker.js', import.meta.url));
let reqSeq = 0;
const pending = new Map();
const handlers = {};
worker.onmessage = ({ data: m }) => {
  if (m.req != null && pending.has(m.req)) {
    const { resolve, reject } = pending.get(m.req);
    pending.delete(m.req);
    return m.type === 'error' ? reject(new Error(m.message)) : resolve(m);
  }
  handlers[m.type]?.(m);
};
function rpc(type, payload = {}) {
  const req = ++reqSeq;
  return new Promise((resolve, reject) => {
    pending.set(req, { resolve, reject });
    worker.postMessage({ type, req, ...payload });
  });
}
const getHtml = (ids, fields) => rpc('get', { ids, fields }).then((m) => m.items);

/* ---------- State ---------- */
const S = {
  bank: null,
  items: [],
  byId: new Map(),
  meta: new Map(),
  topicTree: [], // [{ topic, n, subs: [{ sub, n }] }]
  f: null,
  searchIds: null,
  results: [],
  rendered: 0,
  gen: 0,
  busy: false,
  done: new Set(),
  pdf: [],
  answer: { id: null, tab: 'ms' },
  active: null,
  seed: 1,
};
const defaultFilters = () => ({ papers: [], levels: [], yearFrom: '', yearTo: '', topics: [], subs: [], hideDone: false, onlyPdf: false, sort: 'newest' });

/* ---------- Sanitising bank HTML ---------- */
const tpl = document.createElement('template');
function clean(html) {
  tpl.innerHTML = html || '';
  const root = tpl.content;
  root.querySelectorAll('script,style,iframe,object,embed,link,meta,base,form').forEach((n) => n.remove());
  for (const el of root.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on')) el.removeAttribute(a.name);
      else if ((n === 'href' || n === 'src' || n === 'xlink:href') && /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name);
    }
    if (el.tagName === 'IMG') {
      el.loading = 'lazy'; el.decoding = 'async';
      // A few questions use site-relative image paths that only resolve on pirateIB's Pestle host.
      const src = el.getAttribute('src') || '';
      if (src && !/^(data:|blob:|https?:|\/\/)/i.test(src)) {
        const path = src.replace(/^\.?\//, '');
        el.dataset.path = path;
        el.dataset.host = '0';
        el.setAttribute('src', IMG_HOSTS[0] + path);
      }
    }
    if (el.tagName === 'A') { el.target = '_blank'; el.rel = 'noopener'; }
  }
  return document.importNode(root, true);
}

/* ---------- Small UI helpers ---------- */
let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2200);
}
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role' || k === 'title' || k === 'type') el.setAttribute(k, v);
    else el[k] = v;
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k);
  return el;
};
const icon = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = d; return s; };
const fmtMB = (b) => (b / 1e6).toFixed(b > 1e7 ? 0 : 1) + ' MB';

/* ---------- Bank picker ---------- */
async function savedBanks() {
  try {
    const keys = await (await caches.open('pestle-banks-v1')).keys();
    return new Set(keys.map((r) => r.url));
  } catch { return new Set(); }
}
async function renderBankGrids() {
  const saved = await savedBanks();
  const subjects = [...new Set(BANKS.map((b) => b.subject))];
  for (const list of [$('#bank-grid'), $('#bank-grid-dialog')]) {
    list.replaceChildren(...subjects.map((subject) => h('li', { class: 'bank-group' },
      h('span', { class: 'bank-subject' }, subject),
      h('div', { class: 'bank-variants' }, BANKS.filter((b) => b.subject === subject).map((b) => {
        const isSaved = saved.has(bankUrl(b));
        return h('button', { class: 'bank-row' + (S.bank?.id === b.id ? ' current' : ''), 'data-bank': b.id },
          h('span', { class: 'bank-label' }, b.label || 'All questions'),
          isSaved ? h('span', { class: 'saved' }, '✓ on device') : h('span', { class: 'size' }, `${b.mb} MB`));
      })))));
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-bank]');
  if (!b) return;
  $('#bank-dialog').close();
  if (S.bank?.id === b.dataset.bank) return;
  location.hash = b.dataset.bank;
});

/* ---------- Loading a bank ---------- */
handlers.progress = ({ got, total }) => {
  const bar = $('#loading-bar');
  $('.loading .bar').classList.toggle('indeterminate', !total);
  if (total) bar.style.width = Math.min(100, (got / total) * 100).toFixed(1) + '%';
  $('#loading-detail').textContent = total ? `${fmtMB(got)} of ${fmtMB(total)}` : fmtMB(got);
};
const STATUS = { Downloading: 'Grinding…', 'Reading questions': 'Sifting the powder…' };
handlers.status = ({ text }) => {
  $('#loading-text').textContent = STATUS[text] || text + '…';
  if (text !== 'Downloading') { $('.loading .bar').classList.add('indeterminate'); $('#loading-detail').textContent = ''; }
};
handlers['update-available'] = () => ($('#update-note').hidden = false);

let loadToken = 0;
function loadBank(id, force = false) {
  const bank = bankById(id);
  if (!bank) return showWelcome();
  const token = ++loadToken;
  S.bank = bank;
  store.set('pestle:last', id);
  $('#bank-name').textContent = bank.subject + (bank.label ? ' · ' + bank.label : '');
  document.title = `${bank.subject} — Pestle`;
  closeAnswer();
  $('#welcome').hidden = true;
  $('#results-bar').hidden = true;
  $('#update-note').hidden = true;
  $('#empty').hidden = true;
  $('#cards').replaceChildren();
  $('#filters').hidden = true;
  $('#search-wrap').hidden = true;
  $('#pdf-btn').hidden = true;
  $('#layout').classList.add('no-bank');
  $('#layout').classList.remove('has-bank');
  const L = $('#loading');
  L.hidden = false;
  $('#loading-text').textContent = 'Fetching the mortar…';
  $('#loading-detail').textContent = '';
  $('#loading-bar').style.width = '0';
  $('.loading .bar').classList.add('indeterminate');

  handlers.loaded = (m) => {
    if (token !== loadToken) return;
    L.hidden = true;
    onLoaded(m.items, m.cached);
  };
  handlers.error = (m) => {
    if (token !== loadToken) return;
    $('#loading-text').textContent = 'The pestle slipped. Couldn’t load this bank.';
    $('#loading-detail').textContent = m.message + ' — check your connection and try again.';
    $('.loading .bar').classList.remove('indeterminate');
  };
  worker.postMessage({ type: 'load', url: bankUrl(bank), force });
}

function onLoaded(items, cached) {
  S.items = items;
  S.byId = new Map(items.map((it) => [it.id, it]));
  S.meta = new Map(items.map((it, i) => [it.id, { ...parseId(it.id), order: i }]));
  S.done = new Set(store.get(`pestle:done:${S.bank.id}`, []));
  S.pdf = store.get(`pestle:pdf:${S.bank.id}`, []).filter((id) => S.byId.has(id));
  S.f = { ...defaultFilters(), ...store.get(`pestle:f:${S.bank.id}`, {}) };
  S.searchIds = null;
  $('#search').value = '';
  buildTopicTree();
  renderFilters();
  $('#filters').hidden = false;
  $('#search-wrap').hidden = false;
  $('#pdf-btn').hidden = false;
  $('#layout').classList.remove('no-bank');
  $('#layout').classList.add('has-bank');
  updatePdfCount();
  applyFilters();
  renderBankGrids();
  if (cached) worker.postMessage({ type: 'check-update' });
  else navigator.storage?.persist?.().catch(() => {});
}

function showWelcome() {
  S.bank = null;
  document.title = 'Pestle — IB question grinder';
  $('#bank-name').textContent = 'Choose a question bank';
  $('#welcome').hidden = false;
  for (const id of ['#loading', '#results-bar', '#filters', '#search-wrap', '#pdf-btn', '#empty', '#update-note']) $(id).hidden = true;
  $('#cards').replaceChildren();
  $('#layout').classList.add('no-bank');
  $('#layout').classList.remove('has-bank');
  closeAnswer();
  renderBankGrids();
}

/* ---------- Filters ---------- */
function buildTopicTree() {
  const topicN = new Map();
  const co = new Map(); // sub -> Map(topic -> n)
  const subN = new Map();
  for (const it of S.items) {
    for (const t of it.topics) topicN.set(t, (topicN.get(t) || 0) + 1);
    for (const s of it.subtopics) {
      subN.set(s, (subN.get(s) || 0) + 1);
      if (!co.has(s)) co.set(s, new Map());
      for (const t of it.topics) co.get(s).set(t, (co.get(s).get(t) || 0) + 1);
    }
  }
  const byTopic = new Map([...topicN.keys()].map((t) => [t, []]));
  const orphans = [];
  for (const [s, n] of subN) {
    let best = null, bestN = 0;
    for (const [t, c] of co.get(s)) if (c > bestN) { best = t; bestN = c; }
    (best ? byTopic.get(best) : orphans).push({ sub: s, n });
  }
  const cmp = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  S.topicTree = [...byTopic].sort(([a], [b]) => cmp(a, b)).map(([topic, subs]) => ({
    topic, n: topicN.get(topic), subs: subs.sort((a, b) => cmp(a.sub, b.sub)),
  }));
  if (orphans.length) S.topicTree.push({ topic: null, n: 0, subs: orphans.sort((a, b) => cmp(a.sub, b.sub)) });
}

function chipGroup(el, values, labels, key) {
  el.replaceChildren(...values.map((v) => h('button', {
    class: 'chip', 'aria-pressed': String(S.f[key].includes(v)), 'data-key': key, 'data-v': v,
  }, labels[v] || v)));
}

function renderFilters() {
  const papers = [...new Set([...S.meta.values()].map((m) => m.paper).filter(Boolean))].sort();
  chipGroup($('#paper-chips'), papers, Object.fromEntries(papers.map((p) => [p, 'Paper ' + p])), 'papers');
  const levels = ['SL', 'HL'].filter((l) => [...S.meta.values()].some((m) => m.level === l));
  chipGroup($('#level-chips'), levels, {}, 'levels');
  $('#paper-chips').closest('.fgroup').hidden = papers.length < 2;
  $('#level-chips').closest('.fgroup').hidden = levels.length < 2;

  const years = [...new Set([...S.meta.values()].map((m) => m.year).filter(Boolean))].sort();
  $('#year-group').hidden = years.length < 2;
  const opts = (sel) => [h('option', { value: '' }, 'Any'), ...years.map((y) => h('option', { value: String(y), selected: String(y) === sel }, String(y)))];
  $('#year-from').replaceChildren(...opts(S.f.yearFrom));
  $('#year-to').replaceChildren(...opts(S.f.yearTo));

  const chev = '<path d="m9 6 6 6-6 6"/>';
  $('#topic-tree').replaceChildren(...S.topicTree.map((node) => {
    const open = node.subs.some((s) => S.f.subs.includes(s.sub));
    const subs = h('div', { class: 'subs' }, node.subs.map((s) => h('div', { class: 'sub' },
      h('label', { class: 'check', title: s.sub },
        h('input', { type: 'checkbox', checked: S.f.subs.includes(s.sub), 'data-sub': s.sub }),
        h('span', { class: 'lbl' }, prettyTopic(s.sub)),
        h('span', { class: 'n' }, String(s.n))))));
    if (!node.topic) return h('div', { class: 'topic open' }, h('div', { class: 'topic-row' }, h('span', { class: 'check' }, h('span', { class: 'lbl' }, 'Other subtopics'))), subs);
    return h('div', { class: 'topic' + (open ? ' open' : '') },
      h('div', { class: 'topic-row' },
        node.subs.length ? h('button', { class: 'expand', 'aria-label': 'Show subtopics', 'aria-expanded': String(open) }, icon(chev)) : h('span', { class: 'expand' }),
        h('label', { class: 'check', title: node.topic },
          h('input', { type: 'checkbox', checked: S.f.topics.includes(node.topic), 'data-topic': node.topic }),
          h('span', { class: 'lbl' }, prettyTopic(node.topic)),
          h('span', { class: 'n' }, String(node.n)))),
      subs);
  }));

  $('#hide-done').checked = S.f.hideDone;
  $('#only-pdf').checked = S.f.onlyPdf;
  $('#sort').value = S.f.sort;
}

function saveFilters() { store.set(`pestle:f:${S.bank.id}`, S.f); }
function setFilter(mut) { mut(S.f); saveFilters(); applyFilters(); }

$('#filters').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (chip) {
    const { key, v } = chip.dataset;
    const on = chip.getAttribute('aria-pressed') !== 'true';
    chip.setAttribute('aria-pressed', String(on));
    return setFilter((f) => { f[key] = on ? [...f[key], v] : f[key].filter((x) => x !== v); });
  }
  const ex = e.target.closest('button.expand');
  if (ex) {
    const t = ex.closest('.topic');
    t.classList.toggle('open');
    ex.setAttribute('aria-expanded', String(t.classList.contains('open')));
  }
  if (e.target.closest('[data-close-filters]')) closeFilters();
});
$('#filters').addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.topic != null) {
    const t = el.dataset.topic;
    const node = S.topicTree.find((n) => n.topic === t);
    // A whole topic supersedes its individual subtopics.
    const subsOf = new Set(node?.subs.map((s) => s.sub));
    if (el.checked) el.closest('.topic').querySelectorAll('[data-sub]').forEach((c) => (c.checked = false));
    setFilter((f) => {
      f.topics = el.checked ? [...f.topics, t] : f.topics.filter((x) => x !== t);
      if (el.checked) f.subs = f.subs.filter((s) => !subsOf.has(s));
    });
  } else if (el.dataset.sub != null) {
    const s = el.dataset.sub;
    if (el.checked) {
      const top = el.closest('.topic').querySelector('[data-topic]');
      if (top?.checked) top.checked = false;
      setFilter((f) => { f.subs = [...f.subs, s]; if (top) f.topics = f.topics.filter((x) => x !== top.dataset.topic); });
    } else setFilter((f) => { f.subs = f.subs.filter((x) => x !== s); });
  } else if (el.id === 'year-from') setFilter((f) => (f.yearFrom = el.value));
  else if (el.id === 'year-to') setFilter((f) => (f.yearTo = el.value));
  else if (el.id === 'hide-done') setFilter((f) => (f.hideDone = el.checked));
  else if (el.id === 'only-pdf') setFilter((f) => (f.onlyPdf = el.checked));
  else if (el.id === 'sort') { S.seed = Math.random(); setFilter((f) => (f.sort = el.value)); }
});
$('#topics-clear').addEventListener('click', () => {
  $('#topic-tree').querySelectorAll('input').forEach((c) => (c.checked = false));
  setFilter((f) => { f.topics = []; f.subs = []; });
});

function applyFilters() {
  const f = S.f;
  const topics = new Set(f.topics), subs = new Set(f.subs), papers = new Set(f.papers), levels = new Set(f.levels);
  const yf = f.yearFrom ? Number(f.yearFrom) : null, yt = f.yearTo ? Number(f.yearTo) : null;
  const pdf = new Set(S.pdf);
  const out = [];
  for (const it of S.items) {
    const m = S.meta.get(it.id);
    if (papers.size && !papers.has(m.paper)) continue;
    if (levels.size && !levels.has(m.level)) continue;
    if ((yf || yt) && (!m.year || (yf && m.year < yf) || (yt && m.year > yt))) continue;
    if ((topics.size || subs.size) && !it.topics.some((t) => topics.has(t)) && !it.subtopics.some((s) => subs.has(s))) continue;
    if (f.hideDone && S.done.has(it.id)) continue;
    if (f.onlyPdf && !pdf.has(it.id)) continue;
    if (S.searchIds && !S.searchIds.has(it.id)) continue;
    out.push(it.id);
  }
  sortIds(out);
  S.results = out;
  const nDone = out.reduce((n, id) => n + S.done.has(id), 0);
  $('#results-count').textContent = `${out.length.toLocaleString()} question${out.length === 1 ? '' : 's'}` + (nDone ? ` · ${nDone} done` : '');
  $('#filters-count').textContent = out.length.toLocaleString();
  $('#results-bar').hidden = false;
  $('#empty').hidden = out.length > 0;
  renderList();
}

function sortIds(ids) {
  const M = S.meta;
  const by = {
    newest: (a, b) => M.get(b).sortKey - M.get(a).sortKey || M.get(a).order - M.get(b).order,
    oldest: (a, b) => M.get(a).sortKey - M.get(b).sortKey || M.get(a).order - M.get(b).order,
    bank: (a, b) => M.get(a).order - M.get(b).order,
  }[S.f.sort];
  if (by) return ids.sort(by);
  // Seeded shuffle so re-renders (e.g. marking done) don't reshuffle.
  let x = Math.floor(S.seed * 2 ** 31) || 1;
  const rnd = () => ((x = (x * 48271) % 2147483647) / 2147483647);
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  return ids;
}

/* ---------- Search ---------- */
let searchTimer, searchSeq = 0;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  searchTimer = setTimeout(async () => {
    const my = ++searchSeq;
    if (!q) { S.searchIds = null; return applyFilters(); }
    const { ids } = await rpc('search', { q });
    if (my !== searchSeq) return;
    S.searchIds = new Set(ids);
    applyFilters();
  }, 220);
});

/* ---------- Question list (rendered in small batches) ---------- */
function renderList() {
  S.gen++;
  S.rendered = 0;
  S.busy = false;
  $('#cards').replaceChildren();
  loadMore();
}

async function loadMore() {
  if (S.busy || S.rendered >= S.results.length) return;
  S.busy = true;
  const gen = S.gen;
  const ids = S.results.slice(S.rendered, S.rendered + PAGE);
  const items = await getHtml(ids, ['q']);
  if (gen !== S.gen) return;
  const frag = document.createDocumentFragment();
  for (const it of items) frag.append(card(it));
  $('#cards').append(frag);
  S.rendered += ids.length;
  S.busy = false;
  // Keep filling while the sentinel is still near the viewport.
  if ($('#sentinel').getBoundingClientRect().top < innerHeight + 1500) requestAnimationFrame(loadMore);
}
new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && loadMore(), { rootMargin: '1500px 0px' }).observe($('#sentinel'));

function card({ id, q }) {
  const it = S.byId.get(id), m = S.meta.get(id);
  const done = S.done.has(id), inPdf = S.pdf.includes(id);
  const tags = [m.session, m.paper && 'Paper ' + m.paper, m.tz].filter(Boolean).map((t) => h('span', { class: 'tag' }, t));
  if (m.rawLevel) tags.unshift(h('span', { class: 'tag lvl' }, m.rawLevel));
  const topicText = [...it.subtopics.length ? it.subtopics : it.topics].map(prettyTopic).join(' · ');
  const body = h('div', { class: 'qhtml' });
  body.append(clean(q));
  return h('article', { class: 'card' + (done ? ' is-done' : ''), 'data-id': id, tabIndex: -1 },
    h('header', { class: 'card-head' }, h('h3', {}, id), h('div', { class: 'tags' }, tags)),
    topicText ? h('p', { class: 'card-topics' }, topicText) : null,
    body,
    h('footer', { class: 'card-foot' },
      h('button', { class: 'btn', 'data-act': 'ms', disabled: !it.ms }, 'Markscheme'),
      h('button', { class: 'btn', 'data-act': 'er', disabled: !it.er }, 'Examiners’ report'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn done' + (done ? ' on' : ''), 'data-act': 'done', 'aria-pressed': String(done) }, done ? '✓ Done' : 'Mark done'),
      h('button', { class: 'btn' + (inPdf ? ' on' : ''), 'data-act': 'pdf', 'aria-pressed': String(inPdf) }, inPdf ? '✓ In PDF' : 'Add to PDF'),
      h('div', { class: 'menu' },
        h('button', { class: 'btn', 'data-act': 'more', 'aria-label': 'More actions', 'aria-haspopup': 'true' }, icon('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>')))));
}

$('#cards').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  const c = e.target.closest('.card');
  if (!c) return;
  setActive(c, false);
  if (!btn) return;
  const id = c.dataset.id;
  switch (btn.dataset.act) {
    case 'ms': case 'er': openAnswer(id, btn.dataset.act); break;
    case 'done': toggleDone(id, c); break;
    case 'pdf': togglePdf(id, c); break;
    case 'more': toggleMenu(btn, id); break;
    case 'report': report(id); break;
    case 'copy': copyId(id); break;
  }
});

function toggleMenu(btn, id) {
  const wrap = btn.parentElement;
  const open = wrap.querySelector('.menu-pop');
  document.querySelectorAll('.menu-pop').forEach((p) => p.remove());
  if (open) return;
  wrap.append(h('div', { class: 'menu-pop', role: 'menu' },
    h('button', { role: 'menuitem', 'data-act': 'copy' }, 'Copy question ID'),
    h('button', { role: 'menuitem', 'data-act': 'report' }, 'Report problem…')));
}
document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) document.querySelectorAll('.menu-pop').forEach((p) => p.remove()); });

function copyId(id) {
  navigator.clipboard?.writeText(id).then(() => toast('Copied ' + id), () => toast(id));
}
function report(id) {
  const subject = `Pestle report: ${S.bank.file.replace('.json', '')} — ${id}`;
  const body = `Question: ${id}\nBank: ${S.bank.file}\nIssue (missing image / missing part / wrong topic / other):\n\n`;
  location.href = `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function toggleDone(id, c) {
  const on = !S.done.has(id);
  on ? S.done.add(id) : S.done.delete(id);
  store.set(`pestle:done:${S.bank.id}`, [...S.done]);
  c = c || cardEl(id);
  if (c) {
    c.classList.toggle('is-done', on);
    const b = c.querySelector('[data-act="done"]');
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '✓ Done' : 'Mark done';
  }
  if (on) toast(S.f.hideDone ? 'Ground. It’ll be hidden next time you filter.' : DONE_QUIPS[S.done.size % DONE_QUIPS.length]);
}

function togglePdf(id, c) {
  const on = !S.pdf.includes(id);
  S.pdf = on ? [...S.pdf, id] : S.pdf.filter((x) => x !== id);
  savePdf();
  c = c || cardEl(id);
  if (c) {
    const b = c.querySelector('[data-act="pdf"]');
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '✓ In PDF' : 'Add to PDF';
  }
}
function savePdf() { store.set(`pestle:pdf:${S.bank.id}`, S.pdf); updatePdfCount(); }
function updatePdfCount() { $('#pdf-count').textContent = String(S.pdf.length); }
const cardEl = (id) => $(`.card[data-id="${CSS.escape(id)}"]`);

$('#add-all').addEventListener('click', () => {
  const set = new Set(S.pdf);
  const add = S.results.filter((id) => !set.has(id));
  if (add.length > 150 && !confirm(`Add ${add.length} questions to the PDF list? Very long PDFs can take a while to print.`)) return;
  S.pdf = [...S.pdf, ...add];
  savePdf();
  document.querySelectorAll('.card [data-act="pdf"]').forEach((b) => { b.classList.add('on'); b.setAttribute('aria-pressed', 'true'); b.textContent = '✓ In PDF'; });
  toast(`Added ${add.length} question${add.length === 1 ? '' : 's'}`);
});
$('#random-one').addEventListener('click', () => {
  S.seed = Math.random();
  S.f.sort = 'shuffle';
  $('#sort').value = 'shuffle';
  saveFilters();
  applyFilters();
  $('#list').scrollIntoView({ block: 'start' });
  scrollTo({ top: 0 });
});

/* ---------- Active card + keyboard ---------- */
function setActive(c, scroll = true) {
  if (S.active === c) return;
  S.active?.classList.remove('active');
  S.active = c;
  if (!c) return;
  c.classList.add('active');
  if (scroll) c.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
async function step(dir) {
  const cards = [...document.querySelectorAll('.card')];
  if (!cards.length) return;
  let i = S.active ? cards.indexOf(S.active) : -1;
  if (i === -1) i = dir > 0 ? cards.findIndex((c) => c.getBoundingClientRect().bottom > 80) - 1 : cards.length;
  const next = cards[Math.max(0, Math.min(cards.length - 1, i + dir))];
  setActive(next);
  if (cards.indexOf(next) > cards.length - 3) loadMore();
  if (!$('#answer').hidden) openAnswer(next.dataset.id, S.answer.tab);
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.querySelector('dialog[open]')) return;
    if ($('#filters').classList.contains('open')) return closeFilters();
    if (!$('#answer').hidden) return closeAnswer();
    return;
  }
  if (e.target.closest('input,select,textarea,[contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || !S.bank) return;
  if (document.querySelector('dialog[open]')) return;
  const id = S.active?.dataset.id;
  const k = e.key.toLowerCase();
  if (k === '/') { e.preventDefault(); $('#search').focus(); }
  else if (k === 'j') step(1);
  else if (k === 'k') step(-1);
  else if (k === 'm' && id && S.byId.get(id).ms) openAnswer(id, 'ms');
  else if (k === 'r' && id && S.byId.get(id).er) openAnswer(id, 'er');
  else if (k === 'd' && id) toggleDone(id);
  else if (k === 'p' && id) togglePdf(id);
});

/* ---------- Answer panel ---------- */
async function openAnswer(id, tab) {
  const it = S.byId.get(id);
  if (!it[tab]) tab = it.ms ? 'ms' : 'er';
  S.answer = { id, tab };
  const c = cardEl(id);
  if (c) setActive(c, false);
  $('#answer').hidden = false;
  $('#layout').classList.add('answer-open');
  $('#answer-for').textContent = id;
  $('#tab-ms').disabled = !it.ms;
  $('#tab-er').disabled = !it.er;
  $('#tab-ms').setAttribute('aria-selected', String(tab === 'ms'));
  $('#tab-er').setAttribute('aria-selected', String(tab === 'er'));
  const [res] = await getHtml([id], [tab]);
  if (S.answer.id !== id || S.answer.tab !== tab) return;
  const body = $('#answer-body');
  body.replaceChildren(clean(res[tab]) );
  body.scrollTop = 0;
}
function closeAnswer() {
  $('#answer').hidden = true;
  $('#layout').classList.remove('answer-open');
  S.answer.id = null;
}
$('#answer-close').addEventListener('click', closeAnswer);
$('#tab-ms').addEventListener('click', () => S.answer.id && openAnswer(S.answer.id, 'ms'));
$('#tab-er').addEventListener('click', () => S.answer.id && openAnswer(S.answer.id, 'er'));

/* ---------- Mobile filter drawer ---------- */
function openFilters() {
  $('#filters').classList.add('open');
  $('#scrim').hidden = false;
  $('#filters-btn').setAttribute('aria-expanded', 'true');
}
function closeFilters() {
  $('#filters').classList.remove('open');
  $('#scrim').hidden = true;
  $('#filters-btn').setAttribute('aria-expanded', 'false');
}
$('#filters-btn').addEventListener('click', () => (S.bank ? openFilters() : $('#bank-dialog').showModal()));
$('#scrim').addEventListener('click', closeFilters);

/* ---------- Dialogs ---------- */
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
}
$('#bank-btn').addEventListener('click', () => { renderBankGrids(); $('#bank-dialog').showModal(); });
$('#help-btn').addEventListener('click', () => $('#help-dialog').showModal());
$('#clear-cache').addEventListener('click', async () => {
  if (!confirm('Delete all downloaded question banks from this device? They will be downloaded again next time you open them.')) return;
  try { await caches.delete('pestle-banks-v1'); } catch {}
  toast('Downloaded banks deleted');
  renderBankGrids();
});
$('#update-btn').addEventListener('click', () => S.bank && loadBank(S.bank.id, true));

/* ---------- Theme ---------- */
$('#theme-btn').addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('pestle:theme', next); } catch {}
});

/* ---------- Print / PDF ---------- */
function renderPdfDialog() {
  const n = S.pdf.length;
  $('#pdf-summary').textContent = n ? `${n} question${n === 1 ? '' : 's'} in your list, in the order you added them.` : 'Your list is empty. Use “Add to PDF” on questions to build a test.';
  $('#pdf-list').replaceChildren(...S.pdf.map((id) => h('li', {}, id, h('button', { 'data-rm': id, 'aria-label': 'Remove ' + id }, 'Remove'))));
  $('#pdf-go').disabled = !n;
  $('#pdf-clear').disabled = !n;
}
$('#pdf-btn').addEventListener('click', () => { renderPdfDialog(); $('#pdf-dialog').showModal(); });
$('#pdf-list').addEventListener('click', (e) => {
  const id = e.target.dataset.rm;
  if (!id) return;
  S.pdf = S.pdf.filter((x) => x !== id);
  savePdf(); renderPdfDialog();
  const c = cardEl(id); if (c) { S.pdf.push(id); togglePdf(id, c); }
});
$('#pdf-clear').addEventListener('click', () => {
  if (!confirm('Remove all questions from the PDF list?')) return;
  const ids = S.pdf; S.pdf = []; savePdf(); renderPdfDialog();
  for (const id of ids) { const c = cardEl(id); if (c) { S.pdf.push(id); togglePdf(id, c); } }
});
$('#pdf-go').addEventListener('click', async () => {
  const withMs = $('#pdf-ms').checked, withEr = $('#pdf-er').checked, showIds = $('#pdf-ids').checked;
  const btn = $('#pdf-go');
  btn.disabled = true; btn.textContent = 'Preparing…';
  const fields = ['q', withMs && 'ms', withEr && 'er'].filter(Boolean);
  const items = await getHtml(S.pdf, fields);
  const head = (i, id) => h('h3', {}, `Question ${i + 1}` + (showIds ? ` · ${id}` : ''));
  const block = (i, id, html) => { const d = h('div', { class: 'qhtml' }); d.append(clean(html)); return h('section', { class: 'pq' }, head(i, id), d); };
  const parts = [
    h('h1', {}, `${S.bank.subject} practice test`),
    h('p', { class: 'sub' }, `${items.length} questions · ground with Pestle`),
    ...items.map((it, i) => block(i, it.id, it.q))];
  if (withMs) parts.push(h('h2', { class: 'break' }, 'Markschemes'), ...items.map((it, i) => block(i, it.id, it.ms || '<p><em>No markscheme available.</em></p>')));
  if (withEr) parts.push(h('h2', { class: 'break' }, 'Examiners’ reports'), ...items.filter((it) => it.er).map((it) => block(items.indexOf(it), it.id, it.er)));
  btn.disabled = false; btn.textContent = 'Print / Save PDF';
  $('#pdf-dialog').close();
  printDoc(parts);
});

/** Puts nodes into the print-only root, waits for images, and opens the print dialog. */
async function printDoc(nodes) {
  const root = $('#print-root');
  root.replaceChildren(...nodes);
  const imgs = [...root.querySelectorAll('img')];
  imgs.forEach((img) => (img.loading = 'eager'));
  await Promise.all(imgs.map((img) => img.decode().catch(() => {})));
  window.print();
}
addEventListener('afterprint', () => $('#print-root').replaceChildren());

/* ---------- Mock papers ---------- */
const mock = initMock({ S, $, h, getHtml, clean, printDoc, toast });
$('#mock-btn').addEventListener('click', () => mock.open());

/* ---------- Routing ---------- */
function route() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (id && bankById(id)) { if (S.bank?.id !== id) loadBank(id); }
  else showWelcome();
}
addEventListener('hashchange', route);
if (!location.hash) {
  const last = store.get('pestle:last', null);
  if (last && bankById(last)) history.replaceState(null, '', '#' + last);
}
route();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
