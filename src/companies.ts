// Company career boards with public feeds (Greenhouse, Lever, Ashby, Workable, Recruitee, Personio), and the
// local watchlist of companies to check on every search.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { asArray, clean, decodeEntities, htmlToText, toIso, type Http, type Job } from "./core.ts";

export const ATS = ["greenhouse", "lever", "ashby", "workable", "recruitee", "personio"] as const;
export type Ats = (typeof ATS)[number];

export interface Company {
  ats: Ats;
  /** The board's id: the part of the careers URL that names the company. */
  token: string;
  name: string;
  addedAt: string;
}

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
export const validToken = (t: string) => TOKEN.test(t);

/** Where each board lives, for people adding companies by hand. */
export const BOARD_URLS: Record<Ats, string> = {
  greenhouse: "boards.greenhouse.io/{token} or job-boards.greenhouse.io/{token}",
  lever: "jobs.lever.co/{token}",
  ashby: "jobs.ashbyhq.com/{token}",
  workable: "apply.workable.com/{token}",
  recruitee: "{token}.recruitee.com",
  personio: "{token}.jobs.personio.de",
};

export async function fetchBoard(http: Http, c: Pick<Company, "ats" | "token" | "name">): Promise<Job[]> {
  if (!validToken(c.token)) throw new Error(`"${c.token}" isn't a valid board id`);
  const t = encodeURIComponent(c.token);
  const ttl = { ttlMinutes: 360 };
  switch (c.ats) {
    case "greenhouse":
      return parseGreenhouse(await http.json(`https://boards-api.greenhouse.io/v1/boards/${t}/jobs?content=true`, ttl), c.token, c.name);
    case "lever":
      return parseLever(await http.json(`https://api.lever.co/v0/postings/${t}?mode=json`, ttl), c.token, c.name);
    case "ashby":
      return parseAshby(await http.json(`https://api.ashbyhq.com/posting-api/job-board/${t}?includeCompensation=true`, ttl), c.token, c.name);
    case "workable":
      return parseWorkable(await http.json(`https://apply.workable.com/api/v1/widget/accounts/${t}?details=true`, ttl), c.token, c.name);
    case "recruitee":
      return parseRecruitee(await http.json(`https://${t}.recruitee.com/api/offers/`, ttl), c.token, c.name);
    case "personio":
      return parsePersonio(await http.text(`https://${t}.jobs.personio.de/xml?language=en`, ttl), c.token, c.name);
  }
}

const job = (ats: Ats, token: string, id: string, rest: Omit<Job, "id" | "source">): Job => ({ id: `${ats}:${token}:${id}`, source: ats, ...rest });

export function parseGreenhouse(body: any, token: string, name: string): Job[] {
  return asArray(body?.jobs).flatMap((o): Job[] => {
    if (o?.id == null || !o?.title || !o?.absolute_url) return [];
    const location = clean(o.location?.name);
    return [job("greenhouse", token, String(o.id), {
      title: clean(o.title), company: name, location, remote: /remote/i.test(location), url: o.absolute_url,
      postedAt: toIso(o.first_published ?? o.updated_at), description: htmlToText(o.content),
    })];
  });
}

export function parseLever(body: any, token: string, name: string): Job[] {
  return asArray(body).flatMap((o): Job[] => {
    const url = o?.hostedUrl ?? o?.applyUrl;
    if (!o?.id || !o?.text || !url) return [];
    const places: string[] = asArray(o.categories?.allLocations).map(clean).filter(Boolean);
    if (!places.length && o.categories?.location) places.push(clean(o.categories.location));
    const lists = asArray(o.lists).map((l) => `${clean(l?.text)}\n${htmlToText(`<ul>${l?.content ?? ""}</ul>`)}`).join("\n");
    return [job("lever", token, String(o.id), {
      title: clean(o.text), company: name,
      location: [...places, clean(o.country)].filter(Boolean).join(", "),
      remote: /remote/i.test(`${o.workplaceType ?? ""} ${places.join(" ")}`), url,
      postedAt: toIso(o.createdAt),
      description: [o.openingPlain, o.descriptionBodyPlain || o.descriptionPlain, lists, o.additionalPlain].map((s) => (typeof s === "string" ? s.trim() : "")).filter(Boolean).join("\n\n"),
    })];
  });
}

export function parseAshby(body: any, token: string, name: string): Job[] {
  return asArray(body?.jobs).flatMap((o): Job[] => {
    const url = o?.jobUrl ?? o?.applyUrl;
    if (!o?.id || !o?.title || !url || o.isListed === false) return [];
    const places = [o.location, ...asArray(o.secondaryLocations).map((s) => s?.location), o.address?.postalAddress?.addressCountry].map(clean).filter(Boolean);
    return [job("ashby", token, String(o.id), {
      title: clean(o.title), company: name, location: [...new Set(places)].join(", "),
      remote: o.isRemote === true || /remote/i.test(String(o.workplaceType ?? "")), url,
      postedAt: toIso(o.publishedAt), salary: clean(o.compensation?.compensationTierSummary) || undefined,
      description: (typeof o.descriptionPlain === "string" && o.descriptionPlain.trim()) || htmlToText(o.descriptionHtml),
    })];
  });
}

