"use strict";
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const TAGS = [
  ["Results", "Results"], ["Order", "Orders"], ["Penalty", "Penalties"], ["Buyback", "Buybacks"],
  ["Rating", "Ratings"], ["RedFlag", "Red flags"], ["Management", "Management"], ["Other", "Routine"],
];
const S = {
  index: null, date: null, days: {}, seasons: { results: {}, holdings: {} }, search: null,
  tag: null, resScope: "day", holdScope: "day", sort: {},
  flows: null, inst: null, addWin: 30, addType: "", fiiRange: 130, news: null, newsView: "key", newsGroup: "",
};
const TYPE_LABEL = { FII: "FII", DII: "DII", Fund: "AIF/PMS" };
const badge = (t) => t ? `<span class="badge b-${t}">${TYPE_LABEL[t] || t}</span>` : "";

// ---------- utils ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = (v, d = 0) => v == null ? "–" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d });
const cr = (v) => v == null ? "–" : inr(v, Math.abs(v) >= 100 ? 0 : 1);
const pct = (v) => v == null ? '<span class="dim">–</span>' : `<span class="${v >= 0 ? "up" : "down"}">${v > 0 ? "+" : ""}${inr(v, Math.abs(v) >= 100 ? 0 : 1)}%</span>`;
const pp = (v) => v == null ? '<span class="dim">–</span>' : `<span class="${v > 0 ? "up" : v < 0 ? "down" : "dim"}">${v > 0 ? "+" : ""}${v.toFixed(2)}</span>`;
const qLabel = (qe) => {
  const d = new Date(qe + "T00:00:00"); const m = d.getMonth() + 1; const y = d.getFullYear();
  const q = { 6: 1, 9: 2, 12: 3, 3: 4 }[m]; const fy = m >= 4 ? y + 1 : y;
  return `Q${q} FY${String(fy).slice(2)}`;
};
const niceDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeOf = (s) => { const m = String(s || "").match(/(\d{2}:\d{2})/); return m ? m[1] : ""; };
async function getJSON(path) {
  const r = await fetch(path + (path.includes("?") ? "" : `?v=${S.index?.updated || Date.now()}`));
  if (!r.ok) throw new Error(path + " " + r.status);
  return r.json();
}
/* TradingView daily chart for an NSE symbol (opens in a new tab, in your saved TradingView layout) */
// Phones/tablets: TradingView's full chart page (/chart/) often spins forever in mobile browsers,
// so link to the lighter symbol page there (it has a chart, a "full chart" button, and opens the app if installed).
const TV_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (window.matchMedia && matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 900);
const tvSym = (s) => String(s).toUpperCase().replace(/[&-]/g, "_");
const tvHref = (s, x = "NSE") => TV_MOBILE
  ? `https://www.tradingview.com/symbols/${x}-${encodeURIComponent(tvSym(s))}/`
  : `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(x + ":" + tvSym(s))}&interval=D`;
const CHART_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><line x1="4" y1="2" x2="4" y2="14" stroke="currentColor" stroke-width="1.4"/><rect x="2.2" y="5" width="3.6" height="6" rx=".6" fill="currentColor"/><line x1="11" y1="1.5" x2="11" y2="12.5" stroke="currentColor" stroke-width="1.4"/><rect x="9.2" y="3.5" width="3.6" height="6" rx=".6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
const chartLink = (s, x) => s ? `<a class="chart-link" href="${tvHref(s, x)}" target="_blank" rel="noopener" title="Open ${esc(s)} chart on TradingView" aria-label="Open ${esc(s)} chart on TradingView">${CHART_SVG}</a>` : "";
const symLink = (s) => `<span class="sym" data-sym="${esc(s)}">${esc(s)}</span>${chartLink(s)}`;
/* BSE-only and SME companies have no page on this site: the symbol opens the exchange's own page */
const exHref = (r) => /^https:\/\//.test(r.u || "") ? r.u : `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(r.sym || r.s)}`;
const exSym = (r) => { const s = r.sym || r.s; return `<a class="exsym" href="${esc(exHref(r))}" target="_blank" rel="noopener" title="Open ${esc(s)} on ${esc(r.ex)}'s site">${esc(s)}</a>${chartLink(s, r.ex)}`; };

// ---------- theme ----------
(function theme() {
  let t = null; try { t = localStorage.getItem("theme"); } catch (e) {}
  if (t) document.documentElement.dataset.theme = t;
  $("#themeBtn").onclick = () => {
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const cur = document.documentElement.dataset.theme || (dark ? "dark" : "light");
    const nxt = cur === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nxt;
    try { localStorage.setItem("theme", nxt); } catch (e) {}
  };
})();

// ---------- data ----------
async function loadDay(d) {
  if (!S.days[d]) S.days[d] = await getJSON(`data/days/${d}.json`);
  return S.days[d];
}
async function loadSeason(kind, qe) {
  if (!S.seasons[kind][qe]) S.seasons[kind][qe] = await getJSON(`data/${kind}/${qe}.json`);
  return S.seasons[kind][qe];
}

async function loadFlows() {
  if (!S.flows) S.flows = await getJSON("data/flows.json").catch(() => ({}));
  return S.flows;
}
async function loadInst() {
  if (!S.inst) S.inst = await getJSON("data/inst_deals.json").catch(() => null);
  return S.inst;
}

