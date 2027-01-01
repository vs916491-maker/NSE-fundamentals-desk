"""Money Flow tab (his request, 31 Dec 2026): in which themes and stocks money is flowing, and up to 10 ideas.

Main measure: DELIVERY money flow. Each day (where the price closed in its range, -1..+1) x (shares taken
to delivery), summed over 20 sessions and divided by the shares delivered. + = delivered on strong closes
(accumulation), - = delivered on weak closes (selling). Intraday churn is left out.
Added: bulk / block deals by institutions (inst_deals.json) and, per NSDL sector, the actual net equity
buying by foreign investors, published every fortnight (fpi.nsdl.co.in).

Prices, volume and delivery come from the Sector Strength repo's stored NSE files (~750 stocks: Nifty 500 +
Microcap 250 + F&O); days it does not have yet are read from NSE's own bhavcopy.

Ideas (rules tested in tests/moneyflow_backtest.py): theme in the better half for delivery money flow,
stock in the top 40% for 3/6-month strength, price in an uptrend or a new one, 2 of 3 accumulation signs, and a
calm base of 20-60 sessions that it
  BO  has just closed above today, or
  GR  is within 3% of clearing while its last 10 lows hold above the base low ("getting ready").
Exit: stop at the base low or 4 ATR, then trailing 4 ATR below the highest close; 90 sessions at most.
Emerging themes (information only, never used by the ideas): collector/emerging.csv lists each theme's words and its
known stocks (a stock can be in several); companies outside the list whose filings use those words are shown as
"also entering". collector/unique.csv = niche leaders. Listed stocks that Sector Strength does not hold get their own
price history from NSE (cache/mf_extra/), kept out of the 23 themes, the strength ranks and the ideas.
The two short lists at the top (31 Dec 2026, "too messy, useless to trade or build the investment idea"):
  surge   first list since "they are already run up": a day of +5% or more on 3x volume and 2x delivery, closing strong, within
          10% of the 1-year high, in a stock up no more than 30% in 6 months and 15% in 3 months before that day. Every
          NSE company (allmarket.py), no Nifty 500 rule (his request, 1 Jan 2027). Shown only while it holds its gain or has
          bounced on volume from support. Out on a 6 ATR trailing stop or after 120 sessions.
  strong  up to 8 stocks, the strongest uptrend of each theme within 10% of its 1-year high, no new ones while the
          Nifty 500 is below its 200-day average (both taken from the US Top 5 review, 31 Dec 2026), bought at the next open and held until a close under a
          6 ATR trailing stop; a sold stock is replaced the same evening. Same code in the live job and the backtest.
  invest  1-year ideas (Ideas tab) that are also in a strong uptrend with delivery buying. Not backtested.
Files: site/data/moneyflow.json, cache/strong_log.json, cache/moneyflow_log.json (track record), cache/fii_sector.json."""
from __future__ import annotations

import csv
import html
import io
import logging
import os
import re
import time
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd

import industry

log = logging.getLogger("moneyflow")
SS_RAW = "https://raw.githubusercontent.com/vs916491-maker/Nifty-sector-strength/main/data/"
BHAV = "https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{}.csv"
IDX = "https://nsearchives.nseindia.com/content/indices/ind_close_all_{}.csv"
NSDL = "https://www.fpi.nsdl.co.in/web/"
MONTHS = 20                 # months of history read on each run
MIN_VALUE_CR = 5            # 20-day average turnover
MIN_PRICE = 30
MIN_THEME, MIN_IND, MIN_EM = 7, 4, 3   # smallest group shown
NEW_DAYS = 60               # "also entering": filings of the last 60 days
NOT_NEWS = re.compile(r"incident|ransomware|unauthori[sz]ed|fraud|news item|media report|clarif|penalt|litigation|trading window|address of", re.I)
FLOW_IN, FLOW_OUT = 55, 40  # flow score limits for the labels
FLOW_DLV = 0.03             # delivery money flow that counts as clear buying (-0.03 = selling)
BASES = (20, 25, 30, 40, 50, 60)
NEAR = 0.97                 # getting ready: within 3% of the top of the base
RS_MIN, THEME_MIN, SIGNS_MIN = 0.60, 0.50, 2
UDR_MIN, SURGE_MIN = 1.1, 1.1
TRAIL, MAX_DAYS, WAIT = 4.0, 90, 10
TOP_N = 10
OFF_PAGE = ("stocks", "ideas", "record", "fii", "strong", "n500_above200")
COST = 0.3                  # round trip, %
SLOTS, S_RS, S_TRAIL, S_NEAR = 8, 0.80, 6.0, 0.10     # strong list; S_NEAR = within 10% of the 1-year high
INV_DLV, INV_MAX = 0.05, 8              # invest list
# fresh surge list (tests/setup_research.py): a strong day on heavy volume in a stock that has not run up yet
G_DAY, G_VOL, G_DLV, G_CLV, G_R6, G_R3, G_NEAR, G_GAP = .05, 3.0, 2.0, .3, .30, .15, .10, .08
G_TRAIL, G_DAYS = 6.0, 120              # exit: 6 ATR trailing stop or 120 sessions
G_HOLD, G_BACK, G_RECENT = 10, 30, 3    # "holding" up to 10 sessions after the surge; bounces up to 30 sessions after it, seen in the last 3
G_PULL, G_UP, G_BVOL, G_TOUCH = .05, .02, 1.5, .02      # bounce: 5%+ off the high, then +2% on 1.5x volume within 2% of support
G_LOW, G_HIGH = 50, 70                  # breadth (% of traded stocks above their 200-day average): the zone between is the poor one
QV = {"Leading": 1, "Improving": 0.65, "Weakening": 0.35, "Lagging": 0}
COLS = ["date", "symbol", "open", "high", "low", "close", "volume", "deliv_pct"]


# ---------------------------------------------------------------- data
def _csv(n, url, **kw):
    return pd.read_csv(io.BytesIO(n.get(url, raw=True, tries=3)), **kw)


def _bhav_day(n, d: date):
    raw = n.get(BHAV.format(d.strftime("%d%m%Y")), raw=True, tries=2)
    b = pd.read_csv(io.BytesIO(raw), skipinitialspace=True)
    b.columns = [c.strip() for c in b.columns]
    for c in ("SYMBOL", "SERIES", "DATE1"):
        b[c] = b[c].astype(str).str.strip()
    b = b[b.SERIES.isin(["EQ", "BE"])]
    if b.empty or datetime.strptime(b.DATE1.iloc[0].title(), "%d-%b-%Y").date() != d:
        return None         # holiday: NSE serves an older file
    out = pd.DataFrame({"date": d.isoformat(), "symbol": b.SYMBOL, "open": b.OPEN_PRICE, "high": b.HIGH_PRICE, "low": b.LOW_PRICE,
                        "close": b.CLOSE_PRICE, "volume": b.TTL_TRD_QNTY, "deliv_pct": pd.to_numeric(b.DELIV_PER, errors="coerce")})
    return out.drop_duplicates("symbol")


