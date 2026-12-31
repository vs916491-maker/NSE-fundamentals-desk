"""One-off research download: NSE daily prices + delivery, deals, corporate actions, NSDL sector money since 2018."""
import io, json, os, sys, threading, time, zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
import pandas as pd
sys.path.insert(0, "collector")
from nse import NSE
import flows, history, moneyflow as M
OUT = "/tmp/hpout"; os.makedirs(OUT, exist_ok=True)
A = "https://nsearchives.nseindia.com/"
loc = threading.local(); T0 = time.time(); src = {}
def cl():
    if not hasattr(loc, "n"): loc.n = NSE()
    return loc.n
def old(n, d):
    m = d.strftime("%b").upper()
    z = n.get(A + f"content/historical/EQUITIES/{d.year}/{m}/cm{d:%d}{m}{d.year}bhav.csv.zip", raw=True, tries=1)
    zf = zipfile.ZipFile(io.BytesIO(z)); b = pd.read_csv(zf.open(zf.namelist()[0]))
    b = b[b.SERIES.isin(["EQ", "BE"])]
    o = pd.DataFrame({"symbol": b.SYMBOL, "open": b.OPEN, "high": b.HIGH, "low": b.LOW, "close": b.CLOSE, "volume": b.TOTTRDQTY})
    try:
        raw = n.get(A + f"archives/equities/mto/MTO_{d:%d%m%Y}.DAT", raw=True, tries=2).decode(errors="ignore")
        r = [x.split(",") for x in raw.splitlines() if x.startswith("20,")]
        dl = {x[2].strip(): float(x[6]) for x in r if x[3].strip() in ("EQ", "BE") and x[6].strip()}
        o["deliv_pct"] = o.symbol.map(dl)
    except Exception: o["deliv_pct"] = None
    o.insert(0, "date", d.isoformat()); return o.drop_duplicates("symbol")
def day(d):
    n = cl()
    for k in range(2):
        try:
            b = M._bhav_day(n, d)
            if b is not None: src[d] = "new"; return b
            return None
        except Exception as e: err = e
        try:
            b = old(n, d); src[d] = "old"; return b
        except Exception as e: err2 = e
        time.sleep(1)
    src[d] = "fail"; return None
def idx(d):
    try:
        j = pd.read_csv(io.BytesIO(cl().get(M.IDX.format(d.strftime("%d%m%Y")), raw=True, tries=2)))
        j.columns = [c.strip() for c in j.columns]
        j = j[["Index Name", "Closing Index Value"]].copy(); j.insert(0, "date", d.isoformat()); return j
    except Exception: return None
Y0 = date(2018, 1, 1); END = date(2026, 12, 31)
ds = [Y0 + timedelta(k) for k in range((END - Y0).days + 1)]; ds = [d for d in ds if d.weekday() < 5]
def step(name, fn):
    try: fn()
    except Exception as e: print("FAILED", name, repr(e)[:300], flush=True)
    print(name, round(time.time() - T0), "s", flush=True)
def deals():
    n, rows = cl(), []
    for y in range(2018, 2027):
        for a, b in ((1, 3), (4, 6), (7, 9), (10, 12)):
            f = date(y, a, 1); t = (date(y + (b == 12), b % 12 + 1, 1) - timedelta(1))
            try:
                r = flows.deal_history(n, f, t); rows += r; print("deals", f, len(r), flush=True)
            except Exception as e: print("deals", f, repr(e)[:150], flush=True)
    pd.DataFrame(rows).to_csv(OUT + "/deals.csv.gz", index=False)
def ca():
    n, o = cl(), {}
    for y in range(2018, 2027):
        for a, b in (((1, 1), (6, 30)), ((7, 1), (12, 31))):
            try:
                x = history.update_corp_actions(n, date(y, *a), date(y, *b)); print("ca", y, a, len(x), flush=True)
                for s, v in x.items(): o.setdefault(s, []).extend(v)
            except Exception as e: print("ca", y, repr(e)[:150], flush=True)
    json.dump(o, open(OUT + "/ca.json", "w"))
    open(OUT + "/symbolchange.csv", "wb").write(n.get(A + "content/equities/symbolchange.csv", raw=True))
def nsdl():
    import re
    n = cl(); sel = n.get(M.NSDL + "Reports/FPI_Fortnightly_Selection.aspx", raw=True).decode(errors="ignore")
    opts = re.findall(r'value="~/(StaticReports/Fortnightly[^"]+)"', sel); print("nsdl options", len(opts)); o = {}
    for u in opts[:215]:
        try:
            net, auc = M.parse_fpi(n.get(M.NSDL + u, raw=True, tries=2).decode(errors="ignore"))
            for l, v in net.items(): o.setdefault(M._label_date(l), v)
            o.setdefault("auc", {})[u] = auc
        except Exception as e: print("nsdl", u[-40:], repr(e)[:80])
    json.dump(o, open(OUT + "/nsdl.json", "w"))
def prices():
    with ThreadPoolExecutor(4) as ex: r = [x for x in ex.map(day, ds) if x is not None]
    p = pd.concat(r)
    p["val"] = p.close * p.volume / 1e7
    keep = p.groupby(["symbol", p.date.str[:4]]).val.median().groupby("symbol").max(); keep = set(keep[keep >= 1].index)
    p = p[p.symbol.isin(keep)].drop(columns="val"); p["volume"] = p.volume.astype("int64"); p = p.sort_values(["symbol", "date"])
    for y, x in p.groupby(p.date.str[:4]): x.to_csv(f"{OUT}/px_{y}.csv.gz", index=False)
    print("price days", p.date.nunique(), "stocks", p.symbol.nunique(), pd.Series(list(src.values())).value_counts().to_dict(), flush=True)
    print("fails", [str(k) for k, v in sorted(src.items()) if v == "fail"], flush=True)
def index():
    got = [d for d in ds if src.get(d) in ("new", "old")]
    with ThreadPoolExecutor(4) as ex: r = [x for x in ex.map(idx, got) if x is not None]
    pd.concat(r).to_csv(OUT + "/idx.csv.gz", index=False)
for n_, f_ in (("ca", ca), ("deals", deals), ("nsdl", nsdl), ("prices", prices), ("index", index)): step(n_, f_)