// ---------- FII / DII activity ----------
const netv = (v) => v == null ? '<span class="dim">–</span>' : `<span class="${v >= 0 ? "up" : "down"}">${v > 0 ? "+" : ""}${inr(v)}</span>`;
const longPct = (o, l, s) => o && o[l] != null && (o[l] + o[s]) ? o[l] / (o[l] + o[s]) * 100 : null;
const shortDay = (x) => new Date(x + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const VERDICT = {
  "Bullish": ["vb2", "▲▲"], "Mildly bullish": ["vb1", "▲"], "Neutral": ["vn", "●"],
  "Mildly bearish": ["vr1", "▼"], "Bearish": ["vr2", "▼▼"],
};
const vTag = (lab) => lab ? `<span class="vtag ${VERDICT[lab][0]}">${VERDICT[lab][1]} ${lab}</span>` : '<span class="dim">–</span>';

function flowDay(fl) {
  const dates = Object.keys(fl).sort();
  const upto = dates.filter((d) => d <= (S.date || dates[dates.length - 1]));
  return { dates, d: upto[upto.length - 1] };
}

function flowCards(fl, dates, d) {
  const f = fl[d] || {};
  const prevD = dates.filter((x) => x < d && fl[x].poi).pop();
  const pf = prevD ? fl[prevD] : {};
  const cash = f.cash || {}, fo = f.fo || {}, poi = f.poi || {};
  const fii = poi.FII, pfii = (pf.poi || {}).FII;
  const card = (title, body) => `<div class="fcard"><h4>${title}</h4>${body}</div>`;
  const lsBlock = (o, po, l, s, label) => {
    const p = longPct(o, l, s); if (p == null) return "";
    const pp_ = longPct(po, l, s);
    const ch = pp_ == null ? "" : ` · <span class="${p - pp_ >= 0 ? "up" : "down"}">${p - pp_ >= 0 ? "+" : ""}${(p - pp_).toFixed(1)} pp</span>`;
    return `<div class="lsbar" title="${inr(o[l])} long vs ${inr(o[s])} short"><span style="width:${p.toFixed(1)}%"></span></div>
      <div class="lsnote">${label}: <b>${p.toFixed(0)}% long</b> (${inr(o[l])} L / ${inr(o[s])} S)${ch}</div>`;
  };
  const cards = [];
  if (cash.fii || cash.dii) cards.push(card("Cash market · net ₹ cr",
    `<div class="frow"><span class="who">FII</span><span class="big">${netv(cash.fii?.net)}</span></div>
     <div class="frow"><span class="small">buy ${inr(cash.fii?.buy)} · sell ${inr(cash.fii?.sell)}</span></div>
     <div class="frow"><span class="who">DII</span><span class="big">${netv(cash.dii?.net)}</span></div>
     <div class="frow"><span class="small">buy ${inr(cash.dii?.buy)} · sell ${inr(cash.dii?.sell)}</span></div>`));
  if (fo.idx_fut || fii) cards.push(card("FII index futures",
    `<div class="frow"><span class="who">Net ₹ cr</span><span class="big">${netv(fo.idx_fut?.net)}</span></div>
     ${lsBlock(fii, pfii, "fi_l", "fi_s", "Positions")}`));
  if (fo.idx_opt || fii) {
    const nc = fii && fii.ic_l != null ? fii.ic_l - fii.ic_s : null, np = fii && fii.ip_l != null ? fii.ip_l - fii.ip_s : null;
    cards.push(card("FII index options",
      `<div class="frow"><span class="who">Net ₹ cr</span><span class="big">${netv(fo.idx_opt?.net)}</span></div>
       <div class="frow"><span class="small">Calls long − short</span><span class="small">${netv(nc)}</span></div>
       <div class="frow"><span class="small">Puts long − short</span><span class="small">${netv(np)}</span></div>`));
  }
  if (fo.stk_fut || fii) cards.push(card("FII stock futures",
    `<div class="frow"><span class="who">Net ₹ cr</span><span class="big">${netv(fo.stk_fut?.net)}</span></div>
     ${lsBlock(fii, pfii, "fs_l", "fs_s", "Positions")}`));
  const who = ["FII", "DII", "Pro", "Client"].filter((k) => poi[k]).map((k) => {
    const p = longPct(poi[k], "fi_l", "fi_s"), q = longPct((pf.poi || {})[k], "fi_l", "fi_s");
    return `<tr><td class="l">${k === "Client" ? "Client (retail)" : k === "Pro" ? "Pro (brokers' own)" : k}</td><td>${inr(poi[k].fi_l)}</td><td>${inr(poi[k].fi_s)}</td><td>${p == null ? "–" : p.toFixed(1) + "%"}</td>
      <td>${p == null || q == null ? "–" : pp(+(p - q).toFixed(2))}</td></tr>`; }).join("");
  return { cards: cards.join(""), who };
}

// Today: one compact line
async function renderFlowsCompact() {
  const box = $("#flows");
  const fl = await loadFlows();
  const { d } = flowDay(fl);
  if (!d) { box.innerHTML = ""; return; }
  const f = fl[d], v = f.view || {}, fii = (f.poi || {}).FII, lp = longPct(fii, "fi_l", "fi_s");
  const bits = [];
  if (f.cash) bits.push(`FII cash <b>${netv(f.cash.fii?.net)}</b>`, `DII cash <b>${netv(f.cash.dii?.net)}</b>`);
  if (lp != null) bits.push(`FII index futures <b>${lp.toFixed(0)}% long</b>`);
  if (v.short) bits.push(`Short term ${vTag(v.short.label)}`);
  if (v.swing) bits.push(`Swing ${vTag(v.swing.label)}`);
  box.innerHTML = `<a class="flowline" href="#fii"><span class="fl-title">FII / DII · ${shortDay(d)}</span>${bits.map((b) => `<span>${b}</span>`).join("")}<span class="fl-more">Details →</span></a>`;
}

// tiny SVG chart: one y-axis, crosshair tooltip
const compact = (v) => Math.abs(v) >= 1e7 ? inr(v / 1e7, 1) + " Cr" : Math.abs(v) >= 1e5 ? inr(v / 1e5, Math.abs(v) >= 1e6 ? 0 : 1) + " L" : inr(v);
function svgChart(el, { dates, series, kind = "line", fmt = (v) => inr(v), zero = false, yMin = null, yMax = null,
                         xfmt = shortDay, tfmt = niceDate, labels = false, points = false, fmt2 = null }) {
  // series with axis: 2 use their own scale, labelled on the right (fmt2)
  const right = series.filter((s) => s.axis === 2 && s.values.some((v) => v != null));
  const W = Math.max(280, el.clientWidth || 560), H = 190, m = { l: 52, r: right.length ? 44 : 14, t: labels ? 22 : 10, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = dates.length;
  let vals = series.filter((s) => s.axis !== 2).flatMap((s) => s.values.filter((v) => v != null));
  if (!vals.length && right.length) vals = right.flatMap((s) => s.values.filter((v) => v != null));
  if (!vals.length) { el.innerHTML = '<div class="empty" style="padding:40px 0">No data for this range yet.</div>'; return; }
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (zero || kind === "bar") { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (yMin != null) lo = Math.min(lo, yMin); if (yMax != null) hi = Math.max(hi, yMax);
  if (hi === lo) { hi += 1; lo -= 1; }
  const span = hi - lo, step0 = span / 4, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= step0);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const y = (v) => m.t + ih - (v - lo) / (hi - lo) * ih;
  // right axis: same number of gridlines as the left, with its own round steps
  let y2 = y, lo2 = lo, step2 = step;
  if (right.length) {
    const rv = right.flatMap((s) => s.values.filter((v) => v != null)), k = Math.max(1, Math.round((hi - lo) / step));
    let a = Math.min(...rv), b = Math.max(...rv);
    if (a === b) { a -= 1; b += 1; }
    const nice = (x) => { const g = Math.pow(10, Math.floor(Math.log10(x))); return [1, 2, 2.5, 5, 10].map((q) => q * g).find((s) => s >= x * 0.999); };
    step2 = nice((b - a) / k);
    for (let i = 0; i < 20; i++) {
      lo2 = Math.floor(a / step2) * step2;
      if (lo2 + k * step2 >= b) break;
      step2 = nice(step2 * 1.01);
    }
    const hi2 = lo2 + k * step2;
    y2 = (v) => m.t + ih - (v - lo2) / (hi2 - lo2) * ih;
  }
  const bw = iw / n, x = (i) => m.l + bw * i + bw / 2;
  let g = "";
  for (let t = lo, j = 0; t <= hi + step / 2; t += step, j++) {
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" class="${Math.abs(t) < step / 1e6 && lo < 0 ? "zl" : "gl"}"/>`;
    g += `<text x="${m.l - 6}" y="${y(t) + 4}" class="yt">${fmt(Math.abs(t) < step / 1e6 ? 0 : t)}</text>`;
    if (right.length) g += `<text x="${W - m.r + 6}" y="${y(t) + 4}" class="yt" style="text-anchor:start">${(fmt2 || fmt)(lo2 + j * step2)}</text>`;
  }
  const ticks = n <= 8 ? n : Math.max(2, Math.min(6, n, Math.floor(iw / 75) + 1));
  for (let k = 0; k < ticks; k++) {
    const i = Math.round(k * (n - 1) / Math.max(1, ticks - 1));
    g += `<text x="${x(i)}" y="${H - 6}" class="xt" text-anchor="${n <= 8 ? "middle" : k === 0 ? "start" : k === ticks - 1 ? "end" : "middle"}">${xfmt(dates[i])}</text>`;
  }
  let marks = "";
  series.forEach((s, si) => {
    if (kind === "bar") {
      const w = Math.max(1, Math.min(bw - 2, 46));
      s.values.forEach((v, i) => {
        if (v == null) return;
        const y0 = y(0), y1 = y(v), h = Math.max(1, Math.abs(y1 - y0));
        const fill = v >= 0 && s.color ? ` style="fill:var(${s.color})"` : "";
        marks += `<rect x="${x(i) - w / 2}" y="${Math.min(y0, y1)}" width="${w}" height="${h}" rx="${Math.min(3, w / 2)}" class="${v >= 0 ? "bu" : "bd"}"${fill}/>`;
        if (labels) marks += `<text x="${x(i)}" y="${v >= 0 ? y1 - 5 : y1 + 13}" class="bl">${fmt(v)}</text>`;
      });
    } else {
      const yy = s.axis === 2 ? y2 : y;
      let d = "", pen = false;
      s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${yy(v).toFixed(1)}`; pen = true; });
      marks += `<path d="${d}" class="ln" style="stroke:var(${s.color || "--c1"})${s.dash ? ";stroke-dasharray:5 4" : ""}"/>`;
      if (points) s.values.forEach((v, i) => { if (v != null) marks += `<circle cx="${x(i)}" cy="${yy(v)}" r="4" style="fill:var(${s.color || "--c1"})" class="endpt"/>`; });
      const li = s.values.map((v, i) => v == null ? -1 : i).filter((i) => i >= 0).pop();
      if (li != null && li >= 0) marks += `<circle cx="${x(li)}" cy="${yy(s.values[li])}" r="3.5" style="fill:var(${s.color || "--c1"})" class="endpt"/>`;
    }
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">${g}${marks}
    <line class="xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" style="display:none"/>
    <rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" class="hit"/></svg><div class="tip" hidden></div>`;
  const svg = el.querySelector("svg"), xh = svg.querySelector(".xh"), tip = el.querySelector(".tip");
  const show = (cx) => {
    const r = svg.getBoundingClientRect(), px = (cx - r.left) * (W / r.width);
    const i = Math.max(0, Math.min(n - 1, Math.floor((px - m.l) / bw)));
    xh.setAttribute("x1", x(i)); xh.setAttribute("x2", x(i)); xh.style.display = "";
    tip.innerHTML = `<div class="tdate">${tfmt(dates[i])}</div>` + series.map((s) =>
      `<div class="trow">${series.length > 1 || kind === "line" ? `<i style="background:var(${s.color || "--c1"})"></i>` : ""}<b>${s.values[i] == null ? "–" : (s.axis === 2 && fmt2 ? fmt2 : fmt)(s.values[i])}</b>${s.name ? `<span>${esc(s.name)}</span>` : ""}</div>`).join("");
    tip.hidden = false;
    const left = x(i) / W * r.width;
    tip.style.left = Math.min(Math.max(0, left + 12), r.width - tip.offsetWidth - 4) + "px";
  };
  const hit = svg.querySelector(".hit");
  hit.addEventListener("pointermove", (e) => show(e.clientX));
  hit.addEventListener("pointerdown", (e) => show(e.clientX));
  hit.addEventListener("pointerleave", () => { xh.style.display = "none"; tip.hidden = true; });
}

const RANGES = [["1M", 22], ["3M", 66], ["6M", 130]];
async function renderFii() {
  const fl = await loadFlows();
  const { dates, d } = flowDay(fl);
  if (!d) { $("#fiiTop").innerHTML = '<div class="empty">No FII/DII data yet.</div>'; return; }
  const f = fl[d], v = f.view || {}, ctx = v.ctx || {};
  $("#fiiRange").innerHTML = RANGES.map(([l, k]) => `<button data-k="${k}" class="${S.fiiRange === k ? "on" : ""}">${l}</button>`).join("");
  $("#fiiRange").querySelectorAll("button").forEach((b) => b.onclick = () => { S.fiiRange = +b.dataset.k; render(); });
  $("#fiiDate").textContent = niceDate(d) + (d !== S.date ? " (latest available)" : "");

  const vcard = (title, h) => {
    if (!h) return `<div class="vcard"><h4>${title}</h4><div class="dim">Not enough history yet.</div></div>`;
    const pts = (p) => `<span class="pts ${p > 0 ? "up" : p < 0 ? "down" : "dim"}">${p > 0 ? "+" : ""}${p}</span>`;
    return `<div class="vcard"><h4>${title}</h4><div class="vhead">${vTag(h.label)}<span class="vscore">score ${h.score > 0 ? "+" : ""}${h.score}</span></div>
      <ul class="vparts">${h.parts.map((c) => `<li>${pts(c.pts)}<div><b>${esc(c.name)}</b> ${esc(c.text)}</div></li>`).join("")}</ul></div>`;
  };
  const posCard = `<div class="vcard"><h4>Where FIIs stand (index futures)</h4>
    <div class="vhead"><span class="vtag vn">${esc(ctx.positioning || "–")}</span><span class="vscore">${ctx.long_pct == null ? "" : ctx.long_pct + "% long"}</span></div>
    ${ctx.pctile != null ? `<p class="small-p">More bearish than on ${100 - ctx.pctile}% of days in the last 6 months.</p>` : ""}
    ${ctx.note ? `<p class="small-p">${esc(ctx.note)}</p>` : ""}
    <p class="small-p dim">The verdicts show which way FIIs are <i>moving</i>; this shows where they <i>stand</i>. Both matter: heavy shorts that start covering are a classic bullish setup.</p></div>`;
  $("#fiiTop").innerHTML = `<div class="vgrid">${vcard("Short term · next 1–3 days", v.short)}${vcard("Swing · next 2–4 weeks", v.swing)}${posCard}</div>`;

  const { cards, who } = flowCards(fl, dates, d);
  $("#fiiCards").innerHTML = `<div class="flowgrid">${cards}</div>`;

  // charts
  const keys = dates.filter((x) => x <= d && (fl[x].poi || fl[x].fo || fl[x].cash)).slice(-S.fiiRange);
  const pick = (fn) => keys.map((k) => { try { const r = fn(fl[k]); return r == null || isNaN(r) ? null : r; } catch (e) { return null; } });
  const F = (g) => (g.poi || {}).FII || {};
  const charts = [
    ["FII sentiment score", "Above 0 = FII activity leaning bullish. Swing ≥ +3 is a bullish read, ≤ −3 bearish.", { kind: "line", zero: true, yMin: -4, yMax: 4,
      fmt: (v) => (v > 0 ? "+" : "") + inr(v, Math.abs(v) < 10 && v % 1 ? 1 : 0),
      series: [{ name: "Swing", color: "--c1", values: pick((g) => g.view?.swing?.score) }, { name: "Short term", color: "--c2", values: pick((g) => g.view?.short?.score) }] }],
    ["NIFTY 50", "Closing level, for context.", { kind: "line", series: [{ name: "NIFTY 50", values: pick((g) => g.idx?.nifty) }] }],
    ["FII index futures · % of positions long", "Rising = short covering or fresh longs (bullish). Falling = fresh shorts (bearish).", { kind: "line",
      fmt: (v) => inr(v, 1) + "%", series: [{ name: "Long %", values: pick((g) => longPct(F(g), "fi_l", "fi_s")) }] }],
    ["FII index futures · net buy / sell, ₹ cr", "Daily buy minus sell value.", { kind: "bar", series: [{ name: "", values: pick((g) => g.fo?.idx_fut?.net) }] }],
    ["FII index options · net position, contracts", "Net calls rising or net puts falling = bullish tilt. L = lakh contracts.", { kind: "line", zero: true, fmt: compact,
      series: [{ name: "Net calls (long − short)", color: "--c1", values: pick((g) => F(g).ic_l - F(g).ic_s) },
               { name: "Net puts (long − short)", color: "--c2", values: pick((g) => F(g).ip_l - F(g).ip_s) }] }],
    ["FII stock futures · % of positions long", "Noisier: many shorts here are cash-futures arbitrage.", { kind: "line",
      fmt: (v) => inr(v, 1) + "%", series: [{ name: "Long %", values: pick((g) => longPct(F(g), "fs_l", "fs_s")) }] }],
    ["FII stock futures · net buy / sell, ₹ cr", "Daily buy minus sell value.", { kind: "bar", series: [{ name: "", values: pick((g) => g.fo?.stk_fut?.net) }] }],
    ["FII cash market · net ₹ cr", "NSE provisional figures; history starts 23 Oct 2026.", { kind: "bar", series: [{ name: "", values: pick((g) => g.cash?.fii?.net) }] }],
    ["DII cash market · net ₹ cr", "NSE provisional figures; history starts 23 Oct 2026.", { kind: "bar", series: [{ name: "", values: pick((g) => g.cash?.dii?.net) }] }],
  ];
  $("#fiiCharts").innerHTML = charts.map(([t, sub, o], i) => `<div class="ccard"><div class="chead"><h4>${t}</h4>
      ${o.series.length > 1 ? `<div class="legend">${o.series.map((s) => `<span><i style="background:var(${s.color})"></i>${esc(s.name)}</span>`).join("")}</div>` : ""}</div>
      <p class="csub">${sub}</p><div class="chart" id="ch${i}"></div></div>`).join("");
  charts.forEach(([, , o], i) => svgChart($("#ch" + i), { dates: keys, ...o }));

  const last = dates.filter((x) => x <= d).slice(-10).reverse();
  const hist = last.map((x) => { const g = fl[x] || {}, gp = (g.poi || {}).FII, lp = longPct(gp, "fi_l", "fi_s");
    return `<tr><td class="l">${new Date(x + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</td>
      <td class="l">${vTag(g.view?.short?.label)}</td><td class="l">${vTag(g.view?.swing?.label)}</td>
      <td>${netv(g.cash?.fii?.net)}</td><td>${netv(g.cash?.dii?.net)}</td>
      <td>${netv(g.fo?.idx_fut?.net)}</td><td>${lp == null ? "–" : lp.toFixed(1) + "%"}</td>
      <td>${netv(g.fo?.idx_opt?.net)}</td><td>${netv(g.fo?.stk_fut?.net)}</td><td>${g.idx?.nifty ? inr(g.idx.nifty) : "–"}</td></tr>`; }).join("");
  $("#fiiTables").innerHTML = `<h3>Last 10 sessions</h3><div class="tablewrap"><table class="grid"><thead><tr><th class="l">Day</th><th class="l">Short term</th><th class="l">Swing</th><th>FII cash</th><th>DII cash</th><th>FII idx fut</th><th>Idx fut long</th><th>FII idx opt</th><th>FII stk fut</th><th>NIFTY</th></tr></thead><tbody>${hist}</tbody></table></div>
    ${who ? `<h3>Who is long index futures</h3><div class="tablewrap"><table class="grid"><thead><tr><th class="l">Participant</th><th>Long</th><th>Short</th><th>Long %</th><th>Δ pp vs prev day</th></tr></thead><tbody>${who}</tbody></table></div>` : ""}`;
}
let fiiResize;
window.addEventListener("resize", () => { clearTimeout(fiiResize); fiiResize = setTimeout(() => { if (currentTab() === "fii") render(); }, 200); });

// ---------- Market News ----------
const NEWS_GROUPS = [["", "All"], ["India economy", "India economy"], ["India markets", "India markets"], ["US & global", "US & global"]];
const GROUP_CLS = { "India economy": "g-eco", "India markets": "g-mkt", "US & global": "g-glb" };
function ago(iso) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
async function renderNews() {
  if (!S.news) S.news = await getJSON(`data/news.json?${Math.floor(Date.now() / 600000)}`).catch(() => null);
  $("#newsView").innerHTML = [["key", "Key drivers"], ["all", "All headlines"]].map(([v, l]) => `<button data-v="${v}" class="${S.newsView === v ? "on" : ""}">${l}</button>`).join("");
  $("#newsGroup").innerHTML = NEWS_GROUPS.map(([v, l]) => `<button data-g="${v}" class="${S.newsGroup === v ? "on" : ""}">${l}</button>`).join("");
  $("#newsView").querySelectorAll("button").forEach((b) => b.onclick = () => { S.newsView = b.dataset.v; render(); });
  $("#newsGroup").querySelectorAll("button").forEach((b) => b.onclick = () => { S.newsGroup = b.dataset.g; render(); });
  const out = $("#newsOut");
  if (!S.news || !S.news.items) { out.innerHTML = '<div class="empty">No news collected yet. The first update runs within the hour.</div>'; $("#newsNote").textContent = ""; return; }
  const q = $("#newsQ").value.trim().toLowerCase();
  let items = S.news.items.filter((n) => (!S.newsGroup || n.group === S.newsGroup) && (!q || n.t.toLowerCase().includes(q) || (n.themes || []).join(" ").toLowerCase().includes(q)));
  if (S.newsView === "key") items = items.filter((n) => n.key);
  else items = items.slice().sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  $("#newsNote").innerHTML = `Updated ${ago(S.news.updated)} · refreshed every hour, 8 AM – 11 PM. ` +
    (S.newsView === "key" ? "Key drivers: headlines about rates, inflation, growth, flows, currency, crude, US markets and similar, ranked by importance, how many outlets carry them, and how recent they are. Stock tips are left out." : "Every business headline from the last 48 hours, newest first.") +
    " Headlines link to the publisher's site.";
  if (!items.length) { out.innerHTML = '<div class="empty">Nothing matches.</div>'; return; }
  if (S.newsView === "key") {
    out.innerHTML = `<div class="nlist">${items.map((n) => `<article class="ncard">
      <div class="nhead"><span class="ngroup ${GROUP_CLS[n.group] || ""}">${esc(n.group)}</span>${(n.themes || []).slice(0, 3).map((t) => `<span class="ntheme">${esc(t)}</span>`).join("")}</div>
      <a class="ntitle" href="${esc(n.u)}" target="_blank" rel="noopener">${esc(n.t)}</a>
      ${n.desc ? `<div class="ndesc">${esc(n.desc)}</div>` : ""}
      <div class="nmeta">${esc(n.src)} · ${ago(n.ts)}${(n.also || []).length ? ` · also: ${n.also.map(([s, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(s)}</a>`).join(", ")}` : ""}</div>
    </article>`).join("")}</div>`;
  } else {
    out.innerHTML = `<div class="nrows">${items.map((n) => `<div class="nrow">
      <span class="ntime">${ago(n.ts)}</span><span class="ngroup ${GROUP_CLS[n.group] || ""}">${esc(n.group)}</span>
      <a href="${esc(n.u)}" target="_blank" rel="noopener">${esc(n.t)}</a><span class="nsrc">${esc(n.src)}${n.key ? " · ★" : ""}</span></div>`).join("")}</div>`;
  }
}

// ---------- FII/DII Adding ----------
const ADD_COLS = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}<span class="name">${esc(r.name)}</span>`, sv: (r) => r.sym },
  { key: "mcap", label: "MCap ₹cr", f: (r) => cr(r.mcap) },
  { key: "net", label: "Net ₹cr", f: (r) => netv(r.net), sv: (r) => r.net },
  { key: "buy", label: "Bought ₹cr", f: (r) => cr(r.buy) },
  { key: "sell", label: "Sold ₹cr", f: (r) => r.sell ? cr(r.sell) : '<span class="dim">–</span>' },
  { key: "pct", label: "Net % equity", f: (r) => r.pct == null ? '<span class="dim">–</span>' : `<span class="${r.pct >= 0 ? "up" : "down"}">${r.pct > 0 ? "+" : ""}${r.pct.toFixed(2)}%</span>` },
  { key: "nb", label: "Buyers", f: (r) => r.nb },
  { key: "days", label: "Deal days", f: (r) => r.days },
  { key: "last", label: "Last deal", l: 1, f: (r) => `<span class="dim">${esc(r.last.slice(8, 10) + "-" + r.last.slice(5, 7))}</span>` },
  { key: "who", label: "Institutions", l: 1, f: (r) => `<div class="who-list">${r.who}</div>`, sv: (r) => r.nb },
];
async function renderAdding() {
  const data = await loadInst();
  $("#addWin").innerHTML = [7, 30, 90].map((w) => `<button data-w="${w}" class="${S.addWin === w ? "on" : ""}">${w}D</button>`).join("");
  $("#addType").innerHTML = [["", "All"], ["FII", "FII"], ["DII", "DII"], ["Fund", "AIF/PMS"]]
    .map(([v, l]) => `<button data-t="${v}" class="${S.addType === v ? "on" : ""}">${l}</button>`).join("");
  $("#addWin").querySelectorAll("button").forEach((b) => b.onclick = () => { S.addWin = +b.dataset.w; render(); });
  $("#addType").querySelectorAll("button").forEach((b) => b.onclick = () => { S.addType = b.dataset.t; render(); });
  if (!data) { $("#addTable").innerHTML = '<tbody><tr><td class="empty">No deal history yet.</td></tr></tbody>'; return; }
  const to = new Date(data.to + "T00:00:00");
  const from = new Date(to - (S.addWin - 1) * 864e5).toISOString().slice(0, 10);
  const side = $("#addSide").value, min = +$("#addMin").value, q = $("#addQ").value.trim().toLowerCase();
  const agg = {};
  for (const [dt, kind, sym, client, sd, qty, price, val, type] of data.rows) {
    if (dt < from || (S.addType && type !== S.addType)) continue;
    const a = agg[sym] || (agg[sym] = { sym, name: data.names[sym] || "", buy: 0, sell: 0, nq: 0, buyers: {}, sellers: {}, d: new Set(), last: "", hit: false });
    const sign = sd === "BUY" ? 1 : -1;
    if (sign > 0) { a.buy += val; a.buyers[client] = [(a.buyers[client]?.[0] || 0) + val, type]; }
    else { a.sell += val; a.sellers[client] = [(a.sellers[client]?.[0] || 0) + val, type]; }
    a.nq += sign * qty; a.d.add(dt); if (dt > a.last) a.last = dt;
    if (q && client.toLowerCase().includes(q)) a.hit = true;
  }
  let rows = Object.values(agg).map((a) => {
    const net = +(a.buy - a.sell).toFixed(2), sh = data.shares[a.sym];
    const list = Object.entries(side === "buy" ? a.buyers : a.sellers).sort((x, y) => y[1][0] - x[1][0]);
    const who = list.slice(0, 3).map(([c, [v, t]]) => `${esc(c.length > 34 ? c.slice(0, 33) + "…" : c)}${badge(t)} <span class="dim">₹${cr(v)}</span>`).join("<br>") +
      (list.length > 3 ? `<br><span class="dim">+${list.length - 3} more</span>` : "");
    return { sym: a.sym, name: a.name, mcap: data.mcap[a.sym], buy: +a.buy.toFixed(2), sell: +a.sell.toFixed(2), net,
      pct: sh ? a.nq / sh * 100 : null, nb: Object.keys(a.buyers).length, days: a.d.size, last: a.last, who, hit: a.hit };
  });
  rows = rows.filter((r) => (side === "buy" ? r.net > 0 : r.net < 0) && Math.abs(r.net) >= min &&
    (!q || r.sym.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || r.hit));
  $("#addNote").innerHTML = `${rows.length} stocks with institutional net ${side === "buy" ? "buying" : "selling"} in bulk/block deals, ${niceDate(from)} to ${niceDate(data.to)}. ` +
    `Only large trades are reported as bulk/block deals (over 0.5% of a company's shares in a day, or ₹10 cr+ block trades), so most institutional buying in large caps never shows up here. ` +
    `Institution type is guessed from the client name; HFT/prop desks are excluded.`;
  if (side === "sell") { const st = S.sort.add; if (!st || st.key === "net") S.sort.add = { key: "net", asc: true }; }
  else if (S.sort.add && S.sort.add.key === "net" && S.sort.add.asc) S.sort.add = { key: "net", asc: false };
  table($("#addTable"), "add", ADD_COLS, rows, ["net", false]);
}

// ---------- sortable table ----------
function table(el, id, cols, rows, defSort) {
  const st = S.sort[id] || (S.sort[id] = { key: defSort[0], asc: defSort[1] });
  const col = cols.find((c) => c.key === st.key) || cols[0];
  const val = col.sv || ((r) => r[col.key]);
  rows = rows.slice().sort((a, b) => {
    let x = val(a), y = val(b);
    if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
    if (typeof x === "string") return st.asc ? x.localeCompare(y) : y.localeCompare(x);
    return st.asc ? x - y : y - x;
  });
  const th = cols.map((c) => `<th data-k="${c.key}" class="${c.l ? "l " : ""}${c.key === st.key ? "sorted" + (st.asc ? " asc" : "") : ""}">${c.label}</th>`).join("");
  const body = rows.length ? rows.map((r) => "<tr>" + cols.map((c) => `<td class="${c.l ? "l" : ""}">${c.f ? c.f(r) : esc(r[c.key] ?? "–")}</td>`).join("") + "</tr>").join("")
    : `<tr><td colspan="${cols.length}" class="empty">Nothing to show for this selection.</td></tr>`;
  el.innerHTML = `<thead><tr>${th}</tr></thead><tbody>${body}</tbody>`;
  el.querySelectorAll("th").forEach((h) => h.onclick = () => {
    const k = h.dataset.k;
    S.sort[id] = st.key === k ? { key: k, asc: !st.asc } : { key: k, asc: false };
    render();
  });
}

// ---------- Today ----------
function renderToday(day) {
  const pn = $("#partialNote");
  if (pn) pn.innerHTML = (S.index.partial || []).includes(S.date)
    ? `<div class="partial">Partial day: filings up to the 2 PM refresh. The full day, results filed after market hours and FII/DII figures arrive with the end-of-day refresh.</div>` : "";
  const ann = day.announcements || [];
  const counts = Object.fromEntries(TAGS.map(([t]) => [t, 0]));
  ann.forEach((a) => counts[a.tag] = (counts[a.tag] || 0) + 1);
  const resCount = (day.results || []).length;
  $("#tiles").innerHTML = TAGS.filter(([t]) => t !== "Other").map(([t, l]) => {
    const n = t === "Results" ? Math.max(resCount, counts[t]) : counts[t];
    return `<button class="tile ${S.tag === t ? "on" : ""}" data-t="${t}" style="--c:var(--t-${t})"><div class="n">${n}</div><div class="l">${l}</div></button>`;
  }).join("");
  $("#tiles").querySelectorAll(".tile").forEach((b) => b.onclick = () => {
    const t = b.dataset.t;
    if (t === "Results" && resCount) { location.hash = "#results"; return; }
    S.tag = S.tag === t ? null : t; render();
  });
  const q = $("#todayQ").value.trim().toLowerCase();
  const showOther = $("#showOther").checked;
  const order = Object.fromEntries(TAGS.map(([t], i) => [t, i]));
  let items = ann.filter((a) => (S.tag ? a.tag === S.tag : (showOther || a.tag !== "Other")))
    .filter((a) => !q || (a.sym || "").toLowerCase().includes(q) || (a.name || "").toLowerCase().includes(q));
  items.sort((a, b) => (order[a.tag] - order[b.tag]) || ((b.pct_mcap || 0) - (a.pct_mcap || 0)) || String(b.time).localeCompare(String(a.time)));
  const label = Object.fromEntries(TAGS);
  $("#feed").innerHTML = items.length ? items.slice(0, 400).map((a) => {
    const chips = [];
    if (a.value_cr) chips.push(`<span class="chip">₹${cr(a.value_cr)} cr</span>`);
    else if (a.value_raw) chips.push(`<span class="chip">${esc(a.value_raw)}</span>`);
    if (a.pct_mcap) chips.push(`<span class="chip ${a.pct_mcap >= 10 ? "hot" : ""}">${a.pct_mcap.toFixed(1)}% of MCap</span>`);
    if (a.mcap) chips.push(`<span class="chip">MCap ₹${cr(a.mcap)} cr</span>`);
    if (a.dir) chips.push(`<span class="chip" style="color:var(--${a.dir === "up" ? "up" : "down"})">${a.dir === "up" ? "Upgrade" : "Downgrade"}</span>`);
    return `<article class="card" style="--c:var(--t-${a.tag})">
      <div class="head"><span class="pill">${label[a.tag] || a.tag}</span>${symLink(a.sym)}<span class="co">${esc(a.name)}</span><span class="time">${timeOf(a.time)}</span></div>
      <div class="subj">${esc(a.subj)}</div>
      ${a.text ? `<div class="txt">${esc(a.text)}</div>` : ""}
      <div class="chips">${chips.join("")}${a.pdf ? `<a class="pdf" href="${esc(a.pdf)}" target="_blank" rel="noopener">Filing ↗</a>` : ""}</div>
    </article>`;
  }).join("") : `<div class="empty">No ${S.tag ? label[S.tag].toLowerCase() : "tagged filings"} on this day${showOther ? "" : ". Tick “Show routine filings” to see everything"}.</div>`;
}

// ---------- Results ----------
const RES_COLS = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}<span class="name">${esc(r.name)}</span>`, sv: (r) => r.sym },
  { key: "mcap", label: "MCap ₹cr", f: (r) => cr(r.mcap) },
  { key: "rev", label: "Revenue ₹cr", f: (r) => cr(r.rev) },
  { key: "rev_yoy", label: "Rev YoY", f: (r) => pct(r.rev_yoy) },
  { key: "rev_qoq", label: "Rev QoQ", f: (r) => pct(r.rev_qoq) },
  { key: "pat", label: "PAT ₹cr", f: (r) => cr(r.pat) },
  { key: "pat_yoy", label: "PAT YoY", f: (r) => pct(r.pat_yoy) },
  { key: "pat_qoq", label: "PAT QoQ", f: (r) => pct(r.pat_qoq) },
  { key: "eps", label: "EPS ₹", f: (r) => r.eps == null ? "–" : inr(r.eps, 2) },
  { key: "pe", label: "TTM P/E", f: (r) => peCell(r.pe), sv: (r) => r.pe == null || r.pe === -1 ? null : r.pe },
  { key: "rpe", label: "Run-rate P/E", f: (r) => peCell(r.rpe), sv: (r) => r.rpe == null || r.rpe === -1 ? null : r.rpe },
  { key: "verdict", label: "Verdict", f: (r) => r.verdict ? `<span class="verdict v-${r.verdict}">${r.verdict}</span>` : '<span class="dim">–</span>' },
  { key: "nature", label: "Basis", l: 1, f: (r) => `<span class="dim">${esc((r.nature || "").slice(0, 4))}${r.revision ? " · rev" : ""}</span>` },
  { key: "filed", label: "Filed", l: 1, f: (r) => `<span class="dim">${esc(String(r.filed || "").slice(0, 11))}</span>`, sv: (r) => String(r.filed || "") },
];
async function renderResults(day) {
  const qes = (S.index.results_qe || []).slice(0, 3);
  $("#resScope").innerHTML = `<button data-s="day" class="${S.resScope === "day" ? "on" : ""}">This day</button>` +
    qes.map((q) => `<button data-s="${q}" class="${S.resScope === q ? "on" : ""}">${qLabel(q)} season</button>`).join("");
  $("#resScope").querySelectorAll("button").forEach((b) => b.onclick = () => { S.resScope = b.dataset.s; render(); });
  let rows;
  if (S.resScope === "day") rows = day.results || [];
  else rows = Object.values((await loadSeason("results", S.resScope)).rows || {});
  const total = rows.length;
  const funds = {};
  await Promise.all(rows.map(async (r) => { funds[r.sym] = await loadFund(r.sym).catch(() => null); }));
  rows = rows.map((r) => ({ ...r, pe: peOf(r.sym, funds[r.sym]), rpe: runRatePe(r.sym, funds[r.sym], r.pat, r.eps) }));
  const cap = +$("#resCap").value, v = $("#resVerdict").value, q = $("#resQ").value.trim().toLowerCase();
  rows = rows.filter((r) => (!cap || (r.mcap ?? 0) >= cap) && (!v || r.verdict === v) &&
    (!q || r.sym.toLowerCase().includes(q) || (r.name || "").toLowerCase().includes(q)));
  $("#resNote").innerHTML = `${rows.length} of ${total} companies. Quarter figures in ₹ crore; consolidated where filed, else standalone. ` +
    `Verdict: <b>Strong</b> = PAT YoY ≥ 15% and revenue YoY ≥ 10%; <b>Weak</b> = PAT or revenue down YoY. ` +
    `<b>TTM P/E</b> = market cap at the latest close ÷ net profit of the last 4 quarters (blank until 4 quarters are on file). ` +
    `<b>Run-rate P/E</b> = market cap ÷ (this quarter's profit × 4), a rough forward view; seasonal businesses and one-off gains distort it.` +
    (cap ? " Companies without a known market cap are hidden by the MCap filter." : "");
  table($("#resTable"), "res", RES_COLS, rows, ["pat_yoy", false]);
}

// ---------- Holdings ----------
const H_COLS = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}<span class="name">${esc(r.name)}</span>`, sv: (r) => r.sym },
  { key: "qe", label: "Quarter", l: 1, f: (r) => qLabel(r.qe) },
  { key: "promoter", label: "Promoter %", f: (r) => r.promoter == null ? "–" : r.promoter.toFixed(2) },
  { key: "promoter_chg", label: "Δ pp", f: (r) => pp(r.promoter_chg) },
  { key: "fii", label: "FII %", f: (r) => r.fii == null ? "–" : r.fii.toFixed(2) },
  { key: "fii_chg", label: "Δ pp", f: (r) => pp(r.fii_chg) },
  { key: "dii", label: "DII %", f: (r) => r.dii == null ? "–" : r.dii.toFixed(2) },
  { key: "dii_chg", label: "Δ pp", f: (r) => pp(r.dii_chg) },
  { key: "mf", label: "MF %", f: (r) => r.mf == null ? "–" : r.mf.toFixed(2) },
  { key: "mf_chg", label: "Δ pp", f: (r) => pp(r.mf_chg) },
  { key: "public", label: "Public %", f: (r) => r.public == null ? "–" : r.public.toFixed(2) },
];
async function renderHoldings(day) {
  const qes = (S.index.holdings_qe || []).slice(0, 2);
  $("#holdScope").innerHTML = `<button data-s="day" class="${S.holdScope === "day" ? "on" : ""}">Filed this day</button>` +
    qes.map((q) => `<button data-s="${q}" class="${S.holdScope === q ? "on" : ""}">${qLabel(q)}</button>`).join("");
  $("#holdScope").querySelectorAll("button").forEach((b) => b.onclick = () => { S.holdScope = b.dataset.s; render(); });
  let rows = S.holdScope === "day" ? (day.holdings || []) : Object.values((await loadSeason("holdings", S.holdScope)).rows || {});
  const min = +$("#holdMin").value, q = $("#holdQ").value.trim().toLowerCase();
  rows = rows.filter((r) => (!min || ["fii_chg", "dii_chg", "mf_chg", "promoter_chg"].some((k) => Math.abs(r[k] || 0) >= min)) &&
    (!q || r.sym.toLowerCase().includes(q) || (r.name || "").toLowerCase().includes(q)));
  table($("#holdTable"), "hold", H_COLS, rows, ["fii_chg", false]);
}

// ---------- Deals ----------
const D_COLS = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}<span class="name">${esc(r.name)}</span>`, sv: (r) => r.sym },
  { key: "client", label: "Client", l: 1, f: (r) => esc(r.client) + badge(r.itype) },
  { key: "side", label: "Side", l: 1, f: (r) => `<span class="${r.side === "BUY" ? "up" : "down"}">${esc(r.side)}</span>` },
  { key: "value_cr", label: "Value ₹cr", f: (r) => cr(r.value_cr) },
  { key: "qty", label: "Qty", f: (r) => inr(r.qty) },
  { key: "price", label: "Price ₹", f: (r) => inr(r.price, 2) },
  { key: "kind", label: "Type", l: 1, f: (r) => esc(r.kind) },
];
function renderDeals(day) {
  const inst = $("#instOnly").checked, side = $("#dealSide").value, q = $("#dealQ").value.trim().toLowerCase();
  const rows = (day.deals || []).filter((r) => (!inst || r.inst) && (!side || r.side === side) &&
    (!q || r.sym.toLowerCase().includes(q) || r.client.toLowerCase().includes(q)));
  table($("#dealTable"), "deal", D_COLS, rows, ["value_cr", false]);
}