def load(n, last: date, own_ca: dict):
    """(wide tables adjusted for splits / bonuses / demergers, Nifty 500 closes)."""
    months, d = [], last.replace(day=1)
    while len(months) < MONTHS:
        months.append(d.strftime("%Y-%m"))
        d = (d - timedelta(days=1)).replace(day=1)
    px, ix = [], []
    for k, m in enumerate(months):
        try:
            px.append(_csv(n, f"{SS_RAW}stocks/{m}.csv", usecols=COLS))
            i = _csv(n, f"{SS_RAW}indices/{m}.csv", usecols=["date", "index", "close"])
            ix.append(i[i["index"].str.lower() == "nifty 500"][["date", "close"]])
        except RuntimeError:
            if k:           # the newest month's file may not exist on its first day
                raise
    raw, idx = pd.concat(px), pd.concat(ix)
    have = date.fromisoformat(raw.date.max())
    universe = set(raw[raw.date >= (have - timedelta(days=30)).isoformat()].symbol)
    d = have + timedelta(days=1)
    while d <= last:
        if d.weekday() < 5:
            try:
                day = _bhav_day(n, d)
                if day is not None:
                    raw = pd.concat([raw, day[day.symbol.isin(universe)]])
                    j = _csv(n, IDX.format(d.strftime("%d%m%Y")))
                    j = j[j["Index Name"].str.strip().str.lower() == "nifty 500"]
                    if len(j):
                        idx = pd.concat([idx, pd.DataFrame({"date": [d.isoformat()], "close": [float(j["Closing Index Value"].iloc[0])]})])
            except RuntimeError as e:
                log.warning("day %s: %s", d, e)
        d += timedelta(days=1)
    raw["date"] = pd.to_datetime(raw["date"])
    T = {c: raw.pivot_table(index="date", columns="symbol", values=c, aggfunc="last").sort_index() for c in COLS[2:]}
    ca = [_csv(n, f"{SS_RAW}meta/{f}.csv", usecols=["symbol", "ex_date", "factor"]) for f in ("corporate_actions", "manual_adjustments")]
    # events the Sector Strength files do not have yet (it updates later in the evening)
    ca.append(pd.DataFrame([(s, x, 1 / f) for s, v in own_ca.items() for x, f in v if x > have.isoformat()], columns=["symbol", "ex_date", "factor"]))
    ca = pd.concat([x for x in ca if len(x)]).dropna().groupby(["symbol", "ex_date"], as_index=False).factor.prod()
    adjust(T, ca)
    n5 = pd.to_numeric(idx.set_index(pd.to_datetime(idx.date)).close)
    return T, n5[~n5.index.duplicated(keep="last")].reindex(T["close"].index).ffill()


def adjust(T, ca):
    adj = pd.DataFrame(1.0, index=T["close"].index, columns=T["close"].columns)
    for r in ca.itertuples():
        if r.symbol in adj.columns:
            adj.loc[adj.index < pd.Timestamp(r.ex_date), r.symbol] *= r.factor
    for c in ("open", "high", "low", "close"):
        T[c] = T[c] * adj
    T["volume"] = T["volume"] / adj


# ---------------------------------------------------------------- measures (every row uses that day or earlier)
def _s(x, k):
    return x.rolling(k, min_periods=int(k * .8)).sum()


def _m(x, k):
    return x.rolling(k, min_periods=int(k * .8)).mean()


def measures(T, n5, theme: dict) -> dict:
    O, H, L, C, V, P = (T[k] for k in ("open", "high", "low", "close", "volume", "deliv_pct"))
    f = {"o": O, "h": H, "l": L, "c": C, "vol": V}
    DV = V * P.fillna(P.rolling(20, min_periods=5).mean()) / 100
    clv = ((2 * C - H - L) / (H - L).replace(0, np.nan)).fillna(0)
    f["dv"], f["clv"], f["dval"] = DV, clv, C * DV
    f["dflow"] = _s(clv * DV, 20) / _s(DV, 20)
    up, dn = C > C.shift(), C < C.shift()
    f["udr"] = _s(DV.where(up, 0), 25) / _s(DV.where(dn, 0), 25).replace(0, np.nan)
    f["surge"] = _m(DV, 10) / _m(DV, 50).shift(10)
    d20, d50, d200 = _m(C, 20), _m(C, 50), _m(C, 200)
    f["d50"], f["d200"] = d50, d200
    pc = C.shift()
    tr = np.fmax(np.fmax((H - L).to_numpy(), (H - pc).abs().to_numpy()), (L - pc).abs().to_numpy())
    f["atr"] = atr = pd.DataFrame(tr, C.index, C.columns).ewm(alpha=1 / 14).mean()
    f["val"] = _m(C * V, 20) / 1e7
    f["m1"], f["m3"] = C.pct_change(21, fill_method=None), C.pct_change(63, fill_method=None)
    f["rs"] = (.4 * f["m3"] + .6 * C.pct_change(126, fill_method=None)).rank(axis=1, pct=True)
    f["vr"] = V / _m(V, 20).shift()
    ok = (f["val"] >= MIN_VALUE_CR) & (C >= MIN_PRICE) & d200.notna() & (C.pct_change(fill_method=None).abs().rolling(60, min_periods=1).max() < .35)
    top = pd.DataFrame(np.nan, C.index, C.columns)
    bot, ln = top.copy(), top.copy()
    lim = np.minimum(.25, np.maximum(.10, 5.5 * (atr.shift() / C.shift())))
    for k in BASES:         # the longest calm base that ended yesterday
        t, b = H.shift().rolling(k).max(), L.shift().rolling(k).min()
        w = t / b - 1
        good = (w <= lim) & ((C.shift() / C.shift(k) - 1).abs() <= .6 * w)
        top, bot, ln = top.mask(good, t), bot.mask(good, b), ln.mask(good, k)
    f["top"], f["bot"], f["len"] = top, bot, ln
    f["uptrend"] = (C > d50) & (d50 > d200) & (d200 > d200.shift(20))
    f["newtrend"] = (C > d50) & (C > d200) & ~f["uptrend"] & (d50 > d50.shift(10))
    f["signs"] = (f["dflow"] > 0).astype(int) + (f["udr"] > UDR_MIN) + (f["surge"] > SURGE_MIN)
    f["ok"], f["n5"], f["theme"] = ok, n5, theme
    # theme delivery flow, ranked between themes
    f["tflow"] = tf = group_flow(f, theme, MIN_THEME)
    rk = tf.rank(axis=1, pct=True)
    f["trank"] = pd.DataFrame({s: rk[theme[s]] if theme.get(s) in rk.columns else np.nan for s in C.columns}, index=C.index)
    gate = ok & (f["uptrend"] | f["newtrend"]) & (f["trank"] >= THEME_MIN) & (f["rs"] >= RS_MIN) & (f["signs"] >= SIGNS_MIN) & ln.notna()
    f["BO"] = gate & (C > top) & (C.shift() <= top) & (C > O) & (clv >= 0)
    f["GR"] = gate & (C <= top) & (C >= top * NEAR) & (L.shift().rolling(10).min() >= bot * 1.005)
    f["score"] = (f["rs"] + f["trank"]).where(f["BO"] | f["GR"])
    return f


def _groups(f, g, least: int) -> pd.Series:
    """symbol -> group. `g` is a dict, or (symbol, group) pairs when a stock can be in several groups."""
    pairs = [(k, v) for k, v in (g.items() if isinstance(g, dict) else g) if v and k in f["c"].columns]
    s = pd.Series([v for _, v in pairs], index=[k for k, _ in pairs], dtype=object)
    return s[s.map(s.value_counts()) >= least]


def group_flow(f, g, least):
    s = _groups(f, g, least)
    a = _s((f["clv"] * f["dval"])[s.index].T.groupby(s.to_numpy()).sum().T, 20)
    return a / _s(f["dval"][s.index].T.groupby(s.to_numpy()).sum().T, 20)


def label(score, flow, rs1m, quadrant):
    if flow is None or flow != flow:
        return "Neutral"
    if flow >= FLOW_DLV:
        if score >= FLOW_IN and rs1m > 0:
            return "Money in"
        return "Early buying" if quadrant in ("Leading", "Improving") else "Neutral"
    if score >= FLOW_IN:
        return "Price only"
    return "Money out" if score < FLOW_OUT and flow <= -FLOW_DLV else "Neutral"


