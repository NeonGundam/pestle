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
  mcq: {}, // id -> letter picked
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
  structure(root);
  return document.importNode(root, true);
}

// Banks use two layouts for question parts. Both become one grid row:
// [label] [body] [marks], so marks sit at the right, level with the first line.
const MARK_RE = /^\[\d{1,3}\]$/;
function part(el, labelText, nodes, marksText) {
  const lab = document.createElement('div');
  lab.className = 'qn-label';
  lab.textContent = (labelText || '').replace(/\s+/g, ' ').trim();
  const body = document.createElement('div');
  body.className = 'qn-body';
  body.append(...nodes);
  const mk = document.createElement('div');
  mk.className = 'qn-marks';
  mk.textContent = (marksText || '').replace(/\s+/g, '');
  el.replaceChildren(lab, body, mk);
  el.classList.add('qpart');
  if (!lab.textContent) el.classList.add('no-label');
}
function structure(root) {
  // 2025-style: .t_qn_question_content > .qn_code_number + .qc_body + .qc_marks_available
  for (const q of root.querySelectorAll('.t_qn_question_content')) {
    const label = q.querySelector(':scope > .qn_code_number');
    const marks = q.querySelector(':scope > .qc_marks_available');
    part(q, label?.textContent, [...q.childNodes].filter((n) => n !== label && n !== marks), marks?.textContent);
  }
  // Older style: .question > content… + .marks + .question_part_label (after the text)
  for (const q of root.querySelectorAll('.question, .specification')) {
    if (q.classList.contains('qpart')) continue;
    const label = q.querySelector(':scope > .question_part_label');
    let marks = q.querySelector(':scope > .marks');
    if (!marks) {
      const last = [...q.children].reverse().find((c) => c !== label && c.textContent.trim());
      if (last && MARK_RE.test(last.textContent.trim())) marks = last;
    }
    if (!label && !marks) continue;
    part(q, label?.textContent, [...q.childNodes].filter((n) => n !== label && n !== marks), marks?.textContent);
  }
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
    if (!(await caches.has('pestle-banks-v1'))) return new Set();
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
        return h('div', { class: 'bank-item' },
          h('button', { class: 'bank-row' + (S.bank?.id === b.id ? ' current' : ''), 'data-bank': b.id },
            h('span', { class: 'bank-label' }, b.label || 'All questions'),
            isSaved ? h('span', { class: 'saved' }, '✓ on device') : h('span', { class: 'size' }, `${b.mb} MB`)),
          isSaved ? h('button', { class: 'icon-btn bank-del', 'data-del': b.id, 'aria-label': `Delete downloaded ${b.subject} ${b.label} bank`.trim(), title: 'Delete from this device' },
            icon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>')) : h('span', { class: 'bank-del-slot', 'aria-hidden': 'true' }));
      })))));
  }
}
document.addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) {
    const b = bankById(del.dataset.del);
    if (!confirm(`Delete the downloaded ${b.subject}${b.label ? ' (' + b.label + ')' : ''} bank from this device? It will download again (${b.mb} MB) next time you open it. Done marks and PDF lists are kept.`)) return;
    try { await (await caches.open('pestle-banks-v1')).delete(bankUrl(b)); } catch {}
    toast('Deleted from this device');
    renderBankGrids();
    updateStorage();
    return;
  }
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
  S.mcq = store.get(`pestle:mcq:${S.bank.id}`, {});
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
        h('span', { class: 'n', 'data-cs': s.sub }, String(s.n))))));
    if (!node.topic) return h('div', { class: 'topic open' }, h('div', { class: 'topic-row' }, h('span', { class: 'check' }, h('span', { class: 'lbl' }, 'Other subtopics'))), subs);
    return h('div', { class: 'topic' + (open ? ' open' : '') },
      h('div', { class: 'topic-row' },
        node.subs.length ? h('button', { class: 'expand', 'aria-label': 'Show subtopics', 'aria-expanded': String(open) }, icon(chev)) : h('span', { class: 'expand' }),
        h('label', { class: 'check', title: node.topic },
          h('input', { type: 'checkbox', checked: S.f.topics.includes(node.topic), 'data-topic': node.topic }),
          h('span', { class: 'lbl' }, prettyTopic(node.topic)),
          h('span', { class: 'n', 'data-ct': node.topic }, String(node.n)))),
      subs);
  }));

  updateCounts();
  $('#hide-done').checked = S.f.hideDone;
  $('#only-pdf').checked = S.f.onlyPdf;
  $('#sort').value = S.f.sort;
}

