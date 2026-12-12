"use client";
// HEY Research Lab's builder record for one Robinhood Chain mainnet contract, beside (never inside) Latch's own
// findings. HEY's rules: its labels in its words, null is "not measured", nothing at all on 404 or error, and the
// project is linked only when HEY says its activity applies to this contract.
import { useEffect, useState } from "react";
import { Mark, Panel } from "@/components/ui";

type Card = {
  hey_project_name: string | null;
  hey_status_label: string | null;
  hey_status_help: string | null;
  activity_applies_to_token: boolean | null;
  shows_verified_builder: boolean | null;
  token_verification_label: string | null;
  latest_meaningful_ship: { title: string; timestamp: string | null; evidence_link: string | null; url: string | null } | null;
  meaningful_ships_30d: number | null;
  latest_change: { summary: string | null; occurred_at: string | null } | null;
  project_link: string | null;
  as_of: string | null;
  disclaimer: string | null;
};

const day = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : null);
const link = "underline decoration-line-strong underline-offset-4 hover:decoration-paper";

export function HeyBuilderCard({
  address,
  title = "Builder record on HEY Research Lab",
  className,
}: {
  address: string;
  title?: string;
  className?: string;
}) {
  const [card, setCard] = useState<Card | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    fetch(`/api/hey/builder?address=${address}`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { card?: Card | null } | null) => setCard(j?.card ?? null))
      .catch(() => {});
    return () => ctl.abort();
  }, [address]);

  if (!card) return null;
  const name = card.hey_project_name ?? "this project";

  if (card.activity_applies_to_token === false) {
    return (
      <Panel title={title} tone="deep" className={className}>
        <p className="text-sm text-paper-dim">
          HEY&rsquo;s record for {name} names a different contract, so HEY&rsquo;s building activity is not shown for this one.
        </p>
      </Panel>
    );
  }

  const ship = card.latest_meaningful_ship;
  const shipHref = ship?.evidence_link ?? ship?.url ?? null;
  return (
    <Panel
      title={title}
      tone="deep"
      className={className}
      note={card.as_of ? `As of ${new Date(card.as_of).toUTCString().replace(" GMT", " UTC")}` : undefined}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{name}</span>
        {card.hey_status_label && <Mark tone="muted">{card.hey_status_label}</Mark>}
        {card.shows_verified_builder && <Mark tone="ok">Verified Builder</Mark>}
      </div>
      {card.hey_status_help && <p className="mt-1 text-sm text-paper-dim">{card.hey_status_help}</p>}

      <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[180px_1fr]">
        <dt className="text-paper-dim">Latest meaningful ship</dt>
        <dd>
          {ship ? (
            <>
              {shipHref ? (
                <a className={link} href={shipHref} target="_blank" rel="noreferrer">
                  {ship.title}
                </a>
              ) : (
                ship.title
              )}
              {day(ship.timestamp) && <span className="text-paper-dim">, {day(ship.timestamp)}</span>}
            </>
          ) : (
            <span className="text-paper-dim">not measured</span>
          )}
        </dd>
        <dt className="text-paper-dim">Meaningful ships, 30 days</dt>
        <dd className="tabular-nums">{card.meaningful_ships_30d ?? <span className="text-paper-dim">not measured</span>}</dd>
        {card.latest_change?.summary && (
          <>
            <dt className="text-paper-dim">Latest change</dt>
            <dd>
              {card.latest_change.summary}
              {day(card.latest_change.occurred_at) && <span className="text-paper-dim">, {day(card.latest_change.occurred_at)}</span>}
            </dd>
          </>
        )}
        {card.token_verification_label && (
          <>
            <dt className="text-paper-dim">Contract</dt>
            <dd>{card.token_verification_label}</dd>
          </>
        )}
      </dl>

      {card.project_link && (
        <p className="mt-3 text-sm">
          <a className={link} href={card.project_link} target="_blank" rel="noreferrer">
            Open {name} on HEY Research Lab
          </a>
        </p>
      )}
      <p className="mt-3 text-xs text-paper-dim">
        {card.disclaimer ?? "HEY reports what a team shipped and how it knows."} Building activity says nothing about which keys control this
        contract, and Latch&rsquo;s exposure score does not use it.
      </p>
    </Panel>
  );
}