// ---------- Stock fundamentals ----------
S.fund = {}; S.prices = null;
const fundLoads = {};
async function loadFund(sym) {
  const c = /^[A-Z]/i.test(sym) ? sym[0].toUpperCase() : "0";
  // share one download per file even when many rows ask at once
  fundLoads[c] = fundLoads[c] || getJSON(`data/fund/${c}.json`).catch(() => ({}));
  fundLoads.prices = fundLoads.prices || getJSON("data/fund/prices.json").catch(() => ({ p: {} }));
  S.fund[c] = await fundLoads[c];
  S.prices = await fundLoads.prices;
  return S.fund[c][sym] || null;
}
// P/E = market cap / 12-month net profit (price / 12-month EPS when the share count is missing).
// Returns -1 for a 12-month loss, null when there aren't 4 quarters or no price.
function peOf(sym, f) {
  const px = S.prices?.p?.[sym], t = (f || {}).ttm || {};
  if (!f || !px) return null;
  const mcap = f.sh ? f.sh * px / 1e7 : null;
  const base = mcap ? t.pat : t.eps;
  if (base == null) return null;
  if (base <= 0) return -1;
  return mcap ? mcap / t.pat : px / t.eps;
}
const peCell = (v) => v === -1 ? '<span class="down">Loss</span>' : num1(v);
// Run-rate P/E = market cap / (this quarter's profit x 4): a simple forward-looking proxy
function runRatePe(sym, f, pat, eps) {
  const px = S.prices?.p?.[sym];
  if (!px) return null;
  const mcap = f && f.sh ? f.sh * px / 1e7 : null;
  const base = mcap ? pat : eps;
  if (base == null) return null;
  if (base <= 0) return -1;
  return mcap ? mcap / (pat * 4) : px / (eps * 4);
}
const ratio = (a, b) => (a == null || b == null || b === 0) ? null : a / b;
const grow = (a, b) => (a == null || b == null || b === 0) ? null : (a - b) / Math.abs(b) * 100;
const num1 = (v, d = 1) => v == null || !isFinite(v) ? '<span class="dim">–</span>' : inr(v, d);
const ptsChg = (v) => v == null || !isFinite(v) ? '<span class="dim">–</span>' :
  `<span class="${v > 0 ? "up" : v < 0 ? "down" : "dim"}">${v > 0 ? "+" : ""}${v.toFixed(1)} pts</span>`;
const shortDate = (iso) => iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
function ytdLabel(p) {
  if (!p?.s || !p?.e) return "";
  const m = Math.round((new Date(p.e) - new Date(p.s)) / 864e5 / 30.44);
  const e = new Date(p.e + "T00:00:00"); const fy = e.getMonth() + 1 >= 4 ? e.getFullYear() + 1 : e.getFullYear();
  return `${m === 6 ? "H1" : m === 9 ? "9M" : m === 12 ? "FY" : m + "M"} FY${String(fy).slice(2)}`;
}
// tiles for banks and lenders: valuation on book value, return on equity, asset quality
function finTiles(fc, mcap, t, q, tile) {
  const dim = '<span class="dim">–</span>', bs = fc.bs || {}, old = fc.bs_py || {};
  const asOf = bs.e ? `book value at ${shortDate(bs.e)}` : "needs a balance sheet";
  const pat12 = t.pat != null ? t.pat : (q.pat != null ? q.pat * 4 : null);
  const patNote = t.pat != null ? "last 4 quarters" : "latest quarter × 4";
  const pb = mcap && bs.nw > 0 ? mcap / bs.nw : null;
  const roe = pat12 != null && bs.nw > 0 ? pat12 / bs.nw * 100 : null;
  const roa = pat12 != null && bs.ta > 0 ? pat12 / bs.ta * 100 : null;
  const p2 = (v) => v == null ? dim : inr(v, 2) + "%";
  const loanG = grow(bs.adv, old.adv);
  let h = tile("Price / Book", num1(pb, 2), asOf) +
    tile("ROE", roe == null ? dim : inr(roe, 1) + "%", roe == null ? "" : `profit of ${patNote} ÷ net worth`) +
    tile("ROA", p2(roa), roa == null ? "" : "profit ÷ total assets");
  if (fc.k === "bank") {
    const r = fc.r || {};
    h += tile("Gross NPA", p2(r.gnpa), "bank only") + tile("Net NPA", p2(r.nnpa), "bank only") +
      tile("CET1 capital", p2(r.cet1), r.t1 != null && r.t1 !== r.cet1 ? `Tier 1 ${inr(r.t1, 2)}%` : "core equity ÷ risk-weighted assets");
  } else {
    const cc = fc.q?.prov != null && bs.adv > 0 ? fc.q.prov * 4 / bs.adv * 100 : null;
    const lev = bs.bor != null && bs.nw > 0 ? bs.bor / bs.nw : null;
    h += tile("Credit cost", p2(cc), "quarter's impairment × 4 ÷ loans") +
      tile("Borrowings / Equity", lev == null ? dim : inr(lev, 1) + "×", bs.e ? `at ${shortDate(bs.e)}` : "");
  }
  h += tile(fc.k === "bank" ? "Advances ₹cr" : "Loans ₹cr", bs.adv == null ? dim : cr(Math.round(bs.adv)),
    loanG == null ? (bs.e ? `at ${shortDate(bs.e)}` : "") : `${loanG > 0 ? "+" : ""}${inr(loanG, 1)}% in a year`);
  if (fc.k === "bank" && bs.dep != null) {
    const depG = grow(bs.dep, old.dep);
    h += tile("Deposits ₹cr", cr(Math.round(bs.dep)), depG == null ? "" : `${depG > 0 ? "+" : ""}${inr(depG, 1)}% in a year`);
  }
  return h;
}
function fundSection(sym, f) {
  if (!f) return `<h3>Fundamentals</h3><div class="empty fund-empty">Not collected yet for ${esc(sym)} — the desk is reading every company's latest results filing over the next few evenings.</div>`;
  const px = S.prices?.p?.[sym], pxDate = S.prices?.d;
  const q = f.q || {}, pq = f.pq || {}, py = f.py || {}, t = f.ttm || {};
  const mcap = f.sh && px ? f.sh * px / 1e7 : null;
  // banks and lenders (NBFCs, housing finance) get their own tiles and rows (collector/finco.py)
  const fc = f.fc && f.fc.k && f.fc.qe === f.qe ? f.fc : null, fin = !!fc, bank = fin && fc.k === "bank";
  // P/E = market cap / 12-month net profit (falls back to price / 12-month EPS without a share count)
  const pe = mcap && t.pat > 0 ? mcap / t.pat : (!mcap && px && t.eps > 0 ? px / t.eps : null);
  const ps = mcap && t.rev > 0 ? mcap / t.rev : null;
  const tile = (label, val, note = "") => `<div class="ftile"><div class="fl">${label}</div><div class="fv">${val}</div>${note ? `<div class="fn">${note}</div>` : ""}</div>`;
  let peTxt = num1(pe), peNote = "last 4 quarters";
  if (px && (mcap ? t.pat : t.eps) != null && (mcap ? t.pat : t.eps) <= 0) { peTxt = '<span class="down">Loss</span>'; peNote = "12-month loss"; }
  else if (t.pat == null && t.eps == null) peNote = "needs 4 quarters";
  let h = `<h3>Fundamentals</h3><div class="fund-meta">${qLabel(f.qe)} results, ${esc((f.nat || "").toLowerCase())}${f.filed ? ` · filed ${esc(String(f.filed).slice(0, 11))}` : ""}${f.x ? ` · <a href="${esc(f.x)}" target="_blank" rel="noopener">filing ↗</a>` : ""}</div>`;
  h += `<div class="ftiles">` +
    tile("Price ₹", num1(px, 2), pxDate ? `close ${shortDate(pxDate)}` : "") +
    tile("Market cap ₹cr", mcap == null ? '<span class="dim">–</span>' : cr(Math.round(mcap))) +
    tile("P/E", peTxt, peNote) +
    tile("Run-rate P/E", peCell(runRatePe(sym, f, q.pat, q.eps)), `${f.qe ? qLabel(f.qe) : "latest quarter"} profit × 4`) +
    (fin ? finTiles(fc, mcap, t, q, tile) :
      tile("Mcap / Sales", num1(ps, 2), ps == null && t.rev == null ? "needs 4 quarters" : "last 4 quarters") +
      tile("EPS ₹ (12 m)", num1(t.eps, 2)) +
      tile("Sales ₹cr (12 m)", t.rev == null ? '<span class="dim">–</span>' : cr(t.rev))) + `</div>`;

  // quarter table: latest, previous, year-ago, QoQ, YoY
  const opm = (p) => f.finco ? null : ratio(p.op, p.rev) == null ? null : ratio(p.op, p.rev) * 100;
  const npm = (p) => ratio(p.pat, p.rev) == null ? null : ratio(p.pat, p.rev) * 100;
  const prevQ = pq.e ? qLabel(pq.e) : "Previous qtr", yaQ = py.e ? qLabel(py.e) : "Year ago";
  const row = (label, get, fmt, chg) => {
    const a = get(q), b = get(pq), c = get(py);
    return `<tr><td>${label}</td><td>${fmt(a)}</td><td>${fmt(b)}</td><td>${fmt(c)}</td><td>${chg(a, b)}</td><td>${chg(a, c)}</td></tr>`;
  };
  const crf = (v) => v == null ? '<span class="dim">–</span>' : cr(v);
  const pctf = (v) => v == null ? '<span class="dim">–</span>' : inr(v, 1) + "%";
  const g = (a, b) => pct(grow(a, b) == null ? null : Math.round(grow(a, b) * 10) / 10);
  const d = (a, b) => ptsChg(a == null || b == null ? null : a - b);
  // rows from the bank / lender record; inv() flips the colour where a rise is bad (provisions, NPAs, costs)
  const inv = (fn) => (a, b) => fn(a, b).replace(/class="(up|down)"/, (m, c) => `class="${c === "up" ? "down" : "up"}"`);
  const cells = (label, a, b, c, fmt, chg) => `<tr><td>${label}</td><td>${fmt(a)}</td><td>${fmt(b)}</td><td>${fmt(c)}</td><td>${chg(a, b)}</td><td>${chg(a, c)}</td></tr>`;
  const frow = (label, k, fmt, chg) => cells(label, fc.q?.[k], fc.pq?.[k], fc.py?.[k], fmt, chg);
  const pct2 = (v) => v == null ? '<span class="dim">–</span>' : inr(v, 2) + "%";
  const rrow = (label, k, chg) => cells(label, fc.r?.[k], fc.rpq?.[k], fc.rpy?.[k], k === "cti" ? pctf : pct2, chg);
  h += `<div class="tablewrap"><table class="grid fund-q"><thead><tr><th>₹ crore</th><th>${qLabel(f.qe)}</th><th>${prevQ}</th><th>${yaQ}</th><th>QoQ</th><th>YoY</th></tr></thead><tbody>` +
    row(bank ? "Interest earned" : fin ? "Revenue" : "Sales", (p) => p.rev, crf, g) +
    (f.finco ? "" : row("Operating profit", (p) => p.op, crf, g) + row("OPM", opm, pctf, d)) +
    (fin ? frow("Net interest income", "nii", crf, g) + frow("Profit before provisions", "ppop", crf, g) +
      frow(bank ? "Provisions" : "Impairment (credit cost)", "prov", crf, inv(g)) : "") +
    row("Net profit", (p) => p.pat, crf, g) +
    (fin ? (bank ? rrow("Cost-to-income <span class=\"dim\">(bank only)</span>", "cti", inv(d)) : frow("Cost-to-income", "cti", pctf, inv(d))) +
      (bank ? rrow("Gross NPA", "gnpa", inv(d)) + rrow("Net NPA", "nnpa", inv(d)) + rrow("CET1 capital", "cet1", d) : "")
      : row("NPM", npm, pctf, d)) +
    row("EPS ₹", (p) => p.eps, (v) => num1(v, 2), (a, b) => {
      // a split or bonus issue changes EPS but not profit: hide EPS growth that disagrees with profit growth
      const ge = grow(a, b), gp = grow(q.pat, a === q.eps && b === pq.eps ? pq.pat : py.pat);
      return ge != null && gp != null && Math.abs(ge - gp) > 25 ? '<span class="dim" title="Share count changed (split, bonus or new shares)">n/c</span>' : g(a, b);
    }) + `</tbody></table></div>`;
  if (fin) h += `<div class="fund-note">${bank
    ? "Bank: net interest income = interest earned − interest paid. Gross / Net NPA, CET1 capital and the bank-only cost-to-income are from the bank's standalone filing (consolidated filings do not carry them)."
    : "Lender: net interest income = interest income − finance costs. Profit before provisions = profit before tax + impairment. Gross NPA / stage 3 and capital adequacy are not in the NBFC filing format."}
    Cost-to-income = operating costs ÷ (net interest income + other income); lower is better. A rise in provisions, NPAs or costs is shown in red.</div>`;
  else if (f.finco) h += `<div class="fund-note">Bank / lender / insurer format: operating profit and OPM are not meaningful here, so they are left out.</div>`;

  // year to date and 12 months
  const y = f.ytd, yp = f.ytd_py;
  const bits = [];
  if (y && yp) bits.push(`<b>${ytdLabel(y)}</b> vs ${ytdLabel(yp)}: ${fin ? "revenue" : "sales"} ${g(y.rev, yp.rev)}, net profit ${g(y.pat, yp.pat)}`
    + (!f.finco && y.op != null ? `, OPM ${pctf(opm(y))} (${d(opm(y), opm(yp))})` : ""));
  if (t.pat != null) bits.push(`<b>Last 12 months</b>: ${fin ? "revenue" : "sales"} ₹${cr(t.rev)} cr, net profit ₹${cr(t.pat)} cr` + (fin ? "" : `, NPM ${pctf(ratio(t.pat, t.rev) * 100)}`));
  if (bits.length) h += `<div class="fund-lines">${bits.map((b) => `<div>${b}</div>`).join("")}</div>`;

  // sales / profit trend from the quarter series
  if ((f.qs || []).length >= 2) {
    const calc = f.qs.some((r) => r.calc);
    h += `<div class="cgrid qtrend">
      <div class="ccard"><div class="chead"><h4>Sales · ₹ cr</h4></div><p class="csub">Last ${f.qs.length} quarters${calc ? " · * calculated from yearly totals" : ""}</p><div class="chart" id="qsRev"></div></div>
      <div class="ccard"><div class="chead"><h4>Net profit (PAT) · ₹ cr</h4></div><p class="csub">Last ${f.qs.length} quarters, ${esc((f.nat || "").toLowerCase())}</p><div class="chart" id="qsPat"></div></div>
      <div class="ccard"><div class="chead"><h4>Margins · %</h4><div class="legend">${f.finco ? "" : '<span><i style="background:var(--c1)"></i>OPM</span>'}<span><i style="background:var(--c2)"></i>NPM</span></div></div>
        <p class="csub">${f.finco ? "Net profit ÷ income. Operating margin isn't meaningful for banks, NBFCs and insurers." : "OPM = operating profit ÷ sales · NPM = net profit ÷ sales"}</p><div class="chart" id="qsMargin"></div></div>
      <div class="ccard"><div class="chead"><h4>Price &amp; P/E</h4><div class="legend"><span><i style="background:var(--c1)"></i>Price ₹ (left)</span><span><i style="background:var(--c2)"></i>TTM P/E (right)</span></div></div>
        <p class="csub" id="qsPeSub">Daily close · P/E = price ÷ EPS of the last 4 quarters filed by that day</p><div class="chart" id="qsPe"></div></div>
    </div>`;
  }

  // quality checks on the latest quarter
  const flags = [];
  const flag = (warn, text, tip) => flags.push(`<span class="fflag ${warn ? "warn" : "ok"}" title="${esc(tip)}">${warn ? "⚠ " : ""}${text}</span>`);
  if (q.pbt > 0 && q.oi != null && !f.finco) {
    const s = q.oi / q.pbt * 100;
    flag(s > 30, `Other income ${inr(s, 0)}% of profit before tax`, "Above 30% means a big part of profit is not from the core business (treasury income, one-offs).");
  }
  if (q.pbt > 0 && q.tax != null) {
    const r = q.tax / q.pbt * 100;
    flag(r < 15 || r > 40, `Tax rate ${inr(r, 0)}%`, "Normal is about 25%. Much lower or higher usually means one-off tax items that flatter or hurt the profit.");
  } else if (q.pbt != null && q.pbt <= 0) flag(true, "Loss before tax", "The company made a loss before tax this quarter.");
  if (!f.finco && q.fin != null && q.pbt != null) {
    if (q.fin <= Math.max(0.5, (q.rev || 0) * 0.005)) flag(false, "Almost no interest cost", "Finance cost below 0.5% of sales: little or no debt.");
    else { const ic = (q.pbt + q.fin) / q.fin; flag(ic < 2, `Interest cover ${inr(ic, 1)}×`, "(Profit before tax + interest) ÷ interest. Below 2× means debt is heavy for the profit."); }
  }
  if (q.exc && q.pbt) {
    const s = Math.abs(q.exc) / Math.abs(q.pbt) * 100;
    if (s >= 10) flag(true, `Exceptional items ₹${cr(q.exc)} cr (${inr(s, 0)}% of PBT)`, "One-off gains or losses: compare profit growth without them.");
  }
  if (flags.length) h += `<div class="fflags">${flags.join("")}</div>`;
  h += `<div class="fund-note">From the company's results filing. Operating profit = sales − operating costs (before other income, interest and depreciation). P/E and Mcap/Sales use the last 4 quarters and the latest close; run-rate P/E uses the latest quarter's net profit × 4, so one unusually strong or weak quarter (or a one-off gain) distorts it; numbers are read automatically, so open the filing before acting.</div>`;
  return h;
}

