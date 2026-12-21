/* HITL Compliance page. Reads the nightly sheet payloads passed in by the dashboard. */
{
// A small page runtime: live Hike MCP answers, the calculations, and drawings.
const SERVER = 'Hike MCP';
const SOURCES = ['work', 'quality', 'errors', 'case_time', 'followup'];
const RAW = Object.fromEntries(SOURCES.concat('ai_snapshot').map((id) => [id, { status: 'loading', data: null }]));
RAW.ai_snapshot = { status: 'loading', data: null };
const CALCS = {}, DRAWS = {}, ONS = [];
const DEFAULTS = { mode: 'daily', lane: '', metric: 'actions', wkend: false, others: false };
let PARAMS = { ...DEFAULTS };
let memo = {};
let banner = { text: 'Reading the nightly HITL sheet…', action: null };

const dash = {
  colors: ['var(--series)'],
  calc: (id, def) => { CALCS[id] = def; },
  params: () => PARAMS,
  setParams: (o) => { PARAMS = { ...PARAMS, ...o }; render(); },
  draw: (name, fn) => { DRAWS[name] = fn; },
  onData: (fn) => { ONS.push(fn); },
  refresh: () => {},
  data: (id) => {
    if (id in memo) return memo[id];
    let out;
    if (RAW[id]) out = RAW[id];
    else if (CALCS[id]) {
      const ins = CALCS[id].inputs.map((i) => dash.data(i));
      const bad = ins.find((x) => x.status === 'error') || ins.find((x) => x.status !== 'ok');
      if (bad) out = { status: bad.status, data: null };
      else {
        try { out = { status: 'ok', data: CALCS[id].fn(...ins.map((x) => x.data)) }; }
        catch (e) { console.error(id, e); out = { status: 'error', data: null }; }
      }
    } else out = { status: 'missing', data: null };
    memo[id] = out;
    return out;
  },
};

let queued = false;
function render() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    memo = {};
    for (const fn of ONS) { try { fn(); } catch (e) { console.error(e); } }
    document.querySelectorAll('[data-draw]').forEach((el) => {
      if (el.closest('[hidden]')) return;
      const fn = DRAWS[el.dataset.draw];
      if (fn) { try { fn(el); } catch (e) { console.error(el.dataset.draw, e); } }
    });
  });
}

function applyPayloads(payloads) {
  SOURCES.concat('ai_snapshot').forEach((id) => {
    const data = payloads && payloads[id];
    RAW[id] = data ? { status: 'ok', data: data } : { status: 'error', data: null };
  });
  banner = SOURCES.every((id) => RAW[id].status === 'ok') && RAW.ai_snapshot.status === 'ok'
    ? { text: '', action: null }
    : { text: 'This HITL sheet is missing page data. Press Refresh to read the sheet again.', action: 'Try again' };
  render();
}

dash.refresh = () => {
  banner = { text: 'Reading the nightly HITL sheet…', action: null };
  render();
  if (window.HITL_PAGE && window.HITL_PAGE.requestRefresh) window.HITL_PAGE.requestRefresh();
};

async function boot() {
  render();
}

dash.draw('status', (el) => {
  const p = el.querySelector('.hc-status-text'), b = el.querySelector('button');
  if (p) p.textContent = banner.text;
  if (b) { b.hidden = !banner.action; b.textContent = banner.action || ''; }
});

