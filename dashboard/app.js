// Parity dashboard: renders /api/state (served by scripts/serve.mjs). No dependencies.
const $ = (id) => document.getElementById(id);
const tip = $("tooltip");
const SERIES = { A: "var(--series-1)", B: "var(--series-2)" };
const STAGES = [
  { key: "react", label: "Origin → Lasna react", color: "var(--stage-1)" },
  { key: "callback", label: "→ callbacks executed", color: "var(--stage-2)" },
  { key: "close", label: "→ loop closed on Lasna", color: "var(--stage-3)" },
];
const STATUS = {
  good: { color: "var(--good)", icon: "✓" },
  warning: { color: "var(--warning)", icon: "!" },
  critical: { color: "var(--critical)", icon: "✕" },
  idle: { color: "var(--muted)", icon: "○" },
};

const wad = (s) => Number(BigInt(s) / 10n ** 12n) / 1e6; // keep 6 dp of precision from 1e18-scaled ints
const money = (n, dp = 2) => n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const median = (xs) => {
  const v = xs.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const status = (kind, label) =>
  `<span class="status"><span class="dot" style="background:${STATUS[kind].color}"></span><span aria-hidden="true">${STATUS[kind].icon}</span>${esc(label)}</span>`;

// ---------------------------------------------------------------------------------------------------------------
// theme toggle
// ---------------------------------------------------------------------------------------------------------------
$("theme").addEventListener("click", () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
});

// ---------------------------------------------------------------------------------------------------------------
// model
// ---------------------------------------------------------------------------------------------------------------
function buildLoops(state) {
  const loops = new Map();
  const get = (e) => {
    if (!loops.has(e)) loops.set(e, { epoch: e, legs: {} });
    return loops.get(e);
  };
  for (const ev of state.events.lasna) {
    const e = ev.args.epoch;
    if (e === undefined) continue;
    const L = get(Number(e));
    if (ev.event === "GapDetected") Object.assign(L, { gap: ev, trigTs: Number(ev.args.triggerTimestamp), trigChain: Number(ev.args.triggerChainId) });
    if (ev.event === "LoopClosed") L.closed = ev;
    if (ev.event === "EpochExpired") L.expired = ev;
    if (ev.event === "RebalanceRequested") (L.requested ??= []).push(ev);
  }
  for (const k of ["A", "B"]) {
    for (const ev of state.events[k]) {
      const L = get(Number(ev.args.epoch));
      if (!L.legs[k]) L.legs[k] = ev;
    }
  }
  return [...loops.values()]
    .filter((L) => L.gap)
    .map((L) => {
      const legTs = Object.values(L.legs).map((l) => l.ts);
      const react = L.gap.ts - L.trigTs;
      const callback = legTs.length ? Math.max(...legTs) - L.trigTs : null;
      const close = L.closed ? L.closed.ts - L.trigTs : null;
      return { ...L, react, callback, close };
    })
    .sort((a, b) => b.epoch - a.epoch);
}

// ---------------------------------------------------------------------------------------------------------------
// tiles
// ---------------------------------------------------------------------------------------------------------------
function renderTiles(state, loops) {
  const A = state.live.venues.A, B = state.live.venues.B;
  const pa = wad(A.price), pb = wad(B.price);
  const gapBps = Math.round((Math.abs(pa - pb) / Math.min(pa, pb)) * 10000);
  const closed = loops.filter((l) => l.close != null);
  const medCb = median(loops.map((l) => l.callback));
  const medClose = median(closed.map((l) => l.close));
  const medWall = median(state.runs.map((r) => r.wallMs?.toLastCallback));
  const tiles = [
    { label: "Price gap now", value: `${gapBps}<small>bps</small>`, note: `between ${A.label} and ${B.label}` },
    { label: "Loops closed", value: `${state.live.reactive.closed}`, note: `${state.live.reactive.expired} expired · epoch ${state.live.reactive.epoch}` },
    { label: "Origin → both callbacks (median)", value: medCb == null ? "–" : `${medCb}<small>s</small>`, note: "chain time, block timestamps" },
    { label: "Full loop closed (median)", value: medClose == null ? "–" : `${medClose}<small>s</small>`, note: "origin swap → Lasna sees both acks" },
    { label: "Probe: origin → callbacks", value: medWall == null ? "–" : `${money(medWall / 1000, 1)}<small>s</small>`, note: `wall clock, median of ${state.runs.length} run(s)` },
  ];
  $("tiles").innerHTML = tiles
    .map((t) => `<div class="tile"><div class="label">${t.label}</div><div class="value">${t.value}</div><div class="note">${esc(t.note)}</div></div>`)
    .join("");

  const r = state.live.reactive;
  let pill;
  if (r.paused) pill = status("warning", "Paused");
  else if (r.inFlight !== "0") pill = status("warning", `Rebalancing · epoch ${r.inFlight}`);
  else if (Number(r.cooldownUntil) > state.now) pill = status("warning", "Cooling down after a skipped leg");
  else if (r.debt && r.debt !== "0") pill = status("critical", "Reactive contract in debt");
  else pill = status("good", "Watching both chains");
  $("status").innerHTML = pill;
}

