#!/usr/bin/env node
// Source lines of code for Solidity files: lines that still hold code after removing comments (//, ///, /* */,
// /** */) and blank lines. Prints a Markdown table; used for docs/audit/AUDIT-SCOPE.md.
//   node scripts/sloc.mjs contracts/src/A.sol contracts/src/B.sol ...
import { readFileSync } from "node:fs";

function sloc(src) {
  let out = "";
  let i = 0;
  let inBlock = false;
  let inStr = null;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (inBlock) {
      if (c === "*" && n === "/") (inBlock = false), (i += 2);
      else (out += c === "\n" ? "\n" : ""), i++;
      continue;
    }
    if (inStr) {
      out += c;
      if (c === "\\") (out += n ?? ""), (i += 2);
      else (inStr = c === inStr ? null : inStr), i++;
      continue;
    }
    if (c === "/" && n === "*") (inBlock = true), (i += 2);
    else if (c === "/" && n === "/") while (i < src.length && src[i] !== "\n") i++;
    else (inStr = c === '"' || c === "'" ? c : null), (out += c), i++;
  }
  const lines = src.split("\n").length;
  return { lines, sloc: out.split("\n").filter((l) => l.trim().length > 0).length };
}

const files = process.argv.slice(2);
let total = 0;
let totalLines = 0;
console.log("| File | Lines | SLOC |\n|---|---:|---:|");
for (const f of files) {
  const r = sloc(readFileSync(f, "utf8"));
  total += r.sloc;
  totalLines += r.lines;
  console.log(`| \`${f.replace(/^contracts\//, "")}\` | ${r.lines} | ${r.sloc} |`);
}
console.log(`| **Total** | ${totalLines} | **${total}** |`);
