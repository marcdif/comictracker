import "dotenv/config";
import { pool } from "./db/pool";
import { migrate } from "./db/migrate";
import { listSellEntries } from "./db/sell.repo";
import { SaleTier, SellEntry } from "./db/types";

/**
 * One-time pre-fill of the Sell page from the collection review: the key
 * issues with their estimated values per copy (raw, decent-to-good
 * condition), the series to sell as run lots, and notes on catalog entries
 * worth double-checking. Only issues with no tier yet are touched (notes only
 * where an issue has none), so re-running it never overwrites your edits.
 *
 * Usage: npm run seed-sale-info [-- --dry-run]
 */

interface Seed {
  /** Series title exactly as cataloged (compared case-insensitively, trimmed). */
  series: string;
  issue: number;
  tier: SaleTier | null;
  low?: number;
  high?: number;
  note?: string;
}

const KEYS: Seed[] = [
  { series: "The Incredible Hulk May 81", issue: 271, tier: "key", low: 75, high: 300, note: "1st Rocket Raccoon in a regular comic." },
  { series: "The Uncanny X--Men Jan 79", issue: 129, tier: "key", low: 150, high: 500, note: "1st Kitty Pryde & Emma Frost. Cataloged as Jan 79; the cover date is Jan 1980." },
  { series: "The Amazing Spider-Man May 84", issue: 252, tier: "key", low: 75, high: 250, note: "1st black costume." },
  { series: "The Amazing Spider-Man Sept 63", issue: 52, tier: "key", low: 75, high: 250, note: "Cataloged as Sept 63, but #52 is Sept 1967. Check the cover." },
  { series: "X-Factor Jul 86", issue: 6, tier: "key", low: 75, high: 200, note: "1st full Apocalypse." },
  { series: "The Amazing Spider-Man Apr 92", issue: 361, tier: "key", low: 50, high: 150, note: "1st Carnage. Check it isn't a 2nd printing." },
  { series: "The Mighty Thor Nov 83", issue: 337, tier: "key", low: 50, high: 150, note: "1st Beta Ray Bill." },
  { series: "The Avengers June 79", issue: 196, tier: "key", low: 50, high: 150, note: "1st full Taskmaster." },
  { series: "Daredevil Aug 66", issue: 19, tier: "key", low: 40, high: 150, note: "Silver Age." },
  { series: "Marvel Comics Limited Series Wolverine 1982", issue: 1, tier: "key", low: 40, high: 120, note: "1982 limited series (Claremont/Miller)." },
  { series: "Black Panther 1976", issue: 1, tier: "key", low: 40, high: 100, note: "Kirby." },
  { series: "The Avengers July 85", issue: 257, tier: "key", low: 30, high: 80, note: "1st Nebula." },
  { series: "Tales of the Teen Titans July 84", issue: 44, tier: "key", low: 30, high: 80, note: "1st Nightwing." },
  { series: "Teenage Mutant Ninja Turtles Adventures Mar 89", issue: 1, tier: "key", low: 30, high: 80, note: "Archie ongoing series #1." },
  { series: "The Amazing Spider-Man Dec 69", issue: 79, tier: "key", low: 15, high: 80, note: "Silver Age." },
  { series: "The Amazing Spider-Man May 92", issue: 362, tier: "key", low: 15, high: 80, note: "Carnage." },
  { series: "The Amazing Spider-Man June 92", issue: 363, tier: "key", low: 15, high: 80, note: "Carnage." },
  { series: "Green Lantern Co-Starring Green Arrow Octt", issue: 80, tier: "key", low: 25, high: 60, note: "Neal Adams art (1970)." },
  { series: "The Eternals July 76", issue: 1, tier: "key", low: 15, high: 60, note: "Kirby." },
  { series: "The Mighty Thor Feb 1962", issue: 161, tier: "key", low: 15, high: 60, note: "Cataloged as Feb 1962, but #161 is Feb 1969." },
  { series: "The Mighty Thor July 70", issue: 178, tier: "key", low: 15, high: 60 },
  { series: "Daredevil June 70", issue: 88, tier: "key", low: 15, high: 60 },
  { series: "Machine Man 1978", issue: 1, tier: "key", low: 15, high: 60 },
  { series: "The Uncanny X--Men 1979", issue: 128, tier: "key", low: 15, high: 60 },
  { series: "X--Men Oct 80", issue: 138, tier: "key", low: 15, high: 60 },
  { series: "X-Men Oct 81", issue: 150, tier: "key", low: 15, high: 60 },
  { series: "The Uncanny X--Men Late Sept 90", issue: 268, tier: "key", low: 15, high: 60, note: "Jim Lee." },
  { series: "Captain America 1986", issue: 323, tier: "key", low: 15, high: 40, note: "1st John Walker (Super-Patriot)." },
  { series: "Captain America Nov 86", issue: 323, tier: "key", low: 15, high: 40, note: "1st John Walker (Super-Patriot)." },
  { series: "Marvel Super Heroes Secret Wars May 84", issue: 1, tier: "key", low: 15, high: 40 },
  // Notes only: catalog entries that look more valuable than they are.
  { series: "X--Men June 71", issue: 70, tier: null, note: "1971 X-Men issues are reprints, worth much less than the date suggests." },
  { series: "Gambit Sept 86", issue: 1, tier: null, note: "Oracle Comics, not the Marvel Gambit." },
  { series: "X-Force (Rare) Aug 1991", issue: 1, tier: null, note: "Almost certainly the common polybagged edition with a card, not rare." },
];

