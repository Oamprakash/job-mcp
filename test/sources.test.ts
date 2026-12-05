// Parsers against trimmed responses in each source's real shape (checked Dec 2026). No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlToText, matchesText, withinDays } from "../src/core.ts";
import { countryForPlace, inCountry, openTo } from "../src/geo.ts";
import { joobleTarget, parseNoDesk, parseRealWorkFromAnywhere, parseRss, parseWeWorkRemotely, parseWorkingNomads, splitAt, parseAdzuna, parseArbeitnow, parseHimalayas, parseHnComments, parseJobicy, parseJobsuche, parseJooble, parseRemoteOk, parseRemotive } from "../src/sources.ts";
import { parseAshby, parseGreenhouse, parseLever, parsePersonio, parseRecruitee, parseWorkable, tokenGuesses } from "../src/companies.ts";

test("html becomes readable text, including Greenhouse's escaped HTML", () => {
  assert.equal(htmlToText("&lt;p&gt;Kotlin &amp;amp; Compose&lt;/p&gt;&lt;ul&gt;&lt;li&gt;8+ years&lt;/li&gt;&lt;/ul&gt;"), "Kotlin & Compose\n• 8+ years");
  assert.equal(htmlToText("<p>One<br>Two</p><script>x()</script>&nbsp;Three &#8211; &#x2014;"), "One\nTwo\nThree – —");
  assert.equal(htmlToText(undefined), "");
});

test("queries match every word; dates and remote areas filter sensibly", () => {
  assert.ok(matchesText("Senior Android Engineer (Kotlin)", "android kotlin"));
  assert.ok(!matchesText("Senior iOS Engineer", "android"));
  const now = Date.parse("2026-12-05T00:00:00Z");
  assert.ok(withinDays("2026-11-20T00:00:00Z", 30, now));
  assert.ok(!withinDays("2026-10-01T00:00:00Z", 30, now));
  assert.ok(withinDays(undefined, 1, now), "undated jobs are kept");

  assert.ok(openTo("Worldwide", "de"));
  assert.ok(openTo("", "my"));
  assert.ok(openTo("Europe, APAC", "de"));
  assert.ok(openTo("Germany, Netherlands", "nl"));
  assert.ok(openTo("APAC", "my"));
  assert.ok(!openTo("USA", "de"));
  assert.ok(!openTo("Americas only", "in"));
  assert.ok(openTo("UK", "gb"));
  assert.ok(!openTo("Austria", "au"), "AU isn't matched inside other words");
  assert.ok(openTo("USA", undefined), "no country, no filter");
});

test("Arbeitnow", () => {
  const jobs = parseArbeitnow({
    data: [
      { slug: "android-dev-berlin-1", company_name: "Acme", title: "Android Developer (m/w/d)", description: "<p>Kotlin</p>", remote: false,
        url: "https://www.arbeitnow.com/jobs/companies/acme/android-dev-berlin-1", tags: ["Software Development"], job_types: [], location: "Berlin", created_at: 1796345719 },
      { slug: "x", title: "No url" },
    ],
    links: {}, meta: {},
  });
  assert.equal(jobs.length, 1);
  assert.deepEqual(
    { id: jobs[0].id, company: jobs[0].company, location: jobs[0].location, description: jobs[0].description, tags: jobs[0].tags },
    { id: "arbeitnow:android-dev-berlin-1", company: "Acme", location: "Berlin", description: "Kotlin", tags: ["Software Development"] },
  );
  assert.equal(jobs[0].postedAt, new Date(1796345719 * 1000).toISOString());
});

test("Bundesagentur für Arbeit Jobsuche", () => {
  const jobs = parseJobsuche({
    stellenangebote: [
      { refnr: "10000-1199999999-S", beruf: "Softwareentwickler/in", titel: "Senior Android Entwickler (m/w/d)", arbeitgeber: "Beispiel GmbH",
        arbeitsort: { plz: "10115", ort: "Berlin", region: "Berlin", land: "Deutschland" }, aktuelleVeroeffentlichungsdatum: "2026-12-01" },
      { refnr: "10000-2", titel: "Extern", arbeitgeber: "X", externeUrl: "https://jobs.example.com/1", arbeitsort: {} },
      { titel: "no refnr" },
    ],
    maxErgebnisse: 2,
  });
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].url, "https://www.arbeitsagentur.de/jobsuche/jobdetail/10000-1199999999-S");
  assert.equal(jobs[0].location, "Berlin, Berlin, Deutschland");
  assert.match(jobs[0].description, /Softwareentwickler/);
  assert.equal(jobs[1].url, "https://jobs.example.com/1");
});

