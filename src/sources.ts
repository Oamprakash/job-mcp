// Public job sources. Each normalizes its results to Job; parse functions are exported for the tests.

import { asArray, clean, decodeEntities, htmlToText, matchesText, salaryText, toIso, type Http, type Job, type Query, type Source } from "./core.ts";
import { countryName, inCountry, openTo } from "./geo.ts";

const enc = encodeURIComponent;
const tagList = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string").map(clean).filter(Boolean) : undefined);
/** "Remote (Europe, APAC)" → "Europe, APAC". */
const remoteArea = (j: Job) => j.location.replace(/^Remote \(|\)$/g, "");
const firstWord = (q: string) => q.trim().split(/\s+/)[0]?.toLowerCase() ?? "";

// ---------------------------------------------------------------------------------------------------------------
// Arbeitnow: Germany/Europe, mostly English-language tech jobs from company ATSs. No key, no search parameter, so
// we read the newest pages and filter here.

export function parseArbeitnow(body: any): Job[] {
  return asArray(body?.data).flatMap((j): Job[] => {
    if (!j?.slug || !j?.title || !j?.url) return [];
    return [{
      id: `arbeitnow:${j.slug}`,
      source: "arbeitnow",
      title: clean(j.title),
      company: clean(j.company_name) || "Unknown",
      location: clean(j.location) || (j.remote ? "Remote" : ""),
      remote: j.remote === true,
      url: j.url,
      postedAt: toIso(j.created_at),
      description: htmlToText(j.description),
      attribution: "Via Arbeitnow (arbeitnow.com); please credit and link back.",
      tags: tagList(j.tags),
    }];
  });
}