/** Topic counts show progress once you've marked some done: "3/29". */
function updateCounts() {
  const dt = new Map(), ds = new Map();
  for (const id of S.done) {
    const it = S.byId.get(id);
    if (!it) continue;
    for (const t of it.topics) dt.set(t, (dt.get(t) || 0) + 1);
    for (const x of it.subtopics) ds.set(x, (ds.get(x) || 0) + 1);
  }
  for (const node of S.topicTree) {
    const set = (el, d, n) => { if (el) { el.textContent = d ? `${d}/${n}` : String(n); el.classList.toggle('has-done', !!d); } };
    if (node.topic) set($(`[data-ct="${CSS.escape(node.topic)}"]`), dt.get(node.topic), node.n);
    for (const s of node.subs) set($(`[data-cs="${CSS.escape(s.sub)}"]`), ds.get(s.sub), s.n);
  }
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
  updateTally();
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
  if (it.ans) markOptions(body);
  const answerUi = it.ans
    ? h('div', { class: 'mcq', role: 'group', 'aria-label': 'Your answer' },
        ['A', 'B', 'C', 'D'].map((L) => h('button', { class: 'btn opt', 'data-act': 'pick', 'data-opt': L, 'aria-label': 'Answer ' + L }, L)),
        h('span', { class: 'mcq-result', 'aria-live': 'polite' }))
    : h('button', { class: 'btn', 'data-act': 'ms', disabled: !it.ms }, 'Markscheme');
  const el = h('article', { class: 'card' + (done ? ' is-done' : '') + (it.ans ? ' is-mcq' : ''), 'data-id': id, tabIndex: -1 },
    h('header', { class: 'card-head' }, h('h3', {}, id), h('div', { class: 'tags' }, tags)),
    topicText ? h('p', { class: 'card-topics' }, topicText) : null,
    body,
    h('footer', { class: 'card-foot' },
      h('div', { class: 'foot-l' },
        answerUi,
        it.er ? h('button', { class: 'btn', 'data-act': 'er' }, it.ans ? 'Report' : 'Examiners’ report') : null),
      h('div', { class: 'foot-r' },
        h('button', { class: 'btn done' + (done ? ' on' : ''), 'data-act': 'done', 'aria-pressed': String(done) }, done ? '✓ Done' : 'Mark done'),
        h('button', { class: 'btn' + (inPdf ? ' on' : ''), 'data-act': 'pdf', 'aria-pressed': String(inPdf) }, inPdf ? '✓ In PDF' : 'Add to PDF'),
        h('div', { class: 'menu' },
          h('button', { class: 'btn', 'data-act': 'more', 'aria-label': 'More actions', 'aria-haspopup': 'true' }, icon('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'))))));
  if (it.ans) showMcq(el, id);
  return el;
}

/* ---------- Multiple choice ---------- */
// Find the A–D option lines in the question so they can be tapped and marked.
function markOptions(body) {
  const found = new Map();
  for (const el of body.querySelectorAll('p, li, td')) {
    if (el.querySelector('p, li, td')) continue;
    const m = el.textContent.replace(/\u00a0/g, ' ').trim().match(/^([A-D])(?:[.)]|$)/);
    if (m && !found.has(m[1])) found.set(m[1], el);
  }
  if (found.size !== 4) return; // options are probably an image; the buttons still work
  for (const [L, el] of found) { el.classList.add('mcq-opt'); el.dataset.opt = L; el.dataset.act = 'pick'; }
}
function showMcq(c, id) {
  const pick = S.mcq[id], ans = S.byId.get(id).ans;
  c.classList.toggle('answered', !!pick);
  for (const el of c.querySelectorAll('[data-opt]')) {
    el.classList.toggle('right', !!pick && el.dataset.opt === ans);
    el.classList.toggle('wrong', !!pick && el.dataset.opt === pick && pick !== ans);
    if (el.tagName === 'BUTTON') el.disabled = !!pick;
  }
  const r = c.querySelector('.mcq-result');
  r.replaceChildren();
  if (pick) r.append(pick === ans ? '✓ Correct' : `✗ It’s ${ans}`, ' ', h('button', { class: 'link-btn', 'data-act': 'unpick' }, 'Retry'));
}
function pickMcq(id, L, c) {
  if (S.mcq[id]) return;
  S.mcq[id] = L;
  store.set(`pestle:mcq:${S.bank.id}`, S.mcq);
  showMcq(c, id);
  updateTally();
}
function unpickMcq(id, c) {
  delete S.mcq[id];
  store.set(`pestle:mcq:${S.bank.id}`, S.mcq);
  showMcq(c, id);
  updateTally();
}
function updateTally() {
  let n = 0, right = 0;
  for (const id of S.results) {
    const p = S.mcq[id];
    if (p) { n++; if (p === S.byId.get(id).ans) right++; }
  }
  const t = $('#mcq-tally');
  t.hidden = !n;
  t.textContent = n ? `Multiple choice: ${right}/${n} correct` : '';
}

