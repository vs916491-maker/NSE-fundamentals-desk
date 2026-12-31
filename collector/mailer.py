"""Daily email digest via Gmail SMTP (app password)."""
import html, logging, os, smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from datetime import date

log = logging.getLogger("mailer")
SITE = os.environ.get("SITE_URL", "https://vs916491-maker.github.io/NSE-fundamentals-desk/")

GREEN, RED, GREY = "#0a7d38", "#c0392b", "#666"


def e(x):
    return html.escape(str(x if x is not None else ""))


def pct(v):
    if v is None:
        return '<span style="color:#999">–</span>'
    c = GREEN if v >= 0 else RED
    return f'<span style="color:{c}">{v:+.0f}%</span>'


def cr(v):
    if v is None:
        return "–"
    return f"{v:,.0f}" if abs(v) >= 100 else f"{v:,.1f}"


def table(head, rows):
    th = "".join(f'<th style="text-align:left;padding:4px 8px;border-bottom:1px solid #ddd;font-size:12px;color:{GREY}">{h}</th>' for h in head)
    trs = "".join("<tr>" + "".join(f'<td style="padding:4px 8px;border-bottom:1px solid #f0f0f0;font-size:13px">{c}</td>' for c in r) + "</tr>" for r in rows)
    return f'<table style="border-collapse:collapse;width:100%">{"<tr>" + th + "</tr>"}{trs}</table>'


def section(title, body):
    return f'<h3 style="margin:22px 0 6px;font-size:16px">{title}</h3>{body}'


def flows_block(day):
    f = day.get("flows") or {}
    prev = day.get("flows_prev") or {}
    cash, fo, poi = f.get("cash") or {}, f.get("fo") or {}, f.get("poi") or {}
    if not (cash or fo or poi):
        return f'<p style="color:{GREY};font-size:13px">FII/DII figures for today were not published yet at collection time.</p>'
    def net(v):
        if v is None:
            return "–"
        return f'<b style="color:{GREEN if v >= 0 else RED}">{v:+,.0f}</b>'
    rows = []
    if cash:
        rows.append(["Cash market (stocks)", net((cash.get("fii") or {}).get("net")), net((cash.get("dii") or {}).get("net"))])
    if fo.get("idx_fut"):
        rows.append(["Index futures", net(fo["idx_fut"].get("net")), "–"])
    if fo.get("idx_opt"):
        rows.append(["Index options", net(fo["idx_opt"].get("net")), "–"])
    if fo.get("stk_fut"):
        rows.append(["Stock futures", net(fo["stk_fut"].get("net")), "–"])
    html_ = table(["Net buy / sell, ₹ cr", "FII", "DII"], rows) if rows else ""
    fii = poi.get("FII")
    if fii and fii.get("fi_l") is not None:
        l, s_ = fii["fi_l"], fii["fi_s"]
        lp = l / (l + s_) * 100 if (l + s_) else None
        pf = (prev.get("poi") or {}).get("FII")
        chg = ""
        if pf and pf.get("fi_l") is not None and (pf["fi_l"] + pf["fi_s"]):
            d = lp - pf["fi_l"] / (pf["fi_l"] + pf["fi_s"]) * 100
            chg = f' (<span style="color:{GREEN if d >= 0 else RED}">{d:+.1f} pp</span> vs previous day)'
        html_ += (f'<p style="margin:8px 0 0;font-size:13px">FII index futures positions: {l:,.0f} long / {s_:,.0f} short contracts '
                  f'→ <b>{lp:.0f}% long</b>{chg}</p>')
    v = f.get("view") or {}
    if v.get("short") or v.get("swing"):
        col = lambda lab: GREEN if "ullish" in lab else RED if "earish" in lab else GREY
        bits = [f'{t}: <b style="color:{col(v[k]["label"])}">{v[k]["label"]}</b>' for k, t in (("short", "Short term (1–3 days)"), ("swing", "Swing (2–4 weeks)")) if v.get(k)]
        pos = (v.get("ctx") or {}).get("positioning")
        if pos:
            bits.append(f"FII positioning: <b>{pos}</b>")
        html_ = f'<p style="margin:0 0 8px;font-size:14px">{" · ".join(bits)}</p>' + html_
    return section("🌐 FII / DII activity", html_)