def group_rows(f, g, least, inst, mcap):
    """One row per theme / industry with the flow score, now and 5 sessions ago."""
    s = _groups(f, g, least)
    flow = group_flow(f, g, least)
    ret = f["c"].pct_change(fill_method=None)[s.index].clip(-.2, .2).T.groupby(s.to_numpy()).mean().T.fillna(0)
    lvl, n5 = (1 + ret).cumprod(), f["n5"]
    rel = lvl.div(n5 / n5.iloc[0], axis=0) * 100
    ratio = 100 + (rel / rel.rolling(50).mean() - 1) * 100
    mom = 100 + (ratio / ratio.shift(10) - 1) * 100
    v = f["dval"][s.index].T.groupby(s.to_numpy()).sum().T
    surge = _m(v, 10) / _m(v, 50).shift(10)
    r1 = (lvl.pct_change(21).sub(n5.pct_change(21), axis=0)) * 100
    r3 = (lvl.pct_change(63).sub(n5.pct_change(63), axis=0)) * 100

    def at(i):
        q = {k: ("Leading" if m >= 100 else "Weakening") if r >= 100 else ("Improving" if m >= 100 else "Lagging")
             for k, r, m in zip(ratio.columns, ratio.iloc[i], mom.iloc[i])}
        rk = (r1.iloc[i] + .5 * r3.iloc[i]).rank(pct=True)
        sc = {k: round(100 * (.4 * rk[k] + .3 * min(1, max(0, .5 + (flow[k].iloc[i] if flow[k].iloc[i] == flow[k].iloc[i] else 0) * 5)) + .3 * QV[q[k]])) for k in rk.index}
        return sc, q
    now, quad = at(-1)
    old, _ = at(-6)
    c, d50, m1 = f["c"].iloc[-1], f["d50"].iloc[-1], f["m1"].iloc[-1] * 100
    out = []
    for k in now:
        mem = list(s.index[s == k])
        have = [x for x in mem if c[x] == c[x] and m1[x] == m1[x]]
        liq = sorted((x for x in have if bool(f["ok"][x].iloc[-1])), key=lambda x: -(f["dflow"][x].iloc[-1] if f["dflow"][x].iloc[-1] == f["dflow"][x].iloc[-1] else -9))
        pick = lambda xs: [{"s": x, "f": round(float(f["dflow"][x].iloc[-1]), 2), "m1": round(float(m1[x]), 1)} for x in xs]  # noqa: E731
        net = round(sum(inst.get(x, {}).get("net", 0) for x in mem), 1)
        out.append({"name": k, "n": len(have), "score": now[k], "chg5": now[k] - old[k], "flow": label(now[k], float(flow[k].iloc[-1]), float(r1[k].iloc[-1]), quad[k]),
                    "dflow": _r(flow[k].iloc[-1], 3), "surge": _r(surge[k].iloc[-1], 2), "quad": quad[k], "m1": _r((lvl[k].iloc[-1] / lvl[k].iloc[-22] - 1) * 100, 1),
                    "rs1m": _r(r1[k].iloc[-1], 1), "rs3m": _r(r3[k].iloc[-1], 1), "up": int(sum(m1[x] > 0 for x in have)),
                    "b50": round(100 * sum(c[x] > d50[x] for x in have) / len(have)) if have else None, "inst": net,
                    "buy": pick(liq[:3]), "sell": pick(liq[::-1][:3]), "mcap": round(sum(mcap.get(x) or 0 for x in mem))})
    return sorted(out, key=lambda x: -x["score"])


def _r(v, k=2):
    return None if v is None or v != v or abs(v) == float("inf") else round(float(v), k)


# ---------------------------------------------------------------- bulk / block deals and foreign money by sector
def inst_net(j, as_of: date, days=30) -> dict:
    """Net institutional bulk / block buying per stock over the last 30 days, ₹ cr."""
    out, since = {}, (as_of - timedelta(days=days)).isoformat()
    if not j:
        return out
    ix = {c: i for i, c in enumerate(j["cols"])}
    for r in j["rows"]:
        if r[ix["date"]] < since or r[ix["type"]] not in ("FII", "DII", "Fund"):
            continue
        o = out.setdefault(r[ix["sym"]], {"net": 0.0, "by": {}})
        v = (r[ix["value_cr"]] or 0) * (1 if r[ix["side"]] == "BUY" else -1)
        o["net"] += v
        o["by"][r[ix["client"]]] = o["by"].get(r[ix["client"]], 0) + v
    for o in out.values():
        o["net"] = round(o["net"], 1)
        o["by"] = [[k, round(v, 1)] for k, v in sorted(o["by"].items(), key=lambda kv: -abs(kv[1]))[:3]]
    return out


def _num(t):
    t = re.sub(r"[,\s]", "", t)
    neg = t.startswith("(") or t.startswith("-")
    t = t.strip("()-")
    return (-1 if neg else 1) * float(t) if re.fullmatch(r"[\d.]+", t or "") else None


