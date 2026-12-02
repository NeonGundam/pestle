// Mock paper generator: builds a paper of a chosen type from the loaded bank,
// aiming for the real paper's total marks, spread across topics, plus a
// matching mock markscheme. Same seed + settings → same paper.

import { prettyTopic } from './labels.js';

// Formats we know for certain: [total marks, minutes]. Everything else is
// estimated from the complete past papers in the bank itself.
const KNOWN = {
  mathaaqb: { '1': { SL: [80, 90], HL: [110, 120] }, '2': { SL: [80, 90], HL: [110, 120] }, '3': { HL: [55, 60] } },
  mathaiqb: { '1': { SL: [80, 90], HL: [110, 120] }, '2': { SL: [80, 90], HL: [110, 120] }, '3': { HL: [55, 60] } },
};

const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };

function rng(seed) {
  let x = (Number(seed) % 2147483646) + 1;
  return () => ((x = (x * 48271) % 2147483647) - 1) / 2147483646;
}
function shuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
const newSeed = () => String(Math.floor(1000 + Math.random() * 899000));

export function initMock(ctx) {
  const { S, $, h, getHtml, clean, printDoc, toast } = ctx;
  let current = null; // last generated mock

  /** All the questions of one paper type, with real-paper stats from the bank. */
  function paperInfo(paper, level) {
    const qs = S.items.filter((it) => { const m = S.meta.get(it.id); return m.paper === paper && m.level === level; });
    const mcq = qs.length > 0 && median(qs.map((q) => q.mk)) === 0;
    const sittings = new Map();
    for (const q of qs) {
      const m = S.meta.get(q.id);
      const k = `${m.session}|${m.tz}`;
      const s = sittings.get(k) || { marks: 0, n: 0 };
      s.marks += q.mk; s.n += 1;
      sittings.set(k, s);
    }
    // Only sittings that look complete (at least the typical question count) count towards the estimate.
    const all = [...sittings.values()];
    const typicalN = median(all.map((s) => s.n));
    const full = all.filter((s) => s.n >= typicalN);
    const known = KNOWN[S.bank.id]?.[paper]?.[level];
    let target, minutes = '', source;
    if (known) { [target, minutes] = known; source = 'the official paper format'; }
    else if (mcq) { target = Math.round(typicalN) || 30; source = `past papers in this bank (${full.length} sittings)`; }
    else { target = Math.max(5, Math.round(median(full.map((s) => s.marks)) / 5) * 5); source = `past papers in this bank (${full.length} sittings)`; }
    return { qs, mcq, target, minutes, source };
  }

  function generate({ paper, level, target, onlyTopics, skipDone, seed }) {
    const info = paperInfo(paper, level);
    const rnd = rng(seed);
    const mark = (q) => (info.mcq ? 1 : q.mk);
    let pool = info.qs.filter((q) => mark(q) > 0);
    if (skipDone) pool = pool.filter((q) => !S.done.has(q.id));
    if (onlyTopics) {
      const t = new Set(S.f.topics), s = new Set(S.f.subs);
      pool = pool.filter((q) => q.topics.some((x) => t.has(x)) || q.subtopics.some((x) => s.has(x)));
    }
    // Round-robin over topics so the paper covers the syllabus instead of clustering.
    const byTopic = new Map();
    for (const q of shuffle([...pool], rnd)) {
      const key = q.topics[0] || '—';
      if (!byTopic.has(key)) byTopic.set(key, []);
      byTopic.get(key).push(q);
    }
    let rotation = shuffle([...byTopic.keys()], rnd);
    const tolerance = info.mcq ? 0 : Math.max(2, Math.round(target * 0.05));
    const picked = [];
    let total = 0;
    while (total < target && rotation.length) {
      const next = [];
      for (const key of rotation) {
        if (total >= target) break;
        const queue = byTopic.get(key);
        const i = queue.findIndex((q) => total + mark(q) <= target + tolerance);
        if (i === -1) continue; // nothing from this topic fits any more
        const [q] = queue.splice(i, 1);
        picked.push(q);
        total += mark(q);
        next.push(key);
      }
      rotation = next.filter((k) => byTopic.get(k).length);
    }
    // Short questions first, like a real paper; ties keep the topic spread.
    picked.sort((a, b) => mark(a) - mark(b));
    return { paper, level, seed, mcq: info.mcq, target, total, questions: picked.map((q) => ({ id: q.id, mk: mark(q), topic: q.topics[0] })), poolSize: pool.length };
  }

  /* ---------- Dialog ---------- */
  const dlg = $('#mock-dialog');
  const els = {
    paper: $('#mock-paper'), level: $('#mock-level'), marks: $('#mock-marks'), marksLbl: $('#mock-marks-label'),
    hint: $('#mock-hint'), minutes: $('#mock-minutes'), topics: $('#mock-topics'), topicsLbl: $('#mock-topics-label'),
    done: $('#mock-skip-done'), seed: $('#mock-seed'), result: $('#mock-result'), actions: $('#mock-actions'),
  };

  function papersAvailable() {
    return [...new Set([...S.meta.values()].map((m) => m.paper).filter(Boolean))].sort();
  }
  function levelsFor(paper) {
    return ['SL', 'HL'].filter((l) => [...S.meta.values()].some((m) => m.paper === paper && m.level === l));
  }
  function refreshDefaults() {
    const paper = els.paper.value, level = els.level.value;
    const info = paperInfo(paper, level);
    els.marks.value = info.target;
    els.minutes.value = info.minutes;
    els.marksLbl.textContent = info.mcq ? 'Number of questions' : 'Total marks';
    els.hint.textContent = info.mcq
      ? `Multiple choice (1 mark each). Default from ${info.source}.`
      : `Default from ${info.source}.`;
  }
  function fillLevels() {
    const keep = els.level.value;
    const levels = levelsFor(els.paper.value);
    els.level.replaceChildren(...levels.map((l) => h('option', { value: l, selected: l === keep }, l)));
    els.level.closest('label').hidden = levels.length < 2;
    refreshDefaults();
  }

  function open() {
    // Reopening keeps the last mock, so its markscheme can be printed after the paper.
    if (current && current.bank === S.bank.id) return dlg.showModal();
    const papers = papersAvailable();
    if (!papers.length) return toast('This bank has no paper numbers to build a mock from');
    const fp = S.f.papers.length === 1 ? S.f.papers[0] : els.paper.value;
    els.paper.replaceChildren(...papers.map((p) => h('option', { value: p, selected: p === fp }, 'Paper ' + p)));
    if (S.f.levels.length === 1) els.level.value = S.f.levels[0];
    fillLevels();
    if (S.f.levels.length === 1 && [...els.level.options].some((o) => o.value === S.f.levels[0])) { els.level.value = S.f.levels[0]; refreshDefaults(); }
    const nSel = S.f.topics.length + S.f.subs.length;
    els.topics.disabled = !nSel;
    els.topics.checked = !!nSel && els.topics.checked;
    els.topicsLbl.textContent = nSel ? `Only the ${nSel} topic${nSel === 1 ? '' : 's'} selected in filters` : 'Only selected topics (select some in the filters first)';
    els.seed.value = els.seed.value || newSeed();
    els.result.replaceChildren();
    els.actions.hidden = true;
    current = null;
    dlg.showModal();
  }

  function run() {
    const target = Math.max(1, Math.round(Number(els.marks.value) || 0));
    const seed = String(els.seed.value).replace(/\D/g, '') || newSeed();
    els.seed.value = seed;
    current = generate({ paper: els.paper.value, level: els.level.value, target, onlyTopics: els.topics.checked, skipDone: els.done.checked, seed });
    current.minutes = Number(els.minutes.value) || 0;
    current.bank = S.bank.id;
    renderResult();
  }

  function renderResult() {
    const c = current;
    const short = c.total < c.target - (c.mcq ? 0 : Math.max(2, Math.round(c.target * 0.05)));
    els.result.replaceChildren(
      h('p', { class: 'mock-total' + (short ? ' warn' : '') },
        c.questions.length
          ? (c.mcq ? `${c.questions.length} multiple-choice questions` : `${c.questions.length} questions · ${c.total} marks (target ${c.target})`)
            + (short ? ` — only ${c.poolSize} suitable questions, so it's short` : '')
          : 'No questions match these settings.'),
      h('ol', { class: 'mock-list' }, c.questions.map((q) => h('li', {},
        h('span', { class: 'mock-id' }, q.id),
        h('span', { class: 'mock-topic' }, q.topic ? prettyTopic(q.topic) : ''),
        c.mcq ? null : h('span', { class: 'mock-mk' }, `[${q.mk}]`)))));
    els.actions.hidden = !c.questions.length;
    els.result.firstChild.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  els.paper.addEventListener('change', fillLevels);
  els.level.addEventListener('change', refreshDefaults);
  $('#mock-dice').addEventListener('click', () => { els.seed.value = newSeed(); if (current) run(); });
  $('#mock-go').addEventListener('click', run);
  $('#mock-again').addEventListener('click', () => { els.seed.value = newSeed(); run(); });

  /* ---------- Printing ---------- */
  function heading() {
    const c = current;
    return `${S.bank.subject} — Paper ${c.paper} ${c.level}`;
  }
  function meta() {
    const c = current;
    return [c.minutes ? `${c.minutes} minutes` : null, c.mcq ? `${c.questions.length} questions` : `${c.total} marks`, `Mock seed ${c.seed}`].filter(Boolean).join(' · ');
  }

  $('#mock-print-paper').addEventListener('click', async () => {
    const c = current, showIds = $('#mock-ids').checked;
    const items = await getHtml(c.questions.map((q) => q.id), ['q']);
    const cover = h('section', { class: 'cover' },
      h('p', { class: 'kicker' }, 'Mock examination'),
      h('h1', {}, heading()),
      h('p', { class: 'sub' }, meta()),
      h('ul', { class: 'rules' },
        h('li', {}, 'Answer all questions.'),
        c.mcq ? h('li', {}, 'Choose the one answer you consider best for each question.') : h('li', {}, 'Write your answers with full working; marks may be given for correct method.'),
        c.minutes ? h('li', {}, `Time allowed: ${c.minutes} minutes.`) : null,
        h('li', {}, c.mcq ? `This paper has ${c.questions.length} questions.` : `The maximum mark for this paper is ${c.total}.`)),
      h('p', { class: 'name' }, 'Name: ______________________________'),
      h('p', { class: 'disclaimer' }, 'Not an official IB paper. Your predicted grade is unaffected, probably.'));
    const qs = items.map((it, i) => {
      const body = h('div', { class: 'qhtml' }); body.append(clean(it.q));
      const mk = c.questions[i].mk;
      return h('section', { class: 'pq' },
        h('h3', {}, `${i + 1}.` + (c.mcq ? '' : ` [${mk} mark${mk === 1 ? '' : 's'}]`) + (showIds ? ` · ${it.id}` : '')), body);
    });
    dlg.close();
    printDoc([cover, h('div', { class: 'break' }), ...qs]);
  });

  $('#mock-print-ms').addEventListener('click', async () => {
    const c = current, withEr = $('#mock-er').checked;
    const items = await getHtml(c.questions.map((q) => q.id), withEr ? ['ms', 'er'] : ['ms']);
    const parts = [
      h('h1', {}, heading() + ' — Markscheme'),
      h('p', { class: 'sub' }, meta()),
      ...items.map((it, i) => {
        const body = h('div', { class: 'qhtml' }); body.append(clean(it.ms || '<p><em>No markscheme available for this question.</em></p>'));
        const sec = h('section', { class: 'pq' }, h('h3', {}, `${i + 1}. ${it.id}` + (c.mcq ? '' : ` [${c.questions[i].mk}]`)), body);
        if (withEr && it.er) { const er = h('div', { class: 'qhtml er' }); er.append(clean(it.er)); sec.append(h('h4', {}, 'Examiners’ report'), er); }
        return sec;
      }),
    ];
    dlg.close();
    printDoc(parts);
  });

  return { open };
}
