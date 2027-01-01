/* Two tabs moved here from the Sector Strength site: Trend Overview (#trend) and My Trades (#trades, private cash-trade
   log in the table cash_trades; its evening stop check runs from the fno-desk repo, desk/cash_journal.py).
   Trend Overview = the Overview page of the Sector Strength site (Market Trend Analysis), moved here on
   1 Jan 2027 so that one site holds both fundamentals and technicals (his request). Views: #trend (overview)
   and #trend/KEY (one sector, opened from a row). The numbers are still made every evening by the
   Nifty-sector-strength repo (docs table, keys ss_<name>): keep that repo's jobs running.
   Everything lives in a shadow root with its own stylesheet (trend.css), so the two designs cannot affect
   each other. Uses `sb` and `getJSON` from app.js. */
"use strict";
window.Trend = (() => {
const state = { bench: "NIFTY500", group: "Sectoral", fnoOnly: false, sel: null, tail: 4, memberSort: { key: "score", dir: -1 }, pendingTrade: null };
const cache = {};
let host, root, app, scanTimer = null, loadedAt = 0;     // host, root, app = those of the tab being shown
const mounted = {};
const QUAD = ["Leading", "Weakening", "Lagging", "Improving"];
const LVAR = { Green: "--q-leading", Amber: "--q-weakening", Red: "--q-lagging" };
const QVAR = { Leading: "--q-leading", Weakening: "--q-weakening", Lagging: "--q-lagging", Improving: "--q-improving" };

function store(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* storage off */ } }
function recall(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
(function restore() {
  const b = recall("ss-bench"); if (b === "NIFTY500" || b === "NIFTY50") state.bench = b;
  const g = recall("ss-group"); if (g === "Sectoral" || g === "Thematic") state.group = g;
  state.fnoOnly = recall("ss-fno") === "1";
})();

/* Data lives in the private database (docs table, keys ss_<name>), readable
   only after sign-in. Without database settings it falls back to ./data/
   for local previews. */
async function load(name) {
  if (!cache[name]) {
    cache[name] = (typeof sb !== "undefined" && sb
      ? sb.from("docs").select("data").eq("key", `ss_${name}`).maybeSingle().then(({ data, error }) => {
        if (error) throw new Error(error.message);
        if (!data) throw new Error(`${name} has not been uploaded yet`);
        return data.data;
      })
      : getJSON(`data/trend/${name}.json`)).catch((e) => { delete cache[name]; throw e; });
  }
  return cache[name];
}

// ------------------------------------------------------------------ helpers
function h(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style") node.style.cssText = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}
const SVGNS = "http://www.w3.org/2000/svg";
function s(tag, attrs, ...kids) {
  const node = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) node.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid != null) node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return node;
}
const css = (name) => getComputedStyle(host).getPropertyValue(name).trim();
const isNum = (v) => typeof v === "number" && isFinite(v);
const fmtNum = (v, d = 0) => (isNum(v) ? v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");
const fmtPct = (v, d = 1, signed = true) => {
  if (!isNum(v)) return "–";
  if (Math.abs(v) < 0.5 * Math.pow(10, -d)) v = 0;          // no "-0.0%"
  return `${signed && v > 0 ? "+" : ""}${v.toFixed(d)}%`;
};
const sign = (v) => (isNum(v) ? (v >= 0.05 ? "pos" : v <= -0.05 ? "neg" : "") : "muted");
function fmtDate(iso, opts = { day: "numeric", month: "short", year: "numeric" }) {
  if (!iso) return "–";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-IN", opts);
}
function fmtCompact(v) {
  if (!isNum(v)) return "–";
  if (Math.abs(v) >= 100000) return `${(v / 100000).toFixed(1)}L`;
  if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(1)}K`;
  return fmtNum(v);
}

function seg(label, options, current, onPick) {
  return h("div", { class: "filter" },
    h("span", { class: "filter-label" }, label),
    h("div", { class: "seg", role: "group", "aria-label": label },
      options.map(([value, text]) => h("button", {
        type: "button", "aria-pressed": String(value === current),
        onclick: () => onPick(value),
      }, text))));
}
function groupSeg() {
  return seg("Indices", [["Sectoral", "Sectoral"], ["Thematic", "Thematic"]], state.group, (v) => {
    state.group = v; state.sel = null; store("ss-group", v); route();
  });
}
function filtersRow(extra, opts = {}) {
  return h("div", { class: "filters" },
    seg("Benchmark", [["NIFTY500", "Nifty 500"], ["NIFTY50", "Nifty 50"]], state.bench, (v) => {
      state.bench = v; store("ss-bench", v); route();
    }),
    opts.noGroup ? null : groupSeg(),
    extra || null,
    typeof sb !== "undefined" && sb ? h("div", { class: "scan-slot" }, scanButton()) : null);
}
/* Caution: short-term warning on leaders (stretched) and laggards (oversold); rules in analysis/sectors.py */
const CAUTION_HELP = {
  stretched: "A leader that has run far, fast: more than 8% above its 50-day average, or two of RSI 70+, 8%+ above the average and narrowing breadth at the high. A pause or pullback over the next couple of weeks is likely; avoid chasing it.",
  oversold: "A laggard that has been sold hard: more than 8% below its 50-day average, or RSI under 30 in the last 5 sessions and now turning up. A short-term bounce is possible, but it is still a laggard.",
};
function cautionChip(c, withWhy = false) {
  if (!c) return h("span", { class: "muted" }, "–");
  const chip = h("span", { class: `caution ${c.kind}`, title: `${c.why ? `${c.why}. ` : ""}${CAUTION_HELP[c.kind] || ""}` }, c.label);
  return withWhy && c.why ? [chip, h("small", { class: "caution-why" }, c.why)] : chip;
}
function quadChip(q) {
  if (!q) return h("span", { class: "muted" }, "–");
  return h("span", { class: "q" }, h("i", { style: `background:var(${QVAR[q]})` }), q);
}
function meter(v) {
  const w = isNum(v) ? Math.max(0, Math.min(100, v)) : 0;
  return h("span", { class: "meter" },
    h("span", { class: "bar" }, h("b", { style: `width:${w}%` })),
    h("em", null, isNum(v) ? Math.round(v) : "–"));
}
function stat(k, v, d) {
  return h("div", { class: "stat" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v), d ? h("div", { class: "d" }, d) : null);
}


// ------------------------------------------------------------------ results calendar flags
/* r = {date, days} from stocks.json "results"; days < 0 means already out */
function resultsFlag(r, compact) {
  if (!r || !isNum(r.days)) return null;
  const d = fmtDate(r.date, { day: "numeric", month: "short" });
  if (r.days >= 0 && r.days <= 7) return h("span", { class: "flag warn", title: `Quarterly results on ${fmtDate(r.date)}: a gap through the stop is possible` },
    r.days === 0 ? "Results today" : compact ? `Results ${d}` : `Results in ${r.days}d (${d})`);
  if (r.days < 0) return h("span", { class: "flag", title: `Results announced on ${fmtDate(r.date)}` }, `Results out ${d}`);
  return null;
}
const isResultsFlag = (f) => f.startsWith("Results");


// ------------------------------------------------------------------ chart links (TradingView, daily)
function chartLink(sym, interval = "D") {
  const tv = `NSE:${String(sym).toUpperCase().replace(/[&-]/g, "_")}`;
  const a = h("a", { class: "chart-link", href: `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tv)}&interval=${interval}`,
    target: "_blank", rel: "noopener", title: `Open ${tv} chart on TradingView`, "aria-label": `Open ${sym} chart on TradingView`,
    onclick: (e) => e.stopPropagation() });
  a.append(s("svg", { viewBox: "0 0 16 16", width: 15, height: 15, "aria-hidden": "true" },
    s("line", { x1: 4, y1: 2, x2: 4, y2: 14, stroke: "currentColor", "stroke-width": 1.4 }),
    s("rect", { x: 2.2, y: 5, width: 3.6, height: 6, rx: 0.6, fill: "currentColor" }),
    s("line", { x1: 11, y1: 1.5, x2: 11, y2: 12.5, stroke: "currentColor", "stroke-width": 1.4 }),
    s("rect", { x: 9.2, y: 3.5, width: 3.6, height: 6, rx: 0.6, fill: "none", stroke: "currentColor", "stroke-width": 1.4 })));
  return a;
}

// ------------------------------------------------------------------ chart: scales and ticks
function niceTicks(min, max, count = 4) {
  if (!isFinite(min) || !isFinite(max)) return [];
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const norm = step0 / mag;
  const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
function monthTicks(dates, maxTicks) {
  const idx = [];
  for (let i = 1; i < dates.length; i++) if (dates[i].slice(5, 7) !== dates[i - 1].slice(5, 7)) idx.push(i);
  const every = Math.max(1, Math.ceil(idx.length / maxTicks));
  return idx.filter((_, k) => k % every === 0);
}
function onResize(node, fn) {
  let last = 0;
  const ro = new ResizeObserver(() => {
    const w = Math.round(node.clientWidth);
    if (w && w !== last) { last = w; fn(w); }
  });
  ro.observe(node);
}

/* Line or diverging-bar chart with a crosshair tooltip listing every series.
   cfg: { dates, series:[{name, values, color}], height, fmt, bars, zero } */
function timeChart(cfg) {
  const plot = h("div", { class: "plot" });
  const tip = h("div", { class: "tip", role: "status" });
  plot.append(tip);
  const fmt = cfg.fmt || ((v) => fmtNum(v, 0));

  function draw(W) {
    plot.querySelector("svg")?.remove();
    const H = cfg.height || 170;
    const m = { l: 46, r: 10, t: 8, b: 22 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const n = cfg.dates.length;
    let lo = Infinity, hi = -Infinity;
    for (const ser of cfg.series) for (const v of ser.values) if (isNum(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (cfg.bars || cfg.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (cfg.domain) { lo = cfg.domain[0]; hi = cfg.domain[1]; }
    const pad = (hi - lo) * 0.06 || 1;
    if (!cfg.domain) { lo -= cfg.bars ? 0 : pad; hi += pad; }
    const x = (i) => m.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
    const y = (v) => m.t + ih - ((v - lo) / (hi - lo)) * ih;

    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
      "aria-label": cfg.label || cfg.series.map((x) => x.name).join(", ") });
    for (const t of niceTicks(lo, hi, 4)) {
      svg.append(s("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), stroke: css("--grid"), "stroke-width": 1 }));
      svg.append(s("text", { x: m.l - 6, y: y(t) + 4, "text-anchor": "end", class: "axis-text" }, (cfg.tickFmt || fmtCompact)(t)));
    }
    if (lo < 0 && hi > 0) svg.append(s("line", { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), stroke: css("--axis"), "stroke-width": 1 }));
    for (const i of monthTicks(cfg.dates, Math.max(3, Math.floor(iw / 70)))) {
      svg.append(s("text", { x: x(i), y: H - 6, "text-anchor": "middle", class: "axis-text" },
        fmtDate(cfg.dates[i], { month: "short" })));
    }
    if (cfg.bars) {
      const ser = cfg.series[0];
      const bw = Math.max(1, Math.min(24, iw / n - 1));
      ser.values.forEach((v, i) => {
        if (!isNum(v)) return;
        const y0 = y(0), y1 = y(v);
        svg.append(s("rect", { x: x(i) - bw / 2, y: Math.min(y0, y1), width: bw, height: Math.max(1, Math.abs(y1 - y0)),
          fill: v >= 0 ? css("--up") : css("--down") }));
      });
    } else {
      for (const ser of cfg.series) {
        let d = "", pen = false;
        ser.values.forEach((v, i) => {
          if (!isNum(v)) { pen = false; return; }
          d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true;
        });
        svg.append(s("path", { d, fill: "none", stroke: ser.color, "stroke-width": ser.width || 2,
          "stroke-linejoin": "round", "stroke-linecap": "round", opacity: ser.opacity || 1,
          ...(ser.dash ? { "stroke-dasharray": ser.dash } : {}) }));
      }
    }
    const cross = s("line", { y1: m.t, y2: m.t + ih, stroke: css("--axis"), "stroke-width": 1, visibility: "hidden" });
    const dots = cfg.bars ? [] : cfg.series.map((ser) => s("circle", { r: 4, fill: ser.color, stroke: css("--surface"), "stroke-width": 2, visibility: "hidden" }));
    svg.append(cross, ...dots);
    const hit = s("rect", { x: m.l, y: 0, width: iw, height: H, fill: "transparent", tabindex: 0 });
    svg.append(hit);

    function show(i) {
      i = Math.max(0, Math.min(n - 1, i));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
      cfg.series.forEach((ser, k) => {
        if (!dots[k]) return;
        const v = ser.values[i];
        if (isNum(v)) { dots[k].setAttribute("cx", x(i)); dots[k].setAttribute("cy", y(v)); dots[k].setAttribute("visibility", "visible"); }
        else dots[k].setAttribute("visibility", "hidden");
      });
      tip.replaceChildren(h("div", { class: "t-date" }, fmtDate(cfg.dates[i])),
        ...(cfg.tipRows ? cfg.tipRows(i) : cfg.series.map((ser) => [ser.name, fmt(ser.values[i]), ser.color]))
          .map(([name, val, color]) => h("div", { class: "t-row" },
            h("span", null, color ? h("i", { class: "key", style: `background:${color}` }) : null, name), h("b", null, val))));
      tip.style.display = "block";
      const px = x(i), tw = tip.offsetWidth;
      tip.style.left = `${px + 12 + tw > W ? px - tw - 12 : px + 12}px`;
      tip.style.top = `${m.t}px`;
    }
    function hide() { cross.setAttribute("visibility", "hidden"); dots.forEach((d) => d.setAttribute("visibility", "hidden")); tip.style.display = "none"; }
    let cur = n - 1;
    hit.addEventListener("pointermove", (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      cur = Math.round(((px - m.l) / iw) * (n - 1)); show(cur);
    });
    hit.addEventListener("pointerleave", hide);
    hit.addEventListener("focus", () => show(cur));
    hit.addEventListener("blur", hide);
    hit.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") { cur = Math.max(0, cur - 1); show(cur); e.preventDefault(); }
      if (e.key === "ArrowRight") { cur = Math.min(n - 1, cur + 1); show(cur); e.preventDefault(); }
    });
    plot.prepend(svg);
  }
  onResize(plot, draw);
  return plot;
}

function chartCard(title, note, chart, legend) {
  return h("div", { class: "chart" }, h("h3", null, title), h("p", null, note), chart, legend || null);
}
function lineLegend(items) {
  return h("div", { class: "legend" }, items.map(([name, color]) =>
    h("span", null, h("i", { class: "line", style: `background:${color}` }), name)));
}

// ------------------------------------------------------------------ chart: Relative Rotation Graph
function rrgChart(keys, tails, names, onPick) {
  const box = h("div", { class: "rrg-box" });
  const tip = h("div", { class: "tip", role: "status" });
  box.append(tip);

  function draw(W) {
    box.querySelector("svg")?.remove();
    const H = Math.round(W < 520 ? W * 1.05 : Math.min(W * 0.82, 560));
    const m = { l: 44, r: 14, t: 14, b: 30 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    // Scale to the recent part of the tails so the cluster near 100 stays
    // readable; older tail points outside the frame are clipped.
    let dx = 1, dy = 0.5;
    for (const k of keys) for (const p of (tails[k] || []).slice(-3)) {
      if (isNum(p.x)) dx = Math.max(dx, Math.abs(p.x - 100));
      if (isNum(p.y)) dy = Math.max(dy, Math.abs(p.y - 100));
    }
    dx *= 1.2; dy *= 1.25;
    const x = (v) => m.l + ((v - (100 - dx)) / (2 * dx)) * iw;
    const y = (v) => m.t + ih - ((v - (100 - dy)) / (2 * dy)) * ih;
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
      "aria-label": "Relative Rotation Graph: RS-Ratio across, RS-Momentum up. The ranking table lists every value." });
    const cx = x(100), cy = y(100);
    const clipId = `rrgclip${Math.random().toString(36).slice(2, 8)}`;
    svg.append(s("defs", null, s("clipPath", { id: clipId }, s("rect", { x: m.l, y: m.t, width: iw, height: ih }))));
    const quads = [
      ["Leading", cx, m.t, W - m.r - cx, cy - m.t, "end", W - m.r - 8, m.t + 16],
      ["Weakening", cx, cy, W - m.r - cx, m.t + ih - cy, "end", W - m.r - 8, m.t + ih - 8],
      ["Lagging", m.l, cy, cx - m.l, m.t + ih - cy, "start", m.l + 8, m.t + ih - 8],
      ["Improving", m.l, m.t, cx - m.l, cy - m.t, "start", m.l + 8, m.t + 16],
    ];
    for (const [q, qx, qy, qw, qh] of quads) {
      svg.append(s("rect", { x: qx, y: qy, width: Math.max(0, qw), height: Math.max(0, qh), fill: css(`${QVAR[q]}-bg`) }));
    }
    svg.append(s("line", { x1: cx, x2: cx, y1: m.t, y2: m.t + ih, stroke: css("--axis") }));
    svg.append(s("line", { x1: m.l, x2: W - m.r, y1: cy, y2: cy, stroke: css("--axis") }));
    for (const t of niceTicks(100 - dx, 100 + dx, 5)) svg.append(s("text", { x: x(t), y: H - 10, "text-anchor": "middle", class: "axis-text" }, t.toFixed(t % 1 ? 1 : 0)));
    for (const t of niceTicks(100 - dy, 100 + dy, 4)) svg.append(s("text", { x: m.l - 6, y: y(t) + 4, "text-anchor": "end", class: "axis-text" }, t.toFixed(t % 1 ? 1 : 0)));
    svg.append(s("text", { x: W - m.r, y: cy - 6, "text-anchor": "end", class: "axis-text" }, "RS-Ratio"));
    svg.append(s("text", { x: cx + 6, y: m.t + 30, class: "axis-text" }, "RS-Momentum"));

    const labels = [];
    for (const k of keys) {
      // selected sector: its full path; the others: only last week's move, as an arrow into the dot
      const all = (tails[k] || []).filter((p) => isNum(p.x) && isNum(p.y));
      const pts = state.sel === k ? all.slice(-(state.tail + 1)) : all.slice(-2);
      if (!pts.length) continue;
      const head = pts[pts.length - 1];
      const q = head.x >= 100 ? (head.y >= 100 ? "Leading" : "Weakening") : (head.y >= 100 ? "Improving" : "Lagging");
      const col = css(QVAR[q]);
      const dim = state.sel && state.sel !== k;
      const g = s("g", { class: dim ? "dim" : null, tabindex: 0, role: "button", "aria-label": `${names[k]}: ${q}`, "clip-path": `url(#${clipId})` });
      g.append(s("path", { d: pts.map((p, i) => `${i ? "L" : "M"}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(""),
        fill: "none", stroke: col, "stroke-width": state.sel === k ? 2.2 : 3, opacity: 0.85, "stroke-linejoin": "round", "stroke-linecap": "round" }));
      if (state.sel === k) pts.slice(0, -1).forEach((p) => g.append(s("circle", { cx: x(p.x), cy: y(p.y), r: 3, fill: col })));
      g.append(s("circle", { cx: x(head.x), cy: y(head.y), r: 7, fill: col, stroke: css("--surface"), "stroke-width": 2 }));
      g.append(s("circle", { cx: x(head.x), cy: y(head.y), r: 13, fill: "transparent" }));
      labels.push({ k, q, x: x(head.x), y: y(head.y), g, dim, path: pts.map((p) => [x(p.x), y(p.y)]) });
      const showTip = () => {
        tip.replaceChildren(
          h("div", { class: "t-date" }, `${names[k]} · week of ${fmtDate(head.date, { day: "numeric", month: "short" })}`),
          h("div", { class: "t-row" }, h("span", null, "Quadrant"), h("b", null, q)),
          h("div", { class: "t-row" }, h("span", null, "RS-Ratio"), h("b", null, head.x.toFixed(2))),
          h("div", { class: "t-row" }, h("span", null, "RS-Momentum"), h("b", null, head.y.toFixed(2))));
        tip.style.display = "block";
        const tw = tip.offsetWidth;
        tip.style.left = `${x(head.x) + 14 + tw > W ? x(head.x) - tw - 14 : x(head.x) + 14}px`;
        tip.style.top = `${Math.max(0, y(head.y) - 20)}px`;
      };
      g.addEventListener("pointerenter", showTip);
      g.addEventListener("focus", showTip);
      g.addEventListener("pointerleave", () => { tip.style.display = "none"; });
      g.addEventListener("blur", () => { tip.style.display = "none"; });
      g.addEventListener("click", () => onPick(k));
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(k); } });
      svg.append(g);
    }
    // Labels: each stays inside its own quadrant, clear of dots, movement lines,
    // the quadrant pills and other labels. Spots are tried around the dot at
    // growing distances; if none is free the label goes to a stack at the
    // quadrant's outer edge. Labels away from their dot get a dotted leader.
    const layer = s("g", null);
    svg.append(layer);
    const ctx = document.createElement("canvas").getContext("2d");
    const fs = W < 520 ? 11 : 12.5;                  // smaller labels on phones so they all fit
    ctx.font = `500 ${fs}px "IBM Plex Sans", system-ui, sans-serif`;
    const qRect = {
      Improving: { x0: m.l, x1: cx, y0: m.t, y1: cy }, Leading: { x0: cx, x1: W - m.r, y0: m.t, y1: cy },
      Lagging: { x0: m.l, x1: cx, y0: cy, y1: m.t + ih }, Weakening: { x0: cx, x1: W - m.r, y0: cy, y1: m.t + ih },
    };
    const boxes = [];
    for (const L of labels) boxes.push({ x: L.x - 9, y: L.y - 9, w: 18, h: 18 });
    for (const L of labels) {                       // movement lines as small boxes along each segment
      for (let i = 1; i < L.path.length; i++) {
        const [x0, y0] = L.path[i - 1], [x1, y1] = L.path[i];
        const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 5));
        for (let j = 0; j <= n; j++) { const px = x0 + (x1 - x0) * j / n, py = y0 + (y1 - y0) * j / n; boxes.push({ x: px - 2.5, y: py - 2.5, w: 5, h: 5 }); }
      }
    }
    for (const [q, , , , , anchor, tx, ty] of quads) {   // quadrant pills
      const w = q.length * 7.4 + 16; boxes.push({ x: (anchor === "end" ? tx - w + 4 : tx - 4) - 4, y: ty - 18, w: w + 8, h: 28 });
    }
    const hits = (b) => boxes.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    const within = (b, R) => b.x >= R.x0 + 3 && b.x + b.w <= R.x1 - 3 && b.y >= R.y0 + 3 && b.y + b.h <= R.y1 - 3;
    const crowd = (L) => labels.filter((o) => o !== L && Math.hypot(o.x - L.x, o.y - L.y) < 70).length;
    const order = labels.slice().sort((a2, b2) => crowd(b2) - crowd(a2));
    const angles = [0, 180, 30, -30, 150, -150, 60, -60, 120, -120, 90, -90];
    for (const L of order) {
      const text = names[L.k], w = ctx.measureText(text).width + 6, hgt = fs + 3.5, R = qRect[L.q];
      let best = null;
      for (const r of [18, 26, 36, 48, 62, 78, 96, 116, 140, 165]) {
        for (const deg of angles) {
          const c = Math.cos(deg * Math.PI / 180), sn = Math.sin(deg * Math.PI / 180);
          const ax = L.x + c * r, ay = L.y - sn * r;
          const bx = c > 0.3 ? ax : c < -0.3 ? ax - w : ax - w / 2;
          const by = sn > 0.3 ? ay - hgt : sn < -0.3 ? ay : ay - hgt / 2;
          const bb = { x: bx, y: by, w, h: hgt };
          if (within(bb, R) && !hits(bb)) { best = bb; break; }
        }
        if (best) break;
      }
      if (!best) {                                    // stack at the quadrant's outer edge
        const right = L.q === "Leading" || L.q === "Weakening";
        const bx = right ? R.x1 - w - 6 : R.x0 + 6;
        for (let k2 = 0; k2 < 40 && !best; k2++) {
          for (const sgn of [1, -1]) {
            const bb = { x: bx, y: L.y - hgt / 2 + sgn * k2 * (hgt + 2), w, h: hgt };
            if (within(bb, R) && !hits(bb)) { best = bb; break; }
          }
        }
      }
      if (!best) continue;                            // nowhere free: the tooltip still names it
      boxes.push(best);
      const grp = s("g", { "data-key": L.k, class: L.dim ? "dim" : null });
      // nearest point of the label box to the dot, and the dot's edge toward it
      const nx = Math.max(best.x, Math.min(L.x, best.x + best.w)), ny = Math.max(best.y, Math.min(L.y, best.y + best.h));
      const dist = Math.hypot(nx - L.x, ny - L.y);
      // every name gets a dotted line to its dot, in the dot's colour, so it is clear which is which
      if (dist > 9) {
        const ex = L.x + (nx - L.x) / dist * 8, ey = L.y + (ny - L.y) / dist * 8;
        grp.append(s("line", { x1: ex, y1: ey, x2: nx, y2: ny, stroke: css(QVAR[L.q]), "stroke-width": 1.6, "stroke-dasharray": "1.5 3", "stroke-linecap": "round" }));
      }
      grp.append(s("text", { x: best.x + 3, y: best.y + hgt - 4, class: "rrg-label", style: `font-size:${fs}px` }, text));
      layer.append(grp);
      L.g.labelNode = grp;
    }
    // quadrant names as coloured pills, on top so dots never hide them
    for (const [q, , , , , anchor, tx, ty] of quads) {
      const w = q.length * 7.4 + 16, bx = anchor === "end" ? tx - w + 4 : tx - 4;
      svg.append(s("rect", { x: bx, y: ty - 14, width: w, height: 20, rx: 10, fill: css(QVAR[q]) }));
      svg.append(s("text", { x: bx + w / 2, y: ty + 0.5, "text-anchor": "middle", class: "rrg-qname",
        fill: q === "Weakening" ? "#15202b" : "#ffffff" }, q));
    }
    box.prepend(svg);
  }
  onResize(box, draw);
  return box;
}


// ------------------------------------------------------------------ market regime
function lightChip(l, big) {
  if (!l) return h("span", { class: "muted" }, "–");
  return h("span", { class: `light${big ? " big" : ""}` }, h("i", { style: `background:var(${LVAR[l]})` }), l);
}

/* One coloured cell per session: the light's history, with a hover tooltip. */
function regimeStrip(hist) {
  const plot = h("div", { class: "plot strip" });
  const tip = h("div", { class: "tip", role: "status" });
  plot.append(tip);
  const D = hist.dates, n = D.length;
  function draw(W) {
    plot.querySelector("svg")?.remove();
    const H = 46, m = { l: 0, r: 0, t: 4, b: 18 }, ih = H - m.t - m.b;
    const cw = W / n;
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
      "aria-label": `Regime light over the last ${n} sessions` });
    let i0 = 0;
    for (let i = 1; i <= n; i++) {        // merge runs of the same light into one rect
      if (i < n && hist.light[i] === hist.light[i0]) continue;
      const l = hist.light[i0];
      svg.append(s("rect", { x: i0 * cw, y: m.t, width: Math.max(1, (i - i0) * cw - (i < n ? 1 : 0)), height: ih,
        rx: 2, fill: l ? css(LVAR[l]) : css("--grid") }));
      i0 = i;
    }
    for (const i of monthTicks(D, Math.max(3, Math.floor(W / 70)))) {
      svg.append(s("text", { x: i * cw, y: H - 4, "text-anchor": "middle", class: "axis-text" }, fmtDate(D[i], { month: "short" })));
    }
    const cursor = s("rect", { y: m.t - 2, width: Math.max(2, cw), height: ih + 4, fill: "none", stroke: css("--ink"), "stroke-width": 1.5, visibility: "hidden", rx: 1 });
    const hit = s("rect", { x: 0, y: 0, width: W, height: H, fill: "transparent", tabindex: 0 });
    svg.append(cursor, hit);
    let cur = n - 1;
    const show = (i) => {
      i = Math.max(0, Math.min(n - 1, i)); cur = i;
      cursor.setAttribute("x", i * cw); cursor.setAttribute("visibility", "visible");
      tip.replaceChildren(h("div", { class: "t-date" }, fmtDate(D[i])),
        h("div", { class: "t-row" }, h("span", null, "Light"), h("b", null, hist.light[i] || "–")),
        h("div", { class: "t-row" }, h("span", null, "Checks passed"), h("b", null, isNum(hist.points[i]) ? `${hist.points[i]} of 6` : "–")));
      tip.style.display = "block";
      const px = i * cw, tw = tip.offsetWidth;
      tip.style.left = `${px + 12 + tw > W ? px - tw - 12 : px + 12}px`;
      tip.style.top = "-6px";
    };
    const hide = () => { cursor.setAttribute("visibility", "hidden"); tip.style.display = "none"; };
    hit.addEventListener("pointermove", (e) => { const r = svg.getBoundingClientRect(); show(Math.floor(((e.clientX - r.left) / r.width) * n)); });
    hit.addEventListener("pointerleave", hide);
    hit.addEventListener("focus", () => show(cur));
    hit.addEventListener("blur", hide);
    hit.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") { show(cur - 1); e.preventDefault(); }
      if (e.key === "ArrowRight") { show(cur + 1); e.preventDefault(); }
    });
    plot.prepend(svg);
  }
  onResize(plot, draw);
  return plot;
}


/* Market internals gauge: leading-ish breadth and momentum, -100..+100 */
function internalsBlock(rg) {
  const I = rg.internals;
  if (!I || !isNum(I.value)) return null;
  const v = I.value, prev = I.value_10d_ago;
  const word = v >= 40 ? "Strong" : v >= 10 ? "Improving" : v > -10 ? "Neutral" : v > -40 ? "Weakening" : "Weak";
  const trend = isNum(prev) ? (v > prev + 5 ? "rising" : v < prev - 5 ? "falling" : "flat") : null;
  const status = I.topping ? h("p", { class: "note bad" }, h("b", null, "Topping warning. "), "The index is stalling near its high while the A/D line, RSI and breadth weaken. On Nifty 500 this pattern came before the falls of Nov 2025 and Sep 2026, but also gave false alarms in 2025's rising market: tighten stops rather than sell everything.")
    : I.bottoming ? h("p", { class: "note good" }, h("b", null, "Bottoming signal. "), "Internals are improving while the index is still near its low. On Nifty 500 in April 2026 this came two weeks before the breadth thrust and a month before the light left Red.")
    : null;
  const bar = (x) => {
    const w = isNum(x) ? Math.min(50, Math.abs(x) / 2) : 0;
    return h("span", { class: "div-bar" }, h("i", { class: "zero" }),
      h("b", { style: `left:${x >= 0 ? 50 : 50 - w}%;width:${w}%;background:${x >= 0 ? css("--up") : css("--down")}` }));
  };
  const H = rg.history;
  return h("div", { class: "internals in-fold" },
    h("div", { class: "internals-head" },
      h("div", null, h("h3", null, "Market internals"),
        h("p", { class: "sub" }, "An earlier read than the light: breadth and momentum under the surface, from −100 to +100.")),
      h("div", { class: "gauge" }, h("b", { class: sign(v) }, `${v > 0 ? "+" : ""}${Math.round(v)}`),
        h("span", null, `${word}${trend ? `, ${trend}` : ""}`, isNum(prev) ? h("small", null, ` (${prev > 0 ? "+" : ""}${Math.round(prev)} ten sessions ago)`) : null))),
    status,
    h("div", { class: "parts" }, I.parts.map((p) => h("div", { class: "part-row" },
      h("span", { class: "part-label" }, p.label), bar(p.value), h("span", { class: `part-val ${sign(p.value)}` }, isNum(p.value) ? `${p.value > 0 ? "+" : ""}${Math.round(p.value)}` : "–")))),
    H.internals ? h("div", { class: "charts", style: "margin-top:12px" },
      chartCard(rg.name || "Nifty 500", "Daily close", timeChart({ dates: H.dates, height: 150, series: [{ name: rg.name || "Nifty 500", values: H.n500, color: css("--ink-2") }], fmt: (x) => fmtNum(x, 2) })),
      chartCard("Internals gauge", "Above 0 = breadth and momentum improving. Watch for it turning while the index has not.",
        timeChart({ dates: H.dates, height: 150, domain: [-100, 100], zero: true, tickFmt: (x) => `${x}`, fmt: (x) => (isNum(x) ? `${x > 0 ? "+" : ""}${Math.round(x)}` : "–"),
          series: [{ name: "Internals", values: H.internals, color: css("--s1") }] }))) : null,
    h("p", { class: "note" }, I.last_topping || I.last_bottoming ? [`Last topping warning: ${I.last_topping ? fmtDate(I.last_topping) : "none"}. Last bottoming signal: ${I.last_bottoming ? fmtDate(I.last_bottoming) : "none"}.`] : null));
}

/* <details> that remembers whether the viewer left it open */
function fold(id, summary, ...content) {
  const open = recall(`ss-fold-${id}`) === "1";
  const d = h("details", { class: "fold", open: open || null }, h("summary", null, summary), h("div", { class: "fold-body" }, ...content));
  d.addEventListener("toggle", () => store(`ss-fold-${id}`, d.open ? "1" : "0"));
  return d;
}

/* The turning-point cycle (layout A, 8 Nov 2026): a 4-step phase track, a hero card in the live
   phase's colour, and compact tracker cards whose stage dots open to show each stage's conditions.
   Seller exhaustion -> Up -> Distribution -> Down -> (washout) Seller exhaustion; one phase live at a time. */
const PHASE = { bottom: "Seller exhaustion", up: "Up continuation", top: "Distribution", down: "Down continuation" };
const PH_ORDER = ["bottom", "up", "top", "down"];
const PH_TONE = { bottom: "blue", up: "green", top: "amber", down: "red" };
const dshort = (x) => fmtDate(x, { day: "numeric", month: "short" });
const sessionsTxt = (n) => `${n} session${n === 1 ? "" : "s"}`;

/* Red warning while an up move is not trusted yet: shown in the stage box, phase track, chart and hero */
function upWarning(C) {
  if (!C || C.failed || C.phase !== "up") return null;
  if (!C.proven) return "Trend not proven yet · needs 3 of 4";
  if (C.weak_days) return `Up move weakening · ${C.weak_days} of ${C.weak_needed} days`;
  return null;
}
const warnTag = (C, short = false) => { const w = upWarning(C); return w ? h("span", { class: "warn-tag" }, "⚠ ", short ? w.split(" · ")[0] : w) : null; };

function phaseTrack(C) {
  const prev = C.history?.[1]?.phase;
  const wait = { bottom: "Wakes at the next washout", up: "After a confirmed bottom",
    top: `Wakes if 2 of 4 fail ${C.weak_needed} days`, down: "After a breakdown" };
  return h("ol", { class: "ph-track" }, PH_ORDER.map((k, i) => {
    const state = k === C.phase ? "live" : k === prev ? "done" : "wait";
    const sub = state === "live" ? (C.failed ? `Bottom failed ${dshort(C.since)}` : `Since ${dshort(C.since)} · ${sessionsTxt(C.sessions_since)}`)
      : state === "done" ? `${C.event} ${dshort(C.since)}` : wait[k];
    return h("li", { class: `ph ${state} tone-${PH_TONE[k]}` },
      h("div", { class: "ph-name" },
        h("span", { class: "ph-n", "aria-hidden": "true" }, state === "done" ? "✓" : String(i + 1)),
        state === "live" ? `${PHASE[k]} · LIVE` : `${i + 1} · ${PHASE[k]}`),
      h("div", { class: "ph-sub" }, sub),
      state === "live" ? warnTag(C) : null);
  }));
}

/* Date shown for a tracker stage: the day it was first met in the tracker's latest run (falls back to the
   last day it was met until the nightly build has written first_met). Stages from before a failed bottom show "last". */
function stageWhen(s, mode) {
  const d = s.old ? s.last_met : (s.first_met || s.last_met);
  if (!d) return "not yet";
  if (s.met_today && mode !== "rest" && d === s.last_met) return "today";
  return `${s.old ? "last " : ""}${dshort(d)}`;
}
/* Three stage dots; clicking one opens its conditions underneath (click again to close).
   mode: "live" (fill the stages reached in this cycle), "done" (all reached), "rest" (history only). */
function stageDots(stages, mode, openIdx = -1) {
  let reached = 0, best = Infinity;
  stages.forEach((s, i) => { if (!s.old && isNum(s.sessions_ago) && s.sessions_ago <= 10 && s.sessions_ago <= best) { best = s.sessions_ago; reached = i + 1; } });
  const filled = (s, i) => !s.old && s.last_met && (mode === "done" || (mode === "live" && i < reached));
  const whenShort = (s) => stageWhen(s, mode);
  const whenLong = (s) => {
    const d = s.old ? s.last_met : (s.first_met || s.last_met);
    if (!d) return "Not met yet.";
    if (s.met_today && d === s.last_met) return s.key === "b3" ? "Confirmed today." : "Met today.";
    const lab = s.old ? "Last met" : s.key === "b3" ? "Confirmed" : s.first_met ? "First met" : "Last met";
    return `${lab} ${fmtDate(d, { day: "numeric", month: "short", year: "numeric" })}${s.met_today && !s.old ? ", still holding today" : ""}.`;
  };
  const detail = h("div", { class: "stage-detail" });
  let open = -1;
  const btns = stages.map((s, i) => h("button", { type: "button", class: `sdot${filled(s, i) ? " on" : ""}`, "aria-expanded": "false",
      title: "Show this stage's conditions", onclick: () => toggle(i) },
    h("span", { class: "pip", "aria-hidden": "true" }), h("b", null, s.name), h("span", { class: "when" }, whenShort(s))));
  function toggle(i) {
    open = open === i ? -1 : i;
    btns.forEach((b, k) => { b.classList.toggle("open", k === open); b.setAttribute("aria-expanded", String(k === open)); });
    const s = stages[open];
    detail.replaceChildren(...(open < 0 ? [] : [
      h("p", { class: "note" }, h("b", null, `${open + 1}. ${s.name}. `), s.help, " ", h("span", { class: "muted" }, whenLong(s))),
      h("ul", { class: "conds" }, s.parts.map((p) => h("li", { class: p.ok ? "ok" : "no" },
        h("span", { class: "mark", "aria-hidden": "true" }, p.ok ? "✓" : "✕"), h("span", { class: "sr" }, p.ok ? "Yes: " : "No: "), p.label))),
      h("p", { class: "note muted" }, "Ticks show today's readings.")]));
  }
  if (openIdx >= 0) toggle(openIdx);
  return h("div", { class: "stage-dots" }, h("div", { class: "stage-row" }, ...btns), detail);
}

function trackerChip(stages, mode, label) {
  if (mode === "done") return h("span", { class: "pill tone-done" }, "Done · resting");
  if (mode === "rest") return h("span", { class: "pill tone-rest" }, label || "Resting");
  let reached = 0, best = Infinity;
  stages.forEach((s, i) => { if (!s.old && isNum(s.sessions_ago) && s.sessions_ago <= 10 && s.sessions_ago <= best) { best = s.sessions_ago; reached = i + 1; } });
  return h("span", { class: "pill tone-live" }, reached ? `Stage ${reached} of 3: ${stages[reached - 1].name}` : "Watching, no signal");
}

/* Hero for Up / Down continuation (and a failed bottom): move since the turn, the 4 conditions, failure line */
function continuationHero(C, R, NAME) {
  const failed = Boolean(C.failed);
  const dir = failed ? "down" : C.phase;
  const tone = dir === "up" ? "green" : "red";
  const side = C[dir];
  const pct = (a, b) => (isNum(a) && isNum(b) ? (a / b - 1) * 100 : null);
  const sgn = (v, d = 1) => (isNum(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}` : "–");
  const tiles = side.parts.map((p) => {
    let v, sub, bar = null;
    if (p.kind === "index") { v = `${sgn(pct(R.n500, p.ref))}%`; sub = `${fmtNum(R.n500, 0)} vs ${fmtNum(p.ref, 0)}`; }
    else if (p.kind === "p50") { v = isNum(R.p50) ? `${Math.round(R.p50)}%` : "–"; sub = dir === "up" ? "needs 50%+" : "needs under 50%";
      bar = h("div", { class: "bar" }, h("i", { style: `width:${Math.max(0, Math.min(100, R.p50 || 0))}%` }), h("u", { style: "left:50%" })); }
    else { v = isNum(R.gauge) ? sgn(R.gauge, 0) : "–"; sub = dir === "up" ? "needs above 0" : "needs below 0"; }
    const label = p.label.charAt(0).toUpperCase() + p.label.slice(1);
    return h("div", { class: `ctile ${p.ok ? "ok" : "no"}` },
      h("div", { class: "k" }, h("span", { class: "mark", "aria-hidden": "true" }, p.ok ? "✓ " : "✕ "), label),
      h("div", { class: "v" }, v), sub ? h("div", { class: "d" }, sub) : null, bar);
  });
  const status = dir === "up" ? (!C.proven ? "not proven yet" : C.weak_days ? `weakening ${C.weak_days} of ${C.weak_needed}` : null)
    : side.count >= 3 ? null : "losing steam";
  const head = failed ? "Exhaustion failed · downtrend continues" : PHASE[dir];
  const since = failed ? "since the bottom failed" : dir === "up" ? "since the bottom" : "since the top";
  let right;
  if (dir === "up") {
    const dist = pct(C.pivot_low, C.n500_now);
    right = h("div", { class: "cside tone-red" },
      h("div", { class: "k" }, "Failure line"),
      h("div", { class: "v mono" }, fmtNum(C.pivot_low, 0)),
      h("p", null, `${isNum(dist) ? Math.abs(dist).toFixed(1) : "–"}% below today. A close under it = bottom failed.`),
      h("div", { class: "weak" },
        h("div", { class: "k" }, "Weak days in a row"),
        h("div", { class: "weak-bars" }, Array.from({ length: C.weak_needed }, (_, i) => h("span", { class: i < C.weak_days ? "on" : "" }))),
        h("div", { class: "d" }, !C.proven ? "Starts counting once 3 of 4 hold" : `${C.weak_days} of ${C.weak_needed}: ${C.weak_days ? "up move fading" : "up move intact"}`)));
  } else if (!failed) {
    const dist = pct(C.pivot_high, C.n500_now);
    right = h("div", { class: "cside tone-green" },
      h("div", { class: "k" }, "Top fails above"),
      h("div", { class: "v mono" }, fmtNum(C.pivot_high, 0)),
      h("p", null, `${isNum(dist) ? Math.abs(dist).toFixed(1) : "–"}% above today. A close over it = back to Distribution.`),
      h("div", { class: "weak" }, h("div", { class: "d" }, "Ends at the next washout: then Seller exhaustion goes live.")));
  } else {
    const F = C.failed;
    right = h("div", { class: "cside tone-blue" },
      h("div", { class: "k" }, "What failed"),
      h("p", null, `Bottom confirmed ${dshort(F.confirmed)} at ${fmtNum(F.n500_confirmed, 0)}; ${C.event.endsWith("washout") ? `a fresh washout on ${dshort(C.since)}` : `closed at ${fmtNum(F.n500_failed, 0)} on ${dshort(C.since)}, below ${fmtNum(F.pivot_low, 0)}`}.`),
      h("div", { class: "weak" }, h("div", { class: "d" }, "Seller exhaustion is looking for a new bottom; Up continuation returns when it confirms.")));
  }
  return h("div", { class: `hero tone-${tone}` },
    h("div", { class: "hero-main" },
      h("div", { class: "k" }, head),
      h("div", { class: "big" }, `${sgn(C.change_pct)}%`),
      h("div", { class: "d" }, since),
      h("div", { class: "mono" }, `${fmtNum(C.n500_since, 0)} → `, h("b", null, fmtNum(C.n500_now, 0))),
      h("div", { class: "hero-tags" },
        h("span", { class: "pill solid" }, `${side.count} of 4 hold${status && dir !== "up" ? ` · ${status}` : ""}`),
        dir === "up" ? warnTag(C, true) : null)),
    h("div", { class: "ctiles" }, tiles),
    right);
}

/* Cycle chart (option 1, 8 Nov 2026): the index over the last ~110 sessions, each day shaded by its
   cycle phase, phase-change and stage markers, the turn the current move started from with a line to
   today, the failure line, and the 20/50-day averages. Facts only, nothing projected. */
const MARK_STYLE = {
  "Bottom confirmed": ["up", "--q-leading", "Confirmed"],
  "Top confirmed": ["down", "--q-lagging", "Breakdown"],
  "Washout": ["dot", "--q-improving", "Washout"],
  "Washout without a confirmed top": ["dot", "--q-improving", "Washout"],
  "Exhaustion": ["dot", "--q-improving", "Exhaustion"],
  "Up trend weakened": ["diamond", "--q-weakening", "Up weakened"],
  "Extended without a confirmed bottom": ["diamond", "--q-weakening", "Extended"],
  "Distribution": ["diamond", "--q-weakening", "Distribution"],
  "Top failed": ["x", "--muted", "Top failed"],
  "Exhaustion failed: new low": ["x", "--q-lagging", "Bottom failed"],
  "Exhaustion failed: new washout": ["x", "--q-lagging", "Bottom failed"],
};
const PH_VAR = { bottom: "--q-improving", up: "--q-leading", top: "--q-weakening", down: "--q-lagging" };
function cycleChart(K, NAME) {
  if (!K || !K.dates?.length) return null;
  const plot = h("div", { class: "plot cycle-plot" });
  const tip = h("div", { class: "tip", role: "status" });
  plot.append(tip);
  function draw(W) {
    plot.querySelector("svg")?.remove();
    const narrow = W < 560, H = narrow ? 250 : (K.height || 310);
    const m = { l: 48, r: narrow ? 64 : 96, t: 14, b: 24 };
    const n = K.dates.length, iw = W - m.l - m.r, ih = H - m.t - m.b;
    const vals = [...K.close, ...K.sma50, ...(K.fail ? [K.fail] : [])].filter(isNum);
    let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * 0.09; lo -= pad; hi += pad;
    const x = (i) => m.l + (i / (n - 1)) * iw, y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * ih;
    const at = (date) => K.dates.indexOf(date);
    const boxes = [];
    // place a label if it fits without overlapping earlier ones; tries each candidate y in turn
    const label = (txt, cx, ys, fill, cls = "cc-label", force = false) => {
      const w = txt.length * 6.3 + 4, anchor = cx + w / 2 > W - 2 ? "end" : cx - w / 2 < m.l ? "start" : "middle";
      const x1 = anchor === "end" ? cx - w : anchor === "start" ? cx : cx - w / 2;
      for (const ly of ys) {
        const b = { x1, x2: x1 + w, y1: ly - 11, y2: ly + 3 };
        if (b.y1 < 0 || b.y2 > H) continue;
        if (!force && boxes.some((o) => b.x1 < o.x2 && b.x2 > o.x1 && b.y1 < o.y2 && b.y2 > o.y1)) continue;
        boxes.push(b);
        svg.append(s("text", { x: anchor === "end" ? x1 + w - 2 : anchor === "start" ? x1 + 2 : cx, y: ly, "text-anchor": anchor, class: cls, fill }, txt));
        return true;
      }
      return false;
    };
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
      "aria-label": `${NAME} over the last ${n} sessions, shaded by cycle phase, with markers, the failure line and averages` });
    // phase bands
    for (let a = 0, i = 1; i <= n; i++) if (i === n || K.phase[i] !== K.phase[a]) {
      const xa = a === 0 ? x(0) : (x(a) + x(a - 1)) / 2, xb = i === n ? x(n - 1) : (x(i) + x(i - 1)) / 2;
      svg.append(s("rect", { x: xa, y: m.t, width: Math.max(1, xb - xa), height: ih, fill: css(PH_VAR[K.phase[a]]), "fill-opacity": 0.11 }));
      a = i;
    }
    for (const t of niceTicks(lo, hi, 4)) {
      svg.append(s("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), stroke: css("--grid"), "stroke-width": 1 }));
      svg.append(s("text", { x: m.l - 6, y: y(t) + 4, "text-anchor": "end", class: "axis-text" }, fmtCompact(t)));
    }
    for (const i of monthTicks(K.dates, Math.max(3, Math.floor(iw / 70))))
      svg.append(s("text", { x: x(i), y: H - 6, "text-anchor": "middle", class: "axis-text" }, fmtDate(K.dates[i], { month: "short" })));
    const path = (arr) => { let d = "", pen = false; arr.forEach((v, i) => { if (!isNum(v)) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; }); return d; };
    svg.append(s("path", { d: path(K.sma50), fill: "none", stroke: css("--down"), "stroke-width": 1.6, "stroke-dasharray": "2 4" }));
    // failure line (up: under the bottom; down: above the top)
    const A = K.anchor;
    if (A && isNum(K.fail)) {
      const up = A.kind === "bottom", col = up ? css("--neg-text") : css("--pos-text");
      svg.append(s("line", { x1: x(Math.max(0, at(A.date) - 8)), x2: x(n - 1), y1: y(K.fail), y2: y(K.fail), stroke: col, "stroke-width": 1.5, "stroke-dasharray": "7 5" }));
      const ft = `${up ? "Failure" : "Top fails"} ${fmtNum(K.fail, 0)}`;
      if (narrow) label(ft, x(n - 1), [y(K.fail) + (up ? -6 : 16)], col, "cc-label", true);
      else svg.append(s("text", { x: x(n - 1) + 6, y: y(K.fail) + 4, class: "cc-label", fill: col }, ft));
      boxes.push({ x1: x(n - 1) + 4, x2: W, y1: y(K.fail) - 10, y2: y(K.fail) + 6 });
    }
    svg.append(s("path", { d: path(K.close), fill: "none", stroke: css("--ink"), "stroke-width": 2, "stroke-linejoin": "round" }));
    // the move since the turn: straight line from the bottom (or top) to today
    if (A) {
      const ia = at(A.date), tone = css(A.kind === "bottom" ? "--q-leading" : "--q-lagging"), txt = css(A.kind === "bottom" ? "--pos-text" : "--neg-text");
      if (ia >= 0) {
        svg.append(s("line", { x1: x(ia), y1: y(A.price), x2: x(n - 1), y2: y(K.close[n - 1]), stroke: tone, "stroke-width": 3, "stroke-linecap": "round" }));
        svg.append(s("circle", { cx: x(ia), cy: y(A.price), r: 6.5, fill: "none", stroke: css("--ink"), "stroke-width": 2 }));
        label(`${A.kind === "bottom" ? "Bottom" : "Top"} ${fmtNum(A.price, 0)} · ${fmtDate(A.date, { day: "numeric", month: "short" })}`, x(ia),
          A.kind === "bottom" ? [y(A.price) + 20] : [y(A.price) - 12], css("--ink"), "cc-label", true);
        const mx = (x(ia) + x(n - 1)) / 2, my = (y(A.price) + y(K.close[n - 1])) / 2;
        const pt = `${A.change_pct > 0 ? "+" : ""}${A.change_pct.toFixed(1)}% in ${A.sessions} session${A.sessions === 1 ? "" : "s"}`;
        label(pt, mx - pt.length * 3.2 - 10, [my, my - 16, my + 16], txt, "cc-label strong", true);
        if (K.warn) label(`⚠ ${K.warn}`, mx - K.warn.length * 3.2 - 14, [my + 18, my + 34, my - 34, my + 50], css("--neg-text"), "cc-label strong", true);
      }
    }
    // real tops and bottoms (Prediction Records)
    for (const w of K.swings || []) {
      const i = at(w.date); if (i < 0) continue;
      const top = w.kind === "Top";
      svg.append(s("circle", { cx: x(i), cy: y(w.price), r: 6, fill: "none", stroke: css("--ink"), "stroke-width": 1.8 }));
      if (!narrow) label(`${w.kind} ${fmtNum(w.price, 0)}`, x(i), top ? [y(w.price) - 12, y(w.price) - 26] : [y(w.price) + 20, y(w.price) + 34], css("--ink"), "cc-label", false);
    }
    // today
    svg.append(s("circle", { cx: x(n - 1), cy: y(K.close[n - 1]), r: 4.5, fill: css("--ink") }));
    label(fmtNum(K.close[n - 1], 0), x(n - 1) + 7 + 20, [y(K.close[n - 1]) - 6], css("--ink"), "cc-label strong", true);
    // markers (one per date); a label that would overlap another is dropped (hover shows it)
    const seen = new Set();
    for (const mk of K.marks) {
      const st = MARK_STYLE[mk.event], i = at(mk.date);
      if (!st || i < 0 || seen.has(mk.date)) continue;
      seen.add(mk.date);
      const [shape, v, name] = st, col = css(v), cx = x(i), cy = y(mk.price);
      if (shape === "up") svg.append(s("path", { d: `M${cx},${cy + 6} l-7,12 h14 z`, fill: col }));
      else if (shape === "down") svg.append(s("path", { d: `M${cx},${cy - 6} l-7,-12 h14 z`, fill: col }));
      else if (shape === "diamond") svg.append(s("path", { d: `M${cx},${cy - 7} l6,7 l-6,7 l-6,-7 z`, fill: col, stroke: css("--surface"), "stroke-width": 1.5 }));
      else if (shape === "x") svg.append(s("path", { d: `M${cx - 5},${cy - 5} l10,10 M${cx + 5},${cy - 5} l-10,10`, stroke: col, "stroke-width": 2.2 }));
      else svg.append(s("circle", { cx, cy, r: 5.5, fill: col, stroke: css("--surface"), "stroke-width": 2 }));
      if (!narrow) {
        const t = `${name} ${fmtDate(mk.date, { day: "numeric", month: "short" })}`;
        const ys = shape === "up" ? [cy + 32, cy - 12] : shape === "down" ? [cy - 22, cy + 22] : [cy - 11, cy + 18, cy - 26, cy + 32];
        label(t, cx, ys, col);
      }
    }
    // hover read-out
    const cross = s("line", { y1: m.t, y2: m.t + ih, stroke: css("--axis"), "stroke-width": 1, visibility: "hidden" });
    const hit = s("rect", { x: m.l, y: 0, width: iw, height: H, fill: "transparent", tabindex: 0 });
    svg.append(cross, hit);
    const show = (i) => {
      i = Math.max(0, Math.min(n - 1, i));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
      tip.replaceChildren(h("div", { class: "t-date" }, fmtDate(K.dates[i])),
        h("div", { class: "t-row" }, h("span", null, NAME), h("b", null, fmtNum(K.close[i], 0))),
        h("div", { class: "t-row" }, h("span", null, "Phase"), h("b", null, PHASE[K.phase[i]])),
        ...K.marks.filter((mk) => mk.date === K.dates[i]).map((mk) => h("div", { class: "t-row" }, h("span", null, "Signal"), h("b", null, (MARK_STYLE[mk.event] || [0, 0, mk.event])[2]))));
      tip.style.display = "block";
      const px = x(i);
      tip.style.left = `${Math.min(W - 170, Math.max(0, px + 12))}px`; tip.style.top = `${m.t}px`;
    };
    const idxAt = (ev) => { const r = svg.getBoundingClientRect(); return Math.round(((ev.clientX - r.left) * (W / r.width) - m.l) / iw * (n - 1)); };
    hit.addEventListener("pointermove", (ev) => show(idxAt(ev)));
    hit.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); tip.style.display = "none"; });
    plot.prepend(svg);
  }
  onResize(plot, draw);
  const sw = (v, t, dash) => h("span", null, h("i", { class: dash ? "dash" : "line", style: `background:${dash ? "transparent" : `var(${v})`};${dash ? `border-top:2px dashed var(${v})` : ""}` }), t);
  return h("div", { class: "cycle-chart" },
    h("div", { class: "cc-head" }, h("b", null, `${NAME}: the cycle on the chart`), h("span", { class: "muted" }, `${K.swings ? `${fmtDate(K.dates[0], { day: "numeric", month: "short", year: "numeric" })} to ${fmtDate(K.dates[K.dates.length - 1], { day: "numeric", month: "short", year: "numeric" })}` : `Last ${K.dates.length} sessions`} · shaded by phase`)),
    plot,
    h("div", { class: "legend cc-legend" },
      ["bottom", "up", "top", "down"].map((k) => h("span", null, h("i", { style: `background:var(${PH_VAR[k]});opacity:.35` }), PHASE[k])),
      sw("--ink", NAME), sw("--down", "50-day average", true),
      K.anchor ? sw(K.anchor.kind === "bottom" ? "--q-leading" : "--q-lagging", K.anchor.kind === "bottom" ? "Bottom → today" : "Top → today") : null,
      K.anchor ? sw(K.anchor.kind === "bottom" ? "--neg-text" : "--pos-text", K.anchor.kind === "bottom" ? "Failure line" : "Top fails above", true) : null,
      K.swings ? h("span", null, h("i", { style: "background:transparent;border:1.8px solid var(--ink)" }), "Real top / bottom (6%+ turn)") : null));
}

