// A tiny, safe Markdown subset for assistant replies: paragraphs, lists, headings, code, bold, links.
// Builds React elements (no HTML injection). Links only to site paths or https URLs.
import Link from "next/link";
import type { ReactNode } from "react";

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${key}-${i++}`;
    if (tok.startsWith("`")) out.push(<code key={k} className="hex bg-white/10 px-1">{tok.slice(1, -1)}</code>);
    else if (tok.startsWith("**")) out.push(<strong key={k}>{inline(tok.slice(2, -2), k)}</strong>);
    else {
      const lm = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)!;
      const href = lm[2];
      if (href.startsWith("/") && !href.startsWith("//")) out.push(<Link key={k} href={href} className="underline decoration-paper-dim underline-offset-4 hover:decoration-paper">{lm[1]}</Link>);
      else if (/^https:\/\//.test(href)) out.push(<a key={k} href={href} target="_blank" rel="noreferrer nofollow" className="underline decoration-paper-dim underline-offset-4 hover:decoration-paper">{lm[1]}</a>);
      else out.push(lm[1]);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function MarkdownLite({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let n = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `b${n++}`;
    if (line.startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={key} className="hex overflow-x-auto border border-line bg-prussian-ink/70 p-3 text-sm">{code.join("\n")}</pre>);
      continue;
    }
    const h = line.match(/^#{1,4}\s+(.*)$/);
    if (h) {
      blocks.push(<p key={key} className="wide font-semibold">{inline(h[1], key)}</p>);
      i++;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ""));
      const cls = "space-y-1 pl-5 marker:text-paper-dim";
      blocks.push(
        ordered ? (
          <ol key={key} className={`list-decimal ${cls}`}>
            {items.map((t, j) => <li key={j}>{inline(t, `${key}-${j}`)}</li>)}
          </ol>
        ) : (
          <ul key={key} className={`list-disc ${cls}`}>
            {items.map((t, j) => <li key={j}>{inline(t, `${key}-${j}`)}</li>)}
          </ul>
        ),
      );
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !lines[i].startsWith("```") && !/^#{1,4}\s/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) para.push(lines[i++]);
    blocks.push(
      <p key={key}>
        {para.flatMap((p, j) => (j ? [<br key={`br${j}`} />, ...inline(p, `${key}-${j}`)] : inline(p, `${key}-${j}`)))}
      </p>,
    );
  }
  return <div className="space-y-3 leading-relaxed">{blocks}</div>;
}