// ---------- Company profile + policy news (Stock page) ----------
S.prof = {}; S.policy = undefined;
const profLoads = {};
async function loadProfile(sym) {
  const c = /^[A-Z]/i.test(sym) ? sym[0].toUpperCase() : "0";
  profLoads[c] = profLoads[c] || getJSON(`data/profiles/${c}.json`).catch(() => ({}));
  S.prof[c] = await profLoads[c];
  return S.prof[c][sym] || null;
}
async function loadPolicy() {
  if (S.policy === undefined) S.policy = await getJSON(`data/policy.json?${Math.floor(Date.now() / 3600000)}`).catch(() => null);
  return S.policy;
}
function aboutSection(p) {
  if (!p || !(p.ind || p.th || p.d)) return "";
  const tags = [p.th ? `<span class="ptag theme" title="Theme used on the Ideas tab">${esc(p.th)}</span>` : "",
    p.ind ? `<span class="ptag" title="NSE basic industry">${esc(p.ind)}</span>` : ""].join("");
  return `<div class="about">${tags ? `<div class="ptags">${tags}</div>` : ""}
    ${p.d ? `<p class="pdesc">${esc(p.d)}</p><div class="fund-note">AI-written summary (Google Gemini) from general knowledge, not from a filing; it can be wrong or out of date.</div>`
      : `<div class="fund-note">Description not written yet.</div>`}</div>`;
}
function policySection(p, pol) {
  if (!pol || !pol.items || !p) return "";
  const mine = Object.entries(pol.topics || {}).filter(([, v]) => (p.ind && (v.inds || []).includes(p.ind)) || (p.th && (v.themes || []).includes(p.th)));
  if (!mine.length) return "";
  // narrow topics (matched on this stock's own industry) first, then theme-wide ones
  const rank = Object.fromEntries(mine.map(([n, v]) => [n, p.ind && (v.inds || []).includes(p.ind) ? 0 : 1]));
  const items = pol.items.filter((n) => n.topics.some((t) => t in rank))
    .map((n) => ({ ...n, r: Math.min(...n.topics.filter((t) => t in rank).map((t) => rank[t])) }))
    .sort((a, b) => a.r - b.r || String(b.ts).localeCompare(String(a.ts))).slice(0, 12);
  const LEAN = { up: ['<span class="plean up" title="Wording suggests support for the sector (a guess from the headline)">possible tailwind</span>'],
    down: ['<span class="plean down" title="Wording suggests pressure on the sector (a guess from the headline)">possible headwind</span>'] };
  let h = `<h3>Policy &amp; Budget watch</h3><div class="fund-meta">${mine.map(([n]) => esc(n)).join(" · ")} · government and regulator headlines from the last ${pol.keep_days || 75} days · updated ${ago(pol.updated)}</div>`;
  if (!items.length) return h + `<div class="empty fund-empty">No policy or Budget headlines matched for this sector yet.</div>`;
  h += `<div class="prows">${items.map((n) => `<div class="prow">
      <span class="ntime">${ago(n.ts)}</span>
      <a href="${esc(n.u)}" target="_blank" rel="noopener">${esc(n.t)}</a>
      ${n.lean ? LEAN[n.lean][0] : ""}<span class="nsrc">${esc(n.src)}${n.n ? ` +${n.n - 1}` : ""} · ${esc(n.topics.filter((t) => t in rank).join(", "))}</span></div>`).join("")}</div>`;
  return h + `<div class="fund-note">Sector-level headlines matched by keywords, not about this company specifically. “Tailwind / headwind” is a guess from the headline’s wording, not an estimate of the effect on earnings; open the article before acting.</div>`;
}

// ---------- Stock Screener filters (boxes above the stock page; Run lists the matching stocks) ----------
const SCR_MIN_MCAP = 500;                    // ₹ crore, same floor as the Ideas tab
const SCR_RR_PROFIT_YOY = 25, SCR_RR_SALES_YOY = 15;   // run-rate P/E rule, same as collector/ideas.py
const SCR_FIELDS = [   // box id, row key, "min" keeps rows at or above the number, "max" at or below
  ["scrRevQ", "rev_qoq", "min"], ["scrPatQ", "pat_qoq", "min"], ["scrRevY", "rev_yoy", "min"], ["scrPatY", "pat_yoy", "min"],
  ["scrCap", "mcap", "min"], ["scrPe", "pe", "max"], ["scrOpm", "opm", "min"], ["scrNpm", "npm", "min"],
];
// "Strong Growth" screener (decided 8 Dec 2026, Balanced): the latest quarter must be the best of the last 6 quarters in both
// sales and profit, beat the same quarter a year ago by these margins, and show wider operating and net margins.
const SG_REV_YOY = 20, SG_PAT_YOY = 30, SG_MARGIN_PTS = 2, SG_MIN_QTRS = 5;
const SCR_GFIELDS = [["scrGCapMin", "capMin", "mcap", "min"], ["scrGCapMax", "capMax", "mcap", "max"], ["scrGPeMin", "peMin", "pe", "min"], ["scrGPeMax", "peMax", "pe", "max"]];
const scrPrevQe = (qe) => { const d = new Date(qe + "T00:00:00Z"); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 2, 0)).toISOString().slice(0, 10); };
const scrYearAgo = (qe) => (+qe.slice(0, 4) - 1) + qe.slice(4);
const scrMonths = (p) => p?.s && p?.e ? Math.round((new Date(p.e) - new Date(p.s)) / 864e5 / 30.44) : null;
// profit growth YoY of the quarter before the latest one (as prev_quarter_yoy in collector/ideas.py)
function scrPrevPatYoy(f) {
  if (!f.qe) return null;
  const pqe = scrPrevQe(f.qe), qs = {};
  (f.qs || []).forEach((x) => { qs[x.e] = x; });
  const a = qs[pqe], b = qs[scrYearAgo(pqe)];
  if (a && b) return grow(a.pat, b.pat);
  const pq = f.pq, py = f.py, yp = f.ytd_py;
  if (pq && py && yp && scrMonths(yp) === 6 && yp.rev != null && py.rev != null && yp.rev - py.rev > 0)
    return yp.pat == null || py.pat == null ? null : grow(pq.pat, yp.pat - py.pat);
  return null;
}
// one row per stock: growth, margins and the P/E the Ideas tab uses (run-rate P/E = market cap ÷ last two quarters'
// profit × 2 when lower than the 12-month P/E and growth is proven; otherwise the 12-month P/E). pe -1 = loss.
function scrRow(sym, f, px) {
  const q = f.q || {}, pq = f.pq || {}, py = f.py || {}, t = f.ttm || {};
  const mcap = f.sh && px ? f.sh * px / 1e7 : null;
  const r1 = (v) => v == null || !isFinite(v) ? null : Math.round(v * 10) / 10;
  const patY = grow(q.pat, py.pat), revY = grow(q.rev, py.rev);
  const peTtm = mcap && t.pat ? mcap / t.pat : null;
  let peRr = null;
  const oneOff = q.pbt > 0 && ((q.oi || 0) / q.pbt > 0.5 || Math.abs(q.exc || 0) / q.pbt > 0.25);
  if (mcap && q.pat != null && pq.pat != null && (py.pat || 0) > 0 && (patY || 0) >= SCR_RR_PROFIT_YOY &&
      (scrPrevPatYoy(f) || 0) >= SCR_RR_PROFIT_YOY && (revY || 0) >= SCR_RR_SALES_YOY && !oneOff) {
    const rr = (q.pat + pq.pat) * 2;
    if (rr > 0) peRr = mcap / rr;
  }
  const useRr = peRr != null && (peTtm == null || peTtm < 0 || peRr < peTtm);
  const pe = useRr ? peRr : peTtm == null ? null : peTtm < 0 ? -1 : peTtm;
  return {
    sym, name: f.n || "", qe: f.qe || "", mcap: mcap == null ? null : Math.round(mcap), px, rr: useRr,
    rev: q.rev ?? null, pat: q.pat ?? null,
    rev_qoq: r1(grow(q.rev, pq.rev)), pat_qoq: r1(grow(q.pat, pq.pat)), rev_yoy: r1(revY), pat_yoy: r1(patY),
    pe, opm: f.finco ? null : r1(ratio(q.op, q.rev) == null ? null : ratio(q.op, q.rev) * 100),
    npm: r1(ratio(q.pat, q.rev) == null ? null : ratio(q.pat, q.rev) * 100),
    ...(({ sg, best, nq, opm_chg, npm_chg }) => ({ sg, best, nq, opm_chg: r1(opm_chg), npm_chg: r1(npm_chg) }))(scrGrowth(f, oneOff)),
  };
}
// Strong Growth test on the quarterly bars of the Sales / PAT / Margins charts (f.qs, up to 6 quarters).
// Returns the numbers for the table and sg = true when every rule passes.
function scrGrowth(f, oneOff) {
  const qs = f.qs || [], L = qs[qs.length - 1];
  const out = { sg: false, opm_ya: null, npm_ya: null, opm_chg: null, npm_chg: null, best: false, nq: qs.length };
  if (!L || L.e !== f.qe || f.finco) return out;                 // banks / lenders: no operating margin
  const ya = qs.find((x) => x.e === scrYearAgo(L.e)) || (f.py?.e === scrYearAgo(L.e) ? f.py : null);
  const m = (r, k) => r && r.rev > 0 && r[k] != null ? r[k] / r.rev * 100 : null;
  const prev = qs.slice(0, -1);
  out.best = prev.length > 0 && L.rev >= Math.max(...prev.map((x) => x.rev ?? -Infinity)) && L.pat >= Math.max(...prev.map((x) => x.pat ?? -Infinity));
  if (!ya) return out;
  out.opm_ya = m(ya, "op"); out.npm_ya = m(ya, "pat");
  const opm = m(L, "op"), npm = m(L, "pat");
  if (opm != null && out.opm_ya != null) out.opm_chg = opm - out.opm_ya;
  if (npm != null && out.npm_ya != null) out.npm_chg = npm - out.npm_ya;
  const revY = ya.rev > 0 ? (L.rev / ya.rev - 1) * 100 : null;
  const patY = ya.pat > 0 && L.pat > 0 ? (L.pat / ya.pat - 1) * 100 : null;   // growth from a loss does not count
  out.sg = qs.length >= SG_MIN_QTRS && out.best && !oneOff &&
    revY != null && revY >= SG_REV_YOY && patY != null && patY >= SG_PAT_YOY &&
    out.opm_chg != null && out.opm_chg >= SG_MARGIN_PTS && out.npm_chg != null && out.npm_chg >= SG_MARGIN_PTS;
  return out;
}
let scrLoad;
function scrUniverse() {
  // every stock's record (27 files, downloaded once on the first Run) plus the latest closing prices
  scrLoad = scrLoad || (async () => {
    const letters = ["0", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
    await Promise.all(letters.map((c) => loadFund(c === "0" ? "0" : c)));
    const rows = [];
    for (const c of letters) for (const [sym, f] of Object.entries(S.fund[c] || {})) {
      const r = scrRow(sym, f, S.prices?.p?.[sym]);
      if (r.mcap != null && r.mcap >= SCR_MIN_MCAP) rows.push(r);
    }
    return rows;
  })().catch((e) => { scrLoad = null; throw e; });
  return scrLoad;
}
const SCR_COLS = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}<span class="name">${esc(r.name)}</span>`, sv: (r) => r.sym },
  { key: "qe", label: "Quarter", l: 1, f: (r) => `<span class="dim">${r.qe ? qLabel(r.qe) : "–"}</span>` },
  { key: "mcap", label: "MCap ₹cr", f: (r) => cr(r.mcap) },
  { key: "rev", label: "Sales ₹cr", f: (r) => cr(r.rev) },
  { key: "rev_qoq", label: "Sales QoQ", f: (r) => pct(r.rev_qoq) },
  { key: "rev_yoy", label: "Sales YoY", f: (r) => pct(r.rev_yoy) },
  { key: "pat", label: "PAT ₹cr", f: (r) => cr(r.pat) },
  { key: "pat_qoq", label: "PAT QoQ", f: (r) => pct(r.pat_qoq) },
  { key: "pat_yoy", label: "PAT YoY", f: (r) => pct(r.pat_yoy) },
  { key: "pe", label: "P/E", f: (r) => peCell(r.pe) + (r.rr ? ' <span class="dim" title="Run-rate P/E: last two quarters\' profit × 2">rr</span>' : ""), sv: (r) => r.pe == null || r.pe === -1 ? null : r.pe },
  { key: "opm", label: "OPM %", f: (r) => num1(r.opm) },
  { key: "npm", label: "NPM %", f: (r) => num1(r.npm) },
];
const pts = (v) => v == null ? '<span class="dim">–</span>' : `<span class="${v >= 0 ? "up" : "down"}">${v > 0 ? "+" : ""}${inr(v, 1)} pts</span>`;
const SCR_GCOLS = [
  SCR_COLS[0], SCR_COLS[1], SCR_COLS[2], SCR_COLS.find((c) => c.key === "pe"),
  { key: "rev", label: "Sales ₹cr", f: (r) => cr(r.rev) },
  { key: "rev_yoy", label: "Sales YoY", f: (r) => pct(r.rev_yoy) },
  { key: "rev_qoq", label: "Sales QoQ", f: (r) => pct(r.rev_qoq) },
  { key: "pat", label: "PAT ₹cr", f: (r) => cr(r.pat) },
  { key: "pat_yoy", label: "PAT YoY", f: (r) => pct(r.pat_yoy) },
  { key: "pat_qoq", label: "PAT QoQ", f: (r) => pct(r.pat_qoq) },
  { key: "opm", label: "OPM %", f: (r) => num1(r.opm) },
  { key: "opm_chg", label: "OPM vs yr ago", f: (r) => pts(r.opm_chg) },
  { key: "npm", label: "NPM %", f: (r) => num1(r.npm) },
  { key: "npm_chg", label: "NPM vs yr ago", f: (r) => pts(r.npm_chg) },
];
const scrModeNow = () => $("#scrMode button.on")?.dataset.mode || "custom";
function scrSetMode(mode) {
  $$("#scrMode button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
  $$("#scrForm .scr-c").forEach((el) => { el.hidden = mode !== "custom"; });
  $$("#scrForm .scr-g").forEach((el) => { el.hidden = mode !== "growth"; });
  $("#scrDesc").textContent = mode === "growth"
    ? `Latest quarter = best of the last 6 in sales and profit · Sales YoY ≥ ${SG_REV_YOY}% · PAT YoY ≥ ${SG_PAT_YOY}% · OPM and NPM up ≥ ${SG_MARGIN_PTS} pts vs a year ago`
    : "";
}
function scrRead() {
  const v = { mode: scrModeNow() };
  SCR_FIELDS.forEach(([id, key]) => { const t = $("#" + id).value.trim(); if (t !== "" && isFinite(+t)) v[key] = +t; });
  v.g = {};
  SCR_GFIELDS.forEach(([id, key]) => { const t = $("#" + id).value.trim(); if (t !== "" && isFinite(+t)) v.g[key] = +t; });
  if ($("#scrLatestQ").checked) v.latestOnly = true;
  return v;
}
function scrSave(v) { try { localStorage.setItem("fd_screener", JSON.stringify(v)); } catch (e) { /* private mode */ } }
function scrRestore() {
  let v = {};
  try { v = JSON.parse(localStorage.getItem("fd_screener") || "{}") || {}; } catch (e) { v = {}; }
  SCR_FIELDS.forEach(([id, key]) => { if (v[key] != null) $("#" + id).value = v[key]; });
  SCR_GFIELDS.forEach(([id, key]) => { if (v.g?.[key] != null) $("#" + id).value = v.g[key]; });
  $("#scrLatestQ").checked = !!v.latestOnly;
  scrSetMode(v.mode === "growth" ? "growth" : "custom");
}
async function renderScreen() {
  const box = $("#scrOut");
  if (!S.scr) { box.hidden = true; return; }
  box.hidden = false;
  if (!scrLoad) { $("#scrNote").textContent = "Loading every company's latest results…"; $("#scrTable").innerHTML = ""; }
  const all = await scrUniverse();
  // the newest quarter end any company in the universe has reported — used by "Latest quarter only"
  const maxQe = all.reduce((m, r) => (r.qe && (!m || r.qe > m) ? r.qe : m), null);
  if (S.scr.mode === "growth") return renderGrowth(all, maxQe);
  const v = S.scr, used = SCR_FIELDS.filter(([, key]) => v[key] != null);
  const rows = all.filter((r) => {
    if (v.latestOnly && r.qe !== maxQe) return false;    // still on an older quarter: hasn't reported this season yet
    return used.every(([, key, kind]) => {
      const x = r[key];
      if (x == null) return false;                       // no number on file = cannot pass that filter
      if (key === "pe") return x !== -1 && x <= v.pe;    // a loss-making company has no P/E
      return kind === "min" ? x >= v[key] : x <= v[key];
    });
  });
  const names = { rev_qoq: "Sales QoQ", pat_qoq: "PAT QoQ", rev_yoy: "Sales YoY", pat_yoy: "PAT YoY", mcap: "MCap", pe: "P/E", opm: "OPM", npm: "NPM" };
  const said = used.map(([, key, kind]) => `${names[key]} ${kind === "min" ? "≥" : "≤"} ${inr(v[key], 1).replace(/\.0$/, "")}${key === "mcap" ? " cr" : key === "pe" ? "" : "%"}`).join(" · ");
  const scope = v.latestOnly && maxQe ? `reported ${qLabel(maxQe)} results` : `market cap ≥ ₹${SCR_MIN_MCAP} cr`;
  $("#scrNote").innerHTML = `<b>${rows.length}</b> of ${all.length} companies with market cap ≥ ₹${SCR_MIN_MCAP} cr` +
    (v.latestOnly && maxQe ? `, narrowed to those that have ${scope}` : "") + (said ? ` match: ${said}. ` : " (no filter set). ") +
    `Latest quarter on file for each company (see Quarter), consolidated where filed; prices at the ${S.prices?.d ? shortDate(S.prices.d) : "latest"} close. ` +
    `<b>P/E</b> = market cap ÷ net profit of the last 4 quarters; marked <b>rr</b> where the run-rate P/E (last two quarters' profit × 2) is lower and growth is proven, as on the Ideas tab. ` +
    `A company with no number for a filter you set is left out (banks and lenders have no OPM; loss-makers have no P/E; a year-ago quarter is needed for YoY). ` +
    `Growth from a loss or a tiny base can look huge. Click a column to sort, a symbol to open the stock.`;
  table($("#scrTable"), "scr", SCR_COLS, rows, ["pat_yoy", false]);
}

