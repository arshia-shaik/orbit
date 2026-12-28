"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

import { api, ApiError } from "./api";
import type { Execution, Incident, Plan } from "./types";

/**
 * Guided demo ("Autopilot").
 *
 * Drives the *real* recovery workflow one step at a time so a presenter can explain it:
 * every step is an ordinary API call (the same ones the buttons make) and every page it
 * navigates to renders live backend state. Nothing is scripted or mocked.
 *
 * Each step runs as fast as the system allows, then pauses until the presenter clicks
 * "Next" (or presses the right arrow). Approval is never a keypress: it waits for an
 * explicit click on "Approve", because that is the platform's core safety property.
 */

export type StepKey = "inject" | "detect" | "impact" | "investigate" | "validate" | "approve" | "execute" | "done";

export const STEPS: { key: StepKey; title: string; route: string }[] = [
  { key: "inject", title: "Inject a fault", route: "Chaos Lab" },
  { key: "detect", title: "Detect & open an incident", route: "Incident" },
  { key: "impact", title: "Trace downstream impact", route: "Lineage" },
  { key: "investigate", title: "Investigate with evidence", route: "Workbench" },
  { key: "validate", title: "Validate the fix in isolation", route: "Workbench" },
  { key: "approve", title: "Human approval", route: "Workbench" },
  { key: "execute", title: "Execute, verify, resolve", route: "Workbench" },
  { key: "done", title: "Recovered", route: "Mission Control" },
];

export interface AutopilotFacts {
  simulationId?: string;
  incident?: Incident;
  impacted?: number;
  plan?: Plan;
  execution?: Execution;
  investigationMode?: string;
  citations?: number;
  startedAt?: number;
  finishedAt?: number;
}

interface State {
  status: "idle" | "running" | "paused" | "awaiting-approval" | "done" | "error" | "stopped";
  step: number;
  narration: string;
  facts: AutopilotFacts;
  error?: string;
}

interface Ctx extends State {
  start: () => void;
  next: () => void;
  approve: () => void;
  stop: () => void;
  dismiss: () => void;
}

const IDLE: State = { status: "idle", step: 0, narration: "", facts: {} };
const AutopilotContext = createContext<Ctx>({ ...IDLE, start: () => {}, next: () => {}, approve: () => {}, stop: () => {}, dismiss: () => {} });
export const useAutopilot = () => useContext(AutopilotContext);

class Stopped extends Error {}

