import sys,time,json
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,"collector")
from curl_cffi import requests as R
from nse import NSE
def S():
    s=R.Session(impersonate="chrome"); s.headers.update({"Referer":"https://www.bseindia.com/","Origin":"https://www.bseindia.com","Accept":"application/json, text/plain, */*"}); return s
A="https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=%s&strCat=%s&strPrevDate=%s&strScrip=%s&strSearch=P&strToDate=%s&strType=C&subcategory=-1"
s=S()
def t(lab,*a):
    k=time.time()
    try:
        r=s.get(A%a,timeout=60); j=r.json(); print(lab,a,r.status_code,len(j.get("Table",[])),j.get("Table1"),round(time.time()-k,2),"s",flush=True); return j
    except Exception as e: print(lab,a,repr(e)[:100],round(time.time()-k,1),flush=True)
for p in (1,2,10): t("day all",p,"-1","20261230","","20261230")
for p in (1,2,10): t("day upd",p,"Company%20Update","20261230","","20261230")
j=t("scrip 60d",1,"-1","20261102","544811","20261231")
for a in j["Table"][:30]: print("   ",a["NEWS_DT"][:10],a["CATEGORYNAME"],"|",a["SUBCATNAME"],"|",(a["MORE"] or a["HEADLINE"])[:200])
t("scrip 60d",1,"-1","20261102","544467","20261231"); t("scrip 60d",1,"Company%20Update","20261102","526433","20261231")
codes=[544811,544467,526433,544037,544310,543920,544224,544844,544826,515008,534733,513361,544458,544740,526570,534535,544563,544001,519477,526775]
for w in (4,8):
    k=time.time()
    def g(c):
        try: return len(S().get(A%(1,"-1","20261102",c,"20261231"),timeout=60).json()["Table"])
        except Exception as e: return repr(e)[:60]
    with ThreadPoolExecutor(w) as ex: print(w,"threads",list(ex.map(g,codes)),round(time.time()-k,1),flush=True)
n=NSE()
for q in ("/api/quote-equity?symbol=TAC&section=trade_info","/api/quote-equity?symbol=TAC"):
    try: print(q,json.dumps(n.get(q,tries=1))[:900])
    except Exception as e: print(q,str(e)[:150])
x=n.get("/api/corporate-announcements",{"index":"sme","from_date":"30-12-2026","to_date":"30-12-2026"}); print(len(x)); [print("  ",a["symbol"],a["desc"],"|",a["attchmntText"][:160]) for a in x[:12]]