const arbeitnow: Source = {
  id: "arbeitnow",
  name: "Arbeitnow",
  coverage: "Germany and Europe (many English-speaking tech jobs, visa-friendly employers), plus remote",
  terms: "Free, no key. Asks for a credit and link back to Arbeitnow.",
  unavailable: () => null,
  async search(q, http) {
    const pages = await Promise.all([1, 2, 3].map((p) =>
      http.json(`https://www.arbeitnow.com/api/job-board-api?page=${p}`, { ttlMinutes: 60 }).then(parseArbeitnow).catch(() => [] as Job[])));
    return pages.flat().filter((j) => {
      const hay = `${j.title} ${(j.tags ?? []).join(" ")} ${j.company}`;
      if (!matchesText(hay, q.text)) return false;
      if (q.remoteOnly && !j.remote) return false;
      if (q.location && !j.remote && !matchesText(j.location, q.location)) return false;
      if (q.country && q.country !== "de" && !j.remote && !inCountry(j.location, q.country)) return false;
      return true;
    });
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Bundesagentur für Arbeit (Jobsuche): Germany's federal job board, the largest German source. Public client id.

export function parseJobsuche(body: any): Job[] {
  return asArray(body?.stellenangebote).flatMap((s): Job[] => {
    if (!s?.refnr || !(s.titel || s.beruf)) return [];
    const place = s.arbeitsort ?? {};
    return [{
      id: `jobsuche:${s.refnr}`,
      source: "jobsuche",
      title: clean(s.titel || s.beruf),
      company: clean(s.arbeitgeber) || "Unknown",
      location: [place.ort, place.region, place.land].map(clean).filter(Boolean).join(", "),
      remote: false,
      url: typeof s.externeUrl === "string" && s.externeUrl.startsWith("http")
        ? s.externeUrl
        : `https://www.arbeitsagentur.de/jobsuche/jobdetail/${enc(s.refnr)}`,
      postedAt: toIso(s.aktuelleVeroeffentlichungsdatum ?? s.modifikationsTimestamp),
      description: s.beruf && s.beruf !== s.titel ? `Occupation: ${clean(s.beruf)}. Open the link for the full posting.` : "Open the link for the full posting.",
      attribution: "Bundesagentur für Arbeit (arbeitsagentur.de) Jobbörse.",
    }];
  });
}

const jobsuche: Source = {
  id: "jobsuche",
  name: "Bundesagentur für Arbeit (Jobbörse)",
  coverage: "Germany only: the federal job board, by far the most German listings (many in German)",
  terms: "Public API used by the Jobbörse apps (client id jobboerse-jobsuche); unofficial, documented by bundesAPI. Be gentle.",
  unavailable: () => null,
  async search(q, http) {
    if (q.country && q.country !== "de") return [];
    const params = new URLSearchParams({ was: q.text, angebotsart: "1", size: "50", page: "1", veroeffentlichtseit: String(Math.min(q.maxAgeDays, 100)) });
    if (q.location) {
      params.set("wo", q.location);
      params.set("umkreis", "50");
    }
    if (q.remoteOnly) params.set("arbeitszeit", "ho");
    const body = await http.json(`https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v4/jobs?${params}`, {
      ttlMinutes: 60,
      init: { headers: { "X-API-Key": "jobboerse-jobsuche" } },
    });
    return parseJobsuche(body).map((j) => (q.remoteOnly ? { ...j, remote: true, location: `${j.location} (home office possible)` } : j));
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Remote-only boards.

export function parseRemotive(body: any): Job[] {
  return asArray(body?.jobs).flatMap((j): Job[] => {
    if (!j?.id || !j?.title || !j?.url) return [];
    return [{
      id: `remotive:${j.id}`,
      source: "remotive",
      title: clean(j.title),
      company: clean(j.company_name) || "Unknown",
      location: `Remote (${clean(j.candidate_required_location) || "worldwide"})`,
      remote: true,
      url: j.url,
      postedAt: toIso(j.publication_date),
      salary: clean(j.salary) || undefined,
      description: htmlToText(j.description),
      attribution: "Via Remotive (remotive.com); link to the Remotive job page and credit Remotive. Jobs appear 24h late.",
    }];
  });
}

const remotive: Source = {
  id: "remotive",
  name: "Remotive",
  coverage: "Remote jobs worldwide (curated, smaller volume)",
  terms: "Free, no key. Credit Remotive and link to the job on Remotive; no republishing to other job sites; listings are delayed 24h.",
  unavailable: () => null,
  async search(q, http) {
    const body = await http.json(`https://remotive.com/api/remote-jobs?search=${enc(q.text)}&limit=50`, { ttlMinutes: 120 });
    return parseRemotive(body).filter((j) => openTo(remoteArea(j), q.country));
  },
};

export function parseRemoteOk(body: any): Job[] {
  // The first element is metadata and the API's terms, not a job.
  return asArray(body).slice(1).flatMap((j): Job[] => {
    if (!j?.id || !j?.position || !j?.url) return [];
    return [{
      id: `remoteok:${j.id}`,
      source: "remoteok",
      title: clean(j.position),
      company: clean(j.company) || "Unknown",
      location: `Remote (${clean(j.location) || "worldwide"})`,
      remote: true,
      url: j.url,
      postedAt: toIso(j.date ?? j.epoch),
      salary: salaryText(j.salary_min, j.salary_max, "USD"),
      description: htmlToText(j.description),
      attribution: "Via Remote OK (remoteok.com); link back to the Remote OK job page and mention Remote OK.",
      tags: tagList(j.tags),
    }];
  });
}

const remoteok: Source = {
  id: "remoteok",
  name: "Remote OK",
  coverage: "Remote jobs worldwide, many in tech (newest ~100 per tag)",
  terms: "Free, no key. Link back to the job on Remote OK and mention Remote OK; don't use their logo.",
  unavailable: () => null,
  async search(q, http) {
    const tag = firstWord(q.text);
    const body = await http.json(`https://remoteok.com/api${tag ? `?tag=${enc(tag)}` : ""}`, { ttlMinutes: 120 });
    return parseRemoteOk(body)
      .filter((j) => matchesText(`${j.title} ${(j.tags ?? []).join(" ")}`, q.text) && openTo(remoteArea(j), q.country));
  },
};

export function parseJobicy(body: any): Job[] {
  return asArray(body?.jobs).flatMap((j): Job[] => {
    if (!j?.id || !j?.jobTitle || !j?.url) return [];
    return [{
      id: `jobicy:${j.id}`,
      source: "jobicy",
      title: decodeTitle(j.jobTitle),
      company: clean(j.companyName) || "Unknown",
      location: `Remote (${clean(j.jobGeo) || "worldwide"})`,
      remote: true,
      url: j.url,
      postedAt: toIso(j.pubDate),
      salary: salaryText(j.annualSalaryMin, j.annualSalaryMax, clean(j.salaryCurrency)),
      description: htmlToText(j.jobDescription || j.jobExcerpt),
      attribution: "Via Jobicy (jobicy.com); credit Jobicy with a link and send applicants to the original job URL.",
    }];
  });
}

const decodeTitle = (t: unknown) => htmlToText(clean(t));

const jobicy: Source = {
  id: "jobicy",
  name: "Jobicy",
  coverage: "Remote jobs worldwide (last ~7 days, all categories)",
  terms: "Free, no key. Credit Jobicy with a direct link; send applicants to the original job URL.",
  unavailable: () => null,
  async search(q, http) {
    const tag = q.text.slice(0, 50);
    const url = `https://jobicy.com/api/v2/remote-jobs?count=50${tag.length >= 3 ? `&tag=${enc(tag)}` : ""}`;
    const body = await http.json(url, { ttlMinutes: 120 });
    return parseJobicy(body).filter((j) => openTo(remoteArea(j), q.country));
  },
};

export function parseHimalayas(body: any, now = Date.now()): Job[] {
  return asArray(body?.jobs).flatMap((j): Job[] => {
    const url = typeof j?.applicationLink === "string" && j.applicationLink.startsWith("https://") ? j.applicationLink : undefined;
    if (!url || !j?.title) return [];
    if (typeof j.expiryDate === "number" && j.expiryDate < now) return [];
    const places = asArray(j.locationRestrictions).map((p) => clean(p?.name)).filter(Boolean);
    return [{
      id: `himalayas:${clean(j.guid) || url}`,
      source: "himalayas",
      title: clean(j.title),
      company: clean(j.companyName) || "Unknown",
      location: `Remote (${places.length ? places.slice(0, 5).join(", ") + (places.length > 5 ? ` +${places.length - 5}` : "") : "worldwide"})`,
      remote: true,
      url,
      postedAt: toIso(j.pubDate),
      salary: salaryText(j.minSalary, j.maxSalary, clean(j.currency)),
      description: htmlToText(j.description || j.excerpt),
      attribution: "Remote job via Himalayas (himalayas.app); link to the listing on Himalayas.",
    }];
  });
}

const himalayas: Source = {
  id: "himalayas",
  name: "Himalayas",
  coverage: "Remote jobs worldwide, filterable by the country you can work from",
  terms: "Free, no key. Link to the listing on Himalayas and credit it; their site terms limit commercial reuse.",
  unavailable: () => null,
  async search(q, http) {
    const params = new URLSearchParams({ q: q.text, sort: "recent", page: "1" });
    if (q.country) params.set("country", q.country.toUpperCase());
    return parseHimalayas(await http.json(`https://himalayas.app/jobs/api/search?${params}`, { ttlMinutes: 120 }));
  },
};

// ---------------------------------------------------------------------------------------------------------------
// More remote boards with public feeds: We Work Remotely (RSS), Working Nomads (JSON), Real Work From Anywhere (RSS),
// NoDesk (RSS).

export interface RssItem {
  title: string;
  link: string;
  guid: string;
  pubDate?: string;
  description: string;
  region?: string;
  category?: string;
  author?: string;
}

/** The few RSS tags job feeds use, without an XML library. */
export function parseRss(xml: string): RssItem[] {
  const tag = (block: string, t: string) => {
    const m = block.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`));
    if (!m) return "";
    const raw = m[1].trim();
    const cdata = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
    return cdata ? cdata[1].trim() : decodeEntities(raw).trim();
  };
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)].flatMap(([, b]): RssItem[] => {
    const link = tag(b, "link") || tag(b, "guid");
    const title = tag(b, "title");
    if (!title || !/^https?:\/\//.test(link)) return [];
    return [{
      title: htmlToText(title), link, guid: tag(b, "guid") || link, pubDate: tag(b, "pubDate") || undefined,
      description: tag(b, "description"), region: tag(b, "region") || undefined,
      category: tag(b, "category") || undefined, author: tag(b, "author") || undefined,
    }];
  });
}

/** "Senior Android Engineer at Acme" → role and company (the last " at "). */
export function splitAt(title: string): { role: string; company: string } {
  const i = title.lastIndexOf(" at ");
  return i > 0 ? { role: title.slice(0, i).trim(), company: title.slice(i + 4).trim() } : { role: title, company: "" };
}

const slugOf = (url: string) => url.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() || url;

export function parseWeWorkRemotely(xml: string): Job[] {
  return parseRss(xml).map((it) => {
    // Titles read "Company: Role".
    const i = it.title.indexOf(": ");
    const [company, title] = i > 0 ? [it.title.slice(0, i), it.title.slice(i + 2)] : ["Unknown", it.title];
    return {
      id: `weworkremotely:${slugOf(it.link)}`,
      source: "weworkremotely",
      title: title.trim(),
      company: company.trim() || "Unknown",
      location: `Remote (${it.region || "worldwide"})`,
      remote: true,
      url: it.link,
      postedAt: toIso(it.pubDate),
      description: htmlToText(it.description),
      tags: it.category ? [it.category] : undefined,
      attribution: "Via We Work Remotely (weworkremotely.com); link back to We Work Remotely.",
    };
  });
}

const weworkremotely: Source = {
  id: "weworkremotely",
  name: "We Work Remotely",
  coverage: "Remote jobs worldwide, one of the largest remote boards (newest listings across all categories)",
  terms: "Public RSS feed, no key. Anyone can use it; attribute links back to We Work Remotely.",
  unavailable: () => null,
  async search(q, http) {
    const xml = await http.text("https://weworkremotely.com/remote-jobs.rss", { ttlMinutes: 120 });
    return parseWeWorkRemotely(xml).filter((j) => matchesText(`${j.title} ${(j.tags ?? []).join(" ")}`, q.text) && openTo(remoteArea(j), q.country));
  },
};

export function parseWorkingNomads(body: any): Job[] {
  return asArray(body).flatMap((j): Job[] => {
    if (!j?.url || !j?.title) return [];
    const id = String(j.url).match(/\/job\/go\/(\d+)/)?.[1] ?? slugOf(String(j.url));
    return [{
      id: `workingnomads:${id}`,
      source: "workingnomads",
      title: clean(j.title),
      company: clean(j.company_name) || "Unknown",
      location: `Remote (${clean(j.location) || "worldwide"})`,
      remote: true,
      url: j.url,
      postedAt: toIso(j.pub_date),
      description: htmlToText(j.description),
      tags: typeof j.tags === "string" ? j.tags.split(",").map(clean).filter(Boolean) : undefined,
      attribution: "Via Working Nomads (workingnomads.com).",
    }];
  });
}

const workingnomads: Source = {
  id: "workingnomads",
  name: "Working Nomads",
  coverage: "Remote jobs worldwide, curated; many in development",
  terms: "Public JSON feed of current jobs, no key. Credit Working Nomads and link to the job.",
  unavailable: () => null,
  async search(q, http) {
    const body = await http.json("https://www.workingnomads.com/api/exposed_jobs/", { ttlMinutes: 120 });
    return parseWorkingNomads(body).filter((j) => matchesText(`${j.title} ${(j.tags ?? []).join(" ")}`, q.text) && openTo(remoteArea(j), q.country));
  },
};

export function parseRealWorkFromAnywhere(xml: string): Job[] {
  return parseRss(xml).map((it) => {
    const { role, company } = splitAt(it.title);
    return {
      id: `realworkfromanywhere:${slugOf(it.link)}`,
      source: "realworkfromanywhere",
      title: role.replace(/\s*\(remote\)\s*$/i, ""),
      company: it.author || company || "Unknown",
      location: "Remote (anywhere)",
      remote: true,
      url: it.link,
      postedAt: toIso(it.pubDate),
      description: htmlToText(it.description),
      attribution: "Via Real Work From Anywhere (realworkfromanywhere.com).",
    };
  });
}

const realworkfromanywhere: Source = {
  id: "realworkfromanywhere",
  name: "Real Work From Anywhere",
  coverage: "Only fully location-independent remote jobs (no 'US only'), so all are open from India, Malaysia, the UAE…",
  terms: "Public RSS feed, no key. Credit Real Work From Anywhere and link to the job.",
  unavailable: () => null,
  async search(q, http) {
    const xml = await http.text("https://www.realworkfromanywhere.com/rss.xml", { ttlMinutes: 180 });
    return parseRealWorkFromAnywhere(xml).filter((j) => matchesText(j.title, q.text));
  },
};

export function parseNoDesk(xml: string): Job[] {
  return parseRss(xml).map((it) => {
    const { role, company } = splitAt(it.title);
    return {
      id: `nodesk:${slugOf(it.link)}`,
      source: "nodesk",
      title: role,
      company: company || "Unknown",
      location: "Remote",
      remote: true,
      url: it.link,
      postedAt: toIso(it.pubDate),
      description: htmlToText(it.description) + " (NoDesk's feed has a summary; open the link for where it's open to.)",
      attribution: "Via NoDesk (nodesk.co).",
    };
  });
}

const nodesk: Source = {
  id: "nodesk",
  name: "NoDesk",
  coverage: "Hand-picked remote jobs at remote-first companies (the feed doesn't say which countries; check each job)",
  terms: "Public RSS feed, no key, free. Credit NoDesk and link to the job.",
  unavailable: () => null,
  async search(q, http) {
    const xml = await http.text("https://nodesk.co/remote-jobs/index.xml", { ttlMinutes: 180 });
    return parseNoDesk(xml).filter((j) => matchesText(j.title, q.text));
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Hacker News "Who is hiring?" (monthly thread), via the public Algolia HN Search API.

export function parseHnComments(body: any, storyId: string): Job[] {
  return asArray(body?.hits).flatMap((h): Job[] => {
    if (!h?.objectID || !h?.comment_text) return [];
    if (h.parent_id !== undefined && String(h.parent_id) !== storyId) return []; // replies, not postings
    const text = htmlToText(h.comment_text);
    const firstLine = text.split("\n")[0].slice(0, 200);
    const parts = firstLine.split("|").map((p) => p.trim()).filter(Boolean);
    const where = parts.find((p) => /remote|onsite|on-site|hybrid|\b[A-Z][a-z]+,? [A-Z]{2}\b/i.test(p)) ?? "";
    return [{
      id: `hn:${h.objectID}`,
      source: "hn",
      title: parts.length > 1 ? parts.slice(1, 3).join(" | ") : firstLine,
      company: parts[0] ?? "Unknown",
      location: where,
      remote: /remote/i.test(firstLine),
      url: `https://news.ycombinator.com/item?id=${h.objectID}`,
      postedAt: toIso(h.created_at),
      description: text,
      attribution: "Hacker News 'Who is hiring?' thread (news.ycombinator.com).",
    }];
  });
}

const hn: Source = {
  id: "hn",
  name: "Hacker News: Who is hiring?",
  coverage: "This month's HN hiring thread: startups worldwide, many remote; postings written by founders/engineers",
  terms: "Public Algolia HN Search API, no key.",
  unavailable: () => null,
  async search(q, http) {
    const stories: any = await http.json("https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&query=who%20is%20hiring&hitsPerPage=5", { ttlMinutes: 360 });
    const story = asArray(stories?.hits).find((s) => /^Ask HN: Who is hiring\?/i.test(s?.title ?? ""));
    if (!story) return [];
    const body = await http.json(`https://hn.algolia.com/api/v1/search?tags=comment,story_${story.objectID}&query=${enc(q.text)}&hitsPerPage=60`, { ttlMinutes: 120 });
    return parseHnComments(body, String(story.objectID)).filter((j) => {
      if (q.remoteOnly && !j.remote) return false;
      if (q.location && !j.remote && !matchesText(j.description.split("\n")[0], q.location)) return false;
      return true;
    });
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Sources that need your own free key (set in the environment).

export const ADZUNA_COUNTRIES = ["at", "au", "be", "br", "ca", "ch", "de", "es", "fr", "gb", "in", "it", "mx", "nl", "nz", "pl", "sg", "us", "za"];

export function parseAdzuna(body: any): Job[] {
  return asArray(body?.results).flatMap((r): Job[] => {
    const url = typeof r?.redirect_url === "string" && /^https?:\/\//.test(r.redirect_url) ? decodeAmp(r.redirect_url) : undefined;
    if (!url || !r?.id || !r?.title) return [];
    return [{
      id: `adzuna:${r.id}`,
      source: "adzuna",
      title: htmlToText(r.title),
      company: clean(r.company?.display_name) || "Unknown",
      location: clean(r.location?.display_name),
      remote: /remote/i.test(`${r.title} ${r.location?.display_name ?? ""}`),
      url,
      postedAt: toIso(r.created),
      salary: salaryText(r.salary_min, r.salary_max),
      description: htmlToText(r.description) + " (Adzuna gives only a summary.)",
      attribution: "Jobs by Adzuna (adzuna.com).",
    }];
  });
}

const decodeAmp = (u: string) => u.replace(/&amp;/g, "&");

const adzuna: Source = {
  id: "adzuna",
  name: "Adzuna",
  coverage: `Job-search aggregator across employers' sites. Countries: ${ADZUNA_COUNTRIES.join(", ")} (not Malaysia)`,
  terms: "Free key (developer.adzuna.com) covers personal and development use, about 250 calls/day. Credit 'Jobs by Adzuna'.",
  unavailable: () => (process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY ? null : "set ADZUNA_APP_ID and ADZUNA_APP_KEY"),
  async search(q, http) {
    const country = q.country ?? "in";
    if (!ADZUNA_COUNTRIES.includes(country)) return [];
    const params = new URLSearchParams({
      app_id: process.env.ADZUNA_APP_ID!, app_key: process.env.ADZUNA_APP_KEY!,
      results_per_page: "50", what: q.remoteOnly ? `${q.text} remote` : q.text, max_days_old: String(q.maxAgeDays), sort_by: "date",
    });
    if (q.location) params.set("where", q.location);
    params.set("content-type", "application/json");
    return parseAdzuna(await http.json(`https://api.adzuna.com/v1/api/jobs/${country}/search/1?${params}`, { ttlMinutes: 360 }));
  },
};

export function parseJooble(body: any): Job[] {
  return asArray(body?.jobs).flatMap((j): Job[] => {
    if (!j?.link || !j?.title) return [];
    return [{
      id: `jooble:${j.id ?? j.link}`,
      source: "jooble",
      title: htmlToText(j.title),
      company: clean(j.company) || "Unknown",
      location: clean(j.location),
      remote: /remote/i.test(`${j.title} ${j.location ?? ""} ${j.type ?? ""}`),
      url: j.link,
      postedAt: toIso(j.updated),
      salary: clean(j.salary) || undefined,
      description: htmlToText(j.snippet) + " (Jooble gives only a snippet.)",
      attribution: `Via Jooble (jooble.org)${j.source ? `, originally on ${clean(j.source)}` : ""}.`,
    }];
  });
}

/** JOOBLE_KEYS="my:KEY,ae:KEY" (one key per Jooble country site), plus or instead of JOOBLE_API_KEY + JOOBLE_HOST. */
export function joobleKeys(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const pair of (env.JOOBLE_KEYS ?? "").split(",")) {
    const [cc, key] = pair.split(":").map((x) => x?.trim());
    if (cc && key && /^[a-z]{2}$/i.test(cc)) keys[cc.toLowerCase()] = key;
  }
  return keys;
}

/** Which Jooble site and key to use for a search, or null when there's no key for it. */
export function joobleTarget(country: string | undefined, env: NodeJS.ProcessEnv = process.env): { host: string; key: string } | null {
  const keys = joobleKeys(env);
  if (country && keys[country]) return { host: `${country}.jooble.org`, key: keys[country] };
  if (env.JOOBLE_API_KEY) {
    const host = (env.JOOBLE_HOST || "jooble.org").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    const hostCountry = host.match(/^([a-z]{2})\.jooble\.org$/)?.[1];
    // A key for one country's site shouldn't be used to search another country.
    if (country && hostCountry && hostCountry !== country) return null;
    return { host, key: env.JOOBLE_API_KEY };
  }
  return null;
}

const jooble: Source = {
  id: "jooble",
  name: "Jooble",
  coverage: "Job-search aggregator in 60+ countries, including Malaysia (my.jooble.org) and the UAE (ae.jooble.org); one key per country site",
  terms: "Free key on request (jooble.org/api/about), meant for webmasters; keys have small request limits, so results are cached 12h.",
  unavailable: () => (process.env.JOOBLE_API_KEY || Object.keys(joobleKeys()).length ? null : "set JOOBLE_KEYS (e.g. my:KEY,ae:KEY) or JOOBLE_API_KEY"),
  async search(q, http) {
    const target = joobleTarget(q.country);
    if (!target) return [];
    const body = await http.json(`https://${target.host}/api/${target.key}`, {
      ttlMinutes: 720,
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keywords: q.remoteOnly ? `${q.text} remote` : q.text, location: q.location ?? countryName(q.country) ?? "", page: "1" }),
      },
    });
    return parseJooble(body);
  },
};

export const SOURCES: Source[] = [arbeitnow, jobsuche, himalayas, remotive, remoteok, jobicy, weworkremotely, workingnomads, realworkfromanywhere, nodesk, hn, adzuna, jooble];