// Shared helpers for the HITL Compliance page. Pure functions only.
window.HITL = (() => {
  const ROSTER = [
    ['samreen.khan', 'Samreen Khan', 'CPO'],
    ['paila.mohan', 'Paila Mohan', 'CPO'],
    ['ankan.dutta', 'Ankan Dutta', 'CPO'],
    ['vaghdevi.reddy', 'Vaghdevi Reddy', 'CPO'],
    ['ys.vidyashree', 'Ys Vidyashree', 'CPO'],
    ['mariyam.nazeer', 'Mariyam Nazeer', 'Non-CPO + Comments'],
    ['yakasi.sravani', 'Yakasi Sravani', 'Non-CPO + Comments'],
    ['vineela.karapa', 'Vineela Karapa', 'Non-CPO + Comments'],
    ['pchaturvedi', 'Preeti Nayak Chaturvedi', 'Non-CPO'],
    ['sanket.chatterjee', 'Sanket Chatterjee', 'Non-CPO'],
    ['siddireddy.prasanna', 'Siddireddy Prasanna', 'Hybrid + Comments'],
    ['anamika.sharma', 'Anamika Sharma', 'Lead'],
  ].map(([key, name, lane]) => ({ key, name, lane }));
  const BY_KEY = new Map(ROSTER.map((r) => [r.key, r]));
  // Trend metrics: field in the merged person-day rows, and label.
  const METRICS = {
    actions: ['n', 'Actions'], cases: ['cs', 'Cases'], comments: ['cm', 'Comments'], status: ['st', 'Status changes'],
    docs: ['dr', 'Docs reviewed'], edits: ['fe', 'Field edits'], faxes: ['fx', 'Faxes sent'], flags: ['fh', 'Flags & holds'], other: ['oa', 'Other admin'],
  };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const pk = (local) => String(local || '').toLowerCase().replace(/\+.*/, '');
  const titleKey = (k) => String(k || '').split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const isRev = (k) => BY_KEY.has(k);
  const laneOf = (k) => (BY_KEY.get(k) || {}).lane || '';
  const inLane = (k, lane) => !lane || laneOf(k) === lane;

  // Dates are 'YYYY-MM-DD' strings in Central Time.
  const D = (s) => new Date(s + 'T00:00:00Z');
  const iso = (d) => d.toISOString().slice(0, 10);
  const add = (s, n) => iso(new Date(D(s).getTime() + n * 864e5));
  const mon = (s) => add(s, -((D(s).getUTCDay() + 6) % 7));
  const wkday = (s) => { const g = D(s).getUTCDay(); return g >= 1 && g <= 5; };
  const fmtDay = (s) => { const d = D(s); return `${DOW[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };
  const fmtShort = (s) => { const d = D(s); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };
  const clock = (mins) => {
    if (mins == null) return '';
    const h = Math.floor(mins / 60), m = mins % 60, h12 = ((h + 11) % 12) + 1;
    return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  };
  const fmtWhen = (ts) => {
    if (!ts) return '';
    const [d, t] = String(ts).split(' ');
    const [hh, mm] = (t || '0:0').split(':').map(Number);
    return `${fmtShort(d)}, ${clock(hh * 60 + mm)}`;
  };
  const num = (v) => (v == null ? '–' : Number(v).toLocaleString('en-US'));
  const r1 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 10) / 10);
  const pct1 = (a, b) => (b ? r1((100 * a) / b) : null);
  const sgn = (v, digits) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

  // Red rules: 20%+ worse than the comparison.
  const worseHigh = (v, c) => v != null && c != null && c > 0 && v <= 0.8 * c;
  const worseLow = (v, c) => v != null && c != null && (c === 0 ? v >= 20 : v >= 1.2 * c);
  const median = (xs) => {
    const a = xs.filter((x) => x != null && isFinite(x)).sort((x, y) => x - y);
    if (!a.length) return null;
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  // "+12.5 (+12%)" or "+1.0 pts (+1%)".
  const change = (v, c, digits, unit) => {
    if (v == null || c == null) return '–';
    const d = v - c;
    const rel = c ? Math.round((100 * d) / c) : null;
    return `${sgn(d, digits)}${unit || ''}${rel == null ? '' : ` (${sgn(rel, 0)}%)`}`;
  };

  const cache = new WeakMap();
  const memo = (obj, k, fn) => {
    if (!obj || typeof obj !== 'object') return fn();
    let m = cache.get(obj);
    if (!m) cache.set(obj, (m = {}));
    return k in m ? m[k] : (m[k] = fn());
  };

  // Q1: merge person-day rows on person key.
  const merged = (work) => memo(work, 'merged', () => {
    const people = (work.people || []).map((p) => ({ key: pk(p[0]), first: p[1], last: p[2] }));
    const byDate = new Map();
    for (const r of work.rows || []) {
      const [d, ix, n, cs, c1, c2, c3, c4, c5, c6, c7, t0, t1, c8] = r;
      const key = (people[ix] || {}).key;
      if (!key) continue;
      if (!byDate.has(d)) byDate.set(d, new Map());
      const m = byDate.get(d);
      const a = m.get(key) || { n: 0, cs: 0, cm: 0, st: 0, dr: 0, fe: 0, fx: 0, fh: 0, oa: 0, er: 0, t0: null, t1: null };
      a.n += n; a.cs += cs; a.cm += c1; a.st += c2; a.dr += c3; a.fe += c4; a.fx += c5; a.fh += c6; a.oa += c7; a.er += c8 || 0;
      a.t0 = a.t0 == null ? t0 : Math.min(a.t0, t0);
      a.t1 = a.t1 == null ? t1 : Math.max(a.t1, t1);
      m.set(key, a);
    }
    const team = new Map((work.team || []).map(([d, cs, cu, sy]) => [d, { cs, cu, sy }]));
    const wk = new Map((work.wk || []).map(([w, k, cs]) => [`${w}|${k}`, cs]));
    const tw = new Map((work.tw || []).map(([w, cs, cr, co]) => [w, { cs, cr, co }]));
    const names = new Map();
    for (const p of people) {
      const nm = [p.first, p.last].filter(Boolean).join(' ').trim();
      if (nm && !names.has(p.key)) names.set(p.key, nm);
    }
    const dates = [...byDate.keys()].sort();
    return { byDate, team, wk, tw, names, dates };
  });

  const nameOf = (key, work) => {
    if (BY_KEY.has(key)) return BY_KEY.get(key).name;
    const n = work ? merged(work).names.get(key) : null;
    return n || titleKey(key) || 'Unknown';
  };

  const dayList = (work) => [...merged(work).dates].reverse();
  const weekList = (work) => (work.tw || []).map((r) => r[0]).sort().reverse();

  // Filters with their defaults: latest day with data, current week first.
  const prm = (work, p) => {
    p = p || {};
    const days = work ? dayList(work) : [];
    const weeks = work ? weekList(work) : [];
    return {
      mode: p.mode === 'weekly' ? 'weekly' : 'daily',
      day: days.includes(p.day) ? p.day : days[0],
      week: weeks.includes(p.week) ? p.week : weeks[0],
      lane: p.lane || '',
      dbr: p.dbr || '', dbt: p.dbt == null ? '' : String(p.dbt),
      air: p.air || '', ait: p.ait || '',
      metric: METRICS[p.metric] ? p.metric : 'actions', wkend: p.wkend === true, others: p.others === true, who: BY_KEY.has(p.who) ? p.who : '',
    };
  };

  // Period windows for the metric sections.
  const win = (pp, today) => {
    if (pp.mode === 'weekly') {
      const sun = add(pp.week, 6);
      return { mode: 'weekly', start: pp.week, end: sun < today ? sun : today, pstart: add(pp.week, -7), pend: add(pp.week, -1), key: pp.week, pkey: add(pp.week, -7), cur: sun >= today };
    }
    return { mode: 'daily', start: add(pp.day, -6), end: pp.day, pstart: add(pp.day, -13), pend: add(pp.day, -7), key: pp.day, pkey: add(pp.day, -7) };
  };
  const winLabel = (w) => (w.mode === 'weekly'
    ? `Week of ${fmtDay(w.start)}${w.cur ? ' (through today)' : ''} vs the week before`
    : `7 days to ${fmtDay(w.end)} vs the 7 days before`);

  const sumDay = (work, d, keyFilter) => {
    const t = { n: 0, cs: 0, cm: 0, st: 0, dr: 0, fe: 0, fx: 0, fh: 0, oa: 0, er: 0 };
    const m = merged(work).byDate.get(d);
    if (!m) return t;
    for (const [k, a] of m) if (!keyFilter || keyFilter(k)) for (const f in t) t[f] += a[f];
    return t;
  };
  const sumRange = (work, s, e, keyFilter) => {
    let n = 0;
    for (const d of merged(work).dates) if (d >= s && d <= e) n += sumDay(work, d, keyFilter).n;
    return n;
  };

  // Q4 median rows by "g|period|key"; '' is the team row (largest n wins on a tie).
  const medIndex = (cases) => memo(cases, 'med', () => {
    const m = new Map();
    for (const r of cases.med || []) {
      const k = `${r[0]}|${r[1]}|${r[2] || ''}`;
      const o = { n: r[3], ft: r[4], tat: r[5], span: r[6] };
      if (!m.has(k) || m.get(k).n < o.n) m.set(k, o);
    }
    return m;
  });

  // Q2 sums over a date range, optionally for one person key.
  const qsum = (q, s, e, kf) => {
    const ok = (r) => r[0] >= s && r[0] <= e && (!kf || kf(r[1]));
    const t = { docs: 0, closed: 0, bc: 0, en: 0, eb: 0, sn: 0, sb: 0, fn: 0, fb: 0, hn: 0, hb: 0, mh: 0, nores: 0 };
    for (const r of q.docs || []) if (ok(r)) { t.docs += r[2]; t.closed += r[4]; t.bc += r[5]; }
    for (const r of q.edits || []) if (ok(r)) { t.en += r[2]; t.eb += r[3]; }
    for (const r of q.st || []) if (ok(r)) { t.sn += r[2]; t.sb += r[3]; }
    for (const r of q.fx || []) if (ok(r)) { t.fn += r[2]; t.fb += r[3]; }
    for (const r of q.hf || []) if (ok(r)) {
      t.hn += r[3]; t.hb += r[4];
      if (r[2] === 'internal.workflow.manual_hold') { t.mh += r[3]; t.nores += r[5]; }
    }
    const clean = (n, bad) => (n ? r1((100 * (n - bad)) / n) : null);
    const err = (n, bad) => (n ? r1((100 * bad) / n) : null);
    t.doc = clean(t.closed, t.bc); t.edit = clean(t.en, t.eb); t.stick = clean(t.sn, t.sb);
    t.fax = clean(t.fn, t.fb); t.hold = clean(t.hn, t.hb); t.noresPct = err(t.mh, t.nores);
    t.docErr = err(t.closed, t.bc); t.editOvr = err(t.en, t.eb); t.stRev = err(t.sn, t.sb);
    return t;
  };

  return {
    medIndex, qsum, METRICS,
    ROSTER, BY_KEY, pk, titleKey, isRev, laneOf, inLane, D, add, mon, wkday, fmtDay, fmtShort, fmtWhen, clock,
    num, r1, pct1, sgn, worseHigh, worseLow, median, change, merged, nameOf, dayList, weekList, prm, win, winLabel,
    sumDay, sumRange, memo,
  };
})();

// Every figure on the page is one of these calculations over the Hike Data answers.
const H = window.HITL;
const Z = { n: 0, cs: 0, cm: 0, st: 0, dr: 0, fe: 0, fx: 0, fh: 0, oa: 0, er: 0, t0: null, t1: null };
const COUNT_FIELDS = ['actions', 'comments', 'status', 'docs', 'edits', 'errres', 'faxes', 'flags', 'other'];
const asRow = (a) => ({ actions: a.n, comments: a.cm, status: a.st, docs: a.dr, edits: a.fe, errres: a.er, faxes: a.fx, flags: a.fh, other: a.oa });

dash.calc('day_tiles', {
  title: 'Team summary for the chosen day',
  description: 'Chosen day against the average of up to 10 earlier weekdays with at least 50 actions.',
  inputs: ['work'],
  fn: (work) => {
    const p = H.prm(work, dash.params());
    const M = H.merged(work);
    if (!p.day) return [];
    const stats = (day) => {
      const all = H.sumDay(work, day);
      let rdays = 0, active = 0;
      for (const [k, a] of M.byDate.get(day) || []) if (H.isRev(k)) { rdays += a.cs; if (a.n > 0) active++; }
      const t = M.team.get(day) || {};
      return { distinct: t.cs || 0, rdays, active, comments: all.cm, status: all.st, docs: all.dr, edits: all.fe, faxes: all.fx, flags: all.fh, actions: all.n, cust: t.cu || 0 };
    };
    const cur = stats(p.day);
    const base = M.dates.filter((x) => x < p.day && H.wkday(x) && H.sumDay(work, x).n >= 50).slice(-10).map(stats);
    const defs = [['distinct', 'Distinct cases'], ['rdays', 'Cases touched (reviewer-days)'], ['active', 'Reviewers active'], ['comments', 'Comments'], ['status', 'Status changes'], ['docs', 'Docs reviewed'], ['edits', 'Field edits'], ['faxes', 'Faxes sent'], ['flags', 'Flags & holds'], ['actions', 'Actions', false], ['cust', 'Customer comments', false]];
    return defs.map(([metric, label, tile]) => {
      const value = cur[metric];
      const cmp = base.length ? Math.round(base.reduce((s, b) => s + b[metric], 0) / base.length) : null;
      const delta = cmp == null ? null : value - cmp;
      const pct = cmp ? Math.round((100 * delta) / cmp) : null;
      return { metric, label, value, cmp, delta, pct, tile: tile !== false, base_days: base.length };
    });
  },
});

dash.calc('week_tiles', {
  title: 'Team summary for the chosen week',
  description: 'Chosen Monday to Sunday week against the prior week. Weekday averages use completed weekdays with at least 50 actions, leaving out today.',
  inputs: ['work'],
  fn: (work) => {
    const p = H.prm(work, dash.params());
    const M = H.merged(work), today = work.today;
    if (!p.week) return [];
    const stats = (wk) => {
      const days = M.dates.filter((d) => d >= wk && d <= H.add(wk, 6));
      let actions = 0, docs = 0, edits = 0, faxes = 0, rdays = 0;
      const act = new Set();
      for (const d of days) {
        const all = H.sumDay(work, d);
        actions += all.n; docs += all.dr; edits += all.fe; faxes += all.fx;
        for (const [k, a] of M.byDate.get(d)) if (H.isRev(k)) { rdays += a.cs; if (a.n > 0) act.add(k); }
      }
      const done = days.filter((d) => d < today && H.wkday(d) && H.sumDay(work, d).n >= 50);
      const avg = (f) => (done.length ? Math.round(done.reduce((s, d) => s + f(d), 0) / done.length) : null);
      return {
        has: days.length > 0, distinct: (M.tw.get(wk) || {}).cs || 0, rdays, actions, active: act.size,
        avgc: avg((d) => (M.team.get(d) || {}).cs || 0), avga: avg((d) => H.sumDay(work, d).n), docs, edits, faxes,
      };
    };
    const cur = stats(p.week), prev = stats(H.add(p.week, -7));
    const open = H.add(p.week, 6) >= today;
    const defs = [['distinct', 'Distinct cases'], ['rdays', 'Cases touched (reviewer-days)'], ['actions', 'Actions'], ['active', 'Reviewers active'], ['avgc', 'Avg cases per weekday', true], ['avga', 'Avg actions per weekday', true], ['docs', 'Docs reviewed'], ['edits', 'Field edits'], ['faxes', 'Faxes sent']];
    return defs.map(([metric, label, isAvg]) => {
      const value = cur[metric];
      const cmp = prev.has ? prev[metric] : null;
      const partial = open && !isAvg;
      const delta = partial || value == null || cmp == null ? null : value - cmp;
      const pct = delta == null || !cmp ? null : Math.round((100 * delta) / cmp);
      return { metric, label, value, cmp, delta, pct, partial, tile: true };
    });
  },
});

dash.calc('day_rev', {
  title: 'HITL reviewers on the chosen day',
  description: 'Recorded actions per roster reviewer, accounts merged by person, filtered by lane.',
  inputs: ['work'],
  fn: (work) => {
    const p = H.prm(work, dash.params());
    const m = H.merged(work).byDate.get(p.day) || new Map();
    const rows = H.ROSTER.filter((r) => H.inLane(r.key, p.lane)).map((r) => {
      const a = m.get(r.key) || Z;
      return { person: r.key, name: r.name, lane: r.lane, ...asRow(a), cases: a.cs, active: a.t0 == null ? '' : `${H.clock(a.t0)}–${H.clock(a.t1)}`, idle: a.n === 0 };
    }).sort((x, y) => y.actions - x.actions);
    const tot = { person: 'Total', name: 'Total', lane: '', cases: null, active: '', idle: false };
    for (const f of COUNT_FIELDS) tot[f] = rows.reduce((s, r) => s + r[f], 0);
    return [...rows, tot];
  },
});

dash.calc('day_other', {
  title: 'Other staff on the chosen day',
  description: 'Hike and CPO accounts that worked these cases but are not on the reviewer roster.',
  inputs: ['work'],
  fn: (work) => {
    const p = H.prm(work, dash.params());
    const m = H.merged(work).byDate.get(p.day) || new Map();
    const rows = [...m].filter(([k, a]) => !H.isRev(k) && a.n > 0).map(([k, a]) => ({
      person: k, name: H.nameOf(k, work), ...asRow(a), cases: a.cs, active: `${H.clock(a.t0)}–${H.clock(a.t1)}`,
    })).sort((x, y) => y.actions - x.actions);
    const tot = { person: 'Total', name: 'Total', cases: null, active: '' };
    for (const f of COUNT_FIELDS) tot[f] = rows.reduce((s, r) => s + r[f], 0);
    return [...rows, tot];
  },
});

const weekRows = (work, w, keys) => {
  const M = H.merged(work);
  const days = M.dates.filter((d) => d >= w && d <= H.add(w, 6));
  const prior = M.dates.filter((d) => d >= H.add(w, -7) && d < w);
  return keys.map((k) => {
    const t = { ...Z, days: 0, prior: 0 };
    for (const d of days) {
      const a = (M.byDate.get(d) || new Map()).get(k);
      if (!a) continue;
      for (const f of ['n', 'cs', 'cm', 'st', 'dr', 'fe', 'fx', 'fh', 'oa', 'er']) t[f] += a[f];
      if (a.n > 0) t.days++;
    }
    for (const d of prior) t.prior += ((M.byDate.get(d) || new Map()).get(k) || Z).n;
    return {
      person: k, name: H.nameOf(k, work), days: t.days, dcases: M.wk.get(`${w}|${k}`) || 0, ...asRow(t),
      apd: t.days ? H.r1(t.n / t.days) : null, rdays: t.cs, prior: t.prior, idle: t.n === 0,
    };
  }).sort((x, y) => y.actions - x.actions);
};
const weekTotal = (rows, dcases) => {
  const tot = { person: 'Total', name: 'Total', days: null, apd: null, dcases, idle: false };
  for (const f of [...COUNT_FIELDS, 'rdays', 'prior']) tot[f] = rows.reduce((s, r) => s + r[f], 0);
  return tot;
};

dash.calc('week_rev', {
  title: 'HITL reviewers in the chosen week',
  description: 'Recorded actions per roster reviewer for the Monday to Sunday week, filtered by lane. Total distinct cases counts each reviewer case once.',
  inputs: ['work'],
  fn: (work) => {
    const p = H.prm(work, dash.params());
    const keys = H.ROSTER.filter((r) => H.inLane(r.key, p.lane)).map((r) => r.key);
    const rows = weekRows(work, p.week, keys).map((r) => ({ ...r, lane: H.laneOf(r.person) }));
    const tw = H.merged(work).tw.get(p.week) || {};
    return [...rows, { ...weekTotal(rows, p.lane ? null : tw.cr || 0), lane: '' }];
  },
});

dash.calc('week_other', {
  title: 'Other staff in the chosen week',
  description: 'Hike and CPO accounts not on the reviewer roster, for the Monday to Sunday week.',
  inputs: ['work'],
  fn: (work) => {
    const p = H.prm(work, dash.params());
    const M = H.merged(work);
    const keys = new Set();
    for (const d of M.dates) if (d >= p.week && d <= H.add(p.week, 6)) for (const [k, a] of M.byDate.get(d)) if (!H.isRev(k) && a.n > 0) keys.add(k);
    const rows = weekRows(work, p.week, [...keys]);
    return [...rows, weekTotal(rows, (M.tw.get(p.week) || {}).co || 0)];
  },
});

dash.calc('apc_team', {
  title: 'Actions per case and document time, team',
  description: 'Actions from the work query divided by distinct cases from the case-time query; median document times for the period window.',
  inputs: ['work', 'case_time'],
  fn: (work, caseTime) => {
    const p = H.prm(work, dash.params());
    const w = H.win(p, work.today);
    const t7 = new Map(caseTime.t7 || []), tw = new Map(caseTime.tw || []);
    const weekly = w.mode === 'weekly';
    const a = H.sumRange(work, w.start, w.end), pa = H.sumRange(work, w.pstart, w.pend);
    const c = weekly ? tw.get(w.key) : t7.get(w.end), pc = weekly ? tw.get(w.pkey) : t7.get(w.pend);
    const apc = c ? H.r1(a / c) : null, papc = pc ? H.r1(pa / pc) : null;
    const med = H.medIndex(caseTime), g = weekly ? 'w' : 'd';
    const m = med.get(`${g}|${w.key}|`) || {}, mp = med.get(`${g}|${w.pkey}|`) || {};
    const rows = [{ metric: 'apc', label: 'Actions per case', value: apc, prior: papc, change: H.change(apc, papc, 1), count: `${H.num(a)} actions on ${H.num(c || 0)} cases`, red: false }];
    for (const [f, label] of [['ft', 'Median arrival to first touch (shift min)'], ['tat', 'Median arrival to last touch (shift min)'], ['span', 'Median first to last touch on doc (clock min)']]) {
      const v = m[f] == null ? null : m[f], pv = mp[f] == null ? null : mp[f];
      rows.push({ metric: f, label, value: v, prior: pv, change: H.change(v, pv, 1), count: `${H.num(m.n || 0)} docs first touched`, red: H.worseLow(v, pv) });
    }
    return rows;
  },
});

dash.calc('apc_people', {
  title: 'Actions per case and document time, by reviewer',
  description: 'Per reviewer for the period window, filtered by lane. Document times are credited to the person who first touched the document.',
  inputs: ['work', 'case_time'],
  fn: (work, caseTime) => {
    const p = H.prm(work, dash.params());
    const w = H.win(p, work.today);
    const weekly = w.mode === 'weekly';
    const cases = new Map(((weekly ? caseTime.pw : caseTime.p7) || []).map(([d, k, cs]) => [`${d}|${k}`, cs]));
    const med = H.medIndex(caseTime), g = weekly ? 'w' : 'd';
    return H.ROSTER.filter((r) => H.inLane(r.key, p.lane)).map((r) => {
      const actions = H.sumRange(work, w.start, w.end, (k) => k === r.key);
      const cs = cases.get(`${weekly ? w.key : w.end}|${r.key}`) || 0;
      const m = med.get(`${g}|${w.key}|${r.key}`) || {};
      return { person: r.key, name: r.name, lane: r.lane, actions, cases: cs, apc: cs ? H.r1(actions / cs) : null, docs: m.n || 0, ft: m.ft == null ? null : m.ft, tat: m.tat == null ? null : m.tat, span: m.span == null ? null : m.span };
    }).sort((x, y) => y.actions - x.actions);
  },
});

dash.calc('q_score', {
  title: 'Quality scorecard',
  description: 'Clean rates for the period window against the prior period, plus the fixed AI-graded snapshot.',
  inputs: ['work', 'quality', 'ai_snapshot'],
  fn: (work, quality, ai) => {
    const p = H.prm(work, dash.params());
    const w = H.win(p, work.today);
    const t = H.qsum(quality, w.start, w.end), tp = H.qsum(quality, w.pstart, w.pend);
    const hi = (metric, label, f, count) => ({ metric, label, value: t[f], prior: tp[f], change: H.change(t[f], tp[f], 1, ' pts'), count, red: H.worseHigh(t[f], tp[f]) });
    const rows = [
      hi('doc', 'Doc clean rate', 'doc', `${H.num(t.closed)} docs past the 1-day window`),
      hi('edit', 'Field edit clean rate', 'edit', `${H.num(t.en)} reviewer edits`),
      hi('stick', 'Status stickiness', 'stick', `${H.num(t.sn)} reviewer status changes`),
      hi('fax', 'Fax first-time right', 'fax', `${H.num(t.fn)} reviewer faxes`),
      hi('hold', 'Hold/flag precision', 'hold', `${H.num(t.hn)} holds and flags set`),
      { metric: 'nores', label: 'Manual holds missing resume date', value: t.noresPct, prior: tp.noresPct, change: H.change(t.noresPct, tp.noresPct, 1, ' pts'), count: `${H.num(t.mh)} manual holds`, red: H.worseLow(t.noresPct, tp.noresPct) },
    ];
    if (ai && ai.graded) rows.push({ metric: 'ai', label: `AI accuracy (${ai.window})`, value: H.pct1(ai.pass, ai.graded), prior: null, change: '–', count: `${H.num(ai.graded)} actions graded, ${H.num(ai.fail)} failed`, red: false });
    return rows;
  },
});

dash.calc('q_task', {
  title: 'Quality by task',
  description: 'Database clean rate per task for the period window and prior period, beside the fixed AI-graded snapshot. AI accuracy is red when 20%+ below the median task.',
  inputs: ['work', 'quality', 'ai_snapshot'],
  fn: (work, quality, ai) => {
    const p = H.prm(work, dash.params());
    const w = H.win(p, work.today);
    const t = H.qsum(quality, w.start, w.end), tp = H.qsum(quality, w.pstart, w.pend);
    const byTask = new Map(((ai && ai.byTask) || []).map(([name, graded, passed]) => [name, { graded, passed }]));
    const tasks = [['Docs reviewed', 'doc'], ['Field edits', 'edit'], ['Comments', null], ['Status changes', 'stick'], ['Faxes sent', 'fax'], ['Flags & holds', 'hold'], ['Other admin', null]];
    const acc = (name) => { const a = byTask.get(name); return a && a.graded ? H.pct1(a.passed, a.graded) : null; };
    const med = H.median(tasks.map(([name]) => acc(name)));
    return tasks.map(([task, f]) => {
      const a = byTask.get(task) || { graded: 0, passed: 0 };
      const db = f ? t[f] : null, dbp = f ? tp[f] : null;
      return { task, db, db_prior: dbp, db_red: H.worseHigh(db, dbp), ai_graded: a.graded, ai_fails: a.graded - a.passed, ai_acc: acc(task), ai_red: H.worseHigh(acc(task), med) };
    });
  },
});

dash.calc('q_people', {
  title: 'Quality by person',
  description: 'Per-reviewer error rates for the period window, filtered by lane. Red when 20%+ worse than the person\u2019s prior period or the team median. Team row covers everyone.',
  inputs: ['work', 'quality', 'ai_snapshot'],
  fn: (work, quality, ai) => {
    const p = H.prm(work, dash.params());
    const w = H.win(p, work.today);
    const byPerson = new Map(((ai && ai.byPerson) || []).map(([k, , graded, passed]) => [k, { graded, passed }]));
    const all = H.ROSTER.map((r) => {
      const t = H.qsum(quality, w.start, w.end, (k) => k === r.key), tp = H.qsum(quality, w.pstart, w.pend, (k) => k === r.key);
      const a = byPerson.get(r.key) || { graded: 0, passed: 0 };
      return { r, t, tp, ag: a.graded, acc: a.graded ? H.pct1(a.passed, a.graded) : null };
    });
    const med = { docErr: H.median(all.map((x) => x.t.docErr)), editOvr: H.median(all.map((x) => x.t.editOvr)), stRev: H.median(all.map((x) => x.t.stRev)), acc: H.median(all.map((x) => x.acc)) };
    const red = (x, f) => H.worseLow(x.t[f], x.tp[f]) || H.worseLow(x.t[f], med[f]);
    const rows = all.filter((x) => H.inLane(x.r.key, p.lane)).map((x) => ({
      person: x.r.key, name: x.r.name, lane: x.r.lane,
      docs_closed: x.t.closed, doc_err: x.t.docErr, doc_err_red: red(x, 'docErr'),
      edits: x.t.en, edit_ovr: x.t.editOvr, edit_ovr_red: red(x, 'editOvr'),
      status_chg: x.t.sn, status_rev: x.t.stRev, status_rev_red: red(x, 'stRev'),
      ai_graded: x.ag, ai_acc: x.acc, ai_acc_red: H.worseHigh(x.acc, med.acc),
    })).sort((a, b) => b.docs_closed - a.docs_closed);
    const t = H.qsum(quality, w.start, w.end);
    rows.push({
      person: 'Team', name: 'Team', lane: '', docs_closed: t.closed, doc_err: t.docErr, edits: t.en, edit_ovr: t.editOvr,
      status_chg: t.sn, status_rev: t.stRev, ai_graded: (ai && ai.graded) || 0, ai_acc: ai && ai.graded ? H.pct1(ai.pass, ai.graded) : null,
    });
    return rows;
  },
});

dash.calc('ai_fails', {
  title: 'AI-flagged fails',
  description: 'Failed actions from the fixed AI-graded snapshot, filtered by reviewer and task type.',
  inputs: ['work', 'ai_snapshot'],
  fn: (work, ai) => {
    const p = H.prm(work, dash.params());
    return ((ai && ai.fails) || []).map((f, i) => ({ id: String(i + 1), when: f[0], reviewer_key: f[1], reviewer: H.nameOf(f[1], work), task: f[2], patient: f[3], clinic: f[4], why: f[5] }))
      .filter((r) => (!p.air || r.reviewer_key === p.air) && (!p.ait || r.task === p.ait));
  },
});

dash.calc('db_errors', {
  title: 'DB errors by person',
  description: 'Database-detected errors in the period window, filtered by reviewer and error type. Reviewer keys in Details are shown as names.',
  inputs: ['work', 'errors'],
  fn: (work, errors) => {
    const p = H.prm(work, dash.params());
    const w = H.win(p, work.today);
    const pe = errors.pe || [], cl = errors.cl || [];
    const TYPES = ['Doc downstream error', 'Overridden field edit', 'Reverted status change'];
    const keys = new Set([...pe, ...H.ROSTER.map((r) => r.key), ...H.merged(work).names.keys()]);
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const reps = [...keys].filter((k) => k && k.length > 2).sort((a, b) => b.length - a.length)
      .map((k) => [new RegExp(`(^|[^\\w.])${esc(k)}(?![\\w-])`, 'g'), H.nameOf(k, work)]);
    const out = [];
    (errors.rows || []).forEach((r, i) => {
      const d = String(r[0]).slice(0, 10);
      if (d < w.start || d > w.end) return;
      if (p.dbr && pe[r[1]] !== p.dbr) return;
      if (p.dbt !== '' && String(r[2]) !== p.dbt) return;
      let det = String(r[5] || '');
      for (const [re, nm] of reps) det = det.replace(re, (m0, pre) => pre + nm);
      out.push({ id: String(i), when: H.fmtWhen(r[0]), reviewer: H.nameOf(pe[r[1]], work), type: TYPES[r[2]] || '', patient: r[3], clinic: cl[r[4]] || '', details: det });
    });
    return out;
  },
});

const ackOutcomes = (acks, s, e) => {
  const m = new Map();
  for (const a of acks) {
    const d = String(a[0]).slice(0, 10);
    if (d < s || d > e) continue;
    const o = m.get(a[1]) || { g: 0, o: [0, 0, 0, 0] };
    o.g++; o.o[a[2]]++;
    m.set(a[1], o);
  }
  return m;
};
const fuPct = (o) => { if (!o) return null; const den = o.o[0] + o.o[1] + o.o[2]; return den ? H.pct1(o.o[0], den) : null; };

dash.calc('cf_people', {
  title: 'Comment follow-up by reviewer',
  description: 'Generic acknowledgements in the period window by outcome, filtered by lane. Follow-up % = Followed up / (Followed up + Action only + Stopped >48h).',
  inputs: ['work', 'followup'],
  fn: (work, followup) => {
    const p = H.prm(work, dash.params());
    const w = H.win(p, work.today);
    const acks = followup.acks || [];
    const cur = ackOutcomes(acks, w.start, w.end), prv = ackOutcomes(acks, w.pstart, w.pend);
    const row = (k, o, po) => ({ person: k, name: k === 'Team' ? 'Team' : H.nameOf(k, work), lane: k === 'Team' ? '' : H.laneOf(k), generic: o.g, followed: o.o[0], action_only: o.o[1], stopped: o.o[2], grace: o.o[3], pct: fuPct(o), red: H.worseHigh(fuPct(o), fuPct(po)) });
    const rows = [...cur].filter(([k]) => H.inLane(k, p.lane)).map(([k, o]) => row(k, o, prv.get(k))).sort((a, b) => b.generic - a.generic);
    const sum = (m) => { const t = { g: 0, o: [0, 0, 0, 0] }; for (const o of m.values()) { t.g += o.g; o.o.forEach((v, i) => { t.o[i] += v; }); } return t; };
    rows.push(row('Team', sum(cur), sum(prv)));
    return rows;
  },
});

dash.calc('cf_dead', {
  title: 'Stopped-dead acknowledgements (>48h)',
  description: 'Generic acknowledgements in the period window with no substantive reply and no HITL action after 48 hours, filtered by lane.',
  inputs: ['work', 'followup'],
  fn: (work, followup) => {
    const p = H.prm(work, dash.params());
    const w = H.win(p, work.today);
    const out = [];
    (followup.acks || []).forEach((a, i) => {
      const d = String(a[0]).slice(0, 10);
      if (a[2] !== 2 || d < w.start || d > w.end || !H.inLane(a[1], p.lane)) return;
      out.push({ id: String(i), patient: a[3], date: H.fmtWhen(a[0]), reviewer: H.nameOf(a[1], work), lane: H.laneOf(a[1]), ask: a[4], ack: a[5] });
    });
    return out;
  },
});

dash.calc('counts', {
  title: 'Row counts for captions',
  description: 'How many DB errors, stopped-dead acknowledgements and AI-flagged fails the current filters show, and how many actions the AI snapshot graded.',
  inputs: ['db_errors', 'cf_dead', 'ai_fails', 'ai_snapshot'],
  fn: (dbErrors, stopped, aiFails, ai) => [{ db_errors: (dbErrors || []).length, stopped: (stopped || []).length, ai_shown: (aiFails || []).length, ai_graded: (ai && ai.graded) || 0 }],
});

// Trend by person: one metric per person per day since Nov 18.
const trendDays = (work, p) => H.merged(work).dates.filter((d) => p.wkend || (H.wkday(d) && H.sumDay(work, d).n >= 50));
const topReviewer = (work, p) => {
  const m = H.merged(work).byDate.get(p.day) || new Map();
  let best = H.ROSTER[0].key, n = -1;
  for (const r of H.ROSTER) { const a = m.get(r.key); if (a && a.n > n) { n = a.n; best = r.key; } }
  return best;
};

dash.calc('trend_grid', {
  title: 'Trend by person',
  description: 'The chosen metric per person per day. Without weekends, only weekdays with at least 50 actions show. Other staff show only when included.',
  inputs: ['work'],
  fn: (work) => {
    const p = H.prm(work, dash.params());
    const M = H.merged(work), f = H.METRICS[p.metric][0], days = trendDays(work, p);
    const keys = H.ROSTER.map((r) => r.key);
    if (p.others) {
      const extra = new Set();
      for (const d of days) for (const [k, a] of M.byDate.get(d)) if (!H.isRev(k) && a.n > 0) extra.add(k);
      keys.push(...extra);
    }
    const total = new Map(keys.map((k) => [k, days.reduce((s, d) => s + (((M.byDate.get(d) || new Map()).get(k) || {})[f] || 0), 0)]));
    keys.sort((a, b) => total.get(b) - total.get(a));
    const rows = [];
    for (const k of keys) for (const d of days) {
      rows.push({ key: `${k}|${d}`, person: k, name: H.nameOf(k, work), day: d, value: ((M.byDate.get(d) || new Map()).get(k) || {})[f] || 0, reviewer: H.isRev(k) });
    }
    return rows;
  },
});

dash.calc('trend_team', {
  title: 'Team per day',
  description: 'The chosen metric per day for reviewers and other staff together. Cases are distinct cases touched by staff that day.',
  inputs: ['work'],
  fn: (work) => {
    const p = H.prm(work, dash.params());
    const M = H.merged(work), f = H.METRICS[p.metric][0];
    const pick = p.mode === 'weekly' ? (d) => d >= p.week && d <= H.add(p.week, 6) : (d) => d === p.day;
    return trendDays(work, p).map((d) => ({
      day: d, value: f === 'cs' ? (M.team.get(d) || {}).cs || 0 : H.sumDay(work, d)[f], chosen: pick(d),
    }));
  },
});

dash.calc('trend_person', {
  title: 'One person over time',
  description: 'The chosen metric per day for one reviewer, beside the average of reviewers who recorded work that day.',
  inputs: ['work'],
  fn: (work) => {
    const p = H.prm(work, dash.params());
    const M = H.merged(work), f = H.METRICS[p.metric][0], who = p.who || topReviewer(work, p);
    return trendDays(work, p).map((d) => {
      const m = M.byDate.get(d) || new Map();
      const act = H.ROSTER.map((r) => m.get(r.key)).filter((a) => a && a.n > 0);
      return { day: d, person: who, name: H.nameOf(who, work), value: (m.get(who) || {})[f] || 0, avg: act.length ? H.r1(act.reduce((s, a) => s + a[f], 0) / act.length) : null };
    });
  },
});

// Drawings and controls.
const UI = window.HITL;
const FMT = {
  n: (v) => (v == null ? '' : v === 0 ? '–' : Number(v).toLocaleString('en-US')),
  c: (v) => (v == null ? '' : Number(v).toLocaleString('en-US')),
  d1: (v) => (v == null ? '–' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })),
  pct: (v) => (v == null ? '–' : `${Number(v).toFixed(1)}%`),
  lane: (v) => v || '–',
  text: (v) => (v == null ? '' : String(v)),
};
const workData = () => { const s = dash.data('work'); return s.status === 'ok' ? s.data : null; };
const unskel = (el) => el && el.classList.remove('dash-skeleton');
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const num = (v) => Number(v).toLocaleString('en-US');
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toLocaleString('en-US')}`;
const mdShort = (d) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;

// Chart colors follow the dashboard's series colors.
document.querySelectorAll('.hc').forEach((el) => {
  const c0 = (dash.colors && dash.colors[0]) || 'var(--color-fg)';
  el.style.setProperty('--hc-c0', c0);
  el.style.setProperty('--hc-muted', 'var(--cds-chart-muted, var(--color-fg-muted))');
  [22, 40, 58, 78, 100].forEach((p, i) => el.style.setProperty(`--hc-q${i + 1}`, `color-mix(in srgb, ${c0} ${p}%, var(--color-bg))`));
});

dash.draw('asof', (el) => {
  const w = workData();
  el.textContent = w ? String(w.asOf).slice(11, 16) : '—';
});

dash.draw('roster-n', (el) => { el.textContent = String(UI.ROSTER.length); });

dash.draw('day-select', (sel) => {
  const work = workData();
  const days = work ? UI.dayList(work) : [];
  sel.replaceChildren(...days.map((d) => new Option(d === work.today ? `${UI.fmtDay(d)} (today so far)` : UI.fmtDay(d), d)));
  sel.value = UI.prm(work, dash.params()).day || '';
  sel.onchange = () => dash.setParams({ day: sel.value });
});

dash.draw('week-select', (sel) => {
  const work = workData();
  const weeks = work ? UI.weekList(work) : [];
  sel.replaceChildren(...weeks.map((w) => new Option(`Week of ${UI.fmtDay(w)}${UI.add(w, 6) >= work.today ? ' (current week)' : ''}`, w)));
  sel.value = UI.prm(work, dash.params()).week || '';
  sel.onchange = () => dash.setParams({ week: sel.value });
});

dash.draw('day-name', (el) => {
  const work = workData();
  if (!work) { el.textContent = '—'; return; }
  const d = UI.prm(work, dash.params()).day;
  el.textContent = d ? `${UI.fmtDay(d)}${d === work.today ? ', so far today' : ''}` : '—';
});

dash.draw('week-name', (el) => {
  const work = workData();
  if (!work) { el.textContent = '—'; return; }
  const w = UI.prm(work, dash.params()).week;
  el.textContent = w ? `Week of ${UI.fmtDay(w)}${UI.add(w, 6) >= work.today ? ', so far' : ''}` : '—';
});

dash.draw('win', (el) => {
  const work = workData();
  if (!work) { el.textContent = '—'; return; }
  const w = UI.win(UI.prm(work, dash.params()), work.today);
  el.textContent = w.mode === 'weekly' ? `Week of ${UI.fmtDay(w.start)}${w.cur ? ' so far' : ''} vs the week before` : `7 days to ${UI.fmtDay(w.end)} vs the 7 days before`;
});

dash.draw('val', (el) => {
  const s = dash.data(el.dataset.source);
  if (s.status === 'loading') return;
  if (s.status !== 'ok' || !Array.isArray(s.data)) { el.textContent = '—'; return; }
  let row = null;
  if (el.dataset.row != null) row = s.data[Number(el.dataset.row)];
  else {
    const [k, v] = String(el.dataset.where || '').split('=');
    row = s.data.find((r) => String(r[k]) === decodeURIComponent(v || ''));
  }
  const x = row ? row[el.dataset.field] : null;
  el.textContent = x == null ? '—' : num(x);
});

dash.draw('idle', (el) => {
  const s = dash.data(el.dataset.calc);
  el.textContent = s.status === 'ok' ? s.data.filter((r) => r.idle).map((r) => r.name).join(', ') : '—';
});

dash.draw('metric-word', (el) => {
  const p = UI.prm(null, dash.params());
  el.textContent = UI.METRICS[p.metric][1].toLowerCase();
});

dash.draw('person-legend', (el) => {
  const s = dash.data('trend_person');
  const p = UI.prm(null, dash.params());
  el.textContent = s.status === 'ok' && s.data.length ? `${s.data[0].name}: ${UI.METRICS[p.metric][1].toLowerCase()}` : '—';
});

// Summary tiles: value, label, and the comparison line.
dash.draw('tiles', (el) => {
  const id = el.dataset.calc;
  const s = dash.data(id);
  if (s.status === 'loading' && !el.children.length) return;
  unskel(el);
  if (s.status === 'error') { el.replaceChildren(mk('p', 'hc-cap', 'The summary did not load. Try Refresh.')); return; }
  if (s.status !== 'ok') { el.replaceChildren(); return; }
  const weekly = id === 'week_tiles';
  const mark = (r, field, text) => {
    const sp = mk('span', null, text);
    sp.dataset.source = id; sp.dataset.field = field; sp.dataset.where = `metric=${r.metric}`;
    return sp;
  };
  el.replaceChildren(...s.data.filter((r) => r.tile).map((r) => {
    const card = mk('div', 'hc-tile');
    const tv = mk('div', 'hc-tv');
    tv.append(mark(r, 'value', r.value == null ? '–' : num(r.value)));
    if (r.metric === 'active') tv.append(` of ${UI.ROSTER.length}`);
    const note = mk('div', 'hc-tn');
    if (r.cmp == null) {
      note.textContent = weekly ? 'No prior week' : 'No earlier weekdays to compare';
    } else {
      note.append(weekly ? 'Prior week ' : 'Weekday average ', mark(r, 'cmp', num(r.cmp)));
      if (weekly && r.partial) note.append(', week not over');
      else if (r.delta != null) {
        note.append(', ', mark(r, 'delta', signed(r.delta)));
        if (r.pct != null) note.append(' (', mark(r, 'pct', `${signed(r.pct)}%`), ')');
      }
    }
    card.append(tv, mk('div', 'hc-tl', r.label), note);
    return card;
  }));
});

// Every table: columns come from its header cells.
dash.draw('rows', (tb) => {
  const table = tb.closest('table');
  if (!table) return;
  const id = table.dataset.source, key = table.dataset.rowKey;
  const cols = [...table.querySelectorAll('thead th')].map((th) => ({ f: th.dataset.field, fmt: FMT[th.dataset.fmt] || FMT.text, red: th.dataset.red, cls: th.className }));
  const s = dash.data(id);
  if (s.status === 'loading' && !tb.children.length) return;
  unskel(table.closest('.hc-tw'));
  const note = (text) => { const tr = mk('tr'); const td = mk('td', 'hc-empty', text); td.colSpan = cols.length; tr.append(td); return tr; };
  if (s.status === 'error') { tb.replaceChildren(note('This table did not load. Try Refresh.')); return; }
  if (s.status !== 'ok') { tb.replaceChildren(); return; }
  let rows = Array.isArray(s.data) ? s.data : [];
  if (table.hasAttribute('data-skip-idle')) rows = rows.filter((r) => !r.idle);
  const isTot = (r) => r[key] === 'Total' || r[key] === 'Team';
  const empty = !rows.some((r) => !isTot(r));
  if (empty && !table.hasAttribute('data-keep-total')) { tb.replaceChildren(note(table.dataset.empty || 'Nothing for this period.')); return; }
  tb.replaceChildren(...(empty ? [note(table.dataset.empty || 'Nothing for this period.')] : []), ...rows.map((r) => {
    const tr = mk('tr');
    tr.dataset.key = encodeURIComponent(String(r[key]));
    for (const c of cols) {
      const v = r[c.f];
      const td = mk('td', c.cls || null, isTot(r) && (v == null || v === '') ? '' : c.fmt(v));
      if (c.red && r[c.red]) td.classList.add('bad');
      tr.append(td);
    }
    return tr;
  }));
});

// Charts share a tooltip helper kept inside each chart box.
const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs, text) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
};
const tipIn = (el) => { let t = el.querySelector(':scope > .hc-tip'); if (!t) { t = mk('div', 'hc-tip'); t.hidden = true; el.append(t); } return t; };
const showTip = (el, tip, x, y, lines) => {
  tip.replaceChildren(...lines.map(([a, b], i) => { const d = mk('div'); if (b != null) { d.append(mk('span', null, `${a} `), String(b)); } else d.textContent = a; if (i === 0) d.style.fontWeight = '600'; return d; }));
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight, W = el.clientWidth;
  tip.style.left = `${Math.max(0, Math.min(W - w, x + 12))}px`;
  tip.style.top = `${Math.max(0, y - h - 8)}px`;
};
const pointIn = (ev, el) => { const r = el.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
const chartState = (el, s) => {
  if (s.status === 'loading' && !el.querySelector('svg')) return false;
  unskel(el);
  if (s.status === 'error') { el.replaceChildren(mk('p', 'hc-cap', 'This chart did not load. Try Refresh.')); return false; }
  if (s.status !== 'ok' || !Array.isArray(s.data) || !s.data.length) { el.replaceChildren(); return false; }
  return true;
};
const newSvg = (el, W, H, label) => {
  const svg = sv('svg', { width: W, height: H, role: 'img', 'aria-label': label });
  el.replaceChildren(svg);
  return svg;
};
const quantile = (s, p) => { if (!s.length) return 0; const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };

dash.draw('heatmap', (el) => {
  const s = dash.data('trend_grid');
  if (!chartState(el, s)) return;
  const rows = s.data;
  const people = [...new Map(rows.map((r) => [r.person, r.name])).entries()];
  const days = [...new Set(rows.map((r) => r.day))];
  const nz = rows.map((r) => r.value).filter((v) => v > 0).sort((a, b) => a - b);
  const q = [0.2, 0.4, 0.6, 0.8].map((p) => quantile(nz, p));
  const shade = (v) => (v <= 0 ? 'var(--color-border-line)' : `var(--hc-q${1 + q.filter((t) => v > t).length})`);
  const W = el.clientWidth || 600;
  const nameW = Math.min(190, Math.max(90, W * 0.22));
  const gap = 3, cw = Math.max(6, (W - nameW - gap * days.length) / days.length), ch = 26, top = 22;
  const svg = newSvg(el, W, top + people.length * (ch + gap), 'Recorded work per person per day, darker is more');
  const every = Math.ceil(28 / (cw + gap));
  days.forEach((d, i) => { if (i % every === 0) svg.append(sv('text', { x: nameW + i * (cw + gap) + cw / 2, y: 12, 'text-anchor': 'middle' }, mdShort(d))); });
  people.forEach(([, name], i) => svg.append(sv('text', { class: 'hc-name', x: 0, y: top + i * (ch + gap) + ch / 2 + 4 }, name)));
  const ix = new Map(people.map(([k], i) => [k, i])), dx = new Map(days.map((d, i) => [d, i]));
  const tip = tipIn(el);
  rows.forEach((r) => {
    const rect = sv('rect', { x: nameW + dx.get(r.day) * (cw + gap), y: top + ix.get(r.person) * (ch + gap), width: cw, height: ch, rx: 4 });
    rect.style.fill = shade(r.value);
    rect.addEventListener('mousemove', (ev) => { const [x, y] = pointIn(ev, el); showTip(el, tip, x, y, [[r.name], [UI.fmtDay(r.day), num(r.value)]]); });
    rect.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.append(rect);
  });
});

dash.draw('team-bars', (el) => {
  const s = dash.data('trend_team');
  if (!chartState(el, s)) return;
  const rows = s.data;
  const W = el.clientWidth || 400, H = 220, m = { t: 22, r: 4, b: 22, l: 4 };
  const step = (W - m.l - m.r) / rows.length, bw = step * 0.8;
  const bx = (i) => m.l + i * step + step * 0.1;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const y = (v) => H - m.b - (v / max) * (H - m.b - m.t);
  const svg = newSvg(el, W, H, 'Team total per day, the chosen period highlighted');
  const tip = tipIn(el);
  rows.forEach((r, i) => {
    const x0 = bx(i), y0 = y(r.value), yb = y(0), rr = Math.min(4, bw / 2, Math.max(0, yb - y0));
    const p = sv('path', { d: `M${x0},${yb}V${y0 + rr}Q${x0},${y0} ${x0 + rr},${y0}H${x0 + bw - rr}Q${x0 + bw},${y0} ${x0 + bw},${y0 + rr}V${yb}Z` });
    p.style.fill = 'var(--hc-c0)';
    p.style.fillOpacity = r.chosen ? 1 : 0.45;
    p.addEventListener('mousemove', (ev) => { const [px, py] = pointIn(ev, el); showTip(el, tip, px, py, [[UI.fmtDay(r.day)], ['Total', num(r.value)]]); });
    p.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.append(p);
  });
  // Label each week's peak and the chosen bars, skipping labels that would touch.
  const peaks = new Map();
  rows.forEach((r) => { const w = UI.mon(r.day); if (!peaks.has(w) || peaks.get(w).value < r.value) peaks.set(w, r); });
  const peakDays = new Set([...peaks.values()].map((r) => r.day));
  let lastX = -Infinity;
  rows.forEach((r, i) => {
    if (!(r.chosen || (peakDays.has(r.day) && bw > 9))) return;
    const cx = bx(i) + bw / 2;
    if (!r.chosen && cx - lastX < 40) return;
    lastX = cx;
    svg.append(sv('text', { class: r.chosen ? 'hc-strong' : '', x: cx, y: y(r.value) - 5, 'text-anchor': 'middle' }, num(r.value)));
  });
  const ticks = [0, Math.floor(rows.length / 2), rows.length - 1].filter((v, i, a) => a.indexOf(v) === i);
  ticks.forEach((i, k) => {
    const r = rows[i];
    const anchor = k === 0 ? 'start' : k === ticks.length - 1 ? 'end' : 'middle';
    const x = anchor === 'start' ? bx(i) : anchor === 'end' ? bx(i) + bw : bx(i) + bw / 2;
    svg.append(sv('text', { class: r.chosen ? 'hc-strong' : '', x, y: H - 4, 'text-anchor': anchor }, UI.fmtShort(r.day)));
  });
});

dash.draw('person-line', (el) => {
  const s = dash.data('trend_person');
  if (!chartState(el, s)) return;
  const rows = s.data;
  const W = el.clientWidth || 400, H = 220, m = { t: 10, r: 8, b: 22, l: 36 };
  const x = (i) => m.l + (rows.length > 1 ? (i * (W - m.l - m.r)) / (rows.length - 1) : (W - m.l - m.r) / 2);
  const top = Math.max(1, ...rows.map((r) => Math.max(r.value, r.avg || 0)));
  const y = (v) => H - m.b - (v / top) * (H - m.b - m.t);
  const svg = newSvg(el, W, H, `${rows[0].name} per day beside the reviewer average`);
  [0, Math.round(top / 2), Math.round(top)].forEach((v) => {
    const l = sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) });
    l.style.stroke = 'var(--cds-chart-grid)';
    svg.append(l, sv('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, num(v)));
  });
  const pts = rows.map((r, i) => `${x(i)},${y(r.value)}`);
  const area = sv('path', { d: `M${x(0)},${y(0)}L${pts.join('L')}L${x(rows.length - 1)},${y(0)}Z` });
  area.style.fill = 'var(--hc-c0)'; area.style.fillOpacity = 0.15;
  let avgD = '', pen = false;
  rows.forEach((r, i) => { if (r.avg == null) { pen = false; return; } avgD += `${pen ? 'L' : 'M'}${x(i)},${y(r.avg)}`; pen = true; });
  const avg = sv('path', { d: avgD || 'M0,0' });
  Object.assign(avg.style, { fill: 'none', stroke: 'var(--hc-muted)', strokeWidth: 1.5, strokeDasharray: '3 3' });
  const line = sv('path', { d: `M${pts.join('L')}` });
  Object.assign(line.style, { fill: 'none', stroke: 'var(--hc-c0)', strokeWidth: 2 });
  svg.append(area, avg, line);
  const every = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor((W - m.l) / 70))));
  rows.forEach((r, i) => { if (i % every === 0) svg.append(sv('text', { x: x(i), y: H - 4, 'text-anchor': 'middle' }, UI.fmtShort(r.day))); });
  const tip = tipIn(el);
  const rule = sv('line', { y1: m.t, y2: H - m.b }); Object.assign(rule.style, { stroke: 'var(--cds-chart-reference)', display: 'none' });
  const dot = sv('circle', { r: 4 }); Object.assign(dot.style, { fill: 'var(--hc-c0)', stroke: 'var(--color-bg)', strokeWidth: 2, display: 'none' });
  const hit = sv('rect', { x: m.l, y: m.t, width: Math.max(0, W - m.l - m.r), height: H - m.t - m.b }); hit.style.fill = 'transparent';
  hit.addEventListener('mousemove', (ev) => {
    const [px, py] = pointIn(ev, el);
    let best = 0;
    rows.forEach((r, i) => { if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i; });
    const r = rows[best];
    dot.setAttribute('cx', x(best)); dot.setAttribute('cy', y(r.value)); dot.style.display = '';
    rule.setAttribute('x1', x(best)); rule.setAttribute('x2', x(best)); rule.style.display = '';
    showTip(el, tip, x(best), py, [[UI.fmtDay(r.day)], [r.name, num(r.value)], ['Reviewer average', r.avg == null ? '–' : num(r.avg)]]);
  });
  hit.addEventListener('mouseleave', () => { tip.hidden = true; dot.style.display = 'none'; rule.style.display = 'none'; });
  svg.append(rule, dot, hit);
});

