// The MCP protocol, the tools end to end with a fake network, and a real stdio round trip.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Http, type Fetcher } from "../src/core.ts";
import { Watchlist } from "../src/companies.ts";
import { McpServer } from "../src/mcp.ts";
import { SOURCES } from "../src/sources.ts";
import { tools } from "../src/tools.ts";

const NOW = Date.parse("2026-12-05T00:00:00Z");
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

/** Answers by URL; anything unexpected fails like an unreachable site. */
function fakeNet(routes: Record<string, unknown | ((url: string, init?: RequestInit) => unknown)>) {
  const calls: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.startsWith(k));
    if (!key) return new Response("not found", { status: 404 });
    const v = routes[key];
    const body = typeof v === "function" ? (v as Function)(url, init) : v;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 });
  };
  return { fetcher, calls };
}

async function setup(routes: Parameters<typeof fakeNet>[0]) {
  const dir = await mkdtemp(join(tmpdir(), "jobmcp-"));
  const net = fakeNet(routes);
  const server = new McpServer({ name: "job-search", title: "T", version: "0", instructions: "I" },
    tools({ http: new Http(net.fetcher), sources: SOURCES, watchlist: new Watchlist(dir), dir, now: () => NOW }), () => {});
  let n = 0;
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const out = JSON.parse((await server.handleLine(JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } })))!);
    return { text: out.result.content[0].text as string, isError: out.result.isError === true };
  };
  return { server, call, net, dir };
}

const ROUTES = {
  "https://www.arbeitnow.com/api/job-board-api?page=1": { data: [
    { slug: "a1", company_name: "Zalando", title: "Senior Android Engineer", description: "<p>Kotlin</p>", remote: false, url: "https://www.arbeitnow.com/jobs/a1", tags: [], location: "Berlin", created_at: Math.floor(NOW / 1000) - 86_400 },
    { slug: "a2", company_name: "Zalando", title: "Backend Engineer", description: "", remote: false, url: "https://www.arbeitnow.com/jobs/a2", tags: [], location: "Berlin", created_at: Math.floor(NOW / 1000) },
    { slug: "a3", company_name: "Old Co", title: "Android Developer", description: "", remote: true, url: "https://www.arbeitnow.com/jobs/a3", tags: [], location: "", created_at: Math.floor(NOW / 1000) - 90 * 86_400 },
  ] },
  "https://rest.arbeitsagentur.de/": (url: string, init?: RequestInit) => {
    assert.equal((init?.headers as Record<string, string>)["X-API-Key"], "jobboerse-jobsuche");
    assert.match(url, /was=android/);
    return { stellenangebote: [{ refnr: "R1", titel: "Android Entwickler", arbeitgeber: "Beispiel GmbH", arbeitsort: { ort: "Berlin" }, aktuelleVeroeffentlichungsdatum: day(2) }] };
  },
  "https://himalayas.app/jobs/api/search": { jobs: [{ guid: "h1", title: "Senior Android Engineer", companyName: "Zalando SE", applicationLink: "https://himalayas.app/h1",
    pubDate: NOW - 3 * 86_400_000, locationRestrictions: [{ alpha2: "DE", name: "Germany" }], description: "" }] },
  "https://remotive.com/api/remote-jobs": { jobs: [
    { id: 5, url: "https://remotive.com/5", title: "Android Engineer", company_name: "Doist", publication_date: day(1), candidate_required_location: "USA only", description: "" },
    { id: 6, url: "https://remotive.com/6", title: "Android Engineer", company_name: "Toggl", publication_date: day(1), candidate_required_location: "Europe", description: "<p>EU remote</p>" },
  ] },
  "https://remoteok.com/api": [{ legal: "terms" }],
  "https://jobicy.com/api/v2/remote-jobs": { jobs: [] },
  "https://hn.algolia.com/api/v1/search_by_date": { hits: [{ objectID: "100", title: "Ask HN: Who is hiring? (December 2026)" }] },
  "https://hn.algolia.com/api/v1/search?": { hits: [{ objectID: "101", parent_id: 100, created_at: day(3), comment_text: "Acme | Android Engineer | Berlin | Onsite<p>Kotlin</p>" }] },
  "https://boards-api.greenhouse.io/v1/boards/n26/": { jobs: [{ id: 9, title: "Senior Android Engineer", absolute_url: "https://boards.greenhouse.io/n26/jobs/9", location: { name: "Berlin" }, first_published: day(4), content: "&lt;p&gt;Banking app&lt;/p&gt;" }] },
};

