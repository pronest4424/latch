// Docs: Markdown files in content/docs/<slug>.md with a small frontmatter block (title, description, group, order).
// Rendered on the server with `marked`. Raw HTML in the Markdown is escaped, never injected. Fenced blocks with the
// info string "embed <name>" become live React embeds (gas, contracts, tests, limitations).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Marked, type Tokens } from "marked";

export const DOC_GROUPS = ["Start", "Concepts", "Console", "Contracts", "Tools", "Security", "Project"] as const;
export type DocGroup = (typeof DOC_GROUPS)[number];
export const EMBEDS = ["gas", "contracts", "tests", "limitations"] as const;
export type EmbedName = (typeof EMBEDS)[number];

export type DocMeta = { slug: string; title: string; description: string; group: DocGroup; order: number };
export type Doc = DocMeta & { body: string };
export type TocItem = { id: string; text: string; depth: 2 | 3 };
export type Segment = { kind: "html"; html: string } | { kind: "embed"; name: EmbedName | string };
export type SearchEntry = DocMeta & { headings: { id: string; text: string }[]; text: string };

const DIR = join(process.cwd(), "content", "docs");
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;

let cache: Doc[] | null = null;

function parseFrontmatter(raw: string, slug: string): Doc {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) throw new Error(`content/docs/${slug}.md: missing frontmatter`);
  const fm: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([a-zA-Z]+):\s*(.*)$/.exec(line.trim());
    if (kv) fm[kv[1]] = kv[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  const group = (DOC_GROUPS as readonly string[]).includes(fm.group) ? (fm.group as DocGroup) : "Project";
  return {
    slug,
    title: fm.title || slug,
    description: fm.description || "",
    group,
    order: Number(fm.order) || 99,
    body: m[2].replace(/\r\n/g, "\n"),
  };
}