// Controls: they only listen and set filters.
(() => {
  const set = (o) => dash.setParams(o);
  document.querySelectorAll('[data-mode-btn]').forEach((b) => b.addEventListener('click', () => set({ mode: b.dataset.modeBtn })));
  document.querySelectorAll('[data-metric-btn]').forEach((b) => b.addEventListener('click', () => set({ metric: b.dataset.metricBtn })));
  document.querySelectorAll('.hc-lane').forEach((s) => s.addEventListener('change', () => set({ lane: s.value })));
  const bindSelect = (id, name) => document.querySelectorAll(`#${id}`).forEach((s) => s.addEventListener('change', () => set({ [name]: s.value })));
  bindSelect('db-rev', 'dbr'); bindSelect('db-type', 'dbt'); bindSelect('ai-rev', 'air'); bindSelect('ai-task', 'ait'); bindSelect('who', 'who');
  const bindSwitch = (id, name) => document.querySelectorAll(`#${id}`).forEach((cb) => cb.addEventListener('change', () => set({ [name]: cb.checked })));
  bindSwitch('wkend', 'wkend'); bindSwitch('others', 'others');
  document.querySelectorAll('#db-explain').forEach((cb) => cb.addEventListener('change', () => {
    document.querySelectorAll('#db-defs').forEach((d) => { d.hidden = !cb.checked; });
  }));
  document.querySelectorAll('#refresh').forEach((b) => b.addEventListener('click', () => {
    dash.refresh();
  }));

  dash.onData(() => {
    const p = dash.params() || {};
    const mode = p.mode === 'weekly' ? 'weekly' : 'daily';
    const metric = UI.METRICS[p.metric] ? p.metric : 'actions';
    document.querySelectorAll('[data-mode]').forEach((el) => { el.hidden = el.dataset.mode !== mode; });
    document.querySelectorAll('[data-mode-btn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modeBtn === mode)));
    document.querySelectorAll('[data-metric-btn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.metricBtn === metric)));
    const val = (sel, v) => document.querySelectorAll(sel).forEach((el) => { if (document.activeElement !== el) el.value = v; });
    val('.hc-lane', p.lane || ''); val('#db-rev', p.dbr || ''); val('#db-type', p.dbt == null ? '' : String(p.dbt));
    val('#ai-rev', p.air || ''); val('#ai-task', p.ait || '');
    document.querySelectorAll('#wkend').forEach((cb) => { cb.checked = p.wkend === true; });
    document.querySelectorAll('#others').forEach((cb) => { cb.checked = p.others === true; });
    const tp = dash.data('trend_person');
    if (tp.status === 'ok' && tp.data.length) val('#who', tp.data[0].person);
    const calc = mode === 'weekly' ? 'week_rev' : 'day_rev';
    const s = dash.data(calc);
    const anyIdle = s.status === 'ok' && s.data.some((r) => r.idle);
    document.querySelectorAll(`#${mode === 'weekly' ? 'week' : 'day'}-idle`).forEach((el) => { el.hidden = !anyIdle; });
  });

  // Print every folded section open.
  let reopen = [];
  window.addEventListener('beforeprint', () => {
    reopen = [...document.querySelectorAll('.hc details:not([open])')];
    reopen.forEach((d) => { d.open = true; });
  });
  window.addEventListener('afterprint', () => { reopen.forEach((d) => { d.open = false; }); reopen = []; });
})();

// Status button, resizing, and start.
document.querySelectorAll('#hc-status button').forEach((b) => b.addEventListener('click', () => { dash.refresh(); }));
let lastW = 0;
const onResize = () => { const w = document.documentElement.clientWidth; if (w !== lastW) { lastW = w; render(); } };
window.addEventListener('resize', onResize);
window.HITL_PAGE = {
  requestRefresh: null,
  load: (payloads) => { applyPayloads(payloads || {}); },
  clear: () => {
    SOURCES.concat('ai_snapshot').forEach((id) => { RAW[id] = { status: 'loading', data: null }; });
    banner = { text: 'Reading the nightly HITL sheet…', action: null };
    render();
  },
  say: (text) => {
    banner = { text: text || '', action: null };
    render();
  },
};
boot();

}
