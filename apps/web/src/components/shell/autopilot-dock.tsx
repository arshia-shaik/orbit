"use client";

import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, ArrowRight, CheckCircle2, Hand, Loader2, Play, RotateCcw, ShieldCheck, Square, X } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";

import { STEPS, useAutopilot } from "@/lib/autopilot";
import { cn } from "@/lib/format";

import { Button } from "../ui/primitives";

/** Floating narrator for the guided demo. Renders nothing while idle. */
export function AutopilotDock() {
  const a = useAutopilot();
  const visible = a.status !== "idle";
  const step = STEPS[a.step];
  const elapsed = a.facts.startedAt && a.facts.finishedAt ? (a.facts.finishedAt - a.facts.startedAt) / 1000 : null;
  const upcoming = STEPS[a.step + 1];
  const { status, next } = a;

  // Presenter shortcut: the right arrow (or a clicker's "next") advances a paused step. Approval is click-only.
  useEffect(() => {
    if (status !== "paused") return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); next(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [status, next]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="region" aria-label="Guided demo" aria-live="polite"
          initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 24, scale: 0.98 }}
          transition={{ type: "spring", stiffness: 380, damping: 32 }}
          className="fixed bottom-5 left-1/2 z-50 w-[min(620px,calc(100vw-24px))] -translate-x-1/2 lg:left-[calc(50%+116px)]"
        >
          <div className={cn("relative overflow-hidden rounded-2xl border bg-surface/95 shadow-[0_24px_64px_-24px_rgba(0,0,0,0.7)] backdrop-blur-xl",
            a.status === "awaiting-approval" ? "border-warning/50" : a.status === "error" ? "border-critical/50" : a.status === "done" ? "border-good/40" : "border-border-strong")}>

            {/* progress */}
            <div className="relative flex gap-1 px-4 pt-3.5">
              {STEPS.map((s, i) => (
                <div key={s.key} className="h-1 flex-1 overflow-hidden rounded-full bg-surface-3" title={s.title}>
                  <motion.div className={cn("h-full rounded-full", a.status === "error" && i === a.step ? "bg-critical" : i === a.step && a.status === "awaiting-approval" ? "bg-warning" : "bg-accent")}
                    initial={false} animate={{ width: i < a.step || a.status === "done" || (i === a.step && a.status === "paused") ? "100%" : i === a.step ? "55%" : "0%" }}
                    transition={{ duration: 0.5 }} />
                </div>
              ))}
            </div>

            <div className="relative flex items-start gap-3.5 px-4 pb-4 pt-3">
              <div className={cn("mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border",
                a.status === "awaiting-approval" ? "border-warning/40 bg-warning/10 text-warning"
                  : a.status === "error" ? "border-critical/40 bg-critical/10 text-critical"
                  : a.status === "done" ? "border-good/40 bg-good/10 text-good" : "border-accent/30 bg-accent/10 text-accent")}>
                {a.status === "awaiting-approval" ? <Hand className="h-4 w-4" />
                  : a.status === "error" ? <AlertTriangle className="h-4 w-4" />
                  : a.status === "done" || a.status === "paused" ? <CheckCircle2 className="h-4 w-4" />
                  : a.status === "stopped" ? <Square className="h-3.5 w-3.5" />
                  : <Loader2 className="h-4 w-4 animate-spin" />}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-[0.12em] text-faint">
                  Guided demo · step {a.step + 1}/{STEPS.length} · {step.route}
                  <span className="ml-auto normal-case tracking-normal">{a.status === "running" ? "working…" : "live API · nothing scripted"}</span>
                </div>
                <AnimatePresence mode="wait">
                  <motion.div key={`${a.step}-${a.status}-${a.narration}`} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }}>
                    <div className="mt-1 text-[15px] font-semibold tracking-tight text-text">
                      {a.status === "error" ? "The demo stopped on a real error" : a.status === "stopped" ? "Demo stopped" : step.title}
                    </div>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-text-2">
                      {a.status === "error" ? a.error : a.status === "stopped" ? "Everything completed so far is persisted, continue manually from the incident workbench." : a.narration}
                    </p>
                  </motion.div>
                </AnimatePresence>

                {a.status === "done" && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <Fact label="End-to-end" value={elapsed ? `${elapsed.toFixed(1)} s` : "-"} />
                    <Fact label="Detection latency" value={a.facts.incident?.detection_latency_ms != null ? `${Math.round(a.facts.incident.detection_latency_ms)} ms` : "-"} />
                    <Fact label="Rows accounted" value={String(a.facts.plan?.validation.accounting?.input_rows ?? "-")} />
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {a.status === "paused" && upcoming && (
                    <>
                      <Button variant="primary" size="sm" onClick={a.next} autoFocus>
                        Next: {upcoming.title} <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                      <span className="text-[11px] text-faint">or press →</span>
                    </>
                  )}
                  {a.status === "awaiting-approval" && (
                    <Button variant="primary" size="sm" onClick={a.approve}>
                      <ShieldCheck className="h-3.5 w-3.5" /> Approve &amp; execute
                    </Button>
                  )}
                  {(a.status === "running" || a.status === "paused" || a.status === "awaiting-approval") && (
                    <Button variant="ghost" size="sm" onClick={a.stop}><Square className="h-3 w-3" /> Stop</Button>
                  )}
                  {a.facts.incident && (a.status === "done" || a.status === "error" || a.status === "stopped") && (
                    <Link href={`/incidents/${a.facts.incident.id}`} className="text-xs font-medium text-accent hover:underline">
                      Open {a.facts.incident.id} →
                    </Link>
                  )}
                  {(a.status === "done" || a.status === "error" || a.status === "stopped") && (
                    <>
                      <Button variant="secondary" size="sm" className="ml-auto" onClick={a.start}><RotateCcw className="h-3 w-3" /> Run again</Button>
                      <Button variant="ghost" size="icon" onClick={a.dismiss} aria-label="Close guided demo"><X className="h-4 w-4" /></Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface-2 px-2.5 py-2">
      <div className="text-[10px] uppercase tracking-wider text-faint">{label}</div>
      <div className="mt-0.5 text-[15px] font-semibold tabular text-text">{value}</div>
    </div>
  );
}

/** Launch button used in the top bar and the Mission Control hero. */
export function AutopilotButton({ className, size = "sm", label = "Guided demo", variant = "outline" }: {
  className?: string; size?: "sm" | "md" | "lg"; label?: string; variant?: "outline" | "primary" | "secondary";
}) {
  const a = useAutopilot();
  const busy = a.status === "running" || a.status === "paused" || a.status === "awaiting-approval";
  return (
    <Button size={size} variant={variant} className={className} onClick={a.start} disabled={busy}>
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
      {busy ? "Demo in progress" : label}
    </Button>
  );
}