test("Remotive, Remote OK, Jobicy, Himalayas", () => {
  const remotive = parseRemotive({ "job-count": 1, jobs: [{ id: 1, url: "https://remotive.com/remote-jobs/software-dev/android-1", title: "Android Engineer",
    company_name: "Doist", category: "Software Development", tags: ["kotlin"], job_type: "full_time", publication_date: "2026-12-01T10:00:00",
    candidate_required_location: "Europe", salary: "$80k", description: "<p>Remote</p>" }] });
  assert.equal(remotive[0].location, "Remote (Europe)");
  assert.equal(remotive[0].salary, "$80k");

  const remoteok = parseRemoteOk([
    { last_updated: 1796374804, legal: "API Terms of Service: Please link back..." },
    { slug: "remote-android-developer-bjak-1135486", id: "1135486", epoch: 1785168013, date: "2026-07-27T16:00:13+00:00", company: "Bjak ",
      position: "Android Developer", tags: ["dev", "android"], description: "<h2>About</h2>", location: "", salary_min: 0, salary_max: 0,
      url: "https://remoteOK.com/remote-jobs/remote-android-developer-bjak-1135486" },
  ]);
  assert.equal(remoteok.length, 1, "the terms element isn't a job");
  assert.deepEqual([remoteok[0].company, remoteok[0].location, remoteok[0].salary], ["Bjak", "Remote (worldwide)", undefined]);

  const jobicy = parseJobicy({ jobs: [{ id: 167455, url: "https://jobicy.com/jobs/167455-x", jobTitle: "Senior Android Developer &amp; Lead",
    companyName: "GreenLight", jobGeo: "APAC", pubDate: "2026-12-04T15:39:46+00:00", jobExcerpt: "Short", jobDescription: "<p>Long</p>",
    annualSalaryMin: 60000, annualSalaryMax: 80000, salaryCurrency: "USD" }] });
  assert.deepEqual([jobicy[0].title, jobicy[0].salary, jobicy[0].description], ["Senior Android Developer & Lead", "60,000–80,000 USD", "Long"]);

  const now = Date.parse("2026-12-05T00:00:00Z");
  const himalayas = parseHimalayas({ jobs: [
    { guid: "https://himalayas.app/companies/nimbus/jobs/android", title: "Senior Android Engineer", companyName: "Nimbus",
      applicationLink: "https://himalayas.app/companies/nimbus/jobs/android", pubDate: now - 86_400_000, expiryDate: now + 86_400_000,
      locationRestrictions: [{ alpha2: "DE", name: "Germany" }, { alpha2: "NL", name: "Netherlands" }], description: "<p>Kotlin</p>" },
    { guid: "old", title: "Expired", applicationLink: "https://himalayas.app/x", expiryDate: now - 1 },
    { guid: "nolink", title: "No link" },
  ] }, now);
  assert.equal(himalayas.length, 1);
  assert.equal(himalayas[0].location, "Remote (Germany, Netherlands)");
});

test("Hacker News: top-level postings only, company and role from the first line", () => {
  const jobs = parseHnComments({ hits: [
    { objectID: "50717001", parent_id: 50716606, author: "a", created_at: "2026-12-01T17:00:00Z",
      comment_text: "Acme | Senior Android Engineer | Berlin or REMOTE (EU) | Full-time<p>We build things in Kotlin.</p>" },
    { objectID: "50717002", parent_id: 50717001, comment_text: "Is this still open?" },
  ] }, "50716606");
  assert.equal(jobs.length, 1);
  assert.deepEqual([jobs[0].company, jobs[0].title, jobs[0].remote], ["Acme", "Senior Android Engineer | Berlin or REMOTE (EU)", true]);
  assert.equal(jobs[0].url, "https://news.ycombinator.com/item?id=50717001");
});

