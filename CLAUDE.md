# NSE Fundamentals Desk — project notes

Owner: Vivek (GitHub `vs916491-maker`). Personal analysis only, not investment advice.
Repo: `vs916491-maker/NSE-fundamentals-desk` (public). Site: https://vs916491-maker.github.io/NSE-fundamentals-desk/
Kept as a **separate site** on purpose (not a tab inside F&O Desk).

## What it is
Daily digest of NSE corporate filings for all listed stocks, plus a nightly email. NSE data only (yfinance dropped). Free tools only.

## Tabs
- **Ideas** – 1-year investment ideas and industry themes (`collector/ideas.py`, data `ideas.json` + `ideas_log.json`): stocks ≥ ₹500 cr scored on earnings 40, orders 15, ownership 20, institutional buying 10, valuation 15; idea = 65+ with 3 of 5 groups at half marks; theme cards (groupings in `collector/themes.csv`); price-timing label and theme stage read live from Sector Strength (`docs` table, needs sign-in); track record vs Nifty 500 at 3/6/12 months
- **Today** – tagged announcement feed (orders won, penalties, buybacks, rating changes, red flags), FII/DII daily summary at top; "partial day" note after the 2 PM refresh
- **Results** – quarterly results with YoY / QoQ and verdicts, sortable
- **Holdings** – quarterly shareholding changes (promoter / FII / DII / MF)
- **Deals** – bulk/block deals
- **FII/DII Adding** – stocks institutions are buying via bulk/block deals, ranked over 7/30/90 days
- **Money Flow, top of the tab** (redesigned 31 Dec 2026: "too messy and useless to trade or build the investment idea.. what to do with 50 sector"): one Money in / Money out line and two short lists; all the rest is folded in "All the detail". **Do not add sections to the top.** Since later that evening ("they are already ran up… volume breakout after accumulation") the top is: market light, (1) *Fresh volume surges* (`surge_*`, `G_*` in `moneyflow.py`), (2) *Quality ideas*; the strongest-stocks list moved into the detail part.
  - **Surge rule**: day ≥ +5%, volume ≥ 3x and delivery ≥ 2x the 50-day average, close in the upper part of the range, above the 200-day average, within 10% of the 1-year high, up ≤ 30% in 6 months and ≤ 15% in 3 months before that day, Nifty 500 above its 200-day average. Next open; out on a 5 ATR trailing stop or 60 sessions. **Market light**: green = more than 70% of traded stocks above their 200-day average
  - **Research** (`tests/setup_research.py`, data on branch `hist-pull-out`: every NSE stock 2018–2026, delisted included, 0.5% costs): 1,815 surges, +4.9% (2019–22) and +5.3% (2023–26) each; in green +8.6% in both halves, otherwise −3.1% / +0.4%; 2025 −0.8%, 2026 −3.3%, no green since Oct 2024. 10 slots green only: about 18% a year, worst fall 21% (Nifty 500 13%, 38%). Exit choice matters (other exits 9–15% a year). Green was really two bull runs, so few independent cases
  - **Rejected**: accumulation (delivery flow, up/down delivery) before the breakout, tight bases, 60-day breakouts on volume (all about 0 or negative in 2023–26), FII bulk/block buying alone (negative 2019–22). Mutual fund / insurer deals positive in both halves but few cases: shown, not required
  - Strongest stocks over 2019–26 on all NSE stocks: 26% a year but 40% fall and 10% a year in 2019–22. (old 1) *Strongest stocks* (`strong_*` in `moneyflow.py`, log `cache/strong_log.json`): 8 at most, one per theme, uptrend + top 20% strength + within 10% of the 1-year high, no new entries while the Nifty 500 is below its 200-day average, next open, out after a close under a 6 ATR trailing stop. Backtest with the live code, 7 start dates: middle 25% a year (17 to 39), worst fall 27% (first version without the high and market rules: 21%, 47%); Nifty 500 1%. The US Top 5 entry triggers (new 20-day high, early trend) were run on NSE data and rejected: 13% a year, early trend alone 1%. (2) *Quality ideas*: Ideas tab stocks also in a strong uptrend with delivery flow ≥ 0.05; not backtested. Tested and rejected: best breakout per theme (−0.9% a trade), breakouts only (−0.5%), adding theme-flow or delivery filters to the strong list (no better). Email block shows only changes in the two lists