def parse_fpi(page: str):
    """({fortnight label: {sector: net equity ₹ cr}}, {sector: equity holdings ₹ cr}) from one NSDL report."""
    rows = [[re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", c))).strip() for c in re.findall(r"<t[dh].*?</t[dh]>", r, re.S | re.I)]
            for r in re.findall(r"<tr.*?</tr>", page, re.S | re.I)]
    head = next(r for r in rows if sum("Net Investment" in c for c in r) == 2)
    labels = [c.replace("Net Investment", "").strip() for c in head if "Net Investment" in c]
    hdr = next(r for r in rows if len(r) > 60 and r[0].startswith("Sr"))
    eq = [i for i, c in enumerate(hdr) if c == "Equity"]
    width = (len(hdr) - 2) // 8          # 8 blocks: holdings, net, net, holdings, each in ₹ and US$
    first = [2 + width * k for k in (2, 4, 6)]
    if any(i not in eq for i in first):
        raise ValueError("NSDL table layout changed")
    net, auc = {labels[0]: {}, labels[1]: {}}, {}
    for r in rows:
        if len(r) == len(hdr) and re.fullmatch(r"\d+", r[0]):
            net[labels[0]][r[1]], net[labels[1]][r[1]], auc[r[1]] = _num(r[first[0]]), _num(r[first[1]]), _num(r[first[2]])
    if len(auc) < 15:
        raise ValueError("NSDL table: too few sectors")
    return net, auc


def _label_date(t):
    m = re.match(r"([A-Za-z]+)\s+\d+\s*-\s*(\d+),\s*(\d{4})", t)
    return datetime.strptime(f"{m.group(1)[:3]} {m.group(2)} {m.group(3)}", "%b %d %Y").date().isoformat()


def fii_sectors(n, path, jload, jsave, keep=8):
    """Foreign investors' net equity buying per NSDL sector for the last `keep` fortnights."""
    st = jload(path, {"net": {}, "auc": {}, "files": []})
    try:
        sel = n.get(NSDL + "Reports/FPI_Fortnightly_Selection.aspx", raw=True, tries=2).decode(errors="ignore")
        opts = re.findall(r'value="~/(StaticReports/Fortnightly[^"]+)"', sel)[:keep]
        for k, u in enumerate(opts):
            if u in st["files"]:
                continue
            net, auc = parse_fpi(n.get(NSDL + u, raw=True, tries=2).decode(errors="ignore"))
            for lb, v in net.items():        # each report also repeats (and may revise) the fortnight before
                if _label_date(lb) not in st["net"] or k == 0:
                    st["net"][_label_date(lb)] = {"label": lb, "v": v}
            if k == 0:
                st["auc"] = auc
            st["files"] = (st["files"] + [u])[-30:]
        st["net"] = dict(sorted(st["net"].items())[-keep:])
        jsave(path, st)
    except Exception as e:  # noqa: BLE001
        log.warning("NSDL sector data: %s", e)
        print(f"::warning title=FII money by sector::{type(e).__name__}: {e} (last saved figures kept)"[:300])
    ds = sorted(st["net"])
    if not ds:
        return None
    rows = []
    for s in st["net"][ds[-1]]["v"]:
        if s.lower() in ("sovereign", "others", "diversified"):
            continue
        v = [st["net"][d]["v"].get(s) for d in ds]
        a = st["auc"].get(s)
        l6 = [x for x in v[-6:] if x is not None]
        rows.append({"name": s, "v": v, "last": v[-1], "sum6": round(sum(l6)) if l6 else None, "auc": a,
                     "pct": round(v[-1] / a * 100, 2) if a and v[-1] is not None else None})
    return {"labels": [st["net"][d]["label"] for d in ds], "to": ds[-1], "rows": sorted(rows, key=lambda r: -(r["last"] or 0))}


# ---------------------------------------------------------------- ideas and their track record
def plan(f, sym, kind):
    """Entry, stop and risk for today's idea."""
    x = lambda k: float(f[k][sym].iloc[-1])  # noqa: E731
    entry = x("c") if kind == "BO" else x("top") * 1.002
    stop = max(x("bot"), entry - TRAIL * x("atr"))
    return entry, stop


def walk(f, e: dict) -> dict:
    """Result of one logged idea so far, worked out from the prices again each evening (same rules as the backtest)."""
    c = f["c"].get(e["sym"])
    d = pd.Timestamp(e["d"])
    if c is None or d not in c.index:
        return e
    k = float(c[d]) / e["close"]                      # later split / bonus: bring the logged levels to today's units
    top, bot = e["top"] * k, e["bot"] * k
    o, h, l, a = (f[z][e["sym"]].to_numpy() for z in ("o", "h", "l", "atr"))
    c, ix = c.to_numpy(), f["c"].index
    i, n = ix.get_loc(d), len(ix)
    e = {**e, "status": "waiting"}
    st = None
    if e["kind"] == "GR":
        lv = top * 1.002
        for q in range(i + 1, min(n, i + 1 + WAIT)):
            if not np.isfinite(c[q]):
                continue
            if o[q] > lv * 1.03:
                return {**e, "status": "missed", "x": str(ix[q].date())}
            if h[q] >= lv:
                st, ent = q, max(lv, o[q])
                break
            if c[q] < bot:
                return {**e, "status": "no entry", "x": str(ix[q].date())}
        if st is None:
            return {**e, "status": "no entry" if n > i + WAIT else "waiting"}
    else:
        if i + 1 >= n or not np.isfinite(o[i + 1]):
            return e
        st, ent = i + 1, o[i + 1]
    stop = max(bot, ent - TRAIL * a[i])
    if stop >= ent:
        return {**e, "status": "missed", "x": str(ix[st].date())}
    risk, hi, last = ent - stop, ent, ent
    n5 = f["n5"].to_numpy()

    def res(q, px, status):
        return {**e, "status": status, "in": str(ix[st].date()), "entry": round(ent, 2), "now": round(px, 2), "stop": round(stop, 2),
                "net": round((px / ent - 1) * 100 - (COST if status != "open" else 0), 2), "r": round((px - ent) / risk, 2),
                "vs": round((px / ent - n5[q] / n5[st - 1]) * 100, 2), "days": int(q - st + 1), "x": None if status == "open" else str(ix[q].date())}
    for q in range(st, n):
        if not np.isfinite(c[q]):
            continue
        if q - st >= MAX_DAYS:
            return res(q - 1, last, "time")
        if l[q] <= stop:
            return res(q, stop if q == st else min(o[q], stop), "stopped")
        last, hi = c[q], max(hi, c[q])
        stop = max(stop, hi - TRAIL * a[q])
    return res(n - 1, last, "open")


def record(f, ideas, path, jload, jsave):
    logd = jload(path, [])
    day = str(f["c"].index[-1].date())
    logd = [e for e in logd if e["d"] != day]         # a second run on the same evening replaces that day's list
    logd = [walk(f, e) if e.get("status") in ("waiting", "open", None) else e for e in logd]
    busy = {e["sym"] for e in logd if e.get("status") in ("waiting", "open")}
    for x in ideas:
        x["known"] = x["sym"] in busy
        if not x["known"]:
            logd.append({"d": day, "sym": x["sym"], "kind": x["kind"], "theme": x["theme"], "close": x["close"], "top": x["top"], "bot": x["bot"], "status": "waiting"})
    jsave(path, logd)
    done = [e for e in logd if e.get("status") in ("stopped", "time")]
    s = {"logged": len(logd), "waiting": sum(e["status"] == "waiting" for e in logd), "open": sum(e["status"] == "open" for e in logd), "done": len(done)}
    if done:
        s.update({"win": round(100 * sum(e["net"] > 0 for e in done) / len(done)), "net": round(sum(e["net"] for e in done) / len(done), 2),
                  "vs": round(sum(e["vs"] for e in done) / len(done), 2)})
    return {"stats": s, "rows": sorted(logd, key=lambda e: e["d"], reverse=True)[:150]}


def _last(f):
    return {k: f[k].iloc[-1] for k in ("c", "dflow", "udr", "surge", "rs", "m1", "m3", "val", "signs", "ok", "uptrend", "newtrend", "BO", "GR", "score",
                                 "top", "bot", "len", "vr", "trank", "d50", "d200", "atr")}


def stock_rows(f, last, theme, basic, inst, names, mcap, hold, only=None):
    stocks = []
    for s in f["c"].columns[last["ok"].fillna(False).to_numpy(dtype=bool)]:
        if only is not None and s not in only:
            continue
        i, h = inst.get(s), hold.get(s) or {}
        dl = last["dflow"][s]
        # accumulation score: delivery flow 40, up / down delivery 25, delivery surge 15, institutions' deals 20
        nx = 0.0 if not i or not mcap.get(s) else i["net"] / mcap[s] * 100
        u = last["udr"][s] if last["udr"][s] == last["udr"][s] else 1
        g = last["surge"][s] if last["surge"][s] == last["surge"][s] else 1
        clamp = lambda v: max(0.0, min(1.0, v))  # noqa: E731
        acc = 40 * clamp(.5 + dl * 2) + 25 * clamp(.5 + (u - 1) / 2) + 15 * clamp((g - .6) / 1.2) + 20 * clamp(.5 + nx)
        stocks.append({"sym": s, "name": names.get(s) or "", "theme": theme.get(s), "ind": basic.get(s), "acc": round(acc), "dflow": _r(dl), "udr": _r(u), "surge": _r(g),
                       "inst": i["net"] if i else None, "by": i["by"] if i else None, "fii": h.get("fii_chg"), "dii": h.get("dii_chg"), "m1": _r(last["m1"][s] * 100, 1), "m3": _r(last["m3"][s] * 100, 1),
                       "rs": round(last["rs"][s] * 100) if last["rs"][s] == last["rs"][s] else None, "close": _r(last["c"][s]), "mcap": round(mcap[s]) if mcap.get(s) else None,
                       "trend": "Uptrend" if last["uptrend"][s] else "New trend" if last["newtrend"][s] else "Below" if last["c"][s] < last["d200"][s] else "Mixed"})
    return stocks


# ---------------------------------------------------------------- emerging themes and unique companies
def _here(name):
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name), encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def extra_prices(n, syms, days, folder, jload, jsave, minutes=9):
    """Daily NSE prices of listed stocks Sector Strength does not hold, one small file per month."""
    os.makedirs(folder, exist_ok=True)
    meta_path = os.path.join(folder, "meta.json")
    meta = jload(meta_path, {"syms": [], "days": []})
    path = lambda m: os.path.join(folder, m + ".csv")  # noqa: E731
    if set(syms) - set(meta["syms"]):           # a stock was added to the lists: read the history again
        meta = {"syms": sorted(syms), "days": []}
    new, t0 = [], time.time()
    for d in sorted(set(days) - set(meta["days"]), reverse=True):
        if time.time() - t0 > minutes * 60:
            log.info("extra prices: time is up, the rest follows next evening")
            break
        try:
            b = _bhav_day(n, date.fromisoformat(d))
        except RuntimeError as e:
            log.warning("extra prices %s: %s", d, e)
            continue
        if b is not None:
            new.append(b[b.symbol.isin(syms)])
        meta["days"].append(d)
    if new:
        new = pd.concat(new)
        for m, x in new.groupby(new.date.str[:7]):
            if os.path.exists(path(m)):
                x = pd.concat([pd.read_csv(path(m)), x]).drop_duplicates(["date", "symbol"], keep="last")
            x.sort_values(["symbol", "date"]).to_csv(path(m), index=False)
    first = min(days)[:7]
    for fn in os.listdir(folder):               # drop months no longer needed
        if fn.endswith(".csv") and fn[:7] < first:
            os.remove(os.path.join(folder, fn))
    meta["days"] = sorted(set(meta["days"]) & set(days))
    jsave(meta_path, meta)
    files = [path(m) for m in sorted({d[:7] for d in days}) if os.path.exists(path(m))]
    return pd.concat([pd.read_csv(x) for x in files]) if files else None