/* Choppy market / congestion tag next to the cycle heading (his 50 EMA rules; context only, changes no signal) */
function chopTag(C) {
  const st = C?.chop?.state;
  if (st === "chop") return h("span", { class: "chop-tag", title: "Price stuck around a flat or zig-zagging 50 EMA: cycle signals can whipsaw" }, "✱ Choppy market");
  if (st === "congestion") return h("span", { class: "chop-tag cong", title: "Price hugging the 50 EMA: a break out of this zone could be a real move" }, "◆ Congestion · watch for break");
  return null;
}
function chopNote(C, NAME) {
  const X = C?.chop, st = X?.state;
  const sg = (v) => `${v > 0 ? "+" : ""}${Number(v).toFixed(1)}%`;
  const zone = () => `${fmtNum(X.zone_lo)}–${fmtNum(X.zone_hi)}`;
  if (st === "chop") {
    const flat = Math.abs(X.ema_move) < 2;
    const ema = flat ? `the 50 EMA is flat (${sg(X.ema_move)} in ${X.look} sessions)` : `the 50 EMA is zig-zagging (turned ${X.flips} times in ${X.look} sessions)`;
    const band = `${NAME} is stuck within ±${X.band}% of its 50 EMA (now ${sg(X.dev)}) without holding a bigger move`;
    const why = X.price_band === false ? `${ema[0].toUpperCase()}${ema.slice(1)} (${NAME} ${sg(X.dev)} from it)` : X.ema_flat === false ? band : `${band}, and ${ema}`;
    return h("span", { class: "chop-note" }, `${why}. Signals can whipsaw here: keep size small.`);
  }
  if (st === "congestion")
    return h("span", { class: "chop-note cong" }, `Within ±${X.cong_band}% of the 50 EMA for ${X.cong_days} sessions (closes ${zone()}). A close outside this zone could be a real breakout or breakdown.`);
  if (st === "break")
    return h("span", { class: "muted" }, `Broke ${X.dev > 0 ? "out above" : "down below"} the congestion zone ${zone()}: no choppy warning while it holds.`);
  return null;
}

