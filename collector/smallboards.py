"""Companies the main scan does not hold (his request, 1 Jan 2027, after KRATIKAL broke out unseen):
  bse_main   BSE-only companies of BSE's main board: added to the surge scan under the same rules.
  radar      "SME Radar": the SME boards of NSE and BSE under looser rules, kept apart from every other list.
  entering   filings, presentations and press releases of BSE-only and SME companies searched for the words of
             collector/emerging.csv, no size limit.
Prices: the exchanges' own daily files, kept in .pxcache/bse and .pxcache/sme (GitHub's cache carries them; read again when
missing, about 4 minutes). Keys are "BSE:SYMBOL" so that a BSE symbol can never be
mistaken for another company's NSE symbol. A company listed on both exchanges is always read from NSE.
Moves of more than 35% in a day that no split or bonus explains: the stock is left out (bad or unadjusted data)."""
from __future__ import annotations

import html
import io
import json
import logging
import os
import re
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import numpy as np
import pandas as pd

import history
import moneyflow as M

log = logging.getLogger("smallboards")
logging.getLogger("pypdf").setLevel(logging.ERROR)
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".pxcache")
B = "https://www.bseindia.com/"
API = "https://api.bseindia.com/BseIndiaAPI/api/"
NSE_A = "https://nsearchives.nseindia.com/"
SESSIONS, MIN_SESSIONS = 400, 300
SME = ("M", "MT", "MS")                     # BSE's SME groups; NSE's are SM and ST. MT and ST = trade for trade, delivery only
MAIN = ("A", "B", "T", "X", "XT")           # Z (suspended for not complying), P and debt groups are left out
JUMP = .35
# SME Radar
R_VAL, R_PRICE, R_DAY, R_VOL, R_CLV, R_HIGH = 1.0, 30, .05, 3.0, .3, 60   # ₹ cr a day, ₹, day's rise, x volume, close in range, sessions
R_COST = 2.0                                # round trip, %: wide spreads
R_RUN, R_RUN6 = 25, 50                      # "already run up": % above the 50-day average, % up in the 6 months before
E_VAL, E_MAX, PAPER_DAYS = 0.1, 8, 200                       # filings: ₹ cr a day so that it can be bought at all, companies shown per theme
P_MIN, P_SHARE, PDF_PAGES = 4, .5, 15       # words found in a company's own paper: at least 4 times and half as often as its top theme
PAPER_WORDS = {"Cybersecurity": r"cyber|\bVAPT\b|penetration test|phishing|vulnerabilit|\bSIEM\b|zero trust"}      # more words, for a company's own papers only
NOT_THEME = re.compile(r"hydrogen peroxide|titanium city|satellite,|satellite road|\bADC India|\bsachin tower", re.I)    # addresses and look-alikes
ANN_SKIP = re.compile(r"newspaper|trading window|certificate|investor meet|analyst|compliance|board meeting intimation|loss of share|change in (?:director|management)|voting result|scrutini", re.I)


class Bse:
    """Small client: BSE wants a browser fingerprint and its own site as referer."""
    def __init__(self):
        from curl_cffi import requests as R
        self.s = R.Session(impersonate="chrome")
        self.s.headers.update({"Referer": B, "Origin": B.rstrip("/"), "Accept": "application/json, text/plain, */*"})

    def get(self, url, tries=3):
        last = None
        for k in range(tries):
            try:
                r = self.s.get(url, timeout=40)
                if r.status_code == 200 and not r.content.lstrip()[:1] == b"<":
                    time.sleep(.08)
                    return r.content
                last = f"HTTP {r.status_code}"
                if r.status_code == 404:
                    break
            except Exception as e:  # noqa: BLE001
                last = repr(e)[:120]
            time.sleep(1.5 * (k + 1))
        raise RuntimeError(f"{url[:110]}: {last}")

    def json(self, path):
        return json.loads(self.get(API + path))


_loc = threading.local()


def _bse():
    if not hasattr(_loc, "b"):
        _loc.b = Bse()
    return _loc.b


def _each(items, fn, minutes, threads=4):
    """fn over items, a few at a time, stopping when the time is up."""
    t0 = time.time()

    def one(x):
        if time.time() - t0 < minutes * 60:
            try:
                fn(x)
            except Exception as e:  # noqa: BLE001
                log.warning("%s: %s", x, str(e)[:150])
    with ThreadPoolExecutor(threads) as ex:
        list(ex.map(one, items))