def entering(themes, data_dir, as_of, mcap, jload):
    """Companies outside a theme's list whose recent filings use its words: {theme: [{s, d, t}]}, newest first."""
    pats = [(t["theme"], re.compile(t["keywords"], re.I), set(t["symbols"].split())) for t in themes]
    out = {t["theme"]: {} for t in themes}
    for k in range(NEW_DAYS):
        d = (as_of - timedelta(days=k)).isoformat()
        for a in (jload(os.path.join(data_dir, "days", d + ".json"), {}) or {}).get("announcements") or []:
            txt = re.sub(r"\s+", " ", html.unescape(a.get("text") or "")).strip()
            txt = re.sub(r"^.{0,90}?has (?:informed|submitted to) the Exchange,?\s*(?:that|about|regarding|of)?\s*", "", txt)   # the company's own name is not news
            if not txt or NOT_NEWS.search(txt) or (mcap.get(a["sym"]) or 0) < 500:
                continue
            for name, rx, core in pats:
                m = rx.search(txt)
                if m and a["sym"] not in core and a["sym"] not in out[name]:
                    q = max(0, m.start() - 90)
                    out[name][a["sym"]] = {"s": a["sym"], "d": d, "t": ("…" if q else "") + txt[q:m.end() + 70]}
    return {k: list(v.values())[:6] for k, v in out.items()}


def emerging(n, T, n5, f, data_dir, cache_dir, jload, jsave, own_ca, theme, basic, inst, names, mcap, hold):
    """(theme rows, rows of the extra stocks, {symbol: its emerging themes}, {symbol: what makes it unique})"""
    lst, uniq = _here("emerging.csv"), {r["symbol"]: r["why"] for r in _here("unique.csv")}
    pairs = [(s, t["theme"]) for t in lst for s in t["symbols"].split()]
    want, core = {s for s, _ in pairs} | set(uniq), T["close"].columns
    T2 = {k: v.reindex(columns=[c for c in core if c in want]) for k, v in T.items()}
    extra = sorted(want - set(core))
    raw = extra_prices(n, extra, [str(d.date()) for d in T["close"].index[-300:]], os.path.join(cache_dir, "mf_extra"), jload, jsave) if extra else None
    if raw is not None and len(raw):
        raw["date"] = pd.to_datetime(raw["date"])
        X = {c: raw.pivot_table(index="date", columns="symbol", values=c, aggfunc="last").reindex(index=T["close"].index, columns=sorted(set(raw.symbol))) for c in COLS[2:]}
        adjust(X, pd.DataFrame([(s, x, 1 / r) for s, v in own_ca.items() if s in extra for x, r in v], columns=["symbol", "ex_date", "factor"]))
        T2 = {k: pd.concat([T2[k], X[k]], axis=1) for k in T2}
    f2 = measures(T2, n5, {c: "all" for c in T2["close"].columns})
    rows = group_rows(f2, pairs, MIN_EM, inst, mcap)
    ent = entering(lst, data_dir, T["close"].index[-1].date(), mcap, jload)
    for r in rows:
        r["also"] = ent.get(r["name"], [])
    more = stock_rows(f2, _last(f2), theme, basic, inst, names, mcap, hold, only=set(extra))
    mom = lambda C: (.4 * C.iloc[-1] / C.iloc[-64] + .6 * C.iloc[-1] / C.iloc[-127])  # noqa: E731  same blend as `rs`
    base = np.sort((mom(f["c"])).dropna().to_numpy())
    own = mom(f2["c"])
    for x in more:                              # strength against the main list, not against the few extras
        v = own[x["sym"]]
        x["rs"] = round(100 * float(np.searchsorted(base, v)) / len(base)) if v == v else None
    tags = {}
    for s, t in pairs:
        tags.setdefault(s, []).append(t)
    return rows, more, tags, uniq


# ---------------------------------------------------------------- the two short lists
def strong_tables(f):
    C = f["c"]
    mom = .4 * f["m3"] + .6 * C.pct_change(126, fill_method=None)
    high = C / f["h"].rolling(252, min_periods=200).max() - 1
    n5, d200 = f["n5"], f["n5"].rolling(200).mean()
    ok = f["ok"].fillna(False).astype(bool) & f["uptrend"] & (f["rs"] >= S_RS) & (high >= -S_NEAR)
    ok = ok & np.broadcast_to((n5 > d200).to_numpy()[:, None], ok.shape)
    return {"ix": C.index, "col": {s: j for j, s in enumerate(C.columns)}, "names": list(C.columns), "o": f["o"].to_numpy(), "c": C.to_numpy(),
            "a": f["atr"].to_numpy(), "n5": f["n5"].to_numpy(), "rank": mom.where(ok).to_numpy(), "theme": f["theme"], "high": high,
            "gap": _r((n5.iloc[-1] / d200.iloc[-1] - 1) * 100, 1)}


def strong_walk(t, e, i):
    """One position up to day i: buy at the open after the signal, sell at the open after a close under the stop."""
    j, i0 = t["col"].get(e["sym"]), t["ix"].get_indexer([pd.Timestamp(e["d"])])[0]
    if j is None or i0 < 0:
        return e
    o, c, a, day = t["o"][:, j], t["c"][:, j], t["a"][:, j], lambda q: str(t["ix"][q].date())
    st = next((q for q in range(i0 + 1, i + 1) if np.isfinite(o[q])), None)
    if st is None:
        px = float(c[i0])
        return {**e, "st": "new", "entry": round(px, 2), "now": round(px, 2), "stop": round(px - S_TRAIL * float(a[i0]), 2), "ret": 0.0}
    ent, hi, last, seen = float(o[st]), float(o[st]), float(o[st]), st
    stop = ent - S_TRAIL * float(a[st - 1])

    def res(state, px, q):
        return {**e, "st": state, "in": day(st), "entry": round(ent, 2), "now": round(px, 2), "stop": round(stop, 2), "x": day(q) if state == "closed" else None,
                "ret": round((px / ent - 1) * 100 - (COST if state == "closed" else 0), 1), "vs": round((px / ent - t["n5"][q] / t["n5"][st - 1]) * 100, 1), "days": int(q - st + 1)}
    for q in range(st, i + 1):
        if not np.isfinite(c[q]):
            if q - seen > 10:                   # no longer traded
                return res("closed", last, q)
            continue
        last, seen, hi = float(c[q]), q, max(hi, float(c[q]))
        stop = max(stop, hi - S_TRAIL * float(a[q]))
        if last < stop:
            nx = next((k for k in range(q + 1, i + 1) if np.isfinite(o[k])), None)
            return res("sell", last, i) if nx is None else res("closed", float(o[nx]), nx)
    return res("open", last, i)