def news_block():
    try:
        import json
        here = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(here, "..", "site", "data", "news.json")) as f:
            items = [n for n in json.load(f).get("items", []) if n.get("key")][:5]
    except Exception:
        return ""
    if not items:
        return ""
    rows = "".join(
        f'<li style="margin:0 0 7px"><a href="{e(n["u"])}" style="color:#1f4fd1;text-decoration:none">{e(n["t"])}</a>'
        f'<br><span style="color:{GREY};font-size:12px">{e(n["group"])} · {e(", ".join(n.get("themes", [])[:2]))} · {e(n["src"])}</span></li>'
        for n in items)
    return section("📰 Market news: key drivers", f'<ul style="padding-left:18px;margin:0;font-size:14px">{rows}</ul>')


ADD_WIN, ADD_MIN = 30, 5  # same as the FII/DII Adding tab's default view: 30D, All, Net buyers, Net >= ₹5 cr


def _adding_list(rows, to, win=ADD_WIN):
    """FII/DII Adding tab logic: per stock net ₹ cr, net qty, buyers over the window ending `to`."""
    from datetime import timedelta
    fr = (date.fromisoformat(to) - timedelta(days=win - 1)).isoformat()
    agg = {}
    for dt, _kind, sym, client, side, qty, _px, val, typ in rows:
        if dt < fr or dt > to:
            continue
        a = agg.setdefault(sym, {"buy": 0.0, "sell": 0.0, "nq": 0.0, "buyers": {}, "today": False})
        if side == "BUY":
            a["buy"] += val
            b = a["buyers"].setdefault(client, [0.0, typ])
            b[0] += val
            if dt == to:
                a["today"] = True
        else:
            a["sell"] += val
        a["nq"] += qty if side == "BUY" else -qty
    return {s: a for s, a in agg.items() if a["buy"] - a["sell"] >= ADD_MIN}


def adding_block(day):
    """Stocks that newly entered the FII/DII Adding list today (fresh institutional buying)."""
    try:
        import json
        from datetime import timedelta
        here = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(here, "..", "site", "data", "inst_deals.json")) as f:
            data = json.load(f)
    except Exception:
        return ""
    d = day["date"]
    rows = data.get("rows") or []
    if not rows or (data.get("to") or "") < d:
        return ""
    now = _adding_list(rows, d)
    before = _adding_list(rows, (date.fromisoformat(d) - timedelta(days=1)).isoformat())
    new = sorted((s for s, a in now.items() if s not in before and a["today"]),
                 key=lambda s: -(now[s]["buy"] - now[s]["sell"]))
    shares, mcap, names = data.get("shares") or {}, data.get("mcap") or {}, data.get("names") or {}
    head = (f'<p style="margin:0 0 6px;color:{GREY};font-size:13px">{len(now)} stocks on the list '
            f'({ADD_WIN}-day window, institutional net buying ≥ ₹{ADD_MIN} cr in bulk/block deals). '
            f'New = not on the list yesterday, with a fresh buy deal today.</p>')
    if not new:
        return section("🏛️ FII/DII Adding: no new stocks today", head)
    out = []
    for s in new[:12]:
        a = now[s]
        net = a["buy"] - a["sell"]
        sh = shares.get(s)
        pe = f'{a["nq"] / sh * 100:+.2f}%' if sh else "–"
        who = sorted(a["buyers"].items(), key=lambda x: -x[1][0])
        whos = "<br>".join(f'{e(c[:34])} <span style="color:{GREY}">({e(t or "")} ₹{cr(v)})</span>' for c, (v, t) in who[:3])
        if len(who) > 3:
            whos += f'<br><span style="color:{GREY}">+{len(who) - 3} more</span>'
        out.append([f'<b>{e(s)}</b><br><span style="color:{GREY};font-size:11px">{e(names.get(s, "")[:30])}</span>',
                    cr(mcap.get(s)), f'<b style="color:{GREEN}">+{cr(net)}</b>', pe, len(who), whos])
    more = f'<p style="margin:6px 0 0;color:{GREY};font-size:12px">+{len(new) - 12} more on the site.</p>' if len(new) > 12 else ""
    return section(f"🏛️ FII/DII Adding: {len(new)} new stock{'s' if len(new) != 1 else ''}",
                   head + table(["Stock", "MCap ₹cr", "Net ₹cr", "Net % equity", "Buyers", "Institutions"], out) + more)


