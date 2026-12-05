// The MCP tools: search every source at once, read a job in full, see the sources, and manage the watchlist.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ATS, BOARD_URLS, dataDir, fetchBoard, tokenGuesses, validToken, Watchlist, type Ats } from "./companies.ts";
import { matchesText, withinDays, Http, type Job, type Query, type Source } from "./core.ts";
import { countryForPlace, inCountry, knownCountries, openTo } from "./geo.ts";
import { bool, int, str, strList, ToolError, type Tool } from "./mcp.ts";
import { REGION_PRESETS } from "./presets.ts";
import { SOURCES } from "./sources.ts";

export const COMPANIES = "companies";

export interface Deps {
  http: Http;
  sources: Source[];
  watchlist: Watchlist;
  /** Where "seen" job ids are kept for only_new. */
  dir: string;
  now?: () => number;
}

export function defaultDeps(): Deps {
  const dir = dataDir();
  return { http: new Http(), sources: SOURCES, watchlist: new Watchlist(dir), dir };
}

const disabled = () => new Set((process.env.DISABLED_SOURCES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));

export function tools(deps: Deps): Tool[] {
  const recent = new Map<string, Job>(); // jobs from recent searches, for get_job
  const remember = (jobs: Job[]) => {
    for (const j of jobs) recent.set(j.id, j);
    while (recent.size > 3000) recent.delete(recent.keys().next().value!);
  };
  const usable = () => deps.sources.filter((s) => !disabled().has(s.id) && s.unavailable() === null);
  const sourceIds = () => [...deps.sources.map((s) => s.id), COMPANIES];

  return [
    {
      name: "search_jobs",
      title: "Search jobs everywhere",
      description:
        "Search all free public job sources at once and get one deduplicated list, newest first: Germany's federal job " +
        "board, Arbeitnow (Europe), remote boards (Himalayas, Remotive, Remote OK, Jobicy, We Work Remotely, Working Nomads, Real Work From Anywhere, NoDesk), the Hacker News hiring thread, " +
        "Adzuna when its key is set, and the career boards of companies on the user's watchlist. Each result has " +
        "an id for get_job, the link to apply, and its source. Use only_new for a daily check that shows only jobs not seen before.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Role or keywords, e.g. 'android' or 'senior android kotlin'. Every word must match." },
          location: { type: "string", description: "City or region, e.g. 'Berlin', 'Amsterdam', 'Kuala Lumpur', 'Dubai'. Known cities also set the country." },
          country: { type: "string", description: `Two-letter country code, e.g. de, nl, my, in. Remote jobs are kept only if open to it. Known: ${knownCountries().join(", ")}` },
          remote_only: { type: "boolean", description: "Only remote jobs" },
          sources: { type: "array", items: { type: "string", enum: sourceIds() }, description: "Limit to these sources (default: all that are available)" },
          posted_within_days: { type: "integer", minimum: 1, maximum: 90, description: "Only jobs posted in the last N days (default 30)" },
          only_new: { type: "boolean", description: "Hide jobs returned by earlier only_new searches (for daily checks)" },
          limit: { type: "integer", minimum: 1, maximum: 100, description: "Max results (default 30)" },
        },
        required: ["query"],
        additionalProperties: false,
      },
      readOnly: true,
      async handler(args) {
        const text = str(args.query, 100);
        if (!text) throw new ToolError("Give a query, e.g. 'android'.");
        const location = str(args.location, 80);
        const given = str(args.country, 2)?.toLowerCase();
        if (given && !/^[a-z]{2}$/.test(given)) throw new ToolError("country must be a two-letter code such as de, nl, my or ae.");
        const inferred = given ? undefined : countryForPlace(location);
        const country = given ?? inferred;
        const q: Query = { text, location, country, remoteOnly: bool(args.remote_only) ?? false, maxAgeDays: int(args.posted_within_days, 1, 90) ?? 30 };
        const limit = int(args.limit, 1, 100) ?? 30;
        const wanted = strList(args.sources)?.map((s) => s.toLowerCase());
        const unknown = wanted?.filter((s) => !sourceIds().includes(s)) ?? [];
        if (unknown.length) throw new ToolError(`Unknown source(s): ${unknown.join(", ")}. Known: ${sourceIds().join(", ")}`);

        const picked = usable().filter((s) => !wanted || wanted.includes(s.id));
        const skipped = deps.sources.filter((s) => wanted?.includes(s.id) && !picked.includes(s)).map((s) => `${s.id} (${s.unavailable() ?? "disabled"})`);
        const runs: Array<Promise<{ id: string; jobs: Job[] }>> = picked.map((s) => s.search(q, deps.http).then((jobs) => ({ id: s.id, jobs })));
        if (!wanted || wanted.includes(COMPANIES)) runs.push(searchCompanies(deps, q).then((jobs) => ({ id: COMPANIES, jobs })));
        const settled = await Promise.allSettled(runs);

        const counts: string[] = [];
        const failures: string[] = [];
        let all: Job[] = [];
        settled.forEach((r, i) => {
          const id = i < picked.length ? picked[i].id : COMPANIES;
          if (r.status === "fulfilled") {
            const fresh = r.value.jobs.filter((j) => withinDays(j.postedAt, q.maxAgeDays, deps.now?.()));
            counts.push(`${id} ${fresh.length}`);
            all.push(...fresh);
          } else {
            failures.push(`${id}: ${(r.reason as Error)?.message ?? r.reason}`);
          }
        });

        all = dedupe(all).sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? ""));
        if (bool(args.only_new)) {
          const seen = await loadSeen(deps.dir);
          all = all.filter((j) => !seen.has(j.id));
          await saveSeen(deps.dir, seen, all.map((j) => j.id));
        }
        remember(all);
        const shown = all.slice(0, limit);

        const header = [
          `${all.length} job(s)${all.length > shown.length ? `, showing the newest ${shown.length}` : ""} for "${text}"` +
            [q.location && ` in ${q.location}`, q.country && ` (${q.country}${inferred ? `, from "${q.location}"` : ""})`, q.remoteOnly && ", remote only"].filter(Boolean).join("") + ".",
          `By source: ${counts.join(", ") || "none"}.`,
          failures.length ? `Failed: ${failures.join("; ")}.` : "",
          skipped.length ? `Not used: ${skipped.join(", ")}.` : "",
        ].filter(Boolean).join("\n");
        if (!shown.length) return { text: `${header}\nTry fewer words, a wider location, a longer posted_within_days, or other sources.` };
        const credits = [...new Set(shown.map((j) => j.attribution).filter(Boolean))];
        return {
          text: `${header}\n\n${shown.map(summary).join("\n\n")}` +
            (credits.length ? `\n\nSources ask for credit when these are shared:\n${credits.map((c) => `- ${c}`).join("\n")}` : ""),
        };
      },
    },

    {
      name: "get_job",
      title: "Get a job's full description",
      description: "The full description of a job from a recent search_jobs result, by its id.",
      inputSchema: { type: "object", properties: { id: { type: "string", description: "Job id from search_jobs" } }, required: ["id"], additionalProperties: false },
      readOnly: true,
      async handler(args) {
        const id = str(args.id, 400);
        const j = id ? recent.get(id) : undefined;
        if (!j) throw new ToolError("That id isn't from a recent search. Run search_jobs again, then use an id from its results.");
        return {
          text: [
            `${j.title} — ${j.company}`,
            `Location: ${j.location || "not given"}${j.remote ? " (remote)" : ""}`,
            j.postedAt && `Posted: ${j.postedAt.slice(0, 10)}`,
            j.salary && `Salary: ${j.salary}`,
            j.tags?.length ? `Tags: ${j.tags.join(", ")}` : undefined,
            `Apply / details: ${j.url}`,
            `Source: ${j.source}${j.attribution ? ` (${j.attribution})` : ""}`,
            "",
            j.description.slice(0, 20_000) || "No description from this source; open the link.",
          ].filter((l): l is string => typeof l === "string").join("\n"),
        };
      },
    },

    {
      name: "list_sources",
      title: "List job sources",
      description: "Every job source this server can search: what it covers, whether it's usable now (some need a free key), and its terms.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      readOnly: true,
      async handler() {
        const off = disabled();
        const watched = await deps.watchlist.list();
        const lines = deps.sources.map((s) => {
          const why = off.has(s.id) ? "disabled in DISABLED_SOURCES" : s.unavailable();
          return `${s.id} — ${s.name}: ${why ? `OFF (${why})` : "on"}\n  Covers: ${s.coverage}\n  Terms: ${s.terms}`;
        });
        lines.push(
          `${COMPANIES} — Your watched companies: ${watched.length} on the watchlist\n  Covers: the public career boards of companies you add with watch_company (${ATS.join(", ")})\n  Terms: public feeds companies publish for their own careers pages.`,
        );
        return { text: lines.join("\n\n") };
      },
    },

    {
      name: "watch_company",
      title: "Watch a company's career board",
      description:
        "Add a company to the watchlist so search_jobs also checks its own career board. Give just the name and it tries " +
        `the public boards (${ATS.join(", ")}); or give ats and token from its careers URL (e.g. jobs.lever.co/{token}). ` +
        "Companies on Workday, SuccessFactors or their own portals have no public feed and can't be watched.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Company name, e.g. 'N26'" },
          ats: { type: "string", enum: [...ATS], description: "The board system, if known" },
          token: { type: "string", description: "The board id from the careers URL, if known" },
        },
        required: ["name"],
        additionalProperties: false,
      },
      readOnly: false,
      async handler(args) {
        const name = str(args.name, 80);
        if (!name) throw new ToolError("Give the company name.");
        const ats = str(args.ats, 20)?.toLowerCase() as Ats | undefined;
        const token = str(args.token, 80);
        if (ats && !ATS.includes(ats)) throw new ToolError(`ats must be one of ${ATS.join(", ")}.`);
        if (token && !validToken(token)) throw new ToolError("That token doesn't look like a board id (letters, digits, - _ . only).");

        let found: Array<{ ats: Ats; token: string; jobs: number }>;
        if (ats && token) {
          const jobs = await fetchBoard(deps.http, { ats, token, name }).catch((e) => {
            throw new ToolError(`Couldn't read ${BOARD_URLS[ats].replaceAll("{token}", token)}: ${(e as Error).message}`);
          });
          found = [{ ats, token, jobs: jobs.length }];
        } else {
          found = await findBoards(deps.http, name, ats ? [ats] : [...ATS], token ? [token] : tokenGuesses(name));
          if (!found.length) {
            return { text: `No public board found for "${name}" (tried ${tokenGuesses(name).join(", ")} on ${(ats ? [ats] : ATS).join(", ")}). Open the company's careers page: if a job link goes to one of ${Object.values(BOARD_URLS).join(", ")}, call watch_company again with that ats and token. Workday or custom portals can't be watched.`, isError: true };
          }
          const withJobs = found.filter((f) => f.jobs > 0);
          if (found.length > 1 && withJobs.length !== 1) {
            return { text: `Several boards might be "${name}":\n${found.map((f) => `- ats=${f.ats} token=${f.token} (${f.jobs} open jobs)`).join("\n")}\nCall watch_company again with the right ats and token.` };
          }
          found = withJobs.length === 1 ? withJobs : found;
        }
        const pick = found[0];
        const added = await deps.watchlist.add({ ats: pick.ats, token: pick.token, name, addedAt: new Date().toISOString() });
        return { text: `${added ? "Watching" : "Already watching"} ${name} (${pick.ats}: ${BOARD_URLS[pick.ats].replaceAll("{token}", pick.token)}), ${pick.jobs} open job(s). search_jobs now checks it.` };
      },
    },

    {
      name: "unwatch_company",
      title: "Stop watching a company",
      description: "Remove a company from the watchlist, by name or board token.",
      inputSchema: { type: "object", properties: { name: { type: "string", description: "Company name or board token" } }, required: ["name"], additionalProperties: false },
      readOnly: false,
      async handler(args) {
        const n = str(args.name, 80)?.toLowerCase();
        if (!n) throw new ToolError("Give the company name or token.");
        const removed = await deps.watchlist.remove((c) => c.name.toLowerCase() === n || c.token.toLowerCase() === n);
        return removed.length
          ? { text: `Stopped watching ${removed.map((c) => `${c.name} (${c.ats})`).join(", ")}.` }
          : { text: `"${n}" isn't on the watchlist.`, isError: true };
      },
    },

    {
      name: "list_watched_companies",
      title: "List watched companies",
      description: "The companies on the watchlist, with their career boards.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      readOnly: true,
      async handler() {
        const all = await deps.watchlist.list();
        if (!all.length) return { text: "The watchlist is empty. Add companies with watch_company." };
        return { text: `${all.length} watched:\n${all.map((c) => `- ${c.name}: ${c.ats}, ${BOARD_URLS[c.ats].replaceAll("{token}", c.token)}`).join("\n")}` };
      },
    },

    {
      name: "watch_region_employers",
      title: "Watch tech employers in Malaysia or the UAE",
      description:
        "Check a built-in list of tech employers with offices in Malaysia (my) or the UAE (ae) and add to the watchlist " +
        "each one whose public career board currently has jobs in that country. Their main job boards (JobStreet, Hiredly, " +
        "Bayt, GulfTalent, government portals) have no public API, so this is how their employers get into search_jobs. " +
        "Takes a minute or two. Use dry_run to see what would be added.",
      inputSchema: {
        type: "object",
        properties: {
          region: { type: "string", enum: Object.keys(REGION_PRESETS), description: "my = Malaysia, ae = United Arab Emirates" },
          dry_run: { type: "boolean", description: "Only report, don't change the watchlist" },
        },
        required: ["region"],
        additionalProperties: false,
      },
      readOnly: false,
      async handler(args) {
        const region = str(args.region, 2)?.toLowerCase();
        const preset = region ? REGION_PRESETS[region] : undefined;
        if (!region || !preset) throw new ToolError(`region must be one of ${Object.keys(REGION_PRESETS).join(", ")}.`);
        const dry = bool(args.dry_run) ?? false;
        const watched = await deps.watchlist.list();
        const added: string[] = [];
        const already: string[] = [];
        const elsewhere: string[] = [];
        const none: string[] = [];
        const names = preset.companies;
        for (let i = 0; i < names.length; i += 2) {
          await Promise.all(names.slice(i, i + 2).map(async (name) => {
            const boards = await findBoardsWithJobs(deps.http, name, [...ATS], tokenGuesses(name, true));
            const local = boards
              .map((b) => ({ ...b, here: b.list.filter((j) => inCountry(j.location, region)).length }))
              .filter((b) => b.here > 0)
              .sort((a, b) => b.here - a.here)[0];
            if (!local) {
              (boards.some((b) => b.jobs > 0) ? elsewhere : none).push(name);
              return;
            }
            const line = `${name} (${local.ats}: ${BOARD_URLS[local.ats].replaceAll("{token}", local.token)}): ${local.here} job(s) in ${preset.label}`;
            if (watched.some((c) => c.ats === local.ats && c.token.toLowerCase() === local.token.toLowerCase())) {
              already.push(line);
            } else {
              if (!dry) await deps.watchlist.add({ ats: local.ats, token: local.token, name, addedAt: new Date().toISOString() });
              added.push(line);
            }
          }));
        }
        return {
          text: [
            `${preset.label}: checked ${names.length} employers.`,
            added.length ? `${dry ? "Would add" : "Now watching"} ${added.length}:\n${added.map((l) => `- ${l}`).join("\n")}` : "",
            already.length ? `Already watching:\n${already.map((l) => `- ${l}`).join("\n")}` : "",
            elsewhere.length ? `Public board, but no jobs in ${preset.label} right now: ${elsewhere.join(", ")}.` : "",
            none.length ? `No public board found (Workday, SuccessFactors or own portal; check their careers page): ${none.join(", ")}.` : "",
            "Add others with watch_company.",
          ].filter(Boolean).join("\n\n"),
        };
      },
    },
  ];
}

