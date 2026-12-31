"""One-off research download: BSE-only listed companies, daily prices and delivery, 2019 to 2026."""
import io, os, sys, threading, time, zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import pandas as pd
from curl_cffi import requests as R
sys.path.insert(0, "collector")
from nse import NSE
OUT = "/tmp/bpout"; os.makedirs(OUT, exist_ok=True); T0 = time.time(); loc = threading.local(); why = {}
def g(u, tries=2):
    if not hasattr(loc, "s"):
        loc.s = R.Session(impersonate="chrome"); loc.s.headers.update({"Referer": "https://www.bseindia.com/markets/MarketInfo/BhavCopy.aspx"})
    for k in range(tries):
        try:
            r = loc.s.get(u, timeout=40)
            if r.status_code == 200 and r.content[:1] != b"<" and b"<html" not in r.content[:300].lower(): time.sleep(.1); return r.content
            e = f"HTTP {r.status_code} {r.content[:40]!r}"
        except Exception as x: e = repr(x)[:120]
        time.sleep(1 + k)
    raise RuntimeError(e)
def unz(b):
    z = zipfile.ZipFile(io.BytesIO(b)); return z.read(z.namelist()[0])
B = "https://www.bseindia.com/"
def day(d):
    err = []
    try:
        b = pd.read_csv(io.BytesIO(g(B + f"download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{d:%Y%m%d}_F_0000.CSV", 2 if d.year >= 2024 else 1)))
        o = pd.DataFrame({"code": b.FinInstrmId, "symbol": b.TckrSymb, "isin": b.ISIN, "grp": b.SctySrs, "open": b.OpnPric, "high": b.HghPric, "low": b.LwPric, "close": b.ClsPric, "volume": b.TtlTradgVol, "tv": b.TtlTrfVal})
    except Exception as e:
        err.append(str(e)[:80]); o = None
        for nm in (f"EQ_ISINCODE_{d:%d%m%y}.zip", f"EQ{d:%d%m%y}_CSV.ZIP"):
            try:
                b = pd.read_csv(io.BytesIO(unz(g(B + "download/BhavCopy/Equity/" + nm, 1)))); b.columns = [c.strip() for c in b.columns]
                o = pd.DataFrame({"code": b.SC_CODE, "symbol": b.SC_NAME.str.strip(), "isin": b.get("ISIN_CODE"), "grp": b.SC_GROUP.str.strip(), "open": b.OPEN, "high": b.HIGH, "low": b.LOW, "close": b.CLOSE, "volume": b.NO_OF_SHRS, "tv": b.NET_TURNOV}); break
            except Exception as e: err.append(str(e)[:80])
        if o is None: why[d] = err; return None
    try:
        q = pd.read_csv(io.BytesIO(unz(g(B + f"BSEDATA/gross/{d.year}/SCBSEALL{d:%d%m}.zip", 1))), sep="|"); q.columns = [c.strip().upper() for c in q.columns]
        o["deliv_pct"] = o.code.map(dict(zip(q["SCRIP CODE"], pd.to_numeric(q[[c for c in q.columns if "PER" in c][0]], errors="coerce"))))
    except Exception as e: o["deliv_pct"] = None; why.setdefault("dlv", []).append((str(d), str(e)[:60]))
    o.insert(0, "date", d.isoformat()); return o[o.volume > 0]
n = NSE(); eq = pd.read_csv(io.BytesIO(n.get("https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv", raw=True))); eq.columns = [c.strip() for c in eq.columns]
eq.to_csv(OUT + "/nse_list.csv", index=False); isin = set(eq["ISIN NUMBER"].str.strip()); print("nse isins", len(isin), flush=True)
t = day(date(2026, 12, 31)); print("probe new", None if t is None else (t.shape, t.head(2).to_dict("records")), why, flush=True)
t = day(date(2021, 3, 10)); print("probe old", None if t is None else (t.shape, t.head(2).to_dict("records")), why, flush=True)
ds = [date(2019, 1, 1) + timedelta(k) for k in range((date(2026, 12, 31) - date(2019, 1, 1)).days + 1)]; ds = [d for d in ds if d.weekday() < 5]
def go(ds):
    with ThreadPoolExecutor(4) as ex: return [x for x in ex.map(day, ds) if x is not None]
r = go(ds); p = pd.concat(r); print("days", p.date.nunique(), "codes", p.code.nunique(), round(time.time() - T0), "s", flush=True)
last = p.dropna(subset=["isin"]).drop_duplicates("code", keep="last").set_index("code")["isin"]; p["isin"] = p["isin"].fillna(p.code.map(last))
p = p[~p["isin"].isin(isin)]; p["val"] = p.close * p.volume / 1e7
k = p.groupby(["code", p.date.str[:4]]).val.median().groupby("code").max(); p = p[p.code.isin(set(k[k >= .5].index))].drop(columns=["val", "tv"])
print("bse only kept", p.code.nunique(), len(p), p.grp.value_counts().head(12).to_dict())
p = p.sort_values(["code", "date"])
for y, x in p.groupby(p.date.str[:4]): x.to_csv(f"{OUT}/bse_{y}.csv.gz", index=False)
print("missing", len([k for k in why if k != "dlv"]), [str(k) for k in why if k != "dlv"][:60], "no delivery", len(why.get("dlv", [])), why.get("dlv", [])[:3])