test("protocol: handshake, tool list, notifications and errors", async () => {
  const { server } = await setup({});
  const init = JSON.parse((await server.handleLine('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'))!);
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal(init.result.serverInfo.name, "job-search");
  assert.equal(await server.handleLine('{"jsonrpc":"2.0","method":"notifications/initialized"}'), null);
  const list = JSON.parse((await server.handleLine('{"jsonrpc":"2.0","id":2,"method":"tools/list"}'))!);
  assert.deepEqual(list.result.tools.map((t: any) => t.name), ["search_jobs", "get_job", "list_sources", "watch_company", "unwatch_company", "list_watched_companies", "watch_region_employers"]);
  assert.equal(JSON.parse((await server.handleLine("{oops"))!).error.code, -32700);
  assert.equal(JSON.parse((await server.handleLine('{"jsonrpc":"2.0","id":3,"method":"resources/list"}'))!).error.code, -32601);
  assert.equal(JSON.parse((await server.handleLine('{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"nope"}}'))!).error.code, -32602);
});

test("search_jobs merges sources, filters, dedupes, and remembers jobs for get_job", async () => {
  delete process.env.ADZUNA_APP_ID;
  delete process.env.JOOBLE_API_KEY;
  delete process.env.JOOBLE_KEYS;
  const { call } = await setup(ROUTES);
  const { text } = await call("search_jobs", { query: "android", country: "de" });

  assert.match(text, /By source: arbeitnow 1, jobsuche 1, himalayas 1, remotive 1, remoteok 0, jobicy 0, hn 1, companies 0\./);
  assert.match(text, /Zalando/);
  assert.doesNotMatch(text, /Backend Engineer/, "query words must match");
  assert.doesNotMatch(text, /Old Co/, "older than 30 days");
  assert.doesNotMatch(text, /Doist/, "remote job not open to Germany");
  assert.match(text, /Toggl/);
  assert.match(text, /\[hn\] Android Engineer \| Berlin — Acme/);
  // "Zalando" and "Zalando SE" posting the same role count once.
  assert.equal(text.match(/Senior Android Engineer — Zalando/g)?.length, 1);
  assert.match(text, /Sources ask for credit/);
  // Newest first: Toggl (1 day) before Jobsuche (2 days).
  assert.ok(text.indexOf("Toggl") < text.indexOf("Beispiel GmbH"));

  const id = text.match(/id: (jobsuche:\S+)/)![1];
  const detail = await call("get_job", { id });
  assert.match(detail.text, /Apply \/ details: https:\/\/www\.arbeitsagentur\.de\/jobsuche\/jobdetail\/R1/);
  assert.equal((await call("get_job", { id: "made:up" })).isError, true);
});

test("sources can be picked, failing ones are reported, keyed ones say what they need", async () => {
  const { call } = await setup({ ...ROUTES, "https://remotive.com/api/remote-jobs": "<html>down</html>" });
  const r = await call("search_jobs", { query: "android", sources: ["remotive", "adzuna", "himalayas"] });
  assert.match(r.text, /By source: himalayas 1\./);
  assert.match(r.text, /Failed: remotive: remotive\.com returned something that isn't JSON/);
  assert.match(r.text, /Not used: adzuna \(set ADZUNA_APP_ID and ADZUNA_APP_KEY\)/);
  assert.equal((await call("search_jobs", { query: "android", sources: ["linkedin"] })).isError, true);
  assert.equal((await call("search_jobs", {})).isError, true);

  const listed = (await call("list_sources")).text;
  assert.match(listed, /jooble — Jooble: OFF \(set JOOBLE_KEYS \(e\.g\. my:KEY,ae:KEY\) or JOOBLE_API_KEY\)/);
  assert.match(listed, /arbeitnow — Arbeitnow: on/);
});

test("watchlist: find a board by name, search it, unwatch it", async () => {
  const { call, dir } = await setup(ROUTES);
  const watched = await call("watch_company", { name: "N26 GmbH" });
  assert.match(watched.text, /Watching N26 GmbH \(greenhouse: boards\.greenhouse\.io\/n26/);
  assert.match(watched.text, /1 open job/);
  const saved = JSON.parse(await readFile(join(dir, "companies.json"), "utf8"));
  assert.deepEqual(saved.map((c: any) => [c.ats, c.token]), [["greenhouse", "n26"]]);
  assert.match((await call("watch_company", { name: "N26", ats: "greenhouse", token: "n26" })).text, /Already watching/);

  const found = await call("search_jobs", { query: "android", sources: ["companies"] });
  assert.match(found.text, /\[greenhouse\] Senior Android Engineer — N26 GmbH · Berlin/);

  assert.equal((await call("watch_company", { name: "Nowhere Ltd" })).isError, true);
  assert.match((await call("list_watched_companies")).text, /N26 GmbH: greenhouse/);
  assert.match((await call("unwatch_company", { name: "n26" })).text, /Stopped watching N26 GmbH/);
  assert.match((await call("list_watched_companies")).text, /empty/);
});

test("only_new hides jobs already shown by an earlier only_new search", async () => {
  const { call } = await setup(ROUTES);
  const first = await call("search_jobs", { query: "android", country: "de", only_new: true });
  assert.match(first.text, /^4 job\(s\)/);
  const second = await call("search_jobs", { query: "android", country: "de", only_new: true });
  assert.match(second.text, /^0 job\(s\)/);
  assert.match((await call("search_jobs", { query: "android", country: "de" })).text, /^4 job\(s\)/, "a normal search still shows them");
});

test("stdio: the real entry point answers over stdin/stdout", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jobmcp-stdio-"));
  const child = spawn(process.execPath, [join(import.meta.dirname, "..", "src", "index.ts")], { env: { ...process.env, JOB_MCP_DIR: dir }, stdio: ["pipe", "pipe", "pipe"] });
  const lines: any[] = [];
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      lines.push(JSON.parse(buf.slice(0, i)));
      buf = buf.slice(i + 1);
    }
  });
  child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}\n');
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  child.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_watched_companies","arguments":{}}}\n');
  const deadline = Date.now() + 10_000;
  while (lines.length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  child.kill();
  assert.equal(lines.length, 2, "two replies; the notification gets none");
  assert.equal(lines[0].result.serverInfo.name, "job-search");
  assert.match(lines[1].result.content[0].text, /empty/);
});

