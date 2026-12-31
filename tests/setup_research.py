"""Research behind the "Fresh volume surges" list and the market light (31 Dec 2026). Not part of the daily job.
Usage: python tests/setup_research.py HISTORY_DIR PATH_TO_Nifty-sector-strength
HISTORY_DIR = the files of the branch hist-pull-out (every NSE stock 2018 to 2026, delisted included; made by tests/hist_pull.py on branch hist-pull).
Findings are in CLAUDE.md. Prints: every surge, by market breadth, by year, and a 10-slot portfolio."""
import pandas as pd,numpy as np,json,glob,os,sys,warnings;warnings.filterwarnings('ignore')
H=sys.argv[1].rstrip('/')+'/';SS=sys.argv[2].rstrip('/')+'/data/'
def load():
  if glob.glob(H+'px_*.csv.gz'):
    r=pd.concat(pd.read_csv(x) for x in sorted(glob.glob(H+'px_*.csv.gz')))
    ca=json.load(open(H+'ca.json'));C=pd.DataFrame([(s,x,1/q) for s,v in ca.items() for x,q in v],columns=['symbol','ex_date','factor']).drop_duplicates()
    m=pd.read_csv(SS+'meta/manual_adjustments.csv')[['symbol','ex_date','factor']];C=pd.concat([C,m]).dropna()
    # renames: carry history to the newest symbol
    ch=pd.read_csv(H+'symbolchange.csv',header=None,encoding='latin1',skipinitialspace=True);mp={}
    try:
      for a,b in zip(ch.iloc[:,1].astype(str).str.strip(),ch.iloc[:,2].astype(str).str.strip()):mp[a]=b
      have=set(r.symbol)
      def last(s,k=0):return last(mp[s],k+1) if s in mp and k<6 and mp[s]!=s else s
      ren={s:last(s) for s in have if last(s)!=s};r['symbol']=r.symbol.map(lambda s:ren.get(s,s));C['symbol']=C.symbol.map(lambda s:ren.get(s,s))
      print('renamed',len(ren))
    except Exception as e:print('ren',e)
    i=pd.read_csv(H+'idx.csv.gz');i=i[i['Index Name'].str.strip().str.lower()=='nifty 500'];n5=pd.to_numeric(i.set_index(pd.to_datetime(i.date))['Closing Index Value'],errors='coerce')
  else:
    r=pd.concat(pd.read_csv(x) for x in sorted(glob.glob(SS+'stocks/*.csv')));C=pd.concat(pd.read_csv(SS+f'meta/{k}.csv')[['symbol','ex_date','factor']] for k in('corporate_actions','manual_adjustments')).dropna()
    i=pd.concat(pd.read_csv(x) for x in sorted(glob.glob(SS+'indices/*.csv')));i=i[i['index'].str.lower()=='nifty 500'];n5=i.set_index(pd.to_datetime(i.date)).close
  r['date']=pd.to_datetime(r.date);r=r.drop_duplicates(['date','symbol'],keep='last')
  T={c:r.pivot(index='date',columns='symbol',values=c).sort_index().astype('float32') for c in('open','high','low','close','volume','deliv_pct')}
  ix=T['close'].index;adj=pd.DataFrame(1.,ix,T['close'].columns)
  C=C.groupby(['symbol','ex_date'],as_index=False).factor.prod()
  bad=0
  for x in C.itertuples():
    if x.symbol in adj.columns:
      k=ix.searchsorted(pd.Timestamp(x.ex_date));c=T['close'][x.symbol].to_numpy();o=T['open'][x.symbol].to_numpy()
      if k<=0 or k>=len(ix):continue
      p=c[:k][np.isfinite(c[:k])];q=o[k:][np.isfinite(o[k:])]
      if not len(p) or not len(q):continue
      if abs(np.log(q[0]/p[-1])-np.log(x.factor))>abs(np.log(q[0]/p[-1])):bad+=1;continue   # price did not move that way: not applied
      adj.iloc[:k,adj.columns.get_loc(x.symbol)]*=x.factor
  print('ca applied',len(C)-bad,'skipped',bad)
  for c in('open','high','low','close'):T[c]=T[c]*adj
  T['volume']=T['volume']/adj
  n5=n5[~n5.index.duplicated()].reindex(ix).ffill()
  return T,n5
