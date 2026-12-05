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
  ae: { name: "United Arab Emirates", aliases: ["uae", "u.a.e", "emirates"], regions: ["middle east", "mena", "emea", "gcc", "gulf"] },
  jp: { name: "Japan", regions: ["asia", "apac"] },
  au: { name: "Australia", regions: ["apac", "oceania", "anz"] },
  nz: { name: "New Zealand", regions: ["apac", "oceania", "anz"] },
  ca: { name: "Canada", regions: ["north america", "americas"] },
  us: { name: "United States", aliases: ["usa", "u.s."], regions: ["north america", "americas"] },
};

/** Cities and states people search by, so "Dubai" or "Kuala Lumpur" sets the country filter. */
const PLACES: Record<string, string[]> = {
  my: ["kuala lumpur", "kl", "selangor", "petaling jaya", "cyberjaya", "putrajaya", "shah alam", "subang jaya", "penang", "george town", "johor bahru", "johor", "kota kinabalu", "kuching", "ipoh", "melaka", "malacca"],
  ae: ["dubai", "abu dhabi", "sharjah", "ajman", "ras al khaimah", "fujairah", "al ain", "difc", "dubai internet city", "dubai silicon oasis"],
  de: ["berlin", "munich", "münchen", "hamburg", "frankfurt", "cologne", "köln", "stuttgart", "düsseldorf", "dusseldorf", "leipzig", "dresden", "nuremberg", "nürnberg", "karlsruhe", "bonn", "hannover", "bremen"],
  nl: ["amsterdam", "rotterdam", "utrecht", "the hague", "den haag", "eindhoven", "delft", "groningen", "haarlem", "leiden"],
  in: ["chennai", "bengaluru", "bangalore", "hyderabad", "pune", "mumbai", "delhi", "new delhi", "gurgaon", "gurugram", "noida", "kochi", "coimbatore", "ahmedabad", "kolkata", "trivandrum", "thiruvananthapuram"],
  sg: ["singapore"],
  gb: ["london", "manchester", "edinburgh", "cambridge", "bristol"],
};

/** The country a place name belongs to ("Dubai" → ae), if we know it. */
export function countryForPlace(place: string | undefined): string | undefined {
  if (!place) return undefined;
  const p = place.toLowerCase().trim();
  for (const [code, places] of Object.entries(PLACES)) if (places.some((x) => containsWord(p, x))) return code;
  for (const [code, c] of Object.entries(COUNTRIES)) if ([c.name, ...(c.aliases ?? [])].some((x) => containsWord(p, x.toLowerCase()))) return code;
  return undefined;
}

/** Whether a job's location text is in [country]: its name, aliases or one of its cities. */
export function inCountry(locationText: string, country: string): boolean {
  const c = COUNTRIES[country];
  if (!c) return false;
  const text = locationText.toLowerCase();
  return [c.name, ...(c.aliases ?? []), ...(PLACES[country] ?? [])].some((w) => containsWord(text, w.toLowerCase()));
}

export function countryName(code: string | undefined): string | undefined {
  return code ? COUNTRIES[code.toLowerCase()]?.name : undefined;
}

export const knownCountries = (): string[] => Object.keys(COUNTRIES);

// Longest first, so "anywhere in the world" goes before "anywhere".
const WORLDWIDE = ["anywhere in the world", "work from anywhere", "all countries", "any location", "worldwide", "anywhere", "global", "remote", "international", "in the world"];
const FILLER = new Set(["only", "in", "the", "of", "and", "or", "from", "fully"]);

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
  if (words.some((w) => containsWord(text, w)) || inCountry(text, country.toLowerCase())) return true;
  // Text naming only other places ("USA", "Americas only") is closed; text that is just "Remote"/"Worldwide" is open.
  const stripped = WORLDWIDE.reduce((t, w) => t.split(w).join(" "), text).replace(/[^a-z]+/g, " ").trim();
  return stripped.split(" ").every((w) => w === "" || FILLER.has(w));
}

function containsWord(text: string, word: string): boolean {
  if (word.length <= 3) return new RegExp(`(^|[^a-z])${word.replace(/[.]/g, "\\.")}([^a-z]|$)`).test(text);
  return text.includes(word);
}
