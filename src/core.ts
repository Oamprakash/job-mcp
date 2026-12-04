// Shared types and helpers: the normalized job, the search query, HTTP with caching, and HTML to text.

export interface Job {
  /** Unique across sources: "<source>:<id>". */
  id: string;
  source: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  url: string;
  /** ISO date-time, when the source gives one. */
  postedAt?: string;
  salary?: string;
  description: string;
  /** Skills/categories the source tags the job with. */
  tags?: string[];
  /** What the source asks for when its jobs are shown (credit, link back). */
  attribution?: string;
}

export interface Query {
  /** Role or keywords, e.g. "android". */
  text: string;
  /** City or region, e.g. "Berlin". */
  location?: string;
  /** ISO 3166 alpha-2, lower case, e.g. "de". */
  country?: string;
  remoteOnly: boolean;
  /** Only jobs posted within this many days (when the source gives a date). */
  maxAgeDays: number;
}

export interface Source {
  id: string;
  name: string;
  /** One line on what it covers. */
  coverage: string;
  /** Terms worth knowing, shown by list_sources. */
  terms: string;
  /** Why it's off, or null when it can be used (e.g. a missing key). */
  unavailable(): string | null;
  search(q: Query, http: Http): Promise<Job[]>;
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const USER_AGENT = "personal-job-search-mcp/0.1 (personal, non-commercial use)";

/** HTTP with a timeout and a small in-memory cache, so repeated searches don't hammer free APIs. */
export class Http {
  private readonly cache = new Map<string, { at: number; body: string }>();
  private readonly fetcher: Fetcher;
  private readonly timeoutMs: number;

  constructor(fetcher: Fetcher = fetch, timeoutMs = 15_000) {
    this.fetcher = fetcher;
    this.timeoutMs = timeoutMs;
  }

  async text(url: string, opts: { ttlMinutes?: number; init?: RequestInit } = {}): Promise<string> {
    const ttl = (opts.ttlMinutes ?? 30) * 60_000;
    const key = `${opts.init?.method ?? "GET"} ${url} ${typeof opts.init?.body === "string" ? opts.init.body : ""}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.body;
    const headers = { "User-Agent": USER_AGENT, Accept: "application/json, application/xml;q=0.9, */*;q=0.5", ...(opts.init?.headers ?? {}) };
    const res = await this.fetcher(url, { ...opts.init, headers, signal: AbortSignal.timeout(this.timeoutMs) });
    if (!res.ok) throw new HttpError(res.status, `${new URL(url).host} returned ${res.status}`);
    const body = await res.text();
    this.cache.set(key, { at: Date.now(), body });
    return body;
  }

  async json<T = unknown>(url: string, opts: { ttlMinutes?: number; init?: RequestInit } = {}): Promise<T> {
    const body = await this.text(url, opts);
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new Error(`${new URL(url).host} returned something that isn't JSON`);
    }
  }
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML (possibly entity-escaped, as Greenhouse sends it) to readable plain text. */
export function htmlToText(html: string | undefined | null): string {
  if (!html) return "";
  let s = html.includes("&lt;") ? decodeEntities(html) : html;
  s = s
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/li|\/ul|\/ol|p|div|h[1-6])[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(s)
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n+• /g, "\n• ")
    .trim();
}

export const clean = (s: unknown): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");

/** Every word of the query appears in the text (case-insensitive). An empty query matches everything. */
export function matchesText(text: string, query: string): boolean {
  const hay = text.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

export function toIso(v: unknown): string | undefined {
  if (typeof v === "number" && Number.isFinite(v)) {
    // Seconds or milliseconds since the epoch.
    return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  }
  if (typeof v === "string" && v.trim()) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  return undefined;
}

export function withinDays(iso: string | undefined, days: number, now = Date.now()): boolean {
  if (!iso) return true; // no date: keep it rather than hide it
  return now - new Date(iso).getTime() <= days * 86_400_000;
}

export function salaryText(min: unknown, max: unknown, currency = ""): string | undefined {
  const lo = typeof min === "number" && min > 0 ? min : undefined;
  const hi = typeof max === "number" && max > 0 ? max : undefined;
  if (!lo && !hi) return undefined;
  const f = (n: number) => n.toLocaleString("en-US");
  const range = lo && hi ? `${f(lo)}–${f(hi)}` : f((lo ?? hi)!);
  return currency ? `${range} ${currency}` : range;
}

export const asArray = (v: unknown): any[] => (Array.isArray(v) ? v : []);
