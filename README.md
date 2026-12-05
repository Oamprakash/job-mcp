# job-search-mcp

A personal [MCP](https://modelcontextprotocol.io) server that lets your AI assistant (Claude Desktop, Claude Code, Cursor, VS Code…) search **free, public job-board APIs** in one go, and keep a watchlist of companies whose own career boards it checks too.

It runs on your computer over stdio, has **no dependencies** (plain Node 22.18+ runs the TypeScript directly), and stores its little state in `~/.job-search-mcp/`. It's for personal, non-commercial job hunting.

## Sources

| id | Source | Covers | Key |
| --- | --- | --- | --- |
| `jobsuche` | Bundesagentur für Arbeit (Jobbörse) | Germany: the federal job board, the most German listings | none (public client id) |
| `arbeitnow` | Arbeitnow | Germany / Europe, many English-speaking tech roles | none |
| `himalayas` | Himalayas | Remote, filtered by the country you can work from | none |
| `remotive` | Remotive | Remote, curated (24 h delayed) | none |
| `remoteok` | Remote OK | Remote, tech-heavy | none |
| `jobicy` | Jobicy | Remote, last ~7 days | none |
| `weworkremotely` | We Work Remotely | Remote, one of the largest boards (public RSS) | none |
| `workingnomads` | Working Nomads | Remote, curated, many dev roles | none |
| `realworkfromanywhere` | Real Work From Anywhere | Only truly location-independent remote jobs | none |
| `nodesk` | NoDesk | Hand-picked remote jobs (feed doesn't list countries) | none |
| `hn` | Hacker News "Who is hiring?" | This month's thread, startups, lots of remote | none |
| `adzuna` | Adzuna | Aggregator: DE, NL, IN, SG, GB, US… (not Malaysia) | free: `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` |
| `jooble` | Jooble | Aggregator in 60+ countries, incl. Malaysia and the UAE; one key per country site | free on request: `JOOBLE_KEYS` (e.g. `my:KEY,ae:KEY`) |
| `companies` | Your watchlist | Greenhouse, Lever, Ashby, Workable, Recruitee and Personio boards of companies you add | none |

Not included on purpose: LinkedIn, Indeed, Naukri, JobStreet, Hiredly, Bayt, GulfTalent, NaukriGulf and Glassdoor (no public API; scraping breaks their terms), government portals such as MYFutureJobs and Dubai Careers (no API), Careerjet (publisher accounts for websites only), SmartRecruiters and Jobspresso (they disallow automated access), We Work Remotely's JSON API (needs a token; its public RSS is used instead).

### Malaysia and the UAE

Their big job boards have no public API, so the server covers them three ways:

1. **Jooble** country sites (`my.jooble.org`, `ae.jooble.org`): request a free key for each and set `JOOBLE_KEYS=my:KEY1,ae:KEY2`. A search with `country: "my"` or `"ae"` (or a city such as "Kuala Lumpur" or "Dubai") uses the matching key.
2. **`watch_region_employers`** checks a built-in list of tech employers in Malaysia (`my`: Grab, Carsome, Deriv, StoreHub, Funding Societies, Setel, BigPay, Xendit, Atome…) or the UAE (`ae`: Careem, Kitopi, Tabby, Talabat, Noon, Property Finder, Dubizzle, Sarwa, Wio Bank, Huspy, Ziina…) and watches each one whose public career board has jobs in that country right now. Employers on Workday or their own portals are listed so you can check their careers pages yourself.
3. **Remote boards** keep jobs open to Malaysia or the UAE (APAC, Asia, GCC, MENA, worldwide…), and Himalayas filters by your country.

City names also set the country: "Dubai", "Abu Dhabi", "Kuala Lumpur", "Cyberjaya", "Penang", "Berlin", "Amsterdam", "Chennai"… mean you don't have to pass `country`.

Each source has terms, mostly "credit us and link back". Results carry each source's attribution and the original link; `list_sources` shows them all.

## Tools

- **`search_jobs`**: `query` (every word must match), `location`, `country` (two-letter code, e.g. `de`, `nl`, `my`), `remote_only`, `sources`, `posted_within_days` (default 30), `only_new`, `limit`. Searches all usable sources in parallel, drops remote jobs not open to your country, merges duplicates (preferring the company's own board), newest first. `only_new` hides anything shown by an earlier `only_new` search, for a daily check.
- **`get_job`**: full description of a result, by id.
- **`list_sources`**: every source, whether it's on, and its terms.
- **`watch_company`**: give a name ("N26") and it tries the public boards; or give `ats` + `token` from the careers URL (e.g. `jobs.lever.co/{token}`). Workday and custom portals have no public feed.
- **`watch_region_employers`**: `region` (`my` or `ae`), `dry_run`. Adds the built-in Malaysia or UAE employers whose public board has local jobs (see above).
- **`unwatch_company`**, **`list_watched_companies`**.

## Set up

Needs **Node.js 22.18 or newer** (`node --version`). Clone the repo somewhere, e.g. `C:\dev\job-search-mcp` or `~/dev/job-search-mcp`, then add it to your assistant.

**Claude Desktop**: Settings → Developer → Edit Config, add to `claude_desktop_config.json`, restart:

```json
{
  "mcpServers": {
    "job-search": {
      "command": "node",
      "args": ["C:\\dev\\job-search-mcp\\src\\index.ts"],
      "env": {
        "ADZUNA_APP_ID": "",
        "ADZUNA_APP_KEY": "",
        "JOOBLE_KEYS": "my:YOUR_MALAYSIA_KEY,ae:YOUR_UAE_KEY"
      }
    }
  }
}
```

Leave keys empty (or remove them) to skip those sources. On macOS/Linux use a path like `/Users/you/dev/job-search-mcp/src/index.ts`. If Claude Desktop can't find `node`, put the full path to it as `command`.

**Claude Code**: `claude mcp add job-search -- node /path/to/job-search-mcp/src/index.ts` (add `-e ADZUNA_APP_ID=…` etc. for keys).

**Cursor / VS Code**: the same `command` / `args` / `env` block in their MCP settings.

Then ask things like:

- "Find senior Android jobs in Germany posted this week."
- "Remote Kotlin roles open to Malaysia, only new ones since yesterday."
- "Watch N26, Zalando and Delivery Hero, then show their Android openings."
- "Watch the UAE tech employers, then find senior Android roles in Dubai."
- "Android lead jobs in Kuala Lumpur from the last two weeks."

### Free keys (optional)

- **Adzuna**: sign up at developer.adzuna.com → create an app → app id and key. The free key is for personal/development use (~250 calls/day); results are cached 6 h.
- **Jooble**: request a key at jooble.org/api/about, once per country site you want (Malaysia, UAE, Germany…), and list them in `JOOBLE_KEYS` as `country:key` pairs. Keys have small request limits, so results are cached 12 h. (A single key also works as `JOOBLE_API_KEY` + `JOOBLE_HOST`, e.g. `my.jooble.org`.)

### Settings

| Variable | Default | |
| --- | --- | --- |
| `JOB_MCP_DIR` | `~/.job-search-mcp` | where the watchlist (`companies.json`) and `seen.json` live |
| `DISABLED_SOURCES` | none | comma-separated source ids to skip, e.g. `hn,remoteok` |

## Develop

```bash
npm test            # node --test, no network: fixtures in each source's real response shape
npm run typecheck   # needs typescript and @types/node installed globally or locally
```

Responses are cached in memory (30 min to 12 h depending on the source) so repeated questions don't hammer free APIs. A source that fails or times out (15 s) is reported in the results and the rest still come back.