# ---------------------------------------------------------------- daily files
def _bse_day(d: date):
    raw = _bse().get(B + f"download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{d:%Y%m%d}_F_0000.CSV")
    b = pd.read_csv(io.BytesIO(raw))
    b["SctySrs"] = b.SctySrs.astype(str).str.strip()
    b = b[b.SctySrs.isin(MAIN + SME) & b["ISIN"].astype(str).str.match(r"IN[E9].{4}01") & (b.TtlTradgVol > 0)]
    o = pd.DataFrame({"date": d.isoformat(), "code": b.FinInstrmId, "symbol": b.TckrSymb.astype(str).str.strip(), "isin": b["ISIN"], "grp": b.SctySrs, "open": b.OpnPric,
                      "high": b.HghPric, "low": b.LwPric, "close": b.ClsPric, "volume": b.TtlTradgVol, "lot": b.NewBrdLotQty})
    try:
        z = zipfile.ZipFile(io.BytesIO(_bse().get(B + f"BSEDATA/gross/{d.year}/SCBSEALL{d:%d%m}.zip")))
        q = pd.read_csv(z.open(z.namelist()[0]), sep="|")
        q.columns = [c.strip().upper() for c in q.columns]
        o["deliv_pct"] = o.code.map(dict(zip(q["SCRIP CODE"], pd.to_numeric(q[[c for c in q.columns if "PER" in c][0]], errors="coerce"))))
    except Exception as e:  # noqa: BLE001      the last day's delivery file can come later in the evening
        log.warning("BSE delivery %s: %s", d, str(e)[:100])
        o["deliv_pct"] = np.nan
    return o


def _nse_sme_day(n, d: date):
    b = pd.read_csv(io.BytesIO(n.get(M.BHAV.format(d.strftime("%d%m%Y")), raw=True, tries=2)), skipinitialspace=True)
    b.columns = [c.strip() for c in b.columns]
    for c in ("SYMBOL", "SERIES", "DATE1"):
        b[c] = b[c].astype(str).str.strip()
    if b.empty or pd.to_datetime(b.DATE1.iloc[0], format="%d-%b-%Y").date() != d:
        return None                         # holiday: NSE serves an older file
    b = b[b.SERIES.isin(["SM", "ST"])]
    num = lambda c: pd.to_numeric(b[c], errors="coerce")  # noqa: E731
    return pd.DataFrame({"date": d.isoformat(), "symbol": b.SYMBOL, "grp": b.SERIES, "open": num("OPEN_PRICE"), "high": num("HIGH_PRICE"), "low": num("LOW_PRICE"),
                         "close": num("CLOSE_PRICE"), "volume": num("TTL_TRD_QNTY"), "deliv_pct": num("DELIV_PER")})


def refresh(n, days, minutes=14):
    """Both folders brought up to the given trading days."""
    todo = []
    for name in ("bse", "sme"):
        os.makedirs(os.path.join(ROOT, name), exist_ok=True)
        keep = {d.isoformat() + ".csv.gz" for d in days}
        for fn in os.listdir(os.path.join(ROOT, name)):
            if fn not in keep:
                os.remove(os.path.join(ROOT, name, fn))
        todo += [(name, d) for d in reversed(days) if not os.path.exists(_path(name, d))]
    many = len(todo) > 10

    def one(x):
        name, d = x
        if name == "bse":
            o = _bse_day(d)
            if d == days[-1] and o.deliv_pct.isna().all():
                o.attrs["part"] = True      # used tonight, read again tomorrow
        else:
            if many and not hasattr(_loc, "n"):
                _loc.n = type(n)()
            o = _nse_sme_day(getattr(_loc, "n", n), d)
        if o is not None and len(o):
            o.to_csv(_path(name, d), index=False)
            if o.attrs.get("part"):
                _late.append(_path(name, d))
    _each(todo, one, minutes)
    log.info("small boards: %d daily files asked for", len(todo))


_late: list = []


def _path(name, d):
    return os.path.join(ROOT, name, d.isoformat() + ".csv.gz")