def strong_step(t, logd, i=None):
    """The list after the close of day i: positions brought up to date, sold ones replaced."""
    i = len(t["ix"]) - 1 if i is None else i
    day = str(t["ix"][i].date())
    logd = [e if e.get("st") == "closed" else strong_walk(t, e, i) for e in logd if e["d"] < day]   # a second run the same evening starts afresh
    held = [e for e in logd if e["st"] in ("new", "open")]
    busy, used = {e["sym"] for e in logd if e["st"] != "closed"}, {t["theme"].get(e["sym"]) for e in held}
    r = t["rank"][i]
    js = np.where(np.isfinite(r))[0]
    for j in js[np.argsort(-r[js])]:
        if len(held) >= SLOTS:
            break
        s = t["names"][j]
        th = t["theme"].get(s)
        if th and th not in used and s not in busy:
            e = strong_walk(t, {"sym": s, "d": day}, i)
            held.append(e)
            logd.append(e)
            used.add(th)
    return logd


def strong_list(f, stocks, path, jload, jsave):
    t = strong_tables(f)
    logd = strong_step(t, jload(path, []))
    jsave(path, logd)
    by = {x["sym"]: x for x in stocks}
    rows = [{**e, "name": by.get(e["sym"], {}).get("name"), "theme": f["theme"].get(e["sym"]), "ind": by.get(e["sym"], {}).get("ind"),
             "m3": by.get(e["sym"], {}).get("m3"), "dflow": by.get(e["sym"], {}).get("dflow"),
             "rs": by.get(e["sym"], {}).get("rs"), "high": _r(t["high"][e["sym"]].iloc[-1] * 100, 0) if e["sym"] in t["high"] else None} for e in logd if e["st"] != "closed"]
    rows.sort(key=lambda e: ({"sell": 0, "new": 1}.get(e["st"], 2), -e["ret"]))
    done = [e for e in logd if e["st"] == "closed"]
    s = {"done": len(done)}
    if done:
        s.update({"win": round(100 * sum(e["ret"] > 0 for e in done) / len(done)), "ret": round(sum(e["ret"] for e in done) / len(done), 1),
                  "vs": round(sum(e["vs"] for e in done) / len(done), 1)})
    return {"rows": rows, "stats": s, "gap": t["gap"], "closed": sorted(done, key=lambda e: e["x"], reverse=True)[:40]}


def surge_signals(f):
    """Days x stocks, True on a fresh surge. Uses that day's close and earlier only."""
    C, V = f["c"], f["vol"]
    day = C.pct_change(fill_method=None)
    r6, r3 = C.pct_change(126, fill_method=None).shift(), f["m3"].shift()      # before the surge day
    vr, dr = V / _m(V, 50).shift(), f["dv"] / _m(f["dv"], 50).shift()
    liquid = (f["val"] >= MIN_VALUE_CR) & (C >= MIN_PRICE)
    sig = liquid & (day >= G_DAY) & (vr >= G_VOL) & (dr >= G_DLV) & (f["clv"] >= G_CLV) & (C > f["d200"]) & (r6 <= G_R6) & (r3 <= G_R3) \
        & (C >= (1 - G_NEAR) * f["h"].rolling(252, min_periods=200).max())
    return sig, {"day": day, "vr": vr, "r6": r6}


def surge_list(f, names, ind, deals, n5, back=250, signals=None, cost=COST):
    """Every signal of the last `back` sessions followed with the live exit rule, and what each recent one is doing now:
    new, holding (above its surge-day close), bounce (back up on volume from a moving average or the surge level), pullback, failed."""
    sig, x = (signals or surge_signals)(f)
    ix, cols = f["c"].index, f["c"].columns
    o, c, h, l, a = (f[k].to_numpy() for k in ("o", "c", "h", "l", "atr"))
    n5 = n5.reindex(ix).ffill().to_numpy()
    day, vr, r6, clv = x["day"].to_numpy(), x["vr"].to_numpy(), x["r6"].to_numpy(), f["clv"].to_numpy()
    e20, e50 = (f["c"].ewm(span=k, min_periods=k).mean().to_numpy() for k in (20, 50))
    if list(sig.columns) != list(cols):         # everything below goes by position
        raise RuntimeError("surge signals: the columns do not match the prices")
    S, end, rows, until = sig.fillna(False).to_numpy(dtype=bool), len(ix) - 1, [], {}

    def bounce(i, j):
        """Latest bounce day in the last few sessions, with the support it came from."""
        for q in range(end, max(i + 1, end - G_RECENT), -1):
            if not (day[q][j] >= G_UP and vr[q][j] >= G_BVOL and clv[q][j] >= G_CLV and c[q][j] > o[q][j] and c[q][j] >= c[i - 1][j]):
                continue
            low = np.nanmin(l[max(i + 1, q - 2):q + 1, j])
            if low / np.nanmax(h[i:q, j]) - 1 > -G_PULL:
                continue
            for name, lv in (("50-day average", e50[q][j]), ("20-day average", e20[q][j]), ("surge level", c[i][j]), ("surge level", l[i][j])):
                if low <= lv * (1 + G_TOUCH) and c[q][j] >= lv * .99:
                    return q, name
        return None

    for i in range(max(1, end - back), end + 1):
        for j in np.where(S[i])[0]:
            if until.get(j, -1) >= i:               # already held
                continue
            s = cols[j]
            e = {"sym": s, "d": str(ix[i].date()), "age": end - i, "move": _r(day[i][j] * 100, 1), "vol": _r(vr[i][j], 1), "before": _r(r6[i][j] * 100, 0),
                 "name": names.get(s), "ind": ind.get(s)}
            if i == end:
                px = float(c[i][j])
                rows.append({**e, "st": "open", "do": "new", "entry": round(px, 2), "now": round(px, 2), "stop": round(px - G_TRAIL * float(a[i][j]), 2), "ret": 0.0, "days": 0})
                continue
            if not np.isfinite(o[i + 1][j]) or o[i + 1][j] > c[i][j] * (1 + G_GAP):
                continue                            # did not trade, or opened too far above
            ent = hi = last = float(o[i + 1][j])
            stop, st, q = ent - G_TRAIL * float(a[i][j]), "open", i + 1
            for q in range(i + 1, end + 1):
                if np.isfinite(c[q][j]):
                    last, hi = float(c[q][j]), max(hi, float(c[q][j]))
                    stop = max(stop, hi - G_TRAIL * float(a[q][j]))
                    if last < stop or q - i - 1 >= G_DAYS:
                        st = "exit"
                        break
            until[j] = q
            if st == "exit" and q < end:
                st, q = "closed", q + 1
                last = float(o[q][j]) if np.isfinite(o[q][j]) else last
            r = {**e, "st": st, "entry": round(ent, 2), "now": round(last, 2), "stop": round(stop, 2), "days": int(q - i), "x": str(ix[q].date()) if st == "closed" else None,
                 "ret": round((last / ent - 1) * 100 - (cost if st == "closed" else 0), 1), "vs": round((last / ent - n5[q] / n5[i]) * 100, 1)}
            if st == "open" and end - i <= G_BACK and np.isfinite(c[end][j]):
                b = bounce(i, j)
                r["do"] = "bounce" if b else "holding" if c[end][j] >= c[i][j] and end - i <= G_HOLD else "failed" if c[end][j] < c[i - 1][j] else "running" if c[end][j] >= c[i][j] else "pullback"
                if b:
                    r["from"], r["bd"], r["bvol"] = b[1], str(ix[b[0]].date()), _r(vr[b[0]][j], 1)
                if r["do"] in ("bounce", "holding"):        # bought now: its own stop, as in the test
                    r["stop"] = round(max(stop, last - G_TRAIL * float(a[end][j])), 2)
            rows.append(r)
    for r in rows:
        r["dii"], r["fii"] = deals.get(r["sym"], (None, None))
    liq = (f["val"] >= MIN_VALUE_CR) & (f["c"] >= MIN_PRICE) & f["d200"].notna()
    br = (100 * ((f["c"] > f["d200"]) & liq).sum(axis=1) / liq.sum(axis=1).replace(0, np.nan)).fillna(0)
    zone = lambda v: "high" if v > G_HIGH else "low" if v <= G_LOW else "mid"  # noqa: E731
    order = {"new": 0, "bounce": 1, "holding": 2}
    rows.sort(key=lambda r: (r["age"], -(r["vol"] or 0)))
    seen = [r for r in rows if r["days"] > 0]
    buy = sorted((r for r in rows if r.get("do") in order), key=lambda r: (order[r["do"]], r["age"]))
    return {"breadth": round(float(br.iloc[-1])), "breadth_1m": round(float(br.iloc[-22])), "zone": zone(br.iloc[-1]), "was": zone(br.iloc[-2]), "scanned": int(liq.iloc[-1].sum()),
            "buy": buy, "wait": [r for r in rows if r.get("do") == "pullback"], "failed": [r for r in rows if r.get("do") == "failed"],
            "exit": [r for r in rows if r["st"] == "exit"], "older": [r for r in rows if r["st"] == "open" and r.get("do") in (None, "running")],
            "closed": sorted((r for r in rows if r["st"] == "closed"), key=lambda r: r["x"], reverse=True)[:60],
            "year": {"n": len(seen), "win": round(100 * sum(r["ret"] > 0 for r in seen) / len(seen)), "ret": round(sum(r["ret"] for r in seen) / len(seen), 1)} if seen else {"n": 0}}