def ideas_block(day):
    """New and dropped investment ideas (Ideas tab), only when they were rebuilt for this day."""
    idx = day.get("ideas") or {}
    if not idx or not idx.get("ideas") or (idx.get("as_of") or "") < day["date"]:
        return ""
    by = {r["sym"]: r for r in idx["ideas"]}
    new = [by[s] for s in idx.get("new", []) if s in by]
    dropped = idx.get("dropped", [])
    head = (f'<p style="margin:0 0 6px;color:{GREY};font-size:13px">{len(idx["ideas"])} stocks qualify today '
            f'(1-year ideas: earnings, orders, ownership, institutional buying and valuation lining up).</p>')
    if not new and not dropped:
        return section("💡 Investment ideas", head + '<p style="margin:0;font-size:13px">No changes since the previous day.</p>')
    body = head
    if new:
        rows = [[f'<b>{e(r["sym"])}</b>', e(r.get("theme") or "–"), f'{r["score"]:.0f}', cr(r.get("mcap")),
                 f'{pct(r.get("sales_yoy"))} / {pct(r.get("pat_yoy"))}', e(r.get("label") or "")] for r in new[:10]]
        body += "<p style='margin:8px 0 4px'><b>New today</b></p>" + table(
            ["Stock", "Theme", "Score", "MCap ₹cr", "Sales / profit YoY", "Price"], rows)
    if dropped:
        body += (f'<p style="margin:10px 0 0;font-size:13px"><b>Dropped:</b> {e(", ".join(dropped[:20]))}'
                 f'{" …" if len(dropped) > 20 else ""}</p>')
    return section(f"💡 Investment ideas: {len(new)} new, {len(dropped)} dropped", body)


def moneyflow_block(day):
    """Money Flow tab: ideas that are new today, and earlier "getting ready" ones that broke out today."""
    try:
        import json
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
        with open(os.path.join(root, "site", "data", "moneyflow.json")) as f:
            mf = json.load(f)
        with open(os.path.join(root, "cache", "moneyflow_log.json")) as f:
            logged = json.load(f)
    except Exception:
        return ""
    d = day["date"]
    if mf.get("as_of") != d:          # holiday, or the tab was not rebuilt for this day
        return ""
    ideas = mf.get("ideas") or []
    new = sorted((x for x in ideas if not x.get("known")), key=lambda x: x["kind"] != "BO")
    hit = [r for r in logged if r["kind"] == "GR" and r.get("in") == d]
    themes = [t["name"] for t in mf.get("themes") or [] if t.get("flow") == "Money in"][:5]
    out = f'<p style="margin:0 0 6px;font-size:13px"><b>Money in:</b> {e(", ".join(themes) or "no theme today")}</p>'
    if hit:
        rows = [[f'<b>{e(r["sym"])}</b>', e(r.get("theme") or "–"), f'{r["entry"]:,.2f}', f'{r["now"]:,.2f}',
                 f'{r["stop"]:,.2f}' + (f' <span style="color:{RED}">(already hit)</span>' if r["status"] == "stopped" else ""), e(r["d"])] for r in hit]
        out += "<p style='margin:8px 0 4px'><b>Broke out today (were getting ready)</b></p>" + table(
            ["Stock", "Theme", "Entry level", "Last price", "Stop", "Listed on"], rows)
    if new:
        rows = [[f'<b>{e(x["sym"])}</b><br><span style="color:{GREY};font-size:11px">{e((x.get("name") or "")[:30])}</span>', e(x.get("theme") or "–"),
                 f'<b style="color:{GREEN}">Breakout</b>' if x["kind"] == "BO" else "Getting ready", f'{x["close"]:,.2f}',
                 ("" if x["kind"] == "BO" else "above ") + f'{x["entry"]:,.2f}', f'{x["stop"]:,.2f} ({x["risk"]:.0f}% risk)', f'{x["len"]} sessions'] for x in new]
        out += "<p style='margin:10px 0 4px'><b>New today</b></p>" + table(["Stock", "Theme", "Type", "Close", "Entry", "Stop", "Base"], rows)
    if not new and not hit:
        out += '<p style="margin:0;font-size:13px">No new ideas and no breakouts today.</p>'
    out += (f'<p style="margin:6px 0 0;color:{GREY};font-size:12px">A watchlist, not a proven system: in the backtest these ideas about broke even after costs, '
            f'and "getting ready" stocks did worse than breakouts. <a href="{SITE}#flow" style="color:#1f4fd1">Reasons and track record</a></p>')
    title = f"{len(new)} new idea{'s' if len(new) != 1 else ''}" + (f", {len(hit)} broke out" if hit else "")
    return section(f"💰 Money Flow: {title}", out)