function renderGrowth(all, maxQe) {
  const v = S.scr, g = v.g || {}, used = SCR_GFIELDS.filter(([, key]) => g[key] != null);
  const rows = all.filter((r) => {
    if (!r.sg) return false;
    if (v.latestOnly && r.qe !== maxQe) return false;
    return used.every(([, key, col, kind]) => {
      const x = r[col];
      if (x == null || (col === "pe" && x === -1)) return false;
      return kind === "min" ? x >= g[key] : x <= g[key];
    });
  });
  const f0 = (x) => inr(x, 1).replace(/\.0$/, "");
  const range = (lo, hi, unit) => lo != null && hi != null ? `${f0(lo)}–${f0(hi)}${unit}` : lo != null ? `≥ ${f0(lo)}${unit}` : `≤ ${f0(hi)}${unit}`;
  const said = [g.capMin != null || g.capMax != null ? `MCap ₹${range(g.capMin, g.capMax, " cr")}` : "",
    g.peMin != null || g.peMax != null ? `P/E ${range(g.peMin, g.peMax, "")}` : ""].filter(Boolean).join(" · ");
  $("#scrNote").innerHTML = `<b>Strong Growth:</b> <b>${rows.length}</b> of ${all.length} companies with market cap ≥ ₹${SCR_MIN_MCAP} cr` +
    (v.latestOnly && maxQe ? `, only those that have reported ${qLabel(maxQe)} results` : "") + (said ? `, ${said}` : "") + ". " +
    `Rules: the latest quarter is the highest of the last 6 quarters in both sales and net profit (at least 5 quarters on file); ` +
    `sales up ≥ ${SG_REV_YOY}% and profit up ≥ ${SG_PAT_YOY}% on the same quarter a year ago (profit positive in both); ` +
    `operating margin (OPM) and net margin (NPM) each at least ${SG_MARGIN_PTS} points wider than a year ago. ` +
    `Left out: banks and lenders (no operating margin) and quarters where other income is over half of profit before tax or a one-off item is over a quarter of it. ` +
    `A P/E box leaves out loss-makers; P/E as on the Ideas tab (<b>rr</b> = run-rate). One strong quarter can still be seasonal — open the stock and check the charts. Click a column to sort, a symbol to open the stock.`;
  table($("#scrTable"), "scrg", SCR_GCOLS, rows, ["pat_yoy", false]);
}

// ---------- stock search (box in the header and on the Stock Screener tab) ----------
let searchLoad;
function ensureSearch() {
  // one download, shared; also fills the suggestion list both search boxes use
  searchLoad = searchLoad || getJSON("data/search.json").catch(() => ({})).then((d) => {
    S.search = d;
    $("#symList").innerHTML = Object.keys(d).sort().map((s) => `<option value="${esc(s)}">${esc(d[s].n || "")}</option>`).join("");
  });
  return searchLoad;
}
// what was typed -> a symbol: exact symbol, exact company name, else the first symbol or name that starts with / contains it
async function goToStock(text) {
  const v = String(text || "").trim();
  if (!v) return;
  await ensureSearch();
  const up = v.toUpperCase(), low = v.toLowerCase(), syms = Object.keys(S.search || {});
  const nm = (s) => (S.search[s].n || "").toLowerCase();
  const sym = S.search?.[up] ? up
    : syms.find((s) => nm(s) === low) || syms.find((s) => s.startsWith(up)) || syms.find((s) => nm(s).startsWith(low))
    || syms.find((s) => nm(s).includes(low)) || up;
  location.hash = "#stock/" + encodeURIComponent(sym);
}

// ---------- Stock ----------
async function renderStock(sym) {
  const out = $("#stockOut");
  await ensureSearch();
  if (!sym) {
    $("#stockQ").value = "";
    out.innerHTML = S.scr ? "" : '<div class="empty">Type a symbol to see its results, shareholding and filings from the last 120 days, or set the filters above and press Run to list matching stocks.</div>';
    await renderScreen();
    return;
  }
  $("#scrOut").hidden = true;
  $("#stockQ").value = sym;
  out.innerHTML = '<div class="empty">Loading…</div>';
  const res = [], hold = [];
  for (const qe of S.index.results_qe || []) { const s = await loadSeason("results", qe).catch(() => null); if (s?.rows?.[sym]) res.push(s.rows[sym]); }
  for (const qe of S.index.holdings_qe || []) { const s = await loadSeason("holdings", qe).catch(() => null); if (s?.rows?.[sym]) hold.push(s.rows[sym]); }
  const ev = (S.search[sym]?.e || []).slice().sort((a, b) => String(b[0]).localeCompare(String(a[0])));
  const name = S.search[sym]?.n || res[0]?.name || hold[0]?.name || "";
  const label = Object.fromEntries(TAGS);
  const fund = await loadFund(sym).catch(() => null);
  const fname = name || fund?.n || "";
  const [prof, pol] = await Promise.all([loadProfile(sym).catch(() => null), loadPolicy()]);
  let h = `<div class="stockhead"><h2>${esc(sym)}</h2>${chartLink(sym)}<span class="co">${esc(fname)}</span>
    <a href="https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(sym)}" target="_blank" rel="noopener">NSE page ↗</a>${await watchButton(sym, fname)}</div>`;
  const inst = await loadInst();
  const sd = inst ? inst.rows.filter((r) => r[2] === sym).map(([date, kind, , client, side, qty, price, value_cr, type]) =>
    ({ date, kind, client, side, qty, price, value_cr, type })) : [];
  h += aboutSection(prof);
  if (!fund && !res.length && !hold.length && !ev.length && !sd.length) { out.innerHTML = h + '<div class="empty">Nothing recorded for this symbol yet.</div>'; wireWatchButton(sym, fname); return; }
  h += fundSection(sym, fund);
  h += policySection(prof, pol);
  if (res.length) h += `<h3>Quarterly results</h3><div class="tablewrap"><table class="grid" id="stRes"></table></div>`;
  if (sd.length) h += `<h3>Institutional bulk/block deals (last 90 days)</h3><div class="tablewrap"><table class="grid" id="stDeals"></table></div>`;
  if (hold.length) h += `<h3>Shareholding</h3><div class="tablewrap"><table class="grid" id="stHold"></table></div>`;
  h += `<h3>Filings (${ev.length})</h3><div class="timeline">` + (ev.length ? ev.map((e) =>
    `<article class="card" style="--c:var(--t-${e[1]})"><div class="head"><span class="pill">${label[e[1]] || e[1]}</span><span class="co">${esc(e[2])}</span><span class="time">${esc(String(e[0]).slice(0, 16))}</span></div>
     ${e[3] ? `<div class="txt">${esc(e[3])}</div>` : ""}<div class="chips">${e[5] ? `<span class="chip">₹${cr(e[5])} cr</span>` : ""}${e[4] ? `<a class="pdf" href="${esc(e[4])}" target="_blank" rel="noopener">Filing ↗</a>` : ""}</div></article>`).join("")
    : '<div class="empty">No tagged filings in the last 120 days.</div>') + "</div>";
  out.innerHTML = h;
  wireWatchButton(sym, fname);
  drawQTrend(fund, sym);
  if (res.length) table($("#stRes"), "stres", [{ key: "qe", label: "Quarter", l: 1, f: (r) => qLabel(r.qe) }, ...RES_COLS.slice(1, 11)], res, ["qe", false]);
  if (hold.length) table($("#stHold"), "sthold", H_COLS.slice(1), hold, ["qe", false]);
  if (sd.length) table($("#stDeals"), "stdeals", [
    { key: "date", label: "Date", l: 1, f: (r) => esc(r.date) },
    { key: "client", label: "Institution", l: 1, f: (r) => esc(r.client) + badge(r.type) },
    { key: "side", label: "Side", l: 1, f: (r) => `<span class="${r.side === "BUY" ? "up" : "down"}">${esc(r.side)}</span>` },
    { key: "value_cr", label: "Value ₹cr", f: (r) => cr(r.value_cr) },
    { key: "qty", label: "Qty", f: (r) => inr(r.qty) },
    { key: "price", label: "Price ₹", f: (r) => inr(r.price, 2) },
    { key: "kind", label: "Type", l: 1, f: (r) => esc(r.kind) }], sd, ["date", false]);
}

// ---------- Price & TTM P/E, daily (collector/history.py) ----------
S.pxIdx = undefined;
const pxLoads = {};
let caLoad;
async function loadPxHistory(sym) {
  if (S.pxIdx === undefined) S.pxIdx = await getJSON("data/px/index.json").catch(() => null);
  if (!S.pxIdx || !(S.pxIdx.q || []).length) return null;
  const c = /^[A-Z]/i.test(sym) ? sym[0].toUpperCase() : "0";
  const parts = await Promise.all(S.pxIdx.q.map((q) => {
    const k = `${q}/${c}`;
    pxLoads[k] = pxLoads[k] || getJSON(`data/px/${k}.json`).catch(() => null);
    return pxLoads[k];
  }));
  caLoad = caLoad || getJSON("data/corp_actions.json").catch(() => ({ a: {} }));
  const ca = (await caLoad).a?.[sym] || [];
  const d = [], p = [];
  parts.forEach((j) => { if (!j) return; const a = j.p[sym]; j.d.forEach((x, i) => { d.push(x); p.push(a ? a[i] : null); }); });
  return p.some((v) => v != null) ? { d, p, ca } : null;
}
// Everything in today's share units: a price before an ex-date, or EPS filed before it, is divided by the split / bonus factor.
function pricePe(h, eh) {
  const fac = (t) => h.ca.reduce((m, [ex, f]) => ex > t ? m * f : m, 1);
  const rows = (eh || []).map(([e, eps, filed]) => ({ e, filed, eps: eps == null || !filed ? null : eps / fac(filed) }));
  const price = h.p.map((v, i) => v == null ? null : Math.round(v / fac(h.d[i]) * 100) / 100);
  const pe = h.d.map((t, i) => {
    if (price[i] == null) return null;
    let L = -1;
    rows.forEach((r, k) => { if (r.filed && r.filed <= t) L = k; });        // latest quarter filed by that day
    if (L < 3) return null;
    const w = rows.slice(L - 3, L + 1);
    if (w.some((r) => r.eps == null || r.filed > t)) return null;
    const e4 = w.reduce((s, r) => s + r.eps, 0);
    return e4 > 0 ? Math.round(price[i] / e4 * 10) / 10 : null;            // none for a 12-month loss
  });
  return { price, pe };
}
async function drawPricePe(f, sym) {
  const el = $("#qsPe");
  if (!el) return;
  const h = await loadPxHistory(sym).catch(() => null);
  if (!$("#qsPe") || $("#stockQ").value.trim().toUpperCase() !== sym) return;   // user moved on
  if (!h) { el.innerHTML = '<div class="empty" style="padding:40px 0">Daily prices for this stock are still being collected.</div>'; return; }
  const { price, pe } = pricePe(h, f.eh);
  const narrow = (el.clientWidth || 600) < 520;
  const mon = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
  const short = (v) => Math.abs(v) >= 1e5 ? inr(v / 1e5, 1) + "L" : Math.abs(v) >= 1e4 ? inr(v / 1e3, 1) + "k" : inr(v, v < 100 ? 1 : 0);
  svgChart(el, { dates: h.d, kind: "line", xfmt: mon, tfmt: niceDate,
    fmt: (v) => narrow ? short(v) : inr(v, v < 100 ? 1 : 0), fmt2: (v) => inr(v, 1) + "×",
    series: [{ name: "Price ₹", color: "--c1", values: price }, { name: "TTM P/E", color: "--c2", axis: 2, values: pe }] });
  const adjBy = {};
  h.ca.filter(([ex]) => ex > h.d[0]).forEach(([ex, x]) => { adjBy[ex] = (adjBy[ex] || 1) * x; });   // bonus + split on one day
  const adj = Object.entries(adjBy).sort();
  let sub = `Daily close, ${shortDate(h.d[0])} – ${shortDate(h.d[h.d.length - 1])} · TTM P/E = price ÷ EPS of the last 4 quarters filed by that day, so it steps on each results day`;
  if (!f.eh) sub += " · P/E appears once this stock's older results are read (over the next few evenings)";
  else if (!pe.some((v) => v != null)) sub += " · no P/E: loss over the last 4 quarters, or quarters missing";
  if (adj.length) sub += ` · adjusted for ${adj.map(([ex, x]) => `${x >= 1 ? "split/bonus" : "consolidation"} on ${shortDate(ex)} (${inr(x, 2)}× shares)`).join(", ")}`;
  $("#qsPeSub").textContent = sub;
}

function drawQTrend(f, sym) {
  if (!f || !(f.qs || []).length || !$("#qsRev")) return;
  const dates = f.qs.map((r) => r.e), calc = Object.fromEntries(f.qs.map((r) => [r.e, r.calc]));
  const narrow = ($("#qsRev").clientWidth || 600) < 520;
  // narrow screens: Q1'26 and 2.8L / 13.9k so six bars' labels don't collide
  const xfmt = (e) => (narrow ? qLabel(e).replace(" FY", "'") : qLabel(e)) + (calc[e] ? "*" : "");
  const tfmt = (e) => `${qLabel(e)} (quarter to ${shortDate(e)})${calc[e] ? " · calculated" : ""}`;
  const short = (v) => Math.abs(v) >= 1e5 ? inr(v / 1e5, 1) + "L" : Math.abs(v) >= 1e4 ? inr(v / 1e3, 1) + "k" : cr(v);
  const money = (v) => v === 0 ? "0" : narrow ? short(v) : cr(v);
  const opts = { dates, kind: "bar", labels: true, fmt: money, xfmt, tfmt };
  svgChart($("#qsRev"), { ...opts, series: [{ name: "Sales", color: "--c1", values: f.qs.map((r) => r.rev) }] });
  svgChart($("#qsPat"), { ...opts, series: [{ name: "PAT", values: f.qs.map((r) => r.pat) }] });
  const pctOf = (a, b) => a == null || !b ? null : Math.round(a / b * 1000) / 10;
  const mseries = [];
  if (!f.finco) mseries.push({ name: "OPM", color: "--c1", values: f.qs.map((r) => pctOf(r.op, r.rev)) });
  mseries.push({ name: "NPM", color: "--c2", values: f.qs.map((r) => pctOf(r.pat, r.rev)) });
  if (sym) drawPricePe(f, sym);
  svgChart($("#qsMargin"), { dates, kind: "line", points: true, zero: mseries.some((x) => x.values.some((v) => v < 0)),
    fmt: (v) => inr(v, 1) + "%", xfmt, tfmt, series: mseries });
}
let qResize;
window.addEventListener("resize", () => { clearTimeout(qResize); qResize = setTimeout(() => {
  const sym = decodeURIComponent(location.hash.split("/")[1] || "").toUpperCase();
  if (currentTab() === "stock" && sym && $("#qsRev")) loadFund(sym).then((f) => drawQTrend(f, sym));
}, 200); });

// ---------- sign-in (same email/password as the F&O Desk) ----------
const CFG = window.FD_CONFIG || {};
const sb = (CFG.supabaseUrl && window.supabase) ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
}) : null;
async function session() {
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  const ses = data.session;
  if (ses && CFG.email && ses.user.email.toLowerCase() !== CFG.email.toLowerCase()) return null;
  return ses;
}
function showSignIn(message) {
  document.querySelector("main").style.display = "none";
  document.querySelector(".tabs").style.display = "none";
  document.querySelector(".datebar").style.visibility = "hidden";
  $("#updated").textContent = "Private site";
  $("#signin").hidden = false;
  $("#siEmail").value = CFG.email || "";
  $("#siMsg").textContent = message || "";
  $("#siShow").onchange = (e) => { $("#siPass").type = e.target.checked ? "text" : "password"; };
  $("#signinForm").onsubmit = async (e) => {
    e.preventDefault();
    $("#siBtn").disabled = true; $("#siMsg").textContent = "";
    const { error } = await sb.auth.signInWithPassword({ email: $("#siEmail").value.trim(), password: $("#siPass").value });
    $("#siBtn").disabled = false;
    if (error) { $("#siMsg").textContent = /invalid/i.test(error.message) ? "Email or password is wrong." : `Could not sign in: ${error.message}`; return; }
    if (!(await session())) { $("#siMsg").textContent = "This email does not have access."; await sb.auth.signOut(); return; }
    location.reload();
  };
}

