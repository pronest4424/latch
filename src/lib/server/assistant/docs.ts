import "server-only";
// Keyword search (BM25) over the Markdown docs in content/docs/*.md plus docs/spec.md. The index is rebuilt when
// files change (checked at most every 30 s), so new docs show up without a restart.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export type DocChunk = { slug: string; title: string; heading: string; url: string; text: string };
export type DocHit = { slug: string; title: string; heading: string; url: string; snippet: string; score: number };

type Doc = { slug: string; title: string; url: string; body: string };
type Index = { docs: Doc[]; chunks: DocChunk[]; tf: Map<string, number>[]; len: number[]; df: Map<string, number>; avg: number; sig: string };

const DOCS_DIR = () => resolve(process.cwd(), "content/docs");
const SPEC = () => resolve(process.cwd(), "docs/spec.md");

let index: Index | null = null;
let checkedAt = 0;

const STOP = new Set(
  "a an and are as at be by can do does for from how i if in into is it its me my of on or our so that the their them then there this to was we what when where which who why will with you your".split(" "),
);

export function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[`*_>#|[\]()]/g, " ")
    .split(/[^a-z0-9.\-]+/)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, ""))
    .filter((w) => w.length > 1 && !STOP.has(w));
}

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[`*_]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function stripFrontmatter(md: string): { meta: Record<string, string>; body: string } {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: md };
  const meta: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
  }
  return { meta, body: md.slice(m[0].length) };
}

function listFiles(): { slug: string; path: string; url: string }[] {
  const out: { slug: string; path: string; url: string }[] = [];
  const dir = DOCS_DIR();
  if (existsSync(dir)) {
    const walk = (d: string, prefix: string) => {
      for (const f of readdirSync(d, { withFileTypes: true })) {
        if (f.isDirectory()) walk(join(d, f.name), `${prefix}${f.name}/`);
        else if (f.name.endsWith(".md")) {
          const slug = `${prefix}${f.name.slice(0, -3)}`.replace(/\/index$/, "");
          out.push({ slug, path: join(d, f.name), url: slug === "index" ? "/docs" : `/docs/${slug}` });
        }
      }
    };
    walk(dir, "");
  }
  if (existsSync(SPEC()) && !out.some((f) => f.slug === "spec")) out.push({ slug: "spec", path: SPEC(), url: "/docs/spec" });
  return out;
}

function build(): Index {
  const files = listFiles();
  const sig = files.map((f) => `${f.path}:${statSync(f.path).mtimeMs}`).join("|");
  if (index && index.sig === sig) return index;
  const docs: Doc[] = [];
  const chunks: DocChunk[] = [];
  for (const f of files) {
    const { meta, body } = stripFrontmatter(readFileSync(f.path, "utf8"));
    const title = meta.title || body.match(/^#\s+(.+)$/m)?.[1]?.trim() || f.slug;
    docs.push({ slug: f.slug, title, url: f.url, body });
    // One chunk per ## / ### section; long sections are split into ~1,200 character pieces.
    let heading = title;
    let buf: string[] = [];
    const flush = () => {
      const text = buf.join("\n").trim();
      buf = [];
      if (!text) return;
      const anchor = heading === title ? "" : `#${slugify(heading)}`;
      for (let i = 0; i < text.length; i += 1200) chunks.push({ slug: f.slug, title, heading, url: f.url + anchor, text: text.slice(i, i + 1400) });
    };
    let inCode = false;
    for (const line of body.split(/\r?\n/)) {
      if (line.startsWith("```")) inCode = !inCode;
      const h = !inCode && line.match(/^#{2,3}\s+(.+)$/);
      if (h) {
        flush();
        heading = h[1].trim();
      } else if (!/^#\s/.test(line) || inCode) buf.push(line);
    }
    flush();
  }
  const tf: Map<string, number>[] = [];
  const len: number[] = [];
  const df = new Map<string, number>();
  for (const c of chunks) {
    const m = new Map<string, number>();
    // The title and heading count twice so a section about the query wins over a passing mention.
    const toks = [...tokenize(`${c.title} ${c.heading}`), ...tokenize(`${c.title} ${c.heading}`), ...tokenize(c.text)];
    for (const t of toks) m.set(t, (m.get(t) ?? 0) + 1);
    for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    tf.push(m);
    len.push(toks.length);
  }
  const avg = len.reduce((a, b) => a + b, 0) / Math.max(1, len.length);
  index = { docs, chunks, tf, len, df, avg, sig };
  return index;
}

function current(): Index {
  if (!index || Date.now() - checkedAt > 30_000) {
    checkedAt = Date.now();
    index = build();
  }
  return index;
}

function snippet(text: string, terms: string[]): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\|\s*:?-{3,}:?\s*/g, " ")
    .replace(/\s*\|\s*/g, "; ")
    .replace(/^[;\s]+|[;\s]+$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  const lower = clean.toLowerCase();
  const at = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, at - 120);
  return (start > 0 ? "…" : "") + clean.slice(start, start + 360).trim() + (start + 360 < clean.length ? "…" : "");
}

/** BM25 (k1 = 1.2, b = 0.75) over doc sections. At most one hit per section, best first. */
export function searchDocs(query: string, k = 5): DocHit[] {
  const ix = current();
  const terms = [...new Set(tokenize(query))];
  if (!terms.length || !ix.chunks.length) return [];
  const N = ix.chunks.length;
  const scored = ix.chunks.map((c, i) => {
    let s = 0;
    for (const t of terms) {
      const f = ix.tf[i].get(t);
      if (!f) continue;
      const idf = Math.log(1 + (N - (ix.df.get(t) ?? 0) + 0.5) / ((ix.df.get(t) ?? 0) + 0.5));
      s += idf * ((f * 2.2) / (f + 1.2 * (1 - 0.75 + (0.75 * ix.len[i]) / ix.avg)));
    }
    return { c, s };
  });
  return scored
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, k)
    .map(({ c, s }) => ({ slug: c.slug, title: c.title, heading: c.heading, url: c.url, snippet: snippet(c.text, terms), score: Math.round(s * 100) / 100 }));
}

export function readDoc(slug: string): { slug: string; title: string; url: string; text: string; truncated: boolean } | null {
  const d = current().docs.find((x) => x.slug === slug.replace(/^\/?docs\//, "").replace(/^\//, ""));
  if (!d) return null;
  const max = 24_000;
  return { slug: d.slug, title: d.title, url: d.url, text: d.body.slice(0, max), truncated: d.body.length > max };
}

export function listDocs(): { slug: string; title: string; url: string }[] {
  return current().docs.map(({ slug, title, url }) => ({ slug, title, url }));
}