// ---------------------------------------------------------------------------------------------------------------
// venues
// ---------------------------------------------------------------------------------------------------------------
function renderVenue(k, state) {
  const v = state.live.venues[k];
  const link = (addr) => `<a href="${v.explorer}/address/${addr}" target="_blank" rel="noopener">${short(addr)}</a>`;
  $(`venue-${k}`).innerHTML = `
    <div class="card-head"><h2><span class="swatch" style="background:${SERIES[k]}"></span> ${esc(v.label)}</h2>
      <span class="hint" style="margin:0">chain ${v.chainId}</span></div>
    <div class="big">${money(wad(v.price))} <small class="hint">pUSD / pETH</small></div>
    <dl class="kv">
      <dt>Pool</dt><dd>${link(v.pool)} · ${money(wad(v.reserve0), 3)} pETH / ${money(wad(v.reserve1))} pUSD</dd>
      <dt>Executor</dt><dd>${link(v.executor)}</dd>
      <dt>Callbacks</dt><dd>${status("good", `${v.executed} executed`)} &nbsp; ${status(v.skipped === "0" ? "idle" : "warning", `${v.skipped} skipped`)}</dd>
      <dt>Last latency</dt><dd>${v.lastLatency}s origin → execution (on-chain)</dd>
      <dt>Inventory</dt><dd>${money(wad(v.inventory0), 3)} pETH + ${money(wad(v.inventory1))} pUSD</dd>
      <dt>Callback gas</dt><dd>${money(wad(v.gas), 5)} ETH</dd>
    </dl>`;
}