test("Adzuna and Jooble (keyed)", () => {
  const adzuna = parseAdzuna({ results: [
    { id: "4810001", title: "Senior <strong>Android</strong> Developer", created: "2026-12-01T00:00:00Z", description: "Kotlin&hellip;",
      redirect_url: "https://www.adzuna.de/land/ad/4810001?se=x&amp;v=1", company: { display_name: "Zalando" }, location: { display_name: "Berlin" },
      salary_min: 70000, salary_max: 90000 },
    { id: "4810004", title: "No link" },
  ] });
  assert.equal(adzuna.length, 1);
  assert.deepEqual([adzuna[0].title, adzuna[0].url, adzuna[0].salary], ["Senior Android Developer", "https://www.adzuna.de/land/ad/4810001?se=x&v=1", "70,000–90,000"]);

  const jooble = parseJooble({ totalCount: 1, jobs: [{ id: 99, title: "Android Developer", location: "Kuala Lumpur", snippet: "&nbsp;Kotlin...",
    salary: "", source: "jobstreet.com", type: "Full-time", link: "https://my.jooble.org/desc/99", company: "Grab", updated: "2026-12-02T00:00:00" }] });
  assert.equal(jooble[0].company, "Grab");
  assert.match(jooble[0].attribution!, /jobstreet\.com/);
});

test("company boards: Greenhouse, Lever, Ashby, Workable, Recruitee, Personio", () => {
  const gh = parseGreenhouse({ jobs: [{ id: 101, title: "Senior Android Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/101",
    location: { name: "Berlin, Germany" }, first_published: "2026-12-01T10:00:00-04:00", content: "&lt;p&gt;Kotlin&lt;/p&gt;" }] }, "acme", "Acme");
  assert.deepEqual([gh[0].id, gh[0].description, gh[0].company], ["greenhouse:acme:101", "Kotlin", "Acme"]);

  const lever = parseLever([{ id: "lv-1", text: "Lead Mobile Engineer", categories: { location: "Amsterdam", allLocations: ["Amsterdam"] }, country: "NL",
    workplaceType: "hybrid", createdAt: 1796000000000, hostedUrl: "https://jobs.lever.co/beta/lv-1", openingPlain: "Lead.", descriptionBodyPlain: "Kotlin.",
    lists: [{ text: "Requirements", content: "<li>Compose</li>" }] }], "beta", "Beta");
  assert.equal(lever[0].location, "Amsterdam, NL");
  assert.equal(lever[0].description, "Lead.\n\nKotlin.\n\nRequirements\n• Compose");

  const ashby = parseAshby({ jobs: [
    { id: "a1", title: "Android Developer", location: "Remote", isRemote: true, isListed: true, publishedAt: "2026-12-01T00:00:00Z",
      jobUrl: "https://jobs.ashbyhq.com/gamma/a1", descriptionPlain: "Kotlin", address: { postalAddress: { addressCountry: "Germany" } } },
    { id: "a2", title: "Hidden", isListed: false, jobUrl: "https://jobs.ashbyhq.com/gamma/a2" },
  ] }, "gamma", "Gamma");
  assert.equal(ashby.length, 1);
  assert.deepEqual([ashby[0].remote, ashby[0].location], [true, "Remote, Germany"]);

  const workable = parseWorkable({ name: "Apna", jobs: [{ title: "Android Developer", shortcode: "5211B21BC2", telecommuting: true,
    url: "https://apply.workable.com/j/5211B21BC2", published_on: "2026-12-01", locations: [{ city: "Kuala Lumpur", country: "Malaysia", hidden: false }],
    description: "<p>Kotlin</p>" }] }, "apna", "");
  assert.deepEqual([workable[0].company, workable[0].location, workable[0].remote], ["Apna", "Kuala Lumpur, Malaysia; Remote", true]);

  const recruitee = parseRecruitee({ offers: [{ id: 7, title: "Android Engineer", careers_url: "https://fastned.recruitee.com/o/android",
    location: "Amsterdam, Netherlands", remote: false, published_at: "2026-12-01 10:00:00 UTC", description: "<p>Kotlin</p>", requirements: "<ul><li>5y</li></ul>",
    salary: { min: "60000", max: "75000", currency: "EUR", period: "year" } }] }, "fastned", "Fastned");
  assert.deepEqual([recruitee[0].salary, recruitee[0].description], ["60000–75000 EUR year", "Kotlin\n• 5y"]);

  const personio = parsePersonio(`<?xml version="1.0" encoding="UTF-8"?>
<workzag-jobs>
  <position>
    <id>2623782</id><subcompany>Teamative</subcompany><office>Stuttgart</office>
    <additionalOffices><office>Berlin</office></additionalOffices>
    <department>Engineering</department><recruitingCategory>Tech</recruitingCategory>
    <name>Senior Android Developer (m/w/d)</name>
    <jobDescriptions>
      <jobDescription><name>Your tasks</name><value><![CDATA[<ul><li>Build our app in Kotlin &amp; Compose</li></ul>]]></value></jobDescription>
    </jobDescriptions>
    <employmentType>permanent</employmentType><seniority>experienced</seniority><schedule>full-time</schedule>
    <yearsOfExperience>5-7</yearsOfExperience><keywords>Android,Kotlin</keywords><occupation>software</occupation>
    <createdAt>2026-12-01T08:58:57+00:00</createdAt>
  </position>
</workzag-jobs>`, "teamative", "Teamative");
  assert.equal(personio.length, 1);
  assert.deepEqual(
    [personio[0].title, personio[0].location, personio[0].url],
    ["Senior Android Developer (m/w/d)", "Stuttgart, Berlin", "https://teamative.jobs.personio.de/job/2623782"],
  );
  assert.equal(personio[0].description, "permanent · full-time · experienced · 5-7\n\nYour tasks\n• Build our app in Kotlin & Compose");

  assert.deepEqual(tokenGuesses("N26 GmbH"), ["n26", "n26gmbh", "n26-gmbh"]);
  assert.deepEqual(tokenGuesses("Mercedes-Benz Tech Innovation"), ["mercedesbenztechinnovation", "mercedes-benz-tech-innovation", "mercedes"]);
});