def _tables(raw, ca, ix):
    """Wide tables adjusted for splits and bonuses; stocks with a jump nothing explains are left out."""
    raw = raw.copy()
    raw["date"] = pd.to_datetime(raw["date"])
    T = {c: raw.pivot_table(index="date", columns="symbol", values=c, aggfunc="last").reindex(ix) for c in M.COLS[2:]}
    T = {k: v.reindex(columns=T["close"].columns) for k, v in T.items()}     # a stock without delivery data must not shift the columns
    M.adjust(T, pd.DataFrame([(s, x, 1 / f) for s, v in ca.items() for x, f in v], columns=["symbol", "ex_date", "factor"]))
    C = T["close"]
    day = C.ffill().pct_change(fill_method=None).abs()
    first = C.notna().cumsum() <= 2         # the first sessions after listing have no price limits
    bad = (day.where(~first) > JUMP).any()
    if bad.any():
        log.info("left out, unexplained jump: %s", ", ".join(bad[bad].index[:40]))
    return {k: v.loc[:, ~bad] for k, v in T.items()}


# ---------------------------------------------------------------- who is who
def _bse_ca(days):
    """{BSE symbol: [[ex date, shares x]]} from BSE's list of splits and bonuses."""
    out, d = {}, days[0]
    while d <= days[-1]:
        e = min(d + timedelta(days=90), days[-1])
        for r in _bse().json(f"DefaultData/w?Fdate={d:%Y%m%d}&Purposecode=&TDate={e:%Y%m%d}&ddlcategorys=E&ddlindustrys=&scripcode=&segment=0&strSearch=S") or []:
            f = history.ca_factor(re.sub(r"\s+", " ", r.get("Purpose") or "").replace("Bonus issue", "Bonus"))
            x = r.get("exdate") or ""
            if f and len(x) == 8:
                v = [f"{x[:4]}-{x[4:6]}-{x[6:]}", f]
                if v not in out.setdefault(r["short_name"].strip(), []):
                    out[r["short_name"].strip()].append(v)
        d = e + timedelta(days=1)
    return out


def _nse_sme_ca(n, days):
    out = {}
    rows = n.get("/api/corporates-corporateActions", {"index": "sme", "from_date": f"{days[0]:%d-%m-%Y}", "to_date": f"{days[-1]:%d-%m-%Y}"}) or []
    for x in rows if isinstance(rows, list) else rows.get("data") or []:
        f, ex = history.ca_factor(x.get("subject")), history._nse_day(x.get("exDate"))
        if f and ex and [ex.isoformat(), f] not in out.setdefault((x.get("symbol") or "").strip(), []):
            out[x["symbol"].strip()].append([ex.isoformat(), f])
    return out


def _list(n, url):
    x = pd.read_csv(io.BytesIO(n.get(url, raw=True)))
    x.columns = [c.strip().upper().replace(" ", "_") for c in x.columns]
    return x