// ---------------------------------------------------------------------------------------------------------------
// price chart (step lines, one axis, crosshair tooltip)
// ---------------------------------------------------------------------------------------------------------------
function renderPriceChart(state, loops) {
  const chainKey = { [state.live.venues.A.chainId]: "A", [state.live.venues.B.chainId]: "B" };
  const pts = { A: [], B: [] };
  for (const ev of state.events.lasna) {
    if (ev.event !== "PriceObserved") continue;
    const k = chainKey[Number(ev.args.chainId)];
    if (k) pts[k].push({ t: Number(ev.args.originTimestamp), p: wad(ev.args.price), seq: Number(ev.args.seq) });
  }
  for (const k of ["A", "B"]) pts[k].sort((a, b) => a.t - b.t || a.seq - b.seq);
  // extend both series to "now" with their live price
  for (const k of ["A", "B"]) if (pts[k].length) pts[k].push({ t: state.now, p: wad(state.live.venues[k].price), live: true });

  $("price-legend").innerHTML = ["A", "B"]
    .map((k) => `<span><span class="swatch" style="background:${SERIES[k]}"></span>${esc(state.live.venues[k].label)}</span>`)
    .join("");

  const all = [...pts.A, ...pts.B];
  if (all.length < 2) {
    $("price-chart").innerHTML = `<div class="empty">Waiting for the first price observations from Lasna…</div>`;
    $("price-table").innerHTML = "";
    return;
  }
  const W = 960, H = 300, m = { l: 64, r: 112, t: 12, b: 28 };
  const t0 = Math.min(...all.map((d) => d.t)), t1 = Math.max(...all.map((d) => d.t), t0 + 1);
  let lo = Math.min(...all.map((d) => d.p)), hi = Math.max(...all.map((d) => d.p));
  const pad = Math.max((hi - lo) * 0.12, hi * 0.002);
  lo -= pad; hi += pad;
  const x = (t) => m.l + ((t - t0) / (t1 - t0)) * (W - m.l - m.r);
  const y = (p) => m.t + (1 - (p - lo) / (hi - lo)) * (H - m.t - m.b);
  const step = (arr) => arr.map((d, i) => (i ? `H${x(d.t).toFixed(1)}V${y(d.p).toFixed(1)}` : `M${x(d.t).toFixed(1)},${y(d.p).toFixed(1)}`)).join("");

  const yTicks = niceTicks(lo, hi, 5);
  const xTicks = timeTicks(t0, t1, 6);
  const gaps = loops.map((l) => l.gap.ts).filter((t) => t >= t0 && t <= t1);

  // direct labels at line ends, nudged apart if they collide
  const ends = ["A", "B"].filter((k) => pts[k].length).map((k) => ({ k, y: y(pts[k].at(-1).p), p: pts[k].at(-1).p }));
  if (ends.length === 2 && Math.abs(ends[0].y - ends[1].y) < 16) {
    const [a, b] = ends[0].y < ends[1].y ? ends : [ends[1], ends[0]];
    const mid = (a.y + b.y) / 2;
    a.y = mid - 8; b.y = mid + 8;
  }

  $("price-chart").innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Pool prices over time on both chains">
      ${yTicks.map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)" stroke-width="1"/>
        <g class="tick"><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${money(v, v >= 100 ? 0 : 2)}</text></g>`).join("")}
      <line x1="${m.l}" x2="${W - m.r}" y1="${H - m.b}" y2="${H - m.b}" stroke="var(--axis)"/>
      ${xTicks.map((t) => `<g class="tick"><text x="${x(t)}" y="${H - m.b + 18}" text-anchor="middle">${fmtTime(t, t1 - t0)}</text></g>`).join("")}
      ${gaps.map((t) => `<line x1="${x(t)}" x2="${x(t)}" y1="${m.t}" y2="${H - m.b}" stroke="var(--muted)" stroke-dasharray="3 4" stroke-width="1"/>`).join("")}
      ${["A", "B"].map((k) => (pts[k].length ? `<path d="${step(pts[k])}" fill="none" stroke="${SERIES[k]}" stroke-width="2" stroke-linejoin="round"/>` : "")).join("")}
      ${ends.map((e) => `<circle cx="${x(t1)}" cy="${y(e.p)}" r="4" fill="${SERIES[e.k]}" stroke="var(--surface-1)" stroke-width="2"/>
        <text x="${x(t1) + 10}" y="${e.y + 4}" font-size="12" fill="var(--text-primary)">${esc(state.live.venues[e.k].label.split(" ")[0])} ${money(e.p, 0)}</text>`).join("")}
      <line id="xhair" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" stroke="var(--axis)" stroke-width="1" visibility="hidden"/>
      <rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent" id="hit"/>
    </svg>`;

  const svg = $("price-chart").querySelector("svg");
  const xhair = svg.querySelector("#xhair");
  const at = (arr, t) => {
    let v = null;
    for (const d of arr) if (d.t <= t) v = d; else break;
    return v;
  };
  svg.querySelector("#hit").addEventListener("pointermove", (ev) => {
    const r = svg.getBoundingClientRect();
    const sx = ((ev.clientX - r.left) / r.width) * W;
    const t = t0 + ((sx - m.l) / (W - m.l - m.r)) * (t1 - t0);
    xhair.setAttribute("x1", sx); xhair.setAttribute("x2", sx); xhair.setAttribute("visibility", "visible");
    const a = at(pts.A, t), b = at(pts.B, t);
    const g = a && b ? Math.round((Math.abs(a.p - b.p) / Math.min(a.p, b.p)) * 10000) : null;
    tip.innerHTML = `<div class="t">${new Date(t * 1000).toLocaleTimeString()}</div>
      ${[["A", a], ["B", b]].map(([k, d]) => `<div class="row"><span><span class="swatch" style="background:${SERIES[k]}"></span> ${esc(state.live.venues[k].label)}</span><b>${d ? money(d.p) : "–"}</b></div>`).join("")}
      ${g == null ? "" : `<div class="row"><span>Gap</span><b>${g} bps</b></div>`}`;
    showTip(ev);
  });
  svg.querySelector("#hit").addEventListener("pointerleave", () => { xhair.setAttribute("visibility", "hidden"); tip.hidden = true; });

  const rows = [...pts.A.map((d) => ({ ...d, k: "A" })), ...pts.B.map((d) => ({ ...d, k: "B" }))].filter((d) => !d.live).sort((a, b) => b.t - a.t).slice(0, 40);
  $("price-table").innerHTML = `<table><thead><tr><th>Time</th><th>Chain</th><th class="num">Seq</th><th class="num">Price</th></tr></thead><tbody>
    ${rows.map((d) => `<tr><td>${new Date(d.t * 1000).toLocaleString()}</td><td>${esc(state.live.venues[d.k].label)}</td><td class="num">${d.seq}</td><td class="num">${money(d.p)}</td></tr>`).join("")}</tbody></table>`;
}