- **Money Flow** (hash `#flow`, added 31 Dec 2026, his request: "in which stocks and sectors money is flowing", themes like the US tab, Top 10 tradable ideas from those sectors) – themes / NSE industries with Money in / Early buying / Price only / Money out, accumulation table, foreign investors' net buying per NSDL sector (fortnightly), up to 10 ideas and their track record
  - **Emerging themes and unique companies** (31 Dec 2026, his request, "keep it lean"): "Emerging" switch (21 themes, default view) and "Unique companies" filter on the existing panels. `collector/emerging.csv` = theme, filing words, known stocks (a stock can be in several); `collector/unique.csv` = niche leaders + one line why. "Also entering" = companies ≥ ₹500 cr outside the list whose filings of the last 60 days use the words. To add a theme or stock, edit these files. Stocks outside Sector Strength (~40) get their own NSE price history in `cache/mf_extra/` (adding one re-reads 300 days, about 3 min). Information only: never changes the 23 themes, strength ranks, the 10 ideas or the track record
- **FII/DII Activity** – cash + index F&O trend charts with short-term and swing bullish/bearish verdicts
- **Stock Screener** (tab renamed 13 Nov 2026; hash still `#stock`) – per-symbol timeline + fundamentals (P/E, run-rate P/E, margins, growth, quality flags; 4 trend charts: sales, profit, margins, daily price & TTM P/E); header search box (symbol or company name) opens it from any tab; **About** box (theme, NSE industry, 2-line AI-written description) and **Policy & Budget watch** (sector-level government/regulator headlines with a rough tailwind/headwind guess)
  - **Filter boxes + Run** (added 13 Nov 2026, all in `site/app.js`, no collector change): minimum Sales/PAT growth QoQ and YoY, minimum market cap, maximum P/E, minimum OPM/NPM, plus a **Latest quarter only** tickbox; Run lists matching stocks in a sortable table, Clear resets; boxes are remembered in the browser. Universe = market cap ≥ ₹500 cr with a results record (`site/data/fund/*.json`, all 27 files loaded on the first Run). P/E follows the Ideas rule (run-rate when lower and growth is proven, marked `rr`). A stock with no number for a filter that is set is left out (banks have no OPM, loss-makers no P/E). Latest quarter only = keep stocks whose results are for the same, most recent quarter end as the rest of the universe, dropping ones still on an older quarter because they haven't filed yet this season
  - **Strong Growth** screener (added 8 Dec 2026, `site/app.js` only, switch “Custom filters / Strong Growth” at the top of the form): latest quarter = highest of the last 6 quarters (`f.qs`, ≥ 5 on file) in both sales and PAT; Sales YoY ≥ 20%, PAT YoY ≥ 30% (profit positive both years); OPM and NPM each ≥ 2 pts wider than the same quarter a year ago; banks/lenders and one-off quarters (other income > 50% of PBT or exceptional > 25%) left out. User sets MCap min/max and P/E min/max; Latest quarter only applies too. Thresholds = `SG_*` constants (Vivek chose “Balanced” and the record-quarter rule)
- **News** – market headlines from RSS feeds, hourly 8 AM–11 PM
- **Watchlist** – private, Supabase table `fd_watchlist`, shared with Sector Strength (the F&O Desk has its own separate watchlist)
- **Refresh** button – runs an on-demand refresh (needs sign-in)