def feats(T,n5):
  O,Hi,L,C,V,P=(T[k] for k in('open','high','low','close','volume','deliv_pct'));m=lambda x,k:x.rolling(k,min_periods=int(k*.8)).mean();s=lambda x,k:x.rolling(k,min_periods=int(k*.8)).sum()
  f=dict(o=O,h=Hi,l=L,c=C);DV=V*P.fillna(m(P,20))/100;clv=((2*C-Hi-L)/(Hi-L).replace(0,np.nan)).fillna(0)
  f['clv']=clv;f['val']=m(C*V,20)/1e7;f['r21'],f['r63'],f['r126']=(C.pct_change(k,fill_method=None) for k in(21,63,126))
  f['dflow50']=s(clv*DV,50)/s(DV,50);f['dflow20']=s(clv*DV,20)/s(DV,20)
  u,d=C>C.shift(),C<C.shift();f['udr50']=s(DV.where(u,0),50)/s(DV.where(d,0),50).replace(0,np.nan);f['udv50']=s(V.where(u,0),50)/s(V.where(d,0),50).replace(0,np.nan)
  f['surge']=m(DV,20)/m(DV,100).shift(20);f['dpct']=m(P,20)-m(P,100)
  f['vr']=V/m(V,50).shift();f['dvr']=DV/m(DV,50).shift()
  t60,b60=Hi.rolling(60,min_periods=55).max(),L.rolling(60,min_periods=55).min();f['t60'],f['b60']=t60.shift(),b60.shift();f['w60']=(t60/b60-1).shift()
  f['pos']=C/f['t60']-1;f['d50'],f['d200']=m(C,50),m(C,200)
  f['hi252']=C/Hi.rolling(252,min_periods=200).max()-1;f['lo252']=C/L.rolling(252,min_periods=200).min()-1
  pc=C.shift();tr=np.fmax(np.fmax((Hi-L).to_numpy(),(Hi-pc).abs().to_numpy()),(L-pc).abs().to_numpy());f['atr']=pd.DataFrame(tr,C.index,C.columns).ewm(alpha=1/14).mean();f['atrp']=f['atr']/C
  f['sq']=(f['atrp']/m(f['atrp'],100)).shift()
  f['ok']=(f['val']>=5)&(C>=30)&f['d200'].notna();f['mk']=n5>n5.rolling(200).mean();f['n5']=n5
  return f
def fwd(f,h):
  "next open to close h sessions later; a stock that stops trading keeps its last price; minus same-day average of all liquid stocks"
  c=f['c'].ffill();e=f['o'].shift(-1);r=(c.shift(-h)/e-1).clip(-.95,3).where(f['ok']);return r.sub(r.mean(axis=1),axis=0),r
def ev(x,sig,cool=20):
  "first day of each signal only, with a cooling-off; mean excess %, month-clustered t"
  s=sig.fillna(False).to_numpy(bool);keep=np.zeros_like(s);last=np.full(s.shape[1],-999)
  for i in range(len(s)):
    j=np.where(s[i]&(i-last>cool))[0];keep[i,j]=True;last[j]=i
  v=x.where(pd.DataFrame(keep,sig.index,sig.columns)).stack(future_stack=True).dropna()
  if len(v)<20:return dict(n=len(v),m=np.nan,med=np.nan,win=np.nan,t=np.nan)
  g=v.groupby(v.index.get_level_values(0).to_period('M')).agg(['sum','count']);mu=v.mean();res=g['sum']-mu*g['count'];se=np.sqrt((res**2).sum())/len(v)
  return dict(n=len(v),m=100*mu,med=100*v.median(),win=100*(v>0).mean(),t=mu/se)

T,n5=load();f=feats(T,n5);C=f['c'];ix=C.index
ok=f['ok'];nr=ok&(f['r126'].shift()<=.30)&(f['r63'].shift()<=.15);up=C>f['d200'];d1=C.pct_change(fill_method=None)
mk=pd.DataFrame(np.broadcast_to(f['mk'].to_numpy()[:,None],C.shape),ix,C.columns);vol3=(f['vr']>=3)&(f['dvr']>=2)