test("a city sets the country; Jooble uses the key for that country's site", async () => {
  process.env.JOOBLE_KEYS = "my:MYKEY, ae:AEKEY";
  try {
    const bodies: string[] = [];
    const { call, net } = await setup({
      "https://ae.jooble.org/api/AEKEY": (_url: string, init?: RequestInit) => {
        bodies.push(String(init?.body));
        return { jobs: [{ id: 1, title: "Senior Android Developer", location: "Dubai", snippet: "Kotlin", link: "https://ae.jooble.org/desc/1", company: "Careem", updated: day(1) }] };
      },
      "https://remotive.com/api/remote-jobs": { jobs: [
        { id: 7, url: "https://remotive.com/7", title: "Android Engineer", company_name: "Gulf Remote", publication_date: day(1), candidate_required_location: "MENA", description: "" },
        { id: 8, url: "https://remotive.com/8", title: "Android Engineer", company_name: "US Only Inc", publication_date: day(1), candidate_required_location: "USA", description: "" },
      ] },
    });
    const r = await call("search_jobs", { query: "android", location: "Dubai", sources: ["jooble", "remotive", "jobsuche"] });
    assert.match(r.text, /for "android" in Dubai \(ae, from "Dubai"\)/);
    assert.match(r.text, /\[jooble\] Senior Android Developer — Careem · Dubai/);
    assert.match(r.text, /Gulf Remote/);
    assert.doesNotMatch(r.text, /US Only Inc/);
    assert.match(r.text, /jobsuche 0/, "Germany's board isn't asked about Dubai");
    assert.deepEqual(JSON.parse(bodies[0]), { keywords: "android", location: "Dubai", page: "1" });
    assert.ok(!net.calls.some((u) => u.includes("my.jooble.org")));
    assert.ok(!net.calls.some((u) => u.includes("arbeitsagentur")));
  } finally {
    delete process.env.JOOBLE_KEYS;
  }
});