def load(n, days, own_ca):
    """{"T": BSE main board tables, "S": SME tables of both exchanges, "who": {key: facts}}"""
    refresh(n, days)
    ix = pd.DatetimeIndex([pd.Timestamp(d) for d in days])
    read = lambda name: pd.concat([pd.read_csv(_path(name, d)) for d in days if os.path.exists(_path(name, d))])  # noqa: E731
    eq, sm = _list(n, NSE_A + "content/equities/EQUITY_L.csv"), _list(n, NSE_A + "emerge/corporates/content/SME_EQUITY_L.csv")
    on_nse = set(eq.ISIN_NUMBER.str.strip()) | set(sm.ISIN_NUMBER.str.strip())
    names = dict(zip(sm.SYMBOL.str.strip(), sm.NAME_OF_COMPANY.str.strip()))
    b, s, who = read("bse"), read("sme"), {}
    if b.date.nunique() < MIN_SESSIONS:
        raise RuntimeError(f"BSE history too short: {b.date.nunique()} sessions")
    recent = {d.isoformat() for d in days[-15:]}
    # ---- BSE-only
    last = b.sort_values("date").drop_duplicates("code", keep="last").set_index("code")
    info = {str(r["SCRIP_CD"]): r for r in _bse().json("ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active")}
    short = lambda t: re.sub(r"\W|limited|ltd", "", str(t).lower())  # noqa: E731
    nse_names = {short(x) for x in [*eq.NAME_OF_COMPANY, *names.values()]}

    def both(code, r):                      # an old ISIN (before a split) or a small spelling difference must not make it "BSE-only"
        i = info.get(str(code)) or {}
        return r["isin"] in on_nse or i.get("ISIN_NUMBER") in on_nse or short(i.get("Issuer_Name") or "-") in nse_names or short(i.get("Scrip_Name") or "-") in nse_names
    key = {}
    for code, r in last.iterrows():
        if r["date"] in recent and str(code) in info and not both(code, r):
            i, k = info[str(code)], "BSE:" + r["symbol"]
            key[code] = k
            who[k] = {"s": r["symbol"], "ex": "BSE", "code": int(code), "n": i["Scrip_Name"], "u": i.get("NSURL"), "mcap": float(i.get("Mktcap") or 0) or None,
                      "sme": r["grp"] in SME, "t2t": r["grp"] in ("MT", "T", "XT"), "lot": int(r["lot"]) if r["lot"] == r["lot"] else None}
    b = b[b.code.isin(key)].assign(symbol=lambda x: x.code.map(key))
    ca = {"BSE:" + k: v for k, v in _bse_ca(days).items()}
    # ---- NSE SME
    sl = s.sort_values("date").drop_duplicates("symbol", keep="last").set_index("symbol")
    lots = {}
    for d in days[:-4:-1]:                  # tonight's file may come a little later
        try:
            z = zipfile.ZipFile(io.BytesIO(n.get(NSE_A + f"content/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip", raw=True, tries=2)))
            q = pd.read_csv(z.open(z.namelist()[0]), usecols=["TckrSymb", "SctySrs", "NewBrdLotQty"])
            lots = {**dict(zip(q[q.SctySrs.isin(["SM", "ST"])].TckrSymb, q[q.SctySrs.isin(["SM", "ST"])].NewBrdLotQty)), **lots}
        except Exception as e:  # noqa: BLE001
            log.warning("lot sizes %s: %s", d, str(e)[:100])
    for sym, r in sl.iterrows():
        if r["date"] in recent and sym in names and not sym.endswith("-RE"):
            who[sym] = {"s": sym, "ex": "NSE", "n": names[sym], "sme": True, "t2t": r["grp"] == "ST", "lot": int(lots[sym]) if sym in lots else None, "mcap": None}
    try:                                    # NSE's daily report zip holds every company's market cap
        for d in days[:-4:-1]:
            try:
                z = zipfile.ZipFile(io.BytesIO(n.get(NSE_A + f"archives/equities/bhavcopy/pr/PR{d:%d%m%y}.zip", raw=True, tries=2)))
            except RuntimeError:
                continue
            q = pd.read_csv(z.open(next(x for x in z.namelist() if x.lower().startswith("mcap"))))
            q.columns = [c.strip().upper() for c in q.columns]
            m = dict(zip(q["SYMBOL"].astype(str).str.strip(), pd.to_numeric(q[next(c for c in q.columns if c.startswith("MARKET CAP"))], errors="coerce") / 1e7))
            for k in who:
                if who[k]["ex"] == "NSE" and m.get(k) == m.get(k):
                    who[k]["mcap"] = m.get(k)
            break
    except Exception as e:  # noqa: BLE001
        log.warning("NSE market caps: %s", str(e)[:120])
    s = s[s.symbol.isin(who)]
    try:
        ca.update(_nse_sme_ca(n, days))
    except Exception as e:  # noqa: BLE001
        log.warning("NSE SME splits: %s", str(e)[:120])
    for k, v in own_ca.items():
        if k in who and k not in ca:
            ca[k] = v
    cols = M.COLS
    isme = b.symbol.map(lambda k: who[k]["sme"]).astype(bool)
    return {"T": _tables(b.loc[~isme, cols], ca, ix), "S": _tables(pd.concat([b.loc[isme, cols], s[cols]]), ca, ix), "who": who}


def drop_partial():
    """A day read before BSE's delivery file was out is read again on the next run."""
    while _late:
        p = _late.pop()
        if os.path.exists(p):
            os.remove(p)