function trackersBlock(T, NAME = "Nifty 500") {
  if (!T || !T.cycle) return null;
  const C = T.cycle, R = T.readings || {}, P = R.at_prior_low;
  const cmp = (label, now, then, fmt, better) => h("tr", null, h("td", { class: "l" }, label), h("td", null, fmt(now)), h("td", null, fmt(then)),
    h("td", { class: "l" }, isNum(now) && isNum(then) ? (better(now, then) ? h("span", { class: "pos" }, "better") : h("span", { class: "neg" }, "worse")) : "–"));
  const lowTable = P ? h("div", null,
    h("p", { class: "note", style: "margin:8px 0 4px" }, `Divergence check: today vs the earlier low on ${dshort(R.prior_low)}. Stage 2 needs a retest of that low with 3 of 4 readings better.`),
    h("div", { class: "table-scroll" }, h("table", { class: "static mini" },
      h("thead", null, h("tr", null, h("th", { class: "l" }, ""), h("th", null, "Now"), h("th", null, dshort(R.prior_low)), h("th", { class: "l" }, ""))),
      h("tbody", null,
        h("tr", null, h("td", { class: "l" }, NAME), h("td", null, fmtNum(R.n500, 0)), h("td", null, fmtNum(P.n500, 0)),
          h("td", { class: "l muted" }, R.n500 <= P.n500 * 1.01 ? "retest or lower low" : "above that low")),
        cmp("Internals gauge", R.gauge, P.gauge, (v) => (isNum(v) ? Math.round(v) : "–"), (a, b) => a >= b + 10),
        cmp("% above 50-day", R.p50, P.p50, (v) => (isNum(v) ? `${Math.round(v)}%` : "–"), (a, b) => a > b),
        cmp("New 52-week lows", R.new_lows, P.new_lows, (v) => fmtNum(v), (a, b) => a < b),
        cmp("RSI (equal weight)", R.rsi, P.rsi, (v) => (isNum(v) ? Math.round(v) : "–"), (a, b) => a > b))))) : null;
  const distNote = h("p", { class: "note" }, `Heavy-volume down days in the last 25 sessions: ${R.dist_days_25 ?? "–"} (5 is normal; 7+ near a high counts as distribution). New 52-week highs today: ${R.new_highs ?? "–"}.`);

  const prev = C.history?.[1]?.phase;
  // after a failed bottom, Seller exhaustion starts fresh: stages before the failure are history only
  const bottomStages = C.failed ? T.bottom.map((s) => (s.last_met && s.last_met < C.since ? { ...s, old: true } : s)) : T.bottom;
  const tracker = (side) => {
    const isBottom = side === "bottom";
    const stages = isBottom ? bottomStages : T.top;
    const mode = C.phase === side ? "live" : prev === side ? "done" : "rest";
    return { stages, mode, isBottom,
      title: isBottom ? "Seller exhaustion" : "Distribution",
      help: isBottom ? "Finds bottoms: extreme selling, then breadth holding up while price makes a lower low, then confirmation."
        : "Finds tops: a stretched rally, then breadth weakening while price holds near the high, then the breakdown.",
      rest: isBottom ? "Wakes at the next washout." : `Wakes when the up move weakens (2 of 4 fail ${C.weak_needed} days).` };
  };
  const compact = (t) => h("div", { class: `tcard tone-${t.isBottom ? "blue" : "amber"} ${t.mode}` },
    h("div", { class: "tcard-head" }, h("h3", null, t.title), trackerChip(t.stages, t.mode)),
    t.mode === "rest" ? h("p", { class: "note muted" }, t.rest) : null,
    stageDots(t.stages, t.mode));

  // hero: the continuation when one is live (or a failed bottom), else the live tracker opened up
  let hero, others;
  if (C.failed || C.phase === "up" || C.phase === "down") {
    hero = continuationHero(C, R, NAME);
    others = [compact(tracker("bottom")), compact(tracker("top"))];
  } else {
    const t = tracker(C.phase);
    let reached = 0, best = Infinity;
    t.stages.forEach((s, i) => { if (!s.old && isNum(s.sessions_ago) && s.sessions_ago <= 10 && s.sessions_ago <= best) { best = s.sessions_ago; reached = i + 1; } });
    hero = h("div", { class: `hero hero-tracker tone-${PH_TONE[C.phase]}` },
      h("div", { class: "tcard-head" }, h("h3", null, `${t.title} · live`), trackerChip(t.stages, "live")),
      h("p", { class: "note" }, t.help),
      stageDots(t.stages, "live", Math.max(0, reached - 1)),
      t.isBottom ? lowTable : distNote);
    const H = C.history || [];
    const j = H.findIndex((e) => e.phase === "up" || e.phase === "down");
    const lastCont = j >= 0 ? `Last: ${PHASE[H[j].phase]} from ${dshort(H[j].date)}${j > 0 ? ` to ${dshort(H[j - 1].date)} (${H[j - 1].event.toLowerCase()})` : ""}.` : "";
    others = [compact(tracker(C.phase === "bottom" ? "top" : "bottom")),
      h("div", { class: "tcard tone-green rest" },
        h("div", { class: "tcard-head" }, h("h3", null, "Trend continuation"), h("span", { class: "pill tone-rest" }, "Resting")),
        h("p", { class: "note muted" }, `${C.phase === "bottom" ? "Becomes Up continuation when seller exhaustion confirms a bottom." : "Becomes Down continuation when Distribution confirms a breakdown."} ${lastCont}`))];
  }
  return h("div", { class: "cycle-a" },
    h("div", { class: "cycle-head" },
      h("div", { class: "cycle-title" }, h("span", { class: "eyebrow" }, `Turning-point cycle · ${NAME}`), chopTag(C)),
      chopNote(C, NAME) || h("span", { class: "muted" }, "Next washout restarts the cycle")),
    phaseTrack(C),
    C.history?.length ? h("details", { class: "cycle-hist" },
      h("summary", null, `Cycle history · ${C.history.length} changes`),
      // grouped by the phase each change led into, in cycle order; newest first inside each group
      h("div", { class: "hist-groups" }, PH_ORDER.map((ph) => {
        const liveMark = h("div", { class: "hg-arrow", "aria-label": "Live phase" }, h("span", null, "LIVE"), h("span", { class: "tri", "aria-hidden": "true" }, "▼"));
        const rows = C.history.filter((e) => e.phase === ph).reverse(); // oldest first, latest last
        if (ph === "bottom" || ph === "top") {
          // Seller exhaustion / Distribution: same three stages and dates as the tracker cards below
          const t = tracker(ph);
          const when = (s) => stageWhen(s, t.mode);
          return h("div", { class: `hgroup tone-${PH_TONE[ph]}${C.phase === ph ? " live" : ""}` },
            C.phase === ph ? liveMark : null,
            h("div", { class: "hg-head" }, h("b", null, t.title), h("span", { class: "hg-n" }, rows.length ? `${rows.length}×` : "")),
            t.stages.map((s, k) => ({ s, k, d: (s.old ? s.last_met : (s.first_met || s.last_met)) || "9999" }))
              .sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.k - y.k)).map(({ s }) => s)   // time order, latest last
              .map((s) => h("div", { class: "hrow stage" },
              h("span", { class: "hr-ev" }, s.name), h("span", { class: "hr-date r" }, when(s)))),
            rows.length ? h("div", { class: "hg-entered" }, `Entered: ${rows.map((e) => fmtDate(e.date, { day: "numeric", month: "short" })).join(", ")}`) : null);
        }
        if (!rows.length) return null;
        return h("div", { class: `hgroup tone-${PH_TONE[ph]}${C.phase === ph ? " live" : ""}` },
          C.phase === ph ? liveMark : null,
          h("div", { class: "hg-head" }, h("b", null, PHASE[ph]), h("span", { class: "hg-n" }, `${rows.length}×`)),
          rows.map((e, k) => h("div", { class: `hrow${k === rows.length - 1 ? " latest" : ""}` },
            h("span", { class: "hr-date" }, fmtDate(e.date, { day: "numeric", month: "short", year: "2-digit" })),
            h("span", { class: "hr-ev" }, e.event))));
      }))) : null,
    cycleChart({ ...C.chart, warn: upWarning(C) }, NAME),
    hero,
    h("div", { class: "tcards" }, others));
}

