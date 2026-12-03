// Data worker: downloads, caches, parses and serves a question bank so the
// page itself never blocks on a 100 MB JSON.parse. The page only ever receives
// a light index plus the HTML of the questions it is actually showing.

const CACHE = 'pestle-banks-v1';
let bank = null; // { url, byId: Map<id, record>, text: Map<id, string> | null }

const post = (msg) => self.postMessage(msg);

// Version = Last-Modified + Content-Length (ETag isn't exposed cross-origin).
const versionOf = (res) =>
  `${res.headers.get('last-modified') || ''}|${res.headers.get('content-length') || ''}`;

async function download(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const version = versionOf(res);
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0, lastPost = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    const now = Date.now();
    if (now - lastPost > 100) { lastPost = now; post({ type: 'progress', got, total }); }
  }
  post({ type: 'progress', got, total: total || got });
  const blob = new Blob(chunks, { type: 'application/json' });
  try {
    const cache = await caches.open(CACHE);
    await cache.put(url, new Response(blob, { headers: { 'x-version': version, 'content-type': 'application/json' } }));
  } catch (e) { /* quota or private mode: still usable, just not cached */ }
  return { blob, version };
}

async function fromCache(url) {
  try {
    const cache = await caches.open(CACHE);
    const res = await cache.match(url);
    if (!res) return null;
    return { blob: await res.blob(), version: res.headers.get('x-version') || '' };
  } catch { return null; }
}

// Total marks for a question: the "[N]" tags, usually inside <div class="marks">.
// Some banks write them as bare "[N]" at the end of a paragraph instead.
// Returns 0 when no marks are written (e.g. multiple-choice Paper 1s).
const MARKS_DIV = /class="marks"[^>]*>\s*\[(\d{1,2})\]/g;
const MARKS_BARE = /\[(\d{1,2})\]\s*(?=<|$)/g;
function marksOf(html) {
  if (!html) return 0;
  let n = 0;
  for (const m of html.matchAll(MARKS_DIV)) n += Number(m[1]);
  if (n) return n;
  for (const m of html.matchAll(MARKS_BARE)) n += Number(m[1]);
  return n;
}

// Multiple-choice markschemes are just the letter ("<p>D</p>"). Returns it, or '' for anything else.
function mcqAnswer(html) {
  if (!html || html.length > 400) return '';
  const t = html.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  const m = t.match(/^([A-D])\.?$/i);
  return m ? m[1].toUpperCase() : '';
}

function index(records) {
  const byId = new Map();
  const items = [];
  for (const r of records) {
    const id = r.question_id;
    if (!id || byId.has(id)) continue;
    byId.set(id, r);
    const sub = Array.isArray(r.subtopics) ? r.subtopics : r.subtopics ? [r.subtopics] : [];
    items.push({
      id,
      topics: (r.topics || []).map((t) => String(t).trim()).filter(Boolean),
      subtopics: sub.map((t) => String(t).trim()).filter(Boolean),
      ms: !!r.Markscheme,
      er: !!r['Examiners report'],
      mk: marksOf(r.Question),
      ans: mcqAnswer(r.Markscheme),
    });
  }
  return { byId, items };
}

async function load(url, force) {
  let src = force ? null : await fromCache(url);
  const cached = !!src;
  if (!src) {
    post({ type: 'status', text: 'Downloading' });
    src = await download(url);
  }
  post({ type: 'status', text: 'Reading questions' });
  const records = JSON.parse(await src.blob.text());
  const { byId, items } = index(records);
  bank = { url, byId, text: null, version: src.version };
  post({ type: 'loaded', items, cached, version: src.version });
}

async function checkUpdate() {
  if (!bank) return;
  try {
    const res = await fetch(bank.url, { method: 'HEAD', cache: 'no-store' });
    if (res.ok && bank.version && versionOf(res) !== bank.version) post({ type: 'update-available' });
  } catch { /* offline: ignore */ }
}

function plain(html) {
  return (html || '')
    .replace(/src="data:[^"]*"/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function search(q) {
  if (!bank) return [];
  if (!bank.text) {
    bank.text = new Map();
    for (const [id, r] of bank.byId) bank.text.set(id, id.toLowerCase() + ' ' + plain(r.Question));
  }
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  for (const [id, t] of bank.text) if (terms.every((w) => t.includes(w))) out.push(id);
  return out;
}

self.onmessage = async ({ data: m }) => {
  try {
    switch (m.type) {
      case 'load':
        bank = null;
        await load(m.url, m.force);
        break;
      case 'check-update':
        await checkUpdate();
        break;
      case 'get': {
        const out = m.ids.map((id) => {
          const r = bank?.byId.get(id) || {};
          return {
            id,
            q: m.fields.includes('q') ? r.Question || '' : undefined,
            ms: m.fields.includes('ms') ? r.Markscheme || '' : undefined,
            er: m.fields.includes('er') ? r['Examiners report'] || '' : undefined,
          };
        });
        post({ type: 'got', req: m.req, items: out });
        break;
      }
      case 'search':
        post({ type: 'searched', req: m.req, ids: search(m.q) });
        break;
      case 'forget':
        try { await (await caches.open(CACHE)).delete(m.url); } catch {}
        break;
    }
  } catch (e) {
    post({ type: 'error', req: m.req, message: String(e?.message || e) });
  }
};
