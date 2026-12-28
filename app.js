/* Ops Standup shell.
 *
 * Static page. Reads one night's "Ops Standup" Google Sheet with the signed-in
 * user's own Google credentials (Sheets API v4) and renders:
 *   page 1  Ops Summary            — same columns as the Sheet + a Notes column
 *   page 2  Delinquency by Station — same columns as the Sheet; every number
 *           opens the POs behind it (from the "Delinquency Detail" tab), each PO
 *           links to its workbench, and notes can be written per PO or per row.
 *   page 4  On Hold External       — same columns as the Sheet; a PO opens its
 *           workbench when the id is known from this Sheet.
 *   page 4b Hanger Day 3+ TAT      — same columns as the Sheet. Day 3 light,
 *           day 4 yellow, day 5 orange, more than 5 days red. PO opens workbench.
 *   page 4c Kempf Day 3+ TAT       — same rules as Hanger, its own tab.
 *   page 4d Curalta Day 1+ TAT     — every Curalta WIP order from day 1.
 *   page 5  Company Volume Trends  — the present week only, from the tab that
 *           already has every week. A company opens its history, trend,
 *           next-week read and month totals.
 * A new note is written into the next open Note column of that same row, on
 * whichever tab the row came from. Older notes already on the Notes tab still
 * show. Nothing is stored on this site or in this repo.
 */
(function () {
  "use strict";

  const CFG = window.OPS_STANDUP_CONFIG || {};
  const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
  const SCOPES = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive.metadata.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
  ].join(" ");
  const LS_SHEET = "ops-standup:lastSheet";
  const LS_HINT = "ops-standup:loginHint";

  const NOTES_TAB = "Notes";
  const NOTES_HEADER = ["ts", "user", "page", "level", "factory", "station_group", "status", "bucket", "po_number", "note"];

  // Delinquency grid columns → how to pick rows from Delinquency Detail.
  const WIP_FILTERS = {
    "wip": () => true,
    "customer_overdue": (d) => isTrue(d.customer_overdue),
    "Step overdue": (d) => d.classification === "OVERDUE",
    "due_today": (d) => d.classification === "DUE_TODAY",
    "on_track": (d) => d.classification === "ON_TRACK",
    "no_date": (d) => d.classification === "NO_DATE",
  };
  const EVENT_COLS = new Set(["completed_yesterday", "completed_2_days_ago", "rejected_yesterday", "rejected_2_days_ago"]);
  const COL_LABELS = {
    "wip": "WIP", "customer_overdue": "Customer overdue", "Step overdue": "Step overdue",
    "due_today": "Due today", "on_track": "On track", "completed_yesterday": "Completed yesterday",
    "completed_2_days_ago": "Completed 2 days ago", "rejected_yesterday": "Rejected yesterday",
    "rejected_2_days_ago": "Rejected 2 days ago",
  };

  const state = {
    token: null, tokenExp: 0, tokenClient: null,
    user: "", sheetId: "", title: "", tabs: [],
    summary: [], summaryCols: [],
    delinquency: [], delinquencyCols: [],
    detail: [], detailCols: [], notes: [], quality: [],
    pylon: [], hasPylon: false,
    reports: {},
    orders: [],
    byPerson: [], byPersonCols: [],
    personFocus: null, rejections: { ok: false, rows: [] },
    holds: [], holdCols: [],
    holdSort: { col: "", dir: 1 },
    hanger: [], hangerCols: [],
    union: [], unionCols: [],
    formotion: [], formotionCols: [],
    elizur: [], elizurCols: [],
    horizon: [], horizonCols: [],
    upperline: [], upperlineCols: [],
    curalta: [], curaltaCols: [],
    others: [], othersCols: [],
    volume: [], volumeCols: [],
    handles: [], handleCols: [],
    handleCompany: "",
    mode: "insoles",
    insolesPage: "summary",
    pulseTf: "Last 2d",
    afoPage: "afo-summary",
    hitlPage: "hitl-day",
    wbrPage: "wbr-overview",
    wbr: {
      loading: false,
      error: "",
      weekKey: "",
      cache: {},
      person: null,
      causesOpen: false,
      causeAll: {},
      causeOpen: "",
    },
    afo: {
      loaded: false, loading: false, error: "",
      sheetId: "", title: "", tabs: [], packs: [],
      summary: [], summaryCols: [],
      submitted: [], submittedCols: [],
      authorized: [], authorizedCols: [],
      completed: [], completedCols: [],
      notes: [], notesCols: [],
    },
    hitl: {
      loaded: false, loading: false, error: "",
      sheetId: "", title: "", tabs: [], packs: [],
      payloads: null,
      day: [], week: [], cases: [], comments: [],
    },
    page: "summary",
  };

  const $ = (id) => document.getElementById(id);

  // ───────────────────────── helpers ─────────────────────────
  function isTrue(v) { return v === true || String(v).trim().toUpperCase() === "TRUE" || v === 1 || v === "1"; }
  function num(v) { const n = Number(String(v).replace(/,/g, "")); return Number.isFinite(n) ? n : null; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function el(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; }
  function toast(msg, isErr) {
    const t = $("toast"); t.textContent = msg; t.className = "toast" + (isErr ? " error" : ""); t.hidden = false;
    clearTimeout(toast._h); toast._h = setTimeout(() => { t.hidden = true; }, isErr ? 6000 : 2500);
  }
  const COPY_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/></svg>`;
  function copyText(text, html, msg) {
    const finish = (ok) => toast(ok ? msg : "Could not copy", !ok);
    const legacy = () => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "0";
      ta.style.left = "0";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    };
    const plain = () => {
      if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(() => true, () => false);
      return Promise.resolve(false);
    };
    if (html && navigator.clipboard && window.ClipboardItem) {
      const item = new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      });
      navigator.clipboard.write([item]).then(() => finish(true), () => plain().then((ok) => finish(ok || legacy())));
      return;
    }
    plain().then((ok) => finish(ok || legacy()));
  }
  function copyCell(v) {
    const s = String(v == null ? "" : v).replace(/\r?\n/g, " ").trim();
    return /[\t"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function copyTable(headers, rows) {
    const tsv = [headers].concat(rows).map((r) => r.map(copyCell).join("\t")).join("\n");
    const html = "<table><thead><tr>" + headers.map((h) => "<th>" + esc(h) + "</th>").join("") + "</tr></thead><tbody>"
      + rows.map((r) => "<tr>" + r.map((c) => "<td>" + esc(c) + "</td>").join("") + "</tr>").join("")
      + "</tbody></table>";
    copyText(tsv, html, "Copied the table");
  }
  function copyIdList(lines, one, many) {
    const seen = new Set();
    const clean = [];
    (lines || []).forEach((s) => {
      const t = String(s == null ? "" : s).trim();
      if (!t || seen.has(t)) return;
      seen.add(t);
      clean.push(t);
    });
    if (!clean.length) { toast("Nothing to copy", true); return; }
    copyText(clean.join("\n"), "", "Copied " + clean.length + " " + (clean.length === 1 ? one : many));
  }
  function copyButton(label, title, onClick) {
    const btn = el(`<button type="button" class="copy-btn" title="${esc(title)}" aria-label="${esc(title)}">${COPY_ICON}<span>${esc(label)}</span></button>`);
    btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(); };
    return btn;
  }
  function clearDrawerCopy() {
    const host = $("drawer-tools");
    if (host) host.innerHTML = "";
  }
  function setDrawerCopy(label, title, lines, one, many) {
    const host = $("drawer-tools");
    if (!host) return;
    host.innerHTML = "";
    const clean = (lines || []).map((s) => String(s == null ? "" : s).trim()).filter(Boolean);
    if (!clean.length) return;
    host.appendChild(copyButton(label, title, () => copyIdList(clean, one, many)));
  }
  function parseSheetId(s) {
    s = String(s || "").trim();
    const m = s.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if (m) return m[1];
    if (/^[a-zA-Z0-9-_]{20,}$/.test(s)) return s;
    return "";
  }
  // Column positions per tab (1-based), so a note lands in the right Sheet
  // column even when blank headers sit between named ones.
  const tabMeta = {};
  function toObjects(values, tab) {
    if (!values || !values.length) return { cols: [], rows: [] };
    const cols = values[0].map((c) => String(c == null ? "" : c).trim());
    const rows = [];
    for (let i = 1; i < values.length; i++) {
      const r = values[i]; if (!r || r.every((v) => v === "" || v == null)) continue;
      const o = {}; cols.forEach((c, j) => { if (c) o[c] = r[j] == null ? "" : r[j]; });
      o._row = i + 1;
      rows.push(o);
    }
    if (tab) {
      const pos = {};
      cols.forEach((c, j) => { if (c && !(c in pos)) pos[c] = j + 1; });
      tabMeta[tab] = { pos: pos, width: cols.length };
    }
    return { cols: cols.filter((c) => c), rows };
  }
  function colPosition(tab, col, fallback) {
    const m = tabMeta[tab];
    return m && m.pos[col] ? m.pos[col] : fallback;
  }
  function quoteTab(name) { return "'" + name.replace(/'/g, "''") + "'"; }
  function colLetter(n) {
    let s = "";
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }
  function isNoteHeader(name) {
    return /^notes?(?:\s*\d+)?$/i.test(String(name || "").trim());
  }
  function tagRows(rows, tab) {
    (rows || []).forEach((r) => { r._tab = tab; });
    return rows;
  }
  function findTab(suffix) { return state.tabs.find((t) => t === suffix) || state.tabs.find((t) => t.endsWith(" " + suffix)); }
  function fmtTs(ts) {
    const d = new Date(ts); if (isNaN(d)) return String(ts);
    return d.toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function shortUser(u) { return String(u || "").split("@")[0]; }

  // Grid display_status → raw status literal used by completed_* / rejected_* rows
  // (mirrors the LEFT JOIN CASEs in Delinquency by Station.sql).
  function baseStatus(row) {
    const ds = String(row.status || ""), sg = String(row.station_group || "");
    if (sg === "Printing") return ds.split(" — ")[0];
    if (["Foot Model Design", "Insole Design", "Validation Complete", "Parked — Abandoned"].includes(ds)) return "DRAFT";
    if (ds === "Needs Shipping") return "NEEDS_SHIPPING";
    if (ds === "Needs Shoes") return "NEEDS_MATCHING";
    if (ds === "Awaiting Shipment") return "AWAITING_SHIPMENT";
    if (ds === "Needs Binning") return "NEEDS_BINNING";
    if (ds.startsWith("Anodyne Factory")) return "TOE_FILLER";
    return ds;
  }

  // ───────────────────────── auth ─────────────────────────
  function gisReady() { return !!(window.google && google.accounts && google.accounts.oauth2); }

  function requestToken(interactive) {
    return new Promise((resolve, reject) => {
      if (state.demo) { state.token = "demo"; state.tokenExp = Date.now() + 3.6e6; return resolve(state.token); }
      if (!gisReady()) return reject(new Error("Google sign-in library not loaded yet. Try again in a second."));
      if (!CFG.GOOGLE_CLIENT_ID) return reject(new Error("GOOGLE_CLIENT_ID is not set in config.js"));
      if (!state.tokenClient) {
        state.tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: CFG.GOOGLE_CLIENT_ID,
          scope: SCOPES,
          hd: CFG.HOSTED_DOMAIN || undefined,
          callback: () => {},
        });
      }
      state.tokenClient.callback = (resp) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        const granted = String(resp.scope || "");
        if (granted && !granted.includes("https://www.googleapis.com/auth/spreadsheets")) {
          state.token = null;
          return reject(new Error("Google signed you in without Sheets access. Add the spreadsheets scope under Data Access, then sign in again."));
        }
        if (granted && !granted.includes("https://www.googleapis.com/auth/drive.metadata.readonly")) {
          state.token = null;
          return reject(new Error("Google signed you in without Drive access. Under Data Access, add https://www.googleapis.com/auth/drive.metadata.readonly and sign in again."));
        }
        state.token = resp.access_token;
        state.tokenExp = Date.now() + (Number(resp.expires_in || 3600) - 60) * 1000;
        resolve(state.token);
      };
      state.tokenClient.error_callback = (e) => reject(new Error(e && e.message ? e.message : "Sign-in was closed"));
      // Empty prompt re-prompts only when a new scope (Drive) has not been
      // granted yet. Returning visitors are not asked every morning.
      const login_hint = localStorage.getItem(LS_HINT) || undefined;
      state.tokenClient.requestAccessToken({ prompt: "", login_hint });
    });
  }

  async function ensureToken() {
    if (state.token && Date.now() < state.tokenExp) return state.token;
    return requestToken(false);
  }

  async function api(url, opts, retry = true) {
    if (state.demo) return window.OPS_STANDUP_DEMO.handle(url, opts);
    const token = await ensureToken();
    const res = await fetch(url, Object.assign({}, opts, {
      headers: Object.assign({ Authorization: "Bearer " + token }, (opts && opts.headers) || {}),
    }));
    if (res.status === 401 && retry) { state.token = null; return api(url, opts, false); }
    if (!res.ok) {
      let msg = res.status + " " + res.statusText;
      try { const j = await res.json(); if (j.error && j.error.message) msg = j.error.message; } catch (_) {}
      throw new Error(msg);
    }
    return res.json();
  }

  async function loadUser() {
    try {
      const j = await api("https://www.googleapis.com/oauth2/v3/userinfo");
      state.user = j.email || "";
      if (state.user) localStorage.setItem(LS_HINT, state.user);
    } catch (_) { state.user = ""; }
  }

  function signOut() {
    if (state.token && gisReady()) { try { google.accounts.oauth2.revoke(state.token, () => {}); } catch (_) {} }
    state.token = null; state.user = "";
    location.href = location.pathname;
  }

  // ───────────────────────── sheets ─────────────────────────
  async function loadSheet(sheetId) {
    const meta = await api(`${SHEETS_API}/${sheetId}?fields=properties.title,sheets.properties(title,sheetId,gridProperties.columnCount)`);
    state.title = meta.properties.title;
    state.tabs = (meta.sheets || []).map((s) => s.properties.title);
    state.sheetIds = {};
    state.gridCols = {};
    (meta.sheets || []).forEach((s) => {
      state.sheetIds[s.properties.title] = s.properties.sheetId;
      state.gridCols[s.properties.title] = (s.properties.gridProperties || {}).columnCount || 0;
    });

    const tSummary = findTab("Ops Summary");
    const tDel = findTab("Delinquency by Station");
    const tDetail = findTab("Delinquency Detail");
    const tNotes = findTab(NOTES_TAB);
    const tOts = findTab("OTS Report");
    const tTat = findTab("TAT Report");
    const tPerson = findTab("Prev Day by Person");
    const tHolds = findTab("On Hold External Detail");
    const tHanger = findTab("Hanger Day 3+ TAT");
    const tUnion = findTab("Kempf Day 3+ TAT");
    const tFormotion = findTab("Formotion Day 3+ TAT");
    const tElizur = findTab("Elizur Day 3+ TAT");
    const tHorizon = findTab("Horizon Day 3+ TAT");
    const tUpperline = findTab("Upperline Day 3+ TAT");
    const tCuralta = findTab("Curalta Day 1+ TAT");
    const tOthers = findTab("Other Companies Day 3+");
    const tVolume = findTab("Company Volume Trends");
    const tHandles = findTab("Handle Colors");
    const tQuality = findTab("Quality Detail");
    const tPylon = findTab("Pylon Metric Audit");
    if (!tSummary && !tDel) throw new Error(`This Sheet has no "Ops Summary" or "Delinquency by Station" tab. Is it the Ops Standup Sheet?`);

    // OTS and TAT are read in full. Their own tabs show every column the
    // Sheet has, and Ops Summary's click-through reads the same rows.
    const rangeOf = (tab, cols) => cols ? `${quoteTab(tab)}!${cols}` : quoteTab(tab);
    const wanted = [
      [tSummary, null], [tDel, null], [tDetail, null], [tNotes, null],
      [tOts, null], [tTat, null], [tPerson, null], [tHolds, null],
      [tHanger, null], [tUnion, null], [tFormotion, null], [tElizur, null], [tHorizon, null], [tUpperline, null], [tCuralta, null], [tOthers, null],
      [tVolume, null], [tHandles, null], [tQuality, null], [tPylon, null],
    ].filter((pair) => pair[0]);
    const ranges = wanted.map(([tab, cols]) => "ranges=" + encodeURIComponent(rangeOf(tab, cols)));
    const data = await api(`${SHEETS_API}/${sheetId}/values:batchGet?${ranges.join("&")}&valueRenderOption=FORMATTED_VALUE`);
    const byTab = {};
    (data.valueRanges || []).forEach((vr) => {
      const name = vr.range.split("!")[0].replace(/^'|'$/g, "").replace(/''/g, "'");
      byTab[name] = vr.values || [];
    });

    const s = toObjects(byTab[tSummary] || [], tSummary); state.summary = tagRows(s.rows, tSummary); state.summaryCols = s.cols;
    const d = toObjects(byTab[tDel] || [], tDel); state.delinquency = tagRows(d.rows, tDel); state.delinquencyCols = d.cols;
    const detail = toObjects(byTab[tDetail] || [], tDetail);
    state.detail = tagRows(detail.rows, tDetail);
    state.detailCols = detail.cols;
    state.notes = tNotes ? toObjects(byTab[tNotes] || []).rows.filter((n) => n.note) : [];
    const ots = toObjects(byTab[tOts] || [], tOts);
    const tat = toObjects(byTab[tTat] || [], tTat);
    state.orders = ordersBehindSummary(ots.rows, tat.rows);
    state.reports = {
      ots: { tab: tOts, suffix: "OTS Report", rows: tagRows(ots.rows, tOts), cols: ots.cols, sort: { col: "", dir: 1 }, filters: {}, query: "" },
      tat: { tab: tTat, suffix: "TAT Report", rows: tagRows(tat.rows, tTat), cols: tat.cols, sort: { col: "", dir: 1 }, filters: {}, query: "" },
    };
    const person = toObjects(byTab[tPerson] || [], tPerson);
    state.byPerson = tagRows(person.rows, tPerson);
    state.byPersonCols = person.cols;
    state.personFocus = null;
    const holds = toObjects(byTab[tHolds] || [], tHolds);
    state.holds = tagRows(holds.rows, tHolds);
    state.holdCols = holds.cols;
    state.holdSort = { col: "", dir: 1 };
    const hanger = toObjects(byTab[tHanger] || []);
    state.hanger = hanger.rows;
    state.hangerCols = hanger.cols;
    const union = toObjects(byTab[tUnion] || []);
    state.union = union.rows;
    state.unionCols = union.cols;
    const formotion = toObjects(byTab[tFormotion] || []);
    state.formotion = formotion.rows;
    state.formotionCols = formotion.cols;
    const elizur = toObjects(byTab[tElizur] || []);
    state.elizur = elizur.rows;
    state.elizurCols = elizur.cols;
    const horizon = toObjects(byTab[tHorizon] || []);
    state.horizon = horizon.rows;
    state.horizonCols = horizon.cols;
    const upperline = toObjects(byTab[tUpperline] || []);
    state.upperline = upperline.rows;
    state.upperlineCols = upperline.cols;
    const curalta = toObjects(byTab[tCuralta] || []);
    state.curalta = curalta.rows;
    state.curaltaCols = curalta.cols;
    const others = toObjects(byTab[tOthers] || []);
    state.others = others.rows;
    state.othersCols = others.cols;
    const volume = toObjects(byTab[tVolume] || []);
    state.volume = volume.rows;
    state.volumeCols = volume.cols;
    const handles = toObjects(byTab[tHandles] || []);
    state.handles = handles.rows;
    state.handleCols = handles.cols;
    state.handleCompany = "";
    state.quality = toObjects(byTab[tQuality] || []).rows;
    state.pylon = toObjects(byTab[tPylon] || []).rows;
    state.hasPylon = !!tPylon;
    state.hasDetail = !!tDetail;
    state.hasNotes = !!tNotes;
    await loadNoteColors([
      [tSummary, state.summary, s.cols], [tDel, state.delinquency, d.cols], [tDetail, state.detail, detail.cols],
      [tOts, state.reports.ots.rows, ots.cols], [tTat, state.reports.tat.rows, tat.cols],
      [tPerson, state.byPerson, person.cols], [tHolds, state.holds, holds.cols],
    ]);
  }

  // Colored words are real text color in the Sheet cell. The page keeps
  // [red]…[/red] only inside the editor and turns it into a text run on save.
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return { red: ((n >> 16) & 255) / 255, green: ((n >> 8) & 255) / 255, blue: (n & 255) / 255 };
  }
  function nearestNoteColor(c) {
    if (!c) return "";
    const r = (c.red || 0) * 255, g = (c.green || 0) * 255, b = (c.blue || 0) * 255;
    if (r < 40 && g < 40 && b < 40) return "";
    let best = "", bestD = Infinity;
    NOTE_COLORS.forEach(([name, hex]) => {
      const t = hexToRgb(hex);
      const d = (r - t.red * 255) ** 2 + (g - t.green * 255) ** 2 + (b - t.blue * 255) ** 2;
      if (d < bestD) { bestD = d; best = name; }
    });
    return bestD < 140 * 140 ? best : "";
  }
  function noteToRuns(text) {
    const re = /\[(red|orange|green|blue|purple)\]([\s\S]*?)\[\/\1\]/g;
    let plain = "", last = 0, m;
    const runs = [];
    while ((m = re.exec(text))) {
      plain += text.slice(last, m.index);
      runs.push({ startIndex: plain.length, format: { foregroundColor: hexToRgb(NOTE_COLOR_MAP[m[1]]) } });
      plain += m[2];
      runs.push({ startIndex: plain.length, format: {} });
      last = m.index + m[0].length;
    }
    plain += text.slice(last);
    const clean = runs.filter((r) => r.startIndex < plain.length);
    if (clean.length && clean[0].startIndex > 0) clean.unshift({ startIndex: 0, format: {} });
    return { plain: plain, runs: clean };
  }
  function runsToNote(plain, runs) {
    if (!runs || !runs.length) return plain;
    const sorted = runs.slice().sort((a, b) => (a.startIndex || 0) - (b.startIndex || 0));
    let out = "", cursor = 0, color = "";
    const flush = (end) => {
      const seg = plain.slice(cursor, end);
      if (!seg) return;
      out += color ? "[" + color + "]" + seg + "[/" + color + "]" : seg;
      cursor = end;
    };
    sorted.forEach((r) => {
      flush(r.startIndex || 0);
      const f = r.format || {};
      const c = f.foregroundColor || (f.foregroundColorStyle && f.foregroundColorStyle.rgbColor);
      color = nearestNoteColor(c);
    });
    flush(plain.length);
    return out.replace(/\[\/(\w+)\]\[\1\]/g, "");
  }
  async function loadNoteColors(groups) {
    const want = [];
    groups.forEach(([tab, rows, cols]) => {
      if (!tab || !rows.length) return;
      cols.forEach((c) => {
        if (!isNoteHeader(c)) return;
        if (!rows.some((r) => String(r[c] || "").trim())) return;
        const idx = colPosition(tab, c, 0);
        if (idx) want.push({ tab: tab, col: c, idx: idx, rows: rows });
      });
    });
    if (!want.length) return;
    const ranges = want.map((w) => "ranges=" + encodeURIComponent(quoteTab(w.tab) + "!" + colLetter(w.idx) + "2:" + colLetter(w.idx)));
    let res;
    try {
      res = await api(`${SHEETS_API}/${state.sheetId}?${ranges.join("&")}&fields=sheets(properties.title,data(startRow,startColumn,rowData(values(formattedValue,textFormatRuns))))`);
    } catch (_) { return; }
    const blocks = [];
    (res.sheets || []).forEach((sh) => {
      (sh.data || []).forEach((d) => blocks.push({ tab: sh.properties.title, startRow: d.startRow || 0, startColumn: d.startColumn || 0, rowData: d.rowData || [] }));
    });
    blocks.forEach((b) => {
      const w = want.find((x) => x.tab === b.tab && x.idx === b.startColumn + 1);
      if (!w) return;
      b.rowData.forEach((rd, i) => {
        const cell = rd && rd.values && rd.values[0];
        if (!cell || !cell.textFormatRuns || !cell.textFormatRuns.length) return;
        const rowNumber = b.startRow + i + 1;
        const row = w.rows.find((r) => r._row === rowNumber);
        if (!row) return;
        const plain = cell.formattedValue != null ? String(cell.formattedValue) : String(row[w.col] || "");
        row[w.col] = runsToNote(plain, cell.textFormatRuns);
      });
    });
  }
  // A tab converted from the nightly file can be exactly as wide as its data.
  // Add columns first so the new Note column has somewhere to go.
  async function ensureGridWidth(tab, colIndex) {
    const have = state.gridCols && state.gridCols[tab];
    const sheetId = state.sheetIds && state.sheetIds[tab];
    if (!have || sheetId == null || colIndex <= have) return;
    await api(`${SHEETS_API}/${state.sheetId}:batchUpdate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ appendDimension: { sheetId: sheetId, dimension: "COLUMNS", length: colIndex - have } }] }),
    });
    state.gridCols[tab] = colIndex;
  }
  async function writeNoteCell(tab, colIndex, rowNumber, text) {
    const sheetId = state.sheetIds && state.sheetIds[tab];
    const { plain, runs } = noteToRuns(text);
    if (sheetId == null || !runs.length) return writeSheetCell(tab, colIndex, rowNumber, plain);
    await api(`${SHEETS_API}/${state.sheetId}:batchUpdate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ updateCells: {
        range: { sheetId: sheetId, startRowIndex: rowNumber - 1, endRowIndex: rowNumber, startColumnIndex: colIndex - 1, endColumnIndex: colIndex },
        rows: [{ values: [{ userEnteredValue: { stringValue: plain }, textFormatRuns: runs }] }],
        fields: "userEnteredValue,textFormatRuns",
      } }] }),
    });
  }

  // Ops Summary value → the orders already listed on OTS Report / TAT Report.
  // Only Last 2d opens. Last 7d / 14d / 30d stay plain numbers. Count cells
  // (OTS On Time, 1d Late, …) are that ship class. A compliance percent opens
  // the orders that missed that station. Quality rates open the insoles on
  // the Quality Detail tab (every timeframe), one row per order + side, with
  // reason, source and workbench link. The pack build is not changed by this page.
  function isLast2d(tf) {
    const s = String(tf || "").trim().toLowerCase();
    return s === "last 2d" || s === "last 2bd";
  }
  const OTS_CLASS = {
    "ON_TIME": "OTS On Time",
    "1BD_EARLY": "OTS 1d Early",
    "2BD+_EARLY": "OTS 2d+ Early",
    "1BD_LATE": "OTS 1d Late",
    "2BD+_LATE": "OTS 2d+ Late",
  };
  const TAT_STATION = {
    "Design": "Design Compliance %",
    "Printing": "Printing Compliance %",
    "Production": "Production Compliance %",
    "Shipping": "Shipping Compliance %",
    "Overall": "Overall Compliance %",
  };
  const COUNT_METRICS = new Set(Object.values(OTS_CLASS));

  function ordersBehindSummary(otsRows, tatRows) {
    const out = [];
    otsRows.forEach((r) => {
      const metric = OTS_CLASS[String(r.ship_classification || "").trim()];
      const tf = r["timeframe (based on completion date)"] || r.timeframe || "";
      if (!metric || !r.po_number || !isLast2d(tf)) return;
      const bits = [];
      if (r.bd_over_sla !== "" && r.bd_over_sla != null) bits.push(`${r.bd_over_sla} BD vs SLA`);
      if (r.rework_type) bits.push(r.rework_type);
      out.push({
        timeframe: tf, factory: r.factory || "", metric, po_number: r.po_number,
        workbench_id: r.workbench_id || "", company_name: r.company_name || "",
        detail: bits.join(" · "),
      });
    });
    tatRows.forEach((r) => {
      if (String(r.sla_status || "").toUpperCase() !== "MISSED") return;
      const metric = TAT_STATION[String(r.workstation || "").trim()];
      if (!metric || !r.po_number || !isLast2d(r.timeframe)) return;
      const bits = [];
      if (r.days_over !== "" && r.days_over != null) bits.push(`missed by ${r.days_over} BD`);
      if (r.current_status) bits.push(r.current_status);
      out.push({
        timeframe: r.timeframe || "", factory: r.factory || "", metric, po_number: r.po_number,
        workbench_id: r.workbench_id || "", company_name: r.company_name || "",
        detail: bits.join(" · "),
      });
    });
    return out;
  }

  function ordersForMetric(row) {
    if (!isLast2d(row.timeframe)) return [];
    return state.orders.filter((d) => d.timeframe === row.timeframe && d.factory === row.factory && d.metric === row.metric);
  }

  // Quality Detail rows behind an Ops Summary quality percent. One row is one
  // insole (order + side). Matched on timeframe, factory and metric name.
  const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  function insolesForMetric(row) {
    if (!state.quality || !state.quality.length) return [];
    return state.quality
      .filter((q) => same(q.timeframe, row.timeframe) && same(q.factory, row.factory) && same(q.metric, row.metric))
      .map((q) => {
        const pills = [];
        if (q.side) pills.push(String(q.side));
        if (q.rejection_reasons) pills.push(String(q.rejection_reasons));
        const meta = [];
        if (q.sources) meta.push(`source: ${q.sources}`);
        if (q.device_type) meta.push(String(q.device_type));
        if (q.printer_numbers) meta.push(`printer ${q.printer_numbers}`);
        return {
          timeframe: q.timeframe || "", factory: q.factory || "", metric: q.metric || "",
          po_number: q.po_number || q.order_id || "", workbench_id: q.workbench_id || "",
          company_name: q.company_name || "", pills, meta: meta.join(" · "),
        };
      });
  }

  async function ensureNotesTab() {
    if (state.hasNotes) return;
    await api(`${SHEETS_API}/${state.sheetId}:batchUpdate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: NOTES_TAB } } }] }),
    });
    await api(`${SHEETS_API}/${state.sheetId}/values/${encodeURIComponent(quoteTab(NOTES_TAB) + "!A1")}?valueInputOption=RAW`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values: [NOTES_HEADER] }),
    });
    state.hasNotes = true; state.tabs.push(NOTES_TAB);
  }

  async function appendNote(n) {
    await ensureNotesTab();
    const rec = {
      ts: new Date().toISOString(), user: state.user || "", page: n.page, level: n.level,
      factory: n.factory || "", station_group: n.station_group || "", status: n.status || "",
      bucket: n.bucket || "", po_number: n.po_number || "", note: n.note,
    };
    const res = await api(`${SHEETS_API}/${state.sheetId}/values/${encodeURIComponent(quoteTab(NOTES_TAB) + "!A:J")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values: [NOTES_HEADER.map((k) => rec[k])] }),
    });
    const range = (res.updates && res.updates.updatedRange) || "";
    const rowMatch = String(range).match(/![A-Z]+(\d+)/i);
    rec._row = rowMatch ? Number(rowMatch[1]) : "";
    state.notes.push(rec);
    return rec;
  }

  async function writeSheetCell(tab, colIndex, rowNumber, value) {
    const a1 = colLetter(colIndex) + rowNumber;
    await api(`${SHEETS_API}/${state.sheetId}/values/${encodeURIComponent(quoteTab(tab) + "!" + a1)}?valueInputOption=RAW`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values: [[value]] }),
    });
  }

  function nextNoteSlot(tab, cols, row) {
    for (let i = 0; i < cols.length; i++) {
      if (isNoteHeader(cols[i]) && !String(row[cols[i]] || "").trim()) return { index: colPosition(tab, cols[i], i + 1), header: cols[i], fresh: false };
    }
    const n = cols.filter(isNoteHeader).length + 1;
    const m = tabMeta[tab];
    const width = m ? m.width : cols.length;
    return { index: width + 1, header: n === 1 ? "Note" : "Note " + n, fresh: true };
  }

  function notesOnRow(row, cols) {
    if (!row || !cols) return [];
    const out = [];
    cols.forEach((c, i) => {
      if (!isNoteHeader(c)) return;
      const raw = String(row[c] == null ? "" : row[c]).trim();
      if (!raw) return;
      const po = raw.match(/^PO\s+([^:]+):\s*([\s\S]*)$/);
      out.push({
        note: po ? po[2] : raw,
        po_number: po ? po[1].trim() : "",
        user: "", ts: "",
        sheetTab: row._tab, sheetCol: c, sheetColIndex: colPosition(row._tab, c, i + 1), sheetRow: row._row, record: row,
      });
    });
    return out;
  }

  async function addRowNote(tab, cols, row, text) {
    if (!tab || !row || !row._row) throw new Error("This row has no place on the Sheet to write.");
    const slot = nextNoteSlot(tab, cols, row);
    if (slot.fresh) {
      await ensureGridWidth(tab, slot.index);
      await writeSheetCell(tab, slot.index, 1, slot.header);
      cols.push(slot.header);
      const m = tabMeta[tab] || (tabMeta[tab] = { pos: {}, width: cols.length });
      m.pos[slot.header] = slot.index;
      m.width = Math.max(m.width, slot.index);
    }
    await writeNoteCell(tab, slot.index, row._row, text);
    row[slot.header] = text;
  }

  async function updateNote(note, text) {
    if (note.sheetTab && note.sheetCol) {
      const stored = text && note.po_number ? "PO " + note.po_number + ": " + text : text;
      await writeNoteCell(note.sheetTab, note.sheetColIndex, note.sheetRow, stored);
      if (note.record) note.record[note.sheetCol] = stored;
      note.note = text;
      return;
    }
    const row = Number(note._row);
    if (!row) throw new Error("Reload the page, then edit this note.");
    const rec = {
      ts: text ? new Date().toISOString() : (note.ts || ""),
      user: text ? (state.user || note.user || "") : (note.user || ""),
      page: note.page, level: note.level,
      factory: note.factory || "", station_group: note.station_group || "", status: note.status || "",
      bucket: note.bucket || "", po_number: note.po_number || "", note: text,
    };
    await api(`${SHEETS_API}/${state.sheetId}/values/${encodeURIComponent(quoteTab(NOTES_TAB) + "!A" + row + ":J" + row)}?valueInputOption=RAW`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values: [NOTES_HEADER.map((k) => rec[k])] }),
    });
    Object.assign(note, rec);
  }

  // ───────────────────────── notes lookups ─────────────────────────
  const stationKey = (r) => [r.factory, r.station_group, r.status].join("|");
  const summaryKey = (r) => [r.timeframe, r.factory, r.category, r.metric].join("|");

  function kept(notes) { return notes.filter((n) => String(n.note || "").trim()); }
  function notesForStation(row) {
    const k = stationKey(row);
    const legacy = kept(state.notes.filter((n) => n.page === "delinquency" && n.level === "station" && stationKey(n) === k));
    return legacy.concat(notesOnRow(row, state.delinquencyCols).filter((n) => !n.po_number));
  }
  function notesForPo(row, po) {
    const k = stationKey(row);
    const legacy = kept(state.notes.filter((n) => n.page === "delinquency" && n.level === "po" && stationKey(n) === k && n.po_number === po));
    const onDetail = state.detail.filter((d) => d.po_number === po && stationKey(d) === k).flatMap((d) => notesOnRow(d, state.detailCols));
    const onStation = notesOnRow(row, state.delinquencyCols).filter((n) => n.po_number === po);
    return legacy.concat(onDetail, onStation);
  }
  function poNotesInCell(row, col) {
    const k = stationKey(row);
    return kept(state.notes.filter((n) => n.page === "delinquency" && n.level === "po" && stationKey(n) === k && n.bucket === col));
  }
  function notesForMetric(row) {
    const k = summaryKey(row);
    const legacy = kept(state.notes.filter((n) => n.page === "summary" && n.level === "metric" &&
      [n.bucket, n.factory, n.station_group, n.status].join("|") === k));
    return legacy.concat(notesOnRow(row, state.summaryCols).filter((n) => !n.po_number));
  }
  function notesForSummaryPo(row, po) {
    const legacy = kept(state.notes.filter((n) => n.page === "summary" && n.level === "po" && n.po_number === po &&
      n.bucket === row.timeframe && n.factory === row.factory && n.status === row.metric));
    return legacy.concat(notesOnRow(row, state.summaryCols).filter((n) => n.po_number === po));
  }
  function notesForPerson(station, who, facility) {
    const email = String(who || "").toLowerCase();
    const legacy = kept(state.notes.filter((n) => n.page === "people" && n.level === "person" && n.station_group === station && String(n.status || "").toLowerCase() === email));
    const key = personKey(who);
    const rows = state.byPerson.filter((r) => {
      if (String(r.station || "").trim() !== station) return false;
      if (facility && printingFacility(r) !== facility) return false;
      return String(r.completed_by || "").toLowerCase() === email || personKey(r.completed_by) === key;
    });
    return legacy.concat(rows.flatMap((r) => notesOnRow(r, state.byPersonCols)));
  }
  function notesForHold(row) {
    return notesOnRow(row, state.holdCols);
  }

  // Notes are plain text in one Sheet cell. Line breaks stay inside the cell.
  // Bullets are "• ", numbers are "1. ", a color is [red]text[/red]. The page
  // renders those; the Sheet shows the same text.
  const NOTE_COLORS = [
    ["red", "#b42318"],
    ["orange", "#c2410c"],
    ["green", "#1b7f4a"],
    ["blue", "#1d4ed8"],
    ["purple", "#6b4c9a"],
  ];
  const NOTE_COLOR_MAP = Object.fromEntries(NOTE_COLORS);

  function renderNoteHtml(text) {
    const lines = String(text || "").split("\n");
    const html = [];
    let list = null;
    const close = () => { if (list) { html.push(list === "ul" ? "</ul>" : "</ol>"); list = null; } };
    const inline = (s) => esc(s).replace(/\[(red|orange|green|blue|purple)\]([\s\S]*?)\[\/\1\]/g, (_, c, inner) => `<span class="note-color" style="color:${NOTE_COLOR_MAP[c]}">${inner}</span>`);
    lines.forEach((line) => {
      const bullet = line.match(/^\s*(?:[•\-*·])\s+(.*)$/);
      const numbered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
      if (bullet) {
        if (list !== "ul") { close(); html.push('<ul class="note-list">'); list = "ul"; }
        html.push("<li>" + inline(bullet[1]) + "</li>");
      } else if (numbered) {
        if (list !== "ol") { close(); html.push('<ol class="note-list">'); list = "ol"; }
        html.push(`<li value="${Number(numbered[1])}">` + inline(numbered[2]) + "</li>");
      } else {
        close();
        html.push(inline(line) + "<br>");
      }
    });
    close();
    return html.join("").replace(/<br>$/, "");
  }

  function applyLinePrefix(ta, kind) {
    const value = ta.value;
    const start = value.lastIndexOf("\n", ta.selectionStart - 1) + 1;
    let end = value.indexOf("\n", ta.selectionEnd);
    if (end < 0) end = value.length;
    const block = value.slice(start, end);
    const lines = block.split("\n");
    const stripped = lines.map((l) => l.replace(/^\s*(?:[•\-*·]|\d+[.)])\s+/, ""));
    const already = lines.every((l) => kind === "ul" ? /^\s*[•\-*·]\s+/.test(l) : /^\s*\d+[.)]\s+/.test(l));
    const next = already
      ? stripped
      : stripped.map((l, i) => (kind === "ul" ? "• " : (i + 1) + ". ") + l);
    const replaced = next.join("\n");
    ta.setRangeText(replaced, start, end, "end");
    ta.focus();
  }

  function applyColor(ta, color) {
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const selected = ta.value.slice(s, e);
    if (!selected) {
      const open = "[" + color + "]";
      ta.setRangeText(open + "[/" + color + "]", s, e, "end");
      ta.setSelectionRange(s + open.length, s + open.length);
      ta.focus();
      return;
    }
    const clean = selected.replace(/\[\/?(?:red|orange|green|blue|purple)\]/g, "");
    ta.setRangeText("[" + color + "]" + clean + "[/" + color + "]", s, e, "select");
    ta.focus();
  }

  function noteEditor(onSave, onCancel, placeholder, initial, allowEmpty) {
    const box = el(`<div class="note-editor">
      <div class="note-tools" role="toolbar" aria-label="Note formatting">
        <button type="button" class="tool" data-list="ul" title="Bullet points">• List</button>
        <button type="button" class="tool" data-list="ol" title="Numbered points">1. List</button>
        <span class="tool-sep"></span>
        ${NOTE_COLORS.map(([name, hex]) => `<button type="button" class="tool swatch" data-color="${name}" title="${name} text" style="--swatch:${hex}"><i></i></button>`).join("")}
        <button type="button" class="tool" data-color="none" title="Remove color">Clear color</button>
      </div>
      <textarea placeholder="${esc(placeholder || "Write a note…")}"></textarea>
      <p class="muted small tool-hint">Enter starts a new line in the same cell. A list continues on the next line.</p>
      <div class="row"><button type="button" class="btn ghost cancel">Cancel</button><button type="button" class="btn primary save">Save</button></div>
    </div>`);
    const ta = box.querySelector("textarea");
    ta.value = initial || "";
    box.addEventListener("click", (e) => e.stopPropagation());
    box.querySelectorAll(".tool[data-list]").forEach((b) => {
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.onclick = (e) => { e.stopPropagation(); applyLinePrefix(ta, b.dataset.list); };
    });
    box.querySelectorAll(".tool[data-color]").forEach((b) => {
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.onclick = (e) => {
        e.stopPropagation();
        if (b.dataset.color === "none") {
          const s = ta.selectionStart, en = ta.selectionEnd;
          const target = en > s ? ta.value.slice(s, en) : ta.value;
          const clean = target.replace(/\[\/?(?:red|orange|green|blue|purple)\]/g, "");
          if (en > s) ta.setRangeText(clean, s, en, "select"); else ta.value = clean;
          ta.focus();
          return;
        }
        applyColor(ta, b.dataset.color);
      };
    });
    ta.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const value = ta.value;
      const start = value.lastIndexOf("\n", ta.selectionStart - 1) + 1;
      const line = value.slice(start, ta.selectionStart);
      const bullet = line.match(/^(\s*)([•\-*·])\s+(.*)$/);
      const numbered = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
      if (!bullet && !numbered) return;
      e.preventDefault();
      const body = bullet ? bullet[3] : numbered[3];
      if (!body.trim()) {
        ta.setRangeText("", start, ta.selectionStart, "end");
        return;
      }
      const prefix = bullet ? bullet[1] + "• " : numbered[1] + (Number(numbered[2]) + 1) + ". ";
      ta.setRangeText("\n" + prefix, ta.selectionStart, ta.selectionEnd, "end");
    });
    box.querySelector(".cancel").onclick = (e) => { e.stopPropagation(); onCancel(); };
    box.querySelector(".save").onclick = async (e) => {
      e.stopPropagation();
      const text = ta.value.trim();
      if (!text && !allowEmpty) return;
      box.querySelector(".save").disabled = true;
      box.querySelector(".cancel").disabled = true;
      try { await onSave(text); } catch (e) {
        toast("Could not save: " + e.message, true);
        box.querySelector(".save").disabled = false;
        box.querySelector(".cancel").disabled = false;
      }
    };
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); onCancel(); }
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") box.querySelector(".save").click();
    });
    setTimeout(() => { ta.focus(); if (initial) ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
    return box;
  }

  function showNoteEditor(host, initial, placeholder, paint, onSave, allowEmpty) {
    host.innerHTML = "";
    host.classList.remove("empty");
    host.appendChild(noteEditor(onSave, paint, placeholder, initial, allowEmpty));
  }

  function fillNotes(host, notes, paint, placeholder) {
    host.innerHTML = "";
    notes.forEach((n) => {
      const entry = el(`<div class="note-entry"></div>`);
      const text = document.createElement("span");
      text.className = "note-text";
      text.innerHTML = renderNoteHtml(n.note);
      const who = (n.user || n.ts) ? el(`<span class="who"> — ${esc(shortUser(n.user))}, ${esc(fmtTs(n.ts))}</span>`) : null;
      const edit = el(`<button type="button" class="linklike">Edit</button>`);
      const remove = el(`<button type="button" class="linklike">Remove</button>`);
      edit.onclick = (e) => {
        e.stopPropagation();
        showNoteEditor(host, n.note, placeholder, paint, async (text) => {
          await updateNote(n, text);
          toast(text ? "Note saved" : "Note removed");
          paint();
        }, true);
      };
      remove.onclick = async (e) => {
        e.stopPropagation();
        remove.disabled = true;
        try { await updateNote(n, ""); toast("Note removed"); paint(); }
        catch (err) { toast("Could not remove: " + err.message, true); remove.disabled = false; }
      };
      entry.append(text);
      if (who) entry.appendChild(who);
      entry.append(edit, remove);
      host.appendChild(entry);
    });
  }

  // ───────────────────────── page 1: Ops Summary ─────────────────────────
  // True when the open pack is for today (Chicago). View-only; the sheet is not changed.
  function isTodayPack() {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date());
    const y = Number(parts.find((p) => p.type === "year").value);
    const m = Number(parts.find((p) => p.type === "month").value);
    const d = Number(parts.find((p) => p.type === "day").value);
    return reportDateUtc().getTime() === Date.UTC(y, m - 1, d);
  }
  // Groups Ops Summary rows by company inside each timeframe, so rows do not alternate
  // between companies. Within a company, the sheet's own order is kept.
  function companyRowsForView(rows) {
    const rank = { SOLEFORGE: 0, SOLEMATE: 1, TOE_FILLER: 2, Unassigned: 3, ALL: 99 };
    const factoryRank = (f) => {
      const k = String(f || "").trim();
      return Object.prototype.hasOwnProperty.call(rank, k) ? rank[k] : 98;
    };
    const tfFirst = new Map();
    rows.forEach((r, i) => { if (!tfFirst.has(r.timeframe)) tfFirst.set(r.timeframe, i); });
    return rows
      .map((r, i) => ({ r, i }))
      .sort((a, b) =>
        (tfFirst.get(a.r.timeframe) - tfFirst.get(b.r.timeframe))
        || (factoryRank(a.r.factory) - factoryRank(b.r.factory))
        || String(a.r.factory).trim().localeCompare(String(b.r.factory).trim())
        || (a.i - b.i))
      .map((x) => x.r);
  }
  function renderSummary() {
    const host = $("page-summary"); host.innerHTML = "";
    if (!state.summary.length) { host.appendChild(el(`<div class="empty">No Ops Summary tab in this Sheet.</div>`)); return; }
    const cols = state.summaryCols.filter((c) => !isNoteHeader(c));
    host.appendChild(el(`<div class="page-head"><h2>${esc(findTab("Ops Summary"))}</h2><span class="legend">Click a Notes cell to add a note. Edit or Remove changes it.</span></div>`));
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = el(`<table class="grid"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}<th>Notes</th></tr></thead><tbody></tbody></table>`);
    const tb = table.querySelector("tbody");
    let lastFactory = null;
    const viewRows = isTodayPack() ? companyRowsForView(state.summary) : state.summary;
    viewRows.forEach((r) => {
      const tr = summaryRowTr(r, cols);
      if (r.factory !== lastFactory && lastFactory !== null) tr.classList.add("factory-start");
      lastFactory = r.factory;
      tb.appendChild(tr);
    });
    wrap.appendChild(table); host.appendChild(wrap);
    if (state.page === "pulse") renderPulse();
  }

  // One Ops Summary row: value cell drills into orders / insoles / tickets,
  // the Notes cell writes to that row on the Ops Summary tab. Shared by the
  // Ops Summary page and The 15-Minute Pulse so both behave the same.
  function summaryRowTr(r, cols) {
    const tr = document.createElement("tr");
    cols.forEach((c) => {
      const td = document.createElement("td"); const v = r[c];
      if (c === "value" && num(v) !== null) {
        td.className = "num"; td.textContent = v;
        // Customer Support rows are whatever this night's Sheet wrote, in
        // that order. A completed count of 0 stays. Blank outbound TTFR
        // rows are not added back.
        const drillKind = pylonDrillKind(r.metric);
        if (drillKind && state.hasPylon) {
          td.classList.add("drill");
          td.title = "Show the tickets behind this number";
          td.onclick = () => openPylonDrawer(r, pylonTicketsFor(r, drillKind), drillKind);
        }
        const list = drillKind ? [] : ordersForMetric(r);
        const insoles = list.length ? [] : (drillKind ? [] : insolesForMetric(r));
        if (list.length && num(v) !== 0) {
          td.classList.add("drill");
          td.title = "Show the orders behind this number";
          td.onclick = () => openSummaryDrawer(r, list, "order");
        } else if (insoles.length && num(v) !== 0) {
          td.classList.add("drill");
          td.title = `Show the ${insoles.length} insole${insoles.length === 1 ? "" : "s"} behind this number`;
          td.onclick = () => openSummaryDrawer(r, insoles, "insole");
        }
      }
      else { td.textContent = v; if (c === "metric") td.className = "text"; }
      tr.appendChild(td);
    });
    const noteTd = document.createElement("td"); noteTd.className = "notecell";
    const placeholder = `Why is ${r.metric} at ${r.value}?`;
    const paint = () => { fillNotes(noteTd, notesForMetric(r), paint, placeholder); noteTd.classList.toggle("empty", !notesForMetric(r).length); };
    paint();
    noteTd.onclick = (e) => {
      if (e.target.closest(".note-editor, .linklike, .note-entry")) return;
      showNoteEditor(noteTd, "", placeholder, paint, async (text) => {
        await addRowNote(findTab("Ops Summary"), state.summaryCols, r, text);
        toast("Note saved"); paint();
      }, false);
    };
    tr.appendChild(noteTd);
    return tr;
  }

  // ───────────────────────── The 15-Minute Pulse ─────────────────────────
  // Same rows and columns as the nightly reports, Last 2d only, full width.
  // Compliance sits in its division. Customer Support holds the Pylon rows
  // and the manual external holds (day 1, and 10 days or more). Post-print QA
  // stays with Printing. A bad number is red text. The row stays unshaded.
  // Every number and note is the same row the other tabs show.
  const PULSE_SCORE_METRICS = [
    "Design Compliance %", "Printing Compliance %", "Production Compliance %", "Shipping Compliance %",
    "Overall TAT P99 (BD)", "Customer Reject (Remake) %", "Overall Reject Rate",
  ];
  const PULSE_CS_METRICS = [
    "Pylon Ticket Volume",
    "Pylon BH TTFR P99 — Inbound (min)",
    "Pylon Ticket Volume — Outbound",
    "Pylon Waiting on SF/Eng — Completed (count)",
    "Pylon BH TTR P90 — Waiting on SF/Eng (BH hrs)",
    "Pylon Ticket Volume — Inbound — Clinical",
    "Pylon Ticket Volume — Inbound — Intelligence",
    "Pylon Ticket Volume — Inbound — Marketplace",
    "Pylon Ticket Volume — Inbound — Consumer",
    "Pylon Ticket Volume — Inbound — Untagged",
  ];
  const PULSE_FACTORIES = ["SOLEFORGE", "SOLEMATE", "ALL"];
  const PULSE_DIVISIONS = ["Design", "Printing", "Production", "Shipping"];
  const PULSE_STATION_ICON = {
    Design: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25z"/><path d="M20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>`,
    Printing: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M3 3h18v13H3V3zm3 3h12v7H6V6z"/><path d="M1.2 16h21.6v3.2H1.2zM9.2 6h5.6v2.6H9.2zM11.2 8.6h1.6v2H11.2zM8.2 11.2h7.6v1.8H8.2z"/></svg>`,
    Production: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M3 21V9h13v12H3zm2.2-.8v-3.4h2.8v3.4H5.2zM5.6 11.2h2.4v2.3H5.6zm4.2 0h2.4v2.3H9.8z"/><path d="M13.2 9V3.2h3.4V9z"/></svg>`,
    Shipping: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M20 8h-3V4H3a2 2 0 0 0-2 2v11h2.2a2.8 2.8 0 0 1 5.6 0h6.4a2.8 2.8 0 0 1 5.6 0H23v-5l-3-4zM6 18.4a1.6 1.6 0 1 1 0-3.2 1.6 1.6 0 0 1 0 3.2zm12 0a1.6 1.6 0 1 1 0-3.2 1.6 1.6 0 0 1 0 3.2z"/></svg>`,
    "Customer Support": `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1a9 9 0 0 0-9 9v7a3 3 0 0 0 3 3h3v-8H5v-2a7 7 0 0 1 14 0v2h-4v8h4v1h-7v2h6a3 3 0 0 0 3-3V10a9 9 0 0 0-9-9z"/></svg>`,
  };
  function pulseStationHead(name) {
    const icon = PULSE_STATION_ICON[name] || "";
    return el(`<h3 class="pulse-station"><span class="pulse-station-icon">${icon}</span><span>${esc(name)}</span></h3>`);
  }
  const PULSE_KEY_ACCOUNTS = [
    ["Hanger", "hanger"], ["Kempf", "union"], ["Formotion", "formotion"], ["Elizur", "elizur"],
    ["Horizon", "horizon"], ["Upperline", "upperline"], ["Curalta", "curalta"],
  ];
  const PULSE_KEY_DAYS = 4;
  const PULSE_HOLD_DAY = 1;
  const PULSE_HOLD_AGED = 10;
  const PULSE_TF_ORDER = ["Last 2d", "Last 2bd", "Last 7d", "Last 14d", "Last 30d", "All Time"];

  function pulseNorm(s) { return String(s || "").replace(/\u2014/g, "-").replace(/\s+/g, " ").trim().toLowerCase(); }
  function pulseMetricIndex(list, metric) {
    const m = pulseNorm(metric);
    return list.findIndex((x) => pulseNorm(x) === m);
  }
  // Which division owns a station. Post-print QA sits in Production on the
  // Sheet but the printing team works it, same rule as the Weekly Business Review.
  function pulseDivision(group, status) {
    const st = String(status || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
    const g = String(group || "").trim();
    // Post-print QA is a Production status on the Sheet. The printing team owns it.
    if (/POST_PRINT/.test(st)) return "Printing";
    if (PULSE_DIVISIONS.includes(g)) return g;
    if (/PRINTING|GRINDING|MANUFACTURING/.test(st)) return "Printing";
    if (/GLUING|FINISHING|QUALITY_CONTROL|ADDON|MATCHING/.test(st)) return "Production";
    if (/SHIPPING|AWAITING_SHIPMENT/.test(st)) return "Shipping";
    if (/DRAFT|DESIGN|VALIDATION/.test(st)) return "Design";
    return "";
  }
  function pulseScoreTimeframes() {
    const seen = new Set();
    state.summary.forEach((r) => {
      if (pulseMetricIndex(PULSE_SCORE_METRICS, r.metric) < 0) return;
      if (PULSE_FACTORIES.includes(String(r.factory || "").trim())) seen.add(String(r.timeframe || "").trim());
    });
    const order = (t) => { const i = PULSE_TF_ORDER.indexOf(t); return i < 0 ? 50 : i; };
    return Array.from(seen).filter(Boolean).sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  }
  function pulseScoreRows(tf) {
    const rows = state.summary.filter((r) =>
      String(r.timeframe || "").trim() === tf
      && PULSE_FACTORIES.includes(String(r.factory || "").trim())
      && pulseMetricIndex(PULSE_SCORE_METRICS, r.metric) >= 0);
    const fRank = (f) => PULSE_FACTORIES.indexOf(String(f || "").trim());
    return rows.sort((a, b) =>
      pulseMetricIndex(PULSE_SCORE_METRICS, a.metric) - pulseMetricIndex(PULSE_SCORE_METRICS, b.metric)
      || fRank(a.factory) - fRank(b.factory));
  }
  // Customer Support only. The rest of the Pulse stays Last 2d.
  // Pylon's one-day row is "Yesterday (M_D)", not Last 2bd.
  function pulseIsYesterday(tf) {
    return /^yesterday\b/i.test(String(tf || "").trim());
  }
  function pulseCsRows() {
    const out = [];
    PULSE_CS_METRICS.forEach((metric) => {
      const pick = state.summary.find((r) => pulseNorm(r.metric) === pulseNorm(metric) && pulseIsYesterday(r.timeframe));
      if (pick) out.push(pick);
    });
    return out;
  }
  function pulseDelinquencyRows(division) {
    return state.delinquency.filter((r) => {
      const f = String(r.factory || "").trim();
      if (f !== "SOLEFORGE" && f !== "SOLEMATE") return false;
      if (pulseDivision(r.station_group, r.status) !== division) return false;
      return (num(r.customer_overdue) || 0) > 0 || (num(r["Step overdue"]) || 0) > 0;
    }).sort((a, b) => String(a.factory).localeCompare(String(b.factory)) || (a._row || 0) - (b._row || 0));
  }
  // Key-account orders at day 4+ from the company TAT tabs, placed in the
  // division that holds them right now.
  function pulseKeyAccountOrders() {
    const wbIndex = workbenchIndex();
    const out = [];
    PULSE_KEY_ACCOUNTS.forEach(([company, key]) => {
      const rows = state[key] || [];
      const cols = state[key + "Cols"] || [];
      if (!rows.length || !cols.length) return;
      const dayCol = tatDayColumn(cols, rows);
      if (!dayCol) return;
      rows.forEach((r) => {
        const days = tatDayValue(r[dayCol]);
        if (days == null || days < PULSE_KEY_DAYS) return;
        const station = holdField(r, /^station$/i) || holdField(r, /^(sub_status|current_status|status)$/i);
        const group = holdField(r, /^station_group$/i);
        const division = pulseDivision(group, station);
        const po = rowPo(r);
        out.push({
          company, days, division, station, po,
          factory: holdField(r, /^factory$/i),
          patient: holdField(r, /^patient(_name)?$/i),
          rushed: isTrue(holdField(r, /^is_rushed$/i)),
          onHold: isTrue(holdField(r, /^is_on_hold$/i)) || (po ? orderOnExternalHold(r, po) : false),
          workbench: po ? holdWorkbench(r, po, wbIndex) : "",
          row: r,
        });
      });
    });
    return out.sort((a, b) => b.days - a.days || a.company.localeCompare(b.company));
  }
  // Manual holds only: the ones placed today (exactly 1 day) and the ones
  // that have reached 10 days. Auth flips stay on the On Hold tab.
  function pulseHoldRows() {
    const dayCol = state.holdCols.find((c) => /^days on hold$/i.test(c)) || state.holdCols.find((c) => /days.*hold/i.test(c));
    if (!dayCol) return { rows: [], dayCol: "" };
    const rows = state.holds.filter((r) => {
      if (!isManualHold(r)) return false;
      const d = num(r[dayCol]);
      return d === PULSE_HOLD_DAY || (d != null && d >= PULSE_HOLD_AGED);
    }).sort((a, b) => (num(a[dayCol]) || 0) - (num(b[dayCol]) || 0));
    rows.forEach((r) => { r._pulseDivision = pulseDivision("", holdField(r, /^held from$/i)); });
    return { rows, dayCol };
  }
  function pulseWorkbenchLink(po, wb) {
    if (!po) return "";
    return wb ? `<a class="po-link" href="${CFG.WORKBENCH_BASE}/${encodeURIComponent(wb)}" target="_blank" rel="noopener" title="Open the workbench for ${esc(po)}">${esc(po)}</a>` : `<b>${esc(po)}</b>`;
  }
  function pulseRowsFor(metric, tf) {
    const rows = state.summary.filter((r) =>
      pulseNorm(r.metric) === pulseNorm(metric)
      && String(r.timeframe || "").trim() === tf
      && (String(r.factory || "").trim() === "SOLEFORGE" || String(r.factory || "").trim() === "SOLEMATE"));
    const rank = (f) => PULSE_FACTORIES.indexOf(String(f || "").trim());
    return rows.sort((a, b) => rank(a.factory) - rank(b.factory));
  }
  const PULSE_TF = "Last 2d";
  function pulseValueIsBad(r) {
    const n = num(r.value);
    if (n == null) return false;
    const m = String(r.metric || "");
    if (/Compliance %/.test(m)) return n < 95;
    if (/Reject/.test(m)) return n > 0;
    if (/TAT P99/.test(m)) return n > 5;
    return false;
  }
  function pulseSummaryTable(rows) {
    let cols = state.summaryCols.filter((c) => !isNoteHeader(c));
    const factories = rows.map((r) => String(r.factory || "").trim());
    if (factories.length && factories.every((f) => f === "ALL")) cols = cols.filter((c) => c !== "factory");
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = el(`<table class="grid"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}<th>Notes</th></tr></thead><tbody></tbody></table>`);
    const tb = table.querySelector("tbody");
    rows.forEach((r) => {
      const tr = summaryRowTr(r, cols);
      if (pulseValueIsBad(r)) {
        const td = tr.querySelector("td.num");
        if (td) td.classList.add("pulse-text-bad");
      }
      tb.appendChild(tr);
    });
    wrap.appendChild(table);
    return wrap;
  }
  function pulseDelinqTable(rows) {
    const hiddenCols = new Set(["completed_yesterday", "completed_2_days_ago", "rejected_yesterday", "rejected_2_days_ago"]);
    const cols = state.delinquencyCols.filter((c) => !isNoteHeader(c) && !hiddenCols.has(c));
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = el(`<table class="grid"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}<th>Notes</th></tr></thead><tbody></tbody></table>`);
    const tb = table.querySelector("tbody");
    let lastFactory = null;
    rows.forEach((r) => {
      const tr = document.createElement("tr");
      if (lastFactory !== null && r.factory !== lastFactory) tr.classList.add("factory-start");
      lastFactory = r.factory;
      cols.forEach((c) => {
        const td = document.createElement("td"); const v = r[c]; const n = num(v);
        const isCount = (WIP_FILTERS[c] || EVENT_COLS.has(c)) && n !== null;
        if (isCount) {
          td.className = "num"; td.textContent = n;
          if (n === 0) td.classList.add("zero");
          else {
            if (c === "customer_overdue" || c === "Step overdue") td.classList.add("pulse-text-bad");
            if (state.hasDetail) {
              td.classList.add("clickable");
              td.title = `Show the ${n} PO(s) behind ${COL_LABELS[c] || c}`;
              const noted = poNotesInCell(r, c).length;
              if (noted) td.appendChild(el(`<span class="badge" title="${noted} note(s)">${noted}</span>`));
              td.onclick = () => openDrawer(r, c);
            }
          }
        } else { td.textContent = v == null ? "" : v; }
        tr.appendChild(td);
      });
      const noteTd = document.createElement("td"); noteTd.className = "notecell";
      const placeholder = `Note for ${r.factory} · ${r.status}`;
      const paint = () => { fillNotes(noteTd, notesForStation(r), paint, placeholder); noteTd.classList.toggle("empty", !notesForStation(r).length); };
      paint();
      noteTd.onclick = (e) => {
        if (e.target.closest(".note-editor, .linklike, .note-entry")) return;
        showNoteEditor(noteTd, "", placeholder, paint, async (text) => {
          await addRowNote(findTab("Delinquency by Station"), state.delinquencyCols, r, text);
          toast("Note saved"); paint();
        }, false);
      };
      tr.appendChild(noteTd);
      tb.appendChild(tr);
    });
    wrap.appendChild(table);
    return wrap;
  }
  // Same column set across Hanger, Kempf, and the rest is one table.
  // The account name is a column, not a new heading and a repeated header.
  function pulseKeyTables(division) {
    const groups = new Map();
    PULSE_KEY_ACCOUNTS.forEach(([company, key]) => {
      const cols = state[key + "Cols"] || [];
      const all = state[key] || [];
      if (!cols.length || !all.length) return;
      const dayCol = tatDayColumn(cols, all);
      if (!dayCol) return;
      const sig = cols.join("\0");
      all.forEach((r) => {
        const days = tatDayValue(r[dayCol]);
        if (days == null || days < PULSE_KEY_DAYS) return;
        const station = holdField(r, /^station$/i) || holdField(r, /^(sub_status|current_status|status)$/i);
        const group = holdField(r, /^station_group$/i);
        if (pulseDivision(group, station) !== division) return;
        if (!groups.has(sig)) groups.set(sig, { cols, dayCol, rows: [] });
        groups.get(sig).rows.push({ company, row: r, days });
      });
    });
    const wbIndex = workbenchIndex();
    return [...groups.values()].map((g) => {
      g.rows.sort((a, b) => b.days - a.days || a.company.localeCompare(b.company));
      const accountHeader = g.cols.some((c) => /^company$/i.test(String(c).trim())) ? "Account" : "Company";
      const headers = [accountHeader].concat(g.cols);
      const poCols = g.cols.filter(isPoCol);
      const copiedRows = g.rows.map((item) => [item.company].concat(g.cols.map((c) => {
        const text = item.row[c] == null ? "" : String(item.row[c]);
        return text && isPoCol(c) && orderOnExternalHold(item.row, text) ? text + " · External hold" : text;
      })));
      const pos = [];
      g.rows.forEach((item) => {
        poCols.forEach((c) => {
          const text = item.row[c] == null ? "" : String(item.row[c]).trim();
          if (text) pos.push(text);
        });
      });
      const wrap = el(`<div class="grid-wrap"></div>`);
      const bar = el(`<div class="pulse-copybar"></div>`);
      bar.appendChild(copyButton("Table", "Copy this table", () => copyTable(headers, copiedRows)));
      if (pos.length) bar.appendChild(copyButton("POs", "Copy the PO numbers", () => copyIdList(pos, "PO", "POs")));
      wrap.appendChild(bar);
      const table = document.createElement("table");
      table.className = "grid";
      const hr = document.createElement("tr");
      [accountHeader].concat(g.cols).forEach((c) => {
        const th = document.createElement("th");
        th.textContent = c;
        hr.appendChild(th);
      });
      const thead = document.createElement("thead");
      thead.appendChild(hr);
      const tb = document.createElement("tbody");
      let lastAccount = null;
      g.rows.forEach((item) => {
        const tr = document.createElement("tr");
        if (lastAccount !== null && item.company !== lastAccount) tr.classList.add("factory-start");
        lastAccount = item.company;
        const accountTd = document.createElement("td");
        accountTd.textContent = item.company;
        accountTd.className = "text";
        tr.appendChild(accountTd);
        g.cols.forEach((c) => {
          const td = document.createElement("td");
          const text = item.row[c] == null ? "" : String(item.row[c]);
          if (c === g.dayCol) {
            td.className = "num pulse-text-bad";
            td.textContent = text;
          } else if (text && isPoCol(c)) {
            const wb = holdWorkbench(item.row, text, wbIndex);
            if (wb) td.innerHTML = pulseWorkbenchLink(text, wb);
            else td.textContent = text;
            if (orderOnExternalHold(item.row, text)) td.appendChild(el(`<span class="hold-tag">External hold</span>`));
          } else td.textContent = text;
          tr.appendChild(td);
        });
        tb.appendChild(tr);
      });
      table.append(thead, tb);
      wrap.appendChild(table);
      return wrap;
    });
  }
  const PULSE_TTFR = "Pylon BH TTFR P99 — Inbound (min)";
  function pulseTtfrRows() {
    const mine = state.summary.filter((r) => pulseNorm(r.metric) === pulseNorm(PULSE_TTFR) && pulseIsYesterday(r.timeframe));
    const rows = mine;
    const facilities = rows.filter((r) => {
      const f = String(r.factory || "").trim();
      return f === "SOLEFORGE" || f === "SOLEMATE";
    });
    if (facilities.length) return facilities.sort((a, b) => (a.factory === "SOLEMATE") - (b.factory === "SOLEMATE"));
    const all = rows.find((r) => String(r.factory || "").trim() === "ALL") || rows[0];
    return all ? [all] : [];
  }
  function pulseBandTone(metric, value) {
    const n = num(value);
    if (n == null) return "";
    const m = pulseNorm(metric);
    if (m === pulseNorm(PULSE_TTFR)) return n < 2 ? "good" : "bad";
    if (m === pulseNorm("Customer Reject (Remake) %")) return n < 2 ? "good" : "bad";
    if (m === pulseNorm("Overall Reject Rate")) return n <= 5 ? "good" : "bad";
    return "";
  }
  function pulseBandLabel(metric) {
    const m = pulseNorm(metric);
    if (m === pulseNorm("Overall TAT P99 (BD)")) return "TAT P99";
    if (m === pulseNorm("Customer Reject (Remake) %")) return "Customer remake";
    if (m === pulseNorm("Overall Reject Rate")) return "Reject rate";
    if (m === pulseNorm(PULSE_TTFR)) return "Inbound TTFR P99";
    return metric;
  }
  function pulseBandUnit(metric) {
    if (/TAT P99/.test(metric)) return "BD";
    if (pulseNorm(metric) === pulseNorm(PULSE_TTFR)) return "min";
    return "";
  }
  function pulseOpenSummary(r) {
    const drillKind = pylonDrillKind(r.metric);
    if (drillKind && state.hasPylon) {
      openPylonDrawer(r, pylonTicketsFor(r, drillKind), drillKind);
      return true;
    }
    if (num(r.value) === 0) return false;
    const list = ordersForMetric(r);
    if (list.length) { openSummaryDrawer(r, list, "order"); return true; }
    const insoles = insolesForMetric(r);
    if (insoles.length) { openSummaryDrawer(r, insoles, "insole"); return true; }
    return false;
  }
  function pulseStat(r, hero) {
    const stat = el(`<div class="pulse-stat${hero ? " hero" : ""}"></div>`);
    const tone = r ? pulseBandTone(r.metric, r.value) : "";
    const unit = r ? pulseBandUnit(r.metric) : "";
    let shown = "—";
    if (r) {
      shown = String(r.value == null ? "" : r.value).trim() || "—";
      if (shown !== "—" && !shown.includes("%") && (/%/.test(r.metric) || pulseNorm(r.metric) === pulseNorm("Overall Reject Rate"))) shown += "%";
    }
    const value = el(`<div class="pulse-stat-value${tone ? " is-" + tone : ""}">${esc(shown)}${unit ? `<span>${esc(unit)}</span>` : ""}</div>`);
    if (r && pulseOpenSummary) {
      const drillKind = pylonDrillKind(r.metric);
      const can = (drillKind && state.hasPylon) || (num(r.value) !== 0 && (ordersForMetric(r).length || insolesForMetric(r).length));
      if (can) {
        value.classList.add("is-link");
        value.title = "Open what is behind this number";
        value.onclick = () => pulseOpenSummary(r);
      }
    }
    stat.appendChild(value);
    stat.appendChild(el(`<div class="pulse-stat-label">${esc(r ? pulseBandLabel(r.metric) : "")}</div>`));
    if (r) {
      const note = el(`<div class="pulse-banner-note"></div>`);
      const placeholder = `Why is ${r.metric} at ${r.value}?`;
      const paint = () => {
        fillNotes(note, notesForMetric(r), paint, placeholder);
        const btn = el(`<button type="button" class="linklike">${notesForMetric(r).length ? "Note" : "Note"}</button>`);
        btn.onclick = (e) => {
          e.stopPropagation();
          showNoteEditor(note, "", placeholder, paint, async (text) => {
            await addRowNote(findTab("Ops Summary"), state.summaryCols, r, text);
            toast("Note saved");
            paint();
          }, false);
        };
        note.appendChild(btn);
      };
      paint();
      stat.appendChild(note);
    }
    return stat;
  }
  function pulseBanner() {
    const metrics = ["Overall TAT P99 (BD)", "Customer Reject (Remake) %", "Overall Reject Rate"];
    const band = el(`<div class="pulse-banner"></div>`);
    ["SOLEFORGE", "SOLEMATE"].forEach((factory) => {
      const card = el(`<article class="pulse-banner-card"></article>`);
      card.appendChild(el(`<h3>${esc(factory)}</h3>`));
      metrics.forEach((metric) => {
        const row = pulseRowsFor(metric, PULSE_TF).find((r) => String(r.factory).trim() === factory) || null;
        card.appendChild(pulseStat(row, false));
        if (!row) card.lastChild.querySelector(".pulse-stat-label").textContent = pulseBandLabel(metric);
      });
      band.appendChild(card);
    });
    const support = el(`<article class="pulse-banner-card support"></article>`);
    support.appendChild(el(`<h3>Customer Support</h3>`));
    const ttfr = pulseTtfrRows()[0] || null;
    support.appendChild(pulseStat(ttfr, true));
    if (!ttfr) support.lastChild.querySelector(".pulse-stat-label").textContent = "Inbound TTFR P99";
    band.appendChild(support);
    return band;
  }
  function pulseHoldTable(rows, dayCol) {
    const cols = state.holdCols.filter((c) => !isNoteHeader(c));
    const wbIndex = workbenchIndex();
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = el(`<table class="grid"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}<th>Notes</th></tr></thead><tbody></tbody></table>`);
    const tb = table.querySelector("tbody");
    rows.forEach((r) => {
      const tr = document.createElement("tr");
      cols.forEach((c) => {
        const td = document.createElement("td");
        const text = r[c] == null ? "" : String(r[c]);
        if (isPoCol(c)) td.innerHTML = pulseWorkbenchLink(text, holdWorkbench(r, text, wbIndex));
        else {
          td.textContent = text;
          if (c === dayCol) {
            td.className = "num";
            if ((num(text) || 0) >= PULSE_HOLD_AGED) td.classList.add("pulse-text-bad");
          }
          if (c === "Hold Reason") td.className = "text";
        }
        tr.appendChild(td);
      });
      const noteTd = document.createElement("td"); noteTd.className = "notecell";
      const placeholder = `Note for ${rowPo(r)}`;
      const paint = () => { fillNotes(noteTd, notesForHold(r), paint, placeholder); noteTd.classList.toggle("empty", !notesForHold(r).length); };
      paint();
      noteTd.onclick = (e) => {
        if (e.target.closest(".note-editor, .linklike, .note-entry")) return;
        showNoteEditor(noteTd, "", placeholder, paint, async (text) => {
          await addRowNote(findTab("On Hold External Detail"), state.holdCols, r, text);
          toast("Note saved"); paint();
        }, false);
      };
      tr.appendChild(noteTd);
      tb.appendChild(tr);
    });
    wrap.appendChild(table);
    return wrap;
  }

  function renderPulse() {
    const host = $("page-pulse"); if (!host) return;
    host.innerHTML = "";
    if (!state.summary.length && !state.delinquency.length) {
      host.appendChild(el(`<div class="empty">No Ops Summary or Delinquency by Station tab in this Sheet.</div>`));
      return;
    }
    host.appendChild(el(`<div class="page-head"><h2>The 15-Minute Pulse</h2><span class="legend">Last 2 days. Click a number to open the orders or tickets.</span></div>`));

    host.appendChild(pulseBanner());

    const keyOrders = pulseKeyAccountOrders();
    PULSE_DIVISIONS.forEach((division) => {
      const sec = el(`<section class="pulse-section"></section>`);
      sec.appendChild(pulseStationHead(division));
      if (division === "Printing") sec.appendChild(el(`<div class="pulse-kicker">Post-print QA is included here.</div>`));
      const comp = pulseRowsFor(division + " Compliance %", PULSE_TF);
      if (comp.length) sec.appendChild(pulseSummaryTable(comp));
      const overdue = state.delinquency.length ? pulseDelinquencyRows(division) : [];
      if (overdue.length) {
        sec.appendChild(el(`<div class="pulse-label">Delinquency by Station</div>`));
        sec.appendChild(pulseDelinqTable(overdue));
      }
      const mine = pulseKeyTables(division);
      if (!comp.length && !overdue.length && !mine.length && !keyOrders.some((o) => o.division === division)) {
        sec.appendChild(el(`<p class="pulse-empty">Nothing overdue, and no key-account order at day ${PULSE_KEY_DAYS} or more.</p>`));
      }
      if (mine.length) {
        sec.appendChild(el(`<div class="pulse-label">Key accounts · day ${PULSE_KEY_DAYS} or more</div>`));
        mine.forEach((node) => sec.appendChild(node));
      }
      host.appendChild(sec);
    });

    const cs = el(`<section class="pulse-section"></section>`);
    cs.appendChild(pulseStationHead("Customer Support"));
    const csRows = pulseCsRows();
    if (csRows.length) cs.appendChild(pulseSummaryTable(csRows));
    else cs.appendChild(el(`<p class="pulse-empty">No Yesterday Pylon rows on this night's Ops Summary.</p>`));
    const holds = pulseHoldRows();
    cs.appendChild(el(`<div class="pulse-label">On Hold External · manual · day 1, and 10 days or more</div>`));
    if (!state.holdCols.length) cs.appendChild(el(`<p class="pulse-empty">No On Hold External Detail tab in this Sheet.</p>`));
    else if (!holds.rows.length) cs.appendChild(el(`<p class="pulse-empty">No manual hold on day 1 or at 10 days or more.</p>`));
    else cs.appendChild(pulseHoldTable(holds.rows, holds.dayCol));
    host.appendChild(cs);
  }

  // ───────────────────────── page 2: Delinquency by Station ─────────────────────────
  function detailFor(row, col) {
    if (WIP_FILTERS[col]) {
      const k = stationKey(row);
      return state.detail.filter((d) => d.bucket_kind === "wip" && stationKey(d) === k && WIP_FILTERS[col](d));
    }
    if (EVENT_COLS.has(col)) {
      const base = baseStatus(row);
      return state.detail.filter((d) => d.bucket_kind === col && d.factory === row.factory && d.status === base);
    }
    return [];
  }

  function renderDelinquency() {
    const host = $("page-delinquency"); host.innerHTML = "";
    if (!state.delinquency.length) { host.appendChild(el(`<div class="empty">No Delinquency by Station tab in this Sheet.</div>`)); return; }
    const hiddenCols = new Set(["completed_yesterday", "completed_2_days_ago", "rejected_yesterday", "rejected_2_days_ago"]);
    const cols = state.delinquencyCols.filter((c) => !isNoteHeader(c) && !hiddenCols.has(c));
    const legend = state.hasDetail ? "Click any number to see the POs behind it." : "This Sheet has no Delinquency Detail tab, so numbers cannot be opened.";
    host.appendChild(el(`<div class="page-head"><h2>${esc(findTab("Delinquency by Station"))}</h2><span class="legend">${legend}</span></div>`));
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = el(`<table class="grid"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}<th>Notes</th></tr></thead><tbody></tbody></table>`);
    const tb = table.querySelector("tbody");
    let lastFactory = null;
    state.delinquency.forEach((r) => {
      const tr = document.createElement("tr");
      if (r.factory !== lastFactory && lastFactory !== null) tr.classList.add("factory-start");
      lastFactory = r.factory;
      cols.forEach((c) => {
        const td = document.createElement("td"); const v = r[c]; const n = num(v);
        const isCount = (WIP_FILTERS[c] || EVENT_COLS.has(c)) && n !== null;
        if (isCount) {
          td.className = "num"; td.textContent = n;
          if (n === 0) td.classList.add("zero");
          else if (state.hasDetail) {
            td.classList.add("clickable"); td.title = `Show the ${n} PO(s) behind ${COL_LABELS[c] || c}`;
            const noted = poNotesInCell(r, c).length;
            if (noted) td.appendChild(el(`<span class="badge" title="${noted} note(s)">${noted}</span>`));
            td.onclick = () => openDrawer(r, c);
          }
        } else { td.textContent = v; }
        tr.appendChild(td);
      });
      const noteTd = document.createElement("td"); noteTd.className = "notecell";
      const placeholder = `Note for ${r.factory} · ${r.status}`;
      const paint = () => { fillNotes(noteTd, notesForStation(r), paint, placeholder); noteTd.classList.toggle("empty", !notesForStation(r).length); };
      paint();
      noteTd.onclick = (e) => {
        if (e.target.closest(".note-editor, .linklike, .note-entry")) return;
        showNoteEditor(noteTd, "", placeholder, paint, async (text) => {
          await addRowNote(findTab("Delinquency by Station"), state.delinquencyCols, r, text);
          toast("Note saved"); paint();
        }, false);
      };
      tr.appendChild(noteTd);
      tb.appendChild(tr);
    });
    wrap.appendChild(table); host.appendChild(wrap);
    if (state.page === "pulse") renderPulse();
  }

  // ───────────────────────── drawer (PO list) ─────────────────────────
  function openDrawer(row, col) {
    clearDrawerCopy();
    const list = detailFor(row, col);
    const gridN = num(row[col]);
    $("drawer-title").textContent = `${row.factory} · ${row.station_group} · ${row.status}`;
    const drift = gridN !== null && gridN !== list.length ? ` (grid shows ${gridN}; the detail list was captured a moment apart)` : "";
    $("drawer-sub").textContent = `${COL_LABELS[col] || col}: ${list.length} PO${list.length === 1 ? "" : "s"}${drift}`;
    const body = $("drawer-body"); body.innerHTML = "";

    // Row-level note
    const stationBox = el(`<div class="po-card"><div class="section-title" style="margin-top:0">Note on this row</div><div class="po-notes"></div><div class="po-actions"></div></div>`);
    const paintStation = () => {
      const notesEl = stationBox.querySelector(".po-notes");
      const ns = notesForStation(row);
      const placeholder = `What is going on in ${row.status}?`;
      if (ns.length) fillNotes(notesEl, ns, () => { paintStation(); renderDelinquency(); }, placeholder);
      else notesEl.innerHTML = `<span class="muted">No note yet.</span>`;
      const act = stationBox.querySelector(".po-actions"); act.innerHTML = "";
      const b = el(`<button type="button" class="linklike">Add note</button>`);
      b.onclick = () => {
        showNoteEditor(act, "", placeholder, paintStation, async (text) => {
          await addRowNote(findTab("Delinquency by Station"), state.delinquencyCols, row, text);
          toast("Note saved"); paintStation(); renderDelinquency();
        }, false);
      };
      act.appendChild(b);
    };
    paintStation();
    body.appendChild(stationBox);

    body.appendChild(el(`<div class="section-title">Orders</div>`));
    if (!list.length) body.appendChild(el(`<div class="empty">No matching rows in Delinquency Detail.</div>`));

    list.sort((a, b) => (num(b.days_past_step_due) || -999) - (num(a.days_past_step_due) || -999));
    list.forEach((d) => {
      const card = el(`<div class="po-card"></div>`);
      const wbUrl = d.workbench_id ? `${CFG.WORKBENCH_BASE}/${encodeURIComponent(d.workbench_id)}` : "";
      const pills = [];
      if (isTrue(d.customer_overdue)) pills.push(`<span class="pill co">customer overdue</span>`);
      if (d.classification === "OVERDUE") pills.push(`<span class="pill overdue">step overdue ${esc(d.days_past_step_due)}d</span>`);
      else if (d.classification === "DUE_TODAY") pills.push(`<span class="pill">due today</span>`);
      else if (d.classification) pills.push(`<span class="pill">${esc(String(d.classification).toLowerCase().replace(/_/g, " "))}</span>`);
      if (d.rework_category) pills.push(`<span class="pill rework">${esc(d.rework_category)}</span>`);
      if (d.event_date) pills.push(`<span class="pill">${esc(d.event_date)}</span>`);
      const poHtml = wbUrl ? `<a href="${wbUrl}" target="_blank" rel="noopener">${esc(d.po_number)}</a>` : `<b>${esc(d.po_number)}</b>`;
      const meta = [];
      if (d.company_name) meta.push(`<b>${esc(d.company_name)}</b>`);
      if (d.go_live) meta.push(`go-live ${esc(d.go_live)}`);
      if (d.step_start) meta.push(`entered ${esc(d.step_start)}`);
      if (d.step_due_date) meta.push(`step due ${esc(d.step_due_date)}`);
      card.appendChild(el(`<div class="po-head">${poHtml} ${pills.join(" ")}</div>`));
      if (meta.length) card.appendChild(el(`<div class="po-meta">${meta.join(" · ")}</div>`));
      const notesDiv = el(`<div class="po-notes"></div>`); const act = el(`<div class="po-actions"></div>`);
      const paint = () => {
        const ns = notesForPo(row, d.po_number);
        const placeholder = `Why is ${d.po_number} here?`;
        if (ns.length) fillNotes(notesDiv, ns, () => { paint(); renderDelinquency(); }, placeholder);
        else notesDiv.innerHTML = "";
        card.classList.toggle("noted", ns.length > 0);
        act.innerHTML = "";
        const b = el(`<button type="button" class="linklike">${ns.length ? "Add another note" : "Add note"}</button>`);
        b.onclick = () => {
          showNoteEditor(act, "", placeholder, paint, async (text) => {
            // The note goes on the station row people read, tagged with the PO.
            await addRowNote(findTab("Delinquency by Station"), state.delinquencyCols, row, "PO " + d.po_number + ": " + text);
            toast("Note saved"); paint(); renderDelinquency();
          }, false);
        };
        act.appendChild(b);
      };
      paint();
      card.appendChild(notesDiv); card.appendChild(act);
      body.appendChild(card);
    });

    setDrawerCopy("POs", "Copy the PO numbers", list.map((d) => d.po_number), "PO", "POs");
    $("drawer").hidden = false; $("scrim").hidden = false;
  }
  function openSummaryDrawer(row, list, unit) {
    clearDrawerCopy();
    unit = unit || "order";
    const gridN = num(row.value);
    const countMetric = COUNT_METRICS.has(row.metric);
    $("drawer-title").textContent = `${row.factory} · ${row.metric}`;
    let sub = `${row.timeframe}: ${list.length} ${unit}${list.length === 1 ? "" : "s"}`;
    if (unit === "insole") sub += ` behind ${row.value}%`;
    if (countMetric && gridN !== null && gridN !== list.length) {
      sub += ` (the cell shows ${gridN})`;
    }
    $("drawer-sub").textContent = sub;
    const body = $("drawer-body"); body.innerHTML = "";

    const metricBox = el(`<div class="po-card"><div class="section-title" style="margin-top:0">Note on this number</div><div class="po-notes"></div><div class="po-actions"></div></div>`);
    const paintMetric = () => {
      const notesEl = metricBox.querySelector(".po-notes");
      const ns = notesForMetric(row);
      const placeholder = `Why is ${row.metric} at ${row.value}?`;
      if (ns.length) fillNotes(notesEl, ns, () => { paintMetric(); renderSummary(); }, placeholder);
      else notesEl.innerHTML = `<span class="muted">No note yet.</span>`;
      const act = metricBox.querySelector(".po-actions"); act.innerHTML = "";
      const b = el(`<button type="button" class="linklike">Add note</button>`);
      b.onclick = () => {
        showNoteEditor(act, "", placeholder, paintMetric, async (text) => {
          await addRowNote(findTab("Ops Summary"), state.summaryCols, row, text);
          toast("Note saved"); paintMetric(); renderSummary();
        }, false);
      };
      act.appendChild(b);
    };
    paintMetric();
    body.appendChild(metricBox);
    body.appendChild(el(`<div class="section-title">${unit === "insole" ? "Insoles" : "Orders"}</div>`));

    list.forEach((d) => {
      const card = el(`<div class="po-card"></div>`);
      const wbUrl = d.workbench_id ? `${CFG.WORKBENCH_BASE}/${encodeURIComponent(d.workbench_id)}` : "";
      const poHtml = wbUrl ? `<a href="${wbUrl}" target="_blank" rel="noopener">${esc(d.po_number)}</a>` : `<b>${esc(d.po_number)}</b>`;
      const pills = (d.pills || (d.detail ? [d.detail] : [])).map((p) => ` <span class="pill">${esc(p)}</span>`).join("");
      card.appendChild(el(`<div class="po-head">${poHtml}${pills}</div>`));
      const meta = [];
      if (d.company_name) meta.push(`<b>${esc(d.company_name)}</b>`);
      if (d.meta) meta.push(esc(d.meta));
      if (meta.length) card.appendChild(el(`<div class="po-meta">${meta.join(" · ")}</div>`));
      const notesDiv = el(`<div class="po-notes"></div>`); const act = el(`<div class="po-actions"></div>`);
      const paint = () => {
        const ns = notesForSummaryPo(row, d.po_number);
        const placeholder = `Why is ${d.po_number} in ${row.metric}?`;
        if (ns.length) fillNotes(notesDiv, ns, paint, placeholder);
        else notesDiv.innerHTML = "";
        card.classList.toggle("noted", ns.length > 0);
        act.innerHTML = "";
        const b = el(`<button type="button" class="linklike">${ns.length ? "Add another note" : "Add note"}</button>`);
        b.onclick = () => {
          showNoteEditor(act, "", placeholder, paint, async (text) => {
            await addRowNote(findTab("Ops Summary"), state.summaryCols, row, "PO " + d.po_number + ": " + text);
            toast("Note saved"); paint();
          }, false);
        };
        act.appendChild(b);
      };
      paint();
      card.appendChild(notesDiv); card.appendChild(act);
      body.appendChild(card);
    });
    setDrawerCopy("POs", "Copy the PO numbers", list.map((d) => d.po_number), "PO", "POs");
    $("drawer").hidden = false; $("scrim").hidden = false;
  }

  // Waiting on SF/Eng. was_waiting_on_sf_eng is Y only for a ticket seen in
  // waiting_on_eng on or after 2026-11-12. Older closed tickets stay out.
  // Observed US federal holidays, plus company closures, so Last 2bd matches
  // the nightly window. 2026-11-27, 2026-12-24, and 2026-12-31 are company
  // closures, not federal holidays.
  const PYLON_HOLIDAYS = new Set([
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-03",
    "2026-09-07", "2026-10-12", "2026-11-11", "2026-11-26", "2026-11-27",
    "2026-12-24", "2026-12-25", "2026-12-31",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-05-31", "2027-06-18", "2027-07-05",
    "2027-09-06", "2027-10-11", "2027-11-11", "2027-11-25", "2027-12-24", "2027-12-31",
  ]);
  function pylonWaitKind(metric) {
    const m = String(metric || "").replace(/\u2014/g, "-").replace(/\s+/g, " ").trim();
    if (m === "Pylon Waiting on SF/Eng (open count)") return "open";
    if (m === "Pylon Waiting on SF/Eng - Completed (count)") return "done";
    if (/^Pylon BH TTR P9[059] - Waiting on SF\/Eng\b/.test(m)) return "ttr";
    return "";
  }
  function utcKey(d) {
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    return d.getUTCFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (day < 10 ? "0" : "") + day;
  }
  function pylonBizDay(d) {
    const dow = d.getUTCDay();
    return dow !== 0 && dow !== 6 && !PYLON_HOLIDAYS.has(utcKey(d));
  }
  function pylonBdSet(report, n) {
    const out = [];
    let cursor = addDays(report, -1);
    while (out.length < n) {
      if (pylonBizDay(cursor)) out.push(cursor);
      cursor = addDays(cursor, -1);
    }
    return out;
  }
  function pylonCreatedDate(value) {
    const s = String(value == null ? "" : value).trim();
    if (!s) return null;
    if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) && /T|\d{4}-\d{2}-\d{2}/.test(s)) {
      const d = new Date(s);
      if (!isNaN(d.getTime())) {
        const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(d);
        const y = Number(parts.find((p) => p.type === "year").value);
        const m = Number(parts.find((p) => p.type === "month").value);
        const day = Number(parts.find((p) => p.type === "day").value);
        return new Date(Date.UTC(y, m - 1, day));
      }
    }
    return parseLooseDate(s, reportDateUtc());
  }
  // Day of an ISO timestamp as written (Pylon sends UTC), matching the builder's .date().
  function pylonStampDay(value) {
    const m = String(value == null ? "" : value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  }
  function pylonInWindow(created, timeframe) {
    if (!created) return false;
    const report = reportDateUtc();
    const label = String(timeframe || "").trim();
    const one = label.match(/^(?:Yesterday|Day Before) \((\d{1,2})_(\d{1,2})\)$/);
    if (one) {
      let year = report.getUTCFullYear();
      const month = Number(one[1]);
      if (report.getUTCMonth() + 1 <= 2 && month >= 11) year -= 1;
      if (report.getUTCMonth() + 1 >= 11 && month <= 2) year += 1;
      const target = new Date(Date.UTC(year, month - 1, Number(one[2])));
      return created.getTime() === target.getTime();
    }
    const lastN = label.match(/^Last (\d+)d$/);
    if (lastN) return created.getTime() >= addDays(report, -Number(lastN[1])).getTime();
    if (label === "Last 2bd") return pylonBdSet(report, 2).some((d) => d.getTime() === created.getTime());
    return false;
  }
  function pylonYes(v) {
    const s = String(v == null ? "" : v).trim().toUpperCase();
    return s === "Y" || s === "YES";
  }
  // Overall volume, and the Inbound / Outbound split. Counted by created day.
  function pylonVolumeKind(metric) {
    const m = String(metric || "").replace(/\u2014/g, "-").replace(/\s+/g, " ").trim();
    if (m === "Pylon Ticket Volume") return "volume";
    if (m === "Pylon Ticket Volume - Outbound") return "outbound";
    if (m === "Pylon Ticket Volume - Inbound") return "inbound";
    return "";
  }
  function pylonDrillKind(metric) {
    const inboundLine = pylonInboundLine(metric);
    return pylonWaitKind(metric) || (inboundLine ? "inbound:" + inboundLine : "") || pylonVolumeKind(metric);
  }
  // "Pylon Ticket Volume — Inbound — Clinical" (and Intelligence, Marketplace, Consumer, Untagged).
  function pylonInboundLine(metric) {
    const m = String(metric || "").replace(/\u2014/g, "-").replace(/\s+/g, " ").trim();
    const hit = m.match(/^Pylon Ticket Volume - Inbound - (Clinical|Intelligence|Marketplace|Consumer|Untagged)$/);
    return hit ? hit[1] : "";
  }
  // Audit `tags` is "; "-joined labels, or "Untagged". The first wanted tag wins, same as the builder.
  function pylonInboundLineOf(ticket) {
    const names = ["Clinical", "Intelligence", "Marketplace", "Consumer"];
    const tags = String(ticket.tags == null ? "" : ticket.tags).split(";").map((t) => t.trim().toLowerCase());
    for (const t of tags) {
      const hit = names.find((n) => n.toLowerCase() === t);
      if (hit) return hit;
    }
    return "Untagged";
  }
  function pylonTicketsFor(row, kind, tickets) {
    const isLine = kind.indexOf("inbound:") === 0;
    const isVolume = kind === "volume" || kind === "outbound" || kind === "inbound";
    const list = (tickets || state.pylon || []).filter((ticket) => {
      if (isLine) {
        if (String(ticket.direction || "").trim().toLowerCase() !== "inbound") return false;
        if (!pylonInWindow(pylonStampDay(ticket.created_at), row.timeframe)) return false;
        return pylonInboundLineOf(ticket) === kind.slice("inbound:".length);
      }
      if (isVolume) {
        if (!pylonInWindow(pylonStampDay(ticket.created_at), row.timeframe)) return false;
        const dir = String(ticket.direction || "").trim().toLowerCase();
        if (kind === "outbound") return dir === "outbound";
        if (kind === "inbound") return dir === "inbound";
        return true;
      }
      // Open count is the current status snapshot (any created date), same as the grid cell.
      if (kind === "open") return String(ticket.current_state || "").trim().toLowerCase() === "waiting_on_eng";
      // Completed and TTR cells bucket by the day the ticket was resolved, same as the builder.
      if (!pylonInWindow(pylonStampDay(ticket.resolved_at), row.timeframe)) return false;
      return pylonYes(ticket.was_waiting_on_sf_eng) && isTrue(ticket.resolved);
    });
    if (isVolume) {
      list.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      return list;
    }
    const ttrNum = (v) => (v == null || String(v).trim() === "" ? null : num(v));
    list.sort((a, b) => {
      const an = ttrNum(a.bh_ttr_min);
      const bn = ttrNum(b.bh_ttr_min);
      if (an == null && bn == null) return 0;
      if (an == null) return 1;
      if (bn == null) return -1;
      return bn - an;
    });
    return list;
  }
  function openPylonDrawer(row, list, kind) {
    clearDrawerCopy();
    const gridN = num(row.value);
    $("drawer-title").textContent = row.metric;
    let sub = kind === "open"
      ? `Waiting on SF/Eng right now: ${list.length} ticket${list.length === 1 ? "" : "s"}`
      : `${row.timeframe}: ${list.length} ticket${list.length === 1 ? "" : "s"}`;
    const isLine = kind.indexOf("inbound:") === 0;
    const isVolume = kind === "volume" || kind === "outbound" || kind === "inbound";
    if ((kind === "done" || isLine || isVolume) && gridN !== null && gridN !== list.length) sub += ` (the cell shows ${gridN})`;
    if (kind !== "open" && !isLine && !isVolume) sub += ". This is the ticket's overall business-hours time from creation to close, not the time spent in Waiting on SF/Eng.";
    $("drawer-sub").textContent = sub;
    const body = $("drawer-body"); body.innerHTML = "";
    body.appendChild(el(`<div class="section-title">Tickets</div>`));
    if (!list.length) body.appendChild(el(`<div class="empty">No matching tickets in Pylon Metric Audit.</div>`));
    list.forEach((ticket) => {
      const card = el(`<div class="po-card"></div>`);
      const href = String(ticket.link || "").trim();
      const label = String(ticket.ticket_number == null ? "" : ticket.ticket_number);
      const head = href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a>` : `<b>${esc(label)}</b>`;
      card.appendChild(el(`<div class="po-head">${head}</div>`));
      if (ticket.title) card.appendChild(el(`<div class="po-meta">${esc(ticket.title)}</div>`));
      const meta = [];
      if (ticket.direction && (kind === "volume" || kind === "outbound" || kind === "inbound")) meta.push(esc(String(ticket.direction)));
      const created = String(ticket.created_at || "").slice(0, 10);
      if (created && (kind === "volume" || kind === "outbound" || kind === "inbound")) meta.push(esc(created));
      if (ticket.current_state) meta.push(esc(ticket.current_state));
      if (ticket.bh_ttr_min != null && String(ticket.bh_ttr_min) !== "") meta.push(esc(String(ticket.bh_ttr_min)) + " bh min");
      if (meta.length) card.appendChild(el(`<div class="po-meta">${meta.join(" · ")}</div>`));
      body.appendChild(card);
    });
    setDrawerCopy("Tickets", "Copy the ticket numbers", list.map((t) => t.ticket_number), "ticket", "tickets");
    $("drawer").hidden = false; $("scrim").hidden = false;
  }

  function closeDrawer() { clearDrawerCopy(); $("drawer").hidden = true; $("scrim").hidden = true; }

  // ───────────────────────── page 3: Prev Day by Person ─────────────────────────
  // Scoreboard only. Reads the Prev Day by Person tab already on the Sheet.
  // No orders, notes, or workbench. Ops Summary and Delinquency are not used here.
  // Units per hour. A day is 7 hours of work (8 hours with a 1 hour break).
  // The daily target is this rate times 7. Shown only on an open profile.
  // Shipping and QC stay as insole counts with no target.
  const HOURLY_UNITS = {
    "PRINTING": 30,
    "NEEDS_GLUING": 20,
    "NEEDS_FINISHING": 25,
    "NEEDS_ADDON": 15,
  };
  const WORK_HOURS = 7;
  function hourlyUnits(station) {
    const key = String(station || "").trim();
    if (HOURLY_UNITS[key]) return HOURLY_UNITS[key];
    const n = key.toLowerCase().replace(/_/g, " ").replace(/^needs /, "");
    const live = {
      printing: 30,
      gluing: 20,
      finishing: 25,
      addon: 15,
      "add on": 15,
    };
    return live[n] || 0;
  }
  const STATION_LABELS = {
    "PRINTING": "Printing",
    "NEEDS_MANUFACTURING": "Manufacturing",
    "NEEDS_GRINDING": "Grinding",
    "POST_PRINT_QA": "Post-print QA",
    "NEEDS_GLUING": "Gluing",
    "NEEDS_FINISHING": "Finishing",
    "NEEDS_QUALITY_CONTROL": "Quality Control",
    "NEEDS_ADDON": "Add-on",
    "NEEDS_SHIPPING": "Shipping",
    "NEEDS_MATCHING": "Matching",
    "AWAITING_SHIPMENT": "Awaiting Shipment",
  };

  // QC and every other station count insoles. Shipping counts orders.
  function isShippingStation(station) {
    const s = String(station || "").trim().toUpperCase().replace(/\s+/g, "_");
    return s === "NEEDS_SHIPPING" || s === "NEEDS_SHIPPING_INTERNAL" || s === "SHIPPING";
  }
  function countNoun(station) {
    return isShippingStation(station) ? "orders" : "insoles";
  }

  function stationLabel(raw) {
    const key = String(raw || "").trim();
    if (STATION_LABELS[key]) return STATION_LABELS[key];
    const cleaned = key.replace(/^NEEDS_/, "").replace(/_/g, " ").toLowerCase();
    if (!cleaned) return "Station";
    return cleaned.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }

  // These people stay on the Sheet. The scoreboard skips them.
  // yatesh.makena+james.burhans shows as James Burhans. Anyone else after that
  // plus stays. A +vmakena tag on another mailbox is not Vmakena.
  // aankala+mcbryde is Mike McBryde. Other aankala mailboxes stay Aankala.
  // varun.addagulla+justiun.farrier is Justin Farrier.
  // varun.addagulla+daniel.raines is Daniel Raines. Other varun mailboxes stay hidden.
  const HIDDEN_NAMES = [
    "pedro sanchez",
    "eric",
    "luke birdeau",
    "suryaprakashreddy pasupula",
    "charles lussier",
    "varun addagulla",
    "jessica stewart",
  ];

  function nameKey(s) {
    return String(s || "").toLowerCase().replace(/[._]+/g, " ").replace(/[^a-z0-9 +]/g, " ").replace(/\s+/g, " ").trim();
  }

  function personLocal(who) {
    let local = String(who || "").split("@")[0].trim();
    const keyed = nameKey(local);
    if (keyed === "aankala+mcbryde") return "Mike McBryde";
    if (keyed === "varun addagulla+justiun farrier" || keyed === "varun addagulla+justin farrier") return "Justin Farrier";
    if (keyed === "varun addagulla+daniel raines") return "Daniel Raines";
    const plus = local.indexOf("+");
    if (plus > 0 && nameKey(local.slice(0, plus)) === "yatesh makena") local = local.slice(plus + 1);
    else if (plus > 0) local = local.slice(0, plus);
    else if (plus === 0) local = local.slice(1);
    return local;
  }

  function mailboxOwner(who) {
    return nameKey(personLocal(who));
  }

  function isHiddenPerson(who) {
    const owner = mailboxOwner(who);
    if (!owner) return false;
    const squashed = owner.replace(/ /g, "");
    if (HIDDEN_NAMES.some((name) => owner === name || squashed === name.replace(/ /g, ""))) return true;
    return owner === "vmakena" || owner.startsWith("vmakena ") || owner === "yatesh makena";
  }

  function isUnknownPerson(who) {
    const owner = mailboxOwner(who);
    return !owner || owner === "unknown" || owner === "system" || owner === "printer automation";
  }

  function isDesignStation(station, group) {
    return /\bdesign\b/i.test(String(station || "") + " " + String(group || ""));
  }

  function isPrintingStation(station) {
    const s = String(station || "").trim().toLowerCase();
    return s === "printing" || s === "print";
  }

  // Printing rows carry a facility (SOLEFORGE, SOLEMATE). Other stations do not.
  function printingFacility(row) {
    if (!isPrintingStation(row && row.station)) return "";
    return String((row && (row.facility || row.factory)) || "").trim();
  }

  function displayName(who) {
    let local = personLocal(who).replace(/[._]+/g, " ").trim();
    if (!local) return "Unknown";
    return local.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }

  function boardName(station, who, group) {
    if (isDesignStation(station, group)) return "Design";
    if (isPrintingStation(station) && isUnknownPerson(who)) return "Printing";
    return displayName(who);
  }

  function parseHm(label) {
    const s = String(label || "");
    let mins = 0;
    const h = s.match(/(\d+)\s*h/i);
    const m = s.match(/(\d+)\s*m/i);
    if (h) mins += Number(h[1]) * 60;
    if (m) mins += Number(m[1]);
    return mins;
  }

  function formatHm(mins) {
    mins = Math.round(mins || 0);
    if (mins <= 0) return "";
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (!h) return m + "m";
    return h + "h " + m + "m";
  }

  function parseThroughput(v) {
    const s = String(v == null ? "" : v).trim();
    if (!s) return { qty: 0, minutes: 0 };
    const m = s.match(/^(-?\d+(?:\.\d+)?)(?:\s*\(([^)]*)\))?/);
    if (!m) return { qty: 0, minutes: 0 };
    return { qty: Math.round(Number(m[1])), minutes: parseHm(m[2] || "") };
  }

  function dateColumns(cols) {
    return (cols || []).filter((c) => /^\*?\d{1,2}\/\d{1,2}$/.test(String(c).trim()));
  }

  function dateLabel(col) { return String(col).replace(/^\*/, ""); }

  function monthDay(col) {
    const m = String(col || "").trim().match(/^\*?(\d{1,2})\/(\d{1,2})$/);
    return m ? { month: Number(m[1]), day: Number(m[2]) } : null;
  }

  // The file name is the morning the pack is read. 10_2 means the previous
  // day on this page is 10/1. Columns on the report date itself are not used.
  function reportMonthDay() {
    const src = state.title || findTab("Prev Day by Person") || "";
    const m = String(src).match(/(\d{1,2})_(\d{1,2})/);
    return m ? { month: Number(m[1]), day: Number(m[2]) } : null;
  }

  function chicagoYear(reportMonth) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "numeric" }).formatToParts(new Date());
    const year = Number(parts.find((p) => p.type === "year").value);
    const month = Number(parts.find((p) => p.type === "month").value);
    if (reportMonth === 12 && month === 1) return year - 1;
    if (reportMonth === 1 && month === 12) return year + 1;
    return year;
  }

  function dayKey(md, report) {
    let month = md.month;
    if (report.month <= 2 && md.month >= 11) month -= 12;
    if (report.month >= 11 && md.month <= 2) month += 12;
    return month * 40 + md.day;
  }

  function previousDayColumns(dates) {
    const report = reportMonthDay();
    if (!report) return dates;
    const year = chicagoYear(report.month);
    const prevDate = new Date(Date.UTC(year, report.month - 1, report.day));
    prevDate.setUTCDate(prevDate.getUTCDate() - 1);
    const prev = { month: prevDate.getUTCMonth() + 1, day: prevDate.getUTCDate() };
    let score = dates.findIndex((col) => {
      const md = monthDay(col);
      return md && md.month === prev.month && md.day === prev.day;
    });
    if (score < 0) {
      const reportKey = dayKey(report, report);
      dates.forEach((col, i) => {
        const md = monthDay(col);
        if (md && dayKey(md, report) < reportKey) score = i;
      });
    }
    if (score < 0) return dates;
    return dates.slice(0, score + 1);
  }

  function peopleBoards() {
    const dates = previousDayColumns(dateColumns(state.byPersonCols));
    if (!dates.length || !state.byPerson.length) return { dates: dates, day: "", stations: [] };
    const day = dates[dates.length - 1];
    const grouped = new Map();
    const stationOrder = [];
    state.byPerson.forEach((row) => {
      const station = String(row.station || "").trim();
      const who = String(row.completed_by || "").trim();
      if (!station || !who) return;
      if (isHiddenPerson(who)) return;
      const facility = printingFacility(row);
      const group = String(row.station_group || "").trim();
      const label = boardName(station, who, group);
      const bucket = (label === "Design" || label === "Printing") ? label : who;
      const boardKey = station + "\n" + facility;
      const key = boardKey + "\n" + bucket.toLowerCase();
      let person = grouped.get(key);
      if (!person) {
        person = { station: station, facility: facility, who: bucket, days: dates.map((col) => ({ col: col, label: dateLabel(col), qty: 0, minutes: 0 })) };
        grouped.set(key, person);
        if (!stationOrder.includes(boardKey)) stationOrder.push(boardKey);
      }
      dates.forEach((col, i) => {
        const cell = parseThroughput(row[col]);
        person.days[i].qty += cell.qty;
        person.days[i].minutes += cell.minutes;
      });
    });
    const stations = stationOrder.map((boardKey) => {
      const people = [...grouped.values()].filter((p) => (p.station + "\n" + p.facility) === boardKey && p.days.some((d) => d.qty > 0));
      people.sort((a, b) => b.days[b.days.length - 1].qty - a.days[a.days.length - 1].qty || displayName(a.who).localeCompare(displayName(b.who)));
      people.forEach((p, i) => { p.rank = i + 1; });
      const station = people[0].station;
      const facility = people[0].facility;
      const label = facility ? stationLabel(station) + " · " + facility : stationLabel(station);
      return { station: station, facility: facility, label: label, people: people };
    }).filter((s) => s.people.length);
    return { dates: dates, day: dateLabel(day), stations: stations };
  }

  function svgEl(name, attrs) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
    return node;
  }

  function personKey(who) {
    return mailboxOwner(who);
  }

  function samePerson(a, b) {
    const key = personKey(a);
    return !!key && key === personKey(b);
  }

  function personSeries(board, person) {
    const series = [];
    board.stations.forEach((st) => {
      if (isPrintingStation(st.station) && isPrintingStation(person.station) && (st.facility || "") !== (person.facility || "")) return;
      const matches = st.people.filter((p) => samePerson(p.who, person.who));
      if (!matches.length) return;
      const days = matches[0].days.map((d, i) => ({
        label: d.label,
        qty: matches.reduce((sum, p) => sum + (p.days[i] ? p.days[i].qty : 0), 0),
        minutes: matches.reduce((sum, p) => sum + (p.days[i] ? p.days[i].minutes : 0), 0),
      }));
      if (!days.some((d) => d.qty > 0)) return;
      series.push({ label: st.label, days: days });
    });
    series.sort((a, b) => {
      const ai = STATION_COLOR_ORDER.indexOf(a.label);
      const bi = STATION_COLOR_ORDER.indexOf(b.label);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.label.localeCompare(b.label);
    });
    return series.length ? series : [{ label: stationLabel(person.station), days: person.days }];
  }

  function trendChart(days) {
    const max = Math.max.apply(null, days.map((d) => d.qty).concat([1]));
    const barW = 46;
    const gap = 26;
    const plotH = 200;
    const top = 40;
    const bottom = 52;
    const left = 12;
    const width = left + days.length * (barW + gap);
    const height = top + plotH + bottom;
    const svg = svgEl("svg", { class: "trend", viewBox: "0 0 " + width + " " + height, width: width, height: height, role: "img" });
    svg.appendChild(svgEl("title", {})).textContent = "Insoles by day";
    const baseline = top + plotH;
    svg.appendChild(svgEl("line", { x1: left, y1: baseline, x2: width - 8, y2: baseline, class: "trend-base" }));
    const points = days.map((d, i) => {
      const h = Math.round((d.qty / max) * (plotH - 8));
      const x = left + i * (barW + gap);
      const y = baseline - h;
      return { d: d, x: x, y: y, h: h, cx: x + barW / 2 };
    });
    points.forEach((p, i) => {
      const prev = i > 0 ? points[i - 1].d.qty : null;
      const dir = prev == null ? "flat" : p.d.qty > prev ? "up" : p.d.qty < prev ? "down" : "flat";
      svg.appendChild(svgEl("rect", { x: p.x, y: p.y, width: barW, height: Math.max(p.h, p.d.qty ? 2 : 0), rx: 4, class: "bar bar-" + dir }));
      const count = svgEl("text", { x: p.cx, y: Math.max(18, p.y - 16), class: "bar-count", "text-anchor": "middle", stroke: "#fff", "stroke-width": "4", "paint-order": "stroke" });
      count.textContent = String(p.d.qty);
      svg.appendChild(count);
      const date = svgEl("text", { x: p.cx, y: baseline + 18, class: "bar-date", "text-anchor": "middle" });
      date.textContent = p.d.label;
      svg.appendChild(date);
      const timeLabel = formatHm(p.d.minutes);
      if (timeLabel) {
        const time = svgEl("text", { x: p.cx, y: baseline + 34, class: "bar-time", "text-anchor": "middle" });
        time.textContent = timeLabel;
        svg.appendChild(time);
      }
    });
    for (let i = 1; i < points.length; i++) {
      const up = points[i].d.qty > points[i - 1].d.qty;
      svg.appendChild(svgEl("line", {
        x1: points[i - 1].cx, y1: points[i - 1].y, x2: points[i].cx, y2: points[i].y,
        class: up ? "trend-up" : "trend-flat",
      }));
    }
    return svg;
  }

  function trendChartStacked(series) {
    const days = series[0].days;
    const totals = days.map((_, i) => series.reduce((sum, ser) => sum + (ser.days[i] ? ser.days[i].qty : 0), 0));
    const max = Math.max.apply(null, totals.concat([1]));
    const barW = 46;
    const gap = 26;
    const plotH = 200;
    const top = 40;
    const bottom = 36;
    const left = 12;
    const width = left + days.length * (barW + gap);
    const height = top + plotH + bottom;
    const svg = svgEl("svg", { class: "trend", viewBox: "0 0 " + width + " " + height, width: width, height: height, role: "img" });
    svg.appendChild(svgEl("title", {})).textContent = "Insoles by day, split by station";
    const baseline = top + plotH;
    svg.appendChild(svgEl("line", { x1: left, y1: baseline, x2: width - 8, y2: baseline, class: "trend-base" }));
    const tops = totals.map((total, i) => {
      const x = left + i * (barW + gap);
      let y = baseline;
      series.forEach((ser) => {
        const qty = ser.days[i] ? ser.days[i].qty : 0;
        const h = qty ? Math.max(2, Math.round((qty / max) * (plotH - 8))) : 0;
        y -= h;
        if (!h) return;
        const rect = svgEl("rect", { x: x, y: y, width: barW, height: h, class: "bar" });
        rect.setAttribute("fill", stationColor(ser.label));
        svg.appendChild(rect);
      });
      return { x: x, y: y, cx: x + barW / 2, total: total, label: days[i].label };
    });
    tops.forEach((p) => {
      const count = svgEl("text", { x: p.cx, y: Math.max(18, p.y - 16), class: "bar-count", "text-anchor": "middle", stroke: "#fff", "stroke-width": "4", "paint-order": "stroke" });
      count.textContent = String(p.total);
      svg.appendChild(count);
      const date = svgEl("text", { x: p.cx, y: baseline + 18, class: "bar-date", "text-anchor": "middle" });
      date.textContent = p.label;
      svg.appendChild(date);
    });
    for (let i = 1; i < tops.length; i++) {
      const up = tops[i].total > tops[i - 1].total;
      svg.appendChild(svgEl("line", {
        x1: tops[i - 1].cx, y1: tops[i - 1].y, x2: tops[i].cx, y2: tops[i].y,
        class: up ? "trend-up" : "trend-flat",
      }));
    }
    return svg;
  }

  function directionLine(days, noun) {
    noun = noun || "insoles";
    if (days.length < 2) return null;
    const last = days[days.length - 1];
    const prev = days[days.length - 2];
    const delta = last.qty - prev.qty;
    if (delta > 0) return { kind: "up", text: "Picked up " + delta + " " + noun };
    if (delta < 0) return { kind: "down", text: "Dropped " + (-delta) + " " + noun };
    return { kind: "flat", text: "Flat vs " + prev.label };
  }

  // Rejections by Person by Day is its own Sheet on Drive (an ad-hoc workbook).
  // Reading it is optional: a miss leaves Prev Day exactly as it is.
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function monthNameDay(label) {
    const named = String(label || "").trim().match(/^([A-Za-z]+)\s+(\d{1,2})$/);
    if (named) {
      const month = MONTHS[named[1].slice(0, 3).toLowerCase()];
      return month ? { month: month, day: Number(named[2]) } : null;
    }
    return monthDay(label);
  }
  function sameDay(a, b) { return !!a && !!b && a.month === b.month && a.day === b.day; }
  function rejectionStationMatches(responsible, station) {
    const r = String(responsible || "").trim().toLowerCase();
    const s = String(station || "").trim().toUpperCase();
    if (r === "design") return isDesignStation(station, "");
    if (r === "printing") return isPrintingStation(station) || s === "NEEDS_MANUFACTURING";
    if (r === "grinding") return s === "NEEDS_GRINDING";
    if (r === "gluing") return s === "NEEDS_GLUING";
    if (r === "finishing") return s === "NEEDS_FINISHING";
    if (r === "qc" || r === "quality control") return s === "NEEDS_QUALITY_CONTROL";
    if (r === "shipping") return s === "NEEDS_SHIPPING" || s === "NEEDS_SHIPPING_INTERNAL";
    return false;
  }
  function parseRejectionGrid(values) {
    if (!values || values.length < 2) return [];
    const header = values[0].map((c) => String(c == null ? "" : c).trim());
    const at = (name) => header.findIndex((h) => h.toLowerCase() === name);
    const iPerson = at("person");
    const iEmail = at("person_email");
    const iStation = at("responsible_station");
    const iReason = at("rejection_reason");
    const iTotal = at("total");
    if (iPerson < 0) return [];
    const days = [];
    header.forEach((h, i) => {
      if ([iPerson, iEmail, iStation, iReason, iTotal].includes(i)) return;
      const md = monthNameDay(h);
      if (md) days.push({ i: i, label: h, md: md });
    });
    const rows = [];
    for (let r = 1; r < values.length; r++) {
      const line = values[r] || [];
      const person = String(line[iPerson] == null ? "" : line[iPerson]).trim();
      if (!person || person.toUpperCase() === "TOTAL") continue;
      rows.push({
        email: iEmail >= 0 ? String(line[iEmail] == null ? "" : line[iEmail]).trim() : "",
        name: person,
        station: iStation >= 0 ? String(line[iStation] == null ? "" : line[iStation]).trim() : "",
        reason: iReason >= 0 ? String(line[iReason] == null ? "" : line[iReason]).trim() : "",
        days: days.map((d) => ({ label: d.label, md: d.md, qty: Math.max(0, Math.round(num(line[d.i]) || 0)) })),
      });
    }
    return rows;
  }
  async function readRejectionBook(sheetId) {
    const meta = await api(`${SHEETS_API}/${sheetId}?fields=properties.title,sheets.properties.title`);
    const tabs = (meta.sheets || []).map((s) => s.properties.title);
    const reasonTab = tabs.find((t) => t === "By Reason" || t.endsWith(" By Reason"));
    const personTab = tabs.find((t) => t === "Rejections by Person by Day" || t.endsWith(" Rejections by Person by Day"));
    const wanted = [reasonTab, personTab].filter(Boolean);
    if (!wanted.length) return null;
    const ranges = wanted.map((t) => "ranges=" + encodeURIComponent(quoteTab(t)));
    const data = await api(`${SHEETS_API}/${sheetId}/values:batchGet?${ranges.join("&")}&valueRenderOption=FORMATTED_VALUE`);
    const byTab = {};
    (data.valueRanges || []).forEach((vr, i) => { byTab[wanted[i]] = vr.values || []; });
    const reasonRows = reasonTab ? parseRejectionGrid(byTab[reasonTab]) : [];
    const personRows = personTab ? parseRejectionGrid(byTab[personTab]) : [];
    const rows = reasonRows.some((r) => r.reason) ? reasonRows : (reasonRows.length ? reasonRows : personRows);
    return { title: (meta.properties && meta.properties.title) || "", rows: rows };
  }
  async function loadPersonRejections() {
    state.rejections = { ok: false, rows: [] };
    try {
      const onPack = findTab("Rejections by Person by Day") || findTab("By Reason");
      let book = null;
      if (onPack) book = await readRejectionBook(state.sheetId);
      if (!book) {
        const q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains 'Rejections by Person'";
        const url = "https://www.googleapis.com/drive/v3/files?pageSize=10&orderBy=createdTime desc"
          + "&fields=files(id,name,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true"
          + "&q=" + encodeURIComponent(q);
        const data = await api(url);
        const files = (data.files || []).filter((f) => /Rejections by Person/i.test(f.name || ""));
        files.sort((a, b) => String(b.createdTime || "").localeCompare(String(a.createdTime || "")));
        if (files.length) book = await readRejectionBook(files[0].id);
      }
      if (book && book.rows.length) state.rejections = { ok: true, title: book.title, rows: book.rows };
    } catch (_) { /* the scoreboard does not depend on this Sheet */ }
  }
  function rejectionRowsFor(who, station) {
    const rows = (state.rejections && state.rejections.rows) || [];
    const mine = rows.filter((r) => samePerson(r.email || r.name, who));
    return {
      here: station ? mine.filter((r) => rejectionStationMatches(r.station, station)) : mine,
      elsewhere: station ? mine.filter((r) => r.station && !rejectionStationMatches(r.station, station)) : [],
    };
  }
  function rejectionSummary(rows) {
    const dayMap = new Map();
    const reasons = new Map();
    rows.forEach((r) => {
      let rowQty = 0;
      r.days.forEach((d) => {
        rowQty += d.qty;
        const key = d.md.month + "/" + d.md.day;
        const cur = dayMap.get(key) || { label: d.label, md: d.md, qty: 0 };
        cur.qty += d.qty;
        dayMap.set(key, cur);
      });
      if (r.reason) reasons.set(r.reason, (reasons.get(r.reason) || 0) + rowQty);
    });
    const days = [...dayMap.values()].sort((a, b) => (a.md.month - b.md.month) || (a.md.day - b.md.day));
    const rejected = days.reduce((sum, d) => sum + d.qty, 0);
    const reasonList = [...reasons.entries()].map(([reason, qty]) => ({ reason: reason, qty: qty })).sort((a, b) => b.qty - a.qty || a.reason.localeCompare(b.reason));
    return { days: days, rejected: rejected, reasons: reasonList };
  }
  function completedOnRejectionDays(person, days) {
    let qty = 0;
    let matched = false;
    (person.days || []).forEach((d) => {
      const md = monthDay(d.col);
      if (!days.some((w) => sameDay(w.md, md))) return;
      matched = true;
      qty += d.qty;
    });
    return matched ? qty : null;
  }
  function rateLabel(part, whole) {
    if (!whole) return "";
    const rounded = Math.round((1000 * part) / whole) / 10;
    return (rounded % 1 === 0 ? String(rounded.toFixed(0)) : String(rounded)) + "%";
  }

  function renderPeople() {
    const host = $("page-people");
    host.innerHTML = "";
    const board = peopleBoards();
    if (!state.byPerson.length || !board.dates.length) {
      host.appendChild(el(`<div class="empty">This Sheet has no Prev Day by Person tab.</div>`));
      return;
    }
    if (!board.stations.length) {
      host.appendChild(el(`<div class="empty">No insole counts on the Prev Day by Person tab.</div>`));
      return;
    }
    if (state.personFocus) {
      const station = board.stations.find((s) => s.station === state.personFocus.station && (s.facility || "") === (state.personFocus.facility || ""));
      const person = station && station.people.find((p) => p.who.toLowerCase() === state.personFocus.who);
      if (station && person) { renderPersonDetail(host, board, station, person); return; }
      state.personFocus = null;
    }
    host.appendChild(el(`<div class="page-head"><h2>Prev Day by Person</h2><span class="legend">Ranked by insoles on ${esc(board.day)}.</span></div>`));
    board.stations.forEach((station) => {
      const block = el(`<section class="station-board"><h3>${esc(station.label)}</h3><div class="profile-row"></div></section>`);
      const row = block.querySelector(".profile-row");
      station.people.forEach((person) => {
        const qty = person.days[person.days.length - 1].qty;
        const name = boardName(station.station, person.who);
        const btn = el(`<button type="button" class="profile"></button>`);
        if (!qty) btn.classList.add("zero");
        const noun = countNoun(station.station);
        btn.setAttribute("aria-label", name + ", rank " + person.rank + " at " + station.label + ", " + qty + " " + noun);
        btn.appendChild(el(`<span class="rank">${person.rank}</span>`));
        btn.appendChild(el(`<span class="who">${esc(name)}</span>`));
        btn.appendChild(el(`<span class="score">${qty}</span>`));
        btn.appendChild(el(`<span class="unit">${noun}</span>`));
        if (state.rejections && state.rejections.ok) {
          const sent = rejectionSummary(rejectionRowsFor(person.who, station.station).here).rejected;
          if (sent) btn.appendChild(el(`<span class="unit sent-back">${sent} sent back</span>`));
        }
        if (notesForPerson(station.station, person.who, station.facility).length) btn.appendChild(el(`<span class="badge">note</span>`));
        btn.onclick = () => {
          state.personFocus = { station: station.station, facility: station.facility || "", who: person.who.toLowerCase(), pane: "work" };
          renderPeople();
          window.scrollTo(0, 0);
        };
        row.appendChild(btn);
      });
      host.appendChild(block);
    });
  }

  // Same person, two stations: the name stays on both cards. The open profile
  // adds that day's insoles from every station, each in its own color, and
  // compares the total with the open station's own target.
  const STATION_COLOR_ORDER = ["Printing", "Gluing", "Finishing", "Add-on", "Quality Control", "QC", "Shipping", "Grinding", "Design", "Manufacturing", "Post-print QA", "Matching", "Awaiting Shipment"];
  const STATION_COLORS = ["#1d4e89", "#2f7d4a", "#e07a3d", "#6b4c9a", "#0f766e", "#b45309", "#9f1239", "#3f6212"];

  function stationColor(label) {
    const i = STATION_COLOR_ORDER.indexOf(label);
    return STATION_COLORS[(i < 0 ? STATION_COLORS.length - 1 : i) % STATION_COLORS.length];
  }

  function personDaySlices(board, person) {
    const idx = person.days.length - 1;
    const slices = [];
    board.stations.forEach((st) => {
      if (isPrintingStation(st.station) && isPrintingStation(person.station) && (st.facility || "") !== (person.facility || "")) return;
      const matches = st.people.filter((p) => samePerson(p.who, person.who));
      const q = matches.reduce((sum, p) => sum + (p.days[idx] ? p.days[idx].qty : 0), 0);
      if (q > 0) slices.push({ label: st.label, qty: q });
    });
    slices.sort((a, b) => {
      const ai = STATION_COLOR_ORDER.indexOf(a.label);
      const bi = STATION_COLOR_ORDER.indexOf(b.label);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.label.localeCompare(b.label);
    });
    return slices;
  }

  function renderPersonDetail(host, board, station, person) {
    const name = boardName(station.station, person.who);
    const qty = person.days[person.days.length - 1].qty;
    const series = personSeries(board, person);
    const combinedDays = series.length > 1
      ? series[0].days.map((d, i) => ({ label: d.label, qty: series.reduce((sum, ser) => sum + (ser.days[i] ? ser.days[i].qty : 0), 0), minutes: 0 }))
      : person.days;
    const noun = countNoun(station.station);
    const dir = directionLine(combinedDays, series.length > 1 ? "insoles" : noun);
    host.appendChild(el(`<div class="page-head"><h2>${esc(name)}</h2><span class="legend">${esc(station.label)} · rank ${person.rank} · ${qty} ${noun} on ${esc(board.day)}</span></div>`));
    const back = el(`<button type="button" class="btn back-board">Back to scoreboard</button>`);
    back.onclick = () => { state.personFocus = null; renderPeople(); };
    host.appendChild(back);
    const sentHere = state.rejections && state.rejections.ok ? rejectionSummary(rejectionRowsFor(person.who, station.station).here).rejected : 0;
    const switcher = el(`<div class="profile-switch" role="tablist"></div>`);
    [["work", "Output"], ["rejections", "Rejections"]].forEach(([pane, label]) => {
      const tab = el(`<button type="button" role="tab">${esc(label)}</button>`);
      if ((state.personFocus.pane || "work") === pane) tab.setAttribute("aria-selected", "true");
      if (pane === "rejections" && sentHere) tab.appendChild(el(`<span class="switch-count">${sentHere}</span>`));
      tab.onclick = () => { state.personFocus.pane = pane; renderPeople(); };
      switcher.appendChild(tab);
    });
    host.appendChild(switcher);
    if ((state.personFocus.pane || "work") === "rejections") {
      host.appendChild(renderRejectionPane(person, station, name));
      return;
    }
    if (dir) host.appendChild(el(`<p class="direction direction-${dir.kind}">${esc(dir.text)}</p>`));
    const chart = el(`<div class="chart-card"><div class="chart-title">${esc(name)} · ${noun} by day</div><div class="chart-scroll"></div></div>`);
    chart.querySelector(".chart-scroll").appendChild(series.length > 1 ? trendChartStacked(series) : trendChart(person.days));
    if (series.length > 1) {
      const legend = el(`<p class="target-legend"></p>`);
      series.forEach((ser) => {
        const last = ser.days[ser.days.length - 1] ? ser.days[ser.days.length - 1].qty : 0;
        const key = el(`<span class="target-key"><i class="swatch"></i>${esc(ser.label)} ${last}</span>`);
        key.querySelector(".swatch").style.background = stationColor(ser.label);
        legend.appendChild(key);
      });
      chart.appendChild(legend);
    }
    host.appendChild(chart);

    const perHour = hourlyUnits(station.station);
    if (perHour) {
      const target = perHour * WORK_HOURS;
      const slices = personDaySlices(board, person);
      const combined = slices.length > 1;
      const total = combined ? slices.reduce((sum, s) => sum + s.qty, 0) : qty;
      const gap = total - target;
      const met = gap >= 0;
      const card = el(`<div class="chart-card person-target"></div>`);
      card.appendChild(el(`<div class="chart-title">Units vs target · ${esc(board.day)}</div>`));
      if (combined) {
        const parts = slices.map((s) => s.qty + " " + s.label).join(" + ");
        card.appendChild(el(`<p class="target-line"><b>${total}</b> units · ${esc(parts)}</p>`));
        card.appendChild(el(`<p class="target-line">Target <b>${target}</b> · ${esc(station.label)}</p>`));
      } else {
        card.appendChild(el(`<p class="target-line"><b>${qty}</b> units · target <b>${target}</b></p>`));
      }
      card.appendChild(el(
        `<p class="target-result ${met ? "met" : "short"}">${met ? "Met target" : "Short " + (target - total)}${met && gap > 0 ? " · " + gap + " over" : ""}</p>`
      ));
      const bar = el(`<div class="target-track${combined ? " split" : ""}" role="img" aria-label="${total} of ${target} units"></div>`);
      if (combined) {
        const scale = total > target ? target / total : 1;
        slices.forEach((s) => {
          const pct = Math.max(0, Math.min(100, (s.qty / target) * scale * 100));
          const seg = el(`<div class="target-fill" style="width:${pct}%"></div>`);
          seg.style.background = stationColor(s.label);
          bar.appendChild(seg);
        });
      } else {
        const pct = Math.max(0, Math.min(100, Math.round((qty / target) * 100)));
        bar.appendChild(el(`<div class="target-fill ${met ? "met" : "short"}" style="width:${pct}%"></div>`));
      }
      card.appendChild(bar);
      if (combined) {
        const legend = el(`<p class="target-legend"></p>`);
        slices.forEach((s) => {
          const key = el(`<span class="target-key"><i class="swatch"></i>${esc(s.label)} ${s.qty}</span>`);
          key.querySelector(".swatch").style.background = stationColor(s.label);
          legend.appendChild(key);
        });
        card.appendChild(legend);
        const listed = slices.map((s) => s.label).join(slices.length === 2 ? " and " : ", ");
        card.appendChild(el(`<p class="muted small">${esc(listed)} counted together. Target stays ${esc(station.label)} · ${perHour} units an hour × ${WORK_HOURS} hours</p>`));
      } else {
        card.appendChild(el(`<p class="muted small">${perHour} units an hour × ${WORK_HOURS} hours</p>`));
      }
      host.appendChild(card);
    }

    const noteCard = el(`<div class="chart-card person-note"><div class="chart-title">Note on ${esc(name)}</div><div class="po-notes"></div><div class="po-actions"></div></div>`);
    const notesEl = noteCard.querySelector(".po-notes");
    const act = noteCard.querySelector(".po-actions");
    const placeholder = `Note for ${name} at ${station.label}`;
    const paint = () => {
      const ns = notesForPerson(station.station, person.who, station.facility);
      if (ns.length) fillNotes(notesEl, ns, paint, placeholder);
      else notesEl.innerHTML = `<span class="muted">No note yet.</span>`;
      act.innerHTML = "";
      const add = el(`<button type="button" class="linklike">${ns.length ? "Add another note" : "Add note"}</button>`);
      add.onclick = () => {
        showNoteEditor(act, "", placeholder, paint, async (text) => {
          const personRow = state.byPerson.find((r) => String(r.station || "").trim() === station.station && (!station.facility || printingFacility(r) === station.facility) && (String(r.completed_by || "").toLowerCase() === String(person.who || "").toLowerCase() || personKey(r.completed_by) === personKey(person.who)));
          await addRowNote(findTab("Prev Day by Person"), state.byPersonCols, personRow, text);
          toast("Note saved");
          paint();
        }, false);
      };
      act.appendChild(add);
    };
    paint();
    host.appendChild(noteCard);
  }

  function renderRejectionPane(person, station, name) {
    const pane = el(`<div class="rej-pane"></div>`);
    if (!state.rejections || !state.rejections.ok) {
      pane.appendChild(el(`<div class="chart-card rej-card"><div class="chart-title">Rejections · last 7 days</div><p class="muted">The Rejections by Person sheet is not on Drive for this account. Output on this profile is unchanged.</p></div>`));
      return pane;
    }
    const split = rejectionRowsFor(person.who, station.station);
    const view = rejectionSummary(split.here);
    const card = el(`<div class="chart-card rej-card"></div>`);
    card.appendChild(el(`<div class="chart-title">Rejections · last 7 days · ${esc(station.label)}</div>`));
    if (!view.rejected) {
      card.appendChild(el(`<p class="rej-clear">Nothing was sent back to ${esc(name)} at ${esc(station.label)} in these 7 days.</p>`));
    } else {
      const completed = completedOnRejectionDays(person, view.days);
      const rate = completed ? rateLabel(view.rejected, completed) : "";
      const hero = el(`<div class="rej-hero"></div>`);
      hero.appendChild(el(`<div class="rej-rate">${rate || String(view.rejected)}</div>`));
      const copy = el(`<div></div>`);
      copy.appendChild(el(`<div class="rej-rate-title">${rate ? "Rejection rate" : "Insoles sent back"}</div>`));
      const line = rate
        ? `${view.rejected} sent back out of ${completed} completed on these days.`
        : `${view.rejected} sent back. Completed counts for these days are not on Prev Day by Person, so there is no rate.`;
      copy.appendChild(el(`<p class="muted">${esc(line)}</p>`));
      hero.appendChild(copy);
      card.appendChild(hero);
      const maxDay = Math.max.apply(null, view.days.map((d) => d.qty).concat([1]));
      const days = el(`<div class="rej-days"></div>`);
      view.days.forEach((d) => {
        const col = el(`<div class="rej-day"></div>`);
        col.appendChild(el(`<span class="rej-qty">${d.qty || ""}</span>`));
        const track = el(`<div class="rej-track"></div>`);
        const h = d.qty ? Math.max(4, Math.round((d.qty / maxDay) * 72)) : 0;
        track.appendChild(el(`<div class="rej-fill" style="height:${h}px"></div>`));
        col.appendChild(track);
        col.appendChild(el(`<span class="rej-label">${esc(d.label)}</span>`));
        days.appendChild(col);
      });
      card.appendChild(days);
      if (view.reasons.length) {
        card.appendChild(el(`<div class="rej-sub">What was sent back</div>`));
        const maxReason = view.reasons[0].qty || 1;
        view.reasons.forEach((r) => {
          const row = el(`<div class="rej-reason"></div>`);
          row.appendChild(el(`<div class="rej-reason-top"><span>${esc(r.reason)}</span><b>${r.qty}</b></div>`));
          row.appendChild(el(`<div class="rej-reason-track"><div style="width:${Math.max(4, Math.round((r.qty / maxReason) * 100))}%"></div></div>`));
          card.appendChild(row);
        });
      }
    }
    const other = rejectionSummary(split.elsewhere);
    if (other.rejected) {
      const stations = [...new Set(split.elsewhere.map((r) => r.station).filter(Boolean))];
      card.appendChild(el(`<p class="muted small">${other.rejected} more ${other.rejected === 1 ? "insole was" : "insoles were"} sent back from ${esc(stations.join(", ") || "another station")}.</p>`));
    }
    pane.appendChild(card);
    return pane;
  }

  // ───────────────────────── page 4: On Hold External Detail ─────────────────────────
  // Same columns as the nightly "{date} On Hold External Detail" tab.
  // Manual holds stay above every other Hold Kind. A column heading sorts
  // inside those two blocks; click it again to reverse. No sort menu.
  function isManualHold(row) {
    return String(row["Hold Kind"] || "").trim().toLowerCase() === "manual";
  }
  function columnIsNumeric(col, rows) {
    if (col === "Days On Hold") return true;
    const vals = rows.map((r) => String(r[col] == null ? "" : r[col]).trim()).filter(Boolean);
    return vals.length > 0 && vals.every((v) => num(v) !== null);
  }
  function cellSortKey(v, numeric) {
    const s = String(v == null ? "" : v).trim();
    if (!s) return null;
    if (numeric) return num(s);
    if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s)) {
      const t = Date.parse(s);
      if (!isNaN(t)) return t;
    }
    return s.toLowerCase();
  }
  function compareHoldCells(a, b, col, numeric, dir) {
    const ka = cellSortKey(a[col], numeric);
    const kb = cellSortKey(b[col], numeric);
    if (ka == null && kb == null) return 0;
    if (ka == null) return 1;
    if (kb == null) return -1;
    const c = typeof ka === "number" && typeof kb === "number"
      ? ka - kb
      : String(ka).localeCompare(String(kb), undefined, { numeric: true, sensitivity: "base" });
    return c * dir;
  }
  function orderedHolds() {
    const rows = state.holds.map((r, i) => ({ r, i }));
    const col = state.holdSort.col;
    const dir = state.holdSort.dir || 1;
    const numeric = col ? columnIsNumeric(col, state.holds) : false;
    rows.sort((a, b) => {
      const group = (isManualHold(a.r) ? 0 : 1) - (isManualHold(b.r) ? 0 : 1);
      if (group) return group;
      if (!col) return a.i - b.i;
      return compareHoldCells(a.r, b.r, col, numeric, dir) || (a.i - b.i);
    });
    return rows.map((x) => x.r);
  }
  const HOLD_LAYOUT_KEY = "ops-standup:hold-layout";
  function holdLayout() {
    if (state.holdLayout) return state.holdLayout;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(HOLD_LAYOUT_KEY) || "{}") || {}; } catch (_) {}
    state.holdLayout = {
      order: Array.isArray(saved.order) ? saved.order : [],
      widths: saved.widths && typeof saved.widths === "object" ? saved.widths : {},
      rowH: Number(saved.rowH) >= 22 ? Number(saved.rowH) : 28,
    };
    return state.holdLayout;
  }
  function saveHoldLayout() {
    const l = holdLayout();
    localStorage.setItem(HOLD_LAYOUT_KEY, JSON.stringify({ order: l.order, widths: l.widths, rowH: l.rowH }));
  }
  function defaultHoldWidth(col) {
    if (/reason/i.test(col)) return 280;
    return Math.max(128, Math.min(200, Math.ceil(col.length * 7.4 + 72)));
  }
  function holdColWidth(col) {
    const n = Number(holdLayout().widths[col]);
    return n >= 48 ? n : defaultHoldWidth(col);
  }
  function visibleHoldCols() {
    const l = holdLayout();
    const known = new Set(state.holdCols);
    const order = (l.order || []).filter((c) => known.has(c) && !isNoteHeader(c));
    state.holdCols.forEach((c) => { if (!isNoteHeader(c) && !order.includes(c)) order.push(c); });
    l.order = order;
    return order;
  }
  function moveHoldCol(from, to) {
    if (!from || !to || from === to) return;
    const order = visibleHoldCols().slice();
    const i = order.indexOf(from);
    const j = order.indexOf(to);
    if (i < 0 || j < 0) return;
    order.splice(i, 1);
    order.splice(j, 0, from);
    holdLayout().order = order;
    saveHoldLayout();
    renderHolds();
  }
  function bindHoldResize(handle, begin) {
    handle.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.detail > 1) return;
      e.preventDefault();
      e.stopPropagation();
      const apply = begin(e);
      const move = (ev) => apply(ev);
      const up = () => {
        document.removeEventListener("mousemove", move);
        document.removeEventListener("mouseup", up);
        saveHoldLayout();
      };
      document.addEventListener("mousemove", move);
      document.addEventListener("mouseup", up);
    });
    handle.addEventListener("click", (e) => e.stopPropagation());
    handle.addEventListener("dragstart", (e) => e.preventDefault());
  }
  // PO Number → workbench. The Hold tab has no workbench_id of its own, so the
  // id comes from a workbench column if one exists, else from the same PO on
  // Delinquency Detail / OTS / TAT in this Sheet. POs found nowhere stay text.
  function isPoCol(col) { return /^po[ _]?(number|num|no)?$/i.test(String(col || "").trim()); }
  function workbenchIndex() {
    const map = new Map();
    const put = (po, wb) => {
      const k = String(po || "").trim().toLowerCase();
      if (k && wb && !map.has(k)) map.set(k, String(wb).trim());
    };
    state.detail.forEach((d) => put(d.po_number, d.workbench_id));
    state.orders.forEach((o) => put(o.po_number, o.workbench_id));
    return map;
  }
  function holdWorkbench(row, po, index) {
    const own = Object.keys(row).find((c) => /workbench/i.test(c) && String(row[c] || "").trim());
    if (own) return String(row[own]).trim();
    return index.get(String(po || "").trim().toLowerCase()) || "";
  }
  function renderHolds() {
    const host = $("page-holds");
    if (!host) return;
    host.innerHTML = "";
    const wbIndex = workbenchIndex();
    if (!state.holdCols.length) {
      host.appendChild(el(`<div class="empty">No On Hold External Detail tab in this Sheet.</div>`));
      return;
    }
    const cols = visibleHoldCols();
    const rows = orderedHolds();
    const manual = rows.filter(isManualHold).length;
    const rest = rows.length - manual;
    const head = el(
      `<div class="page-head"><h2>${esc(findTab("On Hold External Detail") || "On Hold External Detail")}</h2>`
      + `<span class="legend">${manual} manual on top · ${rest} below. Click a PO to open its workbench. A note is saved in the next open column of that row. Drag ⋮⋮ to move a column. Drag an edge to resize. Drag the header bottom for row height. Click a heading to sort. Click a row to read it.</span></div>`
    );
    const reset = el(`<button type="button" class="linklike">Reset layout</button>`);
    reset.onclick = () => {
      state.holdLayout = { order: state.holdCols.slice(), widths: {}, rowH: 28 };
      saveHoldLayout();
      renderHolds();
    };
    head.appendChild(reset);
    host.appendChild(head);

    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = document.createElement("table");
    table.className = "grid";
    const rowH = holdLayout().rowH;
    table.style.setProperty("--hold-row", rowH + "px");
    if (rowH > 34) table.classList.add("rows-wrap");
    const noteW = 260;
    const totalW = cols.reduce((sum, c) => sum + holdColWidth(c), 0) + noteW;
    table.style.width = totalW + "px";

    const cg = document.createElement("colgroup");
    cols.forEach((c) => {
      const col = document.createElement("col");
      col.dataset.col = c;
      col.style.width = holdColWidth(c) + "px";
      cg.appendChild(col);
    });
    const noteCol = document.createElement("col");
    noteCol.style.width = noteW + "px";
    cg.appendChild(noteCol);
    table.appendChild(cg);

    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    cols.forEach((c) => {
      const th = document.createElement("th");
      th.className = "colhead";
      th.scope = "col";
      if (c === "PO Number") th.classList.add("sticky");
      const grip = document.createElement("span");
      grip.className = "grip";
      grip.textContent = "⋮⋮";
      grip.title = "Drag to move this column";
      grip.draggable = true;
      grip.addEventListener("dragstart", (e) => {
        state._holdDrag = c;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", c);
        th.classList.add("dragging");
      });
      grip.addEventListener("dragend", () => { th.classList.remove("dragging"); state._holdDrag = ""; });
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "colhead-btn";
      const label = document.createElement("span");
      label.textContent = c;
      const mark = document.createElement("span");
      mark.className = "mark";
      mark.textContent = state.holdSort.col === c ? (state.holdSort.dir < 0 ? "▼" : "▲") : "";
      btn.append(label, mark);
      btn.onclick = () => {
        if (state.holdSort.col === c) state.holdSort.dir = -state.holdSort.dir;
        else state.holdSort = { col: c, dir: 1 };
        renderHolds();
      };
      th.addEventListener("dragover", (e) => { e.preventDefault(); th.classList.add("drop"); });
      th.addEventListener("dragleave", () => th.classList.remove("drop"));
      th.addEventListener("drop", (e) => {
        e.preventDefault();
        th.classList.remove("drop");
        moveHoldCol(e.dataTransfer.getData("text/plain") || state._holdDrag, c);
      });
      const colEdge = document.createElement("span");
      colEdge.className = "col-resize";
      colEdge.title = "Drag to resize. Double-click to reset.";
      bindHoldResize(colEdge, (down) => {
        const base = holdColWidth(c);
        const x0 = down.clientX;
        return (ev) => {
          const w = Math.max(48, Math.round(base + ev.clientX - x0));
          holdLayout().widths[c] = w;
          const colEl = table.querySelector(`col[data-col="${CSS.escape(c)}"]`);
          if (colEl) colEl.style.width = w + "px";
          table.style.width = (cols.reduce((sum, name) => sum + holdColWidth(name), 0) + 260) + "px";
        };
      });
      colEdge.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        delete holdLayout().widths[c];
        saveHoldLayout();
        renderHolds();
      });
      const rowEdge = document.createElement("span");
      rowEdge.className = "row-resize";
      rowEdge.title = "Drag to set row height. Double-click for one line.";
      bindHoldResize(rowEdge, (down) => {
        const base = holdLayout().rowH;
        const y0 = down.clientY;
        return (ev) => {
          const h = Math.max(22, Math.min(180, Math.round(base + ev.clientY - y0)));
          holdLayout().rowH = h;
          table.style.setProperty("--hold-row", h + "px");
          table.classList.toggle("rows-wrap", h > 34);
        };
      });
      rowEdge.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        holdLayout().rowH = 28;
        saveHoldLayout();
        renderHolds();
      });
      th.append(grip, btn, colEdge, rowEdge);
      hr.appendChild(th);
    });
    const noteTh = document.createElement("th");
    noteTh.textContent = "Notes";
    hr.appendChild(noteTh);
    thead.appendChild(hr);

    const tb = document.createElement("tbody");
    let seenRest = false;
    rows.forEach((r) => {
      const tr = document.createElement("tr");
      if (!isManualHold(r) && !seenRest) { tr.classList.add("hold-rest"); seenRest = true; }
      tr.addEventListener("click", () => tr.classList.toggle("open"));
      cols.forEach((c) => {
        const td = document.createElement("td");
        const v = r[c];
        const text = v == null ? "" : String(v);
        if (c === "PO Number") td.classList.add("sticky");
        if (columnIsNumeric(c, state.holds) && num(v) !== null) td.classList.add("num");
        const wb = text && isPoCol(c) ? holdWorkbench(r, text, wbIndex) : "";
        if (wb) {
          const a = document.createElement("a");
          a.href = `${CFG.WORKBENCH_BASE}/${encodeURIComponent(wb)}`;
          a.target = "_blank";
          a.rel = "noopener";
          a.className = "po-link";
          a.textContent = text;
          a.title = "Open the workbench for " + text;
          a.addEventListener("click", (e) => e.stopPropagation());
          td.appendChild(a);
        } else {
          td.textContent = text;
          if (text) td.title = isPoCol(c) ? text + " — no workbench id on this Sheet" : text;
        }
        tr.appendChild(td);
      });
      const noteTd = document.createElement("td");
      noteTd.className = "notecell";
      const poLabel = String(r["PO Number"] || "this hold");
      const placeholder = "Note on " + poLabel;
      const paint = () => {
        fillNotes(noteTd, notesForHold(r), paint, placeholder);
        noteTd.classList.toggle("empty", !notesForHold(r).length);
      };
      paint();
      noteTd.addEventListener("click", (e) => {
        e.stopPropagation();
        if (e.target.closest(".note-editor, .linklike, .note-entry")) return;
        showNoteEditor(noteTd, "", placeholder, paint, async (text) => {
          await addRowNote(findTab("On Hold External Detail"), state.holdCols, r, text);
          toast("Note saved");
          paint();
        }, false);
      });
      tr.appendChild(noteTd);
      tb.appendChild(tr);
    });
    table.append(thead, tb);
    wrap.appendChild(table);
    host.appendChild(wrap);
  }

  // ───────────────────────── Hanger / Union Day 3+ TAT ─────────────────────────
  // Same columns as the Sheet. The day count colors the row: 3 light, 4 yellow,
  // the 5th day orange, more than 5 days red. A PO opens its workbench.
  function tatDayValue(v) {
    const s = String(v == null ? "" : v).trim().replace(/,/g, "");
    const m = s.match(/^(\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) : null;
  }
  function tatDayColumn(cols, rows) {
    const key = (c) => String(c || "").toLowerCase().replace(/[_%]+/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    const names = ["days", "day", "tat days", "days tat", "day count", "days open", "open days", "business days", "age", "tat"];
    for (let i = 0; i < names.length; i++) {
      const hit = cols.find((c) => key(c) === names[i]);
      if (hit) return hit;
    }
    return cols.find((c) => /\b(day|days|tat)\b/.test(key(c)) && rows.some((r) => tatDayValue(r[c]) !== null)) || "";
  }
  function tatTone(n) {
    if (n == null) return "";
    if (n > 5) return "tat-over";
    if (n >= 5) return "tat-5";
    if (n >= 4) return "tat-4";
    if (n >= 3) return "tat-3";
    return "";
  }
  function renderTat(pageId, rows, cols, suffix) {
    const host = $(pageId);
    if (!host) return;
    host.innerHTML = "";
    const title = findTab(suffix) || suffix;
    if (!cols.length) {
      host.appendChild(el(`<div class="empty">No ${esc(suffix)} tab in this Sheet.</div>`));
      return;
    }
    const dayCol = tatDayColumn(cols, rows);
    const toneOf = (r) => tatTone(dayCol ? tatDayValue(r[dayCol]) : null);
    const count = (tone) => rows.filter((r) => toneOf(r) === tone).length;
    const early = dayCol ? rows.filter((r) => { const n = tatDayValue(r[dayCol]); return n != null && n < 3; }).length : 0;
    const legend = dayCol
      ? `${early ? `${early} on day 1–2 · ` : ""}${count("tat-3")} on day 3 · ${count("tat-4")} on day 4 · ${count("tat-5")} on day 5 · ${count("tat-over")} past day 5. Click a PO to open its workbench.`
      : "Click a PO to open its workbench.";
    host.appendChild(el(`<div class="page-head"><h2>${esc(title)}</h2><span class="legend">${legend}</span></div>`));
    const swatch = el(
      `<div class="tat-key"><span class="tat-3">Day 3</span><span class="tat-4">Day 4</span><span class="tat-5">Day 5</span><span class="tat-over">More than 5 days</span></div>`
    );
    host.appendChild(swatch);
    const wbIndex = workbenchIndex();
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = document.createElement("table");
    table.className = "grid";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    cols.forEach((c) => {
      const th = document.createElement("th");
      th.textContent = c;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    const tb = document.createElement("tbody");
    rows.forEach((r) => {
      const tr = document.createElement("tr");
      const tone = toneOf(r);
      if (tone) tr.classList.add(tone);
      cols.forEach((c) => {
        const td = document.createElement("td");
        const text = r[c] == null ? "" : String(r[c]);
        if (c === dayCol) td.classList.add("num");
        const wb = text && isPoCol(c) ? holdWorkbench(r, text, wbIndex) : "";
        if (wb) {
          const a = document.createElement("a");
          a.href = `${CFG.WORKBENCH_BASE}/${encodeURIComponent(wb)}`;
          a.target = "_blank";
          a.rel = "noopener";
          a.className = "po-link";
          a.textContent = text;
          a.title = "Open the workbench for " + text;
          td.appendChild(a);
        } else {
          td.textContent = text;
          if (text) td.title = text;
        }
        if (text && isPoCol(c) && orderOnExternalHold(r, text)) {
          const tag = document.createElement("span");
          tag.className = "hold-tag";
          tag.textContent = "External hold";
          tag.title = "This PO is on On Hold External";
          td.appendChild(tag);
        }
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    table.append(thead, tb);
    wrap.appendChild(table);
    host.appendChild(wrap);
  }
  function poNorm(po) { return String(po || "").trim().toLowerCase().replace(/\s+/g, ""); }
  function posMatch(a, b) {
    const x = poNorm(a), y = poNorm(b);
    if (!x || !y) return false;
    return x === y || x.endsWith("-" + y) || y.endsWith("-" + x);
  }
  function rowPo(row) {
    const key = Object.keys(row || {}).find((c) => isPoCol(c));
    return key ? String(row[key] || "").trim() : "";
  }
  function holdField(row, re) {
    const key = Object.keys(row || {}).find((c) => re.test(String(c)));
    return key ? String(row[key] == null ? "" : row[key]).trim() : "";
  }
  function externalHoldRecords() {
    return (state.holds || []).map((r) => ({
      po: rowPo(r),
      company: holdField(r, /^company( name|_name)?$/i),
      row: r,
    })).filter((h) => h.po);
  }
  function orderOnExternalHold(row, poText) {
    if (row && row._externalHold) return true;
    return externalHoldRecords().some((h) => posMatch(h.po, poText));
  }
  // Dedicated Day 3+ pages. Any other company name lands on Other Companies.
  function holdPageKey(company) {
    const pages = [
      ["hanger", /hanger/i],
      ["union", /kempf/i],
      ["formotion", /formotion/i],
      ["elizur", /elizur/i],
      ["horizon", /horizon/i],
      ["upperline", /upperline/i],
      ["curalta", /curalta/i],
    ];
    const hit = pages.find(([, re]) => re.test(company || ""));
    return hit ? hit[0] : "others";
  }
  function listedTatRows() {
    return []
      .concat(state.hanger, state.union, state.formotion, state.elizur, state.horizon, state.upperline, state.curalta)
      .concat((state.others || []).filter((r) => !othersSkipped(r)));
  }
  function holdAsTatRow(hold, cols) {
    const o = { _externalHold: true };
    cols.forEach((c) => { o[c] = ""; });
    const poCol = cols.find((c) => isPoCol(c));
    if (poCol) o[poCol] = hold.po;
    const put = (re, value) => {
      const c = cols.find((name) => re.test(name));
      if (c && value) o[c] = value;
    };
    put(/^factory$/i, holdField(hold.row, /^factory$/i));
    put(/patient/i, holdField(hold.row, /^patient$/i));
    put(/clinician/i, holdField(hold.row, /^clinician$/i));
    put(/^company(_name)?$/i, hold.company);
    put(/authorization_date/i, holdField(hold.row, /authorization_date/i));
    put(/^station$/i, holdField(hold.row, /^held from$/i) || "On Hold External");
    put(/^station_group$/i, "On Hold");
    return o;
  }
  function withExternalHolds(pageKey, rows, cols) {
    const list = rows || [];
    const listed = listedTatRows();
    const extras = externalHoldRecords()
      .filter((h) => holdPageKey(h.company) === pageKey)
      .filter((h) => !listed.some((r) => posMatch(rowPo(r), h.po)))
      .map((h) => holdAsTatRow(h, cols));
    return list.concat(extras);
  }
  function renderCompanyTat(pageId, rows, cols, suffix, pageKey) {
    const useCols = cols && cols.length ? cols : ["factory", "po_number", "station", "patient_name", "clinician_name"];
    const merged = withExternalHolds(pageKey, rows, useCols);
    if (!(cols && cols.length) && !merged.length) {
      renderTat(pageId, rows || [], cols || [], suffix);
      return;
    }
    renderTat(pageId, merged, useCols, suffix);
  }
  function renderHanger() { renderCompanyTat("page-hanger", state.hanger, state.hangerCols, "Hanger Day 3+ TAT", "hanger"); }
  function renderUnion() { renderCompanyTat("page-union", state.union, state.unionCols, "Kempf Day 3+ TAT", "union"); }
  function renderFormotion() { renderCompanyTat("page-formotion", state.formotion, state.formotionCols, "Formotion Day 3+ TAT", "formotion"); }
  function renderElizur() { renderCompanyTat("page-elizur", state.elizur, state.elizurCols, "Elizur Day 3+ TAT", "elizur"); }
  function renderHorizon() { renderCompanyTat("page-horizon", state.horizon, state.horizonCols, "Horizon Day 3+ TAT", "horizon"); }
  function renderUpperline() { renderCompanyTat("page-upperline", state.upperline, state.upperlineCols, "Upperline Day 3+ TAT", "upperline"); }
  function renderCuralta() { renderCompanyTat("page-curalta", state.curalta, state.curaltaCols, "Curalta Day 1+ TAT", "curalta"); }

  const OTHERS_COMPANY_KEY = "ops-standup:othersCompany";
  function othersCell(row, name) {
    return String(row[name] == null ? "" : row[name]).trim().toLowerCase().replace(/[_-]+/g, " ");
  }
  // Other Companies only. Toe fillers sit at Anodyne (factory TOE_FILLER).
  // Auth pending is authorization_status PENDING. Both stay on the Sheet.
  function othersSkipped(row) {
    const stationBits = [othersCell(row, "factory"), othersCell(row, "station"), othersCell(row, "sub_status")];
    if (stationBits.some((v) => v === "toe filler" || v === "anodyne factory")) return true;
    const auth = othersCell(row, "authorization_status");
    return auth === "pending" || auth === "auth pending" || auth === "authorization pending";
  }
  function renderOthers() {
    const tatRows = (state.others || []).filter((r) => !othersSkipped(r));
    const sheetCols = state.othersCols || [];
    const fallbackCols = ["company_name", "factory", "po_number", "station", "patient_name", "clinician_name"];
    const allCols = sheetCols.length ? sheetCols : fallbackCols;
    const allRows = withExternalHolds("others", tatRows, allCols);
    if (!sheetCols.length && !allRows.length) {
      renderTat("page-others", state.others || [], sheetCols, "Other Companies Day 3+");
      return;
    }
    const names = [...new Set(allRows.map((r) => String(r.company_name || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    let chosen = "";
    try { chosen = localStorage.getItem(OTHERS_COMPANY_KEY) || ""; } catch (_) { chosen = ""; }
    if (chosen && !names.includes(chosen)) chosen = "";
    const rows = chosen ? allRows.filter((r) => String(r.company_name || "").trim() === chosen) : allRows;
    const hidden = new Set(chosen ? ["company_name", "company_slug"] : ["company_slug"]);
    let cols = allCols.filter((c) => !hidden.has(c));
    if (!chosen && cols.includes("company_name")) cols = ["company_name"].concat(cols.filter((c) => c !== "company_name"));
    renderTat("page-others", rows, cols, "Other Companies Day 3+");
    const host = $("page-others");
    const options = [`<option value="">All other companies</option>`].concat(names.map((n) => `<option value="${esc(n)}"${n === chosen ? " selected" : ""}>${esc(n)}</option>`));
    const countLabel = `${rows.length} ${rows.length === 1 ? "order" : "orders"} at day 3+`;
    const bar = el(`<div class="others-bar"><label>Company <select>${options.join("")}</select></label><span class="muted">${countLabel}</span></div>`);
    bar.querySelector("select").onchange = (e) => {
      const value = e.target.value;
      try {
        if (value) localStorage.setItem(OTHERS_COMPANY_KEY, value);
        else localStorage.removeItem(OTHERS_COMPANY_KEY);
      } catch (_) { /* the list still filters for this visit */ }
      renderOthers();
    };
    host.insertBefore(bar, host.firstChild);
  }

  // ───────────────────────── OTS Report / TAT Report ─────────────────────────
  // Same rows and columns as the Sheet, in the Sheet's order. Each heading
  // sorts A→Z / Z→A and filters by value or by text, like the Sheet's filter.
  // Rows are never changed here. A note goes into that row's Notes column.
  function reportNumeric(col, rows) {
    const vals = rows.map((r) => String(r[col] == null ? "" : r[col]).trim()).filter(Boolean);
    return vals.length > 0 && vals.every((v) => num(v) !== null);
  }
  function reportValue(r, c) { return String(r[c] == null ? "" : r[c]); }
  function reportFiltered(rep) {
    const q = rep.query.trim().toLowerCase();
    const active = Object.entries(rep.filters).filter(([, f]) => f && ((f.values && f.values.size) || (f.text && f.text.trim())));
    return rep.rows.filter((r) => {
      if (q && !rep.cols.some((c) => reportValue(r, c).toLowerCase().includes(q))) return false;
      return active.every(([c, f]) => {
        const v = reportValue(r, c);
        if (f.values && f.values.size && !f.values.has(v)) return false;
        if (f.text && f.text.trim() && !v.toLowerCase().includes(f.text.trim().toLowerCase())) return false;
        return true;
      });
    });
  }
  function reportSorted(rep, rows) {
    const col = rep.sort.col;
    if (!col) return rows;
    const numeric = reportNumeric(col, rep.rows);
    const dir = rep.sort.dir || 1;
    return rows.map((r, i) => ({ r, i })).sort((a, b) => compareHoldCells(a.r, b.r, col, numeric, dir) || (a.i - b.i)).map((x) => x.r);
  }
  function closeFilterMenu() {
    const open = document.querySelector(".filter-menu");
    if (open) open.remove();
    document.removeEventListener("mousedown", closeFilterMenu._outside, true);
  }
  function openFilterMenu(anchor, rep, col, rerender) {
    closeFilterMenu();
    const f = rep.filters[col] || { values: new Set(), text: "" };
    const counts = new Map();
    rep.rows.forEach((r) => { const v = reportValue(r, col); counts.set(v, (counts.get(v) || 0) + 1); });
    const numeric = reportNumeric(col, rep.rows);
    const values = [...counts.keys()].sort((a, b) => {
      if (numeric) return (num(a) || 0) - (num(b) || 0);
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    });
    const menu = el(`<div class="filter-menu" role="dialog" aria-label="Filter ${esc(col)}">
      <div class="fm-head"><b>${esc(col)}</b></div>
      <div class="fm-sort">
        <button type="button" class="linklike" data-dir="1">Sort A → Z</button>
        <button type="button" class="linklike" data-dir="-1">Sort Z → A</button>
        <button type="button" class="linklike" data-dir="0">Clear sort</button>
      </div>
      <label class="fm-label">Filter by text<input type="text" class="fm-text" placeholder="contains…"></label>
      <div class="fm-label">Filter by values
        <span class="fm-links"><button type="button" class="linklike fm-all">Select all</button> · <button type="button" class="linklike fm-none">Clear</button></span>
      </div>
      <input type="text" class="fm-search" placeholder="Search values">
      <div class="fm-values"></div>
      <div class="row"><button type="button" class="btn ghost fm-cancel">Cancel</button><button type="button" class="btn primary fm-ok">OK</button></div>
    </div>`);
    const textIn = menu.querySelector(".fm-text");
    textIn.value = f.text || "";
    const list = menu.querySelector(".fm-values");
    const picked = new Set(f.values || []);
    const everything = picked.size === 0;
    const boxes = values.map((v) => {
      const row = el(`<label class="fm-value"><input type="checkbox"> <span>${v === "" ? "<i>(blank)</i>" : esc(v)}</span> <span class="fm-count">${counts.get(v)}</span></label>`);
      const cb = row.querySelector("input");
      cb.checked = everything || picked.has(v);
      cb.dataset.value = v;
      list.appendChild(row);
      return { row, cb, v };
    });
    menu.querySelector(".fm-search").addEventListener("input", (e) => {
      const s = e.target.value.toLowerCase();
      boxes.forEach((b) => { b.row.hidden = s && !b.v.toLowerCase().includes(s); });
    });
    menu.querySelector(".fm-all").onclick = () => boxes.forEach((b) => { if (!b.row.hidden) b.cb.checked = true; });
    menu.querySelector(".fm-none").onclick = () => boxes.forEach((b) => { if (!b.row.hidden) b.cb.checked = false; });
    menu.querySelectorAll(".fm-sort button").forEach((b) => {
      b.onclick = () => {
        const d = Number(b.dataset.dir);
        rep.sort = d ? { col: col, dir: d } : { col: "", dir: 1 };
        closeFilterMenu();
        rerender();
      };
    });
    menu.querySelector(".fm-cancel").onclick = closeFilterMenu;
    menu.querySelector(".fm-ok").onclick = () => {
      const chosen = boxes.filter((b) => b.cb.checked).map((b) => b.v);
      const all = chosen.length === boxes.length;
      rep.filters[col] = { values: all ? new Set() : new Set(chosen), text: textIn.value };
      closeFilterMenu();
      rerender();
    };
    menu.addEventListener("mousedown", (e) => e.stopPropagation());
    document.body.appendChild(menu);
    const rect = anchor.getBoundingClientRect();
    const w = menu.offsetWidth || 280;
    menu.style.top = Math.min(window.innerHeight - menu.offsetHeight - 8, rect.bottom + 4) + "px";
    menu.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.left)) + "px";
    closeFilterMenu._outside = (e) => { if (!menu.contains(e.target)) closeFilterMenu(); };
    setTimeout(() => document.addEventListener("mousedown", closeFilterMenu._outside, true), 0);
    menu.querySelector(".fm-search").focus();
  }
  function renderReport(pageId, key) {
    const host = $(pageId);
    const rep = state.reports[key];
    if (!host) return;
    host.innerHTML = "";
    if (!rep || !rep.cols.length) {
      host.appendChild(el(`<div class="empty">No ${esc(rep ? rep.suffix : key)} tab in this Sheet.</div>`));
      return;
    }
    const rerender = () => renderReport(pageId, key);
    const cols = rep.cols.filter((c) => !isNoteHeader(c));
    const shown = reportSorted(rep, reportFiltered(rep));
    const activeFilters = Object.entries(rep.filters).filter(([, f]) => f && ((f.values && f.values.size) || (f.text && f.text.trim()))).map(([c]) => c);
    const head = el(`<div class="page-head"><h2>${esc(rep.tab || rep.suffix)}</h2><span class="legend">${shown.length} of ${rep.rows.length} rows. Same columns as the Sheet. Click ▾ on a heading to sort or filter. Click the heading to sort.</span></div>`);
    host.appendChild(head);
    const bar = el(`<div class="report-bar"><input type="search" class="report-search" placeholder="Search every column"><span class="report-chips"></span><button type="button" class="linklike report-reset">Clear sort and filters</button></div>`);
    const search = bar.querySelector(".report-search");
    search.value = rep.query;
    let timer = null;
    search.addEventListener("input", () => {
      rep.query = search.value;
      clearTimeout(timer);
      timer = setTimeout(() => { rerender(); const again = host.querySelector(".report-search"); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } }, 200);
    });
    const chips = bar.querySelector(".report-chips");
    activeFilters.forEach((c) => {
      const chip = el(`<button type="button" class="chip" title="Remove this filter">${esc(c)} ×</button>`);
      chip.onclick = () => { delete rep.filters[c]; rerender(); };
      chips.appendChild(chip);
    });
    if (rep.sort.col) {
      const chip = el(`<button type="button" class="chip" title="Clear sort">Sorted by ${esc(rep.sort.col)} ${rep.sort.dir < 0 ? "Z → A" : "A → Z"} ×</button>`);
      chip.onclick = () => { rep.sort = { col: "", dir: 1 }; rerender(); };
      chips.appendChild(chip);
    }
    bar.querySelector(".report-reset").onclick = () => { rep.sort = { col: "", dir: 1 }; rep.filters = {}; rep.query = ""; rerender(); };
    host.appendChild(bar);

    const wbIndex = workbenchIndex();
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = document.createElement("table");
    table.className = "grid report";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    cols.forEach((c) => {
      const th = document.createElement("th");
      th.className = "report-head";
      if (rep.sort.col === c) th.classList.add("sorted");
      if (activeFilters.includes(c)) th.classList.add("filtered");
      const label = el(`<button type="button" class="colhead-btn"><span>${esc(c)}</span><span class="mark">${rep.sort.col === c ? (rep.sort.dir < 0 ? "▼" : "▲") : ""}</span></button>`);
      label.onclick = () => {
        if (rep.sort.col === c) rep.sort.dir = -rep.sort.dir;
        else rep.sort = { col: c, dir: 1 };
        rerender();
      };
      const menuBtn = el(`<button type="button" class="filter-btn" title="Sort or filter ${esc(c)}" aria-label="Sort or filter ${esc(c)}">▾</button>`);
      menuBtn.onclick = (e) => { e.stopPropagation(); openFilterMenu(menuBtn, rep, c, rerender); };
      th.append(label, menuBtn);
      hr.appendChild(th);
    });
    const noteTh = document.createElement("th");
    noteTh.textContent = "Notes";
    hr.appendChild(noteTh);
    thead.appendChild(hr);
    const tb = document.createElement("tbody");
    const numericCols = new Set(cols.filter((c) => reportNumeric(c, rep.rows)));
    shown.forEach((r) => {
      const tr = document.createElement("tr");
      cols.forEach((c) => {
        const td = document.createElement("td");
        const text = reportValue(r, c);
        if (numericCols.has(c)) td.classList.add("num");
        const wb = text && isPoCol(c) ? holdWorkbench(r, text, wbIndex) : "";
        if (wb) {
          const a = document.createElement("a");
          a.href = `${CFG.WORKBENCH_BASE}/${encodeURIComponent(wb)}`;
          a.target = "_blank";
          a.rel = "noopener";
          a.className = "po-link";
          a.textContent = text;
          a.title = "Open the workbench for " + text;
          td.appendChild(a);
        } else {
          td.textContent = text;
          if (text) td.title = text;
        }
        tr.appendChild(td);
      });
      const noteTd = document.createElement("td");
      noteTd.className = "notecell";
      const placeholder = "Note on " + (r.po_number || "this row");
      const paint = () => {
        const ns = notesOnRow(r, rep.cols);
        fillNotes(noteTd, ns, paint, placeholder);
        noteTd.classList.toggle("empty", !ns.length);
      };
      paint();
      noteTd.addEventListener("click", (e) => {
        if (e.target.closest(".note-editor, .linklike, .note-entry")) return;
        showNoteEditor(noteTd, "", placeholder, paint, async (text) => {
          await addRowNote(rep.tab, rep.cols, r, text);
          toast("Note saved");
          paint();
        }, false);
      });
      tr.appendChild(noteTd);
      tb.appendChild(tr);
    });
    if (!shown.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = cols.length + 1;
      td.className = "empty-row";
      td.textContent = "No rows match these filters.";
      tr.appendChild(td);
      tb.appendChild(tr);
    }
    table.append(thead, tb);
    wrap.appendChild(table);
    host.appendChild(wrap);
  }
  function renderOts() { renderReport("page-ots", "ots"); }
  function renderTatReport() { renderReport("page-tat", "tat"); }

  // ───────────────────────── page 5: Company Volume Trends ─────────────────────────
  // The Sheet tab already has every week for every company. The table keeps
  // the present week and shows every column the Sheet has, with Orders as the
  // main number. Clicking a company opens its history: orders by week, the
  // fitted trend, a next-week read, and month totals. Nothing is written back.
  function volumeHeaderKey(col) {
    return String(col || "").toLowerCase().replace(/[_%]+/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  }
  function metricNum(v) {
    const s = String(v == null ? "" : v).trim().replace(/,/g, "");
    if (!s) return null;
    const m = s.match(/^([+-]?\d+(?:\.\d+)?)\s*%?$/);
    return m ? Number(m[1]) : null;
  }
  function looksLikeWeekLabel(v) {
    const s = String(v || "").trim();
    if (!s) return false;
    if (/\d{4}\s*[- ]?w\d{1,2}/i.test(s)) return true;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return true;
    if (/^\d{1,2}\/\d{1,2}(\/\d{2,4})?$/.test(s)) return true;
    if (/week/i.test(s)) return true;
    return false;
  }
  function columnShare(col, rows, pred) {
    const vals = rows.map((r) => String(r[col] == null ? "" : r[col]).trim()).filter(Boolean);
    if (!vals.length) return 0;
    return vals.filter(pred).length / vals.length;
  }
  function reportDateUtc() {
    const md = reportMonthDay();
    if (!md) {
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date());
      const y = Number(parts.find((p) => p.type === "year").value);
      const m = Number(parts.find((p) => p.type === "month").value);
      const d = Number(parts.find((p) => p.type === "day").value);
      return new Date(Date.UTC(y, m - 1, d));
    }
    return new Date(Date.UTC(chicagoYear(md.month), md.month - 1, md.day));
  }
  function mondayOf(date) {
    const monday = new Date(date.getTime());
    const day = monday.getUTCDay();
    monday.setUTCDate(monday.getUTCDate() + (day === 0 ? -6 : 1 - day));
    return monday;
  }
  function reportWeekWindow(report) {
    const monday = mondayOf(report);
    const start = new Date(monday.getTime());
    start.setUTCDate(start.getUTCDate() - 1);
    const end = new Date(monday.getTime());
    end.setUTCDate(end.getUTCDate() + 6);
    return { monday: monday, start: start, end: end };
  }
  function addDays(d, n) { const x = new Date(d.getTime()); x.setUTCDate(x.getUTCDate() + n); return x; }
  function formatMD(d) { return (d.getUTCMonth() + 1) + "/" + d.getUTCDate(); }
  function isoWeekMonday(year, week) {
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const day = jan4.getUTCDay() || 7;
    return addDays(jan4, (1 - day) + (week - 1) * 7);
  }
  function parseLooseDate(v, report) {
    const s = String(v || "").trim();
    let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (m) {
      let y = Number(m[3]);
      if (y < 100) y += 2000;
      return new Date(Date.UTC(y, Number(m[1]) - 1, Number(m[2])));
    }
    m = s.match(/^(\d{1,2})\/(\d{1,2})\b/);
    if (m && report) return new Date(Date.UTC(report.getUTCFullYear(), Number(m[1]) - 1, Number(m[2])));
    m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2})(?:,?\s*(\d{4}))?$/);
    if (m) {
      const t = Date.parse(m[1] + " " + m[2] + ", " + (m[3] || (report ? report.getUTCFullYear() : new Date().getUTCFullYear())) + " UTC");
      if (!isNaN(t)) return new Date(t);
    }
    return null;
  }
  // A Week cell → a sortable key plus (when the cell is a date) the Monday it
  // stands for. Week numbers with no date still sort, so the latest one wins.
  function weekOf(value, report) {
    const s = String(value == null ? "" : value).trim();
    if (!s) return null;
    const iso = s.match(/(\d{4})\s*[- ]?\s*w(\d{1,2})/i);
    if (iso) {
      const d = isoWeekMonday(Number(iso[1]), Number(iso[2]));
      return { key: d.getTime(), date: d, label: s };
    }
    const d = parseLooseDate(s, report);
    if (d) return { key: mondayOf(d).getTime(), date: mondayOf(d), label: s };
    const n = s.match(/(\d+(?:\.\d+)?)/);
    if (n) return { key: Number(n[1]), date: null, label: s };
    return null;
  }
  function assignVolumeCols(cols, rows, report) {
    const byKey = new Map();
    cols.forEach((c) => { const k = volumeHeaderKey(c); if (!byKey.has(k)) byKey.set(k, c); });
    const used = new Set();
    const share = (c, pred) => columnShare(c, rows, pred);
    function take(names) {
      for (let i = 0; i < names.length; i++) {
        const c = byKey.get(names[i]);
        if (c && !used.has(c)) { used.add(c); return c; }
      }
      return "";
    }
    let week = take(["week", "week start", "week of", "week ending", "report week", "week label", "week start date", "wk", "week beginning"]);
    if (week && share(week, (v) => weekOf(v, report) !== null) < 0.5) { used.delete(week); week = ""; }
    if (!week) {
      const cand = cols.find((c) => !used.has(c) && share(c, looksLikeWeekLabel) >= 0.6);
      if (cand) { week = cand; used.add(cand); }
    }
    let company = take(["company", "company name", "clinic", "clinic name", "account", "account name", "customer", "customer name", "client", "practice", "name"]);
    if (!company) {
      company = cols.find((c) => !used.has(c) && share(c, (v) => metricNum(v) === null && !looksLikeWeekLabel(v)) >= 0.8) || "";
      if (company) used.add(company);
    }
    const prev = take(["prev week", "previous week", "prior week", "last week", "prev week orders", "previous week orders", "prev"]);
    const wow = take(["wow change", "wow changes", "wow", "week over week", "wow pct", "wow change pct"]);
    const recent = take(["recent 4 weeks", "recent 4 week", "recent 4 wks", "last 4 weeks", "trailing 4 weeks", "recent 4"]);
    const prior = take(["prior 4 weeks", "prior 4 week", "prior 4 wks", "previous 4 weeks", "prior four weeks", "prior 4"]);
    const growth = take(["growth", "growth pct", "volume growth", "4 week growth", "4wk growth"]);
    let orders = take(["orders", "order count", "orders this week", "week orders", "this week", "this week orders", "current week", "week volume", "volume", "insoles", "qty", "count", "total orders", "total"]);
    if (!orders) {
      orders = cols.find((c) => !used.has(c) && share(c, (v) => metricNum(v) !== null) >= 0.8) || "";
      if (orders) used.add(orders);
    }
    return { week: week, company: company, orders: orders, prev: prev, wow: wow, recent: recent, prior: prior, growth: growth };
  }
  // Everything the page and the drawer need, computed once per render.
  function volumeModel() {
    const report = reportDateUtc();
    const picked = assignVolumeCols(state.volumeCols, state.volume, report);
    const rowWeek = new Map();
    const weeksByKey = new Map();
    state.volume.forEach((r) => {
      const w = picked.week ? weekOf(r[picked.week], report) : null;
      if (!w) return;
      rowWeek.set(r, w.key);
      if (!weeksByKey.has(w.key)) weeksByKey.set(w.key, w);
    });
    let weeks = [...weeksByKey.values()].sort((a, b) => a.key - b.key);
    let current = null;
    if (weeks.length) {
      const win = reportWeekWindow(report);
      const inWin = weeks.filter((w) => w.date && w.date >= win.start && w.date <= win.end);
      const before = weeks.filter((w) => w.date && w.date <= report);
      current = inWin.length ? inWin[inWin.length - 1] : before.length ? before[before.length - 1] : weeks[weeks.length - 1];
      // Rows for weeks after the present one stay on the Sheet and out of
      // every history, chart and month total here.
      weeks = weeks.filter((w) => w.key <= current.key);
    }
    const idx = current ? weeks.indexOf(current) : -1;
    const prevWeek = idx > 0 ? weeks[idx - 1] : null;
    const companyOf = (r) => String(picked.company ? r[picked.company] : "").trim();
    const ordersOf = (r) => { const n = picked.orders ? metricNum(r[picked.orders]) : null; return n == null ? 0 : n; };
    const rowsForWeek = (w) => (w ? state.volume.filter((r) => rowWeek.get(r) === w.key) : state.volume.slice());
    // Business days of the present week already in the pack. The pack is built
    // overnight, so a 9/29 pack carries orders through Monday 9/28.
    let bdIn = 5;
    let through = null;
    if (current && current.date) {
      through = addDays(report, -1);
      const end = addDays(current.date, 4);
      if (through >= end) bdIn = 5;
      else if (through < current.date) bdIn = 0;
      else {
        bdIn = 0;
        for (let d = current.date; d <= through; d = addDays(d, 1)) {
          if (pylonBizDay(d)) bdIn += 1;
        }
        bdIn = Math.min(5, bdIn);
      }
    }
    return { report: report, picked: picked, weeks: weeks, current: current, prevWeek: prevWeek, rowWeek: rowWeek, companyOf: companyOf, ordersOf: ordersOf, rowsForWeek: rowsForWeek, bdIn: bdIn, through: through };
  }
  // ALL Clinical and ALL Consumer are totals the Sheet already computed.
  // Adding them on top of the companies counts every order twice.
  // Diabetic and Functional are the same orders split by insole type.
  function isRollupRow(row) {
    return state.volumeCols.some((c) => {
      const s = String(row[c] == null ? "" : row[c]).trim().toLowerCase();
      return s === "all" || s.startsWith("all ");
    });
  }
  function rollupLabel(row) {
    return state.volumeCols.map((c) => String(row[c] == null ? "" : row[c]).trim().toLowerCase()).join(" ");
  }
  function rollupGroup(row) {
    const s = rollupLabel(row);
    if (/\bdiabetic\b/.test(s) || /\bfunctional\b/.test(s)) return "type";
    if (/\bclinical\b/.test(s) || /\bconsumer\b/.test(s)) return "audience";
    return "other";
  }
  function rollupSort(row) {
    const s = rollupLabel(row);
    if (/\bclinical\b/.test(s)) return 0;
    if (/\bconsumer\b/.test(s)) return 1;
    if (/\bdiabetic\b/.test(s)) return 0;
    if (/\bfunctional\b/.test(s)) return 1;
    return 2;
  }
  function volumeHistory(model, company) {
    return model.weeks.map((w) => {
      let orders = 0;
      let rows = 0;
      state.volume.forEach((r) => {
        if (isRollupRow(r)) return;
        if (model.rowWeek.get(r) !== w.key) return;
        if (company != null && model.companyOf(r) !== company) return;
        orders += model.ordersOf(r);
        rows += 1;
      });
      return { key: w.key, date: w.date, label: w.label, orders: orders, rows: rows, current: model.current && w.key === model.current.key };
    }).filter((h) => h.rows > 0 || h.current);
  }
  // New from the first week on the Sheet until one month after that week.
  function isNewCompany(model, name) {
    if (!model.current || !model.current.date) return false;
    const first = volumeHistory(model, name).find((h) => h.date && h.rows > 0);
    if (!first) return false;
    const end = new Date(Date.UTC(first.date.getUTCFullYear(), first.date.getUTCMonth() + 1, first.date.getUTCDate()));
    return model.current.date < end;
  }
  function linearFit(ys) {
    const n = ys.length;
    if (n < 2) return { slope: 0, intercept: ys[0] || 0 };
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    ys.forEach((y, x) => { sx += x; sy += y; sxx += x * x; sxy += x * y; });
    const den = n * sxx - sx * sx;
    const slope = den ? (n * sxy - sx * sy) / den : 0;
    return { slope: slope, intercept: (sy - slope * sx) / n };
  }
  function pctChange(now, before) {
    if (before == null || now == null || !before) return null;
    return (now - before) / before * 100;
  }
  function fmtPct(p, digits) {
    if (p == null || !isFinite(p)) return "—";
    const d = digits == null ? 1 : digits;
    return (p > 0 ? "+" : "") + p.toFixed(d) + "%";
  }
  function fmtInt(n) { return n == null ? "—" : Math.round(n).toLocaleString("en-US"); }
  function signClass(n) { return n > 0 ? "vol-up" : n < 0 ? "vol-down" : "vol-flat"; }
  function weekLabelOf(w) { return w ? (w.date ? "week of " + formatMD(w.date) : w.label) : ""; }
  function sum(arr) { return arr.reduce((a, b) => a + b, 0); }
  // The numbers the drawer leads with. A single Sheet row keeps the Sheet's own
  // Prev Week / WoW / 4-week values. Several rows (or All companies) are summed
  // from Orders so every company is measured the same way.
  function volumeStats(model, hist, sheetRows) {
    const n = hist.length;
    const cur = hist.findIndex((h) => h.current);
    const i = cur >= 0 ? cur : n - 1;
    const thisWeek = i >= 0 ? hist[i].orders : 0;
    const prevWeek = i > 0 ? hist[i - 1].orders : null;
    const recent4 = i >= 0 ? sum(hist.slice(Math.max(0, i - 3), i + 1).map((h) => h.orders)) : null;
    const prior4 = i >= 4 ? sum(hist.slice(Math.max(0, i - 7), i - 3).map((h) => h.orders)) : null;
    const out = {
      thisWeek: thisWeek, prevWeek: prevWeek, wow: pctChange(thisWeek, prevWeek),
      recent4: recent4, prior4: prior4, growth: pctChange(recent4, prior4), fromSheet: false,
    };
    const p = model.picked;
    if (sheetRows.length === 1) {
      const r = sheetRows[0];
      const pick = (col, fallback) => { const v = col ? metricNum(r[col]) : null; return v == null ? fallback : v; };
      out.thisWeek = pick(p.orders, thisWeek);
      out.prevWeek = pick(p.prev, prevWeek);
      out.wow = p.wow && metricNum(r[p.wow]) != null ? metricNum(r[p.wow]) : pctChange(out.thisWeek, out.prevWeek);
      out.recent4 = pick(p.recent, recent4);
      out.prior4 = pick(p.prior, prior4);
      out.growth = p.growth && metricNum(r[p.growth]) != null ? metricNum(r[p.growth]) : pctChange(out.recent4, out.prior4);
      out.fromSheet = true;
    }
    // Trend over the last 8 weeks and the read for next week.
    const tail = hist.slice(Math.max(0, i - 7), i + 1).map((h) => h.orders);
    const fit = linearFit(tail);
    out.slope = tail.length >= 3 ? fit.slope : 0;
    out.forecast = tail.length >= 3 ? Math.max(0, Math.round(fit.intercept + fit.slope * tail.length)) : null;
    out.fitStart = Math.max(0, i - 7);
    out.fit = fit;
    out.avg = n ? sum(hist.map((h) => h.orders)) / n : 0;
    const best = hist.reduce((b, h) => (!b || h.orders > b.orders ? h : b), null);
    out.best = best;
    let streak = 0;
    for (let k = i; k > 0; k--) {
      const d = hist[k].orders - hist[k - 1].orders;
      if (!d) break;
      if (streak === 0) streak = d > 0 ? 1 : -1;
      else if ((streak > 0) === (d > 0)) streak += d > 0 ? 1 : -1;
      else break;
    }
    out.streak = streak;
    let upOf4 = 0, cmp4 = 0;
    for (let k = Math.max(1, i - 3); k <= i; k++) { cmp4 += 1; if (hist[k].orders > hist[k - 1].orders) upOf4 += 1; }
    out.upOf4 = upOf4; out.cmp4 = cmp4;
    // Pace needs at least two business days in; one day is too thin to scale.
    out.pace = model.bdIn >= 2 && model.bdIn < 5 && model.current && model.current.date ? Math.round(out.thisWeek / model.bdIn * 5) : null;
    return out;
  }
  // Growth inside ±5% is noise, so it reads Steady. Beyond that, the 8-week
  // slope says whether the move is a trend or a one-week bump.
  const STEADY_BAND = 5;
  function volumeOutlook(stats) {
    const g = stats.growth;
    const wow = stats.wow;
    const up = stats.slope > 0;
    const down = stats.slope < 0;
    if (g != null) {
      if (Math.abs(g) < STEADY_BAND) return { kind: "steady", text: "Steady" };
      if (g > 0 && up) return { kind: "grow", text: "Likely to grow" };
      if (g > 0) return { kind: "grow", text: "Up, trend flat" };
      if (g < 0 && down) return { kind: "slow", text: "Likely to slow" };
      return { kind: "slow", text: "Down, trend holding" };
    }
    if (wow != null) {
      if (Math.abs(wow) < STEADY_BAND) return { kind: "steady", text: "Steady" };
      if (wow > 0 && up) return { kind: "grow", text: "Likely to grow" };
      if (wow > 0) return { kind: "grow", text: "Up this week" };
      if (wow < 0 && down) return { kind: "slow", text: "Likely to slow" };
      return { kind: "slow", text: "Down this week" };
    }
    return { kind: "steady", text: "No history yet" };
  }
  function monthTotals(hist) {
    if (!hist.some((h) => h.date)) return [];
    const byMonth = new Map();
    hist.forEach((h) => {
      if (!h.date) return;
      const k = h.date.getUTCFullYear() * 100 + h.date.getUTCMonth();
      let m = byMonth.get(k);
      if (!m) {
        m = { key: k, label: h.date.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }), orders: 0, weeks: 0, partial: false };
        byMonth.set(k, m);
      }
      m.orders += h.orders; m.weeks += 1;
      if (h.current) m.partial = true;
    });
    const months = [...byMonth.values()].sort((a, b) => a.key - b.key);
    // Months compare on orders per week, so a month with one week on the
    // Sheet (or the month still running) is not read against a full one.
    months.forEach((m) => { m.perWeek = m.weeks ? m.orders / m.weeks : 0; });
    months.forEach((m, i) => { m.change = i > 0 ? pctChange(m.perWeek, months[i - 1].perWeek) : null; });
    return months;
  }
  function volumeChart(hist, stats) {
    const n = hist.length;
    const hasForecast = stats.forecast != null;
    const barW = n > 30 ? 12 : n > 18 ? 18 : 28;
    const gap = n > 30 ? 4 : 8;
    const left = 40, top = 28, plotH = 170, bottom = 40;
    const slots = n + (hasForecast ? 1 : 0);
    const width = left + slots * (barW + gap) + 16;
    const height = top + plotH + bottom;
    const max = Math.max(1, Math.max.apply(null, hist.map((h) => h.orders).concat([stats.forecast || 0])));
    const svg = svgEl("svg", { class: "vol-chart", viewBox: "0 0 " + width + " " + height, width: width, height: height, role: "img" });
    svg.appendChild(svgEl("title", {})).textContent = "Orders by week";
    const baseline = top + plotH;
    const yOf = (v) => baseline - Math.round((v / max) * (plotH - 10));
    const xOf = (i) => left + i * (barW + gap);
    [0, 0.5, 1].forEach((f) => {
      const y = yOf(max * f);
      svg.appendChild(svgEl("line", { x1: left - 4, y1: y, x2: width - 8, y2: y, class: f ? "vol-grid" : "trend-base" }));
      const t = svgEl("text", { x: left - 8, y: y + 4, class: "bar-time", "text-anchor": "end" });
      t.textContent = String(Math.round(max * f));
      svg.appendChild(t);
    });
    const every = Math.max(1, Math.ceil(n / 10));
    hist.forEach((h, i) => {
      const x = xOf(i);
      const y = yOf(h.orders);
      svg.appendChild(svgEl("rect", { x: x, y: y, width: barW, height: Math.max(baseline - y, h.orders ? 2 : 0), rx: 3, class: "vol-bar" + (h.current ? " current" : "") }));
      if (n <= 20 || h.current || h === stats.best) {
        const t = svgEl("text", { x: x + barW / 2, y: Math.max(14, y - 6), class: "bar-time", "text-anchor": "middle", stroke: "#fff", "stroke-width": "3", "paint-order": "stroke" });
        t.textContent = String(h.orders);
        svg.appendChild(t);
      }
      if (i % every === 0 || h.current || i === n - 1) {
        const d = svgEl("text", { x: x + barW / 2, y: baseline + 16, class: "bar-time", "text-anchor": "middle" });
        d.textContent = h.date ? formatMD(h.date) : h.label;
        svg.appendChild(d);
      }
    });
    if (stats.fit && n >= 3) {
      const s = stats.fitStart;
      const endIdx = hasForecast ? n : n - 1;
      const pts = [];
      for (let i = s; i <= endIdx; i++) {
        const v = stats.fit.intercept + stats.fit.slope * (i - s);
        pts.push((xOf(i) + barW / 2) + "," + yOf(Math.max(0, Math.min(max, v))));
      }
      svg.appendChild(svgEl("polyline", { points: pts.join(" "), class: "vol-trend" }));
    }
    if (hasForecast) {
      const x = xOf(n);
      const y = yOf(stats.forecast);
      svg.appendChild(svgEl("rect", { x: x, y: y, width: barW, height: Math.max(baseline - y, 2), rx: 3, class: "vol-bar forecast" }));
      const t = svgEl("text", { x: x + barW / 2, y: Math.max(14, y - 6), class: "bar-time", "text-anchor": "middle" });
      t.textContent = "~" + stats.forecast;
      svg.appendChild(t);
      const d = svgEl("text", { x: x + barW / 2, y: baseline + 16, class: "bar-time", "text-anchor": "middle" });
      d.textContent = "next";
      svg.appendChild(d);
    }
    return svg;
  }
  function volumeRead(model, stats, hist) {
    const out = [];
    const cur = model.current;
    const throughTxt = model.through && cur && cur.date ? (model.bdIn >= 5 ? "full week" : `through ${formatMD(model.through)}, ${model.bdIn} of 5 business days`) : "";
    out.push({ cls: "", text: `${weekLabelOf(cur) ? weekLabelOf(cur).replace(/^w/, "W") : "This week"}: ${fmtInt(stats.thisWeek)} orders${throughTxt ? " (" + throughTxt + ")" : ""}.` });
    if (stats.prevWeek != null) {
      const d = stats.thisWeek - stats.prevWeek;
      out.push({ cls: signClass(d), text: `${d >= 0 ? "Up" : "Down"} ${fmtInt(Math.abs(d))} vs ${weekLabelOf(model.prevWeek) || "the previous week"} (${fmtInt(stats.prevWeek)}), ${fmtPct(stats.wow)} week over week.` });
    }
    if (stats.pace != null && stats.prevWeek != null) {
      const vs = pctChange(stats.pace, stats.prevWeek);
      out.push({ cls: signClass(vs), text: `On pace for about ${fmtInt(stats.pace)} this week if the rest of Mon–Fri matches so far (${fmtPct(vs)} vs last week). Early read with ${model.bdIn} days in.` });
    }
    if (stats.recent4 != null && stats.prior4 != null) {
      out.push({ cls: signClass(stats.growth), text: `Recent 4 weeks ${fmtInt(stats.recent4)} vs prior 4 weeks ${fmtInt(stats.prior4)}: ${fmtPct(stats.growth)} growth.` });
    }
    if (stats.streak >= 2) out.push({ cls: "vol-up", text: `Up ${stats.streak} weeks in a row.` });
    else if (stats.streak <= -2) out.push({ cls: "vol-down", text: `Down ${-stats.streak} weeks in a row.` });
    else if (stats.cmp4 >= 2) out.push({ cls: "", text: `Up in ${stats.upOf4} of the last ${stats.cmp4} weeks.` });
    if (hist.length >= 2) {
      out.push({ cls: "", text: `Average ${fmtInt(stats.avg)} orders a week over ${hist.length} weeks on the Sheet${stats.best ? `; best week ${fmtInt(stats.best.orders)} (${stats.best.date ? formatMD(stats.best.date) : stats.best.label})` : ""}.` });
    }
    if (stats.forecast != null) {
      const perWeek = stats.slope;
      out.push({ cls: signClass(perWeek), text: `Next week read: about ${fmtInt(stats.forecast)} orders. The last ${Math.min(8, hist.length)} weeks trend ${perWeek >= 0 ? "+" : ""}${perWeek.toFixed(1)} orders a week.` });
    } else {
      out.push({ cls: "vol-flat", text: "Not enough weeks on the Sheet yet for a next-week read (needs 3)." });
    }
    return out;
  }
  function openVolumeDrawer(model, company) {
    clearDrawerCopy();
    const all = company == null;
    const hist = volumeHistory(model, all ? null : company);
    const sheetRows = model.rowsForWeek(model.current).filter((r) => all || model.companyOf(r) === company);
    const stats = volumeStats(model, hist, sheetRows);
    const outlook = volumeOutlook(stats);
    $("drawer-title").textContent = all ? "All companies" : company;
    if (!all && isNewCompany(model, company)) $("drawer-title").appendChild(el(` <span class="pill new">New</span>`));
    $("drawer-sub").textContent = `${weekLabelOf(model.current) ? "Week of " + formatMD(model.current.date || model.report) : "Present week"} · ${fmtInt(stats.thisWeek)} orders · ${fmtPct(stats.wow)} vs previous week`;
    const body = $("drawer-body"); body.innerHTML = "";

    const head = el(`<div class="vol-head"><span class="pill ${outlook.kind}">${esc(outlook.text)}</span><span class="muted">${stats.fromSheet ? "Prev week, WoW and 4-week numbers are the Sheet's own." : "Prev week, WoW and 4-week numbers are summed from Orders on the Sheet."}</span></div>`);
    body.appendChild(head);

    const tiles = [
      ["Orders this week", fmtInt(stats.thisWeek), ""],
      ["Prev week", fmtInt(stats.prevWeek), ""],
      ["WoW change", fmtPct(stats.wow), signClass(stats.wow)],
      ["Recent 4 weeks", fmtInt(stats.recent4), ""],
      ["Prior 4 weeks", fmtInt(stats.prior4), ""],
      ["Growth", fmtPct(stats.growth), signClass(stats.growth)],
    ];
    const grid = el(`<div class="vol-stats"></div>`);
    tiles.forEach(([k, v, cls]) => grid.appendChild(el(`<div class="vol-stat"><div class="k">${esc(k)}</div><div class="v ${cls}">${esc(v)}</div></div>`)));
    body.appendChild(grid);

    body.appendChild(el(`<div class="section-title">Read</div>`));
    const ul = el(`<ul class="vol-read"></ul>`);
    volumeRead(model, stats, hist).forEach((line) => ul.appendChild(el(`<li class="${line.cls}">${esc(line.text)}</li>`)));
    body.appendChild(ul);

    body.appendChild(el(`<div class="section-title">Orders by week</div>`));
    const card = el(`<div class="chart-card"></div>`);
    if (hist.length) {
      card.appendChild(volumeChart(hist, stats));
      card.appendChild(el(`<div class="muted small vol-key"><span class="sw cur"></span> present week &nbsp; <span class="sw bar"></span> earlier weeks &nbsp; <span class="sw fc"></span> next-week read &nbsp; <span class="sw tr"></span> trend over the last ${Math.min(8, hist.length)} weeks</div>`));
    } else {
      card.appendChild(el(`<div class="empty">No week rows on the Sheet for this company.</div>`));
    }
    body.appendChild(card);

    const months = monthTotals(hist);
    if (months.length) {
      body.appendChild(el(`<div class="section-title">By month</div>`));
      const t = el(`<table class="vol-table"><thead><tr><th>Month</th><th class="num">Orders</th><th class="num">Weeks</th><th class="num">Per week</th><th class="num">Per week vs prior month</th></tr></thead><tbody></tbody></table>`);
      const tb = t.querySelector("tbody");
      months.slice(-8).forEach((m) => {
        tb.appendChild(el(`<tr><td>${esc(m.label)}${m.partial ? ' <span class="muted">(so far)</span>' : ""}</td><td class="num">${fmtInt(m.orders)}</td><td class="num">${m.weeks}</td><td class="num">${fmtInt(m.perWeek)}</td><td class="num ${signClass(m.change)}">${fmtPct(m.change, 0)}</td></tr>`));
      });
      body.appendChild(t);
    }

    if (sheetRows.length && !all) {
      body.appendChild(el(`<div class="section-title">On the Sheet this week</div>`));
      sheetRows.forEach((r) => {
        const dl = el(`<div class="po-card vol-row"></div>`);
        state.volumeCols.forEach((c) => {
          const v = r[c] == null ? "" : String(r[c]);
          if (v === "") return;
          dl.appendChild(el(`<div class="kv"><span class="k">${esc(c)}</span><span class="v">${esc(v)}</span></div>`));
        });
        body.appendChild(dl);
      });
    }
    if (all) {
      body.appendChild(el(`<div class="section-title">Companies this week</div>`));
      const list = el(`<table class="vol-table"><thead><tr><th>Company</th><th class="num">Orders</th><th class="num">Prev week</th><th class="num">WoW</th><th>Outlook</th></tr></thead><tbody></tbody></table>`);
      const tb = list.querySelector("tbody");
      const names = [...new Set(model.rowsForWeek(model.current).filter((r) => !isRollupRow(r)).map(model.companyOf))].filter(Boolean);
      const items = names.map((name) => {
        const h = volumeHistory(model, name);
        const s = volumeStats(model, h, model.rowsForWeek(model.current).filter((r) => model.companyOf(r) === name));
        return { name: name, s: s, o: volumeOutlook(s) };
      }).sort((a, b) => b.s.thisWeek - a.s.thisWeek);
      items.forEach((it) => {
        const tr = el(`<tr><td><button type="button" class="linklike">${esc(it.name)}</button>${isNewCompany(model, it.name) ? ' <span class="pill new">New</span>' : ""}</td><td class="num">${fmtInt(it.s.thisWeek)}</td><td class="num">${fmtInt(it.s.prevWeek)}</td><td class="num ${signClass(it.s.wow)}">${fmtPct(it.s.wow)}</td><td><span class="pill ${it.o.kind}">${esc(it.o.text)}</span></td></tr>`);
        tr.querySelector("button").onclick = () => openVolumeDrawer(model, it.name);
        tb.appendChild(tr);
      });
      body.appendChild(list);
    }
    $("drawer").hidden = false; $("scrim").hidden = false;
    $("drawer-body").scrollTop = 0;
  }
  function renderVolume() {
    const host = $("page-volume");
    if (!host) return;
    host.innerHTML = "";
    if (!state.volumeCols.length) {
      host.appendChild(el(`<div class="empty">No Company Volume Trends tab in this Sheet.</div>`));
      return;
    }
    const model = volumeModel();
    const p = model.picked;
    const rows = model.rowsForWeek(model.current);
    const pack = reportMonthDay();
    const packLabel = pack ? (pack.month + "/" + pack.day) : "today";
    if (!rows.length) {
      host.appendChild(el(`<div class="page-head"><h2>Company Volume Trends</h2></div>`));
      host.appendChild(el(`<div class="empty">No rows on the Sheet for the present week (pack ${esc(packLabel)}).${p.week ? "" : " No Week column was found; headers are " + esc(state.volumeCols.join(", ")) + "."}</div>`));
      return;
    }
    const companyRows = rows.filter((r) => !isRollupRow(r));
    const rollupRows = rows.filter(isRollupRow);
    const weekTxt = model.current ? (model.current.date ? `Week of ${formatMD(model.current.date)}–${formatMD(addDays(model.current.date, 4))}` : `Week ${esc(model.current.label)}`) : "All rows";
    const prevTxt = model.prevWeek ? ` compared with ${weekLabelOf(model.prevWeek)}` : "";
    const throughTxt = model.through && model.current && model.current.date ? (model.bdIn >= 5 ? "" : `, ${model.bdIn} of 5 business days in (through ${formatMD(model.through)})`) : "";
    const hidden = state.volume.length - rows.length;
    const legend = `${weekTxt} (pack ${packLabel})${prevTxt}${throughTxt}. ${companyRows.length} ${companyRows.length === 1 ? "company" : "companies"}`
      + (rollupRows.length ? ". Clinical and Consumer, then Diabetic and Functional, sit in their own boxes and stay out of the company total." : "")
      + (hidden ? ` ${hidden} other-week ${hidden === 1 ? "row stays" : "rows stay"} on the Sheet.` : "")
      + " Click a company for its history and next-week read.";
    host.appendChild(el(`<div class="page-head"><h2>Company Volume Trends</h2><span class="legend">${legend}</span></div>`));

    // Overview sums companies only. ALL Clinical / ALL Consumer stay out.
    const allHist = volumeHistory(model, null);
    const allStats = volumeStats(model, allHist, []);
    const companies = [...new Set(companyRows.map(model.companyOf))].filter(Boolean);
    const perCompany = companies.map((name) => {
      const h = volumeHistory(model, name);
      const own = companyRows.filter((r) => model.companyOf(r) === name);
      const s = volumeStats(model, h, own);
      return { name: name, stats: s, outlook: volumeOutlook(s), isNew: isNewCompany(model, name) };
    });
    const rising = perCompany.filter((c) => c.outlook.kind === "grow").length;
    const falling = perCompany.filter((c) => c.outlook.kind === "slow").length;
    const strip = el(`<div class="vol-overview"></div>`);
    const total = el(`<button type="button" class="vol-card clickable"><div class="k">All companies · orders this week</div><div class="v">${fmtInt(allStats.thisWeek)}</div><div class="d ${signClass(allStats.wow)}">${fmtPct(allStats.wow)} vs ${weekLabelOf(model.prevWeek) || "previous week"} (${fmtInt(allStats.prevWeek)})</div></button>`);
    total.title = "Open the overall history";
    total.onclick = () => openVolumeDrawer(model, null);
    strip.appendChild(total);
    strip.appendChild(el(`<div class="vol-card"><div class="k">Recent 4 vs prior 4 weeks</div><div class="v ${signClass(allStats.growth)}">${fmtPct(allStats.growth)}</div><div class="d muted">${fmtInt(allStats.recent4)} vs ${fmtInt(allStats.prior4)}</div></div>`));
    strip.appendChild(el(`<div class="vol-card"><div class="k">Next week read</div><div class="v">${allStats.forecast == null ? "—" : "~" + fmtInt(allStats.forecast)}</div><div class="d muted">from the last ${Math.min(8, allHist.length)} weeks</div></div>`));
    if (allStats.pace != null) {
      strip.appendChild(el(`<div class="vol-card"><div class="k">This week's pace</div><div class="v ${signClass(pctChange(allStats.pace, allStats.prevWeek))}">~${fmtInt(allStats.pace)}</div><div class="d muted">${model.bdIn} of 5 business days in · ${fmtPct(pctChange(allStats.pace, allStats.prevWeek))} vs last week</div></div>`));
    }
    const newCount = perCompany.filter((c) => c.isNew).length;
    strip.appendChild(el(`<div class="vol-card"><div class="k">Companies</div><div class="v">${companies.length}</div><div class="d"><span class="vol-up">${rising} growing</span> · <span class="vol-down">${falling} slowing</span> · <span class="muted">${companies.length - rising - falling} steady</span>${newCount ? ` · <span class="pill new">${newCount} new</span>` : ""}</div></div>`));
    host.appendChild(strip);

    if (rollupRows.length) {
      const audience = rollupRows.filter((r) => rollupGroup(r) === "audience").sort((a, b) => rollupSort(a) - rollupSort(b));
      const types = rollupRows.filter((r) => rollupGroup(r) === "type").sort((a, b) => rollupSort(a) - rollupSort(b));
      const other = rollupRows.filter((r) => rollupGroup(r) === "other");
      const box = (title, note, list) => {
        const card = el(`<section class="vol-box"></section>`);
        card.appendChild(el(`<div class="section-title">${esc(title)}</div>`));
        card.appendChild(el(`<p class="muted vol-note">${esc(note)}</p>`));
        card.appendChild(volumeSheetTable(model, list, false));
        host.appendChild(card);
      };
      if (audience.length) box("Clinical and Consumer", "The week's orders, split by who they are for. These stay out of the company list.", audience);
      if (types.length) box("Diabetic and Functional", "The same week's orders, split by insole type.", types);
      if (other.length) box("Sheet totals", "Totals already on the Sheet. These stay out of the company list.", other);
    }

    // Table: every column the Sheet has, in Sheet order, plus Outlook.
    const cols = state.volumeCols.slice();
    const signed = new Set([p.wow, p.growth].filter(Boolean));
    host.appendChild(el(`<div class="section-title">Companies</div>`));
    companyRows.sort((a, b) => model.ordersOf(b) - model.ordersOf(a) || model.companyOf(a).localeCompare(model.companyOf(b)));
    host.appendChild(volumeSheetTable(model, companyRows, true));
  }
  function volumeSheetTable(model, list, withCompany) {
    const p = model.picked;
    const cols = state.volumeCols.slice();
    const signed = new Set([p.wow, p.growth].filter(Boolean));
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = document.createElement("table");
    table.className = "grid";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    cols.forEach((c) => {
      const th = document.createElement("th");
      th.textContent = c;
      if (c === p.orders) { th.classList.add("vol-main"); th.title = "The week's order count."; }
      hr.appendChild(th);
    });
    if (withCompany) {
      const outTh = document.createElement("th");
      outTh.textContent = "Outlook";
      hr.appendChild(outTh);
    }
    thead.appendChild(hr);
    const tb = document.createElement("tbody");
    list.forEach((r) => {
      const tr = document.createElement("tr");
      const name = model.companyOf(r);
      cols.forEach((c) => {
        const td = document.createElement("td");
        const text = r[c] == null ? "" : String(r[c]);
        const n = metricNum(text);
        if (withCompany && c === p.company && name) {
          td.className = "clickable";
          td.textContent = text;
          if (isNewCompany(model, name)) td.appendChild(el(` <span class="pill new">New</span>`));
          td.title = "Open this company's history";
          td.onclick = () => openVolumeDrawer(model, name);
        } else {
          td.textContent = text;
          if (n !== null) td.classList.add("num");
          if (c === p.orders) td.classList.add("vol-main");
          if (signed.has(c) && n > 0) td.classList.add("up");
          else if (signed.has(c) && n < 0) td.classList.add("down");
        }
        tr.appendChild(td);
      });
      if (withCompany) {
        const h = volumeHistory(model, name);
        const own = list.filter((row) => model.companyOf(row) === name);
        const info = name ? { stats: volumeStats(model, h, own), outlook: null } : null;
        if (info) info.outlook = volumeOutlook(info.stats);
        const td = document.createElement("td");
        if (info && info.outlook) {
          const pill = el(`<span class="pill ${info.outlook.kind}">${esc(info.outlook.text)}</span>`);
          if (info.stats.forecast != null) pill.title = `Next week read: about ${fmtInt(info.stats.forecast)} orders`;
          td.appendChild(pill);
        }
        tr.appendChild(td);
      }
      tb.appendChild(tr);
    });
    table.append(thead, tb);
    wrap.appendChild(table);
    return wrap;
  }

  // ───────────────────────── Handle Colors ─────────────────────────
  // Black handles, split by facility, with one CSV of every company.
  // The PO uses workbench_id. White rows have no handle reason.
  function handleText(row, name) {
    return String(row[name] == null ? "" : row[name]).trim();
  }
  function handleTone(row) {
    const h = handleText(row, "handle").toLowerCase();
    if (h === "black") return "black";
    if (h === "white") return "white";
    return "";
  }
  const HANDLE_DETAIL = [
    ["po_number", "PO"],
    ["handle", "Handle"],
    ["handle_reason", "Reason"],
    ["factory", "Factory"],
    ["station_group", "Station group"],
    ["status", "Status"],
    ["patient_name", "Patient"],
    ["clinician", "Clinician"],
    ["is_rush", "Rush"],
    ["shoe_order", "Shoe order"],
    ["created_reason", "Created reason"],
    ["rejection_detail", "Rejection detail"],
    ["authorization_date", "Authorization date"],
    ["go_live", "Go live"],
    ["station_entered", "Station entered"],
  ];
  const BLACK_EXPORT = [["company_name", "Company"]].concat(HANDLE_DETAIL);
  function facilityRank(name) {
    const k = String(name || "").trim().toUpperCase();
    if (k === "SOLEFORGE") return 0;
    if (k === "SOLEMATE") return 1;
    if (k === "TOE_FILLER" || k === "ANODYNE FACTORY") return 2;
    if (!k || k === "UNASSIGNED") return 9;
    return 5;
  }
  function handleByFacility(rows) {
    const map = new Map();
    (rows || []).forEach((r) => {
      const name = handleText(r, "factory") || "Unassigned";
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(r);
    });
    return [...map.entries()].sort((a, b) => facilityRank(a[0]) - facilityRank(b[0]) || a[0].localeCompare(b[0]));
  }
  function handleDatePrefix() {
    const src = String((findTab("Handle Colors") || state.title || "")).trim();
    const m = src.match(/(\d{1,2}_\d{1,2})/);
    return m ? m[1] : "";
  }
  function blackHandleFilename(factory) {
    const date = handleDatePrefix();
    const stem = factory ? `Black Handle ${factory}` : "Black Handle List";
    return `${date ? date + " " : ""}${stem}.csv`;
  }
  function csvCell(v) {
    const s = String(v == null ? "" : v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function downloadCsv(filename, cols, rows) {
    const lines = [cols.map(([, label]) => csvCell(label)).join(",")];
    rows.forEach((r) => lines.push(cols.map(([key]) => csvCell(handleText(r, key))).join(",")));
    const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function appendHandleTable(parent, rows, cols) {
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = document.createElement("table");
    table.className = "grid";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    cols.forEach(([, label]) => {
      const th = document.createElement("th");
      th.textContent = label;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    const tb = document.createElement("tbody");
    rows.forEach((r) => {
      const tr = document.createElement("tr");
      cols.forEach(([key]) => {
        const td = document.createElement("td");
        const text = handleText(r, key);
        if (key === "po_number") {
          const wb = handleText(r, "workbench_id");
          if (wb && text) {
            const a = document.createElement("a");
            a.href = `${CFG.WORKBENCH_BASE}/${encodeURIComponent(wb)}`;
            a.target = "_blank";
            a.rel = "noopener";
            a.className = "po-link";
            a.textContent = text;
            a.title = "Open the workbench for " + text;
            td.appendChild(a);
          } else {
            td.textContent = text;
          }
        } else if (key === "handle" && text) {
          const tone = handleTone(r);
          const tag = document.createElement("span");
          tag.className = "handle-tag" + (tone ? " " + tone : "");
          tag.textContent = text;
          td.appendChild(tag);
        } else {
          td.textContent = text;
          if (text) td.title = text;
        }
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    table.append(thead, tb);
    wrap.appendChild(table);
    parent.appendChild(wrap);
  }
  function appendBlackHandleLists(host, rows) {
    const black = (rows || []).filter((r) => handleTone(r) === "black")
      .sort((a, b) => handleText(a, "company_name").localeCompare(handleText(b, "company_name")) || handleText(a, "po_number").localeCompare(handleText(b, "po_number")));
    const block = el(`<section class="handle-black"></section>`);
    block.appendChild(el(`<div class="handle-block-head"><h3>Black handle list</h3></div>`));
    if (!black.length) {
      block.appendChild(el(`<div class="empty">No black handles in this Sheet.</div>`));
      host.appendChild(block);
      return;
    }
    handleByFacility(black).forEach(([factory, list]) => {
      block.appendChild(el(`<div class="handle-block-head"><h3>Black handle ${esc(factory)}</h3><span class="muted">${list.length} ${list.length === 1 ? "order" : "orders"}</span></div>`));
      appendHandleTable(block, list, [["company_name", "Company"]].concat(HANDLE_DETAIL.filter(([key]) => key !== "factory")));
    });
    host.appendChild(block);
  }
  function renderHandles() {
    const host = $("page-handles");
    if (!host) return;
    host.innerHTML = "";
    const rows = state.handles || [];
    const title = findTab("Handle Colors") || "Handle Colors";
    if (!state.handleCols.length) {
      host.appendChild(el(`<div class="empty">No Handle Colors tab in this Sheet.</div>`));
      return;
    }
    const blackRows = rows.filter((r) => handleTone(r) === "black")
      .sort((a, b) => handleText(a, "company_name").localeCompare(handleText(b, "company_name")) || handleText(a, "po_number").localeCompare(handleText(b, "po_number")));
    host.appendChild(el(
      `<div class="page-head"><h2>${esc(title)}</h2><span class="legend">${blackRows.length} black ${blackRows.length === 1 ? "handle" : "handles"}.</span></div>`
    ));
    appendBlackHandleLists(host, rows);
    const download = el(`<div class="handle-block-head handle-download"></div>`);
    const allBtn = el(`<button type="button" class="btn">Download CSV</button>`);
    allBtn.title = blackHandleFilename();
    allBtn.onclick = () => downloadCsv(blackHandleFilename(), BLACK_EXPORT, blackRows);
    download.appendChild(allBtn);
    host.appendChild(download);
  }

  // ───────────────────────── AFO (CPO Willowbrook) ─────────────────────────
  function findAfoTab(suffix) {
    // The nightly workbook renamed "<date> CPO Summary" to "<date> AFO Summary"; accept both.
    const names = suffix === "CPO Summary" ? ["AFO Summary", "CPO Summary"] : [suffix];
    for (const n of names) {
      const hit = state.afo.tabs.find((t) => t === n) || state.afo.tabs.find((t) => t.endsWith(" " + n));
      if (hit) return hit;
    }
    return null;
  }

  async function latestAfoId() {
    if (state.demo) return "demo-afo";
    const q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains 'CPO Willowbrook'";
    const url = "https://www.googleapis.com/drive/v3/files?pageSize=20&orderBy=createdTime desc"
      + "&fields=files(id,name,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true"
      + "&q=" + encodeURIComponent(q);
    const data = await api(url);
    const files = (data.files || []).filter((f) => /CPO Willowbrook/i.test(f.name || ""));
    files.sort((a, b) => String(b.createdTime || "").localeCompare(String(a.createdTime || "")));
    if (!files.length) return "";
    const looksLikeAfo = (tabs) => tabs.some((t) =>
      t === "AFO Submitted" || t === "AFO Authorized" || t === "AFO Completed" || t === "AFO Notes"
      || /(^| )(AFO|CPO) Summary$/.test(t)
    );
    for (const f of files) {
      try {
        const meta = await api(`${SHEETS_API}/${f.id}?fields=sheets.properties.title`);
        const tabs = (meta.sheets || []).map((s) => s.properties.title);
        if (looksLikeAfo(tabs)) return f.id;
      } catch (_) {}
    }
    return files[0].id;
  }

  async function listAfoPacks() {
    if (state.demo) {
      return state.afo.sheetId ? [{ id: state.afo.sheetId, label: packNightLabel(state.afo.title), date: packNightDate(state.afo.title, "") }] : [];
    }
    const q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains 'CPO Willowbrook'";
    const url = "https://www.googleapis.com/drive/v3/files?pageSize=40&orderBy=createdTime desc"
      + "&fields=files(id,name,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true"
      + "&q=" + encodeURIComponent(q);
    const data = await api(url);
    const files = (data.files || []).filter((f) => /^\d{1,2}_\d{1,2}\s+CPO Willowbrook\b/i.test(String(f.name || "").trim()));
    files.sort((a, b) => String(b.createdTime || "").localeCompare(String(a.createdTime || "")));
    const seen = new Set();
    const packs = [];
    files.forEach((f) => {
      const label = packNightLabel(f.name);
      if (seen.has(label)) return;
      seen.add(label);
      packs.push({ id: f.id, label: label, date: packNightDate(f.name, f.createdTime) });
    });
    return packs;
  }

  async function loadAfoSheet(sheetId) {
    const afo = state.afo;
    afo.sheetId = sheetId;
    afo.error = "";
    if (state.demo && window.OPS_STANDUP_DEMO && window.OPS_STANDUP_DEMO.afo) {
      const d = window.OPS_STANDUP_DEMO.afo;
      afo.title = d.title || "12_10 CPO Willowbrook";
      afo.tabs = Object.keys(d.tabs || {});
      const readDemo = (suffix) => {
        const name = findAfoTab(suffix);
        return name ? toObjects(d.tabs[name] || [], name) : { cols: [], rows: [] };
      };
      const sum = readDemo("CPO Summary"); afo.summary = sum.rows; afo.summaryCols = sum.cols;
      const sub = readDemo("AFO Submitted"); afo.submitted = sub.rows; afo.submittedCols = sub.cols;
      const auth = readDemo("AFO Authorized"); afo.authorized = auth.rows; afo.authorizedCols = auth.cols;
      const comp = readDemo("AFO Completed"); afo.completed = comp.rows; afo.completedCols = comp.cols;
      const notes = readDemo("AFO Notes"); afo.notes = notes.rows; afo.notesCols = notes.cols;
      afo.loaded = true;
      return;
    }
    const meta = await api(`${SHEETS_API}/${sheetId}?fields=properties.title,sheets.properties.title`);
    afo.title = (meta.properties && meta.properties.title) || "CPO Willowbrook";
    afo.tabs = (meta.sheets || []).map((s) => s.properties.title);
    const tSummary = findAfoTab("CPO Summary");
    const tSub = findAfoTab("AFO Submitted");
    const tAuth = findAfoTab("AFO Authorized");
    const tComp = findAfoTab("AFO Completed");
    const tNotes = findAfoTab("AFO Notes");
    const wanted = [tSummary, tSub, tAuth, tComp, tNotes].filter(Boolean);
    const byTab = {};
    if (wanted.length) {
      const ranges = wanted.map((t) => "ranges=" + encodeURIComponent(quoteTab(t))).join("&");
      const batch = await api(`${SHEETS_API}/${sheetId}/values:batchGet?${ranges}&valueRenderOption=FORMATTED_VALUE`);
      // Map by the returned range name, like loadSheet does, so order never matters.
      (batch.valueRanges || []).forEach((vr, i) => {
        const name = vr.range ? vr.range.split("!")[0].replace(/^'|'$/g, "").replace(/''/g, "'") : wanted[i];
        byTab[name] = vr.values || [];
      });
      wanted.forEach((t, i) => { if (!(t in byTab) && batch.valueRanges && batch.valueRanges[i]) byTab[t] = batch.valueRanges[i].values || []; });
    }
    afo.diag = wanted.map((t) => `${t}: ${(byTab[t] || []).length} row${(byTab[t] || []).length === 1 ? "" : "s"}`).join(" · ");
    const sum = toObjects(byTab[tSummary] || [], tSummary); afo.summary = sum.rows; afo.summaryCols = sum.cols;
    const sub = toObjects(byTab[tSub] || [], tSub); afo.submitted = sub.rows; afo.submittedCols = sub.cols;
    const auth = toObjects(byTab[tAuth] || [], tAuth); afo.authorized = auth.rows; afo.authorizedCols = auth.cols;
    const comp = toObjects(byTab[tComp] || [], tComp); afo.completed = comp.rows; afo.completedCols = comp.cols;
    const notes = toObjects(byTab[tNotes] || [], tNotes); afo.notes = notes.rows; afo.notesCols = notes.cols;
    afo.loaded = true;
  }

  function renderAfoSummary() {
    const host = $("page-afo-summary"); host.innerHTML = "";
    const afo = state.afo;
    if (afo.loading) { host.appendChild(el(`<div class="empty">Loading CPO Willowbrook workbook…</div>`)); return; }
    if (afo.error) { host.appendChild(el(`<div class="empty">${esc(afo.error)}</div>`)); return; }
    if (!afo.sheetId) { host.appendChild(el(`<div class="empty">No CPO Willowbrook workbook found in Drive yet. Tonight's run will create it with AFO Summary and the AFO tabs.</div>`)); return; }
    if (!afo.summary.length) {
      const tabs = afo.tabs.length ? afo.tabs.map((t) => `<code>${esc(t)}</code>`).join(", ") : "none";
      const found = findAfoTab("CPO Summary");
      host.appendChild(el(`<div class="empty">${found ? `The <code>${esc(found)}</code> tab came back empty` : "No AFO Summary tab"} in ${esc(afo.title)}.<br><span class="muted small">Tabs in this workbook: ${tabs}${afo.diag ? `<br>Rows read: ${esc(afo.diag)}` : ""}</span></div>`));
      return;
    }
    const cols = afo.summaryCols.filter((c) => !isNoteHeader(c));
    host.appendChild(el(`<div class="page-head"><h2>${esc(findAfoTab("CPO Summary") || "AFO Summary")}</h2><span class="legend">${afo.summary.length} rows</span></div>`));
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = el(`<table class="grid"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody></tbody></table>`);
    const tb = table.querySelector("tbody");
    afo.summary.forEach((r) => {
      const tr = document.createElement("tr");
      cols.forEach((c) => {
        const td = document.createElement("td");
        const v = r[c];
        td.textContent = v == null ? "" : v;
        if (c === "value" && num(v) !== null) td.className = "num";
        else if (c === "metric") td.className = "text";
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    wrap.appendChild(table);
    host.appendChild(wrap);
  }

  function renderAfoTable(hostId, tabSuffix, cols, rows, isAuth) {
    const host = $(hostId); host.innerHTML = "";
    const afo = state.afo;
    if (afo.loading) { host.appendChild(el(`<div class="empty">Loading CPO Willowbrook workbook…</div>`)); return; }
    if (afo.error) { host.appendChild(el(`<div class="empty">${esc(afo.error)}</div>`)); return; }
    if (!afo.sheetId) { host.appendChild(el(`<div class="empty">No CPO Willowbrook workbook found in Drive yet. Tonight's run will create it with ${esc(tabSuffix)}.</div>`)); return; }
    const title = findAfoTab(tabSuffix) || tabSuffix;
    const head = el(`<div class="page-head"><h2>${esc(title)}</h2></div>`);
    const toolbar = el(`<div class="afo-toolbar"></div>`);
    const countBadge = el(`<span class="afo-badge">${rows.length} ${rows.length === 1 ? "order" : "orders"}</span>`);
    toolbar.appendChild(countBadge);
    if (isAuth && rows.length) {
      const overCol = cols.find((c) => /over\s*8\s*bd/i.test(c));
      if (overCol) {
        const overN = rows.filter((r) => pylonYes(r[overCol]) || isTrue(r[overCol])).length;
        if (overN > 0) toolbar.appendChild(el(`<span class="afo-badge warn">${overN} over 8 BD</span>`));
      }
    }
    let query = "";
    const search = el(`<input type="search" class="afo-search" placeholder="Filter PO, company, patient, status…" aria-label="Filter ${esc(title)}">`);
    toolbar.appendChild(search);
    head.appendChild(toolbar);
    host.appendChild(head);

    if (!rows.length) {
      host.appendChild(el(`<div class="empty">No rows in ${esc(title)} for ${esc(afo.title)}.</div>`));
      return;
    }

    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = el(`<table class="grid"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody></tbody></table>`);
    const tb = table.querySelector("tbody");
    const overCol = isAuth ? cols.find((c) => /over\s*8\s*bd/i.test(c)) : null;

    const paint = () => {
      tb.innerHTML = "";
      const q = query.trim().toLowerCase();
      const filtered = q
        ? rows.filter((r) => cols.some((c) => String(r[c] == null ? "" : r[c]).toLowerCase().includes(q)))
        : rows;
      countBadge.textContent = q
        ? `${filtered.length} of ${rows.length} orders`
        : `${rows.length} ${rows.length === 1 ? "order" : "orders"}`;
      if (!filtered.length) {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td colspan="${cols.length}" class="empty">No matching orders.</td>`;
        tb.appendChild(tr);
        return;
      }
      filtered.forEach((r) => {
        const tr = document.createElement("tr");
        if (overCol && (pylonYes(r[overCol]) || isTrue(r[overCol]))) tr.classList.add("afo-over-sla");
        cols.forEach((c) => {
          const td = document.createElement("td");
          const v = r[c];
          td.textContent = v == null ? "" : v;
          if (/business days/i.test(c) && num(v) !== null) td.className = "num";
          tr.appendChild(td);
        });
        tb.appendChild(tr);
      });
    };
    search.addEventListener("input", () => { query = search.value; paint(); });
    paint();
    wrap.appendChild(table);
    host.appendChild(wrap);
  }

  function renderAfoNotes() {
    const host = $("page-afo-notes"); host.innerHTML = "";
    const afo = state.afo;
    if (afo.loading) { host.appendChild(el(`<div class="empty">Loading CPO Willowbrook workbook…</div>`)); return; }
    if (afo.error) { host.appendChild(el(`<div class="empty">${esc(afo.error)}</div>`)); return; }
    if (!afo.sheetId) { host.appendChild(el(`<div class="empty">No CPO Willowbrook workbook found in Drive yet.</div>`)); return; }
    const title = findAfoTab("AFO Notes") || "AFO Notes";
    host.appendChild(el(`<div class="page-head"><h2>${esc(title)}</h2></div>`));
    if (!afo.notes.length) { host.appendChild(el(`<div class="empty">No notes in ${esc(title)}.</div>`)); return; }
    const cols = afo.notesCols;
    const wrap = el(`<div class="grid-wrap"></div>`);
    const table = el(`<table class="grid"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody></tbody></table>`);
    const tb = table.querySelector("tbody");
    afo.notes.forEach((r) => {
      const tr = document.createElement("tr");
      cols.forEach((c) => {
        const td = document.createElement("td");
        td.textContent = r[c] == null ? "" : r[c];
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    wrap.appendChild(table);
    host.appendChild(wrap);
  }

  function renderAfoAll() {
    renderAfoSummary();
    renderAfoTable("page-afo-submitted", "AFO Submitted", state.afo.submittedCols, state.afo.submitted, false);
    renderAfoTable("page-afo-authorized", "AFO Authorized", state.afo.authorizedCols, state.afo.authorized, true);
    renderAfoTable("page-afo-completed", "AFO Completed", state.afo.completedCols, state.afo.completed, false);
    renderAfoNotes();
  }

  async function ensureAfoLoaded() {
    const afo = state.afo;
    if (afo.loaded || afo.loading) return;
    afo.loading = true;
    afo.error = "";
    renderAfoAll();
    try {
      const id = await latestAfoId();
      if (id) {
        await loadAfoSheet(id);
        try {
          const packs = await listAfoPacks();
          if (afo.sheetId && !packs.some((p) => p.id === afo.sheetId)) {
            packs.unshift({ id: afo.sheetId, label: packNightLabel(afo.title), date: packNightDate(afo.title, "") });
          }
          afo.packs = packs;
        } catch (_) {
          afo.packs = afo.sheetId ? [{ id: afo.sheetId, label: packNightLabel(afo.title), date: packNightDate(afo.title, "") }] : [];
        }
      } else {
        afo.loaded = true;
      }
    } catch (e) {
      afo.error = e.message || "Could not load the CPO Willowbrook workbook.";
    } finally {
      afo.loading = false;
      renderAfoAll();
      syncTopbarForMode();
    }
  }

  // ───────────────────────── HITL ─────────────────────────
  // Reads the nightly "{date} HITL Daily" workbook. Previous day and Previous
  // week use the same layout as that Sheet. A count opens the cases behind it,
  // grouped by day. A case opens the Intelligence case page.
  function findHitlTab(suffix) {
    return state.hitl.tabs.find((t) => t === suffix) || state.hitl.tabs.find((t) => t.endsWith(" " + suffix)) || null;
  }
  function hitlNorm(s) {
    return String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  }
  function hitlLink(cell) {
    const s = String(cell == null ? "" : cell).trim();
    const formula = s.match(/HYPERLINK\("([^"]+)"/i);
    if (formula) return formula[1];
    return /^https?:\/\//i.test(s) ? s : "";
  }
  function hitlYes(v) {
    return pylonYes(v) || isTrue(v);
  }
  function hitlObjects(values, links) {
    if (!values || values.length < 2) return [];
    let headerAt = 0;
    const second = values[1] || [];
    if (/case id|comment day/i.test(String(second[1] || second[0] || ""))) headerAt = 1;
    const cols = (values[headerAt] || []).map((c) => String(c == null ? "" : c).trim());
    const openAt = cols.findIndex((c) => hitlNorm(c) === "open");
    const rows = [];
    for (let i = headerAt + 1; i < values.length; i++) {
      const r = values[i];
      if (!r || r.every((v) => v === "" || v == null)) continue;
      const o = {};
      cols.forEach((c, j) => { if (c) o[c] = r[j] == null ? "" : r[j]; });
      const link = links && links[i];
      if (link && openAt >= 0) o[cols[openAt]] = link;
      rows.push(o);
    }
    return rows;
  }
  function hitlCellUrl(cell) {
    if (!cell) return "";
    if (cell.hyperlink) return cell.hyperlink;
    const runs = cell.textFormatRuns || [];
    for (let i = 0; i < runs.length; i++) {
      const uri = runs[i] && runs[i].format && runs[i].format.link && runs[i].format.link.uri;
      if (uri) return uri;
    }
    const entered = cell.userEnteredValue || {};
    return hitlLink(entered.formulaValue || entered.stringValue);
  }
  // The workbook stores each platform URL as a hyperlink on the word "Open",
  // not as a formula. values:batchGet only returns that word.
  async function hitlOpenLinks(sheetId, tabs) {
    const names = tabs.filter(Boolean);
    if (!names.length) return {};
    const q = names.map((t) => "ranges=" + encodeURIComponent(quoteTab(t) + "!A:A")).join("&");
    const data = await api(`${SHEETS_API}/${sheetId}?${q}&includeGridData=true&fields=sheets(properties(title),data(rowData(values(hyperlink,userEnteredValue,textFormatRuns))))`);
    const out = {};
    (data.sheets || []).forEach((sheet, i) => {
      const title = (sheet.properties && sheet.properties.title) || names[i];
      const rowData = (((sheet.data || [])[0] || {}).rowData) || [];
      out[title] = rowData.map((row) => hitlCellUrl(((row && row.values) || [])[0]));
    });
    return out;
  }
  function hitlCase(row) {
    const pick = (name) => {
      const key = Object.keys(row).find((c) => hitlNorm(c) === name);
      return key ? row[key] : "";
    };
    const yes = {};
    Object.keys(row).forEach((c) => { if (hitlYes(row[c])) yes[hitlNorm(c)] = true; });
    return {
      url: hitlLink(pick("open")),
      caseId: String(pick("case id") || "").trim(),
      company: String(pick("company") || "").trim(),
      group: String(pick("group") || "").trim(),
      program: String(pick("program") || "").trim(),
      submittedOn: String(pick("submitted day") || "").slice(0, 10),
      status: String(pick("status at end") || "").trim(),
      flag: String(pick("flag") || "").trim(),
      tasks: String(pick("open tasks") || "").trim(),
      yes: yes,
    };
  }
  function hitlComment(row) {
    const pick = (name) => {
      const key = Object.keys(row).find((c) => hitlNorm(c) === name);
      return key ? row[key] : "";
    };
    const yes = {};
    Object.keys(row).forEach((c) => { if (hitlYes(row[c])) yes[hitlNorm(c)] = true; });
    if (yes["case submitted yesterday"]) yes["submitted yesterday"] = true;
    if (yes["case submitted this week"]) yes["submitted this week"] = true;
    return {
      url: hitlLink(pick("open")),
      caseId: String(pick("case id") || "").trim(),
      company: String(pick("company") || "").trim(),
      group: String(pick("group") || "").trim(),
      mode: String(pick("mode") || "").trim(),
      commentOn: String(pick("comment day") || "").slice(0, 10),
      flag: String(pick("flag") || "").trim(),
      minutes: pick("working minutes"),
      yes: yes,
    };
  }
  function hitlParseReview(values) {
    const sections = [];
    let current = null;
    (values || []).forEach((raw) => {
      const cells = (raw || []).map((v) => (v == null ? "" : v));
      const label = String(cells[0] || "").trim();
      const rest = cells.slice(1, 4);
      const filled = rest.filter((v) => String(v).trim() !== "");
      if (!label && !filled.length) return;
      const head = filled.length && rest.every((v) => !String(v).trim() || /cpo|total/i.test(String(v)));
      if (head && /cpo|total/i.test(filled.join(" "))) {
        if (!current) {
          current = { title: "", rows: [] };
          sections.push(current);
        }
        current.columns = rest.map((v) => String(v).replace(/^Comments:\s*/i, "").trim());
        return;
      }
      const nums = rest.map((v) => num(v));
      if (label && nums.some((n) => n !== null)) {
        if (!current) {
          current = { title: "", rows: [] };
          sections.push(current);
        }
        current.rows.push({ label: label, values: nums });
        return;
      }
      if (label && !filled.length && !/^(report day|week:|pulled |scope:|cpo =|cases submitted:|status and|flag categories|comments:|section |working minutes:|reply =|percentiles|the balancing)/i.test(label)) {
        current = { title: label, rows: [], columns: ["CPO", "All except CPO", "Total"] };
        sections.push(current);
      }
    });
    return sections.filter((s) => s.rows.length);
  }
  function hitlSectionKey(title) {
    const t = hitlNorm(title);
    if (t.startsWith("1.") || t === "cases") return "cases";
    if (t.startsWith("how the open")) return "bridge";
    if (t.startsWith("2.") || t.includes("status at end")) return "status";
    if (t.startsWith("3.") || t.includes("dashboard flag")) return "flag";
    if (t.startsWith("open tasks")) return "tasks";
    if (t.startsWith("4.") || t.includes("comments on those new")) return "flag-comments";
    if (t.startsWith("5.")) return "comments";
    if (t.startsWith("6.")) return "cpo-check";
    return "";
  }
  function hitlGroupOk(row, group) {
    const g = hitlNorm(group);
    if (!g || g === "total") return true;
    const rowGroup = hitlNorm(row.group);
    if (g.includes("except")) return rowGroup.includes("except");
    if (g.includes("cpo")) return rowGroup === "cpo";
    return true;
  }
  function hitlDrill(section, label, period) {
    const key = hitlSectionKey(section);
    const name = hitlNorm(label);
    if (!key || !name || name.startsWith("check:")) return null;
    const submitted = period === "week" ? "submitted this week" : "submitted yesterday";
    const completed = period === "week" ? "completed this week" : "completed yesterday";
    const submittedDone = period === "week" ? "submitted and completed this week" : "submitted and completed yesterday";
    const openStart = period === "week" ? "open at start of the week" : "open at start of yesterday";
    const caseFlag = (flag) => ({ source: "case", test: (row) => !!row.yes[flag] });
    if (key === "cases" || key === "bridge") {
      if (name.startsWith("cases submitted") || name.startsWith("plus:")) return caseFlag(submitted);
      if (name.startsWith("of those")) return caseFlag(submittedDone);
      if (name.startsWith("all cases completed") || name.startsWith("less:")) return caseFlag(completed);
      if (name.startsWith("open at end") || name.startsWith("equals:")) return caseFlag("open at end");
      if (name.startsWith("open at start")) return caseFlag(openStart);
      return null;
    }
    if (key === "status" || key === "flag" || key === "tasks") {
      if (name === "total new cases") return caseFlag(submitted);
      if (name.startsWith("work in progress")) {
        return { source: "case", test: (row) => !!row.yes[submitted] && !/^(completed|in normal flow)/.test(hitlNorm(row.flag)) };
      }
      if (name.startsWith("overlay:")) return { source: "case", test: (row) => !!row.yes[submitted] && !!row.yes["customer asked for a reply"] };
      if (key === "status") return { source: "case", test: (row) => !!row.yes[submitted] && hitlNorm(row.status) === name };
      if (key === "flag") return { source: "case", test: (row) => !!row.yes[submitted] && hitlNorm(row.flag) === name };
      if (name.startsWith("cases with at least one open task")) return { source: "case", test: (row) => !!row.yes[submitted] && !!row.yes["has an open task"] };
      return { source: "case", test: (row) => !!row.yes[submitted] && hitlNorm(row.tasks).includes(name) };
    }
    if (key === "flag-comments" || key === "comments" || key === "cpo-check") {
      if (name.startsWith("within 5 min") || name.startsWith("median") || /^p9[059]\b/.test(name)) return null;
      const mode = key === "cpo-check" ? "requester" : "team";
      return {
        source: "comment",
        test: (row) => {
          if (hitlNorm(row.mode) !== mode) return false;
          if (key === "flag-comments") {
            if (!row.yes[submitted]) return false;
            if (name !== "total" && hitlNorm(row.flag) !== name) return false;
          } else if (period === "day" && !row.yes["on the report day"]) return false;
          if (name === "replied") return !!row.yes.replied;
          if (name.startsWith("no reply")) return !row.yes.replied;
          if (name.startsWith("replied within 5")) return !!row.yes["within 5 working minutes"];
          if (name === "comments" || name === "total") return true;
          return false;
        },
      };
    }
    return null;
  }
  function hitlDayLabel(iso, count, noun) {
    const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const when = m
      ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
      : (iso || "No date");
    return `${when} · ${count} ${noun}`;
  }
  function openHitlDrawer(title, group, list, source) {
    clearDrawerCopy();
    const noun = source === "comment" ? "comment" : "case";
    const nouns = source === "comment" ? "comments" : "cases";
    $("drawer-title").textContent = title;
    $("drawer-sub").textContent = `${group && hitlNorm(group) !== "total" ? group + " · " : ""}${list.length} ${list.length === 1 ? noun : nouns}. Newest day first.`;
    const body = $("drawer-body");
    body.innerHTML = "";
    if (!list.length) {
      body.appendChild(el(`<div class="empty">No matching ${nouns} on this night's HITL workbook.</div>`));
    }
    const field = source === "comment" ? "commentOn" : "submittedOn";
    const groups = new Map();
    list.forEach((row) => {
      const day = row[field] || "No date";
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day).push(row);
    });
    const days = [...groups.keys()].sort((a, b) => (a === "No date") - (b === "No date") || b.localeCompare(a));
    days.forEach((day) => {
      const rows = groups.get(day);
      body.appendChild(el(`<div class="hitl-day">${esc(hitlDayLabel(day, rows.length, rows.length === 1 ? noun : nouns))}</div>`));
      rows.forEach((row) => {
        const card = el(`<div class="po-card"></div>`);
        const label = row.caseId || row.company || "Case";
        const head = row.url
          ? `<a href="${esc(row.url)}" target="_blank" rel="noopener">${esc(label)}</a>`
          : `<b>${esc(label)}</b>`;
        card.appendChild(el(`<div class="po-head">${head}</div>`));
        const meta = [];
        if (row.company) meta.push(esc(row.company));
        if (row.program) meta.push(esc(row.program));
        if (row.status) meta.push(esc(row.status));
        if (row.flag) meta.push(esc(row.flag));
        if (source === "comment" && row.minutes != null && String(row.minutes) !== "") meta.push(esc(String(row.minutes)) + " min");
        if (meta.length) card.appendChild(el(`<div class="po-meta">${meta.join(" · ")}</div>`));
        body.appendChild(card);
      });
    });
    setDrawerCopy("Cases", "Copy the case ids", list.map((row) => row.caseId), "case", "cases");
    $("drawer").hidden = false;
    $("scrim").hidden = false;
  }
  function renderHitlPage(hostId, sections, period) {
    const host = $(hostId);
    host.innerHTML = "";
    const hitl = state.hitl;
    if (hitl.loading) { host.appendChild(el(`<div class="empty">Loading HITL workbook…</div>`)); return; }
    if (hitl.error) { host.appendChild(el(`<div class="empty">${esc(hitl.error)}</div>`)); return; }
    if (!hitl.sheetId) { host.appendChild(el(`<div class="empty">No HITL Daily workbook is shared with this Google account yet.</div>`)); return; }
    host.appendChild(el(`<div class="page-head"><h2>HITL</h2><span class="legend">${esc(period === "week" ? "Last 5 business days" : "Previous business day")}. Click a number to see the cases, grouped by day. Click a case to open it.</span></div>`));
    if (!sections.length) {
      host.appendChild(el(`<div class="empty">This workbook has no ${period === "week" ? "Previous week" : "Previous day"} rows.</div>`));
      return;
    }
    sections.forEach((section) => {
      const block = el(`<section class="hitl-section"></section>`);
      if (section.title) block.appendChild(el(`<h3>${esc(section.title)}</h3>`));
      const cols = section.columns && section.columns.length ? section.columns : ["CPO", "All except CPO", "Total"];
      const table = el(`<table class="grid"><thead><tr><th></th>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody></tbody></table>`);
      const tb = table.querySelector("tbody");
      section.rows.forEach((row) => {
        const drill = hitlDrill(section.title, row.label, period);
        const tr = document.createElement("tr");
        const label = document.createElement("td");
        label.className = "text";
        label.textContent = row.label;
        tr.appendChild(label);
        cols.forEach((col, i) => {
          const td = document.createElement("td");
          const value = row.values[i];
          td.className = "num";
          td.textContent = value == null ? "" : (/sla/i.test(row.label) && Math.abs(value) <= 1 ? (value * 100).toFixed(1) + "%" : String(value));
          if (drill && value) {
            td.classList.add("drill");
            td.title = "Show the cases behind this number";
            td.onclick = () => {
              const pool = drill.source === "comment" ? hitl.comments : hitl.cases;
              const list = pool.filter((item) => drill.test(item) && hitlGroupOk(item, col));
              openHitlDrawer(row.label, col, list, drill.source);
            };
          } else if (value === 0) td.classList.add("zero");
          tr.appendChild(td);
        });
        tb.appendChild(tr);
      });
      const wrap = el(`<div class="grid-wrap"></div>`);
      wrap.appendChild(table);
      block.appendChild(wrap);
      host.appendChild(block);
    });
  }
  function renderHitl() {
    const page = window.HITL_PAGE;
    const hitl = state.hitl;
    if (!page) return;
    if (hitl.loading) {
      page.clear();
      return;
    }
    if (hitl.error) {
      page.say(hitl.error);
      return;
    }
    if (!hitl.sheetId) {
      page.say("No HITL Daily workbook is shared with this Google account yet.");
      return;
    }
    if (!hitl.payloads) {
      page.say("This HITL sheet does not have the Compliance page data yet. It arrives with the nightly pack.");
      return;
    }
    page.load(hitl.payloads);
  }
  function readHitlPageData(values) {
    const rows = (values || []).filter((row) => row && row.length);
    const headerAt = rows.findIndex((row) => String(row[0] || "").trim().toLowerCase() === "source");
    if (headerAt < 0) return null;
    const grouped = {};
    rows.slice(headerAt + 1).forEach((row) => {
      const source = String(row[0] || "").trim();
      const part = Number(row[1]);
      const parts = Number(row[2]);
      let chunk = String(row[3] == null ? "" : row[3]);
      if (chunk.startsWith("~")) chunk = chunk.slice(1);
      if (!source || !part || !parts) return;
      if (!grouped[source]) grouped[source] = { parts: parts, chunks: {} };
      grouped[source].chunks[part] = chunk;
    });
    const need = ["work", "quality", "errors", "case_time", "followup", "ai"];
    const payloads = {};
    for (const source of need) {
      const item = grouped[source];
      if (!item) return null;
      let text = "";
      for (let i = 1; i <= item.parts; i++) {
        if (item.chunks[i] == null) return null;
        text += item.chunks[i];
      }
      payloads[source === "ai" ? "ai_snapshot" : source] = JSON.parse(text);
    }
    return payloads;
  }
  async function latestHitlId() {
    if (state.demo) return "demo-hitl";
    const q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains 'HITL Daily'";
    const url = "https://www.googleapis.com/drive/v3/files?pageSize=20&orderBy=createdTime desc"
      + "&fields=files(id,name,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true"
      + "&q=" + encodeURIComponent(q);
    const data = await api(url);
    const files = (data.files || []).filter((f) => /^\d{1,2}_\d{1,2}\s+HITL Daily\b/i.test(String(f.name || "").trim()));
    files.sort((a, b) => String(b.createdTime || "").localeCompare(String(a.createdTime || "")));
    if (!files.length) return "";
    for (const f of files) {
      try {
        const meta = await api(`${SHEETS_API}/${f.id}?fields=sheets.properties.title`);
        const tabs = (meta.sheets || []).map((s) => s.properties.title);
        if (tabs.some((t) => t === "Page data")) return f.id;
      } catch (_) {}
    }
    return files[0].id;
  }
  async function listHitlPacks() {
    if (state.demo) {
      return state.hitl.sheetId ? [{ id: state.hitl.sheetId, label: packNightLabel(state.hitl.title), date: packNightDate(state.hitl.title, "") }] : [];
    }
    const q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains 'HITL Daily'";
    const url = "https://www.googleapis.com/drive/v3/files?pageSize=40&orderBy=createdTime desc"
      + "&fields=files(id,name,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true"
      + "&q=" + encodeURIComponent(q);
    const data = await api(url);
    const files = (data.files || []).filter((f) => /^\d{1,2}_\d{1,2}\s+HITL Daily\b/i.test(String(f.name || "").trim()));
    files.sort((a, b) => String(b.createdTime || "").localeCompare(String(a.createdTime || "")));
    const seen = new Set();
    const packs = [];
    files.forEach((f) => {
      const label = packNightLabel(f.name);
      if (seen.has(label)) return;
      seen.add(label);
      packs.push({ id: f.id, label: label, date: packNightDate(f.name, f.createdTime) });
    });
    return packs;
  }
  async function loadHitlSheet(sheetId) {
    const hitl = state.hitl;
    hitl.sheetId = sheetId;
    hitl.error = "";
    hitl.payloads = null;
    if (state.demo) {
      const d = window.OPS_STANDUP_DEMO && window.OPS_STANDUP_DEMO.hitl;
      hitl.title = (d && d.title) || "HITL Daily";
      hitl.tabs = ["Page data"];
      hitl.payloads = d && d.payloads ? d.payloads : null;
      hitl.loaded = true;
      return;
    }
    const meta = await api(`${SHEETS_API}/${sheetId}?fields=properties.title,sheets.properties.title`);
    hitl.title = (meta.properties && meta.properties.title) || "HITL Daily";
    hitl.tabs = (meta.sheets || []).map((s) => s.properties.title);
    const tab = findHitlTab("Page data");
    if (tab) {
      const batch = await api(`${SHEETS_API}/${sheetId}/values:batchGet?ranges=${encodeURIComponent(quoteTab(tab))}&valueRenderOption=FORMATTED_VALUE`);
      const values = (((batch.valueRanges || [])[0]) || {}).values || [];
      hitl.payloads = readHitlPageData(values);
    }
    hitl.loaded = true;
  }
  async function refreshHitlSheet() {
    const hitl = state.hitl;
    if (!hitl.sheetId || hitl.loading) return;
    hitl.loading = true;
    hitl.error = "";
    renderHitl();
    try {
      await loadHitlSheet(hitl.sheetId);
    } catch (e) {
      hitl.error = e.message || "Could not read the HITL sheet.";
    } finally {
      hitl.loading = false;
      renderHitl();
    }
  }
  async function ensureHitlLoaded() {
    const hitl = state.hitl;
    if (hitl.loaded || hitl.loading) return;
    hitl.loading = true;
    hitl.error = "";
    renderHitl();
    try {
      const id = await latestHitlId();
      if (id) {
        await loadHitlSheet(id);
        try { hitl.packs = await listHitlPacks(); } catch (_) {
          hitl.packs = hitl.sheetId ? [{ id: hitl.sheetId, label: packNightLabel(hitl.title), date: packNightDate(hitl.title, "") }] : [];
        }
      } else hitl.loaded = true;
    } catch (e) {
      hitl.error = e.message || "Could not load the HITL workbook.";
    } finally {
      hitl.loading = false;
      renderHitl();
      syncTopbarForMode();
    }
  }
  if (window.HITL_PAGE) window.HITL_PAGE.requestRefresh = () => { refreshHitlSheet(); };

  // ───────────────────────── Weekly Business Review ─────────────────────────
  // Leads review their own week. Every number comes from the nightly Ops
  // Standup Sheets already in Drive: daily cells are each night's "Last 2d"
  // snapshot (Customer Support: that night's "Yesterday (M_D)" row), the Week
  // column is the latest night's "Last 7d" row (never an average of
  // percentiles). Clicking a cell opens the POs or tickets behind it from
  // that night's OTS / TAT / Quality Detail / Delinquency Detail / Pylon
  // Metric Audit tabs. Read only: notes stay on the Ops Standup tabs.
  const WBR_FACTORIES = ["SOLEFORGE", "SOLEMATE"];
  const WBR_FAC_RANK = { SOLEFORGE: 0, SOLEMATE: 1 };
  const WBR_STEP_ORDER = {
    PRINTING: 0, NEEDS_MANUFACTURING: 1, NEEDS_GRINDING: 2, POST_PRINT_QA: 3,
    NEEDS_GLUING: 4, NEEDS_FINISHING: 5, NEEDS_QUALITY_CONTROL: 6, NEEDS_ADDON: 7,
    NEEDS_MATCHING: 8, AWAITING_SHIPMENT: 9, NEEDS_SHIPPING: 10,
  };
  const WBR_GROUP_ORDER = { Design: 0, Printing: 1, Production: 2, Shipping: 3, "Shipped to Received": 4, "On Hold": 5, Completed: 6, Overall: 7 };

  // kind: pct | count | bd | min. weekFallback: none | avg | sum | latest (used
  // only when the latest night has no Last 7d row). drill: insole | order | pylon.
  const wbrBd = (group, name) => ({ group, name, kind: "bd", weekFallback: "none" });
  const wbrPct = (group, name, drill) => ({ group, name, kind: "pct", weekFallback: "avg", drill });
  const wbrCnt = (group, name, drill) => ({ group, name, kind: "count", weekFallback: "sum", drill });
  const wbrMin = (group, name) => ({ group, name, kind: "min", weekFallback: "none" });

  const WBR_TEAMS = {
    "wbr-overview": {
      label: "Overview",
      intro: "The whole insole line this week: quality, each team's health, and the day-by-day trends. Open a team tab for the detail.",
      kpis: [
        { name: "Overall TAT P99 (BD)", label: "TAT P99", unit: "BD", kind: "bd", lowerBetter: true },
        { name: "Overall Reject Rate", label: "Reject rate", unit: "%", kind: "pct", lowerBetter: true, drill: "insole" },
        { name: "Customer Reject (Remake) %", label: "Customer remake", unit: "%", kind: "pct", lowerBetter: true, drill: "insole" },
      ],
      metrics: [
        wbrBd("Turnaround (business days)", "Overall TAT P90 (BD)"), wbrBd("Turnaround (business days)", "Overall TAT P95 (BD)"), wbrBd("Turnaround (business days)", "Overall TAT P99 (BD)"),
        wbrPct("Quality", "Overall Reject Rate", "insole"), wbrPct("Quality", "Customer Reject (Remake) %", "insole"),
        wbrPct("Quality", "Printing Scrap %", "insole"), wbrPct("Quality", "Top Cover Scrap %", "insole"),
        wbrPct("On-time & compliance", "Printing Compliance %", "order"), wbrPct("On-time & compliance", "Production Compliance %", "order"),
        wbrPct("On-time & compliance", "Shipping Compliance %", "order"),
        wbrCnt("On-time & compliance", "OTS 1d Late", "order"), wbrCnt("On-time & compliance", "OTS 2d+ Late", "order"),
      ],
      delinquency: null, // every station
    },
    "wbr-design": {
      label: "Design",
      intro: "SoleGen runner and human designs through Design QC, then foot model and insole design turnaround.",
      kpis: [
        { name: "Design TAT P99 (BD)", label: "Design TAT P99", unit: "BD", kind: "bd", lowerBetter: true },
        { name: "Design Compliance %", label: "Design compliance", unit: "%", kind: "pct", lowerBetter: false },
        { name: "Rejected back to Foot Model Design %", label: "Sent back to design", unit: "%", kind: "pct", lowerBetter: true, drill: "insole" },
      ],
      metrics: [
        wbrPct("Design", "Design Compliance %", "order"),
        wbrBd("Design", "Design TAT P90 (BD)"), wbrBd("Design", "Design TAT P95 (BD)"), wbrBd("Design", "Design TAT P99 (BD)"),
        wbrPct("Quality", "Rejected back to Foot Model Design %", "insole"),
      ],
      delinquency: ["Design"],
    },
    "wbr-printing": {
      label: "Printing",
      intro: "Print farm. Print queue and post-print QA, print turnaround, and scrap at the printer.",
      kpis: [
        { name: "Printing TAT P99 (BD)", label: "Printing TAT P99", unit: "BD", kind: "bd", lowerBetter: true },
        { name: "Printing Compliance %", label: "Printing compliance", unit: "%", kind: "pct", lowerBetter: false },
        { name: "Printing Scrap %", label: "Printing scrap", unit: "%", kind: "pct", lowerBetter: true, drill: "insole" },
      ],
      metrics: [
        wbrPct("Printing", "Printing Compliance %", "order"),
        wbrBd("Printing", "Printing TAT P90 (BD)"), wbrBd("Printing", "Printing TAT P95 (BD)"), wbrBd("Printing", "Printing TAT P99 (BD)"),
        wbrPct("Quality", "Printing Scrap %", "insole"),
      ],
      delinquency: ["Printing"],
    },
    "wbr-production": {
      label: "Production",
      intro: "Gluing, finishing and QC. Step-by-step backlog and the rejects found on the floor.",
      kpis: [
        { name: "Production TAT P99 (BD)", label: "Production TAT P99", unit: "BD", kind: "bd", lowerBetter: true },
        { name: "Production Compliance %", label: "Production compliance", unit: "%", kind: "pct", lowerBetter: false },
        { name: "Overall Reject Rate", label: "Reject rate", unit: "%", kind: "pct", lowerBetter: true, drill: "insole" },
      ],
      metrics: [
        wbrPct("Production", "Production Compliance %", "order"),
        wbrBd("Production", "Production TAT P90 (BD)"), wbrBd("Production", "Production TAT P95 (BD)"), wbrBd("Production", "Production TAT P99 (BD)"),
        wbrPct("Quality", "Overall Reject Rate", "insole"), wbrPct("Quality", "First Pass Yield %"),
        wbrPct("Quality", "Top Cover Scrap %", "insole"), wbrPct("Quality", "Customer Reject (Remake) %", "insole"),
      ],
      delinquency: ["Production"],
    },
    "wbr-shipping": {
      label: "Shipping",
      intro: "Packing and shipping. Orders waiting to ship, ship turnaround, and on-time shipment to the customer.",
      kpis: [
        { name: "Shipping TAT P99 (BD)", label: "Shipping TAT P99", unit: "BD", kind: "bd", lowerBetter: true },
        { name: "Shipping Compliance %", label: "Shipping compliance", unit: "%", kind: "pct", lowerBetter: false },
        { name: "OTS %", label: "On-time ship", unit: "%", kind: "pct", lowerBetter: false },
      ],
      metrics: [
        wbrPct("Shipping", "Shipping Compliance %", "order"),
        wbrBd("Shipping", "Shipping TAT P90 (BD)"), wbrBd("Shipping", "Shipping TAT P95 (BD)"), wbrBd("Shipping", "Shipping TAT P99 (BD)"),
        wbrPct("On-time shipment", "OTS %"), wbrPct("On-time shipment", "OTIF %"),
        wbrCnt("On-time shipment", "Total Completed"), wbrCnt("On-time shipment", "OTS On Time", "order"),
        wbrCnt("On-time shipment", "OTS 1d Late", "order"), wbrCnt("On-time shipment", "OTS 2d+ Late", "order"),
      ],
      delinquency: ["Shipping", "Shipped to Received"],
    },
    "wbr-cs": {
      label: "Customer Support",
      intro: "Pylon tickets, then manual On Hold External. Volume by line, first-response time, and what is waiting on SF/Eng. Daily = that night's \"Yesterday\" row.",
      factories: ["ALL"],
      dailyTf: "yesterday",
      kpis: [
        { name: "Pylon Ticket Volume", label: "Tickets", unit: "", kind: "count", lowerBetter: true },
        { name: "Pylon BH TTFR P99 — Inbound (min)", label: "Inbound first response P99", unit: "min", kind: "min", lowerBetter: true },
        { name: "Pylon Ticket Volume — Outbound", label: "Outbound tickets", unit: "", kind: "count", lowerBetter: false },
      ],
      metrics: [
        wbrCnt("Volume", "Pylon Ticket Volume"),
        wbrCnt("Volume", "Pylon Ticket Volume — Inbound"),
        wbrCnt("Volume", "Pylon Ticket Volume — Inbound — Clinical", "pylon"),
        wbrCnt("Volume", "Pylon Ticket Volume — Inbound — Intelligence", "pylon"),
        wbrCnt("Volume", "Pylon Ticket Volume — Inbound — Marketplace", "pylon"),
        wbrCnt("Volume", "Pylon Ticket Volume — Inbound — Consumer", "pylon"),
        wbrCnt("Volume", "Pylon Ticket Volume — Inbound — Untagged", "pylon"),
        wbrCnt("Volume", "Pylon Ticket Volume — Outbound"),
        { group: "Waiting on SF/Eng", name: "Pylon Waiting on SF/Eng (open count)", kind: "count", weekFallback: "latest", drill: "pylon" },
        wbrMin("Inbound first response (business minutes)", "Pylon BH TTFR P90 — Inbound (min)"),
        wbrMin("Inbound first response (business minutes)", "Pylon BH TTFR P95 — Inbound (min)"),
        wbrMin("Inbound first response (business minutes)", "Pylon BH TTFR P99 — Inbound (min)"),
      ],
      delinquency: [],
    },
  };

  function wbrNorm(s) {
    return String(s == null ? "" : s).replace(/\u2014/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
  }
  // A pack named 12_11 is built at ~12:15 AM on 12/11 and reports on the
  // previous business day (12/10). The Monday 12_14 pack covers Friday 12/12.
  // Weeks and day labels use that covered day, not the pack date.
  function wbrCoveredDate(packDate) {
    let d = addDays(packDate, -1);
    while (!pylonBizDay(d)) d = addDays(d, -1);
    return d;
  }
  function wbrWeeksFromPacks() {
    const byWeek = new Map();
    const list = nightPacks.length
      ? nightPacks
      : (state.sheetId ? [{ id: state.sheetId, label: packNightLabel(state.title), date: packNightDate(state.title, "") || reportDateUtc() }] : []);
    list.forEach((p) => {
      const d = p.date || packNightDate(p.label, "");
      if (!d) return;
      // A pack built on a closed morning is not a review day. 12_24 ran
      // before the Christmas skip and would otherwise sit on Wednesday
      // next to the Monday 12_28 pack, which also covers Wednesday.
      if (!pylonBizDay(d)) return;
      const covered = wbrCoveredDate(d);
      const mon = mondayOf(covered);
      const key = utcKey(mon);
      if (!byWeek.has(key)) byWeek.set(key, { key, start: mon, end: addDays(mon, 6), packs: [] });
      byWeek.get(key).packs.push({ ...p, date: d, covered: covered });
    });
    const weeks = Array.from(byWeek.values()).sort((a, b) => b.start.getTime() - a.start.getTime());
    weeks.forEach((w) => {
      // One column per covered business day. If two packs cover the same
      // day, keep the later pack.
      const byCovered = new Map();
      w.packs.forEach((p) => {
        const k = utcKey(p.covered);
        const prev = byCovered.get(k);
        if (!prev || p.date.getTime() >= prev.date.getTime()) byCovered.set(k, p);
      });
      w.packs = Array.from(byCovered.values());
      w.packs.sort((a, b) => a.covered.getTime() - b.covered.getTime());
      // Closed once the Friday report (covering Fri) is in; otherwise week to date.
      const lastCovered = w.packs[w.packs.length - 1].covered;
      let lastBiz = addDays(w.start, 4);
      while (!pylonBizDay(lastBiz) && lastBiz > w.start) lastBiz = addDays(lastBiz, -1);
      w.closed = lastCovered.getTime() >= lastBiz.getTime();
    });
    return weeks;
  }
  function wbrDayLabel(pack) {
    const d = pack.covered || pack.date;
    if (!d) return pack.label;
    const dow = d.toLocaleString("en-US", { weekday: "short", timeZone: "UTC" });
    return `${dow} ${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  }
  function wbrWeekRange(week) {
    const fmt = (d) => d.toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    return `${fmt(week.start)} – ${fmt(week.end)}, ${week.end.getUTCFullYear()}`;
  }

  async function readSolegenTabs(sheetId, tabs) {
    const find = (suffix) => (tabs || []).find((t) => t === suffix) || (tabs || []).find((t) => t.endsWith(" " + suffix)) || null;
    const metrics = find("SoleGen Design Metrics");
    const reasons = find("SoleGen Design Reasons");
    const wanted = [metrics, reasons].filter(Boolean);
    if (!wanted.length) return { solegen: [], solegenReasons: [] };
    const ranges = wanted.map((t) => "ranges=" + encodeURIComponent(quoteTab(t))).join("&");
    const batch = await api(`${SHEETS_API}/${sheetId}/values:batchGet?${ranges}&valueRenderOption=FORMATTED_VALUE`);
    const byTab = {};
    (batch.valueRanges || []).forEach((vr, i) => { byTab[wanted[i]] = vr.values || []; });
    const metricValues = metrics ? (byTab[metrics] || []) : [];
    // Nightly packs write the reason block under the metrics table, not on
    // a separate SoleGen Design Reasons tab.
    const reasonHead = metricValues.findIndex((r) => String((r && r[0]) || "").trim() === "Reason");
    const metricTable = reasonHead >= 0 ? metricValues.slice(0, reasonHead) : metricValues;
    const metricRows = metrics ? toObjects(metricTable, metrics).rows : [];
    let reasonRows = reasons ? toObjects(byTab[reasons] || [], reasons).rows : [];
    if (!reasonRows.length && reasonHead >= 0) {
      reasonRows = toObjects(metricValues.slice(reasonHead), metrics + " reasons").rows;
    }
    return {
      solegen: metricRows,
      solegenReasons: reasonRows,
    };
  }

  // One night's tabs, read once and cached for the session.
  async function fetchWbrPack(pack) {
    if (state.wbr.cache[pack.id]) return state.wbr.cache[pack.id];
    if (pack.id === state.sheetId) {
      let tabs = state.tabs || [];
      if (!tabs.length) {
        const meta = await api(`${SHEETS_API}/${pack.id}?fields=sheets.properties.title`);
        tabs = (meta.sheets || []).map((s) => s.properties.title);
      }
      let sole = { solegen: [], solegenReasons: [] };
      try { sole = await readSolegenTabs(pack.id, tabs); } catch (_) {}
      const entry = {
        summary: state.summary || [], delinquency: state.delinquency || [], notes: state.notes || [],
        detail: state.detail || [], orders: state.orders || [], quality: state.quality || [],
        pylon: state.pylon || [], holds: state.holds || [], holdCols: state.holdCols || [],
        people: state.byPerson || [], peopleCols: state.byPersonCols || [],
        solegen: sole.solegen, solegenReasons: sole.solegenReasons,
      };
      state.wbr.cache[pack.id] = entry;
      return entry;
    }
    const meta = await api(`${SHEETS_API}/${pack.id}?fields=sheets.properties.title`);
    const tabs = (meta.sheets || []).map((s) => s.properties.title);
    const find = (suffix) => tabs.find((t) => t === suffix) || tabs.find((t) => t.endsWith(" " + suffix)) || null;
    const names = {
      summary: find("Ops Summary"), del: find("Delinquency by Station"), detail: find("Delinquency Detail"), notes: find(NOTES_TAB),
      ots: find("OTS Report"), tat: find("TAT Report"), quality: find("Quality Detail"), pylon: find("Pylon Metric Audit"),
      holds: find("On Hold External Detail"), people: find("Prev Day by Person"),
    };
    const wanted = Object.values(names).filter(Boolean);
    const byTab = {};
    if (wanted.length) {
      const ranges = wanted.map((t) => "ranges=" + encodeURIComponent(quoteTab(t))).join("&");
      const batch = await api(`${SHEETS_API}/${pack.id}/values:batchGet?${ranges}&valueRenderOption=FORMATTED_VALUE`);
      (batch.valueRanges || []).forEach((vr, i) => { byTab[wanted[i]] = vr.values || []; });
    }
    const parsed = (key) => (names[key] ? toObjects(byTab[names[key]] || [], names[key]) : { cols: [], rows: [] });
    const rows = (key) => parsed(key).rows;
    let sole = { solegen: [], solegenReasons: [] };
    try { sole = await readSolegenTabs(pack.id, tabs); } catch (_) {}
    const holdTab = parsed("holds");
    const peopleTab = parsed("people");
    const entry = {
      summary: rows("summary"), delinquency: rows("del"), detail: rows("detail"), notes: rows("notes"),
      orders: ordersBehindSummary(rows("ots"), rows("tat")), quality: rows("quality"), pylon: rows("pylon"),
      holds: holdTab.rows, holdCols: holdTab.cols,
      people: peopleTab.rows, peopleCols: peopleTab.cols,
      solegen: sole.solegen, solegenReasons: sole.solegenReasons,
    };
    state.wbr.cache[pack.id] = entry;
    return entry;
  }

  async function loadWbrWeek(weekKey) {
    const weeks = wbrWeeksFromPacks();
    if (!weeks.length) { state.wbr.weekKey = ""; renderWbr(); return; }
    const week = weeks.find((w) => w.key === weekKey) || weeks[0];
    state.wbr.weekKey = week.key;
    state.wbr.loading = true;
    state.wbr.error = "";
    state.wbr.person = null;
    state.wbr.causeOpen = "";
    renderWbr();
    try {
      await Promise.all(week.packs.map((p) => fetchWbrPack(p)));
    } catch (e) {
      state.wbr.error = e.message || "Could not load nightly packs for this week.";
    } finally {
      state.wbr.loading = false;
      renderWbr();
    }
  }

  function wbrFmtNum(v, kind) {
    if (v == null || !isFinite(v)) return "—";
    if (kind === "count") return String(Math.round(v));
    const r1 = Math.round(v * 10) / 10;
    if (kind === "bd" || kind === "min") return Number.isInteger(r1) ? String(r1) : r1.toFixed(1);
    const r2 = Math.round(v * 100) / 100;
    if (Number.isInteger(r2)) return String(r2);
    return Math.abs(r2 - r1) < 1e-9 ? r1.toFixed(1) : r2.toFixed(2);
  }

  // tf: "Last 2d" | "Last 7d" | "yesterday" (any "Yesterday (M_D)" row).
  function wbrSummaryRow(rows, factory, metric, tf) {
    const m = wbrNorm(metric);
    const f = String(factory || "").trim();
    const want = wbrNorm(tf);
    return rows.find((r) => {
      if (String(r.factory || "").trim() !== f || wbrNorm(r.metric) !== m) return false;
      const t = wbrNorm(r.timeframe);
      if (want === "yesterday") return t.indexOf("yesterday") === 0;
      if (want === "last 2d") return t === "last 2d" || t === "last 2bd";
      return t === want;
    }) || null;
  }
  function wbrSummaryVal(rows, factory, metric, tf) {
    const hit = wbrSummaryRow(rows, factory, metric, tf);
    return hit ? num(hit.value) : null;
  }
  // Percentiles are never averaged. The week number for a daily P99 is the
  // highest published day in the review week.
  function wbrPeakDaily(days, factory, metric, tf) {
    let peak = null;
    (days || []).forEach((d) => {
      const v = wbrSummaryVal(d.data.summary, factory, metric, tf);
      if (v != null && (peak == null || v > peak)) peak = v;
    });
    return peak;
  }

  // Orders / insoles / tickets behind one night's Ops Summary cell, from that night's tabs.
  function wbrOrdersFor(data, row) {
    if (!isLast2d(row.timeframe)) return [];
    return (data.orders || []).filter((d) => d.timeframe === row.timeframe && d.factory === row.factory && d.metric === row.metric);
  }
  function wbrInsolesFor(data, row) {
    return (data.quality || [])
      .filter((q) => same(q.timeframe, row.timeframe) && same(q.factory, row.factory) && same(q.metric, row.metric))
      .map((q) => {
        const pills = [];
        if (q.side) pills.push(String(q.side));
        if (q.rejection_reasons) pills.push(String(q.rejection_reasons));
        const meta = [];
        if (q.sources) meta.push(`source: ${q.sources}`);
        if (q.device_type) meta.push(String(q.device_type));
        if (q.printer_numbers) meta.push(`printer ${q.printer_numbers}`);
        return {
          po_number: q.po_number || q.order_id || "", workbench_id: q.workbench_id || "",
          company_name: q.company_name || "", pills, meta: meta.join(" · "),
        };
      });
  }
  function wbrPylonFor(data, row) {
    const kind = pylonDrillKind(row.metric);
    if (!kind) return [];
    // Only exact-day rows ("Yesterday (M_D)") and the open-count snapshot can
    // be reproduced from another night's audit tab; rolling windows depend on
    // that night's report date.
    const tf = wbrNorm(row.timeframe);
    if (kind !== "open" && tf.indexOf("yesterday") !== 0 && tf.indexOf("day before") !== 0) return [];
    return pylonTicketsFor(row, kind, data.pylon || []);
  }
  function wbrListFor(data, row, drill) {
    if (drill === "insole") return wbrInsolesFor(data, row);
    if (drill === "order") return wbrOrdersFor(data, row);
    if (drill === "pylon") return wbrPylonFor(data, row);
    return [];
  }

  // Read-only PO / insole list for a Weekly Business Review cell.
  function openWbrDrawer(title, sub, list, unit) {
    clearDrawerCopy();
    $("drawer-title").textContent = title;
    $("drawer-sub").textContent = sub;
    const body = $("drawer-body"); body.innerHTML = "";
    body.appendChild(el(`<div class="section-title">${unit === "insole" ? "Insoles" : "Orders"}</div>`));
    if (!list.length) body.appendChild(el(`<div class="empty">No matching rows on that night's detail tabs.</div>`));
    list.forEach((d) => {
      const card = el(`<div class="po-card"></div>`);
      const wbUrl = d.workbench_id ? `${CFG.WORKBENCH_BASE}/${encodeURIComponent(d.workbench_id)}` : "";
      const poHtml = wbUrl ? `<a href="${wbUrl}" target="_blank" rel="noopener">${esc(d.po_number)}</a>` : `<b>${esc(d.po_number)}</b>`;
      const pills = (d.pills || (d.detail ? [d.detail] : [])).map((p) => ` <span class="pill">${esc(p)}</span>`).join("");
      card.appendChild(el(`<div class="po-head">${poHtml}${pills}</div>`));
      const meta = [];
      if (d.company_name) meta.push(`<b>${esc(d.company_name)}</b>`);
      if (d.meta) meta.push(esc(d.meta));
      if (meta.length) card.appendChild(el(`<div class="po-meta">${meta.join(" · ")}</div>`));
      body.appendChild(card);
    });
    body.appendChild(el(`<p class="muted small">Read only. Add notes from the Ops Standup tabs for that night.</p>`));
    $("drawer").hidden = false; $("scrim").hidden = false;
  }
  function openWbrPylonDrawer(title, sub, list) {
    clearDrawerCopy();
    $("drawer-title").textContent = title;
    $("drawer-sub").textContent = sub;
    const body = $("drawer-body"); body.innerHTML = "";
    body.appendChild(el(`<div class="section-title">Tickets</div>`));
    if (!list.length) body.appendChild(el(`<div class="empty">No matching tickets on that night's Pylon Metric Audit.</div>`));
    list.forEach((ticket) => {
      const card = el(`<div class="po-card"></div>`);
      const href = String(ticket.link || "").trim();
      const label = String(ticket.ticket_number == null ? "" : ticket.ticket_number);
      const head = href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a>` : `<b>${esc(label)}</b>`;
      card.appendChild(el(`<div class="po-head">${head}</div>`));
      if (ticket.title) card.appendChild(el(`<div class="po-meta">${esc(ticket.title)}</div>`));
      const meta = [];
      if (ticket.tags) meta.push(esc(ticket.tags));
      if (ticket.channel) meta.push(esc(ticket.channel));
      if (ticket.current_state) meta.push(esc(ticket.current_state));
      if (ticket.bh_ttfr_min != null && String(ticket.bh_ttfr_min) !== "") meta.push(esc(String(ticket.bh_ttfr_min)) + " min to first response");
      if (meta.length) card.appendChild(el(`<div class="po-meta">${meta.join(" · ")}</div>`));
      body.appendChild(card);
    });
    body.appendChild(el(`<p class="muted small">Read only. Notes live on the Ops Summary tab for that night.</p>`));
    $("drawer").hidden = false; $("scrim").hidden = false;
  }
  function openWbrDelinquencyDrawer(day, item, col, list, expected = list.length) {
    clearDrawerCopy();
    const label = col === "customer_overdue" ? "Customer overdue" : "Step overdue";
    $("drawer-title").textContent = `${item.factory} · ${item.station}`;
    $("drawer-sub").textContent = `${day.label} · ${label}: ${expected} PO${expected === 1 ? "" : "s"}`;
    const body = $("drawer-body"); body.innerHTML = "";
    body.scrollTop = 0;
    const context = wbrStepContext(day, list);
    context.forEach((step) => {
      if (!step.orders.length || !step.notes.length) return;
      body.appendChild(el(`<div class="section-title">${esc(step.name)} · Station notes</div>`));
      step.notes.forEach((note) => body.appendChild(el(`<div class="wbr-step-note">${renderNoteHtml(note.note)}</div>`)));
    });
    body.appendChild(el(`<div class="section-title">Orders</div>`));
    if (!list.length) body.appendChild(el(`<div class="empty">No matching rows in that night's Delinquency Detail.</div>`));
    else if (list.length !== expected) body.appendChild(el(`<p class="muted">The station report counts ${expected} orders. ${list.length} matching detail rows are available.</p>`));
    list.sort((a, b) => (num(b.days_past_step_due) || -999) - (num(a.days_past_step_due) || -999));
    list.forEach((d) => {
      const card = el(`<div class="po-card"></div>`);
      const wbUrl = d.workbench_id ? `${CFG.WORKBENCH_BASE}/${encodeURIComponent(d.workbench_id)}` : "";
      const pills = [];
      if (isTrue(d.customer_overdue)) pills.push(`<span class="pill co">customer overdue</span>`);
      if (d.classification === "OVERDUE") pills.push(`<span class="pill overdue">step overdue${d.days_past_step_due !== "" && d.days_past_step_due != null ? ` ${esc(d.days_past_step_due)} BD` : ""}</span>`);
      else if (d.classification) pills.push(`<span class="pill">${esc(String(d.classification).toLowerCase().replace(/_/g, " "))}</span>`);
      if (d.rework_category) pills.push(`<span class="pill rework">${esc(d.rework_category)}</span>`);
      const poHtml = wbUrl ? `<a href="${wbUrl}" target="_blank" rel="noopener">${esc(d.po_number)}</a>` : `<b>${esc(d.po_number)}</b>`;
      const meta = [];
      if (d.company_name) meta.push(`<b>${esc(d.company_name)}</b>`);
      const step = context.get(stationKey(d));
      meta.push(esc(step.name.startsWith(step.owner) ? step.name : `${step.owner} · ${step.name}`));
      if (d.go_live) meta.push(`go-live ${esc(d.go_live)}`);
      if (d.step_start) meta.push(`entered ${esc(d.step_start)}`);
      if (d.step_due_date) meta.push(`step due ${esc(d.step_due_date)}`);
      card.appendChild(el(`<div class="po-head">${poHtml} ${pills.join(" ")}</div>`));
      if (meta.length) card.appendChild(el(`<div class="po-meta">${meta.join(" · ")}</div>`));
      for (const note of step.poNotes.get(d.po_number) || []) {
        card.appendChild(el(`<div class="wbr-step-note"><b>PO note:</b> ${renderNoteHtml(note.note)}</div>`));
      }
      body.appendChild(card);
    });
    setDrawerCopy("POs", "Copy the PO numbers", list.map((d) => d.po_number), "PO", "POs");
    body.appendChild(el(`<p class="muted small">Read only. Add notes from the Delinquency by Station tab for that night.</p>`));
    $("drawer").hidden = false; $("scrim").hidden = false;
  }

  // Tiny inline sparkline of the week's daily values.
  function wbrSpark(vals, lowerBetter) {
    const pts = vals.filter((v) => v != null && isFinite(v));
    if (pts.length < 2) return "";
    const w = 96, h = 26, pad = 3;
    const min = Math.min(...pts), max = Math.max(...pts);
    const span = max - min || 1;
    const step = (w - pad * 2) / (pts.length - 1);
    const coords = pts.map((v, i) => [pad + i * step, h - pad - ((v - min) / span) * (h - pad * 2)]);
    const d = coords.map((c, i) => (i ? "L" : "M") + c[0].toFixed(1) + " " + c[1].toFixed(1)).join(" ");
    const last = coords[coords.length - 1];
    const first = pts[0], end = pts[pts.length - 1];
    const trend = end === first ? "flat" : ((end < first) === !!lowerBetter ? "good" : "bad");
    return `<svg class="wbr-spark ${trend}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${d}"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.5"/></svg>`;
  }

  function wbrUnitName(drill) { return drill === "pylon" ? "ticket" : drill; }

  // ── Overview: the whole week on one page, charts first ──
  const WBR_COLORS = { SOLEFORGE: "#1d4ed8", SOLEMATE: "#0f9d8a", ALL: "#1e3a5f", Design: "#8b5cf6", Printing: "#1d4ed8", Production: "#f59e0b", Shipping: "#0f9d8a", Inbound: "#1d4ed8", Outbound: "#94a3b8" };

  function wbrLineChart(opts) {
    // opts: { labels:[], series:[{name, color, values:[]}], unit, height }
    const w = 520, h = opts.height || 150, padL = 36, padR = 12, padT = 12, padB = 24;
    const all = [].concat(...opts.series.map((s) => s.values)).filter((v) => v != null && isFinite(v));
    if (!all.length) return `<div class="empty">No data for this week yet.</div>`;
    let max = Math.max(...all), min = Math.min(...all);
    if (max === min) { max += 1; min = Math.max(0, min - 1); }
    if (opts.zero) min = 0;
    const span = max - min;
    const n = opts.labels.length;
    const x = (i) => padL + (n === 1 ? (w - padL - padR) / 2 : (i * (w - padL - padR)) / (n - 1));
    const y = (v) => padT + (h - padT - padB) * (1 - (v - min) / span);
    const grid = [0, 0.5, 1].map((t) => {
      const v = min + span * t;
      return `<line x1="${padL}" x2="${w - padR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text x="${padL - 6}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end">${esc(wbrFmtNum(v, opts.kind || "pct"))}</text>`;
    }).join("");
    const xl = opts.labels.map((l, i) => `<text x="${x(i).toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(l)}</text>`).join("");
    const lines = opts.series.map((s) => {
      const pts = s.values.map((v, i) => (v == null || !isFinite(v) ? null : [x(i), y(v)]));
      let d = "", pen = false;
      pts.forEach((p) => { if (!p) { pen = false; return; } d += (pen ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); pen = true; });
      const dots = pts.map((p, i) => p ? `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" fill="${s.color}"><title>${esc(s.name)} · ${esc(opts.labels[i])}: ${esc(wbrFmtNum(s.values[i], opts.kind || "pct"))}${esc(opts.unit || "")}</title></circle>` : "").join("");
      return `<path d="${d}" stroke="${s.color}"/>${dots}`;
    }).join("");
    const legend = opts.series.map((s) => `<span class="wbr-lg"><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("");
    return `<svg class="wbr-chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><g class="wbr-grid">${grid}</g><g class="wbr-x">${xl}</g><g class="wbr-lines">${lines}</g></svg><div class="wbr-legend">${legend}</div>`;
  }
  function wbrBarChart(opts) {
    // opts: { labels:[], stacks:[{name, color, values:[]}], grouped, unit }
    const w = 520, h = opts.height || 150, padL = 36, padR = 12, padT = 12, padB = 24;
    const n = opts.labels.length;
    const grouped = !!opts.grouped;
    const totals = opts.labels.map((_, i) => opts.stacks.reduce((s, st) => s + (num(st.values[i]) || 0), 0));
    const peak = grouped
      ? Math.max(1, ...opts.stacks.flatMap((st) => st.values.map((v) => num(v) || 0)))
      : Math.max(1, ...totals);
    const max = opts.max || peak;
    const slot = (w - padL - padR) / Math.max(n, 1);
    const bw = Math.min(46, slot * 0.6);
    const y = (v) => padT + (h - padT - padB) * (1 - v / max);
    const tick = (v) => opts.unit === "%" ? `${Math.round(v)}%` : String(Math.round(v));
    const grid = [0, 0.5, 1].map((t) => `<line x1="${padL}" x2="${w - padR}" y1="${y(max * t).toFixed(1)}" y2="${y(max * t).toFixed(1)}"/><text x="${padL - 6}" y="${(y(max * t) + 3).toFixed(1)}" text-anchor="end">${tick(max * t)}</text>`).join("");
    const bars = opts.labels.map((l, i) => {
      const cx = padL + slot * i + slot / 2;
      let segs = "";
      if (grouped) {
        const groupW = Math.min(52, slot * 0.72);
        const each = groupW / Math.max(opts.stacks.length, 1);
        segs = opts.stacks.map((st, s) => {
          const raw = st.values[i];
          if (raw == null || raw === "") return "";
          const v = num(raw) || 0;
          const x = cx - groupW / 2 + s * each;
          const y1 = y(v);
          return `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${Math.max(2, each - 2).toFixed(1)}" height="${Math.max(0, y(0) - y1).toFixed(1)}" fill="${st.color}"><title>${esc(st.name)} · ${esc(l)}: ${v}${opts.unit || ""}</title></rect>`;
        }).join("");
      } else {
        let acc = 0;
        segs = opts.stacks.map((st) => {
          const v = num(st.values[i]) || 0; if (!v) return "";
          const y1 = y(acc + v), y0 = y(acc); acc += v;
          return `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y0 - y1).toFixed(1)}" fill="${st.color}"><title>${esc(st.name)} · ${esc(l)}: ${v}</title></rect>`;
        }).join("");
        if (totals[i]) segs += `<text x="${cx.toFixed(1)}" y="${(y(totals[i]) - 4).toFixed(1)}" text-anchor="middle" class="wbr-bar-total">${totals[i]}</text>`;
      }
      return segs + `<text x="${cx.toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(l)}</text>`;
    }).join("");
    const legend = opts.stacks.map((s) => `<span class="wbr-lg"><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("");
    return `<svg class="wbr-chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><g class="wbr-grid">${grid}</g><g class="wbr-x">${bars}</g></svg><div class="wbr-legend">${legend}</div>`;
  }
  function wbrHBarChart(opts) {
    const rows = opts.rows || [];
    if (!rows.length) return `<div class="empty">No reject reasons on this night's report.</div>`;
    const w = 640, rowH = 26, padL = 150, padR = 36, padT = 8, padB = 8;
    const h = padT + padB + rows.length * rowH;
    const max = Math.max(1, ...rows.flatMap((r) => [r.runner || 0, r.human || 0]));
    const x = (v) => padL + (w - padL - padR) * (v / max);
    const bars = rows.map((r, i) => {
      const y = padT + i * rowH;
      const runner = r.runner || 0;
      const human = r.human || 0;
      const rw = Math.max(0, x(runner) - padL);
      const hw = Math.max(0, x(human) - padL);
      return `<text x="${padL - 8}" y="${y + 16}" text-anchor="end">${esc(r.name)}</text>`
        + `<rect x="${padL}" y="${y + 3}" width="${rw.toFixed(1)}" height="8" fill="${opts.runner}"><title>${esc(r.name)} · runner: ${runner}</title></rect>`
        + `<text class="wbr-bar-total" x="${(padL + rw + 5).toFixed(1)}" y="${y + 10}">${runner}</text>`
        + `<rect x="${padL}" y="${y + 14}" width="${hw.toFixed(1)}" height="8" fill="${opts.human}"><title>${esc(r.name)} · human: ${human}</title></rect>`
        + `<text class="wbr-bar-total" x="${(padL + hw + 5).toFixed(1)}" y="${y + 21}">${human}</text>`;
    }).join("");
    return `<svg class="wbr-chart wbr-chart-tall" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMinYMin meet">${bars}</svg><div class="wbr-legend"><span class="wbr-lg"><i style="background:${opts.runner}"></i>SoleGen runner</span><span class="wbr-lg"><i style="background:${opts.human}"></i>Human designer</span></div>`;
  }

  function wbrStatus(kind, v) {
    if (v == null) return { cls: "none", text: "No data" };
    if (kind === "compliance") return v >= 95 ? { cls: "good", text: "On track" } : v >= 90 ? { cls: "watch", text: "Watch" } : { cls: "bad", text: "Behind" };
    if (kind === "ttfr") return v <= 60 ? { cls: "good", text: "On track" } : v <= 120 ? { cls: "watch", text: "Watch" } : { cls: "bad", text: "Behind" };
    return { cls: "none", text: "" };
  }

  const WBR_STEP_TEAMS = ["Design", "Printing", "Production", "Shipping"];
  function wbrStepOwner(r) {
    const group = String(r.station_group || r.station || "").trim();
    return group === "Production" && String(r.status).trim() === "POST_PRINT_QA" ? "Printing" : group;
  }
  function wbrStepCount(r) {
    const value = r["Step overdue"] ?? r.step_overdue;
    return String(value ?? "").trim() ? num(value) : null;
  }
  function wbrStepName(r) {
    const [base, suffix] = String(r.status || "").split(" — ");
    return [STATION_LABELS[base] || base || wbrStepOwner(r), suffix].filter(Boolean).join(" — ");
  }

  // Match the original station even when a different team owns the follow-up.
  // Notes must come from the selected night's report, not the open standup.
  function wbrStepContext(day, list) {
    const steps = new Map();
    const getStep = (r) => {
      const key = stationKey(r);
      if (!steps.has(key)) steps.set(key, {
        owner: wbrStepOwner(r), name: wbrStepName(r), orders: [], notes: [], poNotes: new Map(),
      });
      return steps.get(key);
    };
    const add = (step, note, po) => {
      if (!String(note.note || "").trim()) return;
      if (!po) { step.notes.push(note); return; }
      if (!step.poNotes.has(po)) step.poNotes.set(po, []);
      step.poNotes.get(po).push(note);
    };
    for (const r of day.data.delinquency) {
      const step = getStep(r);
      notesOnRow(r, Object.keys(r)).forEach((n) => add(step, n, n.po_number));
    }
    for (const d of list) {
      const step = getStep(d);
      step.orders.push(d);
      notesOnRow(d, Object.keys(d)).forEach((n) => add(step, n, n.po_number || d.po_number));
    }
    for (const n of day.data.notes || []) {
      const step = steps.get(stationKey(n));
      if (!step || n.page !== "delinquency") continue;
      if (n.level === "station") add(step, n);
      if (n.level === "po" && n.po_number) add(step, n, n.po_number);
    }
    return steps;
  }

  function wbrStepSnapshot(day, team) {
    return WBR_FACTORIES.map((factory) => {
      const rows = day.data.delinquency.filter((r) => String(r.factory).trim() === factory && WBR_STEP_TEAMS.includes(wbrStepOwner(r)));
      const scoped = team ? rows.filter((r) => wbrStepOwner(r) === team) : rows;
      const known = rows.some((r) => wbrStepCount(r) != null) && scoped.every((r) => wbrStepCount(r) != null);
      const count = known ? scoped.reduce((sum, r) => sum + wbrStepCount(r), 0) : null;
      return { factory, count, rows: scoped.filter((r) => wbrStepCount(r) > 0) };
    });
  }

  // A change in queue size is a net change, not a count of newly late orders.
  function wbrStepChange(current, previous) {
    if (current.count == null || previous?.count == null || current.count === previous.count) return "";
    const rising = current.count > previous.count;
    const changes = new Map();
    for (const r of previous.rows) changes.set(stationKey(r), { name: wbrStepName(r), value: -wbrStepCount(r) });
    for (const r of current.rows) {
      const key = stationKey(r);
      const change = changes.get(key) || { name: wbrStepName(r), value: 0 };
      change.value += wbrStepCount(r);
      changes.set(key, change);
    }
    const peak = [...changes.values()].sort((a, b) => rising ? b.value - a.value : a.value - b.value)[0];
    return rising ? `Largest increase: ${peak.name} +${peak.value}` : `Largest decrease: ${peak.name} ${peak.value}`;
  }

  function wbrStepInsight(row, context) {
    const step = context.get(stationKey(row));
    const count = wbrStepCount(row);
    const ages = step.orders.map((o) => o.days_past_step_due).filter((v) => v != null && v !== "").map(num).filter((v) => v != null);
    const oldest = ages.length ? Math.max(...ages) : null;
    const po = step.orders.find((o) => step.poNotes.has(o.po_number));
    const note = step.notes.length ? ["Station note", step.notes[0]]
      : po ? [`PO ${po.po_number}`, step.poNotes.get(po.po_number)[0]] : null;
    const facts = [];
    if (step.orders.length !== count) facts.push(`${step.orders.length} detail rows for ${count} orders`);
    if (oldest != null) facts.push(`Oldest: ${oldest} business day${oldest === 1 ? "" : "s"} late`);
    const categories = new Map();
    step.orders.forEach((o) => {
      const name = String(o.rework_category || "").trim();
      if (name) categories.set(name, (categories.get(name) || 0) + 1);
    });
    categories.forEach((n, name) => facts.push(`${name}: ${n}`));
    const customer = step.orders.filter((o) => isTrue(o.customer_overdue)).length;
    if (customer) facts.push(`${customer} also customer overdue`);
    return { ...step, factory: row.factory, count, oldest, facts: facts.join(" · "), note };
  }

  function renderWbrSteps(host, days) {
    const panel = el(`<section class="wbr-section wbr-steps">
      <div class="wbr-section-head"><div><h3>Step-overdue backlog, day by day</h3>
        <div class="muted">Orders still at a step after its due date. The customer deadline may still be on track.</div></div>
        <select aria-label="Filter step overdue by team"><option value="">All teams</option>${WBR_STEP_TEAMS.map((t) => `<option>${t}</option>`).join("")}</select>
      </div>
      <div class="step-layout"><div class="step-chart">
        <div class="wbr-legend">${WBR_FACTORIES.map((f) => `<span class="wbr-lg"><i style="background:${WBR_COLORS[f]}"></i>${f}</span>`).join("")}</div>
        <div class="step-days" role="group" aria-label="Select a report day"></div>
        <div class="muted small">Select a day to compare facilities. Each day is a snapshot, not new orders.</div>
      </div><div class="step-focus" aria-live="polite"></div></div>
      <details class="step-breakdown"><summary></summary><div class="step-list"></div></details>
    </section>`);
    const filter = panel.querySelector("select");
    const trend = panel.querySelector(".step-days");
    const focus = panel.querySelector(".step-focus");
    const breakdown = panel.querySelector(".step-list");
    let selected = days.length - 1;
    let series;

    function orderButton(factory, station, count, orders, text) {
      const button = el(`<button type="button" class="step-link">${esc(text)}</button>`);
      button.title = `Open ${factory} · ${station} · ${count} step overdue`;
      button.setAttribute("aria-label", button.title);
      button.onclick = () => openWbrDelinquencyDrawer(days[selected], { factory, station }, "Step overdue", orders, count);
      return button;
    }

    function stepInfo(step) {
      const note = step.note;
      const info = el(`<div class="step-info">
        <div class="step-facts">${esc(step.facts)}</div>
        ${note ? `<div class="wbr-step-note"><b>${esc(note[0])}:</b> ${renderNoteHtml(note[1].note)}</div>`
          : `<div class="muted">No delay note recorded for this step or its overdue POs.</div>`}
      </div>`);
      return info;
    }

    function selectDay(index) {
      selected = index;
      Array.from(trend.children).forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
      const day = days[index];
      const overdue = day.data.detail.filter((d) => d.bucket_kind === "wip" && WIP_FILTERS["Step overdue"](d));
      const context = wbrStepContext(day, overdue);
      focus.replaceChildren();
      breakdown.replaceChildren();
      const ranked = [];
      const byPriority = (a, b) => b.count - a.count || b.oldest - a.oldest || a.name.localeCompare(b.name);
      series[index].forEach((site, i) => {
        const { factory, count, rows } = site;
        const previous = series[index - 1]?.[i];
        const diff = count != null && previous?.count != null ? count - previous.count : null;
        const delta = diff == null ? "" : `${diff > 0 ? "+" : ""}${diff} vs ${days[index - 1].label}`;
        const box = el(`<div class="step-site" style="--site:${WBR_COLORS[factory]}">
          <div class="step-site-head"><strong>${factory}</strong><span>${esc(day.label)}</span></div>
          <div class="step-total"><span>${count ?? "—"}</span> <span class="muted">${esc(delta)}</span></div>
        </div>`);
        focus.appendChild(box);
        const change = wbrStepChange(site, previous);
        if (change) box.appendChild(el(`<div class="step-change">${esc(change)}</div>`));
        if (!count) {
          box.appendChild(el(`<p class="muted">${count == null ? "No station counts reported." : "No orders past their step due date."}</p>`));
          return;
        }
        const steps = rows.map((r) => wbrStepInsight(r, context)).sort(byPriority);
        ranked.push(...steps);
        const orders = steps.flatMap((s) => s.orders);
        const total = box.querySelector(".step-total");
        total.firstChild.replaceWith(orderButton(factory, filter.value || "All teams", count, orders, count));
        total.firstChild.appendChild(el(`<small> overdue ›</small>`));
        const top = steps[0];
        box.appendChild(orderButton(factory, top.name, top.count, top.orders, `Top step: ${top.name} · ${top.count} of ${count} ›`));
        box.appendChild(stepInfo(top));
      });
      panel.querySelector("details").hidden = !ranked.length;
      panel.querySelector("summary").textContent = `Review ${ranked.length} overdue step${ranked.length === 1 ? "" : "s"} · ${day.label}`;
      ranked.sort(byPriority).forEach((step) => {
        const row = el(`<div class="step-item"><div><strong>${esc(step.factory)}</strong></div></div>`);
        row.firstChild.appendChild(orderButton(step.factory, step.name, step.count, step.orders,
          `${step.name} · ${step.count} PO${step.count === 1 ? "" : "s"} ›`));
        row.appendChild(stepInfo(step));
        breakdown.appendChild(row);
      });
    }

    function draw() {
      series = days.map((day) => wbrStepSnapshot(day, filter.value));
      const peak = Math.max(1, ...series.flat().map((site) => site.count));
      trend.replaceChildren();
      series.forEach((sites, i) => {
        const label = days[i].label;
        const button = el(`<button type="button" class="step-day">
          <span class="step-pair">${sites.map(({ factory, count }) => `<span style="--site:${WBR_COLORS[factory]};height:${100 * count / peak}%"><b>${count ?? "—"}</b></span>`).join("")}</span>
          ${esc(label)}</button>`);
        button.title = [label, ...sites.map((s) => `${s.factory}: ${s.count ?? "not reported"}`)].join(" · ");
        button.setAttribute("aria-label", button.title);
        button.onclick = () => selectDay(i);
        trend.appendChild(button);
      });
      selectDay(selected);
    }
    filter.onchange = draw;
    draw();
    host.appendChild(panel);
  }

  function renderWbrOverview(host, week, days, latest) {
    const weekWord = week.closed ? "This week" : "Week to date";
    const sum = latest.data.summary;
    const v7 = (fac, metric) => wbrSummaryVal(sum, fac, metric, "Last 7d");
    const daily = (fac, metric, tf) => days.map((d) => wbrSummaryVal(d.data.summary, fac, metric, tf || "Last 2d"));
    const labels = days.map((d) => d.label);

    // ── A. Quality band ──
    const band = el(`<div class="wbr-band"></div>`);
    const fpyAll = v7("ALL", "First Pass Yield %");
    const rejAll = v7("ALL", "Overall Reject Rate");
    const headline = (fac, title, lead) => {
      const fpy = v7(fac, "First Pass Yield %");
      const rej = v7(fac, "Overall Reject Rate");
      const remake = v7(fac, "Customer Reject (Remake) %");
      const spark = fac === "ALL" ? "" : wbrSpark(daily(fac, "Overall Reject Rate"), true);
      const card = el(`<div class="wbr-band-card${lead ? " lead" : ""}"></div>`);
      card.innerHTML = `
        <div class="wbr-band-value">${esc(wbrFmtNum(fpy, "pct"))}<span>%</span></div>
        <div class="wbr-band-title">${esc(title)}</div>
        <div class="wbr-band-sub">${rej == null ? "No Last 7d row" : esc(wbrFmtNum(rej, "pct")) + "% rejected"}${remake == null ? "" : " · " + esc(wbrFmtNum(remake, "pct")) + "% customer remake"}</div>
        <div class="wbr-band-spark">${spark}</div>`;
      if (fac !== "ALL") {
        const row7 = wbrSummaryRow(sum, fac, "Overall Reject Rate", "Last 7d");
        const list = row7 ? wbrInsolesFor(latest.data, row7) : [];
        if (list.length) { card.classList.add("drill"); card.title = `Show the ${list.length} rejected insoles`; card.onclick = () => openWbrDrawer(`${fac} · Overall Reject Rate`, `Last 7d (${latest.label}): ${list.length} insoles behind ${row7.value}%`, list, "insole"); }
      }
      return card;
    };
    band.appendChild(headline("ALL", "Overall first pass yield", true));
    band.appendChild(headline("SOLEFORGE", "SoleForge first pass yield", false));
    band.appendChild(headline("SOLEMATE", "SoleMate first pass yield", false));

    // Leading causes from the latest night's Quality Detail (Last 7d, both facilities).
    const causes = el(`<div class="wbr-causes"></div>`);
    let qrows = (latest.data.quality || []).filter((q) => WBR_FACTORIES.includes(String(q.factory || "").trim()) && wbrNorm(q.timeframe) === "last 7d");
    let causeScope = `Last 7d · ${latest.label} report`;
    if (!qrows.length) {
      const seen = new Set();
      days.forEach((d) => (d.data.quality || []).forEach((q) => {
        if (!WBR_FACTORIES.includes(String(q.factory || "").trim()) || !isLast2d(q.timeframe)) return;
        const k = [q.metric, q.po_number || q.order_id, q.side].join("|");
        if (seen.has(k)) return; seen.add(k); qrows.push(q);
      }));
      causeScope = "Daily rows across the week, de-duplicated";
    }
    // Denominator: distinct insoles (order + side), since one insole can sit
    // under more than one metric (e.g. Printing Scrap and Overall Reject Rate).
    const distinct = new Set(qrows.map((q) => [q.po_number || q.order_id, q.side].join("|")));
    const total = distinct.size;
    // "Bad Job — Bad Job: Improper Finishing" → "Bad Job: Improper Finishing"
    const cleanReason = (s) => {
      const t = String(s || "").trim();
      const m = t.match(/^(.+?)\s+[—-]\s+\1:\s*(.+)$/);
      return m ? `${m[1]}: ${m[2]}` : (t || "Unspecified");
    };
    const byMetric = new Map();
    qrows.forEach((q) => {
      const m = String(q.metric || "Other").trim();
      const r = cleanReason(q.rejection_reasons);
      if (!byMetric.has(m)) byMetric.set(m, new Map());
      const mm = byMetric.get(m); mm.set(r, (mm.get(r) || 0) + 1);
    });
    // "Scrap %" lists the same insoles as "Printing Scrap %"; show it once.
    if (byMetric.has("Printing Scrap %") && byMetric.has("Scrap %")) byMetric.delete("Scrap %");
    const metricOrder = ["Printing Scrap %", "Top Cover Scrap %", "Customer Reject (Remake) %", "Overall Reject Rate", "Scrap %", "Rejected back to Foot Model Design %"];
    const metricTitle = { "Printing Scrap %": "Printing scrap", "Top Cover Scrap %": "Top cover scrap", "Customer Reject (Remake) %": "Customer remakes", "Overall Reject Rate": "Rejects found in-house", "Scrap %": "Scrap", "Rejected back to Foot Model Design %": "Sent back to design" };
    let causesHtml = `<div class="wbr-causes-head">Leading causes</div><div class="muted small">Both facilities · ${esc(causeScope)} · ${total} distinct rejected insole${total === 1 ? "" : "s"}</div>`;
    if (!total) causesHtml += `<div class="empty">No Quality Detail rows this week.</div>`;
    else causesHtml += `<div class="wbr-cause wbr-cause-cols"><span class="wbr-cause-name">Reason</span><span class="wbr-cause-count">Insoles</span><span class="wbr-cause-pct">Share of rejects</span></div>`;
    Array.from(byMetric.keys()).sort((a, b) => (metricOrder.indexOf(a) + 99) % 99 - (metricOrder.indexOf(b) + 99) % 99).forEach((m) => {
      const mm = byMetric.get(m);
      const top = Array.from(mm.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3);
      causesHtml += `<div class="wbr-cause-group">${esc(metricTitle[m] || m)}</div>` + top.map(([r, c]) => {
        const share = (c / total) * 100;
        return `<div class="wbr-cause"><span class="wbr-cause-name">${esc(r)}</span><span class="wbr-cause-count">${c}</span><span class="wbr-cause-pct"><i style="width:${Math.min(100, share * 3).toFixed(0)}%"></i>${esc(wbrFmtNum(share, "pct"))}%</span></div>`;
      }).join("");
    });
    causes.innerHTML = causesHtml;
    band.appendChild(causes);
    host.appendChild(band);

    // ── B. Team cards ──
    const teamSec = el(`<div class="wbr-section"></div>`);
    teamSec.appendChild(el(`<div class="wbr-section-head"><h3>Teams, ${esc(weekWord.toLowerCase())}</h3><span class="legend">Last 7d from the ${esc(latest.label)} report · backlog is the latest night's count · click a card to open that team's page</span></div>`));
    const strip = el(`<div class="wbr-teams"></div>`);
    const stationCard = (page, name, station, groups) => {
      const p99 = v7("ALL", `${station} TAT P99 (BD)`);
      const comp = v7("ALL", `${station} Compliance %`);
      const sf = v7("SOLEFORGE", `${station} Compliance %`), sm = v7("SOLEMATE", `${station} Compliance %`);
      const st = wbrStatus("compliance", comp);
      const sites = wbrStepSnapshot(latest, name);
      const step = sites.every((s) => s.count != null) ? sites[0].count + sites[1].count : "—";
      const cust = latest.data.delinquency.reduce((total, r) =>
        WBR_FACTORIES.includes(String(r.factory).trim()) && groups.includes(wbrStepOwner(r))
          ? total + (num(r.customer_overdue) || 0) : total, 0);
      const card = el(`<div class="wbr-team ${st.cls}"></div>`);
      card.innerHTML = `
        <div class="wbr-team-head"><span class="wbr-team-name">${esc(name)}</span><span class="wbr-chip ${st.cls}">${esc(st.text)}</span></div>
        <div class="wbr-team-big">${esc(wbrFmtNum(p99, "bd"))}<span>BD</span></div>
        <div class="wbr-team-label">${esc(station)} TAT P99</div>
        <div class="wbr-team-spark">${wbrSpark(daily("ALL", `${station} TAT P99 (BD)`), true)}</div>
        <div class="wbr-team-row"><span>Compliance</span><b>${esc(wbrFmtNum(comp, "pct"))}%</b></div>
        <div class="wbr-team-row muted small"><span>SoleForge ${esc(wbrFmtNum(sf, "pct"))}% · SoleMate ${esc(wbrFmtNum(sm, "pct"))}%</span></div>
        <div class="wbr-team-row"><span>Step overdue</span><b>${step}</b></div>
        <div class="wbr-team-row muted small"><span>SoleForge ${sites[0].count ?? "—"} · SoleMate ${sites[1].count ?? "—"}</span></div>
        <div class="wbr-team-row"><span>Customer overdue</span><b>${cust}</b></div>`;
      card.onclick = () => { showPage(page); };
      return card;
    };
    strip.appendChild(stationCard("wbr-design", "Design", "Design", ["Design"]));
    strip.appendChild(stationCard("wbr-printing", "Printing", "Printing", ["Printing"]));
    strip.appendChild(stationCard("wbr-production", "Production", "Production", ["Production"]));
    strip.appendChild(stationCard("wbr-shipping", "Shipping", "Shipping", ["Shipping", "Shipped to Received"]));
    {
      const ttfr = wbrPeakDaily(days, "ALL", "Pylon BH TTFR P99 — Inbound (min)", "yesterday");
      const vol = v7("ALL", "Pylon Ticket Volume");
      const inb = v7("ALL", "Pylon Ticket Volume — Inbound"), out = v7("ALL", "Pylon Ticket Volume — Outbound");
      const waiting = wbrSummaryVal(sum, "ALL", "Pylon Waiting on SF/Eng (open count)", "Last 7d");
      const waitAny = waiting != null ? waiting : wbrSummaryVal(sum, "ALL", "Pylon Waiting on SF/Eng (open count)", "yesterday");
      const st = wbrStatus("ttfr", ttfr);
      const card = el(`<div class="wbr-team ${st.cls}"></div>`);
      card.innerHTML = `
        <div class="wbr-team-head"><span class="wbr-team-name">Customer Support</span><span class="wbr-chip ${st.cls}">${esc(st.text)}</span></div>
        <div class="wbr-team-big">${esc(wbrFmtNum(ttfr, "min"))}<span>min</span></div>
        <div class="wbr-team-label">Inbound first response P99 · highest day</div>
        <div class="wbr-team-spark">${wbrSpark(daily("ALL", "Pylon BH TTFR P99 — Inbound (min)", "yesterday"), true)}</div>
        <div class="wbr-team-row"><span>Tickets</span><b>${esc(wbrFmtNum(vol, "count"))}</b></div>
        <div class="wbr-team-row muted small"><span>Inbound ${esc(wbrFmtNum(inb, "count"))} · Outbound ${esc(wbrFmtNum(out, "count"))}</span></div>
        <div class="wbr-team-row"><span>Waiting on SF/Eng</span><b>${esc(wbrFmtNum(waitAny, "count"))}</b></div>`;
      card.onclick = () => { showPage("wbr-cs"); };
      strip.appendChild(card);
    }
    teamSec.appendChild(strip);
    host.appendChild(teamSec);
    renderWbrSteps(host, days);

    // ── C. Charts ──
    const charts = el(`<div class="wbr-charts wbr-trends"></div>`);
    const chart = (title, sub, html) => {
      const c = el(`<div class="wbr-chart-card"></div>`);
      c.innerHTML = `<div class="wbr-chart-title">${esc(title)}</div><div class="muted small">${esc(sub)}</div>${html}`;
      return c;
    };
    charts.appendChild(chart("Overall turnaround P99, day by day", "Business days · each night's Last 2d", wbrLineChart({
      labels, kind: "bd", unit: " BD",
      series: WBR_FACTORIES.map((f) => ({ name: f, color: WBR_COLORS[f], values: daily(f, "Overall TAT P99 (BD)") })),
    })));
    charts.appendChild(chart("Reject rate, day by day", "% of completed insoles · each night's Last 2d", wbrLineChart({
      labels, kind: "pct", unit: "%", zero: true,
      series: WBR_FACTORIES.map((f) => ({ name: f, color: WBR_COLORS[f], values: daily(f, "Overall Reject Rate") })),
    })));
    charts.appendChild(chart("Support tickets, day by day", "Created that day · each night's Yesterday row", wbrBarChart({
      labels,
      stacks: [
        { name: "Inbound", color: WBR_COLORS.Inbound, values: daily("ALL", "Pylon Ticket Volume — Inbound", "yesterday") },
        { name: "Outbound", color: WBR_COLORS.Outbound, values: daily("ALL", "Pylon Ticket Volume — Outbound", "yesterday") },
      ],
    })));
    host.appendChild(charts);
    host.appendChild(el(`<p class="muted small wbr-foot">Percentiles are never averaged. Inbound first response P99 is the highest daily P99 this week. Status: compliance ≥95% on track, ≥90% watch, else behind; support first response ≤60 min on track, ≤120 watch.</p>`));
  }

  const SOLEGEN_RUNNER = "#257de0";
  const SOLEGEN_HUMAN = "#f47230";
  function solegenCol(row, names) {
    const keys = Object.keys(row || {});
    for (const name of names) {
      const want = wbrNorm(name);
      const hit = keys.find((k) => wbrNorm(k) === want);
      if (hit) return row[hit];
    }
    return "";
  }
  function solegenNum(row, names) {
    const v = num(solegenCol(row, names));
    return v == null ? 0 : v;
  }
  function solegenDay(row) {
    const m = String(solegenCol(row, ["Day (CT)", "day"]) || "").match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : "";
  }
  function solegenPct(n, d, digits) {
    if (!d) return "–";
    return (100 * n / d).toFixed(digits == null ? 1 : digits) + "%";
  }
  function solegenFmt(n) {
    return Number(n || 0).toLocaleString("en-US");
  }
  function renderSolegenDesign(host, week, days) {
    let source = null;
    for (let i = days.length - 1; i >= 0; i--) {
      if ((days[i].data.solegen || []).length) { source = days[i]; break; }
    }
    const sec = el(`<div class="wbr-section solegen-section"></div>`);
    sec.appendChild(el(`<div class="wbr-section-head"><h3>SoleGen design performance</h3><span class="legend">America/Chicago days from the ${source ? esc(source.pack.label) : "latest"} SoleGen Design Metrics tab · Design QC is SoleGen Review</span></div>`));
    if (!source) {
      sec.appendChild(el(`<div class="empty">This week's reports have no SoleGen Design Metrics tab yet.</div>`));
      host.appendChild(sec);
      return;
    }
    const start = utcKey(week.start);
    const end = utcKey(week.end);
    const daily = (source.data.solegen || []).map((row) => {
      const day = solegenDay(row);
      if (!day || day < start || day > end) return null;
      const runner = solegenNum(row, ["Designed by SoleGen runner"]);
      const human = solegenNum(row, ["Designed by human"]);
      const released = solegenNum(row, ["Orders designed → sent to print", "Orders designed -> sent to print"]);
      return {
        day,
        label: (() => {
          const d = new Date(day + "T00:00:00Z");
          return d.toLocaleString("en-US", { weekday: "short", timeZone: "UTC" }) + " " + (d.getUTCMonth() + 1) + "/" + d.getUTCDate();
        })(),
        designed: runner + human,
        human, runner,
        runnerRej: solegenNum(row, ["Runner designs rejected by Design QC"]),
        humanRej: solegenNum(row, ["Human designs rejected by Design QC"]),
        released,
        floor: solegenNum(row, ["Rejected from manufacturing back to design"]),
        floorRunner: solegenCol(row, ["Floor rejected — runner design", "Floor rejected - runner design"]),
        floorHuman: solegenCol(row, ["Floor rejected — human design", "Floor rejected - human design"]),
        stations: String(solegenCol(row, ["Manufacturing rejects by station"]) || ""),
      };
    }).filter(Boolean).sort((a, b) => a.day.localeCompare(b.day));
    if (!daily.length) {
      sec.appendChild(el(`<div class="empty">The SoleGen Design Metrics tab has no days in this week.</div>`));
      host.appendChild(sec);
      return;
    }
    const sum = (key) => daily.reduce((s, r) => s + (num(r[key]) || 0), 0);
    const designed = sum("designed"), runner = sum("runner"), human = sum("human");
    const runnerRej = sum("runnerRej"), humanRej = sum("humanRej");
    const released = sum("released"), floor = sum("floor");
    const split = daily.some((r) => r.floorRunner !== "" && r.floorRunner != null);
    const floorRunner = split ? daily.reduce((s, r) => s + (num(r.floorRunner) || 0), 0) : null;
    const floorHuman = split ? daily.reduce((s, r) => s + (num(r.floorHuman) || 0), 0) : null;
    const stations = {};
    daily.forEach((r) => String(r.stations || "").split(",").forEach((part) => {
      const bit = part.trim();
      if (!bit) return;
      const cut = bit.lastIndexOf(":");
      if (cut < 0) return;
      const name = bit.slice(0, cut).trim();
      const n = num(bit.slice(cut + 1));
      if (name && n != null) stations[name] = (stations[name] || 0) + n;
    }));
    const stationNote = Object.keys(stations).sort((a, b) => stations[b] - stations[a] || a.localeCompare(b)).map((k) => `${k} ${stations[k]}`).join(" · ");
    const kpis = [
      ["n", "Orders designed (sent to Design QC)", solegenFmt(designed), "Runner + human"],
      ["r", "Designed by SoleGen runner", solegenFmt(runner), solegenPct(runner, designed) + " of orders designed"],
      ["h", "Designed by human", solegenFmt(human), solegenPct(human, designed) + " of orders designed"],
      ["r", "Runner designs rejected by Design QC", solegenFmt(runnerRej), solegenPct(runnerRej, runner) + " of runner designs"],
      ["h", "Human designs rejected by Design QC", solegenFmt(humanRej), solegenPct(humanRej, human) + " of human designs"],
      ["n", "Floor rejected back to design", solegenFmt(floor), solegenPct(floor, released, 2) + " of " + solegenFmt(released) + " orders released to floor"],
    ];
    const kpi = el(`<div class="solegen-kpis"></div>`);
    kpis.forEach(([tone, label, value, sub]) => {
      kpi.appendChild(el(`<div class="solegen-kpi ${tone}"><div class="solegen-kpi-label">${esc(label)}</div><div class="solegen-kpi-value">${esc(value)}</div><div class="solegen-kpi-sub">${esc(sub)}</div></div>`));
    });
    sec.appendChild(kpi);
    const labels = daily.map((r) => r.label);
    const charts = el(`<div class="wbr-charts"></div>`);
    const card = (title, note, html) => {
      const c = el(`<div class="wbr-chart-card"></div>`);
      c.innerHTML = `<div class="wbr-chart-title">${esc(title)}</div>${html}<p class="muted small">${esc(note)}</p>`;
      return c;
    };
    charts.appendChild(card("Orders designed per day – who made the design", "Designs that reached Design QC that day. Weekend work is runner only.", wbrBarChart({
      labels, stacks: [
        { name: "SoleGen runner", color: SOLEGEN_RUNNER, values: daily.map((r) => r.runner) },
        { name: "Human designer", color: SOLEGEN_HUMAN, values: daily.map((r) => r.human) },
      ],
    })));
    charts.appendChild(card("Design QC reject rate per day – % of each group's designs", `Week: runner ${solegenPct(runnerRej, runner)} (${solegenFmt(runnerRej)} / ${solegenFmt(runner)}), human ${solegenPct(humanRej, human)} (${solegenFmt(humanRej)} / ${solegenFmt(human)}).`, wbrBarChart({
      labels, grouped: true, unit: "%", max: Math.max(25, ...daily.map((r) => Math.max(r.runner ? 100 * r.runnerRej / r.runner : 0, r.human ? 100 * r.humanRej / r.human : 0))),
      stacks: [
        { name: "Runner designs rejected %", color: SOLEGEN_RUNNER, values: daily.map((r) => r.runner ? +(100 * r.runnerRej / r.runner).toFixed(1) : null) },
        { name: "Human designs rejected %", color: SOLEGEN_HUMAN, values: daily.map((r) => r.human ? +(100 * r.humanRej / r.human).toFixed(1) : null) },
      ],
    })));
    charts.appendChild(card("Designs rejected by Design QC per day (count)", "A design rejected twice counts twice.", wbrBarChart({
      labels, grouped: true, stacks: [
        { name: "Runner designs rejected", color: SOLEGEN_RUNNER, values: daily.map((r) => r.runnerRej) },
        { name: "Human designs rejected", color: SOLEGEN_HUMAN, values: daily.map((r) => r.humanRej) },
      ],
    })));
    const floorNote = split
      ? `${solegenFmt(floor)} this week: ${solegenFmt(floorRunner)} on runner designs, ${solegenFmt(floorHuman)} on human designs.${stationNote ? " " + stationNote + "." : ""}`
      : `${solegenFmt(floor)} this week.${stationNote ? " " + stationNote + "." : ""}`;
    charts.appendChild(card("Floor rejections sent back to design per day", floorNote, wbrBarChart({
      labels,
      stacks: split ? [
        { name: "Printed design was runner", color: SOLEGEN_RUNNER, values: daily.map((r) => num(r.floorRunner) || 0) },
        { name: "Printed design was human", color: SOLEGEN_HUMAN, values: daily.map((r) => num(r.floorHuman) || 0) },
      ] : [
        { name: "Floor rejected back to design", color: "#8a8f98", values: daily.map((r) => r.floor) },
      ],
    })));
    sec.appendChild(charts);
    const reasons = (source.data.solegenReasons || []).map((row) => ({
      name: String(solegenCol(row, ["Reason", "reason"]) || "").trim(),
      runner: solegenNum(row, ["Runner", "Runner designs", "runner"]),
      human: solegenNum(row, ["Human", "Human designs", "human"]),
    })).filter((r) => r.name).sort((a, b) => (b.runner + b.human) - (a.runner + a.human) || a.name.localeCompare(b.name));
    const reasonCard = el(`<div class="wbr-chart-card solegen-reasons"></div>`);
    reasonCard.innerHTML = `<div class="wbr-chart-title">Why Design QC rejected designs – reasons, runner vs human</div>`
      + (reasons.length ? wbrHBarChart({ rows: reasons, runner: SOLEGEN_RUNNER, human: SOLEGEN_HUMAN }) : `<div class="empty">This night's report has no Design QC reject-reason rows yet.</div>`)
      + `<p class="muted small">A design can carry several reasons.</p>`;
    sec.appendChild(reasonCard);
    const table = el(`<div class="grid-wrap"><table class="grid wbr-table solegen-table"><thead><tr>
      <th>Day (CT)</th><th class="num">Orders designed</th><th class="num">Designed by human</th><th class="num">% of designed</th>
      <th class="num">Designed by SoleGen runner</th><th class="num">% of designed</th>
      <th class="num">Runner designs rejected by Design QC</th><th class="num">% of runner designs</th>
      <th class="num">Human designs rejected by Design QC</th><th class="num">% of human designs</th>
      <th class="num">Orders released to floor</th><th class="num">Floor rejected back to design</th><th class="num">% of released</th>
    </tr></thead><tbody></tbody></table></div>`);
    const tb = table.querySelector("tbody");
    const addRow = (r, weekRow) => {
      tb.appendChild(el(`<tr${weekRow ? ' class="solegen-week"' : ""}>
        <td class="text">${esc(r.label)}</td>
        <td class="num">${solegenFmt(r.designed)}</td>
        <td class="num">${solegenFmt(r.human)}</td>
        <td class="num">${solegenPct(r.human, r.designed)}</td>
        <td class="num">${solegenFmt(r.runner)}</td>
        <td class="num">${solegenPct(r.runner, r.designed)}</td>
        <td class="num">${solegenFmt(r.runnerRej)}</td>
        <td class="num">${solegenPct(r.runnerRej, r.runner)}</td>
        <td class="num">${solegenFmt(r.humanRej)}</td>
        <td class="num">${solegenPct(r.humanRej, r.human)}</td>
        <td class="num">${solegenFmt(r.released)}</td>
        <td class="num">${solegenFmt(r.floor)}</td>
        <td class="num">${solegenPct(r.floor, r.released, 2)}</td>
      </tr>`));
    };
    daily.forEach((r) => addRow(r, false));
    addRow({ label: "Week", designed, human, runner, runnerRej, humanRej, released, floor }, true);
    sec.appendChild(el(`<div class="wbr-section-head"><h3>Day-wise table</h3><span class="legend">Orders designed = designs that reached Design QC that day. Orders released to floor = Design QC approvals.</span></div>`));
    sec.appendChild(table);
    host.appendChild(sec);
  }

  function holdPlacedDate(value) {
    const s = String(value || "").trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (!m) return null;
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    return new Date(Date.UTC(y, Number(m[1]) - 1, Number(m[2])));
  }
  function holdPo(row) { return String(row["PO Number"] || "").trim(); }
  function holdText(row, col, blank) {
    const text = String(row[col] || "").trim();
    return text || blank;
  }
  // One row per PO. A hold that is still open on a later night replaces the earlier copy.
  function wbrManualHoldUnion(days) {
    const byPo = new Map();
    days.forEach((day) => {
      (day.data.holds || []).forEach((row) => {
        if (!isManualHold(row)) return;
        const po = holdPo(row);
        const key = po || `${day.pack.id}:${row._row}`;
        byPo.set(key, { row, day });
      });
    });
    return Array.from(byPo.values());
  }
  function wbrHoldPattern(rows, col, blank) {
    const groups = new Map();
    rows.forEach((item) => {
      const name = holdText(item.row, col, blank);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(item);
    });
    return Array.from(groups.entries())
      .map(([name, items]) => ({ name, items, count: items.length }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }
  function renderWbrHolds(host, week, days) {
    const sec = el(`<section class="wbr-section wbr-holds"></section>`);
    const last = days[days.length - 1];
    const friday = days.find((d) => (d.pack.covered || d.pack.date) && (d.pack.covered || d.pack.date).getUTCDay() === 5) || null;
    const fullDay = friday || last;
    const weekEnd = last.pack.covered || last.pack.date;
    const windowEnd = weekEnd && weekEnd.getTime() < addDays(week.start, 4).getTime() ? weekEnd : addDays(week.start, 4);
    const inWindow = (row) => {
      const placed = holdPlacedDate(row["Hold Placed On"]);
      if (!placed || !week.start || !windowEnd) return false;
      const dow = placed.getUTCDay();
      return dow >= 1 && dow <= 5 && placed.getTime() >= week.start.getTime() && placed.getTime() <= windowEnd.getTime();
    };
    const union = wbrManualHoldUnion(days);
    const missingDate = union.filter((item) => !holdPlacedDate(item.row["Hold Placed On"]));
    const weekHolds = union.filter((item) => inWindow(item.row))
      .sort((a, b) => holdText(a.row, "Clinician", "").localeCompare(holdText(b.row, "Clinician", "")) || holdPo(a.row).localeCompare(holdPo(b.row)));
    const clinicians = wbrHoldPattern(weekHolds, "Clinician", "No clinician recorded");
    const reasons = wbrHoldPattern(weekHolds, "Hold Reason", "No reason recorded");
    const top = clinicians[0];
    const range = `${wbrDayLabel({ covered: week.start })} – ${wbrDayLabel({ covered: windowEnd })}`;
    const fullRows = fullDay.data.holds || [];
    const fullManual = fullRows.filter(isManualHold).length;
    const fullOther = fullRows.length - fullManual;
    const weekend = fullRows.filter((row) => {
      const placed = holdPlacedDate(row["Hold Placed On"]);
      return isManualHold(row) && placed && placed.getTime() > windowEnd.getTime();
    }).length;

    sec.appendChild(el(`<div class="wbr-section-head"><div><h3>On Hold External · manual holds placed this week</h3>
      <div class="muted">Manual holds only. Each PO is counted once, even if it stayed on hold across several nightly reports. Auth Flip holds are not in these counts. Business days: ${esc(range)}.</div></div></div>`));
    if (!days.some((d) => (d.data.holdCols || []).length)) {
      sec.appendChild(el(`<div class="empty">No On Hold External Detail tab on this week's reports.</div>`));
      host.appendChild(sec);
      return;
    }
    const kpis = el(`<div class="wbr-hold-kpis"></div>`);
    kpis.appendChild(el(`<div class="wbr-hold-kpi"><b>${weekHolds.length}</b><span>Manual holds placed in these business days</span></div>`));
    kpis.appendChild(el(`<div class="wbr-hold-kpi"><b>${clinicians.length}</b><span>Clinicians with a manual hold this week</span></div>`));
    kpis.appendChild(el(`<div class="wbr-hold-kpi"><b>${reasons.length}</b><span>Distinct hold reasons this week</span></div>`));
    sec.appendChild(kpis);
    if (top && weekHolds.length) {
      sec.appendChild(el(`<p class="wbr-hold-note">${esc(top.name)} had the most manual holds placed this week: ${top.count} of ${weekHolds.length}.</p>`));
    } else {
      sec.appendChild(el(`<p class="wbr-hold-note muted">No manual hold was placed on these business days.</p>`));
    }
    if (missingDate.length) {
      sec.appendChild(el(`<p class="muted small">${missingDate.length} manual hold${missingDate.length === 1 ? "" : "s"} had no Hold Placed On date, so ${missingDate.length === 1 ? "it is" : "they are"} not in the week count.</p>`));
    }

    const split = el(`<div class="wbr-hold-split"></div>`);
    const listHost = el(`<div class="wbr-hold-list"></div>`);
    let filter = null;
    const paintList = () => {
      const shown = !filter ? weekHolds : weekHolds.filter((item) => holdText(item.row, filter.col, filter.blank) === filter.name);
      listHost.replaceChildren();
      const title = filter ? `${filter.name} · ${shown.length}` : `All ${shown.length} manual hold${shown.length === 1 ? "" : "s"} placed this week`;
      listHost.appendChild(el(`<div class="wbr-section-head"><h4>${esc(title)}</h4>${filter ? `<button type="button" class="linklike">Show all</button>` : ""}</div>`));
      const clear = listHost.querySelector("button");
      if (clear) clear.onclick = () => { filter = null; paintList(); };
      if (!shown.length) {
        listHost.appendChild(el(`<div class="empty">No manual holds in this group.</div>`));
        return;
      }
      const wrap = el(`<div class="grid-wrap"></div>`);
      const table = el(`<table class="grid"><thead><tr><th>PO</th><th>Clinician</th><th>Company</th><th>Hold Reason</th><th>Hold Placed On</th><th class="num">Days On Hold</th><th>Held From</th><th>Last seen</th></tr></thead><tbody></tbody></table>`);
      const tb = table.querySelector("tbody");
      shown.forEach((item) => {
        const tr = document.createElement("tr");
        const po = holdPo(item.row);
        tr.appendChild(el(`<td>${esc(po)}</td>`));
        tr.appendChild(el(`<td>${esc(holdText(item.row, "Clinician", "No clinician recorded"))}</td>`));
        tr.appendChild(el(`<td>${esc(holdText(item.row, "Company", ""))}</td>`));
        tr.appendChild(el(`<td class="text">${esc(holdText(item.row, "Hold Reason", "No reason recorded"))}</td>`));
        tr.appendChild(el(`<td>${esc(String(item.row["Hold Placed On"] || ""))}</td>`));
        tr.appendChild(el(`<td class="num">${esc(String(item.row["Days On Hold"] ?? ""))}</td>`));
        tr.appendChild(el(`<td>${esc(String(item.row["Held From"] || ""))}</td>`));
        tr.appendChild(el(`<td>${esc(item.day.label)}</td>`));
        tb.appendChild(tr);
      });
      wrap.appendChild(table);
      listHost.appendChild(wrap);
    };
    const patternCard = (title, col, blank, groups) => {
      const card = el(`<div class="wbr-hold-card"><h4>${esc(title)}</h4></div>`);
      if (!groups.length) {
        card.appendChild(el(`<p class="muted small">None this week.</p>`));
        return card;
      }
      const table = el(`<table><thead><tr><th>${esc(title)}</th><th class="num">Holds</th><th class="num">Share</th></tr></thead><tbody></tbody></table>`);
      const tb = table.querySelector("tbody");
      groups.forEach((group) => {
        const tr = document.createElement("tr");
        const name = el(`<td></td>`);
        const button = el(`<button type="button">${esc(group.name)}</button>`);
        button.onclick = () => { filter = { col, blank, name: group.name }; paintList(); listHost.scrollIntoView({ block: "nearest" }); };
        name.appendChild(button);
        tr.appendChild(name);
        tr.appendChild(el(`<td class="num">${group.count}</td>`));
        tr.appendChild(el(`<td class="num">${weekHolds.length ? Math.round(100 * group.count / weekHolds.length) : 0}%</td>`));
        tb.appendChild(tr);
      });
      card.appendChild(table);
      return card;
    };
    split.appendChild(patternCard("Clinician", "Clinician", "No clinician recorded", clinicians));
    split.appendChild(patternCard("Hold Reason", "Hold Reason", "No reason recorded", reasons));
    sec.appendChild(split);
    paintList();
    sec.appendChild(listHost);

    const full = el(`<div class="wbr-hold-full"></div>`);
    const fullLabel = friday
      ? `Friday ${fullDay.label} · full On Hold External list, as reported`
      : `${fullDay.label} · full On Hold External list, as reported. The Friday report is not in yet.`;
    full.appendChild(el(`<div class="wbr-section-head"><div><h3>${esc(fullLabel)}</h3>
      <div class="muted">Copied from that night's On Hold External Detail tab. ${fullRows.length} hold${fullRows.length === 1 ? "" : "s"}: ${fullManual} manual, ${fullOther} Auth Flip. This list is every hold still open on that report, including holds placed before this week.</div></div></div>`));
    if (weekend) {
      full.appendChild(el(`<p class="muted small">${weekend} manual hold${weekend === 1 ? "" : "s"} on this list ${weekend === 1 ? "was" : "were"} placed after ${esc(wbrDayLabel({ covered: windowEnd }))}. The Monday report is built after the weekend, so those holds are on the full list and outside this week's business-day count.</p>`));
    }
    if (!(fullDay.data.holdCols || []).length) {
      full.appendChild(el(`<div class="empty">That night has no On Hold External Detail tab.</div>`));
    } else if (!fullRows.length) {
      full.appendChild(el(`<div class="empty">That night's On Hold External Detail tab has no rows.</div>`));
    } else {
      const cols = fullDay.data.holdCols.filter((c) => !isNoteHeader(c));
      const wrap = el(`<div class="grid-wrap"></div>`);
      const table = el(`<table class="grid"><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody></tbody></table>`);
      const tb = table.querySelector("tbody");
      fullRows.forEach((row) => {
        const tr = document.createElement("tr");
        cols.forEach((c) => {
          const td = document.createElement("td");
          td.textContent = row[c] == null ? "" : String(row[c]);
          if (c === "Days On Hold") td.className = "num";
          tr.appendChild(td);
        });
        tb.appendChild(tr);
      });
      wrap.appendChild(table);
      full.appendChild(wrap);
    }
    sec.appendChild(full);
    host.appendChild(sec);
  }

  const WBR_CAUSE_TITLE = {
    "Printing Scrap %": "Printing scrap",
    "Top Cover Scrap %": "Top cover scrap",
    "Customer Reject (Remake) %": "Customer remakes",
    "Overall Reject Rate": "Rejects found in-house",
    "Scrap %": "Scrap",
    "Rejected back to Foot Model Design %": "Sent back to design",
  };
  const WBR_PEOPLE_STATIONS = {
    "wbr-printing": ["Printing", "Post-print QA"],
    "wbr-production": ["Gluing", "Finishing", "Quality Control"],
    "wbr-shipping": ["Shipping"],
  };

  function wbrCleanReason(s) {
    const t = String(s || "").trim();
    const m = t.match(/^(.+?)\s+[—-]\s+\1:\s*(.+)$/);
    return m ? `${m[1]}: ${m[2]}` : (t || "Unspecified");
  }

  function wbrReasonParts(s) {
    const raw = String(s || "").trim();
    if (!raw) return ["Unspecified"];
    const parts = [];
    raw.split(/\s*;\s*/).forEach((part) => {
      const clean = wbrCleanReason(part);
      if (clean && !parts.includes(clean)) parts.push(clean);
    });
    return parts.length ? parts : ["Unspecified"];
  }

  function wbrInsoleKey(q) {
    return [q.po_number || q.order_id, q.side].join("|");
  }

  function wbrQualityRows(latest, days) {
    let qrows = (latest.data.quality || []).filter((q) => WBR_FACTORIES.includes(String(q.factory || "").trim()) && wbrNorm(q.timeframe) === "last 7d");
    let causeScope = `Last 7d · ${latest.label} report`;
    if (!qrows.length) {
      const seen = new Set();
      days.forEach((d) => (d.data.quality || []).forEach((q) => {
        if (!WBR_FACTORIES.includes(String(q.factory || "").trim()) || !isLast2d(q.timeframe)) return;
        const k = [q.metric, q.po_number || q.order_id, q.side].join("|");
        if (seen.has(k)) return;
        seen.add(k);
        qrows.push(q);
      }));
      causeScope = "Daily rows across the week, de-duplicated";
    }
    return { qrows, causeScope };
  }

  function wbrCauseInsole(q) {
    const pills = [];
    if (q.side) pills.push(String(q.side));
    if (q.rejection_reasons) pills.push(String(q.rejection_reasons));
    const meta = [];
    if (q.sources) meta.push(`source: ${q.sources}`);
    if (q.device_type) meta.push(String(q.device_type));
    if (q.printer_numbers) meta.push(`printer ${q.printer_numbers}`);
    return {
      po_number: q.po_number || q.order_id || "", workbench_id: q.workbench_id || "",
      company_name: q.company_name || "", pills, meta: meta.join(" · "),
    };
  }

  function renderWbrCauses(host, latest, days, metrics) {
    const { qrows, causeScope } = wbrQualityRows(latest, days);
    const distinct = new Set(qrows.map(wbrInsoleKey));
    const total = distinct.size;
    const wanted = new Set(metrics);
    const byMetric = new Map();
    qrows.forEach((q) => {
      const m = String(q.metric || "").trim();
      if (!wanted.has(m)) return;
      if (!byMetric.has(m)) byMetric.set(m, new Map());
      const mm = byMetric.get(m);
      wbrReasonParts(q.rejection_reasons).forEach((r) => {
        if (!mm.has(r)) mm.set(r, []);
        const rows = mm.get(r);
        if (!rows.some((row) => wbrInsoleKey(row) === wbrInsoleKey(q))) rows.push(q);
      });
    });
    const groups = metrics.map((m) => {
      const mm = byMetric.get(m) || new Map();
      const reasons = Array.from(mm.entries()).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
      return { metric: m, title: WBR_CAUSE_TITLE[m] || m, reasons };
    }).filter((g) => g.reasons.length);
    const reasonCount = groups.reduce((n, g) => n + g.reasons.length, 0);
    const top = groups.flatMap((g) => g.reasons.map(([reason, rows]) => ({ title: g.title, reason, count: rows.length }))).sort((a, b) => b.count - a.count)[0];
    const sec = el(`<div class="wbr-section"></div>`);
    const box = el(`<div class="wbr-causes wbr-causes-full"></div>`);
    const toggle = el(`<button type="button" class="wbr-causes-toggle" aria-expanded="${state.wbr.causesOpen ? "true" : "false"}"></button>`);
    toggle.appendChild(el(`<span class="wbr-causes-head">What caused the scrap</span>`));
    const summary = !total || !groups.length
      ? "No Quality Detail rows for this team this week."
      : `${reasonCount} reason${reasonCount === 1 ? "" : "s"} · ${total} distinct rejected insole${total === 1 ? "" : "s"}${top ? ` · top: ${top.reason} (${top.count})` : ""}`;
    toggle.appendChild(el(`<span class="muted small">${esc(summary)}</span>`));
    toggle.appendChild(el(`<span class="wbr-causes-chevron">${state.wbr.causesOpen ? "Hide" : "Open"}</span>`));
    toggle.onclick = () => {
      state.wbr.causesOpen = !state.wbr.causesOpen;
      if (!state.wbr.causesOpen) state.wbr.causeOpen = "";
      renderWbr();
    };
    box.appendChild(toggle);
    if (state.wbr.causesOpen) {
      box.appendChild(el(`<div class="muted small wbr-causes-scope">Both facilities · ${esc(causeScope)}. An insole with more than one reason counts in each. Click a reason to open the insoles.</div>`));
      if (!total || !groups.length) box.appendChild(el(`<div class="empty">No Quality Detail rows for this team this week.</div>`));
      else {
        box.appendChild(el(`<div class="wbr-cause wbr-cause-cols"><span class="wbr-cause-name">Reason</span><span class="wbr-cause-count">Insoles</span><span class="wbr-cause-pct">Share of rejects</span></div>`));
        groups.forEach((g) => {
          box.appendChild(el(`<div class="wbr-cause-group">${esc(g.title)}</div>`));
          const showAll = !!state.wbr.causeAll[g.metric];
          const visible = showAll ? g.reasons : g.reasons.slice(0, 5);
          visible.forEach(([reason, rows]) => {
            const share = total ? (rows.length / total) * 100 : 0;
            const key = g.metric + "\n" + reason;
            const open = state.wbr.causeOpen === key;
            const btn = el(`<button type="button" class="wbr-cause wbr-cause-open${open ? " open" : ""}" aria-expanded="${open ? "true" : "false"}"><span class="wbr-cause-name">${esc(reason)}</span><span class="wbr-cause-count">${rows.length}</span><span class="wbr-cause-pct"><i style="width:${Math.min(100, share * 3).toFixed(0)}%"></i>${esc(wbrFmtNum(share, "pct"))}%</span></button>`);
            btn.onclick = () => {
              state.wbr.causeOpen = open ? "" : key;
              renderWbr();
            };
            box.appendChild(btn);
            if (open) {
              const list = el(`<div class="wbr-cause-insoles"></div>`);
              rows.forEach((q) => {
                const item = wbrCauseInsole(q);
                const row = el(`<div class="wbr-cause-insole"></div>`);
                const po = item.workbench_id
                  ? `<a href="https://admin.hikemedical.com/hike/operations/workbenches/${esc(item.workbench_id)}" target="_blank" rel="noopener">${esc(item.po_number || item.workbench_id)}</a>`
                  : esc(item.po_number || "—");
                row.appendChild(el(`<div class="wbr-cause-insole-po">${po}</div>`));
                row.appendChild(el(`<div class="muted small">${esc([item.company_name, item.pills.join(" · "), item.meta].filter(Boolean).join(" · "))}</div>`));
                list.appendChild(row);
              });
              box.appendChild(list);
            }
          });
          if (g.reasons.length > 5) {
            const more = el(`<button type="button" class="linklike wbr-cause-more">${showAll ? "Show top 5" : `Show all ${g.reasons.length} reasons`}</button>`);
            more.onclick = () => {
              state.wbr.causeAll[g.metric] = !showAll;
              renderWbr();
            };
            box.appendChild(more);
          }
        });
      }
    }
    sec.appendChild(box);
    host.appendChild(sec);
  }

  function wbrPersonStation(station) {
    const s = String(station || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    if (s === "printing" || s === "print") return "Printing";
    if (s === "post print qa" || s === "postprint qa") return "Post-print QA";
    if (s === "gluing" || s === "needs gluing") return "Gluing";
    if (s === "finishing" || s === "needs finishing") return "Finishing";
    if (s === "qc" || s === "quality control" || s === "needs quality control") return "Quality Control";
    if (s === "shipping" || s === "needs shipping" || s === "needs shipping internal") return "Shipping";
    return "";
  }

  function wbrWeekPersonCols(week, cols) {
    return dateColumns(cols).filter((col) => {
      const md = monthDay(col);
      if (!md) return false;
      let year = week.start.getUTCFullYear();
      let dt = Date.UTC(year, md.month - 1, md.day);
      if (dt < week.start.getTime() - 180 * 864e5) dt = Date.UTC(year + 1, md.month - 1, md.day);
      if (dt > week.end.getTime() + 180 * 864e5) dt = Date.UTC(year - 1, md.month - 1, md.day);
      return dt >= week.start.getTime() && dt <= week.end.getTime();
    });
  }

  function wbrPeopleBoard(week, latest, page) {
    const stations = WBR_PEOPLE_STATIONS[page] || [];
    const cols = latest.data.peopleCols || [];
    const dayCols = wbrWeekPersonCols(week, cols);
    const grouped = new Map();
    (latest.data.people || []).forEach((row) => {
      const station = wbrPersonStation(row.station);
      if (!stations.includes(station)) return;
      const who = String(row.completed_by || "").trim();
      if (!who || isHiddenPerson(who)) return;
      const facility = station === "Printing" ? String(row.facility || row.factory || "").trim() : "";
      const owner = mailboxOwner(who) || who.toLowerCase();
      const key = [station, facility, owner].join("\n");
      let person = grouped.get(key);
      if (!person) {
        person = {
          station, facility, who, owner, name: displayName(who),
          days: dayCols.map((col) => ({ col, label: dateLabel(col), qty: 0, minutes: 0 })),
        };
        grouped.set(key, person);
      }
      dayCols.forEach((col, i) => {
        const cell = parseThroughput(row[col]);
        person.days[i].qty += cell.qty;
        person.days[i].minutes += cell.minutes;
      });
    });
    const people = [...grouped.values()].map((p) => {
      p.total = p.days.reduce((s, d) => s + d.qty, 0);
      p.worked = p.days.filter((d) => d.qty > 0).length;
      return p;
    }).filter((p) => p.total > 0);
    const boards = [];
    stations.forEach((station) => {
      const rows = people.filter((p) => p.station === station);
      const facilities = station === "Printing"
        ? [...new Set(rows.map((p) => p.facility || ""))].sort()
        : [""];
      facilities.forEach((facility) => {
        const list = rows.filter((p) => (p.facility || "") === facility).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
        if (!list.length) return;
        list.forEach((p, i) => { p.rank = i + 1; });
        boards.push({
          station,
          facility,
          label: facility ? `${station} · ${facility}` : station,
          people: list,
          total: list.reduce((s, p) => s + p.total, 0),
        });
      });
    });
    return { dayCols, people, boards };
  }

  function renderWbrPerson(host, week, latest, page) {
    const board = wbrPeopleBoard(week, latest, page);
    const focus = state.wbr.person || {};
    const station = board.boards.find((s) => s.station === focus.station && (s.facility || "") === (focus.facility || ""));
    const person = station && station.people.find((p) => p.owner === focus.owner);
    if (!station || !person) {
      state.wbr.person = null;
      renderWbr();
      return;
    }
    const noun = page === "wbr-shipping" ? "orders" : "insoles";
    const series = board.boards
      .filter((s) => !(s.station === "Printing" && (s.facility || "") !== (person.facility || "")))
      .map((s) => {
        const match = s.people.find((p) => p.owner === person.owner);
        return match ? { label: s.label, days: match.days } : null;
      })
      .filter(Boolean);
    const combined = series.length > 1
      ? person.days.map((d, i) => ({ label: d.label, qty: series.reduce((sum, ser) => sum + (ser.days[i] ? ser.days[i].qty : 0), 0), minutes: 0 }))
      : person.days;
    host.appendChild(el(`<div class="page-head"><h2>${esc(person.name)}</h2><span class="legend">${esc(station.label)} · rank ${person.rank} · ${person.total} ${noun} this week</span></div>`));
    const back = el(`<button type="button" class="btn back-board">Back to People performance</button>`);
    back.onclick = () => { state.wbr.person = null; renderWbr(); };
    host.appendChild(back);
    const dir = directionLine(combined, series.length > 1 ? "insoles" : noun);
    if (dir) host.appendChild(el(`<p class="direction direction-${dir.kind}">${esc(dir.text)}</p>`));
    const chart = el(`<div class="chart-card"><div class="chart-title">${esc(person.name)} · ${noun} by day · week of ${esc(wbrWeekRange(week))}</div><div class="chart-scroll"></div></div>`);
    chart.querySelector(".chart-scroll").appendChild(series.length > 1 ? trendChartStacked(series) : trendChart(person.days));
    if (series.length > 1) {
      const legend = el(`<p class="target-legend"></p>`);
      series.forEach((ser) => {
        const key = el(`<span class="target-key"><i class="swatch"></i>${esc(ser.label)} ${ser.days.reduce((s, d) => s + d.qty, 0)}</span>`);
        key.querySelector(".swatch").style.background = stationColor(ser.label);
        legend.appendChild(key);
      });
      chart.appendChild(legend);
    }
    host.appendChild(chart);
  }

  function renderWbrPeople(host, week, latest, page) {
    const board = wbrPeopleBoard(week, latest, page);
    const sec = el(`<div class="wbr-section"></div>`);
    const noun = page === "wbr-shipping" ? "orders" : "insoles";
    const stations = WBR_PEOPLE_STATIONS[page] || [];
    sec.appendChild(el(`<div class="wbr-section-head"><h3>People performance</h3><span class="legend">${esc(stations.join(", "))} · ${esc(noun)} from Prev Day by Person on the ${esc(latest.label)} report · week of ${esc(wbrWeekRange(week))}. Click a profile to open the day chart.</span></div>`));
    if (!board.dayCols.length || !board.people.length) {
      sec.appendChild(el(`<div class="empty">No Prev Day by Person counts for this team this week.</div>`));
      host.appendChild(sec);
      return;
    }
    board.boards.forEach((station) => {
      const block = el(`<section class="station-board"><h3>${esc(station.label)} · ${station.total} ${noun}</h3><div class="profile-row"></div></section>`);
      const row = block.querySelector(".profile-row");
      station.people.forEach((person) => {
        const btn = el(`<button type="button" class="profile"></button>`);
        btn.setAttribute("aria-label", `${person.name}, rank ${person.rank} at ${station.label}, ${person.total} ${noun} this week`);
        btn.appendChild(el(`<span class="rank">${person.rank}</span>`));
        btn.appendChild(el(`<span class="who">${esc(person.name)}</span>`));
        btn.appendChild(el(`<span class="score">${person.total}</span>`));
        btn.appendChild(el(`<span class="unit">${noun} this week</span>`));
        btn.appendChild(el(`<span class="unit">${person.worked} day${person.worked === 1 ? "" : "s"}</span>`));
        btn.onclick = () => {
          state.wbr.person = { page, station: station.station, facility: station.facility || "", owner: person.owner };
          renderWbr();
          window.scrollTo(0, 0);
        };
        row.appendChild(btn);
      });
      sec.appendChild(block);
    });
    host.appendChild(sec);
  }

  function renderWbr() {
    const page = WBR_TEAMS[state.wbrPage] ? state.wbrPage : "wbr-overview";
    const team = WBR_TEAMS[page];
    const host = $("page-" + page); if (!host) return;
    host.innerHTML = "";
    const weeks = wbrWeeksFromPacks();
    const weekIdx = Math.max(0, weeks.findIndex((w) => w.key === state.wbr.weekKey));
    const week = weeks[weekIdx];
    const factories = team.factories || WBR_FACTORIES;
    const dailyTf = team.dailyTf || "Last 2d";

    const head = el(`<div class="page-head"><h2>Weekly Business Review — ${esc(team.label)}</h2></div>`);
    if (week) {
      const bar = el(`<div class="wbr-bar"></div>`);
      const nav = el(`<div class="wbr-week-nav"></div>`);
      const prevBtn = el(`<button type="button" class="pack-nav" aria-label="Previous week">‹</button>`);
      const nextBtn = el(`<button type="button" class="pack-nav" aria-label="Next week">›</button>`);
      prevBtn.disabled = weekIdx >= weeks.length - 1;
      nextBtn.disabled = weekIdx <= 0;
      prevBtn.onclick = () => loadWbrWeek(weeks[weekIdx + 1].key);
      nextBtn.onclick = () => loadWbrWeek(weeks[weekIdx - 1].key);
      nav.appendChild(prevBtn);
      nav.appendChild(el(`<span class="wbr-week-label">Week of ${esc(wbrWeekRange(week))}</span>`));
      nav.appendChild(nextBtn);
      bar.appendChild(nav);
      bar.appendChild(el(`<span class="afo-badge">${week.packs.length} nightly ${week.packs.length === 1 ? "report" : "reports"}</span>`));
      if (!week.closed) bar.appendChild(el(`<span class="afo-badge warn" title="The Friday report has not come in yet. Week numbers are week to date.">Week to date</span>`));
      head.appendChild(bar);
    }
    host.appendChild(head);
    if (team.intro) host.appendChild(el(`<p class="wbr-intro muted">${esc(team.intro)}</p>`));

    if (state.wbr.loading) { host.appendChild(el(`<div class="empty">Loading this week's nightly reports…</div>`)); return; }
    if (state.wbr.error) { host.appendChild(el(`<div class="empty">${esc(state.wbr.error)}</div>`)); return; }
    if (!week || !week.packs.length) { host.appendChild(el(`<div class="empty">No nightly Ops Standup reports found for this week.</div>`)); return; }

    const days = week.packs.map((p) => ({
      pack: p,
      label: wbrDayLabel(p),
      data: state.wbr.cache[p.id] || { summary: [], delinquency: [], detail: [], orders: [], quality: [], pylon: [], holds: [], holdCols: [], people: [], peopleCols: [] },
    }));
    const latest = days[days.length - 1];
    const dailyVals = (fac, metric) => days.map((d) => wbrSummaryVal(d.data.summary, fac, metric, dailyTf));
    const dailyLabel = dailyTf === "yesterday" ? "that night's Yesterday row" : "that night's Last 2d";

    if (state.wbr.person && state.wbr.person.page === page) {
      renderWbrPerson(host, week, latest, page);
      return;
    }

    if (page === "wbr-overview") { renderWbrOverview(host, week, days, latest); return; }
    if (page === "wbr-design") renderSolegenDesign(host, week, days);

    // ── 1. Week at a glance ──
    const kpiSec = el(`<div class="wbr-section"></div>`);
    const weekWord = week.closed ? "Week" : "Week to date";
    kpiSec.appendChild(el(`<div class="wbr-section-head"><h3>${weekWord} at a glance</h3><span class="legend">${page === "wbr-cs" ? "Inbound first response P99 is the highest daily P99 this week. Other numbers are the \"Last 7d\" row from the " + esc(latest.label) + " report (" + esc(latest.pack.label) + " pack). Percentiles are never averaged." : "Each number is the \"Last 7d\" row from the " + esc(latest.label) + " report (" + esc(latest.pack.label) + " pack). Percentiles are read as published, never averaged."}</span></div>`));
    const kpiGrid = el(`<div class="wbr-kpi-grid"></div>`);
    const kpiCols = team.factories ? team.factories : WBR_FACTORIES.concat(["ALL"]);
    kpiGrid.classList.toggle("one", kpiCols.length === 1);
    kpiCols.forEach((fac) => {
      const col = el(`<div class="wbr-kpi-col"></div>`);
      col.appendChild(el(`<div class="wbr-kpi-fac">${fac === "ALL" ? (team.factories ? "All tickets" : "All insoles (combined)") : esc(fac)}</div>`));
      team.kpis.forEach((k) => {
        const row7 = wbrSummaryRow(latest.data.summary, fac, k.name, "Last 7d");
        const peak = k.kind === "min" ? wbrPeakDaily(days, fac, k.name, dailyTf) : null;
        const v = k.kind === "min" ? peak : (row7 ? num(row7.value) : null);
        const card = el(`<div class="wbr-kpi"></div>`);
        card.appendChild(el(`<div class="wbr-kpi-label">${esc(k.label)}</div>`));
        card.appendChild(el(`<div class="wbr-kpi-value">${esc(wbrFmtNum(v, k.kind))}<span class="wbr-kpi-unit">${v == null ? "" : esc(k.unit)}</span></div>`));
        const spark = wbrSpark(dailyVals(fac, k.name), k.lowerBetter);
        const foot = k.kind === "min" ? (v == null ? "No daily P99" : "Highest daily P99") : (v == null ? "No Last 7d row" : "Last 7d");
        card.appendChild(el(`<div class="wbr-kpi-foot">${spark}<span class="muted">${foot}</span></div>`));
        if (row7 && k.drill === "insole") {
          const list = wbrInsolesFor(latest.data, row7);
          if (list.length) {
            card.classList.add("drill");
            card.title = `Show the ${list.length} insole${list.length === 1 ? "" : "s"} behind this number`;
            card.onclick = () => openWbrDrawer(`${fac} · ${k.name}`, `Last 7d (${latest.label}): ${list.length} insole${list.length === 1 ? "" : "s"} behind ${row7.value}%`, list, "insole");
          }
        }
        col.appendChild(card);
      });
      kpiGrid.appendChild(col);
    });
    kpiSec.appendChild(kpiGrid);
    host.appendChild(kpiSec);

    if (page === "wbr-printing") renderWbrCauses(host, latest, days, ["Printing Scrap %"]);
    if (page === "wbr-production") renderWbrCauses(host, latest, days, ["Top Cover Scrap %", "Overall Reject Rate"]);
    if (page === "wbr-printing" || page === "wbr-production" || page === "wbr-shipping") renderWbrPeople(host, week, latest, page);

    // ── 2. Day by day per facility ──
    factories.forEach((fac) => {
      const has = days.some((d) => d.data.summary.some((r) => String(r.factory || "").trim() === fac));
      if (!has) return;
      const sec = el(`<div class="wbr-section"></div>`);
      const title = fac === "ALL" ? "Day by day" : `${fac} — day by day`;
      sec.appendChild(el(`<div class="wbr-section-head"><h3>${esc(title)}</h3><span class="legend">Daily = ${esc(dailyLabel)}, labelled by the day it covers · ${weekWord} = latest Last 7d${page === "wbr-cs" ? "; first-response percentiles = highest daily value" : ""} · Click a blue number to see what is behind it</span></div>`));
      const wrap = el(`<div class="grid-wrap"></div>`);
      const table = el(`<table class="grid wbr-table"><thead><tr><th>Metric</th>${days.map((d) => `<th class="num wbr-day-start" title="${esc(d.pack.label)} pack">${esc(d.label)}</th>`).join("")}<th class="num wbr-week-col">${weekWord}</th></tr></thead><tbody></tbody></table>`);
      const tb = table.querySelector("tbody");
      let lastGroup = "";
      team.metrics.forEach((m) => {
        if (m.group !== lastGroup) {
          lastGroup = m.group;
          tb.appendChild(el(`<tr class="wbr-group-row"><td colspan="${days.length + 2}">${esc(m.group)}</td></tr>`));
        }
        const tr = document.createElement("tr");
        tr.appendChild(el(`<td class="text">${esc(m.name)}</td>`));
        const vals = [];
        days.forEach((d) => {
          const row = wbrSummaryRow(d.data.summary, fac, m.name, dailyTf);
          const v = row ? num(row.value) : null;
          if (v !== null) vals.push(v);
          const td = el(`<td class="num wbr-day-start">${esc(wbrFmtNum(v, m.kind))}</td>`);
          if (row && v !== null && v !== 0 && m.drill) {
            const list = wbrListFor(d.data, row, m.drill);
            if (list.length) {
              const unit = wbrUnitName(m.drill);
              td.classList.add("clickable");
              td.title = `Show the ${list.length} ${unit}${list.length === 1 ? "" : "s"} behind this number`;
              const sub = `${d.label} (${row.timeframe}): ${list.length} ${unit}${list.length === 1 ? "" : "s"}${m.kind === "pct" ? ` behind ${row.value}%` : ""}`;
              td.onclick = m.drill === "pylon"
                ? () => openWbrPylonDrawer(m.name, sub, list)
                : () => openWbrDrawer(`${fac} · ${m.name}`, sub, list, m.drill);
            }
          }
          tr.appendChild(td);
        });
        const row7 = wbrSummaryRow(latest.data.summary, fac, m.name, "Last 7d");
        let weekVal = row7 ? num(row7.value) : null;
        let weekTitle = `Last 7d from the ${latest.label} report`;
        if (m.kind === "min") {
          weekVal = vals.length ? Math.max(...vals) : null;
          weekTitle = weekVal == null ? "No daily percentile this week. Percentiles are not averaged." : "Highest daily percentile this week. Percentiles are not averaged.";
        } else if (weekVal === null && vals.length && m.weekFallback === "latest") {
          weekVal = vals[vals.length - 1];
          weekTitle = `Snapshot from the ${latest.label} report`;
        } else if (weekVal === null && vals.length && (m.weekFallback === "sum" || m.weekFallback === "avg")) {
          weekVal = m.weekFallback === "sum" ? vals.reduce((s, x) => s + x, 0) : vals.reduce((s, x) => s + x, 0) / vals.length;
          weekTitle = m.weekFallback === "sum" ? "No Last 7d row; sum of the daily values" : "No Last 7d row; average of the daily values";
        }
        if (weekVal === null && m.kind !== "min" && m.weekFallback === "none") weekTitle = "No Last 7d row. Percentiles are not averaged.";
        const wtd = el(`<td class="num wbr-week-col">${esc(wbrFmtNum(weekVal, m.kind))}</td>`);
        wtd.title = weekTitle;
        if (row7 && m.drill === "insole") {
          const list = wbrInsolesFor(latest.data, row7);
          if (list.length) {
            wtd.classList.add("clickable");
            wtd.title = `Show the ${list.length} insole${list.length === 1 ? "" : "s"} behind this week's number`;
            wtd.onclick = () => openWbrDrawer(`${fac} · ${m.name}`, `Last 7d (${latest.label}): ${list.length} insole${list.length === 1 ? "" : "s"} behind ${row7.value}%`, list, "insole");
          }
        }
        if (m.drill === "pylon" && pylonWaitKind(m.name) === "open") {
          const snap = row7 || wbrSummaryRow(latest.data.summary, fac, m.name, dailyTf);
          const list = snap ? wbrPylonFor(latest.data, snap) : [];
          if (list.length) {
            wtd.classList.add("clickable");
            wtd.title = `Show the ${list.length} ticket${list.length === 1 ? "" : "s"} waiting on SF/Eng as of ${latest.label}`;
            wtd.onclick = () => openWbrPylonDrawer(m.name, `As of ${latest.label}: ${list.length} ticket${list.length === 1 ? "" : "s"}`, list);
          }
        }
        tr.appendChild(wtd);
        tb.appendChild(tr);
      });
      wrap.appendChild(table);
      sec.appendChild(wrap);
      host.appendChild(sec);
    });

    // Customer Support has no station backlog. Manual holds are the rest of that tab.
    if (page === "wbr-cs") renderWbrHolds(host, week, days);
    // ── 3. Backlog by station (skipped when the team has no stations) ──
    if (team.delinquency && team.delinquency.length === 0) return;
    const groups = team.delinquency; // null = every station
    const delKey = (f, s) => f + "\t" + s;
    const delRowsMap = new Map();
    const dayDelMaps = days.map((d) => {
      const m = new Map();
      d.data.delinquency.forEach((r) => {
        const f = String(r.factory || "").trim();
        if (!WBR_FACTORIES.includes(f)) return;
        const group = String(r.station_group || r.station || "").trim();
        const status = String(r.status || "").trim();
        // Post-print QA sits in the Production group on the Sheet, but the
        // print team owns it. Team pages use the owning team, not the group.
        const owner = wbrStepOwner(r);
        if (groups && !groups.includes(owner)) return;
        // Production is always split by step. A team page (one or two groups)
        // also shows each status so the lead sees their own queue.
        const splitByStep = group === "Production" || (groups && status);
        const s = splitByStep && status ? (group === "Production" ? stationLabel(status) : status) : group;
        if (!s) return;
        const k = delKey(f, s);
        if (!delRowsMap.has(k)) delRowsMap.set(k, { factory: f, station: s, group: group, status: status });
        const cur = m.get(k) || { cust: 0, step: 0, rows: [] };
        cur.cust += num(r.customer_overdue) || 0;
        cur.step += wbrStepCount(r) || 0;
        cur.rows.push(r);
        m.set(k, cur);
      });
      return m;
    });
    const detailBehind = (d, cell, col) => {
      const keys = new Set(cell.rows.map((r) => stationKey(r)));
      return (d.data.detail || []).filter((x) => x.bucket_kind === "wip" && keys.has(stationKey(x)) && WIP_FILTERS[col](x));
    };

    const delSec = el(`<div class="wbr-section"></div>`);
    const scope = groups ? groups.join(" / ") : "every station";
    delSec.appendChild(el(`<div class="wbr-section-head"><h3>Backlog — customer overdue &amp; step overdue</h3><span class="legend">${esc(scope)} · daily counts from each night's Delinquency by Station · Week avg = average of the days shown · Click a count to see its POs</span></div>`));
    if (!delRowsMap.size) {
      delSec.appendChild(el(`<div class="empty">No Delinquency by Station rows for ${esc(scope)} this week.</div>`));
    } else {
      const delKeys = Array.from(delRowsMap.values()).sort((a, b) =>
        (WBR_FAC_RANK[a.factory] - WBR_FAC_RANK[b.factory])
        || ((a.group in WBR_GROUP_ORDER ? WBR_GROUP_ORDER[a.group] : 50) - (b.group in WBR_GROUP_ORDER ? WBR_GROUP_ORDER[b.group] : 50))
        || ((a.status in WBR_STEP_ORDER ? WBR_STEP_ORDER[a.status] : 50) - (b.status in WBR_STEP_ORDER ? WBR_STEP_ORDER[b.status] : 50))
        || a.station.localeCompare(b.station)
      );
      const wrap = el(`<div class="grid-wrap"></div>`);
      const headRow1 = `<tr><th rowspan="2">Facility</th><th rowspan="2">Station</th>${days.map((d) => `<th colspan="2" class="wbr-day-head">${esc(d.label)}</th>`).join("")}<th colspan="2" class="wbr-day-head wbr-week-col">${week.closed ? "Week avg" : "To-date avg"}</th></tr>`;
      const headRow2 = `<tr>${days.map(() => `<th class="wbr-sub-head wbr-day-start">Cust</th><th class="wbr-sub-head">Step</th>`).join("")}<th class="wbr-sub-head wbr-week-col">Cust</th><th class="wbr-sub-head wbr-week-col">Step</th></tr>`;
      const table = el(`<table class="grid wbr-table"><thead>${headRow1}${headRow2}</thead><tbody></tbody></table>`);
      const tb = table.querySelector("tbody");
      let lastFac = null;
      delKeys.forEach((item) => {
        const k = delKey(item.factory, item.station);
        const tr = document.createElement("tr");
        if (item.factory !== lastFac && lastFac !== null) tr.classList.add("factory-start");
        lastFac = item.factory;
        tr.appendChild(el(`<td>${esc(item.factory)}</td>`));
        tr.appendChild(el(`<td class="text">${esc(item.station)}</td>`));
        let custSum = 0, stepSum = 0, seen = 0;
        days.forEach((d, i) => {
          const cell = dayDelMaps[i].get(k);
          if (cell) { custSum += cell.cust; stepSum += cell.step; seen += 1; }
          const mk = (col, val, cls) => {
            const td = el(`<td class="num ${cls}">${cell ? val : "—"}</td>`);
            if (cell && val > 0) {
              td.classList.add("clickable");
              td.title = `Show the ${val} PO${val === 1 ? "" : "s"} behind this number`;
              td.onclick = () => openWbrDelinquencyDrawer(d, item, col, detailBehind(d, cell, col), val);
            } else if (cell && val === 0) td.classList.add("zero");
            return td;
          };
          tr.appendChild(mk("customer_overdue", cell ? cell.cust : 0, "wbr-day-start"));
          tr.appendChild(mk("Step overdue", cell ? cell.step : 0, ""));
        });
        tr.appendChild(el(`<td class="num wbr-week-col">${seen ? wbrFmtNum(custSum / seen, "bd") : "—"}</td>`));
        tr.appendChild(el(`<td class="num wbr-week-col">${seen ? wbrFmtNum(stepSum / seen, "bd") : "—"}</td>`));
        tb.appendChild(tr);
      });
      wrap.appendChild(table);
      delSec.appendChild(wrap);
    }
    host.appendChild(delSec);
  }

  function activePacks() {
    if (state.mode === "afo") return state.afo.packs;
    if (state.mode === "hitl") return state.hitl.packs;
    return nightPacks;
  }
  function activeSheetId() {
    if (state.mode === "afo") return state.afo.sheetId;
    if (state.mode === "hitl") return state.hitl.sheetId;
    return state.sheetId;
  }
  function activeTitle() {
    if (state.mode === "afo") return state.afo.title || "CPO Willowbrook";
    if (state.mode === "hitl") return state.hitl.title || "HITL Daily";
    return state.title;
  }
  function syncTopbarForMode() {
    const signedIn = $("gate").hidden;
    document.querySelectorAll(".mode-btn").forEach((b) => {
      const on = b.dataset.mode === state.mode;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.title = state.mode === "afo"
      ? "Ops Standup AFO"
      : (state.mode === "hitl" ? "HITL" : (state.mode === "wbr" ? "Weekly Business Review" : "Ops Standup (Insoles)"));
    if (!signedIn) return;
    $("tabs").hidden = state.mode !== "insoles";
    $("tabs-afo").hidden = state.mode !== "afo";
    $("tabs-hitl").hidden = true;
    $("tabs-wbr").hidden = state.mode !== "wbr";
    $("pack-title").textContent = state.mode === "wbr" ? "Weekly Business Review" : activeTitle();
    const link = $("sheet-link");
    if (!state.demo && state.mode !== "wbr" && activeSheetId()) {
      link.href = `https://docs.google.com/spreadsheets/d/${activeSheetId()}`;
      link.hidden = false;
    } else {
      link.hidden = true;
    }
    const packs = activePacks();
    const current = packs.find((p) => p.id === activeSheetId());
    if (current && current.date) calMonth = new Date(Date.UTC(current.date.getUTCFullYear(), current.date.getUTCMonth(), 1));
    paintPackPill();
    $("pack-cal").hidden = state.mode === "wbr" || !packs.length;
    closePackPop();
  }

  async function setMode(mode) {
    if (mode !== "insoles" && mode !== "afo" && mode !== "hitl" && mode !== "wbr") return;
    state.mode = mode;
    closeDrawer();
    closePackPop();
    syncTopbarForMode();
    if ($("gate").hidden) {
      if (mode === "afo") {
        showPage(state.afoPage || "afo-summary");
        await ensureAfoLoaded();
      } else if (mode === "hitl") {
        showPage(state.hitlPage || "hitl-day");
        await ensureHitlLoaded();
      } else if (mode === "wbr") {
        showPage(state.wbrPage || "wbr-overview");
        await loadWbrWeek(state.wbr.weekKey);
      } else {
        showPage(state.insolesPage || "summary");
      }
    }
  }

  // ───────────────────────── shell ─────────────────────────
  function showPage(p) {
    state.page = p;
    if (p.indexOf("afo-") === 0) state.afoPage = p;
    else if (p.indexOf("hitl-") === 0) state.hitlPage = p;
    else if (p.indexOf("wbr-") === 0) {
      if (state.wbrPage !== p) {
        state.wbr.person = null;
        state.wbr.causeOpen = "";
      }
      state.wbrPage = p;
    }
    else state.insolesPage = p;
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.page === p));
    $("page-pulse").hidden = p !== "pulse";
    if (p === "pulse") renderPulse();
    $("page-summary").hidden = p !== "summary";
    $("page-delinquency").hidden = p !== "delinquency";
    $("page-ots").hidden = p !== "ots";
    $("page-tat").hidden = p !== "tat";
    $("page-people").hidden = p !== "people";
    closeFilterMenu();
    $("page-holds").hidden = p !== "holds";
    $("page-hanger").hidden = p !== "hanger";
    $("page-union").hidden = p !== "union";
    $("page-formotion").hidden = p !== "formotion";
    $("page-elizur").hidden = p !== "elizur";
    $("page-horizon").hidden = p !== "horizon";
    $("page-upperline").hidden = p !== "upperline";
    $("page-curalta").hidden = p !== "curalta";
    $("page-others").hidden = p !== "others";
    $("page-volume").hidden = p !== "volume";
    $("page-handles").hidden = p !== "handles";
    $("page-afo-summary").hidden = p !== "afo-summary";
    $("page-afo-submitted").hidden = p !== "afo-submitted";
    $("page-afo-authorized").hidden = p !== "afo-authorized";
    $("page-afo-completed").hidden = p !== "afo-completed";
    $("page-afo-notes").hidden = p !== "afo-notes";
    $("page-hitl-day").hidden = p !== "hitl-day";
    $("page-hitl-week").hidden = p !== "hitl-week";
    if (p === "hitl-day" || p === "hitl-week") renderHitl();
    Object.keys(WBR_TEAMS).forEach((k) => { const s = $("page-" + k); if (s) s.hidden = p !== k; });
    if (WBR_TEAMS[p] && !state.wbr.loading) renderWbr();
  }

  async function start(sheetId) {
    const err = $("gate-error"); err.hidden = true;
    const btn = $("signin"); btn.disabled = true; btn.textContent = "Signing in…";
    try {
      if (state.token && Date.now() < state.tokenExp) await ensureToken();
      else await requestToken(true);
      await loadUser();
      if (!sheetId) {
        btn.textContent = "Finding the latest pack…";
        sheetId = await latestStandupId();
      }
      btn.textContent = "Loading Sheet…";
      state.sheetId = sheetId;
      await loadSheet(sheetId);
      await loadPersonRejections();
      if (!state.demo) {
        // Do not remember the id. The next visit must resolve the newest pack.
        const link = $("sheet-link"); link.href = `https://docs.google.com/spreadsheets/d/${sheetId}`; link.hidden = false;
      }

      $("gate").hidden = true;
      $("user").textContent = state.user; $("signout").hidden = false;
      await fillPackMenu();
      renderSummary(); renderDelinquency(); renderOts(); renderTatReport(); renderPeople(); renderHolds(); renderHanger(); renderUnion(); renderFormotion(); renderElizur(); renderHorizon(); renderUpperline(); renderCuralta(); renderOthers(); renderVolume(); renderHandles();
      state.insolesPage = state.delinquency.length && !state.summary.length ? "delinquency" : "summary";
      syncTopbarForMode();
      if (state.mode === "afo") {
        showPage(state.afoPage || "afo-summary");
        await ensureAfoLoaded();
      } else if (state.mode === "hitl") {
        showPage(state.hitlPage || "hitl-day");
        await ensureHitlLoaded();
      } else if (state.mode === "wbr") {
        showPage(state.wbrPage || "wbr-overview");
        await loadWbrWeek(state.wbr.weekKey);
      } else {
        showPage(state.insolesPage);
      }
    } catch (e) {
      err.textContent = e.message; err.hidden = false;
    } finally {
      btn.disabled = false; btn.textContent = "Sign in with Google";
    }
  }

  async function latestStandupId() {
    const q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains 'Ops Standup'";
    const url = "https://www.googleapis.com/drive/v3/files?pageSize=20&orderBy=createdTime desc"
      + "&fields=files(id,name,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true"
      + "&q=" + encodeURIComponent(q);
    const data = await api(url);
    const files = (data.files || []).filter((f) => /Ops Standup/i.test(f.name || "") && !/Priority|Hanger/i.test(f.name || ""));
    files.sort((a, b) => String(b.createdTime || "").localeCompare(String(a.createdTime || "")));
    if (!files.length) throw new Error("No Ops Standup Sheet is shared with this Google account yet.");

    // Only the nightly pack carries the Delinquency Detail and Notes tabs that
    // the PO drawers and notes read. Other files named "Ops Standup" (an Excel
    // attachment opened in Google Sheets, a copy, another team's export) can
    // sit above the pack in Drive. Walk newest → oldest and open the first
    // file that really is the pack, so a stray copy never hides the clicks.
    const looksLikePack = (tabs) =>
      tabs.some((t) => t === "Ops Summary" || t.endsWith(" Ops Summary") || t === "Delinquency by Station" || t.endsWith(" Delinquency by Station"))
      && tabs.some((t) => t === "Delinquency Detail" || t.endsWith(" Delinquency Detail") || t === NOTES_TAB);
    for (const f of files) {
      try {
        const meta = await api(`${SHEETS_API}/${f.id}?fields=sheets.properties.title`);
        const tabs = (meta.sheets || []).map((s) => s.properties.title);
        if (looksLikePack(tabs)) return f.id;
      } catch (_) { /* not readable as a Sheet; try the next one */ }
    }
    // Nothing had the pack tabs. Open the newest one so the error on screen
    // still names the real Sheet instead of failing silently.
    return files[0].id;
  }

  // This visit only. The next visit still opens the newest pack.
  let nightPacks = [];
  let calMonth = null;
  function packNightLabel(name) {
    const m = String(name || "").match(/(\d{1,2})_(\d{1,2})/);
    return m ? (Number(m[1]) + "/" + Number(m[2])) : String(name || "").trim();
  }
  function packNightDate(name, createdTime) {
    const m = String(name || "").match(/(\d{1,2})_(\d{1,2})/);
    if (!m) return null;
    const month = Number(m[1]);
    const day = Number(m[2]);
    const created = createdTime ? new Date(createdTime) : null;
    let year = created && !isNaN(created.getTime()) ? created.getUTCFullYear() : new Date().getUTCFullYear();
    if (created && !isNaN(created.getTime())) {
      const cm = created.getUTCMonth() + 1;
      if (cm === 1 && month === 12) year -= 1;
      if (cm === 12 && month === 1) year += 1;
    }
    return new Date(Date.UTC(year, month - 1, day));
  }
  async function listNightlyPacks() {
    const q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains 'Ops Standup'";
    const url = "https://www.googleapis.com/drive/v3/files?pageSize=40&orderBy=createdTime desc"
      + "&fields=files(id,name,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true"
      + "&q=" + encodeURIComponent(q);
    const data = await api(url);
    const files = (data.files || []).filter((f) => /^\d{1,2}_\d{1,2}\s+Ops Standup\b/i.test(String(f.name || "").trim()) && !/Priority|Hanger/i.test(f.name || ""));
    files.sort((a, b) => String(b.createdTime || "").localeCompare(String(a.createdTime || "")));
    const seen = new Set();
    const packs = [];
    files.forEach((f) => {
      const label = packNightLabel(f.name);
      if (seen.has(label)) return;
      seen.add(label);
      packs.push({ id: f.id, label: label, date: packNightDate(f.name, f.createdTime) });
    });
    return packs;
  }
  function paintPackPill() {
    const btn = $("pack-pick");
    if (!btn) return;
    const packs = activePacks();
    const id = activeSheetId();
    const pack = packs.find((p) => p.id === id);
    btn.textContent = pack ? pack.label : packNightLabel(activeTitle());
  }
  function closePackPop() {
    const pop = $("pack-pop");
    const btn = $("pack-pick");
    if (pop) pop.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
  function renderPackCalendar() {
    const grid = $("pack-grid");
    const label = $("pack-month");
    if (!grid || !calMonth) return;
    const packs = activePacks();
    const curId = activeSheetId();
    label.textContent = calMonth.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    const year = calMonth.getUTCFullYear();
    const month = calMonth.getUTCMonth();
    const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    grid.innerHTML = "";
    for (let i = 0; i < firstDow; i++) grid.appendChild(el(`<span class="pack-empty"></span>`));
    for (let day = 1; day <= days; day++) {
      const key = utcKey(new Date(Date.UTC(year, month, day)));
      const pack = packs.find((p) => p.date && utcKey(p.date) === key);
      if (!pack) {
        grid.appendChild(el(`<span class="pack-day">${day}</span>`));
        continue;
      }
      const b = el(`<button type="button" class="pack-day${pack.id === curId ? " on" : ""}">${day}</button>`);
      b.onclick = (e) => { e.stopPropagation(); closePackPop(); openNight(pack.id); };
      grid.appendChild(b);
    }
    const months = packs.filter((p) => p.date).map((p) => p.date.getUTCFullYear() * 12 + p.date.getUTCMonth());
    const cur = year * 12 + month;
    $("pack-prev").disabled = !months.some((n) => n < cur);
    $("pack-next").disabled = !months.some((n) => n > cur);
  }
  function shiftPackMonth(delta) {
    if (!calMonth) return;
    calMonth = new Date(Date.UTC(calMonth.getUTCFullYear(), calMonth.getUTCMonth() + delta, 1));
    renderPackCalendar();
  }
  function togglePackPop() {
    const pop = $("pack-pop");
    const btn = $("pack-pick");
    if (!pop || !btn || $("pack-cal").hidden) return;
    const opening = pop.hidden;
    pop.hidden = !opening;
    btn.setAttribute("aria-expanded", opening ? "true" : "false");
    if (!opening) return;
    const current = activePacks().find((p) => p.id === activeSheetId());
    if (current && current.date) calMonth = new Date(Date.UTC(current.date.getUTCFullYear(), current.date.getUTCMonth(), 1));
    renderPackCalendar();
  }
  async function fillPackMenu() {
    const wrap = $("pack-cal");
    if (!wrap) return;
    let packs = [];
    try { packs = await listNightlyPacks(); } catch (_) { packs = []; }
    if (state.sheetId && !packs.some((p) => p.id === state.sheetId)) {
      packs.unshift({ id: state.sheetId, label: packNightLabel(state.title), date: packNightDate(state.title, "") });
    }
    nightPacks = packs;
    const current = packs.find((p) => p.id === state.sheetId);
    if (current && current.date) calMonth = new Date(Date.UTC(current.date.getUTCFullYear(), current.date.getUTCMonth(), 1));
    paintPackPill();
    wrap.hidden = !packs.length;
    closePackPop();
  }
  async function showNight(id) {
    state.sheetId = id;
    await loadSheet(id);
    await loadPersonRejections();
    if (!state.demo) {
      const link = $("sheet-link");
      link.href = `https://docs.google.com/spreadsheets/d/${id}`;
      link.hidden = false;
    }
    $("pack-title").textContent = state.title;
    renderSummary(); renderDelinquency(); renderOts(); renderTatReport(); renderPeople(); renderHolds(); renderHanger(); renderUnion(); renderFormotion(); renderElizur(); renderHorizon(); renderUpperline(); renderCuralta(); renderOthers(); renderVolume(); renderHandles();
  }
  async function openNight(id) {
    const btn = $("pack-pick");
    if (state.mode === "afo") {
      if (!btn || !id || id === state.afo.sheetId) return;
      const previous = state.afo.sheetId;
      const stay = state.afoPage || "afo-summary";
      btn.disabled = true;
      closeDrawer();
      try {
        await loadAfoSheet(id);
        renderAfoAll();
        syncTopbarForMode();
        showPage(stay);
      } catch (e) {
        toast(e.message || "Could not open that night", true);
        try { await loadAfoSheet(previous); renderAfoAll(); syncTopbarForMode(); showPage(stay); } catch (_) {}
      } finally {
        btn.disabled = false;
        paintPackPill();
      }
      return;
    }
    if (state.mode === "hitl") {
      if (!btn || !id || id === state.hitl.sheetId) return;
      const previous = state.hitl.sheetId;
      const stay = state.hitlPage || "hitl-day";
      btn.disabled = true;
      closeDrawer();
      try {
        await loadHitlSheet(id);
        renderHitl();
        syncTopbarForMode();
        showPage(stay);
      } catch (e) {
        toast(e.message || "Could not open that night", true);
        try { await loadHitlSheet(previous); renderHitl(); syncTopbarForMode(); showPage(stay); } catch (_) {}
      } finally {
        btn.disabled = false;
        paintPackPill();
      }
      return;
    }
    if (!btn || !id || id === state.sheetId) return;
    const previous = state.sheetId;
    const stay = state.page;
    btn.disabled = true;
    closeDrawer();
    try {
      await showNight(id);
      showPage(stay || "summary");
    } catch (e) {
      toast(e.message || "Could not open that night", true);
      try { await showNight(previous); showPage(stay || "summary"); } catch (_) {}
    } finally {
      btn.disabled = false;
      paintPackPill();
    }
  }

  function init() {
    const params = new URLSearchParams(location.search);
    // ?demo=1 renders synthetic sample data (demo.js) with no Google sign-in,
    // so the layout can be reviewed before the OAuth client exists.
    state.demo = params.get("demo") === "1" && !!window.OPS_STANDUP_DEMO;
    // Drop any Sheet id saved by an older version of this page.
    localStorage.removeItem(LS_SHEET);
    $("sheet-input").value = "";
    if (!CFG.GOOGLE_CLIENT_ID && !state.demo) $("config-hint").hidden = false;
    if (state.demo) { $("signin").textContent = "Open demo data"; $("sheet-input").disabled = true; }

    $("signin").onclick = () => {
      if (state.demo) { start("demo"); return; }
      const typed = parseSheetId($("sheet-input").value);
      start(typed || "");
    };
    $("sheet-input").addEventListener("keydown", (e) => { if (e.key === "Enter") $("signin").click(); });
    $("signout").onclick = signOut;
    $("pack-pick").onclick = (e) => { e.stopPropagation(); togglePackPop(); };
    $("pack-prev").onclick = (e) => { e.stopPropagation(); shiftPackMonth(-1); };
    $("pack-next").onclick = (e) => { e.stopPropagation(); shiftPackMonth(1); };
    document.addEventListener("click", (e) => {
      const cal = $("pack-cal");
      if (cal && !cal.hidden && !cal.contains(e.target)) closePackPop();
    });
    document.querySelectorAll(".mode-btn").forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
    document.querySelectorAll(".tab").forEach((b) => { b.onclick = () => showPage(b.dataset.page); });
    $("drawer-close").onclick = closeDrawer; $("scrim").onclick = closeDrawer;
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closePackPop(); closeDrawer(); } });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