# ---------------------------------------------------------------- surveillance
def watch(n, keys, who, days):
    """{key: "ASM long term, stage 1"} for the few companies shown."""
    out, nse = {}, [k for k in keys if who[k]["ex"] == "NSE"]
    cols = {"GSM": "GSM", "LONG_TERM_ADD": "ASM long term", "SHORT_TERM_ADD": "ASM short term", "ESM": "ESM"}
    if nse:
        for d in days[:-5:-1]:
            try:
                r = _list(n, NSE_A + f"content/cm/REG1_IND{d:%d%m%y}.csv").set_index("SYMBOL")
            except Exception as e:  # noqa: BLE001
                log.warning("NSE surveillance file %s: %s", d, str(e)[:80])
                continue
            for k in nse:
                out[k] = ""
                if k in r.index:
                    row = r.loc[k] if isinstance(r.loc[k], pd.Series) else r.loc[k].iloc[0]
                    hit = [f"{lab}, stage {int(row[c])}" for c in r.columns for p, lab in cols.items() if c.startswith(p) and pd.notna(row[c]) and int(row[c]) != 100]
                    out[k] = "; ".join(hit)
            break
    for k in keys:
        if who[k]["ex"] == "BSE":
            try:
                h = (_bse().json(f"getScripHeaderData/w?Debtflag=&scripcode={who[k]['code']}&seriesid=").get("Header")) or {}
                t = "; ".join(str(h[c]).strip() for c in ("GSMText", "ASMText") if str(h.get(c) or "").strip())
                out[k] = t.replace("ASM LT :", "ASM long term,").replace("ASM ST :", "ASM short term,").replace("Stage", "stage")
            except Exception as e:  # noqa: BLE001
                log.warning("surveillance %s: %s", k, str(e)[:80])
    return out                              # a key that is missing = could not be read


# ---------------------------------------------------------------- SME Radar
def radar_signals(f):
    """A rise of 5%+ on 3x volume to the highest close of 60 sessions, above the 50-day average. No 200-day average, so that a
    company listed a few months ago can show. Uses that day's close and earlier only."""
    C, V = f["c"], f["vol"]
    day = C.ffill().pct_change(fill_method=None).where(C.notna())
    clv = f["clv"].mask((f["h"] == f["l"]) & (day > 0), 1)      # locked at the upper limit all day
    vr = V / M._m(V, 50).shift()
    r6 = C.ffill().pct_change(126, fill_method=None).shift()
    sig = (f["val"] >= R_VAL) & (C >= R_PRICE) & (day >= R_DAY) & (vr >= R_VOL) & (clv >= R_CLV) & (C > f["d50"]) \
        & (C > C.shift().rolling(R_HIGH, min_periods=int(R_HIGH * .8)).max())
    return sig, {"day": day, "vr": vr, "r6": r6}


def radar(n, S, who, days, mcap, tags):
    f = M.measures(S, pd.Series(1.0, index=S["close"].index), {c: "all" for c in S["close"].columns})
    r = M.surge_list(f, {k: who[k]["n"] for k in S["close"].columns}, {}, {}, f["n5"], signals=radar_signals, cost=R_COST)
    C, last = f["c"].ffill().iloc[-1], f["val"].iloc[-1]
    show = [x["sym"] for x in r["buy"]]
    asm = watch(n, show, who, days)

    def row(x):
        k = x["sym"]
        w, up = who[k], float(C[k] / f["d50"][k].ffill().iloc[-1] - 1) * 100
        lot = w["lot"] * x["now"] if w.get("lot") else None
        ran = up > R_RUN or (x.get("before") or 0) > R_RUN6
        return {**{q: x.get(q) for q in ("do", "d", "age", "move", "vol", "before", "now", "stop", "ret", "from", "bvol")}, "sym": w["s"], "ex": w["ex"], "u": w.get("u"), "name": w["n"],
                "mcap": M._r(w.get("mcap") or mcap.get(k), 0), "val": M._r(last[k], 1), "lot": M._r(lot, 0), "asm": asm.get(k), "t2t": w["t2t"], "up50": M._r(up, 0), "ran": bool(ran), "em": tags.get(k, [])}
    rows = [row(x) for x in r["buy"]]
    rows.sort(key=lambda x: (x["ran"], {"new": 0, "bounce": 1, "holding": 2}[x["do"]], x["age"]))
    few = lambda l: [{"sym": who[x["sym"]]["s"], "ex": who[x["sym"]]["ex"], "u": who[x["sym"]].get("u"), "ret": x["ret"]} for x in l]  # noqa: E731
    return {"rows": rows, "wait": few(r["wait"]), "exit": few(r["exit"]), "scanned": int((last >= R_VAL).sum()), "listed": int(S["close"].shape[1]), "year": r["year"]}


