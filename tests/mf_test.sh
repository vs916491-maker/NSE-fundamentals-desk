mkdir -p /tmp/mfout
python - <<'P'
import sys,io; sys.path.insert(0,'collector')
import pandas as pd, moneyflow as M
from nse import NSE
from datetime import date
n=NSE(); real=n.get
# pretend Sector Strength has nothing after 29 Dec: the last two days must come from NSE and match its files
def cut(url,**k):
    raw=real(url,**k)
    if url.startswith(M.SS_RAW) and '2026-12' in url:
        d=pd.read_csv(io.BytesIO(raw)); return d[d.date<='2026-12-29'].to_csv(index=False).encode()
    return raw
A,a5=M.load(n,date(2026,12,31),{}); n.get=cut; B,b5=M.load(n,date(2026,12,31),{})
for k in A:
    c=A[k].columns.intersection(B[k].columns); print(k,A[k].shape,B[k].shape,'max diff',float((A[k][c]-B[k][c]).tail(3).abs().max().max()))
print('nifty500',a5.tail(3).tolist(),b5.tail(3).tolist())
P
