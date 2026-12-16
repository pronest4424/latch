// Builds the Merkle tree of one week's allocations and writes the week file that holders claim from.
//
//   npx tsx scripts/rewards/build-merkle.ts <allocations.json> [--out rewards/week-XX.json] [--generated-at ISO]
//
// Input  {week, token, totalAmount, allocations: {address: amountBaseUnits}, generatedAt?}  (from snapshot.ts)
// Output {week, root, token, total, totalAmount, generatedAt, claims: {address: {amount, proof[]}}}
//   - addresses EIP-55, claims sorted by address, amounts as decimal strings; zero allocations are dropped
//   - `total` is the sum of all claims, the exact amount to pass to publishWeek(week, root, total)
//   - generatedAt comes from --generated-at, else the input's generatedAt, else now; with either of the first
//     two the output is byte-for-byte reproducible from the input
// Prints the root, the total and the output path.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildWeek, type AllocationsFile } from "./merkle";

function usage(code: number): never {
  console.log(`usage: npx tsx scripts/rewards/build-merkle.ts <allocations.json> [--out <file>] [--generated-at <ISO time>]

Reads {week, token, totalAmount, allocations: {address: amountBaseUnits}} and writes
rewards/week-XX.json (or --out) with the root and every holder's proof.`);
  process.exit(code);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) usage(args.length === 0 ? 1 : 0);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const v = args[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`${name} needs a value`);
    args.splice(i, 2);
    return v;
  };
  const out = flag("--out");
  const generatedAtFlag = flag("--generated-at");
  if (args.length !== 1) usage(1);

  const input = JSON.parse(readFileSync(args[0], "utf8")) as AllocationsFile;
  let generatedAt = generatedAtFlag ?? input.generatedAt;
  if (!generatedAt) {
    generatedAt = new Date().toISOString();
    console.warn("note: no generatedAt in the input and no --generated-at; using the current time");
  }
  if (Number.isNaN(Date.parse(generatedAt))) throw new Error(`generatedAt is not a date: ${generatedAt}`);

  const { week } = buildWeek(input, generatedAt);
  const path = out ?? join("rewards", `week-${String(week.week).padStart(2, "0")}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(week, null, 2) + "\n");

  const dust = BigInt(week.totalAmount) - BigInt(week.total);
  console.log(`week     ${week.week}`);
  console.log(`root     ${week.root}`);
  console.log(`total    ${week.total} (publishWeek amount)${dust > BigInt(0) ? `, dust ${dust} not distributed` : ""}`);
  console.log(`claims   ${Object.keys(week.claims).length}`);
  console.log(`written  ${path}`);
}

try {
  main();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