def build(day):
    d = day["date"]
    ann = day.get("announcements", [])
    res = day.get("results", [])
    hold = day.get("holdings", [])
    deals = day.get("deals", [])
    by = lambda t: [a for a in ann if a["tag"] == t]
    parts = []

    big = [r for r in res if (r.get("mcap") or 0) >= 500 or (r.get("mcap") is None and (r.get("rev") or 0) >= 100)]
    good = sorted([r for r in big if r.get("verdict") in ("Strong", "Turnaround")],
                  key=lambda r: (r.get("verdict") != "Strong", -(r.get("pat_yoy") or 0)))[:10]
    bad = sorted([r for r in big if r.get("verdict") in ("Weak", "Loss")], key=lambda r: (r.get("pat_yoy") or 0))[:5]

    def rrow(r):
        return [f'<b>{e(r["sym"])}</b>', cr(r.get("mcap")), f'{cr(r.get("rev"))} {pct(r.get("rev_yoy"))}',
                f'{cr(r.get("pat"))} {pct(r.get("pat_yoy"))}', e(r.get("verdict") or "")]
    head = ["Stock", "MCap ₹cr", "Revenue ₹cr (YoY)", "PAT ₹cr (YoY)", ""]
    if res:
        body = f'<p style="margin:0 0 6px;color:{GREY};font-size:13px">{len(res)} companies reported. Shown: market cap ≥ ₹500 cr.</p>'
        if good:
            body += "<p style='margin:8px 0 4px'><b>Strongest</b></p>" + table(head, [rrow(r) for r in good])
        if bad:
            body += "<p style='margin:12px 0 4px'><b>Weakest</b></p>" + table(head, [rrow(r) for r in bad])
        parts.append(section(f"📊 Results ({len(res)})", body))

    orders = sorted(by("Order"), key=lambda a: -(a.get("pct_mcap") or 0) * 1000 - (a.get("value_cr") or 0))
    if orders:
        rows = [[f'<b>{e(a["sym"])}</b>', cr(a.get("value_cr")) if a.get("value_cr") else e(a.get("value_raw") or "–"),
                 f'{a["pct_mcap"]:.1f}%' if a.get("pct_mcap") else "–", e((a.get("text") or "")[:110])] for a in orders[:15]]
        parts.append(section(f"🟢 Orders ({len(orders)})", table(["Stock", "Value ₹cr", "% of MCap", "Detail"], rows)))

    # Penalties / regulatory actions left out of the email on purpose (Vivek, 9 Dec 2026); still on the site's Today tab.
    for tag, icon, title in (("Buyback", "🔵", "Buybacks"), ("RedFlag", "⚠️", "Red flags")):
        items = by(tag)
        if items:
            rows = [[f'<b>{e(a["sym"])}</b>', e(a.get("subj")), e((a.get("text") or "")[:140])] for a in items[:12]]
            parts.append(section(f"{icon} {title} ({len(items)})", table(["Stock", "Category", "Detail"], rows)))

    ratings = [a for a in by("Rating") if a.get("dir")]
    if ratings:
        rows = [[f'<b>{e(a["sym"])}</b>', f'<span style="color:{GREEN if a["dir"] == "up" else RED}">{"Upgrade" if a["dir"] == "up" else "Downgrade"}</span>',
                 e((a.get("text") or "")[:140])] for a in ratings[:10]]
        parts.append(section(f"⭐ Rating changes ({len(ratings)})", table(["Stock", "Change", "Detail"], rows)))

    movers = []
    for h in hold:
        for k, lab in (("fii", "FII"), ("dii", "DII"), ("promoter", "Promoter")):
            ch = h.get(k + "_chg")
            if ch is not None and abs(ch) >= 1:
                movers.append((abs(ch), h, lab, k, ch))
    movers.sort(key=lambda x: -x[0])
    if movers:
        rows = [[f'<b>{e(h["sym"])}</b>', lab, f'{h[k]:.2f}%', f'<span style="color:{GREEN if ch > 0 else RED}">{ch:+.2f} pp</span>']
                for _, h, lab, k, ch in movers[:12]]
        parts.append(section(f"🏦 Holding changes ≥ 1 pp ({len(hold)} filings today)", table(["Stock", "Holder", "Now", "Change QoQ"], rows)))

    inst = [x for x in deals if x.get("inst") and x["value_cr"] >= 5]
    if inst:
        rows = [[f'<b>{e(x["sym"])}</b>', e(x["client"][:40]), e(x.get("itype") or ""),
                 f'<span style="color:{GREEN if x["side"] == "BUY" else RED}">{e(x["side"])}</span>',
                 cr(x["value_cr"])] for x in inst[:12]]
        parts.append(section(f"💼 Institutional bulk/block deals ({len(inst)})", table(["Stock", "Client", "Type", "Side", "₹cr"], rows)))

    ab = adding_block(day)
    parts.insert(0, flows_block(day))
    if ab:
        parts.insert(1, ab)
    pos = 2 if ab else 1
    nb = news_block()
    if nb:
        parts.insert(pos, nb)
        pos += 1
    ib = ideas_block(day)
    if ib:
        parts.insert(pos, ib)
        pos += 1
    mb = moneyflow_block(day)
    if mb:
        parts.insert(pos, mb)
    if len(parts) == 1:
        parts.append("<p>No tagged events today.</p>")

    counts = " · ".join(f"{k}: {len(by(k))}" for k in ("Order", "Buyback", "RedFlag"))
    nice = date.fromisoformat(d).strftime("%a %d %b %Y")
    errors = "".join(f'<p style="color:{RED};font-size:12px">Data issue: {e(x)}</p>' for x in day.get("errors", []))
    return f"""<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:720px;margin:auto;color:#222">
<h2 style="margin:0 0 4px">NSE Fundamentals — {nice}</h2>
<p style="margin:0;color:{GREY};font-size:13px">{len(res)} results · {counts}</p>
{errors}{''.join(parts)}
<p style="margin:28px 0 8px"><a href="{SITE}" style="background:#1f4fd1;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Open the full desk</a></p>
<p style="color:#999;font-size:11px">Source: NSE corporate filings. Automated tagging can misclassify; check the filing before acting. Not investment advice.</p>
</div>"""


def send(day) -> bool:
    user = os.environ.get("GMAIL_USER")
    pw = os.environ.get("GMAIL_APP_PASSWORD")
    to = os.environ.get("EMAIL_TO") or user
    if not user or not pw:
        log.warning("GMAIL_USER / GMAIL_APP_PASSWORD not set; skipping email")
        return False
    msg = MIMEMultipart("alternative")
    nice = date.fromisoformat(day["date"]).strftime("%d %b")
    res = day.get("results", [])
    n_orders = sum(1 for a in day.get("announcements", []) if a["tag"] == "Order")
    msg["Subject"] = f"NSE Fundamentals {nice}: {len(res)} results, {n_orders} orders"
    msg["From"] = f"Fundamentals Desk <{user}>"
    msg["To"] = to
    msg.attach(MIMEText(build(day), "html", "utf-8"))
    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as s:
            s.login(user, pw.replace(" ", ""))
            s.sendmail(user, [to], msg.as_string())
        log.info("email sent to %s", to)
        return True
    except Exception as ex:
        log.error("email failed: %s", ex)
        return False