/* Current turning-point stage, shown in the regime header; clicking it scrolls to the cycle */
function stageBox(T) {
  const C = T?.cycle;
  if (!C) return null;
  const n = PH_ORDER.indexOf(C.phase) + 1;
  let title = PHASE[C.phase], sub;
  if (C.failed) { title = "Exhaustion failed"; sub = `Downtrend continues · since ${dshort(C.since)}`; }
  else if (C.phase === "up" || C.phase === "down") {
    const side = C[C.phase];
    const status = C.phase === "up" ? "" : side.count >= 3 ? "" : " · losing steam";
    sub = `Since ${dshort(C.since)} · ${side.count} of 4 hold${status}`;
  } else {
    const stages = C.phase === "bottom" ? T.bottom : T.top;
    let reached = 0, best = Infinity;
    stages.forEach((s, i) => { if (isNum(s.sessions_ago) && s.sessions_ago <= 10 && s.sessions_ago <= best && !(C.failed && s.last_met < C.since)) { best = s.sessions_ago; reached = i + 1; } });
    sub = `Since ${dshort(C.since)} · ${reached ? `stage ${reached} of 3: ${stages[reached - 1].name}` : "watching"}`;
  }
  const tone = C.failed ? "red" : PH_TONE[C.phase];
  return h("button", { type: "button", class: `stage-box tone-${tone}`, title: "Go to the turning-point cycle",
      onclick: () => root.querySelector(".cycle-a")?.scrollIntoView({ behavior: "smooth", block: "start" }) },
    h("span", { class: "ph-n", "aria-hidden": "true" }, String(n)),
    h("span", { class: "sb-text" }, h("span", { class: "sb-k" }, "Current stage"), h("b", null, title), h("span", { class: "sb-sub" }, sub), warnTag(C)));
}

