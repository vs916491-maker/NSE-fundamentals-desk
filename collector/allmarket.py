"""Prices, volume and delivery of every company listed on NSE (main board), for the surge scan.

About 400 sessions of NSE's daily files are kept in .pxcache/ (not in git; GitHub's cache carries it from run to run,
and it is read again from NSE when the cache is missing, about 5 minutes). ETFs and SME-board stocks are left out.
BSE-only companies were checked on 1 Jan 2027: about 10 trade 5 crore a day, 4 signals since 2019, so they are not read."""
from __future__ import annotations

import io
import json
import logging
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import pandas as pd

import moneyflow as M

log = logging.getLogger("allmarket")
FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".pxcache")
LIST = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv"
SESSIONS, MIN_SESSIONS = 400, 330


def _days(last: date, sessions):
    d, out = last, []
    while len(out) < int(sessions * 1.07):          # weekdays, with room for holidays
        if d.weekday() < 5:
            out.append(d)
        d -= timedelta(days=1)
    return out


def refresh(n, last: date, minutes=14):
    """Bring .pxcache up to date. Returns the dates of the trading days on file, oldest first."""
    os.makedirs(FOLDER, exist_ok=True)
    meta_path, path = os.path.join(FOLDER, "holidays.json"), lambda d: os.path.join(FOLDER, d.isoformat() + ".csv.gz")  # noqa: E731
    try:
        off = set(json.load(open(meta_path)))
    except (OSError, ValueError):
        off = set()
    want = _days(last, SESSIONS)
    todo, loc, t0 = [d for d in want if not os.path.exists(path(d)) and d.isoformat() not in off], threading.local(), time.time()

    def one(d):
        if time.time() - t0 > minutes * 60:
            return
        if len(todo) > 5 and not hasattr(loc, "n"):
            loc.n = type(n)()
        try:
            b = M._bhav_day(getattr(loc, "n", n), d)
        except RuntimeError as e:
            if d < last - timedelta(days=5) and "404" in str(e):
                off.add(d.isoformat())
            else:
                log.warning("prices %s: %s", d, e)
            return
        if b is None:
            if d < last:
                off.add(d.isoformat())
            return
        b.to_csv(path(d), index=False)
    if todo:
        with ThreadPoolExecutor(4 if len(todo) > 5 else 1) as ex:
            list(ex.map(one, todo))
        log.info("all-market prices: %d files asked for, %.0f s", len(todo), time.time() - t0)
    with open(meta_path, "w") as fh:
        json.dump(sorted(off), fh)
    keep = {path(d) for d in want}
    for fn in os.listdir(FOLDER):
        full = os.path.join(FOLDER, fn)
        if fn.endswith(".csv.gz") and full not in keep:
            os.remove(full)
    return [d for d in sorted(want) if os.path.exists(path(d))]


def load(n, last: date, own_ca: dict):
    """(wide tables adjusted for splits and bonuses, {symbol: company name})"""
    days = refresh(n, last)
    if len(days) < MIN_SESSIONS:
        raise RuntimeError(f"all-market history too short: {len(days)} sessions")
    raw = pd.concat(pd.read_csv(os.path.join(FOLDER, d.isoformat() + ".csv.gz")) for d in days)
    lst = pd.read_csv(io.BytesIO(n.get(LIST, raw=True)))
    lst.columns = [c.strip() for c in lst.columns]
    names = dict(zip(lst["SYMBOL"].astype(str).str.strip(), lst["NAME OF COMPANY"].astype(str).str.strip()))
    raw = raw[raw.symbol.isin(names)]
    val = (raw.close * raw.volume).groupby(raw.symbol).max()
    raw = raw[raw.symbol.isin(val[val >= 5e7].index)]          # never traded 5 crore in a day: cannot qualify
    raw["date"] = pd.to_datetime(raw["date"])
    T = {c: raw.pivot_table(index="date", columns="symbol", values=c, aggfunc="last").sort_index() for c in M.COLS[2:]}
    ca = [pd.DataFrame([(s, x, 1 / f) for s, v in own_ca.items() for x, f in v], columns=["symbol", "ex_date", "factor"])]
    try:
        ca.append(M._csv(n, f"{M.SS_RAW}meta/manual_adjustments.csv", usecols=["symbol", "ex_date", "factor"]))     # demergers
    except RuntimeError as e:
        log.warning("manual adjustments: %s", e)
    M.adjust(T, pd.concat([x for x in ca if len(x)]).dropna().groupby(["symbol", "ex_date"], as_index=False).factor.prod())
    return T, names
