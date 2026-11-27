// Team names: validation, profanity filter, random names.

const MAX = 16;

// Matched anywhere in the normalized name (letters only), so spacing/punctuation/leetspeak don't get around them.
// Kept to terms long/specific enough not to hit normal words.
const ANYWHERE = [
  "nigger", "nigga", "niggr", "nigr", "faggot", "fagot", "fagg", "retard", "tranny", "trannie", "chink", "spick", "kike",
  "wetback", "beaner", "gook", "coon", "raghead", "towelhead", "sandnigg", "porchmonk", "junglebunn", "dyke", "shemale",
  "fuck", "fuk", "fck", "phuck", "motherf", "shit", "sht", "bitch", "biatch", "cunt", "whore", "slut", "pussy", "puss",
  "dick", "cock", "penis", "vagina", "boob", "tits", "titt", "nipple", "dildo", "porn", "rape", "rapist", "molest",
  "pedo", "paedo", "nazi", "hitler", "kkk", "heil", "jizz", "cum", "semen", "anal", "anus", "bastard", "wank", "twat",
  "prick", "bollock", "blowjob", "handjob", "rimjob", "orgasm", "horny", "milf", "hentai", "nsfw", "sex", "incest", "killyourself", "kys",
];
// Short words matched only as whole words (so "Titans", "Assassins", "Cucumber" are fine).
const WHOLE_WORD = ["ass", "asses", "arse", "fag", "fags", "tit", "hoe", "hoes", "nig", "jap", "spic", "homo", "lesbo", "gay", "tard", "cum"];
// Common false positives for the anywhere list.
const ALLOW = ["scunthorpe", "cumulus", "cucumber", "scum", "document", "circumstance", "cockpit", "peacock", "hancock", "dickens", "shiitake",
  "puss in boots", "analog", "analy", "canal", "banal", "sextant", "sussex", "essex", "middlesex", "pedometer", "pedal", "torpedo",
  "therapist", "grape", "drape", "scrape", "rapeseed", "cocktail", "cockatoo", "shuttlecock", "spicy", "kikes"];

const LEET: Record<string, string> = { "0": "o", "1": "i", "!": "i", "|": "i", "3": "e", "4": "a", "@": "a", "5": "s", "$": "s", "7": "t", "+": "t", "8": "b", "9": "g", "6": "g", "2": "z" };

function variants(name: string): { joined: string[]; words: string[][] } {
  let s = name.toLowerCase();
  for (const a of ALLOW) s = s.split(a).join(" ");
  const leet = [...s].map((c) => LEET[c] ?? c).join("");
  const out = new Set<string>();
  for (const v of [s, leet]) {
    const letters = v.replace(/[^a-z ]/g, "");
    out.add(letters);
    out.add(letters.replace(/([a-z])\1+/g, "$1")); // fuuuck → fuck
  }
  const joined = [...out].map((v) => v.replace(/ /g, ""));
  const words = [...out].map((v) => v.split(/\s+/).filter(Boolean));
  return { joined, words };
}

export function isProfane(name: string): boolean {
  const { joined, words } = variants(name);
  if (joined.some((j) => ANYWHERE.some((w) => j.includes(w)))) return true;
  return words.some((ws) => ws.some((w) => WHOLE_WORD.includes(w) || WHOLE_WORD.includes(w.replace(/s$/, ""))));
}

/** Clean and check a player-entered team name. Empty → null (caller generates one). */
export function checkTeamName(raw: unknown): { name: string | null } | { error: string } {
  const name = String(raw ?? "").normalize("NFKC").replace(/[​-‍﻿]/g, "").trim().replace(/\s+/g, " ");
  if (!name) return { name: null };
  if ([...name].length > MAX) return { error: `Team names can be at most ${MAX} characters.` };
  if (!/^[A-Za-z0-9 .'&!?_-]+$/.test(name)) return { error: "Use letters, numbers, spaces and . ' & ! ? _ - only." };
  if (!/[A-Za-z0-9]/.test(name)) return { error: "Team names need at least one letter or number." };
  if (isProfane(name)) return { error: "That name isn't allowed. Pick another one." };
  return { name };
}

const ADJ = ["Crimson", "Silent", "Rapid", "Golden", "Frozen", "Electric", "Shadow", "Lucky", "Cosmic", "Iron", "Neon", "Wild", "Turbo", "Royal", "Savage",
  "Velvet", "Atomic", "Rogue", "Mighty", "Stealthy", "Blazing", "Lunar", "Solar", "Arctic", "Thunder", "Phantom", "Rusty", "Hyper", "Crispy", "Sneaky",
  "Scarlet", "Jade", "Cobalt", "Feral", "Mystic", "Nimble", "Rowdy", "Stormy", "Toasty", "Wicked", "Zesty", "Fuzzy", "Brave", "Clever", "Dizzy",
  "Epic", "Funky", "Gritty", "Jolly", "Swift"];
const NOUN = ["Falcons", "Rockets", "Wolves", "Comets", "Vipers", "Goats", "Titans", "Otters", "Dragons", "Pistons", "Ravens", "Boosters", "Krakens", "Llamas", "Hornets",
  "Panthers", "Yetis", "Cobras", "Wombats", "Sharks", "Badgers", "Turbines", "Geckos", "Bisons", "Phoenixes", "Pandas", "Mantas", "Lynxes", "Hawks", "Moose",
  "Owls", "Foxes", "Bears", "Eagles", "Jaguars", "Orcas", "Rhinos", "Coyotes", "Ferrets", "Gorillas", "Hyenas", "Iguanas", "Koalas", "Lemurs", "Meerkats",
  "Narwhals", "Pumas", "Raptors", "Squids", "Walruses"];

/**
 * `count` random "Adjective Noun" names. No adjective or noun is used twice, and none that already appears in a
 * `taken` name (any word, case-insensitive). Falls back to "Team N" if the word lists run out.
 */
export function teamNames(count: number, taken: string[] = [], rand: () => number = Math.random): string[] {
  const usedWords = new Set(taken.flatMap((t) => t.toLowerCase().split(/\s+/)));
  const usedNames = new Set(taken.map((t) => t.toLowerCase()));
  const shuffle = (xs: string[]) => { const a = xs.filter((w) => !usedWords.has(w.toLowerCase())); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const adj = shuffle(ADJ), noun = shuffle(NOUN);
  const out: string[] = [];
  for (let i = 0, n = 1; out.length < count; i++) {
    let name: string;
    if (i < adj.length && i < noun.length) name = `${adj[i]} ${noun[i]}`;
    else { do name = `Team ${n++}`; while (usedNames.has(name.toLowerCase())); }
    usedNames.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}
