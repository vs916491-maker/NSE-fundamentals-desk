"""Backtest and rules check of the Money Flow ideas (collector/moneyflow.py). Read-only.
Usage: python tests/moneyflow_backtest.py PATH_TO_Nifty-sector-strength
Same measures and the same walk() as the live tab, so the page's track record and this test cannot drift apart.
Note: the stock list is mostly today's index members, which flatters every row, the random ones included."""
import json
import os
import sys

import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "collector"))
import industry  # noqa: E402
import moneyflow as M  # noqa: E402


class Local:
    """Stands in for the NSE client: Sector Strength files from a local copy."""
    def __init__(self, root):
        self.root = root

    def get(self, url, raw=False, tries=1, params=None):
        p = url.replace(M.SS_RAW, os.path.join(self.root, "data") + "/")
        if not os.path.exists(p):
            raise RuntimeError(f"{url} failed: HTTP 404")
        return open(p, "rb").read()


def summary(e, a="2000", b="2100"):
    t = pd.DataFrame([x for x in e if x.get("status") in ("stopped", "time") and x["net"] > -55 and a <= x["d"] < b])
    if len(t) < 5:
        return f"n {len(t)}"
    w = t.net > 0
    return (f"n {len(t):4d}  win {100 * w.mean():3.0f}%  average {t.net.mean():+.2f}%  median {t.net.median():+.2f}%  "
            f"vs Nifty 500 {t.vs.mean() - M.COST:+.2f}  profit factor {t.net[w].sum() / -t.net[~w].sum():.2f}  {t.days.mean():.0f} sessions")


def main():
    root = sys.argv[1]
    M.MONTHS = 39
    cache = os.path.join(HERE, "..", "cache", "industry.json")
    info = json.load(open(cache))
    _, lk = industry.load_themes()
    last = max(pd.read_csv(os.path.join(root, "data", "stocks", max(os.listdir(os.path.join(root, "data", "stocks")))), usecols=["date"]).date)
    T, n5 = M.load(Local(root), pd.Timestamp(last).date(), {})
    theme = {s: industry.theme_of(info.get(s), None, lk) for s in T["close"].columns}
    f = M.measures(T, n5, theme)
    ix = f["c"].index

    def run(kind_of, score, top_n):
        busy, out = {}, []
        S = score.to_numpy()
        for i in range(210, len(ix) - 1):
            js = np.where(np.isfinite(S[i]))[0]
            for j in js[np.argsort(-S[i][js])][:top_n]:
                s = f["c"].columns[j]
                if busy.get(s, "") >= str(ix[i].date()):
                    continue
                c = float(f["c"][s].iloc[i])
                k = kind_of(s, i)
                bot = float(f["bot"][s].iloc[i]) if k else 0.0
                e = M.walk(f, {"d": str(ix[i].date()), "sym": s, "kind": k or "BO", "close": c, "top": float(f["top"][s].iloc[i]), "bot": bot, "status": "waiting"})
                busy[s] = e.get("x") or "9999" if e["status"] != "waiting" else ""
                out.append(e)
        return out
    e = run(lambda s, i: "BO" if f["BO"][s].iloc[i] else "GR", f["score"], M.TOP_N)
    print("days", ix[210].date(), "to", ix[-1].date(), "| ideas a day", round(f["score"].notna().sum(axis=1).iloc[210:].mean(), 1),
          "| days with none", int((f["score"].notna().sum(axis=1).iloc[210:] == 0).sum()))
    print("Top 10 ideas   ", summary(e))
    print("  to Oct 2025  ", summary(e, b="2025-10-15"))
    print("  after        ", summary(e, a="2025-10-15"))
    for k in ("BO", "GR"):
        print("  only", k, "     ", summary([x for x in e if x["kind"] == k]))
    n = np.random.default_rng(1)
    rnd = pd.DataFrame(n.random(f["c"].shape), ix, f["c"].columns)
    print("Any stock at random, same exit", summary(run(lambda s, i: None, rnd.where(f["ok"].fillna(False) & (rnd > .99)), 10)))
    print("Nifty 500 over the period", round((n5.iloc[-1] / n5.iloc[210] - 1) * 100, 1), "%")
    # no look-ahead: cutting the later days off must not change a day's signals
    cut = ix[600]
    g = M.measures({k: v[v.index <= cut] for k, v in T.items()}, n5[n5.index <= cut], theme)
    assert f["score"].loc[cut].equals(g["score"].loc[cut]), "look-ahead in the signals"
    print("OK: no look-ahead")


if __name__ == "__main__":
    main()
