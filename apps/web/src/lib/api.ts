import type {
  AIDecision, AIPolicy, AISummary, DryRun,
  AssetDetail, AuditEvent, Health, Incident, IncidentDetail, Investigation, LineageGraph, Overview, Page,
  Pipeline, Plan, Execution, Run, RunDetail, RuntimeSettings, Scenario, Simulation, SimulationDetail, Traversal,
} from "./types";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", "X-Orbit-Actor": "user:demo", ...(init?.headers ?? {}) },
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "network_error", `Cannot reach the ORBIT API at ${API_URL}. Is the backend running?`);
  }
  if (!res.ok) {
    let body: { error?: { code: string; message: string; details?: unknown } } = {};
    try { body = await res.json(); } catch { /* non-JSON error */ }
    throw new ApiError(res.status, body.error?.code ?? "http_error", body.error?.message ?? res.statusText, body.error?.details);
  }
  return res.json() as Promise<T>;
}

const post = <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
  request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body), headers });

export const api = {
  health: () => request<Health>("/api/health"),
  overview: (range: string) => request<Overview>(`/api/overview?range=${range}`),
  settings: () => request<RuntimeSettings>("/api/settings"),
  lineage: () => request<LineageGraph>("/api/lineage"),
  traverse: (id: string) => request<Traversal>(`/api/lineage/${encodeURIComponent(id)}/traverse`),
  asset: (id: string) => request<AssetDetail>(`/api/assets/${encodeURIComponent(id)}`),
  pipelines: () => request<Pipeline[]>("/api/pipelines"),
  pipeline: (id: string) => request<Pipeline>(`/api/pipelines/${encodeURIComponent(id)}`),
  pipelineRuns: (id: string, page = 1, pageSize = 20) =>
    request<Page<Run>>(`/api/pipelines/${encodeURIComponent(id)}/runs?page=${page}&page_size=${pageSize}`),
  run: (id: string) => request<RunDetail>(`/api/runs/${encodeURIComponent(id)}`),
  incidents: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => v !== undefined && v !== "" && q.set(k, String(v)));
    return request<Page<Incident>>(`/api/incidents?${q}`);
  },
  incident: (id: string) => request<IncidentDetail>(`/api/incidents/${encodeURIComponent(id)}`),
  investigate: (id: string) =>
    post<{ investigation: Investigation; plan: Plan | null; incident_status: string }>(`/api/incidents/${id}/investigate`, {}),
  resolve: (id: string, note: string) => post<Incident>(`/api/incidents/${id}/resolve`, { note }),
  validatePlan: (id: string) => post<Plan>(`/api/remediations/${id}/validate`),
  approvePlan: (id: string, comment?: string) => post<Plan>(`/api/remediations/${id}/approve`, { comment }),
  rejectPlan: (id: string, reason: string) => post<Plan>(`/api/remediations/${id}/reject`, { reason }),
  executePlan: (id: string) =>
    post<{ execution: Execution; replayed: boolean; incident_status: string }>(`/api/remediations/${id}/execute`, undefined,
      { "Idempotency-Key": `ui-${id}` }),
  scenarios: () => request<Scenario[]>("/api/simulations/scenarios"),
  simulations: (pageSize = 10) => request<Page<Simulation>>(`/api/simulations?page_size=${pageSize}`),
  simulation: (id: string) => request<SimulationDetail>(`/api/simulations/${id}`),
  simulate: (scenario: string, intensity: string, seed?: number) => post<Simulation>("/api/simulations", { scenario, intensity, seed }),
  reset: () => post<{ business_date: string; batches: number }>("/api/demo/reset"),
  aiPolicy: () => request<AIPolicy>("/api/ai/policy"),
  aiSummary: () => request<AISummary>("/api/ai/summary"),
  aiDecisions: (params: Record<string, string | number | undefined> = {}) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => v !== undefined && v !== "" && q.set(k, String(v)));
    return request<Page<AIDecision>>(`/api/ai/decisions?${q}`);
  },
  aiDryRun: (incidentId: string) => post<DryRun>("/api/ai/dry-run", { incident_id: incidentId }),
  audit: (params: Record<string, string | number> = {}) =>
    request<Page<AuditEvent>>(`/api/audit?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`),
};