test("watch_region_employers adds employers whose public board has jobs in that country", async () => {
  const gh = (jobs: Array<[string, string]>) => ({ jobs: jobs.map(([title, loc], i) => ({ id: i + 1, title, absolute_url: `https://boards.greenhouse.io/x/jobs/${i + 1}`, location: { name: loc }, first_published: day(2), content: "" })) });
  const { call, dir, net } = await setup({
    "https://boards-api.greenhouse.io/v1/boards/careem/": gh([["Senior Android Engineer", "Dubai, United Arab Emirates"], ["Backend Engineer", "Berlin"]]),
    "https://api.lever.co/v0/postings/kitopi?": [{ id: "k1", text: "Android Lead", hostedUrl: "https://jobs.lever.co/kitopi/k1", categories: { location: "Dubai" }, createdAt: NOW }],
    "https://boards-api.greenhouse.io/v1/boards/anghami/": gh([["Engineer", "Beirut, Lebanon"]]),
    // A different "Rain" on Greenhouse with no UAE jobs must not be added.
    "https://boards-api.greenhouse.io/v1/boards/rain/": gh([["Engineer", "San Francisco, CA"]]),
  });

  const dry = await call("watch_region_employers", { region: "ae", dry_run: true });
  assert.match(dry.text, /Would add 2:/);
  assert.match(dry.text, /- Careem \(greenhouse: boards\.greenhouse\.io\/careem or job-boards\.greenhouse\.io\/careem\): 1 job\(s\) in United Arab Emirates/);
  assert.match(dry.text, /- Kitopi \(lever: jobs\.lever\.co\/kitopi\): 1 job/);
  assert.match(dry.text, /no jobs in United Arab Emirates right now: .*Anghami/);
  assert.match(dry.text, /no jobs in United Arab Emirates right now: .*Rain/);
  assert.match(dry.text, /No public board found .*Talabat/);
  await assert.rejects(readFile(join(dir, "companies.json"), "utf8"), "dry run writes nothing");
  // Multi-word names never fall back to their first word ("Wio Bank" doesn't try "wio").
  assert.ok(!net.calls.some((u) => /boards\/wio\//.test(u)));
  assert.ok(net.calls.some((u) => /boards\/wiobank\//.test(u)));

  const real = await call("watch_region_employers", { region: "ae" });
  assert.match(real.text, /Now watching 2:/);
  const saved = JSON.parse(await readFile(join(dir, "companies.json"), "utf8"));
  assert.deepEqual(saved.map((c: any) => `${c.ats}:${c.token}`).sort(), ["greenhouse:careem", "lever:kitopi"]);
  assert.match((await call("watch_region_employers", { region: "ae" })).text, /Already watching:\n- Careem/);

  const found = await call("search_jobs", { query: "android", location: "Dubai", sources: ["companies"] });
  assert.match(found.text, /Senior Android Engineer — Careem · Dubai/);
  assert.match(found.text, /Android Lead — Kitopi · Dubai/);
  assert.equal((await call("watch_region_employers", { region: "us" })).isError, true);
});

test("the remote RSS/JSON boards plug into search_jobs and respect the country", async () => {
  const rss = (items: string) => `<rss><channel>${items}</channel></rss>`;
  const { call } = await setup({
    "https://weworkremotely.com/remote-jobs.rss": rss(`
      <item><title>Toggl: Senior Android Engineer</title><region>Anywhere in the World</region><pubDate>${new Date(NOW - 86_400_000).toUTCString()}</pubDate>
        <link>https://weworkremotely.com/remote-jobs/toggl-android</link><description>Kotlin</description></item>
      <item><title>Acme: Android Developer</title><region>USA Only</region><pubDate>${new Date(NOW - 86_400_000).toUTCString()}</pubDate>
        <link>https://weworkremotely.com/remote-jobs/acme-android</link><description>Kotlin</description></item>`),
    "https://www.workingnomads.com/api/exposed_jobs/": [
      { url: "https://www.workingnomads.com/job/go/1/", title: "Android Engineer", company_name: "Lemon.io", tags: "android", location: "APAC", pub_date: day(2), description: "" },
    ],
    "https://www.realworkfromanywhere.com/rss.xml": rss(`<item><title><![CDATA[Android Lead (Remote) at Nomad Co]]></title><author><![CDATA[Nomad Co]]></author>
      <link>https://www.realworkfromanywhere.com/jobs/android-lead-1</link><pubDate>${new Date(NOW - 3 * 86_400_000).toUTCString()}</pubDate><description><![CDATA[x]]></description></item>`),
    "https://nodesk.co/remote-jobs/index.xml": rss(`<item><title>Backend Engineer at Other</title><link>https://nodesk.co/remote-jobs/x/</link><pubDate>${new Date(NOW).toUTCString()}</pubDate><description>y</description></item>`),
  });
  const r = await call("search_jobs", { query: "android", country: "my", sources: ["weworkremotely", "workingnomads", "realworkfromanywhere", "nodesk"] });
  assert.match(r.text, /By source: weworkremotely 1, workingnomads 1, realworkfromanywhere 1, nodesk 0\./);
  assert.match(r.text, /\[weworkremotely\] Senior Android Engineer — Toggl/);
  assert.doesNotMatch(r.text, /Acme/, "USA-only job is dropped for Malaysia");
  assert.match(r.text, /\[workingnomads\] Android Engineer — Lemon\.io · Remote \(APAC\)/);
  assert.match(r.text, /\[realworkfromanywhere\] Android Lead — Nomad Co · Remote \(anywhere\)/);
  assert.match(r.text, /link back to We Work Remotely/);
});