/* Market breadth at a glance (all NSE / Nifty 500 stocks), shown at the top of the regime panel.
   Each value is coloured by whether it supports buying, with a month-ago comparison. */
function breadthTiles(L) {
  if (!L) return null;
  const hasAD = isNum(L.advances);
  const arrow = (now, then, upGood = true) => {
    if (!isNum(now) || !isNum(then) || Math.abs(now - then) < 1e-9) return "";
    const up = now > then;
    return h("span", { class: up === upGood ? "pos" : "neg" }, up ? "▲ " : "▼ ");
  };
  const tile = (k, v, cls, d) => h("div", { class: "stat" }, h("div", { class: "k" }, k), h("div", { class: `v ${cls || ""}` }, v), d ? h("div", { class: "d" }, d) : null);
  const p50 = L.pct_above_50, p200 = L.pct_above_200;
  return h("div", { class: "stats regime-tiles" },
    tile("Advances / declines", hasAD ? `${fmtNum(L.advances)} / ${fmtNum(L.declines)}` : "–", hasAD ? (L.advances >= L.declines ? "pos" : "neg") : "",
      "All NSE stocks, latest session"),
    tile("A/D ratio, 10 days", hasAD ? fmtNum(L.ad_ratio_10, 2) : "–", hasAD ? (L.ad_ratio_10 >= 1 ? "pos" : "neg") : "",
      [arrow(L.ad_ratio_10, L.ad_ratio_10_20d_ago), isNum(L.ad_ratio_10_20d_ago) ? `${fmtNum(L.ad_ratio_10_20d_ago, 2)} a month ago` : "Below 1 = more decliners"]),
    tile("Above 50-day average", `${Math.round(p50)}%`, p50 >= 50 ? "pos" : p50 < 30 ? "neg" : "",
      [arrow(p50, L.pct_above_50_20d_ago), `${Math.round(L.pct_above_50_20d_ago)}% a month ago`]),
    tile("Above 200-day average", `${Math.round(p200)}%`, p200 >= 50 ? "pos" : p200 < 30 ? "neg" : "",
      [arrow(p200, L.pct_above_200_20d_ago), `${Math.round(L.pct_above_200_20d_ago)}% a month ago`]),
    tile("52-week highs / lows", `${fmtNum(L.new_highs)} / ${fmtNum(L.new_lows)}`, L.new_highs > L.new_lows ? "pos" : L.new_highs < L.new_lows ? "neg" : "",
      isNum(L.new_highs_20d_ago) ? `${fmtNum(L.new_highs_20d_ago)} / ${fmtNum(L.new_lows_20d_ago)} a month ago` : "Total Market stocks"));
}

function regimePanel(rgAll, L, breadthCharts) {
  const rg = (state.bench === "NIFTY50" && rgAll?.benchmarks?.NIFTY50) || rgAll;
  if (!rg || !rg.light) return null;
  const NAME = rg.name || "Nifty 500";
  const notes = [];
  if (rg.washout) notes.push(h("p", { class: "note" }, h("b", null, "Washout. "),
    `Only ${Math.round(rg.pct_above_50)}% of ${NAME} stocks are above their 50-day average (since ${fmtDate(rg.washout_since, { day: "numeric", month: "short" })}). `,
    `Washouts often come before a recovery. The signal to watch is a breadth thrust: the share jumping from under 20% to over 50% within 15 sessions.`,
    rg.last_thrust ? ` The last one was on ${fmtDate(rg.last_thrust)}.` : ""));
  if (rg.thrust_active) notes.push(h("p", { class: "note good" }, h("b", null, "Breadth thrust. "),
    `The share of stocks above their 50-day average jumped from under 20% to over 50% within 15 sessions (${fmtDate(rg.last_thrust, { day: "numeric", month: "short" })}). This often marks the start of a new advance, before the light turns green.`));
  const I = rg.internals;
  return h("div", { class: "panel regime" },
    h("div", { class: "regime-head" },
      h("div", { class: "regime-title" }, h("h2", null, `Market regime: ${NAME}`),
        h("p", { class: "sub" }, `For positional buying. ${rg.points} of ${rg.max_points} checks pass · ${rg.light} since ${fmtDate(rg.light_since, { day: "numeric", month: "short" })}`,
          rg.lifted ? h("span", { class: "pos" }, " · lifted from Red (bottom confirmed)") : rg.capped && rg.light_checks === "Green" ? h("span", { class: "neg" }, " · held back from Green (breakdown)") : null)),
      stageBox(rg.turning),
      lightChip(rg.light, true)),
    h("p", { class: "guidance" }, rg.guidance),
    breadthTiles(L),
    breadthCharts || null,
    trackersBlock(rg.turning, NAME),
    fold("checks", `Why the light is ${rg.light}: ${rg.points} of ${rg.max_points} checks pass`,
      rg.note ? h("p", { class: rg.lifted ? "note good" : "note" }, h("b", null, `${rg.note_title || "Lifted by seller exhaustion."} `), rg.note) : null,
      h("ul", { class: "checks" }, rg.checks.map((c) => h("li", { class: c.ok ? "ok" : "no" },
        h("span", { class: "mark", "aria-hidden": "true" }, c.ok ? "✓" : "✕"), h("span", { class: "sr" }, c.ok ? "Yes: " : "No: "), c.label))),
      notes,
      h("div", { class: "chart light-strip" },
        h("p", null, `The light over the last ${rg.history.dates.length} sessions (5-session average of the checks with a buffer, so one or two mixed days don't flip it)`),
        regimeStrip(rg.history),
        h("div", { class: "legend" }, ["Green", "Amber", "Red"].map((l) => h("span", null, h("i", { style: `background:var(${LVAR[l]})` }), l))))),
    I && isNum(I.value) ? fold("internals", ["Market internals gauge: ", h("b", { class: sign(I.value) }, `${I.value > 0 ? "+" : ""}${Math.round(I.value)}`),
      isNum(I.value_10d_ago) ? ` (${I.value_10d_ago > 0 ? "+" : ""}${Math.round(I.value_10d_ago)} ten sessions ago)` : ""], internalsBlock(rg)) : null,
    h("p", { class: "note" }, NAME === "Nifty 500" ? "" : "Nifty 50 version: breadth, highs/lows and advances/declines come from its 50 stocks, so readings move faster than for Nifty 500. Stock picks and their sizing still use the Nifty 500 light. "));
}

