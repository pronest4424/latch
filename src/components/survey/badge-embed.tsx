import { Copy, Panel } from "@/components/ui";
import type { NetworkName } from "@/lib/latch/chains";

/** The authority badge for a report, with Markdown and HTML snippets that link back to the inspector. */
export function BadgeEmbed({ site, address, network, reportId, className }: { site: string; address: string; network: NetworkName; reportId?: string; className?: string }) {
  const q = network === "testnet" ? "?network=testnet" : "";
  const img = `${site}/badge/${address}.svg${q}`;
  const link = `${site}/console/inspect?address=${address}&network=${network}`;
  const snippets: [string, string][] = [
    ["Markdown", `[![Latch authority](${img})](${link})`],
    ["HTML", `<a href="${link}"><img src="${img}" alt="Latch authority" height="20"></a>`],
  ];
  return (
    <Panel title="Badge" note="For a README or a website" className={className} id="badge">
      <div className="flex min-h-8 items-center">
        {/* The preview is this report's own badge; the README URL below follows the latest report (cached up to 10 minutes). */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/badge/${address}.svg?network=${network}${reportId ? `&report=${reportId}` : ""}`} alt="Latch authority badge for this report" height={20} />
      </div>
      <p className="mt-2 max-w-3xl text-sm text-paper-dim">
        It shows what the latest report found (ECDSA keys in control, or post-quantum keys only) and the exposure score, from a report at most an hour old;
        image caches can keep the previous one for up to 10 minutes. It describes who holds the keys; it is not a security rating or an audit.
      </p>
      <div className="mt-3 space-y-3">
        {snippets.map(([label, text]) => (
          <div key={label}>
            <div className="mb-1 text-sm font-medium text-paper-dim">{label}</div>
            <div className="flex items-start gap-3 border border-line bg-prussian-ink/60 px-3 py-2">
              <code className="hex min-w-0 flex-1 break-all text-paper">{text}</code>
              <Copy text={text} />
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}
