import io, json, re, sys, time, zipfile
import pandas as pd
from curl_cffi import requests as R
sys.path.insert(0, "collector")
from nse import NSE
s = R.Session(impersonate="chrome"); s.headers.update({"Referer": "https://www.bseindia.com/", "Origin": "https://www.bseindia.com", "Accept": "application/json, text/plain, */*"})
A = "https://api.bseindia.com/BseIndiaAPI/api/"
def show(name, u, n=900, save=None):
    try:
        r = s.get(u, timeout=40); print("\n##", name, r.status_code, len(r.content), r.headers.get("content-type")); print(r.text[:n])
        if save: open("/tmp/res/" + save, "wb").write(r.content)
        return r
    except Exception as e: print("\n##", name, "ERR", repr(e)[:200])
    time.sleep(.3)
r = show("bhav", "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_20261231_F_0000.CSV", 400)
b = pd.read_csv(io.BytesIO(r.content)); print(b.columns.tolist()); print(b[b.TckrSymb == "KRATIKAL"].T.to_string()); print(b.SctySrs.value_counts().to_dict()); print(b[b.SctySrs.isin(["M", "MT"])].NewBrdLotQty.describe())
show("list", A + "ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active", 900, "list.json")
show("list sme", A + "ListofScripData/w?Group=&Scripcode=&industry=&segment=SME&status=Active", 500, "list_sme.json")
show("ca", A + "DefaultData/w?Fdate=20260901&Purposecode=P5&TDate=20261231&ddlcategorys=E&ddlindustrys=&scripcode=&segment=0&strSearch=S", 900, "ca_p5.json")
show("ca all", A + "DefaultData/w?Fdate=20261201&Purposecode=&TDate=20261231&ddlcategorys=E&ddlindustrys=&scripcode=&segment=0&strSearch=S", 600, "ca_all.json")
for c in ("C", "A"):
    show("ann " + c, A + f"AnnSubCategoryGetData/w?pageno=1&strCat=-1&strPrevDate=20261231&strScrip=&strSearch=P&strToDate=20261231&strType={c}&subcategory=-1", 1500, f"ann_{c}.json")
show("ann AnnGetData", A + "AnnGetData/w?strCat=-1&strPrevDate=20261231&strScrip=&strSearch=P&strToDate=20261231&strType=C", 300)
show("hdr", A + "ComHeadernew/w?quotetype=EQ&scripcode=544811&seriesid=", 900)
show("trading", A + "StockTrading/w?flag=&quotetype=EQ&scripcode=544811", 900)
show("scriphdr", A + "getScripHeaderData/w?Debtflag=&scripcode=544811&seriesid=", 900)
for p in ("GetASM/w", "ASMData/w", "ASMList/w", "LTASM/w", "STASM/w", "GetASMData/w?flag=0", "AsmGsm/w", "GSMdata/w"):
    show(p, A + p, 120)
# find the page's own api names
for page in ("https://www.bseindia.com/markets/equity/EQReports/asm.html", "https://www.bseindia.com/markets/equity/asm", "https://www.bseindia.com/static/markets/equity/EQReports/asm.aspx", "https://www.bseindia.com/markets/Equity/EQReports/graded_surveil_measure.html"):
    r = show(page, page, 200)
    if r is not None:
        for j in set(re.findall(r'src="([^"]+\.js[^"]*)"', r.text)):
            u = j if j.startswith("http") else "https://www.bseindia.com/" + j.lstrip("/")
            try:
                t = s.get(u, timeout=40).text
                hits = set(re.findall(r'["\'`/]([A-Za-z_/]{0,40}(?:ASM|Asm|GSM|Surveil)[A-Za-z_/?=&]{0,40})["\'`]', t))
                if hits: print(j, len(t), sorted(hits)[:60])
            except Exception as e: print(j, repr(e)[:80])
n = NSE()
for nm, u in (("sme list", "https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv"), ("reg1", "https://nsearchives.nseindia.com/surveillance/REG1_IND311226.csv"), ("reg1b", "https://nsearchives.nseindia.com/content/cm/REG1_IND311226.csv"), ("sec_list", "https://nsearchives.nseindia.com/content/equities/sec_list_31122026.csv"), ("lot", "https://nsearchives.nseindia.com/emerge/corporates/content/lotsize.csv")):
    try: x = n.get(u, raw=True, tries=1); print("\n##", nm, len(x), x[:700].decode("utf8", "replace")); open("/tmp/res/nse_" + nm.replace(" ", "_") + ".csv", "wb").write(x)
    except Exception as e: print("\n##", nm, str(e)[:150])
try:
    x = n.get("/api/reportASM"); print("\n## nse asm", str(x)[:600]); json.dump(x, open("/tmp/res/nse_asm.json", "w"))
except Exception as e: print("asm", str(e)[:200])
try:
    b = pd.read_csv(io.BytesIO(n.get("https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_31122026.csv", raw=True)), skipinitialspace=True); print(b.columns.tolist(), b.SERIES.str.strip().value_counts().to_dict())
    z = zipfile.ZipFile(io.BytesIO(n.get("https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_20261231_F_0000.csv.zip", raw=True))); q = pd.read_csv(z.open(z.namelist()[0])); print(q.columns.tolist()); print(q[q.SctySrs.isin(["SM", "ST"])].head(3).T.to_string())
except Exception as e: print("bhav", str(e)[:200])
