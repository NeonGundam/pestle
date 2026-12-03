// Turning bank slugs and question IDs into readable labels.

const SMALL = new Set(['and', 'or', 'of', 'the', 'in', 'on', 'to', 'for', 'a', 'an', 'with', 'by', 'at', 'from', 'vs']);
const UPPER = new Set(['sl', 'hl', 'ahl', 'dna', 'rna', 'atp', 'gdp', 'it', 'ib', 'uk', 'us', 'usa', 'ussr', 'un', 'eu', 'ph', 'nmr', 'ir', 'pcr', 'ai', 'aa', 'ess', 'sehs', 'ict', 'emf']);

function words(slug) {
  return slug.split('-').filter(Boolean).map((w, i) => {
    if (UPPER.has(w)) return w.toUpperCase();
    if (i > 0 && SMALL.has(w)) return w;
    return w[0].toUpperCase() + w.slice(1);
  }).join(' ');
}

/** "sl-5-3-differentiating-polynomials" → "SL 5.3 Differentiating polynomials" */
export function prettyTopic(slug) {
  const s = String(slug).trim();
  if (!/^[a-z0-9-]+$/.test(s)) return s; // already human text
  const m = s.match(/^(?:([a-z]{1,8})-)?(\d+(?:-\d+)*)(?:-(.+))?$/);
  if (!m) {
    const letter = s.match(/^([a-z])-(.+)$/); // "a-space-time-and-motion" → "A · Space time and motion"
    if (letter) return `${letter[1].toUpperCase()} · ${sentence(letter[2])}`;
    const opt = s.match(/^(option|section|unit|part|paper)-([a-z])-(.+)$/); // "option-a-relativity" → "Option A: Relativity"
    if (opt) return `${opt[1][0].toUpperCase()}${opt[1].slice(1)} ${opt[2].toUpperCase()}: ${sentence(opt[3])}`;
    return sentence(s);
  }
  const [, pre, nums, rest] = m;
  const n = nums.split('-').join('.');
  const tail = rest ? ' ' + sentence(rest) : '';
  if (!pre) return n + tail;
  if (pre.length === 1) return `${pre.toUpperCase()}.${n}${tail}`;
  if (UPPER.has(pre)) return `${pre.toUpperCase()} ${n}${tail}`;
  return `${pre[0].toUpperCase()}${pre.slice(1)} ${n}${rest ? ':' + tail : ''}`;
}

function sentence(slug) {
  const t = slug.split('-').filter(Boolean).map((w) => (UPPER.has(w) ? w.toUpperCase() : w)).join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const SESSION = { M: 'May', N: 'Nov' };
const SPECIAL = { SPM: 'Specimen', EXE: 'Example', EXM: 'Example' };

/** "19M.1A.SL.TZ1.3" → { session: 'May 2019', year: 2019, sortKey, paper: '1A', level: 'SL', tz: 'TZ1', num: '3' } */
export function parseId(id) {
  const parts = String(id).split('.');
  const [sess = '', paper = '', level = '', tz = '', ...rest] = parts;
  let year = null, label = SPECIAL[sess] || sess, sortKey = 0;
  const m = sess.match(/^(\d{2})([MN])$/);
  if (m) {
    year = 2000 + Number(m[1]);
    label = `${SESSION[m[2]]} ${year}`;
    sortKey = year * 2 + (m[2] === 'N' ? 1 : 0);
  }
  const lvl = level.toUpperCase();
  return {
    session: label,
    year,
    sortKey,
    paper: /^\d[A-Z]?$/i.test(paper) ? paper.toUpperCase() : '',
    level: lvl === 'SL' ? 'SL' : lvl === 'HL' || lvl === 'AHL' ? 'HL' : '',
    rawLevel: lvl,
    tz: /^TZ\d$/i.test(tz) ? tz.toUpperCase() : '',
    num: rest.join('.'),
  };
}