// ------------------------------------------------------------------ views
async function viewOverview(app) {
  const [sec, br, st, rg, ld] = await Promise.all([load("sectors"), load("breadth"), load("stocks"), load("regime"), load("leaders")]);
  const B = sec.benchmarks[state.bench];
  const keys = sec.groups[state.group];
  const rows = keys.map((k) => ({ key: k, ...B.rows[k] })).sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const L = br.latest;

  const pick = (k) => { state.sel = state.sel === k ? null : k; route(); };

  // market sentence
  const pctMove = B.return_1m;
  const lede = h("p", { class: "lede" },
    `${B.name} closed at `, h("b", null, fmtNum(B.close, 2)), `, ${pctMove >= 0 ? "up" : "down"} `,
    h("b", null, `${Math.abs(pctMove).toFixed(1)}%`), " over the past month. ",
    isNum(L.pct_above_50) ? [h("b", null, `${Math.round(L.pct_above_50)}%`),
      ` of Nifty 500 stocks are above their 50-day average, ${L.pct_above_50 < L.pct_above_50_20d_ago ? "down" : "up"} from ${Math.round(L.pct_above_50_20d_ago)}% a month ago. `] : null,
    rows[0] ? [`${sec.names[rows[0].key]} leads the ${state.group.toLowerCase()} ranking.`] : null);

  // ranking table
  const table = h("table", null,
    h("thead", null, h("tr", null,
      h("th", { class: "l" }, "#"), h("th", { class: "l" }, "Index"), h("th", { class: "l" }, "Score"),
      h("th", { title: "Rank change vs a week ago" }, "Week"), h("th", null, "Excess 1M"),
      h("th", { class: "l", title: "Quadrant, with a Caution chip below it when one applies: Stretched = a leader likely to pause, Oversold = a laggard that may bounce (about 2 weeks)" }, "Quadrant"),
      h("th", null, "Excess 3M"), h("th", null, "Breadth"))),
    h("tbody", null, rows.map((r) => {
      const moved = isNum(r.rank_1w_ago) && isNum(r.rank) ? r.rank_1w_ago - r.rank : null;
      return h("tr", { class: state.sel === r.key ? "sel" : null, tabindex: 0,
        onclick: () => { location.hash = `#trend/${r.key}`; },
        onkeydown: (e) => { if (e.key === "Enter") location.hash = `#trend/${r.key}`; },
        onmouseenter: () => highlight(r.key), onmouseleave: () => highlight(null) },
        h("td", { class: "l muted" }, r.rank ?? "–"),
        h("td", { class: "l name" }, sec.names[r.key]),
        h("td", { class: "l" }, meter(r.score)),
        h("td", { class: moved > 0 ? "pos" : moved < 0 ? "neg" : "muted" },
          moved == null ? "–" : moved === 0 ? "–" : `${moved > 0 ? "+" : "−"}${Math.abs(moved)}`),
        h("td", { class: sign(r.excess_1m) }, fmtPct(r.excess_1m)),
        h("td", { class: "l" }, quadChip(r.quadrant), r.caution ? h("div", { class: "caution-under" }, cautionChip(r.caution)) : null),
        h("td", { class: sign(r.excess_3m) }, fmtPct(r.excess_3m)),
        h("td", null, isNum(r.breadth_50) ? `${Math.round(r.breadth_50)}%` : "–"));
    })));

  const rrg = rrgChart(keys, B.tails, sec.names, pick);
  function highlight(k) {
    const active = k || state.sel;
    rrg.querySelectorAll("g[role=button]").forEach((g) => {
      const name = g.getAttribute("aria-label").split(":")[0];
      g.classList.toggle("dim", Boolean(active) && name !== sec.names[active]);
    });
    rrg.querySelectorAll("g[data-key]").forEach((g) => {
      g.classList.toggle("dim", Boolean(active) && g.dataset.key !== active);
    });
  }

  const main = h("div", { class: "grid-main" },
    h("div", { class: "panel" },
      h("h2", null, "Relative rotation"),
      h("p", { class: "sub" }, `Weekly, vs ${B.name}. Each dot is a sector now; its short line is last week's move. Sectors usually rotate clockwise: Improving, Leading, Weakening, Lagging. Tap a dot to see its path over the last 4 weeks.`),
      h("div", { class: "filters rotation-filters" },
        groupSeg()),
      rrg,
      h("div", { class: "legend" }, QUAD.map((q) => h("span", null, h("i", { style: `background:var(${QVAR[q]})` }), q)))),
    h("div", { class: "panel" },
      h("h2", null, `${state.group} ranking`),
      h("p", { class: "sub" }, "Score 0–100 from relative strength trend and momentum, excess return, price trend and breadth. Caution: ",
        cautionChip({ kind: "stretched", label: "Stretched" }), " a leader likely to pause; ", cautionChip({ kind: "oversold", label: "Oversold" }),
        " a laggard that may bounce (hover for the reason). Tap a row for detail."),
      h("div", { class: "table-scroll" }, table)));

  // breadth charts: shown at the top, inside the regime panel under the breadth tiles
  const S2 = br.series, D = br.dates;
  const hasAD = Array.isArray(S2.ad_line);
  const breadth = h("div", { class: "regime-breadth" },
      h("p", { class: "sub" }, `Market breadth, last ${D.length} sessions to ${fmtDate(L.date)}`),
      h("div", { class: "charts" },
        (() => {
          const k = state.bench === "NIFTY50" && S2.nifty50 ? "nifty50" : "nifty500";
          const nm = k === "nifty50" ? "Nifty 50" : "Nifty 500";
          const ma = S2[`${k}_sma50`];
          return chartCard(nm, `Daily close${ma ? ", with its 50-day average (red dotted)" : ""}`,
            timeChart({ dates: D, series: [{ name: nm, values: S2[k], color: css("--ink-2") },
              ...(ma ? [{ name: "50-day average", values: ma, color: css("--down"), width: 1.6, dash: "2 4" }] : [])], fmt: (v) => fmtNum(v, 2) }),
            ma ? lineLegend([[nm, css("--ink-2")], ["50-day average", css("--down")]]) : null);
        })(),
        hasAD ? chartCard("Advance–decline line", "Running total of advances minus declines, all NSE stocks, with its 50-day average. Above the average = breadth improving, below = deteriorating. A falling line while the index holds up is a warning sign.",
          timeChart({ dates: D, series: [{ name: "A/D line", values: S2.ad_line, color: css("--s1") },
            ...(S2.ad_mean50 ? [{ name: "50-day average", values: S2.ad_mean50, color: css("--down"), width: 1.5 }] : [])], fmt: (v) => fmtNum(v) }),
          S2.ad_mean50 ? lineLegend([["A/D line", css("--s1")], ["50-day average", css("--down")]]) : null) : null),
      fold("breadth-more", "More breadth charts: stocks above their averages, net advances, 52-week highs and lows",
        h("div", { class: "charts" },
        chartCard("Stocks above their averages", "Share of Nifty 500 stocks above their 50-day and 200-day averages",
          timeChart({ dates: D, domain: [0, 100], tickFmt: (v) => `${v}%`, fmt: (v) => (isNum(v) ? `${v.toFixed(0)}%` : "–"),
            series: [{ name: "Above 50-day", values: S2.pct_above_50, color: css("--s1") }, { name: "Above 200-day", values: S2.pct_above_200, color: css("--s2") }] }),
          lineLegend([["Above 50-day", css("--s1")], ["Above 200-day", css("--s2")]])),
        hasAD ? chartCard("Net advances", "Advances minus declines each session",
          timeChart({ dates: D, bars: true, series: [{ name: "Net advances", values: S2.net }],
            tipRows: (i) => [["Advances", fmtNum(S2.advances[i])], ["Declines", fmtNum(S2.declines[i])], ["Net", fmtNum(S2.net[i])]] })) : null,
        chartCard("52-week highs and lows", "Total Market stocks closing at a 52-week high or low",
          timeChart({ dates: D, series: [{ name: "New highs", values: S2.new_highs, color: css("--s3") }, { name: "New lows", values: S2.new_lows, color: css("--s2") }] }),
          lineLegend([["New highs", css("--s3")], ["New lows", css("--s2")]])))));

  // focus sectors with picks
  const focus = (st.focus[state.bench] || {})[state.group] || [];
  const focusSec = h("section", null,
    h("div", { class: "section-head" },
      h("h2", null, "Where to look"),
      h("p", null, "Leading or Improving sectors plus the top 5, with their strongest stocks")),
    focus.length ? h("div", { class: "focus" }, focus.map((f) => h("a", { class: "card", href: `#trend/${f.key}` },
      h("h3", null, sec.names[f.key], quadChip(B.rows[f.key].quadrant)),
      h("div", { class: "why" }, `${f.reason}, score ${Math.round(B.rows[f.key].score)}`),
      f.picks.length ? h("ol", null, f.picks.map((sym) => h("li", null, `${sym} `,
        h("span", null, Math.round(st.stocks[sym].score)), st.stocks[sym].fno ? h("span", { class: "flag fno" }, "F&O") : null)))
        : h("p", { class: "empty" }, "No stock passes the filters right now.")))) : h("p", { class: "empty" }, "No focus sectors today."));

  app.replaceChildren(filtersRow(null, { noGroup: true }), asOf(sec), lede, regimePanel(rg, L, breadth), main, rotationSection(ld, sec), focusSec);
  if (state.sel) highlight(null);
}

async function viewSector(app, key) {
  const [sec, hist, st] = await Promise.all([load("sectors"), load("sector_history"), load("stocks")]);
  const B = sec.benchmarks[state.bench];
  const r = B.rows[key];
  if (!r) { app.replaceChildren(h("p", { class: "empty" }, "That index is not tracked."), h("a", { class: "back", href: "#trend" }, "Back to overview")); return; }
  const group = sec.groups.Sectoral.includes(key) ? "Sectoral" : "Thematic";
  const D = hist.dates;
  const val = sec.valuations[key] || {};

  const head = h("div", null,
    h("a", { class: "back", href: "#trend" }, "Back to overview"),
    h("div", { class: "sector-title" }, h("h1", null, `Nifty ${sec.names[key]}`), quadChip(r.quadrant),
      h("span", { class: "muted" }, `${group} rank ${r.rank ?? "–"} of ${sec.groups[group].length} vs ${B.name}`)));

  const stats = h("div", { class: "stats" },
    stat("Score", isNum(r.score) ? Math.round(r.score) : "–", isNum(r.score_1w_ago) ? `${Math.round(r.score_1w_ago)} a week ago` : null),
    stat("Excess return 1M / 3M", `${fmtPct(r.excess_1m)} / ${fmtPct(r.excess_3m)}`, `vs ${B.name}`),
    stat("Return 1M / 3M", `${fmtPct(r.return_1m)} / ${fmtPct(r.return_3m)}`, `RSI ${isNum(r.rsi14) ? r.rsi14.toFixed(0) : "–"}`),
    stat("From 52-week high", fmtPct(r.pct_from_52w_high), `Above 50 / 200-day: ${r.above_50 ? "yes" : "no"} / ${r.above_200 ? "yes" : "no"}`),
    stat("Breadth", isNum(r.breadth_50) ? `${Math.round(r.breadth_50)}%` : "–", isNum(val.pe) ? `P/E ${val.pe.toFixed(1)}, P/B ${isNum(val.pb) ? val.pb.toFixed(1) : "–"}` : "Stocks above 50-day average"));

  const comps = r.components || {};
  const compNames = { rs_trend: "RS trend", rs_momentum: "RS momentum", excess_return: "Excess return", trend: "Price trend", breadth: "Breadth" };
  const compTable = h("table", null, h("tbody", null, Object.entries(compNames).map(([k, label]) =>
    h("tr", { style: "cursor:default" }, h("td", { class: "l" }, label), h("td", { class: "muted" }, `${Math.round((sec.weights[k] || 0) * 100)}% weight`), h("td", { class: "l" }, meter(comps[k]))))));

  const price = hist.prices.close[key], s50 = hist.prices.sma50[key], s200 = hist.prices.sma200[key];
  const rs = hist.benchmarks[state.bench].rs[key];
  const scoreH = hist.benchmarks[state.bench].score[key];
  const charts = h("div", { class: "charts" },
    chartCard("Price", "Index close with 50-day and 200-day averages",
      timeChart({ dates: D, fmt: (v) => fmtNum(v, 2), series: [
        { name: "Close", values: price, color: css("--ink-2") },
        { name: "50-day", values: s50, color: css("--s1") },
        { name: "200-day", values: s200, color: css("--s2") }] }),
      lineLegend([["Close", css("--ink-2")], ["50-day", css("--s1")], ["200-day", css("--s2")]])),
    chartCard(`Relative strength vs ${B.name}`, "Rising line = outperforming. Rebased to 100 a year ago.",
      timeChart({ dates: D, fmt: (v) => fmtNum(v, 1), series: [{ name: "RS", values: rs, color: css("--s1") }] })),
    chartCard("Strength score", "Daily score, 0–100",
      timeChart({ dates: D, domain: [0, 100], fmt: (v) => fmtNum(v, 0), series: [{ name: "Score", values: scoreH, color: css("--s1") }] })),
    chartCard("Breadth", "Share of the index's stocks above their 50-day average",
      timeChart({ dates: D, domain: [0, 100], tickFmt: (v) => `${v}%`, fmt: (v) => (isNum(v) ? `${v.toFixed(0)}%` : "–"),
        series: [{ name: "Above 50-day", values: hist.breadth50[key], color: css("--s3") }] })));

  app.replaceChildren(head, stats,
    h("div", { class: "grid-main" },
      h("div", { class: "panel" }, h("h2", null, "Charts"), h("p", { class: "sub" }, "Last 12 months"), charts),
      h("div", { class: "panel" }, h("h2", null, "Score breakdown"), h("p", { class: "sub" }, "Ranked parts compare this index with the others on its tab."), compTable)),
    membersSection(key, sec, st));
}

function membersSection(key, sec, st) {
  const holder = h("section", null);
  const render = () => {
    let syms = (st.members[key] || []).slice();
    if (state.fnoOnly) syms = syms.filter((x) => st.stocks[x].fno);
    const vs = st.vs_sector[key] || {};
    const cols = [
      ["score", "Score", (x) => meter(x.score)],
      ["rs_rating", "RS rating", (x) => fmtNum(x.rs_rating)],
      ["return_1m", "1M", (x) => fmtPct(x.return_1m), sign],
      ["return_3m", "3M", (x) => fmtPct(x.return_3m), sign],
      ["vs3", "vs index 3M", (x) => fmtPct(x.vs3), sign],
      ["pct_from_52w_high", "From high", (x) => fmtPct(x.pct_from_52w_high)],
      ["rsi14", "RSI", (x) => fmtNum(x.rsi14)],
      ["mcap_cr", "M-cap ₹cr", (x) => fmtNum(x.mcap_cr)],
    ];
    const rows = syms.map((x) => ({ sym: x, ...st.stocks[x], vs3: vs[x]?.excess_3m, via: vs[x]?.via }));
    sortRows(rows, state.memberSort);
    holder.replaceChildren(
      h("div", { class: "section-head" }, h("h2", null, "Stocks in this index"),
        h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: state.fnoOnly || null,
          onchange: (e) => { state.fnoOnly = e.target.checked; store("ss-fno", state.fnoOnly ? "1" : "0"); render(); } }), "F&O stocks only")),
      h("div", { class: "panel" },
        h("p", { class: "sub" }, Object.prototype.hasOwnProperty.call(st.industry_peers, key)
          ? `Official constituents plus other Nifty Total Market stocks in the ${st.industry_peers[key]} industry (marked "peer").`
          : "Official index constituents."),
        rows.length ? h("div", { class: "table-scroll" }, stockTable(rows, cols, state.memberSort, render, true)) : h("p", { class: "empty" }, "No stocks match.")));
  };
  render();
  return holder;
}

function sortRows(rows, sort) {
  rows.sort((a, b) => {
    const va = a[sort.key], vb = b[sort.key];
    if (!isNum(va) && !isNum(vb)) return 0;
    if (!isNum(va)) return 1;
    if (!isNum(vb)) return -1;
    return (va - vb) * sort.dir;
  });
}

function stockTable(rows, cols, sort, rerender, showVia, leadCols = []) {
  const th = (key, label) => h("th", { "aria-sort": sort.key === key ? (sort.dir < 0 ? "descending" : "ascending") : null },
    h("button", { type: "button", onclick: () => { if (sort.key === key) sort.dir *= -1; else { sort.key = key; sort.dir = -1; } rerender(); } }, label));
  return h("table", null,
    h("thead", null, h("tr", null, leadCols.map(([, label]) => h("th", { class: "l" }, label)),
      h("th", { class: "l" }, "Stock"), cols.map(([k, label]) => th(k, label)), h("th", { class: "l" }, "Flags"))),
    h("tbody", null, rows.map((x) => h("tr", { style: "cursor:default" },
      leadCols.map(([, , fn]) => h("td", { class: "l" }, fn(x))),
      h("td", { class: "l name" }, h("a", { class: "sym", href: `#stock/${encodeURIComponent(x.sym)}`, title: "Open its results and filings" }, x.sym), chartLink(x.sym), h("small", null, x.company || x.industry || "")),
      cols.map(([k, , fn, cls]) => h("td", { class: cls ? cls(x[k]) : null }, fn(x))),
      h("td", { class: "l" },
        (x.flags || []).filter((f) => f !== "F&O" && !isResultsFlag(f)).map((f) => h("span", { class: "flag" }, f)),
        resultsFlag(x.results_date ? { date: x.results_date, days: x.results_days } : null),
        x.fno ? h("span", { class: "flag fno" }, "F&O") : null,
        showVia && x.via === "industry" ? h("span", { class: "flag" }, "peer") : null)))));
}
const STATUS_HELP = {
  "Emerging": "Fell less than the market and is leading off the low, but was not a top-5 sector at the peak: a candidate new leader.",
  "Steady leader": "A top-5 sector at the market's peak that is still holding up: leadership intact.",
  "Old leader, bouncing": "A top-5 sector at the peak that fell more than the market but is outperforming since the low.",
  "Fading leader": "A top-5 sector at the peak that fell more than the market and is not recovering: likely to lag the next rally.",
};
function statusChip(st) {
  if (!st) return h("span", { class: "muted" }, "–");
  const cls = { "Emerging": "em", "Steady leader": "sl", "Old leader, bouncing": "ob", "Fading leader": "fd" }[st];
  return h("span", { class: `status ${cls}`, title: STATUS_HELP[st] }, st);
}
function declineSentence(dc) {
  if (!dc) return "";
  const pk = fmtDate(dc.peak, { day: "numeric", month: "short", year: "numeric" }), lw = fmtDate(dc.low, { day: "numeric", month: "short", year: "numeric" });
  return dc.in_correction
    ? `Nifty 500 fell ${Math.abs(dc.fall).toFixed(1)}% from its 6-month high on ${pk} to its low on ${lw}, and is ${dc.bounce.toFixed(1)}% above that low.`
    : `Nifty 500 is within 7% of its 6-month high (${pk}), so there is no correction under way; the figures cover its latest pullback (low ${lw}, ${dc.fall.toFixed(1)}%).`;
}
function rotationSection(ld, sec) {
  if (!ld) return null;
  const dc = ld.decline;
  const keys = sec.groups[state.group];
  const rows = keys.map((k) => ({ key: k, ...ld.sectors[k] })).sort((a, b) => (a.nl_rank ?? 99) - (b.nl_rank ?? 99));
  return h("section", null,
    h("div", { class: "section-head" }, h("h2", null, "Rotation watch"),
      h("p", null, "Who is taking over leadership in this correction, vs Nifty 500")),
    h("div", { class: "panel" },
      h("p", { class: "sub" }, declineSentence(dc), " Sectors are ranked on how little they fell, how they have done since the low, and how close their relative strength is to its 52-week high.",
        dc.off_low_valid ? "" : " The low is under 5 sessions old, so performance since the low is not counted yet."),
      h("div", { class: "table-scroll" }, h("table", { class: "static" },
        h("thead", null, h("tr", null, h("th", { class: "l" }, "#"), h("th", { class: "l" }, "Index"), h("th", { class: "l" }, "Status"),
          h("th", { title: "Index return from the market's peak to its low, minus Nifty 500's. Positive = fell less." }, "Fall vs market"),
          h("th", { title: "Return since the market's low, minus Nifty 500's" }, "Since low vs market"),
          h("th", { title: "Relative-strength line vs its own 52-week high; 0% = at the high" }, "RS line vs high"),
          h("th", { title: "Strength-score rank at the market's peak, and now" }, "Rank: peak → now"),
          h("th", { class: "l" }, "Quadrant"),
          h("th", { class: "l", title: "Short-term (about 2 weeks) warning: Stretched leaders tend to pause, Oversold laggards may bounce" }, "Caution"))),
        h("tbody", null, rows.map((r) => h("tr", { tabindex: 0, onclick: () => { location.hash = `#trend/${r.key}`; } },
          h("td", { class: "l muted" }, fmtNum(r.nl_rank)),
          h("td", { class: "l name" }, sec.names[r.key]),
          h("td", { class: "l" }, statusChip(r.status)),
          h("td", { class: sign(r.held_up_pct) }, fmtPct(r.held_up_pct)),
          h("td", { class: dc.off_low_valid ? sign(r.since_low_pct) : "muted" }, dc.off_low_valid ? fmtPct(r.since_low_pct) : "–"),
          h("td", null, fmtPct(r.rs_vs_high)),
          h("td", null, `${fmtNum(r.rank_at_peak)} → ${fmtNum(r.rank_now)}`),
          h("td", { class: "l" }, quadChip(r.quadrant)),
          h("td", { class: "l" }, cautionChip(r.caution, true))))))),
      h("div", { class: "legend status-legend" }, Object.keys(STATUS_HELP).map((k) => h("span", null, statusChip(k), " ", STATUS_HELP[k])),
        h("span", null, cautionChip({ kind: "stretched", label: "Stretched" }), " ", CAUTION_HELP.stretched),
        h("span", null, cautionChip({ kind: "oversold", label: "Oversold" }), " ", CAUTION_HELP.oversold)),
      h("p", { class: "note" }, "Few corrections have been tested so far, so treat the statuses as leads, not rules. Caution was tested on two years of data (Oct 2024 – Nov 2026): over the next 10 sessions, Stretched leaders averaged −0.5% and Oversold laggards +1.4%, both with dips of about 2.5% on the way.")));
}

