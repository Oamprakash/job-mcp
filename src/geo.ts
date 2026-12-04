// Just enough geography to decide whether a remote job's "open to" text includes the user's country.

const COUNTRIES: Record<string, { name: string; aliases?: string[]; regions: string[] }> = {
  de: { name: "Germany", aliases: ["deutschland"], regions: ["europe", "eu", "emea", "dach", "cet"] },
  nl: { name: "Netherlands", aliases: ["holland", "nederland"], regions: ["europe", "eu", "emea", "benelux", "cet"] },
  at: { name: "Austria", regions: ["europe", "eu", "emea", "dach", "cet"] },
  ch: { name: "Switzerland", regions: ["europe", "emea", "dach", "cet"] },
  be: { name: "Belgium", regions: ["europe", "eu", "emea", "benelux", "cet"] },
  fr: { name: "France", regions: ["europe", "eu", "emea", "cet"] },
  es: { name: "Spain", regions: ["europe", "eu", "emea", "cet"] },
  it: { name: "Italy", regions: ["europe", "eu", "emea", "cet"] },
  pl: { name: "Poland", regions: ["europe", "eu", "emea", "cet"] },
  ie: { name: "Ireland", regions: ["europe", "eu", "emea"] },
  gb: { name: "United Kingdom", aliases: ["uk", "england", "britain"], regions: ["europe", "emea"] },
  se: { name: "Sweden", regions: ["europe", "eu", "emea", "nordics"] },
  dk: { name: "Denmark", regions: ["europe", "eu", "emea", "nordics"] },
  fi: { name: "Finland", regions: ["europe", "eu", "emea", "nordics"] },
  no: { name: "Norway", regions: ["europe", "emea", "nordics"] },
  pt: { name: "Portugal", regions: ["europe", "eu", "emea"] },
  in: { name: "India", regions: ["asia", "apac", "south asia"] },
  my: { name: "Malaysia", regions: ["asia", "apac", "southeast asia", "sea", "asean"] },
  sg: { name: "Singapore", regions: ["asia", "apac", "southeast asia", "sea", "asean"] },
  ae: { name: "United Arab Emirates", aliases: ["uae", "dubai", "abu dhabi"], regions: ["middle east", "mena", "emea", "gcc"] },
  jp: { name: "Japan", regions: ["asia", "apac"] },
  au: { name: "Australia", regions: ["apac", "oceania", "anz"] },
  nz: { name: "New Zealand", regions: ["apac", "oceania", "anz"] },
  ca: { name: "Canada", regions: ["north america", "americas"] },
  us: { name: "United States", aliases: ["usa", "u.s."], regions: ["north america", "americas"] },
};

export function countryName(code: string | undefined): string | undefined {
  return code ? COUNTRIES[code.toLowerCase()]?.name : undefined;
}

export const knownCountries = (): string[] => Object.keys(COUNTRIES);

const WORLDWIDE = ["worldwide", "anywhere", "global", "remote", "international", "any location", "all countries"];

/**
 * Whether a remote job whose location text reads like "USA only" or "Europe, APAC" is open to someone in [country].
 * Empty or worldwide text counts as open. Unknown countries are never filtered out.
 */
export function openTo(locationText: string, country: string | undefined): boolean {
  if (!country) return true;
  const c = COUNTRIES[country.toLowerCase()];
  if (!c) return true;
  const text = locationText.toLowerCase().trim();
  if (!text) return true;
  const words = [c.name, ...(c.aliases ?? []), ...c.regions].map((w) => w.toLowerCase());
  if (words.some((w) => containsWord(text, w))) return true;
  // Text naming only other places ("USA", "Americas only") is closed; text that is just "Remote"/"Worldwide" is open.
  const stripped = WORLDWIDE.reduce((t, w) => t.split(w).join(" "), text).replace(/[^a-z]+/g, " ").trim();
  return stripped === "" || stripped === "only";
}

function containsWord(text: string, word: string): boolean {
  if (word.length <= 3) return new RegExp(`(^|[^a-z])${word.replace(/[.]/g, "\\.")}([^a-z]|$)`).test(text);
  return text.includes(word);
}