near10=f['hi252']>=-.10
SURGE=nr&(d1>=.05)&vol3&(f['clv']>=.3)&up&near10&mk
c=C.to_numpy('float64');cf=C.ffill().to_numpy('float64');o=f['o'].to_numpy('float64');a=f['atr'].to_numpy('float64');lo=f['l'].to_numpy('float64');m50=f['d50'].to_numpy('float64')
def port(s,rank,N=10,exit=('trail',6.),cost=.5,start='2019-01-01',end='2026-12-31',cap=1,delay=0,fresh=0):
  "N equal slots of current equity; signal at close, enter next open; exits at next open. returns yearly %, fall, stats"
  s=s.to_numpy(bool);r=rank.to_numpy('float64');i0,i1=ix.searchsorted(pd.Timestamp(start)),ix.searchsorted(pd.Timestamp(end),'right')
  cash,pos,tr,eq=1.,{},[],[];ex=[];inn=[]
  for i in range(i0,i1):
    ev_=lambda q:cash+sum(p['q']*cf[q][j] for j,p in pos.items())
    for j in ex:
      p=pos.pop(j);px=o[i][j] if np.isfinite(o[i][j]) else cf[i][j];cash+=p['q']*px*(1-cost/200);tr.append((ix[p['i']],j,px/p['e']*(1-cost/100)-1,i-p['i']))
    E=ev_(i-1)
    for j in inn:
      if np.isfinite(o[i][j]) and len(pos)<N and o[i][j]<=cf[i-1][j]*1.08:
        amt=min(cash,E/N)
        if amt<=0:continue
        q=amt*(1-cost/200)/o[i][j];cash-=amt;pos[j]=dict(q=q,e=o[i][j],i=i,hi=o[i][j],st=o[i][j]-(exit[1] if exit[0] in('trail','trail+time') else 6)*a[i-1][j],last=i)
    ex=[];inn=[]
    for j,p in pos.items():
      if np.isfinite(c[i][j]):
        p['last']=i;p['hi']=max(p['hi'],c[i][j])
        if exit[0] in('trail','trail+time'):p['st']=max(p['st'],p['hi']-exit[1]*a[i][j])
        k=c[i][j]<p['st']
        if exit[0]=='time':k=k or i-p['i']>=exit[1]
        if exit[0]=='trail+time':k=k or i-p['i']>=exit[2]
        if exit[0]=='ma50':k=k or(c[i][j]<m50[i][j] and i-p['i']>=10)
        if k:ex.append(j)
      elif i-p['last']>15:ex.append(j)
    eq.append(ev_(i));free=N-len(pos)+len(ex)
    if free>0:
      js=np.where(s[i]&np.isfinite(r[i]))[0]
      for j in js[np.argsort(-r[i][js])]:
        if j in pos:continue
        inn.append(j);free-=1
        if not free:break
  e=pd.Series(eq,ix[i0:i1]);t=pd.DataFrame(tr,columns=['d','j','r','n']);y=(e.iloc[-1]**(250/len(e))-1)*100
  return dict(y=y,dd=100*(e/e.cummax()-1).min(),n=len(t),win=100*(t.r>0).mean(),avg=100*t.r.mean(),med=100*t.r.median(),days=t.n.mean(),eq=e,tr=t)
rnd=lambda k:pd.DataFrame(np.random.default_rng(k).random(C.shape),ix,C.columns)
fm=lambda p:f"{p['y']:5.1f}%/yr fall {p['dd']:4.0f}% n{p['n']:4d} win {p['win']:.0f} avg {p['avg']:4.1f} med {p['med']:4.1f} days {p['days']:.0f}"
def n5y(a,b):
  q=f['n5'][(ix>=a)&(ix<=b)];return f"N500 {((q.iloc[-1]/q.iloc[0])**(250/len(q))-1)*100:.1f}%/yr fall {100*(q/q.cummax()-1).min():.0f}%"
D1=('2019-01-01','2022-12-31');D2=('2023-01-01','2026-12-31')
def alltr(s,tr=5.,mx=60,delay=0,cost=.5):
  S=s.to_numpy(bool);out=[];n5=f['n5'].to_numpy();lastx={}
  for i,j in zip(*np.where(S)):
    if ix[i]<pd.Timestamp('2019-01-01') or lastx.get(j,-1)>=i:continue
    k=i+1+delay
    if k>=len(ix) or not np.isfinite(o[k][j]) or (delay==0 and o[k][j]>c[i][j]*1.08):continue
    e=o[k][j];h=e;st=e-tr*a[k-1][j];q=k
    while q<len(ix)-1:
      if np.isfinite(c[q][j]):
        h=max(h,c[q][j]);st=max(st,h-tr*a[q][j])
        if c[q][j]<st or q-k>=mx:break
      q+=1
    z=min(q+1,len(ix)-1);px=o[z][j] if np.isfinite(o[z][j]) else cf[z][j]
    out.append((ix[i],C.columns[j],px/e-1-cost/100,px/e-n5[z]/n5[k-1],q-k,(e-(e-tr*a[k-1][j]))/e));lastx[j]=q
  return pd.DataFrame(out,columns=['d','s','r','v','n','risk'])

t=alltr(SURGE);b=((C>f['d200'])&ok).sum(1)/ok.sum(1);t['green']=t.d.map(b>.7)
print(n5y('2019-01-01','2026-12-31'))
for nm,g in(('2019-22',t[t.d<'2023']),('2023-26',t[t.d>='2023'])):
  for k,z in(('all',g),('green',g[g.green]),('not green',g[~g.green])):print(nm,k,len(z),'average %.1f%% win %.0f%%'%(100*z.r.mean(),100*(z.r>0).mean()))
print((100*t.groupby(t.d.dt.year).r.mean()).round(1).to_dict())
W=pd.DataFrame(np.broadcast_to((b>.7).to_numpy()[:,None],C.shape),ix,C.columns)
for k,s in(('all',SURGE),('green only',SURGE&W)):print('10 slots,',k,fm(port(s,f['vr'],10,('trail+time',5.,60))))