// ---------- watchlist (private, Supabase) ----------
const WATCH_DAYS = 90;
S.watch = null;
async function loadWatch(force = false) {
  if (S.watch && !force) return S.watch;
  const { data, error } = await sb.from("fd_watchlist").select("*").order("added_at", { ascending: false });
  if (error) throw new Error(/fd_watchlist/i.test(error.message)
    ? "the watchlist table is not set up yet (run supabase/001_watchlist.sql in Supabase → SQL Editor)" : error.message);
  S.watch = data;
  $("#wCount").textContent = data.length ? data.length : "";
  return data;
}
async function ensurePrices() {
  if (!S.prices) S.prices = await getJSON("data/fund/prices.json").catch(() => ({ p: {} }));
  return S.prices;
}
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addedDay = (w) => new Date(new Date(w.added_at).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
const removeDay = (w) => new Date(new Date(w.added_at).getTime() + (w.keep_days || WATCH_DAYS) * 864e5 + 5.5 * 3600e3).toISOString().slice(0, 10);

function watchDialog({ sym, name, entry }) {
  const dlg = $("#wDlg");
  $("#wTitle").textContent = entry ? `Edit note: ${sym}` : `Add ${sym} to watchlist`;
  const px = S.prices?.p?.[sym];
  $("#wSub").textContent = entry ? `Added ${shortDate(addedDay(entry))}; removed automatically on ${shortDate(removeDay(entry))} unless you delete it first.`
    : `${name ? name + ". " : ""}${px ? `Price noted: ₹${inr(px, 2)} (close ${shortDate(S.prices.d)}). ` : ""}Stays for ${WATCH_DAYS} days or until you delete it.`;
  $("#wNote").value = entry?.note || "";
  $("#wErr").textContent = "";
  $("#wCancel").onclick = () => dlg.close();
  $("#wForm").onsubmit = async (e) => {
    e.preventDefault();
    $("#wSave").disabled = true;
    const note = $("#wNote").value.trim() || null;
    const q = entry ? sb.from("fd_watchlist").update({ note }).eq("id", entry.id)
      : sb.from("fd_watchlist").insert({ symbol: sym, name: name || null, note, price_added: px ?? null, price_date: px ? S.prices.d : null });
    const { error } = await q;
    $("#wSave").disabled = false;
    if (error) { $("#wErr").textContent = /duplicate|unique/i.test(error.message) ? `${sym} is already in the watchlist.` : /fd_watchlist/i.test(error.message) ? "The watchlist table is not set up yet (run supabase/001_watchlist.sql)." : error.message; return; }
    dlg.close();
    await loadWatch(true).catch(() => null);
    render();
  };
  dlg.showModal();
}
async function removeWatch(entry) {
  const { error } = await sb.from("fd_watchlist").delete().eq("id", entry.id);
  if (error) { alertBox(error.message); return; }
  await loadWatch(true).catch(() => null);
  render();
}
function alertBox(msg) {
  const out = $("#tab-" + currentTab());
  out.insertAdjacentHTML("afterbegin", `<div class="empty">${esc(msg)}</div>`);
}
async function watchButton(sym, name) {
  const list = await loadWatch().catch(() => null);
  if (!list) return "";
  const w = list.find((x) => x.symbol === sym);
  return w ? `<button class="wbtn on" id="wBtn" title="Open the Watchlist tab">★ In watchlist</button>`
    : `<button class="wbtn" id="wBtn" data-name="${esc(name)}">☆ Add to watchlist</button>`;
}
function wireWatchButton(sym, name) {
  const b = $("#wBtn"); if (!b) return;
  b.onclick = async () => {
    if (b.classList.contains("on")) { location.hash = "#watch"; return; }
    await ensurePrices();
    watchDialog({ sym, name });
  };
}

async function renderWatch() {
  const out = $("#watchOut");
  out.innerHTML = '<div class="empty">Loading…</div>';
  let list;
  try { list = await loadWatch(true); } catch (e) { out.innerHTML = `<div class="empty">Could not load the watchlist: ${esc(e.message)}</div>`; return; }
  if (!list.length) { out.innerHTML = '<div class="empty">Nothing here yet. Open a stock (tap its name anywhere) and press <b>☆ Add to watchlist</b>.</div>'; return; }
  await ensurePrices();
  if (!S.search) S.search = await getJSON("data/search.json").catch(() => ({}));
  const funds = Object.fromEntries(await Promise.all(list.map(async (w) => [w.symbol, await loadFund(w.symbol).catch(() => null)])));
  const label = Object.fromEntries(TAGS);
  const rows = list.map((w) => {
    const f = funds[w.symbol] || {}, q = f.q || {}, py = f.py || {}, t = f.ttm || {};
    const px = S.prices?.p?.[w.symbol] ?? null;
    const mcap = f.sh && px ? f.sh * px / 1e7 : null;
    const pe = mcap && t.pat > 0 ? mcap / t.pat : (!mcap && px && t.eps > 0 ? px / t.eps : null);
    const since = addedDay(w);
    const ev = (S.search[w.symbol]?.e || []).filter((e) => String(e[0]).slice(0, 10) >= since);
    const byTag = {}; ev.forEach((e) => byTag[e[1]] = (byTag[e[1]] || 0) + 1);
    const daysLeft = Math.max(0, Math.ceil((new Date(removeDay(w)) - new Date(istToday())) / 864e5));
    return {
      w, sym: w.symbol, name: w.name || f.n || S.search[w.symbol]?.n || "", added: w.added_at, since, daysLeft,
      p0: w.price_added, px, chg: grow(px, w.price_added), pe: t.pat != null && t.pat <= 0 ? -1 : pe,
      opm: f.finco || q.op == null || !q.rev ? null : q.op / q.rev * 100,
      salesYoy: grow(q.rev, py.rev), patYoy: grow(q.pat, py.pat), qe: f.qe, ev: ev.length, byTag,
    };
  });
  const cols = [
    { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}<span class="name">${esc(r.name)}</span>`, sv: (r) => r.sym },
    { key: "added", label: "Added", l: 1, f: (r) => `${esc(shortDate(r.since))}<span class="name">${r.daysLeft} days left</span>`, sv: (r) => r.added },
    { key: "p0", label: "Price added ₹", f: (r) => num1(r.p0, 2) },
    { key: "px", label: "Last close ₹", f: (r) => num1(r.px, 2) },
    { key: "chg", label: "Change", f: (r) => pct(r.chg == null ? null : Math.round(r.chg * 10) / 10) },
    { key: "pe", label: "P/E", f: (r) => r.pe === -1 ? '<span class="down">Loss</span>' : num1(r.pe) },
    { key: "opm", label: "OPM", f: (r) => r.opm == null ? '<span class="dim">–</span>' : inr(r.opm, 1) + "%" },
    { key: "salesYoy", label: "Sales YoY", f: (r) => pct(r.salesYoy == null ? null : Math.round(r.salesYoy * 10) / 10) },
    { key: "patYoy", label: "Profit YoY", f: (r) => pct(r.patYoy == null ? null : Math.round(r.patYoy * 10) / 10) },
    { key: "qe", label: "Quarter", l: 1, f: (r) => r.qe ? `<span class="dim">${qLabel(r.qe)}</span>` : '<span class="dim">–</span>' },
    { key: "ev", label: "New filings", l: 1, f: (r) => r.ev ? Object.entries(r.byTag).map(([t, n]) =>
        `<span class="wtag" style="--c:var(--t-${t})">${esc(label[t] || t)}${n > 1 ? " ×" + n : ""}</span>`).join("") : '<span class="dim">none</span>' },
    { key: "note", label: "Note", l: 1, f: (r) => `<span class="wnote">${r.w.setup ? `<span class="dim">Sector Strength: ${esc(r.w.setup)}${r.w.buy ? `, buy ${r.w.buy_is_trigger ? "above " : ""}${inr(r.w.buy, 2)}, stop ${inr(r.w.stop, 2)}` : ""}</span><br>` : ""}${esc(r.w.note || "")}</span>`, sv: (r) => r.w.note || "" },
    { key: "act", label: "", l: 1, f: (r) => `<button class="wact" data-edit="${r.w.id}" title="Edit note">✎</button><button class="wact del" data-del="${r.w.id}" title="Delete from watchlist">Delete</button>`, sv: () => 0 },
  ];
  out.innerHTML = '<div class="tablewrap"><table class="grid" id="watchTable"></table></div><p class="note">New filings: tagged NSE filings (results, orders, ratings, red flags…) since the day you added the stock; routine filings are left out. P/E, OPM and YoY growth are from the latest results (Fundamentals section of the Stock Screener tab).</p>';
  table($("#watchTable"), "watch", cols, rows, ["added", false]);
  out.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => { const w = list.find((x) => x.id == b.dataset.edit); watchDialog({ sym: w.symbol, name: w.name, entry: w }); });
  out.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => {
    const w = list.find((x) => x.id == b.dataset.del);
    if (b.dataset.sure) removeWatch(w);
    else { b.dataset.sure = 1; b.textContent = "Sure?"; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = "Delete"; } }, 3000); }
  });
}

// ---------- Ideas (1-year investment ideas and themes) ----------
S.ideas = null; S.ss = undefined; S.ideaView = "ideas"; S.allThemes = false;
async function loadIdeas() {
  if (!S.ideas) S.ideas = await getJSON("data/ideas.json").catch(() => null);
  return S.ideas;
}
// Sector Strength's latest data (shared Supabase `docs` table; readable once signed in)
async function loadSS() {
  if (S.ss !== undefined) return S.ss;
  S.ss = null;
  if (!sb) return null;
  try {
    const { data, error } = await sb.from("docs").select("key,data,updated_at").in("key", ["ss_stocks", "ss_sectors", "ss_regime"]);
    if (error) throw error;
    const o = {};
    for (const r of data || []) o[r.key.slice(3)] = { ...r.data, _at: r.updated_at };
    S.ss = Object.keys(o).length ? o : null;
  } catch (e) { console.warn("Sector Strength data not loaded", e); }
  return S.ss;
}
// same rule as collector/ideas.py: fundamentals decide what, price decides when
const timingLabel = (st) => !st ? "Not tracked" : st.rs_rating == null ? "No price data"
  : (st.rs_rating >= 70 && st.above_200) ? "Ready"
  : (st.above_200 === false && st["200_rising"] === false) ? "Wait" : "Building";
const LABEL_CLS = { Ready: "vb1", Building: "vn", Wait: "vr1", "No price data": "vdim", "Not tracked": "vdim" };
const LABEL_TIP = { "Not tracked": "Outside Sector Strength's stocks (Nifty 500 + Microcap 250, tracked indices, F&O), so there is no price history to judge timing", "No price data": "Tracked, but not enough price history for an RS rating yet" };
const labelTag = (l) => `<span class="vtag ${LABEL_CLS[l] || "vn"}"${LABEL_TIP[l] ? ` title="${esc(LABEL_TIP[l])}"` : ""}>${esc(l)}</span>`;
const SS_NAMES = { AUTO: "Auto", BANK: "Bank", FINSERV: "Financial Services", FMCG: "FMCG", HEALTHCARE: "Healthcare", IT: "IT",
  MEDIA: "Media", METAL: "Metal", PHARMA: "Pharma", REALTY: "Realty", CONSDUR: "Consumer Durables", OILGAS: "Oil & Gas",
  CHEMICALS: "Chemicals", ENERGY: "Energy", INFRA: "Infrastructure", CPSE: "CPSE", MFG: "India Manufacturing",
  DEFENCE: "India Defence", CAPMKT: "Capital Markets", TOURISM: "India Tourism" };
const STAGE = { Improving: ["Early", "vb1"], Leading: ["Established", "vb2"], Weakening: ["Watch", "vr1"], Lagging: ["Watch", "vr1"] };
const REGIME_NOTE = {
  Green: "Broad uptrend in the Nifty 500.",
  Amber: "Mixed market: buying in instalments spreads the timing risk.",
  Red: "Weak market: good businesses can keep falling with it for a while; staggering buys and favouring “Ready” stocks lowers timing risk.",
};
const ptsBar = (v, max) => {
  const w = Math.round((v || 0) / max * 100);
  return `<span class="pbar" title="${inr(v, 1)} of ${max}"><i style="width:${w}%"></i></span><span class="pnum">${inr(v, 0)}</span>`;
};
const IDEA_COLS = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}<span class="name">${esc(r.name || "")}</span>`, sv: (r) => r.sym },
  { key: "theme", label: "Theme", l: 1, f: (r) => r.theme ? `<span class="tname">${esc(r.theme)}</span>` : '<span class="dim">–</span>', sv: (r) => r.theme || "" },
  { key: "score", label: "Score", f: (r) => `<b>${inr(r.score, 0)}</b>` },
  { key: "g_earn", label: "Earnings /40", f: (r) => ptsBar(r.groups.earn, 40), sv: (r) => r.groups.earn },
  { key: "g_orders", label: "Orders /15", f: (r) => ptsBar(r.groups.orders, 15), sv: (r) => r.groups.orders },
  { key: "g_own", label: "Ownership /20", f: (r) => ptsBar(r.groups.own, 20), sv: (r) => r.groups.own },
  { key: "g_inst", label: "Inst. buying /10", f: (r) => ptsBar(r.groups.inst, 10), sv: (r) => r.groups.inst },
  { key: "g_val", label: "Valuation /15", f: (r) => ptsBar(r.groups.val, 15), sv: (r) => r.groups.val },
  { key: "label", label: "Price timing", l: 1, f: (r) => r._label ? labelTag(r._label) : '<span class="dim">sign in</span>', sv: (r) => r._label || "" },
  { key: "mcap", label: "MCap ₹cr", f: (r) => cr(r.mcap) },
  { key: "sales_yoy", label: "Sales YoY", f: (r) => pct(r.sales_yoy) },
  { key: "pat_yoy", label: "Profit YoY", f: (r) => pct(r.pat_yoy) },
  { key: "prev_pat_yoy", label: "Prev qtr profit YoY", f: (r) => pct(r.prev_pat_yoy) },
  { key: "margin_chg", label: "Margin chg pp", f: (r) => r.margin_chg == null ? '<span class="dim">–</span>' : pp(r.margin_chg) },
  { key: "orders_cr", label: "Orders 90d ₹cr", f: (r) => r.orders_cr ? `${cr(r.orders_cr)} <span class="dim">(${inr(r.orders_pct_rev, 0)}% rev)</span>` : '<span class="dim">–</span>' },
  { key: "inst_stake_chg", label: "FII+DII stake pp", f: (r) => r.inst_stake_chg == null ? '<span class="dim">–</span>' : pp(r.inst_stake_chg) },
  { key: "promoter_chg", label: "Promoter pp", f: (r) => r.promoter_chg == null ? '<span class="dim">–</span>' : pp(r.promoter_chg) },
  { key: "inst_net_cr", label: "Bulk/block net ₹cr", f: (r) => r.inst_net_cr == null ? '<span class="dim">–</span>' : netv(r.inst_net_cr) },
  { key: "pe", label: "P/E used", f: (r) => r.pe_basis === "RR"
      ? `<span title="Run-rate P/E (last 2 quarters' profit × 2). Trailing 12-month P/E: ${r.pe_ttm == null ? "–" : inr(r.pe_ttm, 1)}">${num1(r.pe)} <span class="rr">RR</span></span>`
      : num1(r.pe) },
  { key: "peg", label: "P/E ÷ growth", f: (r) => num1(r.peg) },
  { key: "flags", label: "Notes", l: 1, f: (r) => r.flags.length ? `<span class="flags">${r.flags.map(esc).join("<br>")}</span>` : "", sv: (r) => r.flags.length },
];

function themeCard(t, ss) {
  const sec = ss && t.ss_index ? ss.sectors?.benchmarks?.NIFTY500?.rows?.[t.ss_index] : null;
  const ixName = ss?.sectors?.names?.[t.ss_index] || SS_NAMES[t.ss_index] || t.ss_index;
  const stage = sec && STAGE[sec.quadrant];
  const ssLine = !t.ss_index ? '<span class="dim">No matching Sector Strength index</span>'
    : !ss ? `<span class="dim">Nifty ${esc(ixName)}: sign in to see its trend</span>`
    : sec ? `Nifty ${esc(ixName)}: rank ${sec.rank == null ? "–" : inr(sec.rank)} · ${esc(sec.quadrant || "–")} ${stage ? `<span class="vtag ${stage[1]}">${stage[0]}</span>` : ""}`
    : `<span class="dim">Nifty ${esc(ixName)}: no data</span>`;
  const ideas = t.ideas.length ? t.ideas.map((s) => `<span class="chip hot sym" data-sym="${esc(s)}">${esc(s)}</span>`).join("")
    : t.top.slice(0, 4).map((x) => `<span class="chip sym" data-sym="${esc(x.sym)}" title="score ${inr(x.score, 0)}">${esc(x.sym)} <span class="dim">${inr(x.score, 0)}</span></span>`).join("");
  return `<div class="tcard">
    <div class="thead"><b>${esc(t.theme)}</b><span class="tscore" title="Theme score (0–100), relative to other themes">${inr(t.score, 0)}</span></div>
    <div class="tsub">${t.n} stocks ≥ ₹500 cr</div>
    <ul class="tlist">
      <li><span>Orders, 90 days</span><span>${t.orders_n ? `${t.orders_n} · ₹${cr(t.orders_cr)} cr <span class="dim">(${inr(t.orders_pct_rev, 1)}% of rev)</span>` : '<span class="dim">none</span>'}</span></li>
      <li><span>Profit up 20%+ YoY</span><span>${t.reported ? `${t.strong} of ${t.reported} <span class="dim">(${inr(t.strong_pct, 0)}%)</span>` : "–"}</span></li>
      <li><span>Median sales growth</span><span>${pct(t.median_sales_yoy)}</span></li>
      <li><span>FII + DII stake, avg</span><span>${t.stake_chg == null ? "–" : pp(t.stake_chg) + " pp"} <span class="dim">${t.stake_up_pct == null ? "" : `(${inr(t.stake_up_pct, 0)}% up)`}</span></span></li>
      <li><span>Bulk/block net, 90 days</span><span>${t.inst_net_cr ? netv(t.inst_net_cr) + " cr" : '<span class="dim">–</span>'}</span></li>
    </ul>
    <div class="tss">${ssLine}</div>
    <div class="chips">${t.ideas.length ? '<span class="dim tlab">Ideas</span>' : '<span class="dim tlab">Best scores</span>'}${ideas}</div>
  </div>`;
}

function recordHtml(rec, asOf) {
  if (!rec || !rec.all || !rec.all.n) return '<p class="note">The log starts with today\'s ideas. Returns will show here as they build up; 3-, 6- and 12-month results need that long to arrive.</p>';
  const st = (x) => !x || !x.n ? '<span class="dim">–</span>'
    : `${x.n} · avg ${pct(x.avg)} · vs Nifty 500 ${x.excess == null ? "–" : pct(x.excess)} · beat it ${x.beat_pct == null ? "–" : inr(x.beat_pct, 0) + "%"}`;
  const rows = [["Every idea so far (return to date)", rec.all]];
  for (const [k, lab] of [["3m", "After 3 months"], ["6m", "After 6 months"], ["12m", "After 12 months"]]) rows.push([lab, rec.horizons?.[k]]);
  for (const [lab, x] of Object.entries(rec.by_label || {})) rows.push([`Price timing “${lab}” at entry`, x]);
  const sum = `<div class="tablewrap"><table class="grid"><tbody>${rows.map(([l, x]) => `<tr><td class="l">${esc(l)}</td><td class="l">${st(x)}</td></tr>`).join("")}</tbody></table></div>`;
  const ent = (rec.entries || []).slice(0, 60).map((e) => `<tr><td>${symLink(e.sym)}</td><td class="l">${esc(e.theme || "–")}</td><td>${esc(e.first)}</td><td>${inr(e.age)}</td>
    <td>${inr(e.px, 2)}</td><td>${pct(e.ret)}</td><td>${pct(e.bret)}</td><td>${e.ret != null && e.bret != null ? pct(e.ret - e.bret) : '<span class="dim">–</span>'}</td>
    <td>${e.last === asOf ? '<span class="up">Still an idea</span>' : `<span class="dim">Dropped after ${esc(e.last)}</span>`}</td></tr>`).join("");
  return sum + `<details class="more"><summary>Show the latest ${Math.min(60, (rec.entries || []).length)} entries (return from the close on the day each first appeared)</summary>
    <div class="tablewrap"><table class="grid"><thead><tr><th class="l">Stock</th><th class="l">Theme</th><th>First</th><th>Days</th><th>Entry ₹</th><th>Return</th><th>Nifty 500</th><th>Excess</th><th class="l">Now</th></tr></thead><tbody>${ent}</tbody></table></div></details>`;
}

// A second horizontal scrollbar above a wide table, kept in step with the table's own one at the bottom
function topScroll(bar, wrap) {
  const size = () => {
    bar.firstElementChild.style.width = wrap.scrollWidth + "px";
    bar.hidden = wrap.scrollWidth <= wrap.clientWidth + 1;
    bar.scrollLeft = wrap.scrollLeft;
  };
  if (!bar.dataset.on) {
    bar.dataset.on = "1";
    let lock = false;
    const sync = (from, to) => from.addEventListener("scroll", () => {
      if (lock) return; lock = true; to.scrollLeft = from.scrollLeft; requestAnimationFrame(() => { lock = false; });
    });
    sync(bar, wrap); sync(wrap, bar);
    window.addEventListener("resize", size);
  }
  size();
}

async function renderIdeas() {
  const [d, ss] = await Promise.all([loadIdeas(), loadSS()]);
  if (!d) { $("#ideasTop").innerHTML = '<div class="empty">No ideas yet: they are built with the end-of-day refresh.</div>'; return; }
  // top strip: market regime + counts
  const reg = ss?.regime;
  const regHtml = reg ? `<div class="regime r-${esc(reg.light)}"><b>Market: ${esc(reg.light)}</b>${reg.light_since ? ` since ${shortDate(reg.light_since)}` : ""} · ${esc(REGIME_NOTE[reg.light] || "")}
    <span class="dim">(Sector Strength regime light${reg.date ? ", " + shortDate(reg.date) : ""})</span></div>`
    : `<div class="regime"><span class="dim">Sign in to see the market regime and price timing from Sector Strength.</span></div>`;
  const c = d.counts || {};
  const ex = Object.entries(c.excluded || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.toLowerCase()} ${v}`).join(", ");
  $("#ideasTop").innerHTML = regHtml + `<p class="note">As of ${niceDate(d.as_of)} · results season ${qLabel(d.season)} · ${c.universe} stocks ≥ ₹${d.rules.min_mcap_cr} cr, ${c.scored} scored, <b>${c.ideas} ideas</b>.
    Left out: ${esc(ex)}. ${c.with_industry < c.universe ? `Industry known for ${c.with_industry} of ${c.universe} stocks so far (the rest are looked up over the next few evenings).` : ""}</p>`;
  // themes
  const themes = d.themes || [];
  const shown = S.allThemes ? themes : themes.slice(0, 8);
  $("#themeNote").innerHTML = `Ranked by theme score (relative to other themes). ${themes.length > 8 ? `<a href="#ideas" id="themeMore">${S.allThemes ? "Show top 8" : `Show all ${themes.length}`}</a>` : ""}`;
  $("#themeCards").innerHTML = shown.map((t) => themeCard(t, ss)).join("") || '<div class="empty">No themes yet.</div>';
  const tm = $("#themeMore"); if (tm) tm.onclick = (e) => { e.preventDefault(); S.allThemes = !S.allThemes; render(); };
  // stock table
  const ssStocks = ss?.stocks?.stocks || null;
  $("#ideaView").innerHTML = [["ideas", `Ideas (${(d.ideas || []).length})`], ["near", `Close to qualifying (${(d.near || []).length})`]]
    .map(([v, l]) => `<button data-v="${v}" class="${S.ideaView === v ? "on" : ""}">${l}</button>`).join("");
  $("#ideaView").querySelectorAll("button").forEach((b) => b.onclick = () => { S.ideaView = b.dataset.v; render(); });
  const tsel = $("#ideaTheme"), cur = tsel.value;
  const tnames = [...new Set([...(d.ideas || []), ...(d.near || [])].map((r) => r.theme).filter(Boolean))].sort();
  tsel.innerHTML = '<option value="">All themes</option>' + tnames.map((t) => `<option${t === cur ? " selected" : ""}>${esc(t)}</option>`).join("");
  const lab = $("#ideaLabel").value, q = $("#ideaQ").value.trim().toLowerCase();
  let rows = (S.ideaView === "near" ? d.near : d.ideas) || [];
  rows = rows.map((r) => ({ ...r, _label: ssStocks ? timingLabel(ssStocks[r.sym]) : (r.label || null) }));
  rows = rows.filter((r) => (!tsel.value || r.theme === tsel.value) && (!lab || r._label === lab) &&
    (!q || r.sym.toLowerCase().includes(q) || (r.name || "").toLowerCase().includes(q)));
  const newSet = new Set(d.new || []);
  $("#ideaNote").innerHTML = (S.ideaView === "ideas"
    ? `Score 65+ with at least 3 of the 5 groups at half marks or better. ${d.new?.length ? `<b>New today:</b> ${d.new.map(esc).join(", ")}. ` : ""}${d.dropped?.length ? `<b>Dropped:</b> ${d.dropped.map(esc).join(", ")}.` : ""}`
    : `Stocks scoring 53+ that are not ideas yet (score under 65, or too few groups at half marks).`) +
    ` Click a symbol for its filings and fundamentals; the chart icon opens TradingView. <span class="dim">Price timing “Not tracked” = outside Sector Strength’s stocks (Nifty 500 + Microcap 250, tracked indices, F&O).</span>`;
  table($("#ideaTable"), "ideas", IDEA_COLS, rows, ["score", false]);
  $("#ideaTable").querySelectorAll("tbody tr").forEach((tr, i) => { if (newSet.has(tr.querySelector(".sym")?.dataset.sym)) tr.classList.add("newrow"); });
  topScroll($("#ideaScroll"), $("#ideaWrap"));
  $("#ideaRecord").innerHTML = recordHtml(d.record, d.as_of);
}

// ---------- Money Flow tab (collector/moneyflow.py) ----------
let mfLoad;
const loadMf = () => mfLoad || (mfLoad = getJSON("data/moneyflow.json?" + Date.now()).catch((e) => { mfLoad = null; throw e; }));
const MF_CLS = { "Money in": "vb1", "Early buying": "mf-early", "Price only": "mf-price", "Money out": "vr1" };
const mfTag = (f) => `<span class="vtag ${MF_CLS[f] || "vdim"}">${esc(f)}</span>`;
const mfChg = (v) => v == null ? '<span class="dim">–</span>' : v > 0 ? `<span class="up">▲ ${v}</span>` : v < 0 ? `<span class="down">▼ ${-v}</span>` : '<span class="dim">no change</span>';
const mfFlow = (v) => v == null ? '<span class="dim">–</span>' : `<span class="${v > 0 ? "up" : v < 0 ? "down" : "dim"}">${v > 0 ? "+" : ""}${v.toFixed(2)}</span>`;
const mfSyms = (l) => l && l.length ? l.map((x) => `<span class="sym" data-sym="${esc(x.s)}">${esc(x.s)}</span> ${pct(x.m1)}`).join(", ") : '<span class="dim">–</span>';
const mfTimes = (v) => v == null ? '<span class="dim">–</span>' : `${v.toFixed(1)}×`;
const mfInst = (v) => v ? netv(v) : '<span class="dim">–</span>';
const MF_COLS = [
  { key: "name", label: "Group", l: 1, f: (r) => `<b>${esc(r.name)}</b><span class="name">${r.n} stocks</span>` },
  { key: "score", label: "Flow score", f: (r) => ptsBar(r.score, 100) },
  { key: "chg5", label: "vs 1 week ago", f: (r) => mfChg(r.chg5) },
  { key: "flow", label: "Money", l: 1, f: (r) => mfTag(r.flow) },
  { key: "dflow", label: "Delivery flow", f: (r) => mfFlow(r.dflow) },
  { key: "surge", label: "Delivery vs usual", f: (r) => mfTimes(r.surge) },
  { key: "quad", label: "Rotation", l: 1 },
  { key: "rs1m", label: "vs Nifty 500, 1m", f: (r) => pct(r.rs1m) },
  { key: "rs3m", label: "3m", f: (r) => pct(r.rs3m) },
  { key: "up", label: "Stocks up 1m", f: (r) => `${r.up} of ${r.n}`, sv: (r) => r.n ? r.up / r.n : null },
  { key: "inst", label: "Bulk/block net ₹cr, 30d", f: (r) => mfInst(r.inst) },
  { key: "buy", label: "Most accumulated", l: 1, f: (r) => mfSyms((r.buy || []).filter((x) => x.f > 0)), sv: (r) => r.name },
];
const MF_SCOLS = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}<span class="name">${esc(r.name)}</span>${r.u ? `<span class="mfu">${esc(r.u)}</span>` : ""}`, sv: (r) => r.sym },
  { key: "ind", label: "Theme / industry", l: 1, f: (r) => `${esc(r.theme || "–")}<span class="name">${esc(r.em ? r.em.join(", ") : r.ind || "")}</span>`, sv: (r) => r.theme || "" },
  { key: "acc", label: "Accumulation", f: (r) => ptsBar(r.acc, 100) },
  { key: "dflow", label: "Delivery flow", f: (r) => mfFlow(r.dflow) },
  { key: "udr", label: "Up ÷ down delivery", f: (r) => mfTimes(r.udr) },
  { key: "surge", label: "Delivery vs usual", f: (r) => mfTimes(r.surge) },
  { key: "inst", label: "Institutions net ₹cr, 30d", f: (r) => r.inst ? `<span title="${esc((r.by || []).map(([c, v]) => `${c}: ₹${cr(v)} cr`).join("\n"))}">${netv(r.inst)}</span>` : '<span class="dim">–</span>' },
  { key: "fii", label: "FII stake pp, last qtr", f: (r) => pp(r.fii) },
  { key: "dii", label: "DII stake pp, last qtr", f: (r) => pp(r.dii) },
  { key: "m1", label: "1m", f: (r) => pct(r.m1) },
  { key: "m3", label: "3m", f: (r) => pct(r.m3) },
  { key: "rs", label: "Strength rank", f: (r) => r.rs ?? "–" },
  { key: "trend", label: "Trend", l: 1, f: (r) => r.trend === "Below" ? '<span class="dim">Below 200-day</span>' : esc(r.trend) },
  { key: "mcap", label: "MCap ₹cr", f: (r) => cr(r.mcap) },
];
const mfAlso = (l) => (l || []).map((x) => `<span class="sym" data-sym="${esc(x.s)}" title="${esc(x.d + ": " + x.t)}">${esc(x.s)}</span>`).join(", ");
const mfSmall = (l) => (l || []).map((x) => `<a class="exsym" href="${esc(/^https:\/\//.test(x.f || "") ? x.f : exHref(x))}" target="_blank" rel="noopener" title="${esc(`${x.n}, ${x.ex}${x.sme ? " SME" : ""}${x.mcap ? `, market cap ₹${Math.round(x.mcap)} cr` : ""}. ${x.d}: ${x.t}`)}">${esc(x.s)}</a>`).join(", ");
const mfHead = (h) => h ? `<div class="regime"><b class="up">Money in:</b> ${esc(h.in.join(", ") || "no theme clearly")} &nbsp;·&nbsp; <b class="down">Money out:</b> ${esc(h.out.join(", ") || "no theme clearly")}</div>` : "";
const MF_STATE = { new: ["vb1", "New"], open: ["vn", "Hold"], sell: ["vr2", "Exit"] };
const MF_HOLD = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}<span class="name">${esc(r.ind || r.theme || "")}</span>`, sv: (r) => r.sym },
  { key: "st", label: "Status", l: 1, sv: (r) => ({ sell: 2, new: 1 }[r.st] || 0) * 1000 + (r.ret || 0), f: (r) => `<span class="vtag ${MF_STATE[r.st][0]}">${MF_STATE[r.st][1]}</span>` },
  { key: "entry", label: "Entry ₹", f: (r) => (r.st === "new" ? "~" : "") + inr(r.entry, 2) },
  { key: "stop", label: "Stop ₹", f: (r) => `<span class="down">${inr(r.stop, 2)}</span>` },
  { key: "risk", label: "Fall to stop", f: (r) => `${inr(r.risk)}%` },
  { key: "size", label: "Max share of capital*", f: (r) => `${inr(r.size)}%` },
  { key: "ret", label: "Result", f: (r) => r.st === "new" ? '<span class="dim">–</span>' : pct(r.ret) },
  { key: "rs", label: "Why", l: 1, f: (r) => `<span class="mfy">${r.rs == null ? "" : `Top ${Math.max(1, 100 - r.rs)}% strength · `}${r.m3 == null ? "" : `${r.m3 > 0 ? "+" : ""}${inr(r.m3)}% in 3 months · `}${r.high == null ? "" : r.high > -1 ? "at its 1-year high" : `${inr(-r.high)}% below 1-year high`}</span>` },
];
const MF_INV = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${symLink(r.sym)}${r.new ? ' <span class="vtag vb1">New</span>' : ""}<span class="name">${esc(r.name || "")}</span>`, sv: (r) => r.sym },
  { key: "theme", label: "Theme", l: 1, f: (r) => `<span class="tname">${esc(r.theme || "")}</span>` },
  { key: "score", label: "Idea score", f: (r) => ptsBar(Math.round(r.score), 100) },
  { key: "sales", label: "Sales YoY", f: (r) => pct(r.sales) },
  { key: "pat", label: "Profit YoY", f: (r) => pct(r.pat) },
  { key: "pe", label: "P/E", f: (r) => num1(r.pe) },
  { key: "dflow", label: "Delivery flow", f: (r) => mfFlow(r.dflow) },
  { key: "mcap", label: "MCap ₹cr", f: (r) => cr(r.mcap) },
];
const MF_DO = { new: ["vb1", "New surge"], bounce: ["vb2", "Bounce"], holding: ["vb1", "Holding gain"] };
const MF_SURGE = [
  { key: "sym", label: "Stock", l: 1, f: (r) => `${r.ex === "BSE" ? exSym(r) + ' <span class="vtag vn">BSE only</span>' : symLink(r.sym)}<span class="name">${esc(r.ind || r.name || "")}</span>`, sv: (r) => r.sym },
  { key: "do", label: "Setup", l: 1, sv: (r) => ({ new: 3, bounce: 2, holding: 1 }[r.do] || 0) * 100 - r.age, f: (r) => `<span class="vtag ${MF_DO[r.do][0]}">${MF_DO[r.do][1]}</span>${r.from ? `<span class="name">from ${esc(r.from)}, ${inr(r.bvol, 1)}× volume</span>` : ""}` },
  { key: "now", label: "Price ₹", f: (r) => inr(r.now, 2) },
  { key: "stop", label: "Stop ₹", f: (r) => `<span class="down">${inr(r.stop, 2)}</span>` },
  { key: "risk", label: "Fall to stop", sv: (r) => 1 - r.stop / r.now, f: (r) => `${inr((1 - r.stop / r.now) * 100)}%` },
  { key: "age", label: "Surge day", l: 1, f: (r) => esc(shortDate(r.d).replace(/ \d{4}$/, "")) },
  { key: "move", label: "Rise that day", f: (r) => pct(r.move) },
  { key: "vol", label: "Volume", f: (r) => `${inr(r.vol, 1)}×` },
  { key: "before", label: "6m before", f: (r) => pct(r.before) },
  { key: "ret", label: "Since surge", f: (r) => r.do === "new" ? '<span class="dim">–</span>' : pct(r.ret) },
  { key: "dii", label: "MF · FII deals ₹cr", f: (r) => r.dii || r.fii ? `${mfInst(r.dii)} · ${mfInst(r.fii)}` : '<span class="dim">–</span>' },
];
const MF_ZONE = {
  high: ["r-Green", "up", "GOOD ZONE: strong market", "Most stocks are in an uptrend, the best time for surges."],
  low: ["r-Green", "up", "GOOD ZONE, but be selective", "Few stocks are in an uptrend, so a surge now stands out. These did well in the test."],
  mid: ["r-Red", "down", "BE CAREFUL: poor zone", "Between 50% and 70% surges mostly failed in the test."],
};
function mfSurge(d) {
  const s = d.surge; if (!s || !s.zone) { $("#mfLight").innerHTML = ""; return; }
  const z = MF_ZONE[s.zone];
  $("#mfLight").innerHTML = `<div class="regime mflight ${z[0]}"><b class="${z[1]}">${z[2]}</b>${s.breadth}% of traded stocks are above their 200-day average (${s.breadth_1m}% a month ago). ${z[3]}
    <span class="dim">Average result per trade, 2019 to 2026: above 70% +11%, 50% or below +12%, in between about 0%.</span></div>`;
  table($("#mfSurge"), "mfg2", MF_SURGE, s.buy, ["do", false]);
  const list = (l, v) => l.map((r) => `${r.ex === "BSE" ? exSym(r) : `<span class="sym" data-sym="${esc(r.sym)}">${esc(r.sym)}</span>`}${v ? " " + pct(r.ret) : ""}`).join(" · ") || "none";
  $("#mfSurgeNote").innerHTML = `<p class="note">${s.scanned} companies trading ₹5 cr+ a day were scanned${s.bse == null ? " (NSE only today)" : `: NSE, plus ${s.bse} listed only on BSE`}. <b>Holding gain</b> = still above its surge-day close. <b>Bounce</b> = fell 5% or more to a moving average or the surge level, then rose 2%+ on 1.5× volume. Leave after a close below the stop.</p>
    <p class="note"><b>Watch for a bounce (${s.wait.length}):</b> ${list(s.wait)}</p>
    ${s.exit.length ? `<p class="note"><b class="down">Exit today:</b> ${list(s.exit, 1)}</p>` : ""}
    <p class="note"><b>Tested on every NSE stock since 2019, delisted ones included:</b> 1,931 surges, about +8% each after costs, held 6 months at most, but <b>only 48% won</b>: a few big winners made the profit. Last 12 months: ${s.year.n} surges, ${s.year.win}% won, average ${s.year.ret > 0 ? "+" : ""}${s.year.ret}%.</p>
    <details class="more"><summary>Failed, older and closed surges</summary><p class="note"><b>Failed (gave back the whole surge):</b> ${list(s.failed, 1)}</p><p class="note"><b>Older, still open:</b> ${list(s.older, 1)}</p><p class="note"><b>Recently closed:</b> ${list(s.closed, 1)}</p></details>`;
}
const MF_SME = [
  { key: "sym", label: "Stock", l: 1, sv: (r) => r.sym, f: (r) => `${exSym(r)}<span class="name">${esc(r.name || "")}</span><span class="name">${esc(r.ex)} SME${r.em && r.em.length ? " · " + esc(r.em.join(", ")) : ""}</span>${r.ran || r.asm ? `<span class="mfsf">${[r.ran && "Already run up", r.asm && "Surveillance"].filter(Boolean).join(" · ")}</span>` : ""}` },
  { key: "do", label: "Setup", l: 1, sv: (r) => (r.ran ? 0 : 1000) + ({ new: 3, bounce: 2, holding: 1 }[r.do] || 0) * 100 - r.age, f: (r) => `<span class="vtag ${MF_DO[r.do][0]}">${{ new: "New breakout", bounce: "Pullback recovered", holding: "Holding breakout" }[r.do]}</span><span class="name">${r.from ? `from ${esc(r.from.replace("surge", "breakout"))}, ${inr(r.bvol, 1)}× volume` : `${esc(shortDate(r.d).replace(/ \d{4}$/, ""))}: ${r.move > 0 ? "+" : ""}${inr(r.move, 1)}% on ${inr(r.vol, 1)}× volume`}</span>` },
  { key: "warn", label: "Warnings", l: 1, sv: (r) => (r.ran ? 2 : 0) + (r.asm ? 1 : 0), f: (r) => { const w = [r.ran ? `<b>Already run up:</b> ${inr(r.up50)}% above its 50-day average${r.before > 50 ? `, +${inr(r.before)}% in the 6 months before` : ""}` : "", r.asm == null ? "Surveillance status could not be read" : r.asm ? `<b>Under surveillance:</b> ${esc(r.asm)}` : "", r.t2t ? "Trade for trade: delivery only" : ""].filter(Boolean); return w.length ? `<span class="mfsw">${w.join("<br>")}</span>` : '<span class="dim">none</span>'; } },
  { key: "now", label: "Price ₹", f: (r) => inr(r.now, 2) },
  { key: "stop", label: "Stop ₹", f: (r) => `<span class="down">${inr(r.stop, 2)}</span><span class="name">${inr((1 - r.stop / r.now) * 100)}% below</span>` },
  { key: "ret", label: "Since breakout", f: (r) => r.do === "new" ? '<span class="dim">–</span>' : pct(r.ret) },
  { key: "lot", label: "One lot ₹", f: (r) => r.lot == null ? "–" : inr(r.lot) },
  { key: "val", label: "Traded a day ₹cr", f: (r) => inr(r.val, 1) },
  { key: "mcap", label: "MCap ₹cr", f: (r) => cr(r.mcap) },
];
function mfSme(d) {
  const r = d.sme, box = $("#mfSmeBox"); box.hidden = false;
  if (!r) { $("#mfSmeSum").textContent = "SME Radar: not available today"; $("#mfSme").innerHTML = ""; $("#mfSmeNote").innerHTML = '<p class="note">The SME boards could not be read at the last refresh.</p>'; return; }
  const ok = r.rows.filter((x) => !x.ran).length, list = (l, v) => l.map((x) => exSym(x) + (v ? " " + pct(x.ret) : "")).join(" · ") || "none";
  $("#mfSmeSum").textContent = `SME Radar: ${r.rows.length} small-company breakout${r.rows.length === 1 ? "" : "s"}${r.rows.length ? `, ${ok} not yet run up` : ""}`;
  table($("#mfSme"), "mfsme", MF_SME, r.rows, ["do", false]);
  $("#mfSmeNote").innerHTML = `<p class="note"><b>High risk.</b> In a rough test of 106 BSE SME breakouts (2023 to 2026, 2% costs) the average gain was 14%, but the typical trade lost 8% and only 41% won. Without the best 5% of trades the average was about 1%.${r.year.n ? ` Last 12 months on both boards: ${r.year.n} breakouts, ${r.year.win}% won, average ${r.year.ret > 0 ? "+" : ""}${r.year.ret}%.` : ""}</p>
    <p class="note">${r.scanned} of ${inr(r.listed)} companies on the NSE and BSE SME boards trade ₹1 cr+ a day. <b>New breakout</b> = up 5%+ on 3× volume to the highest close of 60 sessions. <b>Pullback recovered</b> = fell 5%+ to a moving average or the breakout level, then rose 2%+ on 1.5× volume. You can only buy and sell whole lots.</p>
    <p class="note"><b>Watch for a recovery (${r.wait.length}):</b> ${list(r.wait)}</p>${r.exit.length ? `<p class="note"><b class="down">Exit today:</b> ${list(r.exit, 1)}</p>` : ""}`;
}
function mfShort(d) {
  mfSurge(d); mfSme(d);
  const s = d.strong || { rows: [], stats: {}, closed: [] }, rows = s.rows.map((r) => { const risk = Math.max(0, (1 - r.stop / r.now) * 100); return { ...r, risk, size: Math.min(12.5, 100 / Math.max(risk, 8)) }; });
  const n = (k) => rows.filter((r) => r.st === k).length;
  table($("#mfStrong"), "mfh", MF_HOLD, rows, ["st", false]);
  $("#mfStrongNote").innerHTML = `${s.gap == null ? "" : `<div class="regime ${s.gap > 0 ? "r-Green" : "r-Red"}">Market: Nifty 500 is <b>${inr(Math.abs(s.gap), 1)}% ${s.gap > 0 ? "above" : "below"}</b> its 200-day average, so ${s.gap > 0 ? "new entries are allowed" : "<b>no new entries</b>; only hold or exit"}.</div>`}<p class="note">${n("new") || n("sell") ? "" : "<b>Nothing to do today: hold.</b> "}One stock per theme, so 8 different bets. <b>New</b> = enters at the next open. <b>Exit</b> = closed below its stop, leaves at the next open. *Size so that a stop hit costs about 1% of your capital.</p>
    <p class="note"><b>Tested Aug 2024 to Dec 2026:</b> about 25% a year (17% to 39% depending on the start date) against 1% for the Nifty 500; over 2019 to 2022 it made about 10% a year against 14%, with a 40% fall, with all the capital split equally in 8. The smaller sizes above mean smaller gains and smaller falls. <b>The worst fall was 27%</b> in the shorter test, and weak stretches lasted months. The rules were chosen on this same period and use today's index members, so expect less in real trading.</p>
    ${s.stats.done ? `<details class="more"><summary>Closed so far: ${s.stats.done}, ${s.stats.win}% won, average ${s.stats.ret > 0 ? "+" : ""}${s.stats.ret}%</summary><p class="note">${s.closed.map((e) => `${esc(e.sym)} ${pct(e.ret)} (${shortDate(e.in)} to ${shortDate(e.x)})`).join(" · ")}</p></details>` : ""}`;
  table($("#mfInvest"), "mfi", MF_INV, d.invest || [], ["score", false]);
  $("#mfInvestNote").innerHTML = 'From the Ideas tab, kept only when the stock is also in a strong uptrend with delivery buying. Click a stock for its results and filings. <b>This combination is not tested yet</b> (the Ideas history starts in Nov 2026), so read the filings before buying.';
}
function mfList(title, cls, rows, key, none) {
  return `<div class="tcard mfcol ${cls}"><h4>${title}</h4>` + (rows.length ? `<ul>` + rows.map((r) => `<li>
    <div class="mfline"><b>${esc(r.name)}</b>${mfTag(r.flow)}<span class="mfsc">${r.score} ${mfChg(r.chg5)}</span></div>
    <div class="mfsub">Delivery flow ${mfFlow(r.dflow)} · ${pct(r.rs1m)} vs Nifty 500 in 1 month · ${r.up} of ${r.n} stocks up${key === "buy" && r.up / r.n < 0.35 ? ' <b class="mfwarn">(narrow: only a few stocks are rising)</b>' : ""}${r.inst ? ` · bulk/block ${netv(r.inst)} cr` : ""}</div>
    <div class="mfsub">${key === "buy" ? "Most accumulated" : "Most sold"}: ${mfSyms((r[key] || []).filter((x) => key === "buy" ? x.f > 0 : x.f < 0))}</div>${key === "buy" && r.also && r.also.length ? `<div class="mfsub">Also entering: ${mfAlso(r.also)}</div>` : ""}${key === "buy" && r.small && r.small.length ? `<div class="mfsub">BSE and SME companies: ${mfSmall(r.small)}</div>` : ""}</li>`).join("") + "</ul>" : `<p class="note">${none}</p>`) + "</div>";
}
function mfIdea(x, i) {
  const bo = x.kind === "BO";
  return `<div class="tcard mfidea">
    <div class="thead"><span><span class="mfrank">#${i + 1}</span> ${symLink(x.sym)}</span><span class="vtag ${bo ? "vb2" : "mf-early"}">${bo ? "Breakout" : "Getting ready"}</span></div>
    <div class="tsub">${esc(x.name || "")}</div>
    <div class="mfgroup"><b>${esc(x.ind || x.theme || "")}</b> <span class="dim">${esc((x.em || [x.theme || ""]).join(", "))}</span> ${x.tlabel ? mfTag(x.tlabel) : ""}</div>
    <div class="mflv"><div><span>Close</span><b>${inr(x.close, 2)}</b></div><div><span>${bo ? "Entry: next open" : "Entry above"}</span><b>${bo ? "~" : ""}${inr(x.entry, 2)}</b></div>
      <div><span>First stop</span><b class="down">${inr(x.stop, 2)}</b><span>risk ${inr(x.risk, 1)}%</span></div></div>
    <ul class="mfwhy">${x.why.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
    ${x.warn.length ? `<ul class="mfwhy mfwarn">${x.warn.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
    <div class="tsub">${esc(x.trend)} · strength rank ${x.rs} · accumulation ${x.acc}/100 · MCap ₹${cr(x.mcap)} cr${x.known ? " · already in the track record" : ""}</div></div>`;
}
const MF_ST = { waiting: "Waiting for entry", open: "Open", stopped: "Stopped", time: "90 sessions over", missed: "Skipped: gapped too far", "no entry": "Never broke out" };
function mfRecordHtml(rec) {
  const s = rec?.stats || {};
  if (!s.logged) return '<p class="note">The record starts with the first list of ideas.</p>';
  const body = (rec.rows || []).map((e) => `<tr><td>${symLink(e.sym)}<span class="name">${e.kind === "BO" ? "Breakout" : "Getting ready"}</span></td><td class="l">${shortDate(e.d)}</td><td class="l">${esc(MF_ST[e.status] || e.status)}</td>
    <td>${e.entry ? inr(e.entry, 2) : "–"}</td><td>${e.now ? inr(e.now, 2) : "–"}</td><td>${e.stop ? inr(e.stop, 2) : "–"}</td><td>${pct(e.net)}</td><td>${pct(e.vs)}</td><td>${e.days ?? "–"}</td></tr>`).join("");
  return `<p class="note">${s.logged} logged: ${s.waiting} waiting, ${s.open} open, ${s.done} finished.${s.done ? ` Finished ones: ${s.win}% won, average ${pct(s.net)} after 0.3% costs, ${pct(s.vs)} against the Nifty 500.` : " Results will show here as ideas finish."}${s.done && s.done < 30 ? " Too few to judge yet (wait for 30 or more)." : ""}</p>
    <details class="more"><summary>Show the log, with today's trailing stops</summary><div class="tablewrap"><table class="grid"><thead><tr><th class="l">Stock</th><th class="l">Listed</th><th class="l">Now</th><th>Entry ₹</th><th>Last / exit ₹</th><th>Stop ₹</th><th>Result</th><th>vs Nifty 500</th><th>Sessions</th></tr></thead><tbody>${body}</tbody></table></div></details>`;
}
async function renderFlow() {
  let d;
  try { d = await loadMf(); } catch (e) { $("#mfTop").innerHTML = '<div class="empty">No money flow data yet: it is built with the end-of-day refresh.</div>'; return; }
  const em = d.emerging || [];
  S.mfView = S.mfView || (em.length ? "emerging" : "themes"); S.mfSide = S.mfSide || "acc";
  const c = d.cash || {};
  const tile = (n, l) => `<div class="tile mftile"><div class="n">${n}</div><div class="l">${l}</div></div>`;
  $("#mfTop").innerHTML = `<p class="note">As of ${niceDate(d.as_of)} · ${d.stocks_scanned} stocks with enough trading · rebuilt after each market close</p>
    ${mfHead(d.headline)}`;
  $("#mfTiles").innerHTML = `<div class="tiles mftiles">${tile(netv(c.fii5), "FII cash, last 5 sessions ₹cr")}${tile(netv(c.fii20), `FII cash, last ${c.days || 20} sessions ₹cr`)}${tile(netv(c.dii5), "DII cash, last 5 sessions ₹cr")}${tile(netv(c.dii20), `DII cash, last ${c.days || 20} sessions ₹cr`)}</div>`;
  mfShort(d);
  const pickSeg = (el, opts, key) => { $(el).innerHTML = opts.map(([v, l]) => `<button data-v="${v}" class="${S[key] === v ? "on" : ""}">${l}</button>`).join("");
    $(el).querySelectorAll("button").forEach((b) => b.onclick = () => { S[key] = b.dataset.v; render(); }); };
  pickSeg("#mfView", [...(em.length ? [["emerging", `Emerging (${em.length})`]] : []), ["themes", `Themes (${d.themes.length})`], ["industries", `Industries (${d.industries.length})`]], "mfView");
  const g = d[S.mfView];
  $("#mfNote").innerHTML = "<b>Money in</b> = ahead of the Nifty 500 and bought for delivery. <b>Early buying</b> = delivery buying has started, the price is not ahead yet. <b>Price only</b> = price is strong but delivery does not confirm. <b>Money out</b> = weak and sold. The number is the flow score (0–100), the arrow its change in a week." + (S.mfView === "emerging" ? " <b>Also entering</b> = companies outside the list whose filings in the last 60 days mention the theme: leads to read, not counted in the score. <b>BSE and SME companies</b> = the same for companies listed only on BSE or on an SME board, of any size: click one to open the filing." : "");
  const inn = g.filter((r) => r.flow === "Money in" || r.flow === "Early buying").slice(0, 8), out = g.filter((r) => r.flow === "Money out").sort((a, b) => a.score - b.score).slice(0, 8);
  $("#mfCols").innerHTML = mfList("Money coming in", "mfin", inn, "buy", "No group has clear delivery buying now.") + mfList("Money leaving", "mfout", out, "sell", "No group shows clear selling now.");
  $("#mfAllSum").textContent = `See all ${g.length} ${S.mfView === "emerging" ? "emerging themes" : S.mfView} in a table (sortable)`;
  table($("#mfTable"), "mfg", S.mfView === "emerging" ? [...MF_COLS, { key: "also", label: "Also entering", l: 1, f: (r) => mfAlso(r.also) || '<span class="dim">–</span>', sv: (r) => (r.also || []).length }, { key: "small", label: "BSE and SME companies", l: 1, f: (r) => mfSmall(r.small) || '<span class="dim">–</span>', sv: (r) => (r.small || []).length }] : MF_COLS, g, ["score", false]);
  // ideas
  const by = {}; d.ideas.forEach((x) => { by[x.theme] = (by[x.theme] || 0) + 1; });
  const big = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
  $("#mfIdeaHead").textContent = `Short-term setups (${d.ideas.length})`;
  $("#mfIdeaNote").innerHTML = `<p class="note">From themes with better money flow, showing accumulation, and breaking out of (or close to breaking out of) a base of 20+ sessions. <b>Treat this as a watchlist, not a proven system:</b> in the backtest (Aug 2024 to Dec 2026) it beat random stocks and the Nifty 500, but only about broke even after costs.</p>
    ${big && big[1] >= 4 ? `<div class="regime mfban">${big[1]} of the ${d.ideas.length} are in ${esc(big[0])}: they will tend to move together, so treat them as one bet when you size.</div>` : ""}
    ${d.n500_above200 ? "" : '<div class="regime mfban">The Nifty 500 is below its 200-day average.</div>'}`;
  $("#mfIdeas").innerHTML = d.ideas.map(mfIdea).join("") || '<div class="empty">No stock qualifies today.</div>';
  $("#mfRecord").innerHTML = mfRecordHtml(d.record);
  // stocks
  pickSeg("#mfSide", [["acc", "Accumulating"], ["sell", "Being sold"], ["uniq", "Unique companies"], ["all", "All"]], "mfSide");
  const sel = $("#mfTheme"), cur = sel.value;
  sel.innerHTML = '<option value="">All themes</option>' + [["Emerging themes", em.map((r) => r.name)], ["Themes", d.stocks.map((x) => x.theme)]].map(([l, a]) => a.length ? `<optgroup label="${l}">${[...new Set(a.filter(Boolean))].sort().map((t) => `<option${t === cur ? " selected" : ""}>${esc(t)}</option>`).join("")}</optgroup>` : "").join("");
  const q = $("#mfQ").value.trim().toLowerCase();
  const rows = d.stocks.filter((x) => (S.mfSide === "all" || (S.mfSide === "uniq" ? x.u : S.mfSide === "acc" ? x.acc >= 65 : x.acc <= 35)) && (!sel.value || x.theme === sel.value || (x.em || []).includes(sel.value)) && (!$("#mfInst").checked || x.inst) &&
    (!q || x.sym.toLowerCase().includes(q) || x.name.toLowerCase().includes(q) || (x.ind || "").toLowerCase().includes(q)));
  if (S.mfLast !== S.mfSide) { S.sort.mfs = { key: "acc", asc: S.mfSide === "sell" }; S.mfLast = S.mfSide; }
  $("#mfStockNote").textContent = `${rows.length} stocks${rows.length > 100 ? ", first 100 shown" : ""}. ${S.mfSide === "acc" ? "Accumulation score 65 or more." : S.mfSide === "sell" ? "Accumulation score 35 or less." : S.mfSide === "uniq" ? "Hand-picked niche leaders with few or no listed peers." : ""} Accumulation alone did not predict better returns in the backtest: use it with the theme and the chart.`;
  const st = S.sort.mfs, col = MF_SCOLS.find((x) => x.key === st.key) || MF_SCOLS[2], val = col.sv || ((r) => r[col.key]);
  const top = rows.slice().sort((a, b) => { const x = val(a), y = val(b); if (x == null) return y == null ? 0 : 1; if (y == null) return -1; return (typeof x === "string" ? x.localeCompare(y) : x - y) * (st.asc ? 1 : -1); }).slice(0, 100);
  table($("#mfStocks"), "mfs", MF_SCOLS, top, ["acc", false]);
  // FII by sector (NSDL)
  const f = d.fii;
  if (!f) { $("#mfFiiNote").textContent = "NSDL's fortnightly figures could not be read yet."; $("#mfFii").innerHTML = ""; return; }
  const n = f.labels.length, k = Math.min(6, n);
  $("#mfFiiNote").textContent = `Net equity bought or sold by foreign investors, ₹ crore, as published by NSDL every fortnight. This is actual money, not an estimate, but it comes about a week late. Latest: ${f.labels[n - 1]}.`;
  const lab = (t) => t.replace(/^([A-Za-z]{3})[a-z]*/, "$1").replace(/, \d{4}$/, "");
  const cols = [{ key: "name", label: "NSDL sector", l: 1, f: (r) => `<b>${esc(r.name)}</b>` }];
  for (let i = n - 1; i >= Math.max(0, n - 4); i--) cols.push({ key: "v" + i, label: lab(f.labels[i]), f: (r) => netv(r.v[i]), sv: (r) => r.v[i] });
  cols.push({ key: "sum6", label: `Last ${k} fortnights`, f: (r) => netv(r.sum6) }, { key: "pct", label: "Latest as % of holdings", f: (r) => r.pct == null ? "–" : `<span class="${r.pct >= 0 ? "up" : "down"}">${r.pct > 0 ? "+" : ""}${r.pct.toFixed(2)}%</span>` }, { key: "auc", label: "Holdings ₹cr", f: (r) => cr(r.auc) });
  table($("#mfFii"), "mff", cols, f.rows, ["v" + (n - 1), false]);
}

// ---------- router ----------
function currentTab() { return (location.hash.slice(1).split("/")[0]) || "today"; }
let rendering = 0;
async function render() {
  const tab = currentTab();
  const my = ++rendering;
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));
  document.querySelectorAll(".tab").forEach((s) => s.hidden = s.id !== "tab-" + tab);
  const i = S.index.dates.indexOf(S.date);
  $("#prevDay").disabled = i >= S.index.dates.length - 1;
  $("#nextDay").disabled = i <= 0;
  try {
    const day = S.date ? await loadDay(S.date) : { announcements: [], results: [], holdings: [], deals: [] };
    if (my !== rendering) return;
    if (tab === "today") { renderToday(day); renderFlowsCompact().catch(console.error); }
    else if (tab === "ideas") await renderIdeas();
    else if (tab === "fii") await renderFii();
    else if (tab === "news") await renderNews();
    else if (tab === "adding") await renderAdding();
    else if (tab === "flow") await renderFlow();
    else if (tab === "results") await renderResults(day);
    else if (tab === "holdings") await renderHoldings(day);
    else if (tab === "deals") renderDeals(day);
    else if (tab === "watch") await renderWatch();
    else if (tab === "stock") await renderStock(decodeURIComponent(location.hash.split("/")[1] || "").toUpperCase());
  } catch (e) {
    console.error(e);
    $("#tab-" + tab).insertAdjacentHTML("afterbegin", `<div class="empty">Could not load data (${esc(e.message)}).</div>`);
  }
}

