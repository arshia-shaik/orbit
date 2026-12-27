"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ClipboardCheck, Search, ShieldAlert, Wrench } from "lucide-react";
import Link from "next/link";

import { CountUp } from "@/components/ui/count-up";
import { Card, Skeleton } from "@/components/ui/primitives";
import { api } from "@/lib/api";

/**
 * The product in four steps, each with a live, all-time number from the API and a link to the page
 * where that step happens. It explains what ORBIT does and doubles as navigation.
 */
export function HowItWorks() {
  const all = useQuery({ queryKey: ["overview", "all"], queryFn: () => api.overview("all") });
  const incidents = useQuery({ queryKey: ["incidents", "posture"], queryFn: () => api.incidents({ page_size: 200 }) });
  const items = incidents.data?.items ?? [];
  const steps = [
    { n: 1, icon: ClipboardCheck, title: "Check every delivery", value: all.data?.kpis.checks_executed, unit: "checks run",
      body: "Each day's data is tested against its rules before anyone can use it.", href: "/pipelines", cta: "Open" },
    { n: 2, icon: ShieldAlert, title: "Hold bad data back", value: incidents.data?.total, unit: "problems caught",
      body: "A failing delivery never reaches dashboards. It becomes an incident instead.", href: "/incidents", cta: "Open" },
    { n: 3, icon: Search, title: "Explain the cause", value: items.filter((i) => i.status !== "DETECTED").length, unit: "explained",
      body: "Rules diagnose first. AI is consulted only when the rules aren't sure.", href: "/investigator", cta: "Open" },
    { n: 4, icon: Wrench, title: "Fix it, with approval", value: items.filter((i) => i.status === "RESOLVED").length, unit: "fixed & verified",
      body: "Fixes are tested on a copy and only run after a person approves.", href: "/incidents", cta: "Open" },
  ];
  const loading = !all.data || !incidents.data;

  return (
    <section aria-labelledby="how-title">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="how-title" className="font-display text-[19px] font-semibold text-text">How ORBIT works</h2>
        <span className="text-xs text-muted">Live totals since the sandbox was last reset</span>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s) => (
          <li key={s.n}>
            <Link href={s.href} className="group block h-full">
              <Card className="relative flex h-full flex-col p-4 transition-transform duration-300 group-hover:-translate-y-0.5">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-8 w-8 place-items-center rounded-lg border border-accent/30 bg-accent/10 text-accent">
                    <s.icon className="h-4 w-4" />
                  </span>
                  <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-faint">Step {s.n}</span>
                </div>
                <h3 className="mt-3 text-[14.5px] font-semibold text-text">{s.title}</h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{s.body}</p>
                <div className="mt-auto flex items-end justify-between gap-2 pt-4">
                  {loading ? <Skeleton className="h-7 w-24" /> : (
                    <span>
                      <span className="font-display text-[24px] font-semibold leading-none tabular text-text"><CountUp value={s.value ?? 0} /></span>
                      <span className="ml-1.5 text-[11.5px] text-muted">{s.unit}</span>
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent opacity-80 group-hover:opacity-100">
                    {s.cta}<ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </Card>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