function toast(text, kind) {
  let el = root.getElementById("toast");
  if (!el) { el = h("div", { id: "toast", role: "status" }); root.append(el); }
  el.className = kind || "";
  el.textContent = text;
  el.style.display = text ? "block" : "none";
}
// Special sessions (e.g. Diwali Muhurat trading, which can be on a weekend): keep in step with
// SPECIAL_SESSIONS in collector/config.py. Times are open/close as HHMM; Run scan works 15 min either side.
const SPECIAL_SESSIONS = { "2026-11-08": { name: "Muhurat trading", open: 1420, close: 1530 } };
function scanButton() {
  const btn = h("button", { class: "theme-btn scan-btn", type: "button", title: "Refresh with live NSE prices (market hours)" }, "Run scan");
  btn.addEventListener("click", async () => {
    const ist = new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60000);
    const hm = ist.getHours() * 100 + ist.getMinutes(), day = ist.getDay();
    const key = `${ist.getFullYear()}-${String(ist.getMonth() + 1).padStart(2, "0")}-${String(ist.getDate()).padStart(2, "0")}`;
    const sp = SPECIAL_SESSIONS[key];
    const mins = (x) => Math.floor(x / 100) * 60 + (x % 100);
    const open = sp ? mins(sp.open) - 15 : mins(915), close = sp ? mins(sp.close) + 15 : mins(1545), m = mins(hm);
    if ((!sp && (day === 0 || day === 6)) || m < open || m > close) {
      toast(sp ? `Today is ${sp.name}: Run scan works from ${Math.floor(open / 60)}:${String(open % 60).padStart(2, "0")} to ${Math.floor(close / 60)}:${String(close % 60).padStart(2, "0")}.`
        : "The market is closed. The site shows the end-of-day data from the evening update; Run scan works from 9:15 to 15:45 on market days.", "info");
      setTimeout(() => toast(""), 9000);
      return;
    }
    btn.disabled = true;
    toast("Starting the scan with live prices…");
    try {
      const before = (await sb.from("docs").select("updated_at").eq("key", "ss_sectors").maybeSingle()).data?.updated_at;
      const { data, error } = await sb.from("scan_requests").insert({ kind: "sector" }).select("status").single();
      if (error) throw new Error(/check constraint|kind/i.test(error.message) ? "the database is not set up for this button yet (run 006_sector_scan_button.sql)" : error.message);
      if (data.status === "skipped") toast("A scan started less than 3 minutes ago; its results will appear shortly.");
      else toast("Scan started. It takes about 3–4 minutes; the page refreshes by itself.");
      clearInterval(scanTimer);
      const t0 = Date.now();
      scanTimer = setInterval(async () => {
        const now = (await sb.from("docs").select("updated_at").eq("key", "ss_sectors").maybeSingle()).data?.updated_at;
        if (now && now !== before) {
          clearInterval(scanTimer); btn.disabled = false;
          Object.keys(cache).forEach((k) => delete cache[k]);
          await route();
          toast("Updated with live prices. These numbers are provisional until the evening update.", "ok");
          setTimeout(() => toast(""), 8000);
        } else if (Date.now() - t0 > 8 * 60000) {
          clearInterval(scanTimer); btn.disabled = false;
          toast("No new data after 8 minutes. Try again later.", "info");
        }
      }, 20000);
    } catch (e) { btn.disabled = false; toast(`Could not start the scan: ${e.message}`, "info"); }
  });
  return btn;
}