async function init() {
  if (sb) {
    const ses = await session();
    if (!ses) { showSignIn(); return; }
    $("#signOut").hidden = false;
    $("#signOut").onclick = async () => { await sb.auth.signOut(); location.reload(); };
    loadWatch().catch(() => null);
  }
  try { S.index = await getJSON("data/index.json?" + Date.now()); }
  catch (e) { $("#updated").textContent = "No data yet — the first collection has not run."; S.index = { dates: [] }; }
  const dates = S.index.dates || [];
  S.date = dates[0] || null;
  const partial = new Set(S.index.partial || []);
  $("#dateSel").innerHTML = dates.map((d) => `<option value="${d}">${niceDate(d)}${partial.has(d) ? " · partial" : ""}</option>`).join("");
  const lr = S.index.last_refresh;
  if (lr && lr.at) $("#updated").textContent = "Updated " + new Date(lr.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) +
    " IST · " + (lr.mode === "mid" ? "2 PM refresh (partial day)" : "end-of-day refresh");
  else if (S.index.updated) $("#updated").textContent = "Updated " + new Date(S.index.updated).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " IST";
  $("#dateSel").onchange = () => { S.date = $("#dateSel").value; S.tag = null; render(); };
  $("#prevDay").onclick = () => { const i = dates.indexOf(S.date); if (i < dates.length - 1) { S.date = dates[i + 1]; $("#dateSel").value = S.date; render(); } };
  $("#nextDay").onclick = () => { const i = dates.indexOf(S.date); if (i > 0) { S.date = dates[i - 1]; $("#dateSel").value = S.date; render(); } };
  ["#todayQ", "#resQ", "#holdQ", "#dealQ", "#addQ", "#newsQ", "#ideaQ", "#mfQ"].forEach((s) => $(s).addEventListener("input", render));
  ["#showOther", "#resCap", "#resVerdict", "#holdMin", "#instOnly", "#dealSide", "#addSide", "#addMin", "#ideaTheme", "#ideaLabel", "#mfTheme", "#mfInst"].forEach((s) => $(s).addEventListener("change", render));
  $("#stockQ").addEventListener("change", () => goToStock($("#stockQ").value));
  scrRestore();
  $$("#scrMode button").forEach((b) => { b.onclick = () => { scrSetMode(b.dataset.mode); scrSave(scrRead()); }; });
  $("#scrForm").addEventListener("submit", (e) => {
    e.preventDefault();
    S.scr = scrRead(); scrSave(S.scr);
    if (location.hash === "#stock") render(); else location.hash = "#stock";
  });
  $("#scrClear").onclick = () => {
    const mode = scrModeNow();
    (mode === "growth" ? SCR_GFIELDS : SCR_FIELDS).forEach(([id]) => { $("#" + id).value = ""; });
    $("#scrLatestQ").checked = false;
    S.scr = null; scrSave(scrRead());
    if (location.hash === "#stock") render();
  };
  const gq = $("#globalQ");
  gq.addEventListener("focus", ensureSearch);
  gq.addEventListener("change", async () => { await goToStock(gq.value); gq.value = ""; gq.blur(); });
  document.addEventListener("click", (e) => { const s = e.target.closest(".sym"); if (s) location.hash = "#stock/" + encodeURIComponent(s.dataset.sym); });
  window.addEventListener("hashchange", render);
  render();
}
init();