def deal_sides(j, as_of: date, days=90):
    """{symbol: (net buying by domestic funds, by foreign investors)} in bulk / block deals, ₹ cr."""
    out, since = {}, (as_of - timedelta(days=days)).isoformat()
    if j:
        ix = {c: i for i, c in enumerate(j["cols"])}
        for r in j["rows"]:
            k = {"DII": 0, "FII": 1}.get(r[ix["type"]])
            if k is not None and r[ix["date"]] >= since:
                v = out.setdefault(r[ix["sym"]], [0.0, 0.0])
                v[k] += (r[ix["value_cr"]] or 0) * (1 if r[ix["side"]] == "BUY" else -1)
    return {s: (round(v[0], 1), round(v[1], 1)) for s, v in out.items()}


def invest_list(ideas, stocks):
    """1-year ideas whose price and delivery agree now."""
    by, out = {x["sym"]: x for x in stocks}, []
    for r in (ideas or {}).get("ideas") or []:
        x = by.get(r["sym"])
        if x and x["trend"] == "Uptrend" and (x["rs"] or 0) >= S_RS * 100 and (x["dflow"] or 0) >= INV_DLV:
            out.append({"sym": r["sym"], "name": r.get("name"), "theme": r.get("theme"), "score": r["score"], "sales": r.get("sales_yoy"), "pat": r.get("pat_yoy"), "pe": r.get("pe"),
                        "mcap": r.get("mcap"), "close": x["close"], "dflow": x["dflow"], "rs": x["rs"], "u": x.get("u"), "flags": r.get("flags") or []})
    return sorted(out, key=lambda r: -r["score"])[:INV_MAX]


def headline(groups, stocks):
    """At most 3 themes with broad buying and 4 with broad selling; near-duplicates are named once."""
    mem = {}
    for x in stocks:
        for g in [x["theme"], *(x.get("em") or [])]:
            mem.setdefault(g, set()).add(x["sym"])

    def pick(rows, k):
        out = []
        for r in rows:
            m = mem.get(r["name"], set())
            if m and all(len(m & mem[o]) <= .4 * min(len(m), len(mem[o])) for o in out):
                out.append(r["name"])
            if len(out) == k:
                break
        return out
    g = sorted(groups, key=lambda r: -r["score"])
    return {"in": pick([r for r in g if r["flow"] == "Money in" and r["up"] >= .5 * r["n"]], 3),
            "out": pick([r for r in g[::-1] if r["flow"] == "Money out" and r["up"] <= .25 * r["n"]], 4)}


# ---------------------------------------------------------------- one call from the collector
def compute(T, n5, theme, basic, inst, names, mcap, hold):
    f = measures(T, n5, theme)
    last = _last(f)
    stocks = stock_rows(f, last, theme, basic, inst, names, mcap, hold)
    stocks.sort(key=lambda x: -x["acc"])
    by = {x["sym"]: x for x in stocks}
    ideas = []
    for s in last["score"].dropna().sort_values(ascending=False).index[:TOP_N]:
        kind = "BO" if last["BO"][s] else "GR"
        entry, stop = plan(f, s, kind)
        x, w = by[s], []
        why = [f"{int(last['len'][s])}-session base, {(last['top'][s] / last['bot'][s] - 1) * 100:.0f}% wide ({last['bot'][s]:,.2f} to {last['top'][s]:,.2f})",
               "closed above the base today" + (f" on {last['vr'][s]:.1f}x usual volume" if last["vr"][s] == last["vr"][s] else "") if kind == "BO"
               else f"{(last['top'][s] / last['c'][s] - 1) * 100:.1f}% below the top of the base; the last 10 lows held above the base low",
               "in an uptrend: above a rising 200-day average" if last["uptrend"][s] else "new uptrend forming: back above the 50 and 200-day averages"]
        signs = []
        if last["dflow"][s] > 0:
            signs.append(f"delivery money flow +{last['dflow'][s]:.2f}")
        if last["udr"][s] > UDR_MIN:
            signs.append(f"{last['udr'][s]:.1f}x more delivered on up days than down days")
        if last["surge"][s] > SURGE_MIN:
            signs.append(f"delivery {last['surge'][s]:.1f}x its usual level")
        why.append("accumulation: " + ", ".join(signs))
        if x["inst"]:
            (why if x["inst"] > 0 else w).append(f"institutions net {'bought' if x['inst'] > 0 else 'sold'} ₹{abs(x['inst']):,.0f} cr in bulk/block deals (30 days)")
        risk = (entry - stop) / entry * 100
        if kind == "BO" and last["vr"][s] == last["vr"][s] and last["vr"][s] < 1:
            w.append("breakout volume below average")
        if risk > 12:
            w.append(f"wide stop ({risk:.0f}%): use a smaller size")
        if last["c"][s] > last["d50"][s] * 1.15:
            w.append("already 15%+ above its 50-day average")
        ideas.append({"sym": s, "name": x["name"], "theme": theme.get(s), "ind": basic.get(s), "kind": kind, "trend": x["trend"], "close": _r(last["c"][s]), "entry": _r(entry), "stop": _r(stop),
                      "risk": _r(risk, 1), "top": _r(last["top"][s]), "bot": _r(last["bot"][s]), "len": int(last["len"][s]), "rs": x["rs"], "acc": x["acc"],
                      "score": round(last["score"][s] * 50), "why": why, "warn": w, "mcap": x["mcap"]})
    return f, stocks, ideas


