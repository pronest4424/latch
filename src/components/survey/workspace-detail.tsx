"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { isAddress } from "viem";
import { PageTitle } from "@/components/console-shell";
import { Button, ButtonLink, Field, Hex, Input, Note, Panel, Select, Textarea } from "@/components/ui";
import { useStore } from "@/lib/client/store";
import type { StoredInspectionLike } from "./types";
import { explorer } from "@/lib/latch/chains";
import { MANUAL_STATUSES, STATUSES, type Plan, type Workspace } from "@/lib/plan";
import { PlanSteps, RecipeList, RiskList } from "./plan-view";
import { ScoreRuler } from "./score-ruler";
import { StatusMark, StatusTrack } from "./status-track";
import { ago } from "./recent-inspections";
import { wsFetch } from "./ws-api";

export function WorkspaceDetail({ id }: { id: string }) {
  const router = useRouter();
  const token = useStore((s) => s.workspaceToken);
  const keys = useStore((s) => s.keys);
  const [ws, setWs] = useState<Workspace | null>(null);
  const [ins, setIns] = useState<StoredInspectionLike | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [controller, setController] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await wsFetch<{ workspace: Workspace; inspection: StoredInspectionLike | null }>(`/api/workspaces/${id}`);
      setWs(d.workspace);
      setIns(d.inspection);
      setNotes(d.workspace.notes);
      setController(d.workspace.controller ?? "");
      setPlan(d.inspection ? await wsFetch<Plan>(`/api/workspaces/${id}/plan`) : null);
      setState("ready");
    } catch (e) {
      const m = (e as Error).message;
      setError(m);
      setState(m.startsWith("No workspace") ? "missing" : "error");
    }
  }, [id]);

  useEffect(() => {
    if (!token) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [token, load]);

  async function act(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setMsg(null);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const patch = (body: object, done: string) =>
    act(done, async () => {
      await wsFetch<Workspace>(`/api/workspaces/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      await load();
      setMsg(done);
    });

  if (state === "loading") return <p className="text-paper-dim">Loading workspace…</p>;
  if (state === "missing")
    return (
      <>
        <PageTitle title="Workspace not found" lede="There is no workspace with this id in this browser. Workspaces are private to the browser that made them." />
        <ButtonLink href="/console/workspaces" variant="line">
          Back to workspaces
        </ButtonLink>
      </>
    );
  if (state === "error" || !ws) return <Note tone="error">{error}</Note>;

  const overrides = keys.length ? { key: "done" as const } : undefined;
  const recipe = plan?.recipes.find((r) => r.key === plan.recommended);

  return (
    <>
      <PageTitle
        title={ws.name}
        lede={
          <>
            <Hex value={ws.address} chars={8} href={explorer(ws.network, "address", ws.address)} /> on {ws.network}. Updated {ago(ws.updatedAt)}.
          </>
        }
        actions={
          <>
            <Button
              variant="solid"
              size="sm"
              disabled={!!busy}
              onClick={() =>
                act("reinspect", async () => {
                  const d = await wsFetch<{ workspace: Workspace }>(`/api/workspaces/${id}/inspect`, { method: "POST" });
                  await load();
                  setMsg(`Re-inspected. Status: ${STATUSES.find((s) => s.key === d.workspace.status)?.label}. Reports less than a minute apart are reused.`);
                })
              }
            >
              {busy === "reinspect" ? "Reading the chain…" : "Re-inspect"}
            </Button>
            {ws.inspectionId && (
              <ButtonLink variant="line" size="sm" href={`/console/inspections/${ws.inspectionId}`}>
                Full report
              </ButtonLink>
            )}
          </>
        }
      />
      <div aria-live="polite" className="mb-4 space-y-2 empty:hidden">
        {msg && <Note tone="ok">{msg}</Note>}
        {error && <Note tone="error">{error}</Note>}
      </div>

      <Panel title="Status" note={<StatusMark status={ws.status} />}>
        <StatusTrack status={ws.status} />
        <p className="mt-3 text-sm text-paper-dim">{STATUSES.find((s) => s.key === ws.status)?.text}</p>
      </Panel>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
        <Panel title="Latest inspection" note={ins ? `Block ${ins.block}, ${ago(ins.checkedAt)}` : undefined}>
          {ins ? (
            <>
              <ScoreRuler score={ins.score} />
              <p className="mt-3">{ins.summary}</p>
              <p className="mt-2 text-sm text-paper-dim">
                {ins.findings.filter((f) => f.level === "critical").length} critical, {ins.findings.filter((f) => f.level === "high").length} high,{" "}
                {ins.findings.filter((f) => f.level === "medium").length} medium findings.{" "}
                <Link className="underline underline-offset-4" href={`/console/inspections/${ins.id}`}>
                  See the authority graph
                </Link>
              </p>
            </>
          ) : (
            <p className="text-paper-dim">No inspection stored. Re-inspect to read the chain.</p>
          )}
        </Panel>
        <Panel title="Track progress">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (controller.trim() && !isAddress(controller.trim())) return setError("The controller or account must be an address.");
              void patch({ controller: controller.trim() || null }, "Saved the controller address.");
            }}
          >
            <Field label="Latch controller or account" hint="The post-quantum contract you hand authority to, once deployed.">
              <Input value={controller} onChange={(e) => setController(e.target.value)} placeholder="0x…" className="font-mono" spellCheck={false} />
            </Field>
            <Button type="submit" size="sm" variant="line" disabled={!!busy}>
              Save address
            </Button>
          </form>
          <Field label="Status (set by hand)" className="mt-4" hint="Enforced and needs recheck are set only by a re-inspection.">
            <Select
              value={MANUAL_STATUSES.includes(ws.status) ? ws.status : ""}
              onChange={(e) => e.target.value && void patch({ status: e.target.value }, "Status saved.")}
              disabled={!!busy}
            >
              {!MANUAL_STATUSES.includes(ws.status) && <option value="">{STATUSES.find((s) => s.key === ws.status)?.label}</option>}
              {MANUAL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUSES.find((x) => x.key === s)?.label}
                </option>
              ))}
            </Select>
          </Field>
        </Panel>
      </div>

      {plan && (
        <>
          <Panel title="Migration plan" note={recipe ? `Recipe: ${recipe.name}` : "No migration needed"} className="mt-6">
            <RecipeList plan={plan} />
            <h3 className="wide mt-6 mb-3 font-semibold">Steps</h3>
            <PlanSteps plan={plan} network={ws.network} overrides={overrides} />
            {overrides && <p className="mt-3 text-sm text-paper-dim">Step 2 shows done because this browser holds {keys.length} post-quantum key{keys.length === 1 ? "" : "s"}.</p>}
          </Panel>
          <Panel title="Remaining risks" className="mt-6">
            <RiskList risks={plan.risks} />
          </Panel>
        </>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
        <Panel title="Notes" note="Private to this browser's workspace">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void patch({ notes }, "Notes saved.");
            }}
          >
            <label htmlFor="ws-notes" className="sr-only">
              Notes
            </label>
            <Textarea id="ws-notes" rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} className="font-sans" />
            <div className="mt-2 flex items-center gap-3">
              <Button type="submit" size="sm" variant="line" disabled={!!busy || notes === ws.notes}>
                Save notes
              </Button>
              <span className="text-xs text-paper-dim tabular-nums">{notes.length} / 4000</span>
            </div>
          </form>
        </Panel>
        <Panel title="Delete">
          <p className="text-sm text-paper-dim">Removes the workspace and its notes. Inspection reports stay public at their links.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {!confirmDelete ? (
              <Button variant="line" size="sm" onClick={() => setConfirmDelete(true)}>
                Delete workspace
              </Button>
            ) : (
              <>
                <Button
                  variant="amber"
                  size="sm"
                  disabled={!!busy}
                  onClick={() =>
                    act("delete", async () => {
                      await wsFetch(`/api/workspaces/${id}`, { method: "DELETE" });
                      router.push("/console/workspaces");
                    })
                  }
                >
                  Yes, delete it
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                  Keep it
                </Button>
              </>
            )}
          </div>
        </Panel>
      </div>
    </>
  );
}