## Main files
- `collector/run.py` – main job; `nse.py` (NSE session with cookie warm-up), `tagger.py` (tags announcements), `xbrl.py` (results + shareholding XBRL), `flows.py` (FII/DII), `fundamentals.py` (per-stock records), `news.py`, `mailer.py`
- `collector/ideas.py` – Ideas tab (scoring rules at the top of the file); `industry.py` – stock → NSE industry (`cache/industry.json`); `themes.csv` – industry → theme and theme → Sector Strength index (edit freely)
- `collector/profiles.py` – Stock page About box: industry + theme from `cache/industry.json`, description written once per stock (≥ ₹500 cr, biggest first) by Gemini free tier, kept in `cache/profiles.json`, published to `site/data/profiles/<letter>.json`; runs after Ideas at end of day, `--profiles-only` on demand; picks the newest Flash-Lite/Flash model itself (override with repo variable `GEMINI_MODEL`); stops when the free daily limit is hit and continues next evening
- `collector/policy.py` – Policy & Budget watch (`site/data/policy.json`): Google News search per topic (TOPICS list: theme-wide or narrower by NSE basic industry, e.g. Water & sanitation), headline must name the topic and a policy action; kept 75 days; runs inside `news.yml` about twice a day
- `collector/history.py` – Price & P/E chart (decided 13 Nov 2026): daily close for the last 6 quarters to today (`site/data/px/<quarter end>/<letter>.json`, finished quarters never rewritten; one bhavcopy per trading day; holidays detected by the trade date inside the file, since NSE serves a copy of the previous day) and TTM P/E = price ÷ EPS of the last 4 quarters **filed by that day** (steps on results days). EPS history = record key `eh` [[quarter end, EPS, filed]] for 11 quarters, from each quarter's own filing; quarters before Mar 2025 come from the older `/api/corporates-financial-results` list. Price and EPS put in today's share units with NSE's split/bonus list (`site/data/corp_actions.json`, `/api/corporates-corporateActions`, one call). 15 minutes per fundamentals run; `--history-only` (150 min) to fill faster
- `collector/finco.py` – extra numbers for banks and lenders on the Stock Screener (record key `fc`): banks = net interest income, profit before provisions, provisions, Gross/Net NPA, CET1, cost-to-income (ratios from the standalone filing; consolidated carries zeros); NBFC/HFC = net interest income, pre-provision profit, impairment, cost-to-income; balance sheet (net worth, loans, deposits, assets) only in half-year and full-year filings. Insurers, brokers, AMCs get nothing extra. Fills up to 10 minutes per fundamentals run
- `collector/moneyflow.py` – Money Flow tab (`site/data/moneyflow.json`; `cache/moneyflow_log.json` = track record, `cache/fii_sector.json`). Prices, volume and delivery come from the public Sector Strength repo (`data/stocks/*.csv`, ~750 stocks, adjusted for splits / bonuses / demergers); days it does not have yet are read from NSE's bhavcopy. Main measure = delivery money flow (close position in the day's range × delivered shares, 20 sessions). FII per sector = NSDL fortnightly report (`fpi.nsdl.co.in`, equity column). Runs after Ideas at end of day; `--moneyflow-only` on demand. Needs numpy + pandas
- `tests/moneyflow_backtest.py PATH_TO_Nifty-sector-strength` – backtest with the live code + look-ahead check
- `cache/` – year-ago and previous-quarter filings, fetched once and kept; `ideas_events.json` keeps orders / red flags / penalties / ratings beyond the 120 days of day files
- `control/request.json` – edit + push for a manual run (e.g. `--date 2026-10-23 --force-email`, `--backfill <from> <to> --budget 120`)
- `site/` – plain HTML/CSS/JS; `site/data/` JSON is committed and published
- `supabase/001_watchlist.sql`, `002_refresh_button.sql`, `003_news_schedule.sql`