export function AutopilotProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [state, setState] = useState<State>(IDLE);
  const run = useRef(0); // generation counter: stop() invalidates an in-flight run
  const approval = useRef<((ok: boolean) => void) | null>(null);
  const advance = useRef<(() => void) | null>(null); // resolves the current "Next" pause

  const scrollTo = (id: string) =>
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 350);

  const start = useCallback(async () => {
    const gen = ++run.current;
    const alive = () => { if (run.current !== gen) throw new Stopped(); };
    const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)).then(alive);
    let facts: AutopilotFacts = { startedAt: Date.now() };
    const set = (step: number, narration: string, patch: Partial<AutopilotFacts> = {}, status: State["status"] = "running") => {
      alive();
      facts = { ...facts, ...patch };
      setState({ status, step, narration, facts });
    };
    // show the result of a step, then wait for the presenter to click Next
    const pause = async (step: number, narration: string, patch: Partial<AutopilotFacts> = {}) => {
      await qc.invalidateQueries(); // the presenter explains this screen now, so it must show current state
      set(step, narration, patch, "paused");
      await new Promise<void>((resolve) => { advance.current = resolve; });
      advance.current = null;
      alive();
    };

    try {
      // 1, inject
      set(0, "Generating tomorrow's upstream batches from a fixed seed and injecting duplicate order rows, exactly as a retrying upstream exporter would.");
      router.push("/chaos");
      const sim = await api.simulate("duplicate_orders", "medium", 42);
      set(0, "The batch has landed. ORBIT is running its normal cycle: ingest → contract audit → publish or hold.", { simulationId: sim.id });
      let detail = await api.simulation(sim.id);
      for (let i = 0; i < 120 && !["COMPLETED", "FAILED"].includes(detail.simulation.status); i++) {
        await wait(500);
        detail = await api.simulation(sim.id);
      }
      if (detail.simulation.status !== "COMPLETED") throw new Error(detail.simulation.error_message ?? "Simulation did not complete");
      const incident = detail.incidents[0];
      if (!incident) throw new Error("No incident was detected, the scenario should have produced one.");
      await pause(0, `Fault injected and the platform cycle ran: ${detail.simulation.result?.failed_runs ?? 1} pipeline run failed its contract checks.`, { simulationId: sim.id });

      // 2, detect
      router.push(`/incidents/${incident.id}`);
      await pause(1, `Contract check ${incident.check_id ?? ""} failed, so the whole batch was held: nothing reached clean tables. ${incident.id} opened with severity ${incident.severity}.`,
        { incident });

      // 3, impact
      const trav = await api.traverse(incident.asset_id);
      const impacted = trav.downstream.length;
      router.push(`/lineage?asset=${encodeURIComponent(incident.asset_id)}`);
      await pause(2, `Breadth-first traversal of the lineage graph: ${impacted} downstream assets, through to the executive dashboard, are potentially impacted. Upstream sources stay healthy.`,
        { impacted });

      // 4, investigate
      set(3, "Collecting evidence (failed check, sample records, run history, lineage) and running the investigator. Every claim must cite evidence that exists.");
      router.push(`/incidents/${incident.id}`);
      scrollTo("investigation");
      const inv = await api.investigate(incident.id);
      if (!inv.plan) throw new Error("The investigator did not propose a remediation for this incident.");
      const cites = inv.investigation.grounding?.cited_evidence?.length ?? 0;
      const mode = inv.investigation.engine === "llm" ? "a local LLM (grounding-checked)" : "deterministic rules (no LLM available)";
      await pause(3, `Diagnosis produced by ${mode}, citing ${cites} evidence items. It proposed the allow-listed template ${inv.plan.template}.`,
        { plan: inv.plan, investigationMode: inv.investigation.engine, citations: cites });

      // 5, validate
      set(4, "Running the fix on an isolated copy of the held batch and re-executing every contract check. Production data is untouched.");
      scrollTo("remediation");
      const validated = await api.validatePlan(inv.plan.id);
      if (validated.status !== "VALIDATED") throw new Error(validated.validation.error ?? `Validation ended as ${validated.status}`);
      const acct = validated.validation.accounting ?? {};
      await pause(4, `All blocking checks pass on the candidate, and every input row is accounted for (${acct.input_rows ?? "?"} in → published, collapsed or quarantined). Balanced: no silent loss.`,
        { plan: validated });

      // 6, approve (human)
      await qc.invalidateQueries();
      set(5, "ORBIT never executes a fix on its own. Review the before/after checks and row accounting, then approve.", {}, "awaiting-approval");
      const ok = await new Promise<boolean>((resolve) => { approval.current = resolve; });
      approval.current = null;
      alive();
      if (!ok) throw new Stopped();
      set(5, "Approval recorded in the audit log with your identity.");
      await api.approvePlan(validated.id, "Approved during the guided demo");

      // 7, execute
      set(6, "Snapshotting current partitions for rollback, publishing, replaying downstream models, then re-auditing published data from disk.");
      const ex = await api.executePlan(validated.id);
      if (ex.execution.status !== "SUCCEEDED") throw new Error(ex.execution.error_message ?? `Execution ${ex.execution.status}`);
      await qc.invalidateQueries();
      await pause(6, `Verified: re-audit passed and ${ex.execution.verification?.downstream_runs?.length ?? 0} downstream models rebuilt. ${incident.id} is resolved.`,
        { execution: ex.execution });

      // 8, done
      set(7, "Back to green, and every step is in the append-only audit trail.", { finishedAt: Date.now() }, "done");
      router.push("/");
    } catch (e) {
      if (e instanceof Stopped || run.current !== gen) return;
      const msg = e instanceof ApiError ? `${e.message} (${e.code})` : e instanceof Error ? e.message : String(e);
      setState((s) => ({ ...s, status: "error", error: msg }));
    }
  }, [router, qc]);

  const approve = useCallback(() => approval.current?.(true), []);
  const next = useCallback(() => advance.current?.(), []);
  const stop = useCallback(() => {
    run.current++;
    approval.current?.(false);
    advance.current?.();
    setState((s) => ({ ...s, status: "stopped" }));
  }, []);
  const dismiss = useCallback(() => { run.current++; setState(IDLE); }, []);

  return (
    <AutopilotContext.Provider value={{ ...state, start: () => void start(), next, approve, stop, dismiss }}>
      {children}
    </AutopilotContext.Provider>
  );
}