// ---------------------------------------------------------------------------------------------------------------
// loop timeline
// ---------------------------------------------------------------------------------------------------------------
function renderLoops(state, loops) {
  $("stage-legend").innerHTML = STAGES.map((s) => `<span><span class="swatch block" style="background:${s.color}"></span>${s.label}</span>`).join("");
  if (!loops.length) {
    $("loops").innerHTML = `<div class="empty">No rebalances yet. Open a gap with <code>npm run probe</code>.</div>`;
    return;
  }
  const maxT = Math.max(1, ...loops.map((l) => l.close ?? l.callback ?? l.react ?? 0));
  const chainName = (id) => Object.values(state.live.venues).find((v) => v.chainId === id)?.label ?? id;
  const legCell = (k, L) => {
    const ev = L.legs[k];
    if (!ev) return `<td>${L.closed || L.expired ? "–" : status("idle", "pending")}</td>`;
    const v = state.live.venues[k];
    const label = ev.event === "Rebalanced" ? `+${ev.ts - L.trigTs}s` : `skipped (${["", "duplicate", "inventory", "slippage", "already at target"][Number(ev.args.reason)] ?? ev.args.reason})`;
    return `<td><a href="${v.explorer}/tx/${ev.tx}" target="_blank" rel="noopener">${status(ev.event === "Rebalanced" ? "good" : "warning", label)}</a></td>`;
  };
  $("loops").innerHTML = `<div class="table-scroll"><table>
    <thead><tr><th class="num">Epoch</th><th>Trigger</th><th class="num">Gap</th><th class="num">React</th><th>Base leg</th><th>Unichain leg</th><th class="num">Closed</th><th style="width:30%">Timeline (0 → ${maxT}s)</th></tr></thead>
    <tbody>${loops.slice(0, 30).map((L) => {
      const segs = [L.react, L.callback != null ? L.callback - L.react : null, L.close != null && L.callback != null ? L.close - L.callback : null];
      const bar = segs.map((s, i) => (s == null ? "" : `<i style="flex:0 0 ${Math.max(0.6, (Math.max(s, 0) / maxT) * 100)}%;background:${STAGES[i].color}" title="${STAGES[i].label}: ${s}s"></i>`)).join("");
      const closedCell = L.closed ? `<a href="${state.lasnaExplorer}/tx/${L.closed.tx}" target="_blank" rel="noopener">+${L.close}s</a>`
        : L.expired ? status("critical", "expired") : status("warning", "in flight");
      return `<tr>
        <td class="num">${L.epoch}</td>
        <td>${esc(chainName(L.trigChain))}</td>
        <td class="num">${L.gap.args.gapBps} bps</td>
        <td class="num"><a href="${state.lasnaExplorer}/tx/${L.gap.tx}" target="_blank" rel="noopener">+${L.react}s</a></td>
        ${legCell("A", L)}${legCell("B", L)}
        <td class="num">${closedCell}</td>
        <td><div class="bar">${bar}</div></td></tr>`;
    }).join("")}</tbody></table></div>`;
}

