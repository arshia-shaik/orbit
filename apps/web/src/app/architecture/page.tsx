"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight, Bot, Database, FileCheck2, FileInput, FlaskConical, GitBranch, Hand, Inbox, Layers, LayoutDashboard,
  type LucideIcon, Radar, ShieldAlert, ShieldCheck, Workflow, Wrench,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { AutopilotButton } from "@/components/shell/autopilot-dock";
import { Card, CardHeader, PageHeader } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { cn, num } from "@/lib/format";

type Lane = "data" | "control";
interface NodeSpec {
  id: string; lane: Lane; col: number; title: string; sub: string; icon: LucideIcon;
  what: string; guarantees: string[]; code: string[]; live?: { href: string; label: string };
}

/* Every statement below describes code in this repository; paths are relative to apps/api/orbit, except pipelines/ (repo root). */
const NODES: NodeSpec[] = [
  { id: "sources", lane: "data", col: 0, title: "Upstream sources", sub: "5 synthetic systems", icon: FileInput,
    what: "Storefront OLTP, product catalogue, warehouse and payment-processor exports for a fictional retailer. Every table is a pure function of (seed, profile) and every daily batch of (seed, day), so any run can be reproduced exactly.",
    guarantees: ["Deterministic: same seed → byte-identical batches", "Baseline is SHA-256 manifested and re-verified on every reset"],
    code: ["services/generator.py", "services/workspace.py"], live: { href: "/pipelines", label: "Pipelines" } },
  { id: "landing", lane: "data", col: 1, title: "Landing zone", sub: "Parquet as delivered", icon: Inbox,
    what: "Batches land as Parquet files; file mtime is the arrival time used for detection latency. An ingestion ledger keyed by (source, batch_id, sha256) makes re-processing an unchanged batch a no-op.",
    guarantees: ["Idempotent ingestion via the SHA-256 ledger", "Upstream archive enables replay of lost batches"],
    code: ["services/pipelines.py · run_ingestion", "models.py · IngestedBatch"] },
  { id: "raw", lane: "data", col: 2, title: "Raw layer", sub: "immutable copy", icon: Database,
    what: "Every processed batch is copied to raw/ before any check runs, so what upstream actually sent is preserved even when the batch is later held or remediated.",
    guarantees: ["Atomic writes: temp file + os.replace", "Never mutated after write"],
    code: ["services/workspace.py"], live: { href: "/lineage?asset=orders_raw", label: "orders_raw in lineage" } },
  { id: "audit", lane: "data", col: 3, title: "Contract audit gate", sub: "write-audit-publish", icon: FileCheck2,
    what: "Quality checks are generated from YAML data contracts and executed as SQL in DuckDB over the Arrow batch: schema, uniqueness (in-batch and against published data), not-null, null rate, accepted values, ranges, foreign keys and freshness. Any blocking failure holds the whole batch.",
    guarantees: ["The same SQL predicates drive detection and quarantine — they cannot diverge", "1M rows audited by 13 checks in ~0.7 s (docs/benchmarks.md)"],
    code: ["services/contracts.py", "services/quality.py", "pipelines/contracts/*.yaml"], live: { href: "/pipelines/ingest_orders", label: "ingest_orders" } },
  { id: "clean", lane: "data", col: 4, title: "Clean (published)", sub: "one file per batch", icon: Layers,
    what: "Only batches that pass every blocking check are published. One partition file per batch means a remediated batch replaces exactly its own partition.",
    guarantees: ["No partial publication outside an approved remediation", "Re-publish is idempotent"],
    code: ["services/pipelines.py · _ingest_batch"] },
  { id: "models", lane: "data", col: 5, title: "DuckDB models", sub: "4 SQL transformations", icon: Workflow,
    what: "customer_analytics, revenue_mart, executive and inventory dashboards are rebuilt from published data after every cycle, each with a blocking row-count check. When a batch is held they rebuild from the last good data — potentially impacted, not corrupted.",
    guarantees: ["Retries after unexpected errors are recorded as separate runs", "Outputs written atomically"],
    code: ["pipelines/transformations/*.sql", "services/pipelines.py · run_transform"], live: { href: "/pipelines", label: "Transformation runs" } },
  { id: "dash", lane: "data", col: 6, title: "Dashboards", sub: "business impact", icon: LayoutDashboard,
    what: "The executive and inventory dashboards are where bad data would do damage. Severity scoring escalates any incident with a dashboard downstream.",
    guarantees: ["Impact is computed, never assumed"], code: ["services/incidents.py · classify_severity"],
    live: { href: "/lineage?asset=executive_dashboard", label: "executive_dashboard" } },

  { id: "detect", lane: "control", col: 0, title: "Incident detector", sub: "fingerprint + severity", icon: ShieldAlert,
    what: "Failures are grouped by asset × category, fingerprinted (asset:category:columns:batch) so repeats increment a counter instead of re-alerting, and given a deterministic severity with a stored rationale.",
    guarantees: ["Explainable severity: base + blast radius + dashboard impact", "Lost days can be waived with an audited note to stop re-alerting"],
    code: ["services/incidents.py · open_incidents_for_failures"], live: { href: "/incidents", label: "Incidents" } },
  { id: "lifecycle", lane: "control", col: 1, title: "Lifecycle", sub: "10-state machine", icon: Radar,
    what: "Every state change goes through one transition function that rejects illegal edges (HTTP 409) and writes an append-only audit event; the UI only renders server-computed allowed actions and streams changes over SSE.",
    guarantees: ["Safety gates cannot be skipped from the UI", "Every action records who or what performed it"],
    code: ["services/incidents.py · transition", "api/routes/platform.py · /api/events"] },
  { id: "lineage", lane: "control", col: 2, title: "Lineage impact", sub: "BFS · shortest paths", icon: GitBranch,
    what: "A 23-asset dependency graph is traversed breadth-first from every failed asset. Assets are classified FAILED, POTENTIALLY_IMPACTED, HEALTHY or UNKNOWN on every request, so the graph can never be stale.",
    guarantees: ["Distinguishes directly failed from merely downstream", "6 µs on 23 nodes · 10 ms on 5,000 (measured)"],
    code: ["services/lineage.py"], live: { href: "/lineage", label: "Lineage Explorer" } },
  { id: "investigate", lane: "control", col: 3, title: "AI investigator", sub: "evidence-grounded", icon: Bot,
    what: "Evidence (failed checks, sanitised samples, run history, lineage) feeds deterministic rules, then optionally a local Ollama model constrained to a JSON schema at temperature 0. Any answer citing evidence or assets that don't exist is rejected and the rules result is used — and labelled as such.",
    guarantees: ["Untrusted dataset text is delimited and treated as data", "Evaluated on 16 labelled cases + a prompt-injection probe"],
    code: ["services/investigator/*", "evaluate.py"], live: { href: "/investigator", label: "AI Investigator" } },
  { id: "validate", lane: "control", col: 4, title: "Isolated validation", sub: "allow-listed templates", icon: FlaskConical,
    what: "The model can only explain. Fixes come from four deterministic templates (quarantine, dedupe, safe cast, replay) that run on an isolated copy under remediation/<plan>, re-execute every contract check and must account for every input row.",
    guarantees: ["Row accounting must balance — no silent loss", "Unsafe cases (conflicting payloads, >50% invalid) go to manual review"],
    code: ["services/remediation.py · validate"] },
  { id: "approve", lane: "control", col: 5, title: "Human approval", sub: "server-enforced", icon: Hand,
    what: "Execution requires an approved plan. The SHA-256 of the held batch and candidate are pinned at validation and re-checked before execution, so the data a human approved is the data that ships.",
    guarantees: ["Approve/reject recorded with identity and comment", "Hash pinning blocks tampering between approval and execution"],
    code: ["services/remediation.py · approve, _assert_inputs_unchanged"] },
  { id: "execute", lane: "control", col: 6, title: "Execute & verify", sub: "rollback on failure", icon: Wrench,
    what: "Snapshot current partitions, publish the candidate, replay downstream models, then re-audit what is on disk. Any failure restores the snapshot. A unique execution per plan plus an Idempotency-Key make double-clicks harmless.",
    guarantees: ["Verified from disk, not from memory", "Automatic rollback · idempotent execution"],
    code: ["services/remediation.py · execute, _rollback"] },
];