/** docs/spec.md is published as /docs/spec straight from the repository file, so there is one copy to keep right. */
function specDoc(): Doc[] {
  try {
    const raw = readFileSync(join(process.cwd(), "docs", "spec.md"), "utf8").replace(/\r\n/g, "\n");
    return [
      {
        slug: "spec",
        title: "Protocol spec",
        description: "The single source of truth for Latch schemes, digests, contracts, factories, keyfiles and chains.",
        group: "Tools",
        order: 6,
        body: raw.replace(/^#\s+[^\n]*\n+/, ""),
      },
    ];
  } catch {
    return [];
  }
}

/** Every doc, in navigation order (group, then order, then title). Re-read on each call in development. */
export function allDocs(): Doc[] {
  if (cache && process.env.NODE_ENV === "production") return cache;
  let files: string[] = [];
  try {
    files = readdirSync(DIR).filter((f) => f.endsWith(".md"));
  } catch {
    files = [];
  }
  const docs = files
    .map((f) => f.slice(0, -3))
    .filter((s) => SLUG_RE.test(s))
    .map((slug) => parseFrontmatter(readFileSync(join(DIR, `${slug}.md`), "utf8"), slug))
    .concat(specDoc())
    .sort((a, b) => DOC_GROUPS.indexOf(a.group) - DOC_GROUPS.indexOf(b.group) || a.order - b.order || a.title.localeCompare(b.title));
  cache = docs;
  return docs;
}

export function docMetas(): DocMeta[] {
  return allDocs().map((d) => ({ slug: d.slug, title: d.title, description: d.description, group: d.group, order: d.order }));
}

export function getDoc(slug: string): Doc | null {
  if (!SLUG_RE.test(slug)) return null;
  return allDocs().find((d) => d.slug === slug) ?? null;
}

export function neighbours(slug: string): { prev: DocMeta | null; next: DocMeta | null } {
  const list = docMetas();
  const i = list.findIndex((d) => d.slug === slug);
  return { prev: i > 0 ? list[i - 1] : null, next: i >= 0 && i < list.length - 1 ? list[i + 1] : null };
}

export function groupedDocs(): { group: DocGroup; docs: DocMeta[] }[] {
  const list = docMetas();
  return DOC_GROUPS.map((group) => ({ group, docs: list.filter((d) => d.group === group) })).filter((g) => g.docs.length > 0);
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function slugify(text: string) {
  return (
    text
      .toLowerCase()
      .replace(/<[^>]*>/g, "")
      .replace(/&[a-z]+;/g, "")
      .replace(/[^a-z0-9\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 64) || "section"
  );
}

function plain(md: string) {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#+\s*/gm, "")
    .replace(/[*_>|]/g, " ")
    .replace(/-{3,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const EMBED_RE = /^```embed[ \t]*([a-z-]*)[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;

/** Markdown → HTML segments with embeds split out, plus the h2/h3 table of contents. */
export function renderDoc(body: string): { segments: Segment[]; toc: TocItem[] } {
  const toc: TocItem[] = [];
  const used = new Map<string, number>();
  const uniqueId = (base: string) => {
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  };

  const md = new Marked({ gfm: true });
  md.use({
    renderer: {
      heading(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, token: Tokens.Heading) {
        const inner = this.parser.parseInline(token.tokens);
        const id = uniqueId(slugify(token.text));
        const depth = Math.min(Math.max(token.depth, 2), 4);
        if (depth === 2 || depth === 3) toc.push({ id, text: plain(token.text), depth });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}">${inner}</a></h${depth}>\n`;
      },
      html(token: Tokens.HTML | Tokens.Tag) {
        return escapeHtml(token.text);
      },
      link(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, token: Tokens.Link) {
        const inner = this.parser.parseInline(token.tokens);
        const href = token.href.trim();
        if (/^(javascript|data|vbscript):/i.test(href)) return inner;
        const external = /^https?:\/\//i.test(href);
        const title = token.title ? ` title="${escapeHtml(token.title)}"` : "";
        return `<a href="${escapeHtml(href)}"${title}${external ? ' rel="noreferrer" target="_blank"' : ""}>${inner}</a>`;
      },
      table(this: { parser: unknown }, token: Tokens.Table) {
        // Wrap tables so they scroll sideways on phones instead of the page.
        const cell = (c: Tokens.TableCell, tag: "th" | "td") =>
          `<${tag}${c.align ? ` style="text-align:${c.align}"` : ""}>${(this.parser as { parseInline: (t: Tokens.Generic[]) => string }).parseInline(c.tokens)}</${tag}>`;
        const head = `<tr>${token.header.map((c) => cell(c, "th")).join("")}</tr>`;
        const rows = token.rows.map((r) => `<tr>${r.map((c) => cell(c, "td")).join("")}</tr>`).join("");
        return `<div class="table-wrap"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });

  const segments: Segment[] = [];
  let last = 0;
  for (const m of body.matchAll(EMBED_RE)) {
    const before = body.slice(last, m.index);
    if (before.trim()) segments.push({ kind: "html", html: md.parse(before, { async: false }) });
    segments.push({ kind: "embed", name: (m[1] || m[2].trim()).toLowerCase() });
    last = (m.index ?? 0) + m[0].length;
  }
  const rest = body.slice(last);
  if (rest.trim()) segments.push({ kind: "html", html: md.parse(rest, { async: false }) });
  return { segments, toc };
}

/** Index for the client-side search dialog and the MCP search tool. */
export function searchIndex(): SearchEntry[] {
  return allDocs().map((d) => {
    const { toc } = renderDoc(d.body);
    const { body, ...meta } = d;
    return { ...meta, headings: toc.map((t) => ({ id: t.id, text: t.text })), text: plain(body.replace(EMBED_RE, " ")).slice(0, 6000) };
  });
}

/** Simple ranked search: every query word must appear in the title, headings, description or text. */
export function searchDocs(query: string, limit = 8) {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 12);
  if (!words.length) return [];
  return searchIndex()
    .map((e) => {
      const title = e.title.toLowerCase();
      const heads = e.headings.map((h) => h.text.toLowerCase()).join(" \n ");
      const desc = e.description.toLowerCase();
      const text = e.text.toLowerCase();
      let score = 0;
      for (const w of words) {
        const s = (title.includes(w) ? 8 : 0) + (heads.includes(w) ? 4 : 0) + (desc.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0);
        if (!s) return null;
        score += s;
      }
      const at = text.indexOf(words[0]);
      const snippet = at >= 0 ? `${at > 60 ? "…" : ""}${e.text.slice(Math.max(0, at - 60), at + 160)}…` : e.description;
      return { slug: e.slug, title: e.title, group: e.group, url: `/docs/${e.slug}`, snippet, score };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