/** Watched companies' boards, filtered to the query. A failing board is skipped, not fatal. */
async function searchCompanies(deps: Deps, q: Query): Promise<Job[]> {
  const companies = (await deps.watchlist.list()).slice(0, 100);
  const out: Job[] = [];
  for (let i = 0; i < companies.length; i += 6) {
    const batch = await Promise.allSettled(companies.slice(i, i + 6).map((c) => fetchBoard(deps.http, c)));
    for (const r of batch) if (r.status === "fulfilled") out.push(...r.value);
  }
  return out.filter((j) => {
    if (!matchesText(j.title, q.text)) return false;
    if (q.remoteOnly && !j.remote) return false;
    if (q.location && !matchesText(j.location, q.location) && !(j.remote && openTo(j.location, q.country))) return false;
    return true;
  });
}

async function findBoards(http: Http, name: string, systems: Ats[], tokens: string[]) {
  return (await findBoardsWithJobs(http, name, systems, tokens)).map(({ list, ...b }) => b);
}

async function findBoardsWithJobs(http: Http, name: string, systems: Ats[], tokens: string[]) {
  const tries = systems.flatMap((ats) => tokens.map((token) => ({ ats, token })));
  const results = await Promise.allSettled(tries.map((t) => fetchBoard(http, { ...t, name }).then((list) => ({ ...t, jobs: list.length, list }))));
  // A board that answers with zero jobs may still be the company (nothing open right now); keep it.
  return results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
}

