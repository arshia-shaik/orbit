"use client";

import { useQuery } from "@tanstack/react-query";
import { BookOpen, CheckCircle2, ExternalLink, XCircle } from "lucide-react";
import { useTheme } from "next-themes";

import { Badge, Card, CardHeader, ErrorState, KeyValue, Mono, PageHeader, Segmented, Skeleton } from "@/components/ui/primitives";
import { API_URL, api } from "@/lib/api";
import { num } from "@/lib/format";
import { useMounted } from "@/lib/use-mounted";

export default function SettingsPage() {
  const s = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const h = useQuery({ queryKey: ["health"], queryFn: api.health });
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useMounted();

  return (
    <>
      <PageHeader eyebrow="Settings" title="Workspace & runtime"
        description="Read-only view of the server configuration. Every value is set through ORBIT_* environment variables (see .env.example)." />
      {s.isError ? <Card><ErrorState error={s.error} retry={() => s.refetch()} /></Card> : (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="System status" />
            <div className="border-t border-border px-5 py-4">
              {!h.data ? <Skeleton className="h-32" /> : (
                <KeyValue items={[
                  ["API", <span key="a" className="inline-flex items-center gap-1.5"><Ok ok={h.data.status === "ok"} />{h.data.status} · v{h.data.version}</span>],
                  ["Database", <span key="d" className="inline-flex items-center gap-1.5"><Ok ok={h.data.database === "ok"} />{h.data.database}</span>],
                  ["Baseline integrity", <span key="b" className="inline-flex items-center gap-1.5"><Ok ok={h.data.baseline === "verified"} />{h.data.baseline}</span>],
                  ["LLM", <span key="l" className="inline-flex items-center gap-1.5"><Ok ok={h.data.llm.available} />{h.data.llm.available ? h.data.llm.model : "rules-based fallback"}</span>],
                  ["Mode", h.data.read_only ? <Badge key="m" tone="warning">read-only showcase</Badge> : <Badge key="m" tone="good">full local demo</Badge>],
                  ["API endpoint", <Mono key="e">{API_URL}</Mono>],
                ]} />
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <a href={`${API_URL}/docs`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs text-text-2 hover:border-border-strong"><BookOpen className="h-3.5 w-3.5" />OpenAPI docs<ExternalLink className="h-3 w-3 text-faint" /></a>
                <a href={`${API_URL}/redoc`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs text-text-2 hover:border-border-strong">ReDoc<ExternalLink className="h-3 w-3 text-faint" /></a>
              </div>
            </div>
          </Card>
          <Card>
            <CardHeader title="Synthetic data profile" description="Deterministic — the same seed reproduces identical batches" />
            <div className="border-t border-border px-5 py-4">
              {!s.data ? <Skeleton className="h-32" /> : (
                <KeyValue items={[
                  ["Seed", <Mono key="s">{s.data.profile.seed}</Mono>],
                  ["Customers", num(s.data.profile.customers)], ["Products", num(s.data.profile.products)],
                  ["Orders (history)", num(s.data.profile.orders)],
                  ["History", `${s.data.profile.history_days} business days from ${s.data.profile.start_date}`],
                  ["Profile fingerprint", <Mono key="f">{s.data.profile.fingerprint}</Mono>],
                  ["Max run retries", s.data.max_run_retries],
                ]} />
              )}
            </div>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title="Data contracts" description="pipelines/contracts/*.yaml — the single source of truth for schema, quality checks and remediation safety" />
            <div className="overflow-x-auto border-t border-border">
              <table className="w-full text-[13px]">
                <thead><tr className="text-left text-[11px] uppercase tracking-wider text-faint">{["Contract", "Version", "Owner", "Cadence", "Columns", "Primary key"].map((x) => <th key={x} className="px-5 py-2.5 font-medium">{x}</th>)}</tr></thead>
                <tbody>
                  {(s.data?.contracts ?? []).map((c) => (
                    <tr key={c.name} className="border-t border-border/70">
                      <td className="px-5 py-2.5 font-mono text-text">{c.name}</td><td className="px-5 py-2.5 text-text-2">v{c.version}</td>
                      <td className="px-5 py-2.5 text-muted">{c.owner}</td><td className="px-5 py-2.5"><Badge>{c.cadence}</Badge></td>
                      <td className="px-5 py-2.5 tabular text-text-2">{c.columns}</td><td className="px-5 py-2.5 font-mono text-text-2">{c.primary_key}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card>
            <CardHeader title="Appearance" />
            <div className="border-t border-border px-5 py-4">
              {mounted && <Segmented value={resolvedTheme === "light" ? "light" : "dark"} onChange={setTheme}
                options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} />}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}

const Ok = ({ ok }: { ok: boolean }) => ok ? <CheckCircle2 className="h-3.5 w-3.5 text-good" /> : <XCircle className="h-3.5 w-3.5 text-muted" />;