/** Series to sell as run lots, matched against the start of the series title. */
const RUNS: RegExp[] = [
  /^daredevil\b/i,
  /^fantastic four\b/i,
  /^captain america\b/i,
  /^the mighty thor\b/i,
  /^(the invincible )?iron man\b/i,
  /^(the )?avengers\b/i,
  /^the uncanny x--men\b/i,
  /^(the )?new mutants\b/i,
  /^rom\b/i,
  /^the micronauts\b/i,
  /^kazar\b/i,
  /^the warlord\b/i,
  /^the nam\b/i,
  /^moon knight\b/i,
  /^the defenders\b/i,
  /^the omega men\b/i,
  /^(the )?legion of super[- ]heroes\b/i,
  /^g\.i\. joe\b/i,
  /^watchman\b/i,
  /^camelot 3000\b/i,
  /^v for vendetta\b/i,
  /^uncle scrooge\b/i,
  /^mickey mouse\b/i,
];
const RUN_LOW = 2;
const RUN_HIGH = 5;

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const keyOf = (series: string, issue: number) => `${norm(series)}#${issue}`;

async function upsert(e: SellEntry, seed: Omit<Seed, "series" | "issue">) {
  // COALESCE keeps anything already set, so this only fills gaps.
  await pool.query(
    `INSERT INTO issue_sale_info (series_fk, issue, tier, est_low, est_high, note) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE tier = COALESCE(tier, ?), est_low = COALESCE(est_low, ?), est_high = COALESCE(est_high, ?),
                             note = COALESCE(note, ?)`,
    [
      e.series_id,
      e.issue,
      ...[seed.tier, seed.low ?? null, seed.high ?? null, seed.note ?? null],
      ...[seed.tier, seed.low ?? null, seed.high ?? null, seed.note ?? null],
    ]
  );
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  await migrate();
  const entries = await listSellEntries();
  const byKey = new Map(entries.map((e) => [keyOf(e.series, e.issue), e]));

  let keys = 0;
  let notes = 0;
  const unmatched: string[] = [];
  const seeded = new Set<SellEntry>();
  for (const seed of KEYS) {
    const entry = byKey.get(keyOf(seed.series, seed.issue));
    if (!entry) {
      unmatched.push(`${seed.series} #${seed.issue}`);
      continue;
    }
    seeded.add(entry);
    if (seed.tier && entry.tier) continue; // already sorted by hand
    if (!dryRun) await upsert(entry, entry.tier ? { tier: null, note: seed.note } : seed);
    if (seed.tier) keys += 1;
    else notes += 1;
  }

  let runs = 0;
  let runCopies = 0;
  for (const entry of entries) {
    if (seeded.has(entry) || entry.tier || !RUNS.some((re) => re.test(entry.series.trim()))) continue;
    if (!dryRun) await upsert(entry, { tier: "run", low: RUN_LOW, high: RUN_HIGH });
    runs += 1;
    runCopies += entry.copies;
  }

  const verb = dryRun ? "Would mark" : "Marked";
  console.log(`${verb} ${keys} key issues and ${runs} run issues (${runCopies} copies); added ${notes} catalog notes.`);
  if (unmatched.length) {
    console.log(`Not found in the inventory (renamed, moved, or already sold):\n  ${unmatched.join("\n  ")}`);
  }
}

main()
  .then(() => pool.end())
  .catch((err) => {
    console.error("Failed to seed sale info:", err);
    process.exit(1);
  });