const W = 144, H = 68, STEP = 158, X0 = 16, Y_DATA = 44, Y_CTRL = 292, CANVAS_W = X0 * 2 + STEP * 6 + W, CANVAS_H = 380;
const pos = (n: NodeSpec) => ({ x: X0 + n.col * STEP, y: n.lane === "data" ? Y_DATA : Y_CTRL });

export default function ArchitecturePage() {
  const [sel, setSel] = useState("audit");
  const node = NODES.find((n) => n.id === sel)!;
  const overview = useQuery({ queryKey: ["overview", "all"], queryFn: () => api.overview("all") });
  const k = overview.data?.kpis;

  return (
    <>
      <PageHeader eyebrow="How it works" title="Architecture"
        description="A data plane that refuses to publish bad batches, and a control plane that detects, explains and repairs them — with a human in the loop. Select any component to see what it guarantees and where it lives in the code."
        actions={<AutopilotButton size="md" label="Watch it run" />} />

      <div className="space-y-5">
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <div className="relative mx-auto" style={{ width: CANVAS_W, height: CANVAS_H }}>
              <Edges />
              <LaneLabel y={Y_DATA - 30} label="Data plane" sub="DuckDB · Parquet · write-audit-publish" />
              <LaneLabel y={Y_CTRL - 30} x={X0 + W + 22} label="Control plane" sub="FastAPI · SQLAlchemy · audit log · SSE" />
              {NODES.map((n) => {
                const p = pos(n);
                const Icon = n.icon;
                const on = n.id === sel;
                return (
                  <button key={n.id} onClick={() => setSel(n.id)} aria-pressed={on}
                    className={cn("absolute flex cursor-pointer items-center gap-2.5 rounded-xl border bg-surface px-2.5 text-left transition-all duration-200",
                      on ? "border-accent shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent)_20%,transparent),0_12px_32px_-12px_var(--accent)]"
                        : "border-border-strong hover:-translate-y-0.5 hover:border-accent/50")}
                    style={{ left: p.x, top: p.y, width: W, height: H }}>
                    <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-lg border",
                      n.lane === "data" ? "border-accent-2/30 bg-accent-2/10 text-accent-2" : "border-accent/30 bg-accent/10 text-accent")}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[12px] font-semibold leading-tight text-text">{n.title}</span>
                      <span className="mt-0.5 block text-[10.5px] leading-tight text-muted">{n.sub}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-6 border-t border-border bg-surface-2/50 p-5 lg:grid-cols-[1.4fr_1fr]">
            <div>
              <div className="flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-[0.12em] text-faint">
                {node.lane === "data" ? "Data plane" : "Control plane"} · step {node.col + 1}
              </div>
              <h3 className="mt-1.5 text-lg font-semibold tracking-tight text-text">{node.title}</h3>
              <p className="mt-2 text-[13px] leading-relaxed text-text-2">{node.what}</p>
              {node.live && (
                <Link href={node.live.href} className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
                  See it live: {node.live.label} <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
            <div className="space-y-4">
              <div>
                <div className="mb-2 text-[10.5px] font-medium uppercase tracking-[0.12em] text-faint">Guarantees</div>
                <ul className="space-y-1.5">
                  {node.guarantees.map((g) => (
                    <li key={g} className="flex gap-2 text-[12.5px] text-text-2"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" />{g}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="mb-2 text-[10.5px] font-medium uppercase tracking-[0.12em] text-faint">In the code</div>
                <div className="flex flex-wrap gap-1.5">
                  {node.code.map((c) => <code key={c} className="rounded-md border border-border bg-surface px-2 py-1 font-mono text-[11px] text-text-2">{c}</code>)}
                </div>
              </div>
            </div>
          </div>
        </Card>

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Live platform facts">
          <Fact label="Assets under lineage" value={k ? num(k.monitored_assets) : "—"} note="sources → dashboards" />
          <Fact label="Pipelines" value={k ? num(k.total_pipelines) : "—"} note="5 ingestion · 4 transformation" />
          <Fact label="Contract checks executed" value={k ? num(k.checks_executed) : "—"} note="all time, from check results" />
          <Fact label="Pipeline runs recorded" value={k ? num(k.total_runs) : "—"} note="including retries and failures" />
        </section>

        <section className="grid gap-5 lg:grid-cols-3">
          <Principle title="Knowing when not to automate" body="Conflicting duplicate payloads, non-castable schema drift, unrecoverable missing data and >50% invalid batches are routed to manual review instead of guessed at." />
          <Principle title="The model explains; it never acts" body="LLM output is text that must cite real evidence. Actions come from a deterministic allow-list, validated in isolation, behind human approval." />
          <Principle title="Nothing fake" body="Every number in this console is aggregated from persisted runs, checks and incidents. Benchmarks and evaluation scores are generated by scripts in the repo, not typed in." />
        </section>

        <Card>
          <CardHeader title="Stack" description="Free, local-first, and chosen for a single-machine prototype — see docs/engineering-decisions.md" />
          <div className="grid gap-4 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-4">
            <Stack title="Data" items={["DuckDB", "Parquet (zstd)", "PyArrow", "NumPy", "YAML contracts"]} />
            <Stack title="Backend" items={["Python 3.13", "FastAPI", "Pydantic v2", "SQLAlchemy 2 + Alembic", "SQLite (WAL)", "SSE"]} />
            <Stack title="AI" items={["Ollama (optional, local)", "JSON-schema output", "Grounding validator", "Labelled eval harness"]} />
            <Stack title="Frontend" items={["Next.js 16 · React 19", "TypeScript", "Tailwind v4", "TanStack Query", "React Flow", "Recharts"]} />
          </div>
        </Card>
      </div>
    </>
  );
}

function LaneLabel({ y, x = X0, label, sub }: { y: number; x?: number; label: string; sub: string }) {
  return (
    <div className="absolute flex items-baseline gap-2 whitespace-nowrap" style={{ left: x, top: y }}>
      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-2">{label}</span>
      <span className="text-[11px] text-faint">{sub}</span>
    </div>
  );
}

/** Connectors. Data-plane edges carry a moving dash to show direction of flow. */
function Edges() {
  const cy = (lane: Lane) => (lane === "data" ? Y_DATA : Y_CTRL) + H / 2;
  const across = (lane: Lane) => Array.from({ length: 6 }, (_, i) => `M ${X0 + i * STEP + W} ${cy(lane)} H ${X0 + (i + 1) * STEP}`);
  const auditX = X0 + 3 * STEP + W / 2, detectX = X0 + W / 2, execX = X0 + 6 * STEP + W / 2, cleanX = X0 + 4 * STEP + W / 2;
  const hold = `M ${auditX} ${Y_DATA + H} V 172 H ${detectX} V ${Y_CTRL}`;
  const fix = `M ${execX} ${Y_CTRL} V 200 H ${cleanX + 12} V ${Y_DATA + H}`;
  return (
    <svg className="pointer-events-none absolute inset-0" width={CANVAS_W} height={CANVAS_H} aria-hidden>
      <defs>
        {[["a-data", "var(--accent-2)"], ["a-ctrl", "var(--accent)"], ["a-hold", "var(--critical)"], ["a-fix", "var(--good)"]].map(([id, c]) => (
          <marker key={id} id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={c} />
          </marker>
        ))}
      </defs>
      {across("data").map((d) => <path key={d} d={d} className="arch-flow" stroke="var(--accent-2)" strokeWidth={1.6} fill="none" markerEnd="url(#a-data)" />)}
      {across("control").map((d) => <path key={d} d={d} stroke="var(--accent)" strokeOpacity={0.7} strokeWidth={1.6} fill="none" markerEnd="url(#a-ctrl)" />)}
      <path d={hold} stroke="var(--critical)" strokeWidth={1.5} strokeDasharray="5 4" fill="none" markerEnd="url(#a-hold)" />
      <path d={fix} stroke="var(--good)" strokeWidth={1.5} strokeDasharray="5 4" fill="none" markerEnd="url(#a-fix)" />
      <text x={detectX + 10} y={164} fontSize={10.5} fill="var(--critical)">blocking failure → batch HELD, incident opened</text>
      <text x={execX - 12} y={216} fontSize={10.5} fill="var(--good)" textAnchor="end">approved fix → publish, replay downstream, re-audit</text>
    </svg>
  );
}

function Fact({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Card className="p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-2 text-[24px] font-semibold leading-none tracking-tight tabular text-text">{value}</div>
      <div className="mt-2 text-[11px] text-faint">{note}</div>
    </Card>
  );
}

function Principle({ title, body }: { title: string; body: string }) {
  return (
    <Card className="p-5">
      <h3 className="text-[14px] font-semibold tracking-tight text-text">{title}</h3>
      <p className="mt-2 text-[12.5px] leading-relaxed text-muted">{body}</p>
    </Card>
  );
}

function Stack({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <div className="mb-2 text-[10.5px] font-medium uppercase tracking-[0.12em] text-faint">{title}</div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((i) => <span key={i} className="rounded-md border border-border bg-surface-2 px-2 py-1 text-[11.5px] text-text-2">{i}</span>)}
      </div>
    </div>
  );
}