test("places map to countries; Jooble picks the right site and key", () => {
  assert.equal(countryForPlace("Dubai"), "ae");
  assert.equal(countryForPlace("Abu Dhabi, UAE"), "ae");
  assert.equal(countryForPlace("Kuala Lumpur"), "my");
  assert.equal(countryForPlace("KL"), "my");
  assert.equal(countryForPlace("Cyberjaya, Selangor"), "my");
  assert.equal(countryForPlace("Berlin"), "de");
  assert.equal(countryForPlace("Chennai"), "in");
  assert.equal(countryForPlace("Atlantis"), undefined);
  assert.ok(inCountry("Dubai Internet City", "ae"));
  assert.ok(inCountry("Petaling Jaya, Selangor", "my"));
  assert.ok(!inCountry("Beirut, Lebanon", "ae"));
  assert.ok(!inCountry("Klagenfurt", "my"), "kl only as a whole word");
  assert.ok(openTo("Dubai", "ae"));
  assert.ok(openTo("GCC", "ae"));

  const env = { JOOBLE_KEYS: "my:K1,ae:K2" } as NodeJS.ProcessEnv;
  assert.deepEqual(joobleTarget("my", env), { host: "my.jooble.org", key: "K1" });
  assert.deepEqual(joobleTarget("ae", env), { host: "ae.jooble.org", key: "K2" });
  assert.equal(joobleTarget("de", env), null);
  assert.deepEqual(joobleTarget("de", { ...env, JOOBLE_API_KEY: "G" }), { host: "jooble.org", key: "G" });
  assert.equal(joobleTarget("de", { JOOBLE_API_KEY: "G", JOOBLE_HOST: "my.jooble.org" }), null, "a Malaysia key isn't used for Germany");
  assert.deepEqual(joobleTarget(undefined, { JOOBLE_API_KEY: "G", JOOBLE_HOST: "https://my.jooble.org/" }), { host: "my.jooble.org", key: "G" });
});