def build(n, data_dir, cache_dir, jload, jsave, last: date, names, mcap, hold, flows):
    rows, lookup = industry.load_themes()
    info = jload(os.path.join(cache_dir, "industry.json"), {})
    T, n5 = load(n, last, (jload(os.path.join(data_dir, "corp_actions.json"), {}) or {}).get("a") or {})
    if len(T["close"]) < 260 or T["close"].shape[1] < 400:
        raise RuntimeError(f"price history too short: {T['close'].shape}")
    theme = {s: industry.theme_of(info.get(s), None, lookup) for s in T["close"].columns}
    basic = {s: (info.get(s) or {}).get("basic") for s in T["close"].columns}
    as_of = T["close"].index[-1].date()
    inst = inst_net(jload(os.path.join(data_dir, "inst_deals.json"), None), as_of)
    f, stocks, ideas = compute(T, n5, theme, basic, inst, names, mcap, hold)
    own_ca = (jload(os.path.join(data_dir, "corp_actions.json"), {}) or {}).get("a") or {}
    em, tags, uniq = [], {}, {}
    try:
        em, more, tags, uniq = emerging(n, T, n5, f, data_dir, cache_dir, jload, jsave, own_ca,
                                        {**{s: industry.theme_of(v, None, lookup) for s, v in info.items()}, **theme},
                                        {**{s: v.get("basic") for s, v in info.items()}, **basic}, inst, names, mcap, hold)
        stocks = sorted(stocks + more, key=lambda x: -x["acc"])
    except Exception as e:  # noqa: BLE001      the rest of the tab must not depend on this part
        log.exception("emerging themes failed")
        print(f"::warning title=Emerging themes::{type(e).__name__}: {e}"[:300])
    for x in stocks + ideas:
        if x["sym"] in tags:
            x["em"] = tags[x["sym"]]
        if x["sym"] in uniq:
            x["u"] = uniq[x["sym"]]
    rec = record(f, ideas, os.path.join(cache_dir, "moneyflow_log.json"), jload, jsave)
    cash = [(d, (v.get("cash") or {})) for d, v in sorted(flows.items()) if v.get("cash") and d <= as_of.isoformat()]

    def tot(who, k):
        v = [x[who]["net"] if isinstance(x.get(who), dict) else x.get(who) for _, x in cash[-k:]]
        v = [y for y in v if y is not None]
        return round(sum(v)) if v else None
    out = {"as_of": as_of.isoformat(), "stocks_scanned": len(stocks), "themes": group_rows(f, theme, MIN_THEME, inst, mcap), "emerging": em,
           "industries": group_rows(f, basic, MIN_IND, inst, mcap), "stocks": stocks, "ideas": ideas, "record": rec,
           "fii": fii_sectors(n, os.path.join(cache_dir, "fii_sector.json"), jload, jsave),
           "cash": {"fii5": tot("fii", 5), "fii20": tot("fii", 20), "dii5": tot("dii", 5), "dii20": tot("dii", 20), "days": len(cash[-20:])},
           "n500_above200": bool(n5.iloc[-1] > n5.tail(200).mean())}
    path = os.path.join(data_dir, "moneyflow.json")
    old, inv = jload(path, {}) or {}, jload(os.path.join(data_dir, "ideas.json"), None)
    out["strong"] = strong_list(f, stocks, os.path.join(cache_dir, "strong_log.json"), jload, jsave)
    out["invest"] = invest_list(inv, stocks)
    try:                                        # every NSE-listed company; the ~750 stocks above if that fails
        import allmarket
        T2, full = allmarket.load(n, as_of, own_ca)
        f2 = measures(T2, n5.reindex(T2["close"].index).ffill(), {s: "all" for s in T2["close"].columns})
        if f2["c"].index[-1].date() != as_of:
            raise RuntimeError(f"all-market prices end on {f2['c'].index[-1].date()}")
    except Exception as e:  # noqa: BLE001
        log.exception("all-market scan failed")
        print(f"::warning title=Surge scan::only the ~750 main stocks were scanned: {type(e).__name__}: {e}"[:300])
        f2, full, T2 = f, {}, None
    small = None
    try:                                        # BSE-only companies and the SME boards (smallboards.py)
        import smallboards as SB
        small = SB.load(n, [d.date() for d in (T2 or T)["close"].index[-SB.SESSIONS:]], own_ca)
        if T2 is not None:                      # BSE's main board: same rules, same list
            X = small["T"]
            T2 = {k: pd.concat([T2[k], X[k].reindex(T2[k].index)], axis=1) for k in T2}
            T2 = {k: v.reindex(columns=T2["close"].columns) for k, v in T2.items()}    # same columns, same order, in every table
            f2 = measures(T2, n5.reindex(T2["close"].index).ffill(), {s: "all" for s in T2["close"].columns})
            full = {**full, **{k: small["who"][k]["n"] for k in X["close"].columns}}
    except Exception as e:  # noqa: BLE001
        log.exception("BSE and SME boards failed")
        print(f"::warning title=BSE and SME::not scanned today: {type(e).__name__}: {e}"[:300])
    out["surge"] = surge_list(f2, {**full, **{k: v for k, v in names.items() if v}}, {s: v.get("basic") for s, v in info.items()},
                              deal_sides(jload(os.path.join(data_dir, "inst_deals.json"), None), as_of), n5)
    if small:
        for l in out["surge"].values():
            for r in l if isinstance(l, list) else []:
                if r["sym"].startswith("BSE:"):
                    w = small["who"][r["sym"]]
                    r.update(sym=w["s"], ex="BSE", u=w["u"])
        out["surge"]["bse"] = int((f2["val"][[c for c in f2["c"].columns if c.startswith("BSE:")]].iloc[-1] >= MIN_VALUE_CR).sum())
        try:
            S = small["S"]
            val = {k: float(v) for t in (S, small["T"]) for k, v in ((t["close"] * t["volume"]).tail(20).sum() / 20 / 1e7).items()}
            lst, filed = _here("emerging.csv"), SB.filings(n, small["who"], val, as_of)
            ent, tg = SB.entering(lst, filed, SB.papers(n, lst, filed, small["who"], os.path.join(cache_dir, "small_papers.json"), jload, jsave), small["who"], val, mcap, as_of)
            for r in em:
                r["small"] = ent.get(r["name"], [])
            out["sme"] = SB.radar(n, S, small["who"], [d.date() for d in S["close"].index], mcap, tg)
        except Exception as e:  # noqa: BLE001
            log.exception("SME radar failed")
            print(f"::warning title=SME Radar::could not be built: {type(e).__name__}: {e}"[:300])
        SB.drop_partial()
    before = old.get("invest_prev") if old.get("as_of") == out["as_of"] else [x["sym"] for x in old["invest"]] if "invest" in old else None
    out["invest_prev"] = before
    for x in out["invest"]:
        x["new"] = before is not None and x["sym"] not in before
    out["headline"] = headline(out["themes"] + em, stocks)
    th = {t["name"]: t for t in out["themes"]}
    for i in ideas:
        t = th.get(i["theme"])
        i["tlabel"], i["tscore"] = (t["flow"], t["score"]) if t else (None, None)
    # worked out and logged, but not on the page since 1 Jan 2027 (his request: too bulky)
    jsave(path, {k: v for k, v in out.items() if k not in OFF_PAGE})
    print(f"::notice title=Money flow::{as_of}: {len(stocks)} stocks, {len(out['themes'])} themes, {len(em)} emerging, surge scan of {out['surge']['scanned']}: {len(out['surge']['buy'])} to buy, {len(out['surge']['wait'])} waiting, {len(out['strong']['rows'])} strong, {len(out['invest'])} invest, {len(ideas)} short-term setups, FII sector data to {(out['fii'] or {}).get('to')}")
    return out