# ---------------------------------------------------------------- filings
def filings(n, who, val, as_of: date, minutes=12):
    """{key: [(date, kind, text, link)]}, newest first, last 200 days: BSE-only and SME companies that trade enough to be bought."""
    frm, out, t0 = as_of - timedelta(days=PAPER_DAYS), {}, as_of.isoformat()
    store = os.path.join(ROOT, "filings.json")
    try:
        have = json.load(open(store))
    except (OSError, ValueError):
        have = {}
    clean = lambda t: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", t or ""))).strip()[:1500]  # noqa: E731

    def one(k):
        j = _bse().json(f"AnnSubCategoryGetData/w?pageno=1&strCat=-1&strPrevDate={frm:%Y%m%d}&strScrip={who[k]['code']}&strSearch=P&strToDate={as_of:%Y%m%d}&strType=C&subcategory=-1")
        have[k] = [t0, [(a["NEWS_DT"][:10], a.get("SUBCATNAME") or "", clean(a.get("MORE") or a.get("HEADLINE")), B + "xml-data/corpfiling/AttachLive/" + a["ATTACHMENTNAME"] if a.get("ATTACHMENTNAME") else "")
                   for a in j.get("Table") or []]]
    want = [k for k, w in who.items() if w["ex"] == "BSE" and val.get(k, 0) >= E_VAL]
    # BSE answers slowly, so what does not fit tonight comes first tomorrow; within a night the most traded go first
    _each(sorted((k for k in want if (have.get(k) or [""])[0] < t0), key=lambda k: ((have.get(k) or [""])[0], -val[k])), one, minutes, 8)
    have = {k: have[k] for k in want if k in have}
    with open(store, "w") as fh:
        json.dump(have, fh)
    out.update({k: [tuple(r) for r in v[1]] for k, v in have.items()})
    log.info("BSE filings: %d of %d companies on file, %d read tonight", len(have), len(want), sum(v[0] == t0 for v in have.values()))
    d = frm
    while d <= as_of:
        e = min(d + timedelta(days=9), as_of)
        try:
            for a in n.get("/api/corporate-announcements", {"index": "sme", "from_date": f"{d:%d-%m-%Y}", "to_date": f"{e:%d-%m-%Y}"}) or []:
                if a.get("symbol") in who and val.get(a["symbol"], 0) >= E_VAL:
                    out.setdefault(a["symbol"], []).append(((a.get("sort_date") or "")[:10] or e.isoformat(), a.get("desc") or "", clean(a.get("attchmntText")), a.get("attchmntFile") or ""))
        except RuntimeError as x:
            log.warning("NSE SME filings %s: %s", d, str(x)[:100])
        d = e + timedelta(days=1)
    for l in out.values():
        l.sort(key=lambda r: r[0], reverse=True)
    log.info("filings of %d small companies", len(out))
    return out


def _pdf_text(raw):
    from pypdf import PdfReader
    r, t = PdfReader(io.BytesIO(raw)), ""
    for p in r.pages[:PDF_PAGES]:
        t += " " + (p.extract_text() or "")
        if len(t) > 40000:
            break
    return NOT_THEME.sub(" ", re.sub(r"\s+", " ", t))