test("more remote boards: We Work Remotely, Working Nomads, Real Work From Anywhere, NoDesk", () => {
  const wwr = parseWeWorkRemotely(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel>
<title>We Work Remotely: Remote jobs in design, programming, marketing and more</title>
<item>
  <title>Toggl: Senior Android Engineer</title>
  <region>Anywhere in the World</region>
  <category>Full-Stack Programming</category>
  <description>&lt;p&gt;&lt;strong&gt;Headquarters:&lt;/strong&gt; Tallinn&lt;/p&gt;&lt;p&gt;Kotlin &amp;amp; Compose&lt;/p&gt;</description>
  <pubDate>Fri, 04 Dec 2026 21:41:10 +0000</pubDate>
  <guid>https://weworkremotely.com/remote-jobs/toggl-senior-android-engineer</guid>
  <link>https://weworkremotely.com/remote-jobs/toggl-senior-android-engineer</link>
</item>
<item><title>No link</title></item>
</channel></rss>`);
  assert.equal(wwr.length, 1);
  assert.deepEqual(
    [wwr[0].id, wwr[0].company, wwr[0].title, wwr[0].location, wwr[0].postedAt],
    ["weworkremotely:toggl-senior-android-engineer", "Toggl", "Senior Android Engineer", "Remote (Anywhere in the World)", "2026-12-04T21:41:10.000Z"],
  );
  assert.equal(wwr[0].description, "Headquarters: Tallinn\n\nKotlin & Compose");

  const wn = parseWorkingNomads([
    { url: "https://www.workingnomads.com/job/go/2068767/", title: "Senior Android Developer", description: "<p>Kotlin</p>", company_name: "Lemon.io",
      category_name: "Development", tags: "android, kotlin,mobile", location: "Europe, LATAM, APAC, the U.S., Canada", pub_date: "2026-12-03T07:15:02-05:00" },
    { title: "no url" },
  ]);
  assert.equal(wn.length, 1);
  assert.deepEqual([wn[0].id, wn[0].tags, wn[0].location], ["workingnomads:2068767", ["android", "kotlin", "mobile"], "Remote (Europe, LATAM, APAC, the U.S., Canada)"]);

  const rwfa = parseRealWorkFromAnywhere(`<rss><channel><title>Remote Jobs - Real Work From Anywhere</title>
<item>
  <title><![CDATA[Android Developer (Remote) at MEYA HOLDINGS LTD]]></title>
  <description><![CDATA[<p>Build our <b>Kotlin</b> app.</p>]]></description>
  <link>https://www.realworkfromanywhere.com/jobs/android-developer-remote-meya-holdings-ltd-4379</link>
  <guid>https://www.realworkfromanywhere.com/jobs/android-developer-remote-meya-holdings-ltd-4379</guid>
  <pubDate>Tue, 24 Nov 2026 15:28:47 GMT</pubDate>
  <author><![CDATA[MEYA HOLDINGS LTD]]></author>
  <enclosure url="https://img.realworkfromanywhere.com/meya.jpg" type="image/jpeg" length="0" />
</item></channel></rss>`);
  assert.deepEqual([rwfa[0].title, rwfa[0].company, rwfa[0].description], ["Android Developer", "MEYA HOLDINGS LTD", "Build our Kotlin app."]);

  const nd = parseNoDesk(`<rss><channel><item>
  <title>Senior Mobile Engineer - (Contract) at Bounteous</title>
  <description>Bounteous is a global AI Services firm…</description>
  <pubDate>Fri, 04 Dec 2026 21:00:04 +0200</pubDate>
  <guid>https://nodesk.co/remote-jobs/bounteous-senior-mobile-engineer-contract/</guid>
  <link>https://nodesk.co/remote-jobs/bounteous-senior-mobile-engineer-contract/</link>
</item></channel></rss>`);
  assert.deepEqual([nd[0].id, nd[0].title, nd[0].company], ["nodesk:bounteous-senior-mobile-engineer-contract", "Senior Mobile Engineer - (Contract)", "Bounteous"]);

  assert.deepEqual(splitAt("Data at Scale Engineer at Acme"), { role: "Data at Scale Engineer", company: "Acme" });
  assert.deepEqual(splitAt("Engineer"), { role: "Engineer", company: "" });
  assert.equal(parseRss("<rss><channel></channel></rss>").length, 0);

  // Region texts these boards use.
  assert.ok(openTo("Anywhere in the World", "my"));
  assert.ok(openTo("Worldwide only", "ae"));
  assert.ok(!openTo("USA Only", "my"));
  assert.ok(!openTo("Europe Only", "my"));
  assert.ok(openTo("Europe Only", "de"));
  assert.ok(openTo("Europe, LATAM, APAC, the U.S., Canada", "in"));
});