export function parseWorkable(body: any, token: string, name: string): Job[] {
  return asArray(body?.jobs).flatMap((o): Job[] => {
    const url = o?.url ?? o?.shortlink;
    if (!o?.shortcode || !o?.title || !url) return [];
    const places = asArray(o.locations).filter((l) => !l?.hidden).map((l) => [l?.city, l?.region, l?.country].map(clean).filter(Boolean).join(", ")).filter(Boolean);
    if (!places.length) {
      const one = [o.city, o.state, o.country].map(clean).filter(Boolean).join(", ");
      if (one) places.push(one);
    }
    const remote = o.telecommuting === true;
    return [job("workable", token, String(o.shortcode), {
      title: clean(o.title), company: name || clean(body?.name), location: [...places, ...(remote ? ["Remote"] : [])].join("; "),
      remote, url, postedAt: toIso(o.published_on), description: htmlToText(o.description),
    })];
  });
}

export function parseRecruitee(body: any, token: string, name: string): Job[] {
  return asArray(body?.offers).flatMap((o): Job[] => {
    const url = o?.careers_url ?? o?.careers_apply_url;
    if (o?.id == null || !o?.title || !url) return [];
    const location = clean(o.location) || [o.city, o.country].map(clean).filter(Boolean).join(", ");
    const salary = o.salary && (o.salary.min || o.salary.max) ? [o.salary.min, o.salary.max].filter(Boolean).join("–") + ` ${clean(o.salary.currency)} ${clean(o.salary.period)}`.trimEnd() : undefined;
    return [job("recruitee", token, String(o.id), {
      title: clean(o.title), company: name || clean(o.company_name), location,
      remote: o.remote === true || /remote/i.test(location), url, postedAt: toIso(o.published_at ?? o.created_at), salary,
      description: htmlToText(`${o.description ?? ""}\n${o.requirements ?? ""}`),
    })];
  });
}

/** Personio serves XML; this reads the few tags we need without an XML library. */
export function parsePersonio(xml: string, token: string, name: string): Job[] {
  const tag = (block: string, t: string) => {
    const m = block.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`));
    return m ? decodeEntities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, "")).trim() : "";
  };
  return [...xml.matchAll(/<position>([\s\S]*?)<\/position>/g)].flatMap(([, p]): Job[] => {
    const id = tag(p, "id");
    const title = tag(p, "name");
    if (!id || !title) return [];
    const offices = [tag(p, "office"), ...[...p.matchAll(/<additionalOffices>([\s\S]*?)<\/additionalOffices>/g)].flatMap(([, a]) => [...a.matchAll(/<office>([\s\S]*?)<\/office>/g)].map(([, o]) => clean(o)))].filter(Boolean);
    const sections = [...p.matchAll(/<jobDescription>([\s\S]*?)<\/jobDescription>/g)].map(([, d]) => `${tag(d, "name")}\n${htmlToText(tag(d, "value"))}`);
    const meta = [tag(p, "employmentType"), tag(p, "schedule"), tag(p, "seniority"), tag(p, "yearsOfExperience")].filter(Boolean).join(" · ");
    const location = [...new Set(offices)].join(", ");
    return [job("personio", token, id, {
      title: clean(title), company: name, location, remote: /remote/i.test(`${location} ${tag(p, "keywords")}`),
      url: `https://${token}.jobs.personio.de/job/${encodeURIComponent(id)}`, postedAt: toIso(tag(p, "createdAt")),
      description: [meta, ...sections].filter(Boolean).join("\n\n"),
    })];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The watchlist: a small JSON file in your home folder (or JOB_MCP_DIR).

export const dataDir = () => process.env.JOB_MCP_DIR || join(homedir(), ".job-search-mcp");

export class Watchlist {
  private readonly file: string;
  /** Changes run one at a time, so two adds at once can't overwrite each other. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dir: string = dataDir()) {
    this.file = join(dir, "companies.json");
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async list(): Promise<Company[]> {
    try {
      const data = JSON.parse(await readFile(this.file, "utf8"));
      return asArray(data).filter((c) => ATS.includes(c?.ats) && typeof c?.token === "string" && validToken(c.token));
    } catch (e: any) {
      if (e?.code === "ENOENT") return [];
      throw new Error(`Couldn't read ${this.file}: ${e?.message ?? e}`);
    }
  }

  add(c: Company): Promise<boolean> {
    return this.serial(async () => {
      const all = await this.list();
      if (all.some((x) => x.ats === c.ats && x.token.toLowerCase() === c.token.toLowerCase())) return false;
      await this.save([...all, c]);
      return true;
    });
  }

  remove(match: (c: Company) => boolean): Promise<Company[]> {
    return this.serial(async () => {
      const all = await this.list();
      const removed = all.filter(match);
      if (removed.length) await this.save(all.filter((c) => !match(c)));
      return removed;
    });
  }

  /** Write a temp file and rename it over the old one, so a crash never leaves half a file. */
  private async save(all: Company[]) {
    await mkdir(join(this.file, ".."), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(all, null, 2) + "\n");
    await rename(tmp, this.file);
  }
}

/**
 * Board ids worth trying for a company name: "N26 GmbH" → n26, n26gmbh, n26-gmbh. With strict, a multi-word name
 * never falls back to its first word alone ("Wio Bank" won't try "wio"), to avoid other companies' boards.
 */
export function tokenGuesses(name: string, strict = false): string[] {
  const base = name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, "and");
  const words = base.replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const core = words.filter((w) => !["gmbh", "ag", "inc", "ltd", "llc", "bv", "nv", "se", "sdn", "bhd", "plc", "co", "the", "group", "technologies", "technology"].includes(w));
  const sets = [core, words].filter((w) => w.length);
  return [...new Set(sets.flatMap((w) => [w.join(""), w.join("-"), ...(strict && w.length > 1 ? [] : [w[0]])]).filter((t) => t && validToken(t)))].slice(0, 5);
}