def papers(n, themes, filed, who, path, jload, jsave, minutes=8):
    """{key: {"d", "f", "t": {theme: times mentioned}}}: what each company's own newest presentation or press release talks about.
    The one-line summaries filed with the exchange seldom say what a company does (KRATIKAL's never say cybersecurity).
    Each paper is read once and the counts are kept in cache/small_papers.json."""
    kw = {t["theme"]: t["keywords"] + ("|" + PAPER_WORDS[t["theme"]] if t["theme"] in PAPER_WORDS else "") for t in themes}
    words = "|".join(a + b for a, b in kw.items())
    old = jload(path, {}) or {}
    have = old.get("c") or {} if old.get("w") == words else {}         # the word lists changed: count again
    todo = []
    for k, l in filed.items():
        cand = [r for r in l if r[3] and re.search(r"investor presentation|press release|media release", r[1] + " " + r[2], re.I)][:3]
        if cand and not (k in have and have[k]["d"] >= cand[0][0]):
            todo.append((k, cand))
    pats = [(a, re.compile(b, re.I)) for a, b in kw.items()]

    def read(k, u):
        if who[k]["ex"] == "BSE":
            try:
                raw = _bse().get(u, tries=1)
            except RuntimeError:
                raw = _bse().get(u.replace("AttachLive", "AttachHis"), tries=1)
        else:
            if not hasattr(_loc, "n"):
                _loc.n = type(n)()
            raw = _loc.n.get(u, raw=True, tries=2)
        t = _pdf_text(raw) if raw[:5] == b"%PDF-" and len(raw) < 25e6 else ""
        return {"f": u, "t": {name: c for name, c in ((a, len(rx.findall(t))) for a, rx in pats) if c}}

    def one(x):
        k, cand = x                         # up to 3 papers: the newest is often only a covering letter
        got = []
        for r in cand:
            try:
                got.append(read(k, r[3]))
            except Exception as e:  # noqa: BLE001
                log.info("paper of %s: %s", k, str(e)[:100])
            if got and max(got[-1]["t"].values(), default=0) >= 2 * P_MIN:
                break
        if got:
            have[k] = {"d": cand[0][0], **max(got, key=lambda g: max(g["t"].values(), default=0))}
    _each(todo, one, minutes)
    jsave(path, {"w": words, "c": {k: have[k] for k in sorted(have) if k in who}})
    log.info("company papers: %d to read, %d on file", len(todo), len(have))
    return have


def entering(themes, filed, read, who, val, mcap, as_of: date):
    """({theme: [rows]}, {key: [themes]}). A company belongs to a theme when a filing of the last 60 days uses the theme's words,
    or when its own newest presentation / press release uses them often (and no other theme's far more often)."""
    out, tags, since = {}, {}, (as_of - timedelta(days=M.NEW_DAYS)).isoformat()
    for t in themes:
        rx, rows = re.compile(t["keywords"], re.I), []
        for k in set(filed) | set(read):
            if k not in who:
                continue
            w, hits = who[k], []
            name = re.sub(r"\s+(?:ltd|limited)\.?$", "", w["n"], flags=re.I)
            for d, kind, txt, u in filed.get(k, []):
                if d < since or ANN_SKIP.search(kind):
                    continue
                own = re.sub(re.escape(name), " ", re.sub(r"^.{0,90}?has (?:informed|submitted to) the Exchange,?\s*(?:that|about|regarding|of)?\s*", "", txt), flags=re.I)     # the company's own name is not news
                own = NOT_THEME.sub(" ", own)
                m = None if M.NOT_NEWS.search(own) else rx.search(own)
                if m:
                    q = max(0, m.start() - 90)
                    hits.append((d, ("…" if q else "") + own[q:m.end() + 90].strip(), u))
            p = read.get(k) or {}
            c, top = (p.get("t") or {}).get(t["theme"], 0), max((p.get("t") or {"": 0}).values() or [0])
            strong = c >= P_MIN and c >= P_SHARE * top
            if not hits and not strong:
                continue
            tags.setdefault(k, []).append((c if strong else 0, t["theme"]))
            v = float(val.get(k, 0) or 0)
            if v >= E_VAL:
                h = (p["d"], f"its own presentation or press release uses these words {c} times", p["f"]) if strong else hits[0]
                rows.append({"s": w["s"], "ex": w["ex"], "u": w.get("u"), "n": w["n"], "mcap": M._r(w.get("mcap") or mcap.get(k), 0), "val": M._r(v, 1), "sme": w["sme"], "d": h[0], "t": h[1], "f": h[2], "k": c if strong else 0})
        rows.sort(key=lambda r: (r["k"] > 0, r["val"]), reverse=True)
        out[t["theme"]] = rows[:E_MAX]
    return out, {k: [b for _, b in sorted(l, reverse=True)][:2] for k, l in tags.items()}