## Schedule (IST)
- `collect.yml`: 14:00 (2 PM refresh), 18:45 (end-of-day + email), 20:00 (fallback, skips if done). Supabase pg_cron also starts the evening run with `--email` and a late run at ~23:30 for late filers.
- Email sent **only after the end-of-day refresh**; by 10 PM is fine. Includes "Investment ideas: new / dropped".
- Email sections (9 Dec 2026, his request): FII/DII activity → **FII/DII Adding: new stocks** (`adding_block` in `mailer.py`: stocks newly on the Adding tab's default list — 30D, All, net buyers, net ≥ ₹5 cr, `ADD_WIN`/`ADD_MIN` — vs the day before, with a buy deal that day; MCap, net ₹ cr, net % equity, buyers, top 3 institutions) → news → ideas → **Money Flow** (`moneyflow_block`: changes in the two short lists only; left out when the tab was not rebuilt for that day) → results, orders, buybacks, red flags, ratings, holdings, deals. **Penalties / regulatory actions removed from the email** (still on the Today tab).
- Ideas are rebuilt with the end-of-day refresh only (not the 2 PM one); `--ideas-only` rebuilds them on demand.
- `news.yml`: hourly, 8 AM–11 PM (Supabase starts it; GitHub cron is backup).
- Shared Supabase project, token and scheduling pattern: see F&O Desk notes.

## Key NSE endpoints (all work from GitHub runners)
- `/api/corporate-announcements` – daily filings
- `/api/integrated-filing-results` – results XBRL (old `corporates-financial-results` stopped updating in 2025)
- `/api/corporate-share-holdings-master` – shareholding XBRL
- `/api/historicalOR/bulk-block-short-deals?csv=true` – bulk/block deals (full day)
- `/api/fiidiiTradeReact` – FII/DII cash; `fii_stats_DD-Mon-YYYY.xls` – FII derivatives
- Needs cookie warm-up (homepage first); `curl_cffi` with Chrome impersonation, `requests` as fallback

## Secrets
`GMAIL_USER`, `GMAIL_APP_PASSWORD` (optional `EMAIL_TO`); email goes to his own Gmail.
Optional `GEMINI_API_KEY` (free key from Google AI Studio): company descriptions; without it only theme and industry show.
Optional `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (same as the other two repos): lets the Ideas build log Sector Strength's price-timing label for the track record and email.

## Rules / decisions to keep
- Automated tagging and amounts can be wrong; always open the filing.
- Stock names link to TradingView.
- Ideas (decided 5 Nov 2026): 1-year horizon, market cap ≥ ₹500 cr. Price timing (Sector Strength) is shown but kept out of the score so the track record can test it.
- Ideas valuation (5 Nov 2026): run-rate P/E (last 2 quarters' profit × 2) replaces trailing P/E when lower, only for proven growers (profit +25% YoY in both quarters, sales +15%, no one-off/other-income flag). Vivek chose not to make the P/E ÷ growth scale stricter.
- Theme score (7 Nov 2026): orders ignored as a probable misread only if above 3x revenue AND above 1.5x market cap (GRSE's ₹32,000 cr NGC order was being dropped); bulk/block buying ranked as % of the theme's market cap, not ₹ cr, so big themes get no head start. Theme score is still percentile ranks, so a 33% order book scores the same as a 3% one if both rank first.
- Price timing label (7 Nov 2026): "Not tracked" = stock is outside Sector Strength's ~765 stocks (Nifty 500 + Microcap 250, tracked indices, F&O) so no price history exists (24 of 60 ideas on 7 Nov); "No price data" = tracked but no RS rating yet. Vivek chose to label it, not widen Sector Strength's universe (that would shift every RS rating).
- Stock page profile (13 Nov 2026): description = free AI API, cached; tailwinds = theme-level keyword match on news (noisy, labelled as a guess, sector-level not company-level); coverage = market cap ≥ ₹500 cr.
- Screener filters (13 Nov 2026): Vivek chose minimum-only boxes for growth, market cap and margins, maximum-only for P/E, the Ideas P/E, and the ≥ ₹500 cr universe.
- Banks and lenders (13 Nov 2026): Stock Screener replaces Mcap/Sales, OPM and NPM with Price/Book, ROE, ROA, NPAs, CET1, NII rows (P/E kept). Shown only; the Ideas score is unchanged for now, to be revisited after a few weeks of data.

- Money Flow ideas (31 Dec 2026): theme in the better half for delivery flow + stock in the top 40% strength + uptrend or new uptrend + 2 of 3 accumulation signs + calm base of 20–60 sessions; Breakout (closed above today) or Getting ready (within 3%, last 10 lows hold). Stop = base low or 4 ATR, trails at 4 ATR, 90 sessions. Backtest Aug 2024–Dec 2026: 992 trades, 32% won, +0.02% average after 0.3% costs, +0.9 vs Nifty 500; random stocks −1.1%. Findings: base breakouts alone lose (−0.5 to −0.8%), high breakout volume does not help, theme delivery flow and relative strength do, stock-level accumulation alone does not. The page says "watchlist, not a proven system"; judge the track record after 30+ finished ideas.

## How to ask for changes
Give: tab name, what's wrong or wanted, and a screenshot or symbol + date. Keep changes small.