// ------------------------------------------------------------------ My Trades (cash market; table cash_trades)
const COST_PCT = 0.25;              // default delivery costs when no charges are entered
const RULES = {
  stop_target: "Only when my stop is hit (target and 50-day are just warnings)",
  manual: "Never: I close it myself",
};
const inr = (v) => (isNum(v) ? `${v < 0 ? "−" : ""}₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "–");
const todayISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/* An update the database refused (window over) comes back with no rows changed. */
const lockedMsg = (ex) => /no rows/i.test(ex.message) ? "this trade is now locked (the 7:40 pm check has run). Reload the page." : ex.message;
async function tradesQuery(fn) {
  const { data, error } = await fn(sb.from("cash_trades"));
  if (error) throw new Error(/relation .* does not exist|cash_trades/i.test(error.message)
    ? "the cash_trades table is not set up yet (run supabase/003_cash_trades.sql in Supabase)" : error.message);
  return data;
}
/* A trade closed by hand can be fixed (edited or re-opened) until the next weekday 19:40 IST
   check; trades closed by the evening job, or older ones, stay locked. Same rule in the
   database (fno-desk supabase/011_fix_closed_trades.sql, trade_fix_until). */
function fixUntil(t) {
  if (t.status !== "closed" || !t.closed_at) return null;
  const IST = 5.5 * 3600e3, c = new Date(Date.parse(t.closed_at) + IST);   // IST clock in UTC fields
  for (let i = 0; i < 5; i++) {
    const d = new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth(), c.getUTCDate() + i, 19, 40));
    if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && d > c) return new Date(d.getTime() - IST);
  }
  return null;
}
const canFix = (t) => { const u = fixUntil(t); return !!u && Date.now() < u.getTime(); };
const fixLabel = (t) => {
  const u = fixUntil(t), sameDay = u && u.toDateString() === new Date().toDateString();
  return u ? `until ${sameDay ? "" : `${u.toLocaleDateString("en-IN", { weekday: "short" })} `}7:40 pm` : "";
};

function netOf(t, exit) {
  const qty = +t.qty, entry = +t.entry;
  const cost = isNum(t.charges) ? t.charges : entry * qty * COST_PCT / 100;
  const net = (exit - entry) * qty - cost;
  return { pnl_inr: +net.toFixed(2), net_pct: +((net / (entry * qty)) * 100).toFixed(3) };
}

/* "I took this trade" anywhere on the site: opens My Trades with the form filled in. */
function takeTrade(prefill) { state.pendingTrade = prefill; if (location.hash === "#trades") route(); else location.hash = "#trades"; }

function tradeDialog(prefill, onSaved) {
  if (prefill && prefill.id && prefill.status === "closed" && !canFix(prefill)) return;   // closed trades lock after the 7:40 pm check
  const dlg = root.getElementById("dlg");
  const t = { entry_date: todayISO(), ...prefill };
  const isClosed = !!(t.id && t.status === "closed");
  if (!RULES[t.exit_rule]) t.exit_rule = "stop_target";   // older trades used "system"
  const field = (label, name, attrs = {}, wide = false) =>
    h("label", { class: wide ? "wide" : null }, label, h("input", { name, value: t[name] ?? "", ...attrs }));
  const err = h("p", { class: "err", role: "alert" });
  const warn = h("p", { class: "warn-box", role: "status", hidden: true });
  const checkResults = async (sym) => {
    const st = await load("stocks").catch(() => null);
    const r = st?.results?.[String(sym || "").trim().toUpperCase()];
    if (r && r.days >= 0 && r.days <= 7) {
      warn.textContent = `${String(sym).toUpperCase()} announces quarterly results ${r.days === 0 ? "today" : `on ${fmtDate(r.date)} (in ${r.days} day${r.days > 1 ? "s" : ""})`}. The price can gap through your stop on the news; consider waiting or a smaller position.`;
      warn.hidden = false;
    } else warn.hidden = true;
  };
  const form = h("form", { method: "dialog" },
    h("h2", null, t.id ? `Edit ${t.symbol}` : t.symbol ? `I took this trade: ${t.symbol}` : "Add a trade"),
    warn,
    h("p", { class: "note" }, `Cash-market buy (delivery). P&L = (exit − buy) × quantity − charges; if you leave charges empty, ${COST_PCT}% of the buy value is deducted.`),
    h("div", { class: "form-grid" },
      field("Symbol (NSE)", "symbol", { required: true, autocapitalize: "characters" }),
      field("Buy date", "entry_date", { type: "date", required: true }),
      field("Buy price", "entry", { type: "number", step: "any", min: "0", required: true }),
      field("Quantity", "qty", { type: "number", step: "1", min: "1", required: true }),
      field("Stop", "stop", { type: "number", step: "any", min: "0" }),
      field("Target (optional)", "target", { type: "number", step: "any", min: "0" }),
      h("label", { class: "wide" }, "Exit rule", h("select", { name: "exit_rule" },
        Object.entries(RULES).map(([k, l]) => h("option", { value: k, selected: t.exit_rule === k || null }, l)))),
      field("Setup", "setup", { placeholder: "e.g. Breakout, Pullback" }),
      field("Charges ₹ (optional)", "charges", { type: "number", step: "any", min: "0" }),
      h("label", { class: "wide" }, "Notes", h("textarea", { name: "notes" }, t.notes || "")),
      ...(isClosed ? [
        field("Sell price", "exit", { type: "number", step: "any", min: "0", required: true }),
        field("Sell date", "exit_date", { type: "date", required: true }),
        field("Reason", "exit_reason", {}, true)] : [])),
    isClosed ? h("p", { class: "note" }, `This trade is closed. You can fix it ${fixLabel(t)}; after that it is locked.`) : null,
    err,
    h("div", { class: "btn-row" },
      h("button", { class: "btn primary", type: "submit" }, "Save trade"),
      h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, "Cancel")));
  form.querySelector("input[name=symbol]").addEventListener("change", (e) => checkResults(e.target.value));
  if (t.symbol && t.status !== "closed") checkResults(t.symbol);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form).entries());
    const row = {
      symbol: v.symbol.trim().toUpperCase(), entry_date: v.entry_date, entry: +v.entry, qty: +v.qty,
      stop: v.stop ? +v.stop : null, target: v.target ? +v.target : null, exit_rule: v.exit_rule,
      setup: v.setup || null, charges: v.charges !== "" ? +v.charges : null, notes: v.notes || null,
    };
    if (row.stop && row.stop >= row.entry) { err.textContent = "The stop must be below the buy price."; return; }
    if (isClosed) {
      Object.assign(row, { exit: +v.exit, exit_date: v.exit_date, exit_reason: v.exit_reason || null });
      if (row.exit_date < row.entry_date) { err.textContent = "The sell date is before the buy date."; return; }
    }
    try {
      if (t.id) {
        if (isClosed) Object.assign(row, netOf({ ...t, ...row }, row.exit));
        const saved = await tradesQuery((q) => q.update(row).eq("id", t.id).select("id"));
        if (isClosed && (!saved || !saved.length)) throw new Error("no rows");
      } else {
        await tradesQuery((q) => q.insert({ ...row, status: "open", grade: t.grade || null, sector: t.sector || null, source: t.source || "manual" }));
      }
      dlg.close();
      onSaved && onSaved();
    } catch (ex) { err.textContent = `Could not save: ${isClosed ? lockedMsg(ex) : ex.message}`; }
  });
  dlg.replaceChildren(form);
  if (!dlg.open) dlg.showModal();
}

/* Undo a close made by mistake (only inside the fix window). */
async function reopenTrade(t, onSaved) {
  if (!confirm(`Reopen ${t.symbol}? The sale (${fmtNum(t.exit, 2)} on ${fmtDate(t.exit_date)}) is removed and the trade goes back to Open.`)) return;
  try {
    const rows = await tradesQuery((q) => q.update({ status: "open", exit: null, exit_date: null, exit_reason: null, pnl_inr: null, net_pct: null })
      .eq("id", t.id).select("id"));
    if (!rows || !rows.length) throw new Error("no rows");
    onSaved && onSaved();
  } catch (ex) { alert(`Could not reopen: ${lockedMsg(ex)}`); }
}

function closeTradeDialog(t, onSaved) {
  const dlg = root.getElementById("dlg");
  const err = h("p", { class: "err", role: "alert" });
  const form = h("form", { method: "dialog" },
    h("h2", null, `Sell ${t.symbol}`),
    h("p", { class: "note" }, `Bought ${fmtNum(t.qty)} at ${fmtNum(t.entry, 2)} on ${fmtDate(t.entry_date)}.`),
    h("div", { class: "form-grid" },
      h("label", null, "Sell price", h("input", { name: "exit", type: "number", step: "any", min: "0", required: true, value: t.last_close ?? "" })),
      h("label", null, "Sell date", h("input", { name: "exit_date", type: "date", value: todayISO(), required: true })),
      h("label", { class: "wide" }, "Reason", h("input", { name: "exit_reason", value: "Sold by hand" }))),
    err,
    h("div", { class: "btn-row" }, h("button", { class: "btn primary", type: "submit" }, "Close trade"),
      h("button", { class: "btn", type: "button", onclick: () => dlg.close() }, "Cancel")));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form).entries());
    const exit = +v.exit;
    try {
      await tradesQuery((q) => q.update({ exit, exit_date: v.exit_date, exit_reason: v.exit_reason, status: "closed", alert: null, ...netOf(t, exit) }).eq("id", t.id));
      dlg.close(); onSaved && onSaved();
    } catch (ex) { err.textContent = ex.message; }
  });
  dlg.replaceChildren(form);
  dlg.showModal();
}

function bigStat(k, v, d, cls) {
  return h("div", { class: "stat" }, h("div", { class: "k" }, k), h("div", { class: `v ${cls || ""}` }, v), d ? h("div", { class: "d" }, d) : null);
}

async function viewTrades(app) {
  const ses = await session();      // from app.js
  if (!ses) { app.replaceChildren(h("p", { class: "empty" }, "Sign in to see your trades.")); return; }
  if (state.pendingTrade) { const p = state.pendingTrade; state.pendingTrade = null; setTimeout(() => tradeDialog(p, () => route()), 0); }

  const [rows, st] = await Promise.all([
    tradesQuery((q) => q.select("*").order("entry_date", { ascending: false }).order("id", { ascending: false })),
    load("stocks").catch(() => null)]);
  const rerender = () => route();
  const open = rows.filter((t) => t.status === "open"), closed = rows.filter((t) => t.status === "closed");

  // latest price: the evening check's close, or the site's own close if that is newer
  const price = (t) => {
    const s = st?.stocks?.[t.symbol];
    if (s && isNum(s.close) && (!t.last_date || st.as_of > t.last_date)) return { px: s.close, date: st.as_of };
    return { px: t.last_close, date: t.last_date };
  };
  let invested = 0, openPnl = 0;
  for (const t of open) {
    const { px } = price(t);
    invested += t.entry * t.qty;
    if (isNum(px)) openPnl += (px - t.entry) * t.qty;
  }
  // closed trades older than 3 months are kept only as monthly totals (table trade_months)
  let archive = [];
  { const { data, error } = await sb.from("trade_months").select("*").eq("book", "cash"); if (!error && data) archive = data; }
  const blank = () => ({ n: 0, pctN: 0, w: 0, sum: 0, gain: 0, loss: 0, inr: 0, inv: 0 });
  const addTrade = (g, t) => {
    g.n += 1; g.inv += t.entry * t.qty;
    if (isNum(t.net_pct)) { g.pctN += 1; g.sum += t.net_pct; if (t.net_pct > 0) { g.w += 1; g.gain += t.net_pct; } else g.loss += t.net_pct; }
    if (isNum(t.pnl_inr)) g.inr += t.pnl_inr;
  };
  const addMonth = (g, r) => {
    g.n += r.trades; g.pctN += r.pct_count; g.w += r.wins; g.sum += r.sum_pct; g.gain += r.gain_pct;
    g.loss += r.loss_pct; g.inr += r.pnl_inr; g.inv += r.invested;
  };
  // financial year (April–March), by the month a trade was sold; "2026-11" -> 2026 (FY 2026-27)
  const sellMonth = (t) => String(t.exit_date || t.entry_date || "").slice(0, 7);
  const fyOf = (m) => { const y = +m.slice(0, 4), mo = +m.slice(5, 7); return mo >= 4 ? y : y - 1; };
  const fyLabel = (y) => `FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  const now = new Date();
  const curFy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  // totals at the top: current financial year only (starts fresh every 1 April)
  const tot = blank();
  closed.forEach((t) => { const m = sellMonth(t); if (m && fyOf(m) === curFy) addTrade(tot, t); });
  archive.forEach((r) => { if (fyOf(r.month) === curFy) addMonth(tot, r); });
  const lostN = tot.pctN - tot.w;
  const pf = tot.loss < 0 ? tot.gain / Math.abs(tot.loss) : null;
  const archivedN = archive.filter((r) => fyOf(r.month) === curFy).reduce((a2, r) => a2 + r.trades, 0);
  const stats = h("div", { class: "stats six" },
    bigStat("Closed trades", fmtNum(tot.n), `${open.length} open${archivedN ? ` · ${archivedN} as monthly totals` : ""}`),
    bigStat("Win rate", tot.pctN ? `${Math.round((tot.w / tot.pctN) * 100)}%` : "–", `${tot.w} won, ${lostN} lost`),
    bigStat("Net P&L in ₹", tot.n ? inr(tot.inr) : "–", "Closed trades, after charges", sign(tot.inr)),
    bigStat("Net P&L in %", tot.inv ? fmtPct((tot.inr / tot.inv) * 100, 2) : "–", "Of the money put into closed trades", sign(tot.inr)),
    bigStat("Avg win / loss", tot.pctN ? `${fmtPct(tot.w ? tot.gain / tot.w : null)} / ${fmtPct(lostN ? tot.loss / lostN : null)}` : "–",
      isNum(pf) ? `Profit factor ${pf.toFixed(2)}` : "Net % per trade"),
    bigStat("Open positions", inr(invested), open.length ? h("span", { class: sign(openPnl) }, `Unrealised ${inr(openPnl)} (${fmtPct(invested ? (openPnl / invested) * 100 : null)})`) : "Nothing open"));

  // month by month, by the month the trade was closed (older months come from the monthly totals)
  const months = {};
  for (const t of closed) addTrade(months[String(t.exit_date || t.entry_date).slice(0, 7)] ||= blank(), t);
  for (const r of archive) addMonth(months[r.month] ||= blank(), r);
  const monthTable = h("table", { class: "static" },
    h("thead", null, h("tr", null, ["Month", "Trades", "Won / lost", "Win rate", "Net ₹", "Net %", "Avg per trade"].map((c, i) => h("th", { class: i ? null : "l" }, c)))),
    h("tbody", null, Object.keys(months).sort().reverse().map((m) => {
      const g = months[m];
      return h("tr", null, h("td", { class: "l name" }, fmtDate(`${m}-01`, { month: "short", year: "numeric" })), h("td", null, g.n),
        h("td", null, `${g.w} / ${g.pctN - g.w}`), h("td", null, g.pctN ? `${Math.round((g.w / g.pctN) * 100)}%` : "–"),
        h("td", { class: sign(g.inr) }, inr(g.inr)), h("td", { class: sign(g.inr) }, g.inv ? fmtPct((g.inr / g.inv) * 100, 2) : "–"),
        h("td", { class: sign(g.sum) }, g.pctN ? fmtPct(g.sum / g.pctN, 2) : "–"));
    })));

  // year by year: completed financial years (Apr–Mar); the running year stays in the totals at the top
  const years = {};
  for (const m of Object.keys(months)) {
    const y = fyOf(m);
    if (y >= curFy) continue;
    const g = years[y] ||= blank(), s = months[m];
    for (const k of Object.keys(g)) g[k] += s[k];
  }
  const yearKeys = Object.keys(years).map(Number).sort((a2, b2) => b2 - a2);
  const yearTable = h("table", { class: "static" },
    h("thead", null, h("tr", null, ["Financial year", "Trades", "Won / lost", "Win rate", "Net ₹", "Net %", "Avg per trade", "Profit factor"].map((c, i) => h("th", { class: i ? null : "l" }, c)))),
    h("tbody", null, yearKeys.map((y) => {
      const g = years[y];
      return h("tr", null, h("td", { class: "l name" }, fyLabel(y), h("small", null, `Apr ${y} – Mar ${y + 1}`)), h("td", null, g.n),
        h("td", null, `${g.w} / ${g.pctN - g.w}`), h("td", null, g.pctN ? `${Math.round((g.w / g.pctN) * 100)}%` : "–"),
        h("td", { class: sign(g.inr) }, inr(g.inr)), h("td", { class: sign(g.inr) }, g.inv ? fmtPct((g.inr / g.inv) * 100, 2) : "–"),
        h("td", { class: sign(g.sum) }, g.pctN ? fmtPct(g.sum / g.pctN, 2) : "–"),
        h("td", null, g.loss < 0 ? (g.gain / Math.abs(g.loss)).toFixed(2) : g.pctN ? "∞" : "–"));
    })));

  const actions = (t, isOpen) => h("td", { class: "l" }, h("div", { class: "btn-row" },
    isOpen ? h("button", { class: "btn small", type: "button", onclick: () => closeTradeDialog(t, rerender) }, "Sell") : null,
    isOpen || canFix(t) ? h("button", { class: "btn small", type: "button", onclick: () => tradeDialog(t, rerender) }, "Edit") : h("span", { class: "muted", title: "Closed trades are locked" }, "Locked"),
    !isOpen && canFix(t) ? h("button", { class: "btn small", type: "button", onclick: () => reopenTrade(t, rerender) }, "Reopen") : null,
    !isOpen && canFix(t) ? h("small", { class: "muted", title: "Closed trades lock after the 7:40 pm check" }, fixLabel(t)) : null,
    isOpen ? h("button", { class: "btn small", type: "button", onclick: async () => {
      if (confirm(`Delete the ${t.symbol} trade? This cannot be undone.`)) { await tradesQuery((q) => q.delete().eq("id", t.id)); rerender(); }
    } }, "Delete") : null));
  const nameCell = (t) => h("td", { class: "l name" }, h("a", { class: "sym", href: `#stock/${encodeURIComponent(t.symbol)}`, title: "Open its results and filings" }, t.symbol), chartLink(t.symbol),
    h("small", null, [t.setup, t.grade ? `grade ${t.grade}` : null, t.sector].filter(Boolean).join(" · ") || "manual"));

  const openTable = h("table", { class: "static" },
    h("thead", null, h("tr", null, ["Bought", "Stock", "Qty", "Buy", "Last close", "P&L ₹", "P&L %", "Stop", "To stop", "50-day avg", "Held", "Exit rule", ""].map((c, i) =>
      h("th", { class: [0, 1, 11, 12].includes(i) ? "l" : null }, c)))),
    h("tbody", null, open.map((t) => {
      const { px, date } = price(t);
      const p = isNum(px) ? (px - t.entry) * t.qty : null;
      return h("tr", null,
        h("td", { class: "l" }, fmtDate(t.entry_date, { day: "numeric", month: "short", year: "2-digit" })),
        nameCell(t), h("td", null, fmtNum(t.qty)), h("td", null, fmtNum(t.entry, 2)),
        h("td", { title: date ? `Close on ${fmtDate(date)}` : null }, fmtNum(px, 2)),
        h("td", { class: sign(p) }, inr(p)), h("td", { class: sign(p) }, isNum(px) ? fmtPct((px / t.entry - 1) * 100, 2) : "–"),
        h("td", null, fmtNum(t.stop, 2)),
        h("td", null, isNum(px) && isNum(t.stop) ? fmtPct((t.stop / px - 1) * 100, 1) : "–"),
        h("td", { class: isNum(px) && isNum(t.sma50) && px < t.sma50 ? "neg" : null }, fmtNum(t.sma50, 2)),
        h("td", null, isNum(t.sessions_held) ? `${t.sessions_held}d` : "–"),
        h("td", { class: "l" }, h("span", { class: "rule" }, { system: "Stop only", stop_target: "Stop only", manual: "Manual" }[t.exit_rule] || "–"),
          t.alert ? h("span", { class: "alert" }, t.alert) : null,
          (() => { const r = st?.results?.[t.symbol]; return r && r.days >= 0 ? h("span", { class: r.days <= 7 ? "alert" : "rule" }, `Results ${fmtDate(r.date, { day: "numeric", month: "short" })}`) : null; })()),
        actions(t, true));
    })));
  const closedTable = h("table", { class: "static" },
    h("thead", null, h("tr", null, ["Bought", "Sold", "Stock", "Qty", "Buy", "Sell", "Net ₹", "Net %", "Days", "Why", ""].map((c, i) =>
      h("th", { class: [0, 1, 2, 9, 10].includes(i) ? "l" : null }, c)))),
    h("tbody", null, closed.map((t) => {
      const days = t.exit_date ? Math.round((new Date(t.exit_date) - new Date(t.entry_date)) / 86400000) : null;
      return h("tr", null,
        h("td", { class: "l" }, fmtDate(t.entry_date, { day: "numeric", month: "short", year: "2-digit" })),
        h("td", { class: "l" }, fmtDate(t.exit_date, { day: "numeric", month: "short", year: "2-digit" })),
        nameCell(t), h("td", null, fmtNum(t.qty)), h("td", null, fmtNum(t.entry, 2)), h("td", null, fmtNum(t.exit, 2)),
        h("td", { class: sign(t.pnl_inr) }, inr(t.pnl_inr)), h("td", { class: sign(t.net_pct) }, fmtPct(t.net_pct, 2)),
        h("td", null, isNum(days) ? fmtNum(days) : "–"), h("td", { class: "l muted" }, t.exit_reason || "–"),
        actions(t, false));
    })));

  app.replaceChildren(
    h("div", { class: "page-head" }, h("h1", null, "My Trades (cash market)"),
      h("div", { class: "who" }, h("span", null, ses.user.email))),
    h("p", { class: "sub", style: "color:var(--muted);font-size:13px;margin:0 0 10px" },
      "Cash-market positional trades, saved privately. Every weekday evening open trades get the latest close and 50-day average, and are closed automatically only when the stop you entered is hit (a target, a close below the 50-day average or a long hold only shows a warning). A trade you sell by hand can be edited or reopened until the 7:40 pm check; after that it is locked."),
    h("div", { class: "filters" },
      h("button", { class: "btn primary", type: "button", onclick: () => tradeDialog({}, rerender) }, "Add a trade"),
      h("button", { class: "btn", type: "button", onclick: () => exportTrades(rows) }, "Export CSV"),
      h("span", { class: "note", style: "margin:0" }, "Or use “I took this trade” on a stock in Money Flow → Volume surges.")),
    h("div", { class: "section-head" }, h("h2", null, `This financial year · ${fyLabel(curFy)}`),
      h("p", null, `Trades sold from 1 Apr ${curFy} to 31 Mar ${curFy + 1}. On 1 April the totals start fresh and this year moves to “Year by year”. Open positions are as of today.`)),
    stats,
    h("section", null, h("div", { class: "section-head" }, h("h2", null, `Open (${open.length})`)),
      open.length ? h("div", { class: "panel" }, h("div", { class: "table-scroll" }, openTable)) : h("p", { class: "empty" }, "No open trades.")),
    yearKeys.length ? h("section", null, h("div", { class: "section-head" }, h("h2", null, "Year by year"), h("p", null, "Completed financial years (April–March), by the date trades were sold.")),
      h("div", { class: "panel" }, h("div", { class: "table-scroll" }, yearTable))) : null,
    Object.keys(months).length ? h("section", null, h("div", { class: "section-head" }, h("h2", null, "Month by month"), h("p", null, "By the month they were sold. Trade details are kept for 3 months; monthly totals are kept for good.")),
      h("div", { class: "panel" }, h("div", { class: "table-scroll" }, monthTable))) : null,
    h("section", null, h("div", { class: "section-head" }, h("h2", null, `Closed (${closed.length})`)),
      closed.length ? h("div", { class: "panel" }, h("div", { class: "table-scroll" }, closedTable)) : h("p", { class: "empty" }, "No closed trades yet.")));
}

function exportTrades(rows) {
  const cols = ["symbol", "entry_date", "entry", "qty", "stop", "target", "exit_rule", "setup", "grade", "sector", "charges",
    "status", "exit_date", "exit", "exit_reason", "pnl_inr", "net_pct", "last_close", "last_date", "notes"];
  const esc = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  const a = h("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "my_trades_cash.csv" });
  document.body.append(a); a.click(); a.remove();
}

function asOf(sec) {
  return h("p", { class: `asof${sec.provisional ? " live" : ""}` }, sec.provisional
    ? `Live snapshot ${fmtDate(sec.provisional.date, { day: "numeric", month: "short" })}, ${sec.provisional.time} (provisional until the evening update)`
    : `NSE end-of-day data, ${fmtDate(sec.as_of)} · updated every trading evening`);
}
// ------------------------------------------------------------------ the tab
const PAGES = { trend: "trendHost", trades: "tradesHost" };
function mount(page) {
  const el = document.getElementById(PAGES[page]);
  const sh = el.attachShadow({ mode: "open" });
  const link = h("link", { rel: "stylesheet", href: el.dataset.css });
  const box = h("div", { id: "app" }, h("p", { class: "loading" }, "Loading the latest data…"));
  const ready = new Promise((ok) => { link.onload = link.onerror = ok; });
  sh.append(link, box, h("dialog", { id: "dlg", "aria-label": "Trade" }));
  const theme = () => { const t = document.documentElement.dataset.theme; if (t) el.dataset.theme = t; else delete el.dataset.theme; };
  theme();
  new MutationObserver(() => { theme(); if (page === "trend" && location.hash.startsWith("#trend")) route(); })      // charts take their colours when drawn
    .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  mounted[page] = { host: el, root: sh, app: box, ready };
}
async function route() {
  const page = location.hash.startsWith("#trades") ? "trades" : "trend";
  if (!mounted[page]) mount(page);
  await mounted[page].ready;
  ({ host, root, app } = mounted[page]);
  const box = app;
  if (Date.now() - loadedAt > 10 * 60000) { Object.keys(cache).forEach((k) => delete cache[k]); loadedAt = Date.now(); }
  const key = (location.hash.match(/^#trend\/([A-Z0-9]+)/) || [])[1];
  try {
    if (page === "trades") await viewTrades(box); else if (key) await viewSector(box, key); else await viewOverview(box);
  } catch (err) {
    console.error(err);
    box.replaceChildren(h("p", { class: "empty" }, page === "trades" ? `Your trades could not be loaded: ${err.message}. Refresh to try again.`
      : `The data could not be loaded (${err.message}). Refresh the page; if it persists, the evening update of the sector data may have failed.`));
  }
}
return { render: route, take: takeTrade };
})();