// ---------- manual refresh (same way as the F&O Desk's "Run scan") ----------
// The button adds a row to scan_requests; the database starts the GitHub job.
// Progress is read from GitHub's public run list, so no GitHub login is needed.
const GH = { repo: "vs916491-maker/NSE-fundamentals-desk", wf: "collect.yml" };
const ls = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
             set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };
let refreshTimer = null;
const hhmm = (t) => new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

function panel(html) { const p = $("#refreshPanel"); p.innerHTML = `<button class="rclose" aria-label="Close">×</button>${html}`; p.hidden = false;
  p.querySelector(".rclose").onclick = () => { p.hidden = true; }; }
function setBtn(busy, title) { const b = $("#refreshBtn"); b.classList.toggle("busy", busy); b.textContent = busy ? "↻ Refreshing…" : "↻ Refresh"; b.title = title || "Refresh the data now"; }

async function pollRun(since) {
  clearTimeout(refreshTimer);
  if (Date.now() - new Date(since) > 45 * 60000) { ls.set("refreshSince", null); setBtn(false); return; }
  try {
    const r = await fetch(`https://api.github.com/repos/${GH.repo}/actions/workflows/${GH.wf}/runs?event=workflow_dispatch&per_page=3`,
      { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) throw new Error(`GitHub status ${r.status}`);
    const run = ((await r.json()).workflow_runs || []).find((x) => new Date(x.created_at) >= new Date(since) - 60000);
    if (!run || run.status !== "completed") {
      setBtn(true, run ? `Running since ${hhmm(run.run_started_at || run.created_at)} · takes about 10 minutes` : "Starting…");
      refreshTimer = setTimeout(() => pollRun(since), 30000);
      return;
    }
    ls.set("refreshSince", null); setBtn(false);
    if (run.conclusion === "success") {
      panel(`<b>Refresh finished at ${hhmm(run.updated_at)}.</b><p>The new data is live within a minute.</p><button class="rbtn" id="rReload">Reload now</button>`);
      $("#rReload").onclick = () => location.reload();
    } else {
      panel(`<b>The refresh did not finish (${esc(run.conclusion)}).</b><p><a href="${esc(run.html_url)}" target="_blank" rel="noopener">Details on GitHub ↗</a></p>`);
    }
  } catch (e) {
    // can't see progress (e.g. GitHub's hourly limit for anonymous checks); the refresh itself still runs
    refreshTimer = setTimeout(() => pollRun(since), 60000);
  }
}

async function startRefresh() {
  const ses = await session();
  if (!ses) { panel(`<b>Sign in first.</b><p>The Refresh button works after signing in with your F&O Desk email and password.</p>`); return; }
  setBtn(true, "Starting…");
  const since = new Date().toISOString();
  const { data, error } = await sb.from("scan_requests").insert({ kind: "fundamentals" }).select("status").single();
  if (error) {
    setBtn(false);
    panel(`<b>Refresh not started.</b><p>${/kind_check|violates check/i.test(error.message)
      ? "The database doesn't know this button yet: run <code>supabase/002_refresh_button.sql</code> once in Supabase → SQL Editor."
      : esc(error.message)}</p>`);
    return;
  }
  if (data && data.status === "skipped") {
    panel(`<b>A refresh started in the last 10 minutes.</b><p>It's still running; the button shows its progress.</p>`);
    const prev = ls.get("refreshSince"); pollRun(prev || new Date(Date.now() - 10 * 60000).toISOString()); return;
  }
  ls.set("refreshSince", since);
  panel(`<b>Refresh started.</b><p>It takes about 10 minutes. Before 6:30 PM it's the partial (2 PM) refresh; after that it's the end-of-day refresh with the email. The button shows progress.</p>`);
  pollRun(since);
}

$("#refreshBtn").onclick = () => {
  if ($("#refreshBtn").classList.contains("busy")) { panel(`<b>Refresh in progress.</b><p>${esc($("#refreshBtn").title)}</p>`); return; }
  startRefresh();
};
ls.set("ghToken", null);  // the earlier GitHub-token approach is no longer used
if (ls.get("refreshSince")) pollRun(ls.get("refreshSince"));