/** Same job on several sources: keep the one from the company's own board or with the longest description. */
export function dedupe(jobs: Job[]): Job[] {
  const rank = (j: Job) => (ATS.includes(j.source as Ats) ? 2 : 0) + Math.min(j.description.length, 4000) / 4000;
  const best = new Map<string, Job>();
  for (const j of jobs) {
    const key = `${norm(j.title)}|${norm(j.company)}`;
    const prev = best.get(key);
    if (!prev || rank(j) > rank(prev)) best.set(key, j);
  }
  return [...best.values()];
}

const norm = (s: string) => s.toLowerCase().replace(/\b(gmbh|inc|ltd|llc|bv|ag|se|m\/w\/d|w\/m\/d|m\/f\/d|f\/m\/d)\b/g, "").replace(/[^a-z0-9]+/g, "");

function summary(j: Job): string {
  const meta = [j.location || (j.remote ? "Remote" : ""), j.postedAt?.slice(0, 10), j.salary].filter(Boolean).join(" · ");
  const snippet = j.description.replace(/\s+/g, " ").slice(0, 220);
  return `[${j.source}] ${j.title} — ${j.company}${meta ? ` · ${meta}` : ""}\n  id: ${j.id}\n  ${j.url}${snippet ? `\n  ${snippet}${j.description.length > 220 ? "…" : ""}` : ""}`;
}

async function loadSeen(dir: string): Promise<Set<string>> {
  try {
    return new Set(JSON.parse(await readFile(join(dir, "seen.json"), "utf8")));
  } catch {
    return new Set();
  }
}

async function saveSeen(dir: string, seen: Set<string>, add: string[]) {
  const all = [...seen, ...add];
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "seen.json"), JSON.stringify(all.slice(-20_000)));
}