$('#cards').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  const c = e.target.closest('.card');
  if (!c) return;
  setActive(c, false);
  if (!btn) return;
  const id = c.dataset.id;
  switch (btn.dataset.act) {
    case 'pick': pickMcq(id, btn.dataset.opt, c); break;
    case 'unpick': unpickMcq(id, c); break;
    case 'ms': case 'er': openAnswer(id, btn.dataset.act); break;
    case 'done': toggleDone(id, c); break;
    case 'pdf': togglePdf(id, c); break;
    case 'more': toggleMenu(btn, id); break;
    case 'report': report(); break;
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
    h('button', { role: 'menuitem', 'data-act': 'report' }, 'Report problem (pirateib.sh)')));
}
document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) document.querySelectorAll('.menu-pop').forEach((p) => p.remove()); });

function copyId(id) {
  navigator.clipboard?.writeText(id).then(() => toast('Copied ' + id), () => toast(id));
}
function report() {
  window.open('https://pirateib.sh/', '_blank', 'noopener');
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
  updateCounts();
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
  else if (/^[1-4]$/.test(k) && id && S.byId.get(id).ans) pickMcq(id, 'ABCD'[Number(k) - 1], S.active);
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
  if (matchMedia('(max-width: 860px)').matches) $('#scrim').hidden = false;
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
  if (!$('#filters').classList.contains('open')) $('#scrim').hidden = true;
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
$('#scrim').addEventListener('click', () => ($('#filters').classList.contains('open') ? closeFilters() : closeAnswer()));

/* ---------- Dialogs ---------- */
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
}
$('#bank-btn').addEventListener('click', () => { renderBankGrids(); $('#bank-dialog').showModal(); });
$('#help-btn').addEventListener('click', () => { updateStorage(); $('#help-dialog').showModal(); });

async function updateStorage() {
  try {
    const { usage } = await navigator.storage.estimate();
    $('#storage-used').textContent = `This site is using about ${fmtMB(usage || 0)} on this device.`;
  } catch { $('#storage-used').textContent = ''; }
}
$('#wipe-all').addEventListener('click', async () => {
  if (!confirm('Delete everything this site stored on this device?\n\nDownloaded banks, done marks, multiple-choice answers, PDF lists, filters and settings will all be removed. The page then reloads.')) return;
  try { for (const k of await caches.keys()) if (k.startsWith('pestle-')) await caches.delete(k); } catch {}
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('pestle:')) localStorage.removeItem(k); } catch {}
  try { sessionStorage.clear(); } catch {}
  try {
    const scope = new URL('./', location.href).href;
    for (const r of (await navigator.serviceWorker?.getRegistrations()) || []) if (r.scope === scope) await r.unregister();
  } catch {}
  location.replace(location.pathname);
});
$('#update-btn').addEventListener('click', () => S.bank && loadBank(S.bank.id, true));

/* ---------- Logo always goes to the landing page ---------- */
$('.brand').addEventListener('click', (e) => {
  e.preventDefault();
  closeFilters();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  if (location.hash) history.pushState(null, '', location.pathname + location.search);
  showWelcome();
  scrollTo({ top: 0 });
});
addEventListener('popstate', route);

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