function renderRuns(state) {
  const runs = [...state.runs].reverse().slice(0, 20);
  if (!runs.length) {
    $("runs").innerHTML = `<div class="empty">No probe runs recorded yet.</div>`;
    return;
  }
  const ms = (v) => (v == null ? "–" : `${money(v / 1000, 2)}s`);
  $("runs").innerHTML = `<div class="table-scroll"><table><thead><tr><th>When</th><th>Shock</th><th class="num">Epoch</th>
    <th class="num">Seen react</th><th class="num">Seen callbacks</th><th class="num">Seen close</th><th class="num">Chain-time close</th></tr></thead><tbody>
    ${runs.map((r) => `<tr><td>${new Date(r.at).toLocaleString()}</td><td>${esc(r.shock.amount)} ${esc(r.shock.sell)} on ${esc(r.venue)}</td>
      <td class="num">${r.epoch ?? "–"}</td><td class="num">${ms(r.wallMs.toReact)}</td><td class="num">${ms(r.wallMs.toLastCallback)}</td>
      <td class="num">${ms(r.wallMs.toLoopClosed)}</td><td class="num">${r.chainSeconds.toLoopClosed == null ? "–" : `${r.chainSeconds.toLoopClosed}s`}</td></tr>`).join("")}
    </tbody></table></div>`;
}

// ---------------------------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------------------------
function showTip(ev) {
  tip.hidden = false;
  const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
  let left = ev.clientX + pad, top = ev.clientY + pad;
  if (left + w > innerWidth - 8) left = ev.clientX - w - pad;
  if (top + h > innerHeight - 8) top = ev.clientY - h - pad;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
function niceTicks(lo, hi, n) {
  const span = hi - lo, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
  const stepv = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => span / s <= n) ?? 10 * mag;
  const out = [];
  for (let v = Math.ceil(lo / stepv) * stepv; v <= hi; v += stepv) out.push(+v.toFixed(10));
  return out;
}
function timeTicks(t0, t1, n) {
  const steps = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 43200, 86400];
  const s = steps.find((x) => (t1 - t0) / x <= n) ?? 86400;
  const out = [];
  for (let t = Math.ceil(t0 / s) * s; t <= t1; t += s) out.push(t);
  return out;
}
function fmtTime(t, span) {
  const d = new Date(t * 1000);
  return span > 86400 ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleTimeString(undefined, span < 600 ? { hour: "2-digit", minute: "2-digit", second: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
}

// ---------------------------------------------------------------------------------------------------------------
// loop
// ---------------------------------------------------------------------------------------------------------------
// Don't rebuild the chart under the user's pointer: it would drop the crosshair and tooltip mid-hover.
let hoveringChart = false;
$("price-chart").addEventListener("pointerenter", () => { hoveringChart = true; });
$("price-chart").addEventListener("pointerleave", () => { hoveringChart = false; });

async function tick() {
  try {
    const res = await fetch("/api/state");
    const state = await res.json();
    if (state.error) throw new Error(state.error);
    const loops = buildLoops(state);
    renderTiles(state, loops);
    if (!hoveringChart) renderPriceChart(state, loops);
    renderVenue("A", state);
    renderVenue("B", state);
    renderLoops(state, loops);
    renderRuns(state);
    $("foot").innerHTML = `Reactive contract <a href="${state.live.reactive.explorer}" target="_blank" rel="noopener">${state.live.reactive.address}</a>
      · balance ${money(wad(state.live.reactive.balance), 4)} lREACT · updated ${new Date().toLocaleTimeString()}`;
  } catch (e) {
    $("status").innerHTML = status("critical", `Can't load state: ${e.message}`);
  }
}
tick();
setInterval(tick, 4000);
