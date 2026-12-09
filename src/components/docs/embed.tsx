// Live tables inside docs pages, read from the evidence and deployment files at request time.
// Empty files render an honest "not measured yet" / "not deployed yet" line, never placeholder numbers.
import Link from "next/link";
import { evidence } from "@/lib/evidence";
import { deployments } from "@/lib/deployments";
import { explorer, type NetworkName } from "@/lib/latch/chains";

const fmt = new Intl.NumberFormat("en-US");

function Frame({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <figure className="my-6 border border-prussian/25 bg-white/50">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-prussian/20 px-4 py-2">
        <span className="wide text-[0.95rem] font-semibold">{title}</span>
        {note && <span className="text-xs text-prussian/70">{note}</span>}
      </figcaption>
      <div className="px-4 py-3 text-[0.92rem]">{children}</div>
    </figure>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-prussian/80">{children}</p>;
}

const th = "border-b border-prussian/25 py-1.5 pr-4 text-left font-semibold";
const td = "border-b border-prussian/10 py-1.5 pr-4 align-top";

export function DocEmbed({ name, slug }: { name: string; slug: string }) {
  const ev = evidence();
  const updated = ev.updatedAt ? `Updated ${ev.updatedAt.slice(0, 10)}` : undefined;

  if (name === "gas") {
    return (
      <Frame title="Measured gas" note={updated}>
        {ev.gas.length === 0 ? (
          <Empty>Not measured yet. Gas figures appear here once the contract test suite has run and written its results.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse tabular-nums">
              <thead>
                <tr>
                  <th className={th}>Operation</th>
                  <th className={`${th} text-right`}>Gas</th>
                  <th className={th}>Note</th>
                </tr>
              </thead>
              <tbody>
                {ev.gas.map((g) => (
                  <tr key={g.id}>
                    <td className={td}>{g.operation}</td>
                    <td className={`${td} text-right font-mono`}>{fmt.format(g.gas)}</td>
                    <td className={`${td} text-prussian/75`}>{g.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Frame>
    );
  }

  if (name === "contracts") {
    const d = deployments();
    const nets: NetworkName[] = ["testnet", "mainnet"];
    return (
      <Frame title="Deployed contracts" note="From the deployment record in the repository">
        <div className="space-y-4">
          {nets.map((n) => {
            const rows = Object.entries(d[n]?.contracts ?? {});
            return (
              <div key={n}>
                <h4 className="font-semibold">
                  Robinhood Chain {n} <span className="font-normal text-prussian/70">(chain {d[n]?.chainId ?? (n === "mainnet" ? 4663 : 46630)})</span>
                </h4>
                {rows.length === 0 ? (
                  <Empty>Not deployed yet.</Empty>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="mt-1 w-full border-collapse">
                      <thead>
                        <tr>
                          <th className={th}>Contract</th>
                          <th className={th}>Address</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(([name, c]) => (
                          <tr key={name}>
                            <td className={td}>{name}</td>
                            <td className={td}>
                              <a className="hex underline underline-offset-2" href={explorer(n, "address", c!.address)} target="_blank" rel="noreferrer">
                                {c!.address}
                              </a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Frame>
    );
  }

  if (name === "tests") {
    const passed = ev.suites.reduce((a, s) => a + s.passed, 0);
    const failed = ev.suites.reduce((a, s) => a + s.failed, 0);
    return (
      <Frame title="Test runs" note={ev.suites.length ? `${passed} passed, ${failed} failed. ${updated ?? ""}` : undefined}>
        {ev.suites.length === 0 ? (
          <Empty>No test run recorded yet. Suite results appear here once the Foundry tests have run and written their results.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse tabular-nums">
              <thead>
                <tr>
                  <th className={th}>Suite</th>
                  <th className={th}>File</th>
                  <th className={`${th} text-right`}>Passed</th>
                  <th className={`${th} text-right`}>Failed</th>
                </tr>
              </thead>
              <tbody>
                {ev.suites.map((s) => (
                  <tr key={s.name}>
                    <td className={td}>{s.name}</td>
                    <td className={`${td} font-mono text-[0.82rem]`}>{s.file}</td>
                    <td className={`${td} text-right`}>{s.passed}</td>
                    <td className={`${td} text-right ${s.failed ? "font-semibold text-[#b3261e]" : ""}`}>{s.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Frame>
    );
  }

  if (name === "limitations") {
    return (
      <Frame title="Recorded limitations" note={updated}>
        {ev.limitations.length === 0 ? (
          <Empty>
            The evidence file records none yet.{" "}
            {slug === "limitations" ? (
              "The limitations known from the code are described on this page."
            ) : (
              <>
                The limitations known from the code are listed under <Link href="/docs/limitations">Limitations</Link>.
              </>
            )}
          </Empty>
        ) : (
          <ul className="list-[square] space-y-1 pl-5">
            {ev.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        )}
      </Frame>
    );
  }

  return (
    <Frame title={`Unknown embed "${name}"`}>
      <Empty>This block names an embed that does not exist. Use gas, contracts, tests or limitations.</Empty>
    </Frame>
  );
}
