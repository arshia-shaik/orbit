"use client";

import * as Popover from "@radix-ui/react-popover";
import { useQuery } from "@tanstack/react-query";
import {
  Activity, Bell, Menu, Moon, Search, Sun, X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect, useState, type ReactNode } from "react";

import { api } from "@/lib/api";
import { ago, bizDate, cn, time } from "@/lib/format";
import { useLive } from "@/lib/live";
import { useMounted } from "@/lib/use-mounted";

import { Kbd, Tip } from "../ui/primitives";
import { StatusDot } from "../ui/status";
import { AutopilotButton, AutopilotDock } from "./autopilot-dock";
import { CommandPalette } from "./command-palette";
import { OrbitMark } from "./logo";
import { NAV_GROUPS } from "./nav";


export function AppShell({ children }: { children: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const pathname = usePathname();
  // the drawer belongs to the route it was opened on, so navigating closes it without an effect
  const [navOpenAt, setNavOpenAt] = useState<string | null>(null);
  const mobileNav = navOpenAt === pathname;
  const setMobileNav = (open: boolean) => setNavOpenAt(open ? pathname : null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    // cursor spotlight for .glass surfaces: one listener, CSS does the rest
    const onMove = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.(".glass") as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("pointermove", onMove); };
  }, []);

  return (
    <div className="flex h-full">
      <Sidebar className="hidden lg:flex" />
      {mobileNav && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobileNav(false)} />
          <Sidebar className="relative z-10 flex h-full" onClose={() => setMobileNav(false)} />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onSearch={() => setPaletteOpen(true)} onMenu={() => setMobileNav(true)} />
        <ReadOnlyBanner />
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div key={pathname} className="page-enter mx-auto w-full max-w-[1480px] px-4 py-6 pb-28 sm:px-6 lg:px-8">{children}</div>
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <AutopilotDock />
    </div>
  );
}

/** Mode B (public showcase): make it unmistakable that the data is recorded, not live. */
function ReadOnlyBanner() {
  const { data } = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 10_000 });
  if (!data?.read_only) return null;
  return (
    <div role="status" className="border-b border-warning/30 bg-warning/10 px-4 py-1.5 text-center text-xs text-warning sm:px-6">
      Read-only showcase — you are viewing <b>recorded</b> data from a local ORBIT run. Pipelines are not executing live and actions are disabled.
    </div>
  );
}

function Sidebar({ className, onClose }: { className?: string; onClose?: () => void }) {
  const pathname = usePathname();
  const { connected } = useLive();
  const { data: overview } = useQuery({ queryKey: ["overview", "14d"], queryFn: () => api.overview("14d") });
  const active = overview?.kpis.active_incidents ?? 0;
  return (
    <aside className={cn("w-[240px] shrink-0 flex-col border-r border-border bg-[var(--glass)] backdrop-blur-2xl", className)}>
      <div className="flex h-16 items-center gap-3 px-4">
        <div className="relative">
          <div className="absolute inset-0 rounded-xl bg-accent/40 blur-lg" aria-hidden />
          <OrbitMark className="relative h-8 w-8" />
        </div>
        <div className="leading-none">
          <div className="font-display text-[17px] font-bold tracking-[0.2em] text-text">ORBIT</div>
          <div className="mt-1 text-[10px] tracking-wide text-faint">Data reliability platform</div>
        </div>
        {onClose && (
          <button onClick={onClose} className="ml-auto text-muted" aria-label="Close navigation"><X className="h-4 w-4" /></button>
        )}
      </div>
      <nav className="mt-3 flex flex-col gap-4 px-3" aria-label="Primary">
        {NAV_GROUPS.map((g) => (
        <div key={g.label}>
        <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-faint">{g.label}</div>
        <div className="flex flex-col gap-0.5">
        {g.items.map(({ href, label, icon: Icon }) => {
          const on = href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <Link key={href} href={href} aria-current={on ? "page" : undefined}
              className={cn("group relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-all",
                on ? "bg-[linear-gradient(90deg,color-mix(in_oklab,var(--accent)_16%,transparent),color-mix(in_oklab,var(--accent)_3%,transparent))] text-text shadow-[0_0_0_1px_color-mix(in_oklab,var(--accent)_22%,transparent)_inset]"
                  : "text-muted hover:bg-surface-3/60 hover:text-text")}>
              {on && <span className="absolute -left-3 top-1.5 bottom-1.5 w-[3px] rounded-r bg-accent shadow-[0_0_12px_2px_var(--accent)]" />}
              <Icon className={cn("h-4 w-4 transition-colors", on ? "text-accent drop-shadow-[0_0_6px_var(--accent)]" : "text-faint group-hover:text-text-2")} />
              {label}
              {href === "/incidents" && active > 0 && (
                <span className="ml-auto rounded-md bg-critical/15 px-1.5 py-0.5 text-[10px] font-semibold text-critical tabular">{active}</span>
              )}
              {href === "/chaos" && (
                <span className="ml-auto rounded border border-border px-1 text-[9px] uppercase tracking-wider text-faint">sandbox</span>
              )}
            </Link>
          );
        })}
        </div>
        </div>
        ))}
      </nav>
      <div className="mt-auto space-y-3 p-4">
        <div className="rounded-xl border border-border bg-surface-2/60 p-3">
          <div className="text-[10px] font-medium uppercase tracking-wider text-faint">Workspace</div>
          <div className="mt-1 text-[13px] font-medium text-text">Lumen Commerce</div>
          <div className="text-[11px] text-muted">Sandbox · synthetic data</div>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-muted">
          <StatusDot tone={connected ? "good" : "neutral"} pulse={connected} />
          {connected ? "Live event stream" : "Reconnecting…"}
        </div>
      </div>
    </aside>
  );
}

function TopBar({ onSearch, onMenu }: { onSearch: () => void; onMenu: () => void }) {
  const { data: health, isError } = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 10_000 });
  const { data: overview } = useQuery({ queryKey: ["overview", "14d"], queryFn: () => api.overview("14d") });
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(t); }, []);

  const active = overview?.kpis.active_incidents ?? 0;
  const critical = (overview?.kpis.active_by_severity.CRITICAL ?? 0) + (overview?.kpis.active_by_severity.HIGH ?? 0);
  const sys = isError ? { tone: "critical" as const, label: "API offline" }
    : !health && !overview ? { tone: "neutral" as const, label: "Connecting" }
    : critical > 0 ? { tone: "critical" as const, label: `${active} problem${active === 1 ? "" : "s"} need${active === 1 ? "s" : ""} attention` }
    : active > 0 ? { tone: "warning" as const, label: `${active} open problem${active === 1 ? "" : "s"}` }
    : { tone: "good" as const, label: "Data healthy" };

  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border bg-bg/40 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
      <button onClick={onMenu} className="text-muted lg:hidden" aria-label="Open navigation"><Menu className="h-5 w-5" /></button>
      <div className="hidden items-center gap-2 text-[13px] sm:flex">
        <span className="font-medium text-text">Lumen Commerce</span>
        <span className="text-faint">/</span>
        <span className="text-muted">sandbox</span>
      </div>
      <div className="mx-1 hidden h-5 w-px bg-border md:block" />
      <div className="hidden items-center gap-2 rounded-full border border-border bg-surface px-2.5 py-1 text-xs md:flex">
        <StatusDot tone={sys.tone} pulse={sys.tone === "critical"} />
        <span className="text-text-2">{sys.label}</span>
      </div>
      {health?.workspace.business_date && (
        <Tip content={<span>Business date is the sandbox&apos;s logical clock. Last platform cycle finished {time(health.workspace.last_sync_at)}.</span>}>
          <div className="hidden items-center gap-1.5 text-xs text-muted xl:flex">
            <Activity className="h-3.5 w-3.5 text-faint" />
            Checked {ago(health.workspace.last_sync_at)} · data for
            <span className="font-medium text-text-2">{bizDate(health.workspace.business_date)}</span>
          </div>
        </Tip>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        {health && !health.read_only && <AutopilotButton className="mr-1 max-md:hidden" />}
        <button onClick={onSearch}
          className="flex h-8 w-60 items-center gap-2 whitespace-nowrap rounded-lg border border-border-strong bg-surface-2/60 px-2.5 backdrop-blur text-xs text-muted transition-colors hover:border-border-strong max-sm:w-8 max-sm:justify-center">
          <Search className="h-3.5 w-3.5" />
          <span className="max-sm:hidden">Search assets, incidents…</span>
          <span className="ml-auto max-sm:hidden"><Kbd>Ctrl&nbsp;K</Kbd></span>
        </button>
        <ThemeToggle />
        <Notifications />
      </div>
    </header>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useMounted();
  const dark = !mounted || resolvedTheme !== "light";
  return (
    <Tip content={dark ? "Light theme" : "Dark theme"}>
      <button onClick={() => setTheme(dark ? "light" : "dark")} aria-label="Toggle theme"
        className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface-3 hover:text-text">
        {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>
    </Tip>
  );
}

function Notifications() {
  const { events, unread, markRead } = useLive();
  const { data: history } = useQuery({ queryKey: ["audit", "recent"], queryFn: () => api.audit({ page_size: 25 }) });
  const merged = [...events, ...(history?.items ?? [])]
    .filter((e, i, arr) => arr.findIndex((x) => x.id === e.id) === i)
    .filter((e) => !e.action.startsWith("run.") && !e.action.startsWith("remediation.backup"))
    .slice(0, 20);
  return (
    <Popover.Root onOpenChange={(o) => o && markRead()}>
      <Popover.Trigger asChild>
        <button aria-label="Notifications" className="relative grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface-3 hover:text-text">
          <Bell className="h-4 w-4" />
          {unread > 0 && (
            <span className="absolute right-1 top-1 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-critical px-0.5 text-[9px] font-bold text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-[380px] rounded-xl border border-border-strong bg-surface/95 shadow-card backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-[13px] font-semibold">Activity</span>
            <span className="text-[11px] text-faint">Audit stream · newest first</span>
          </div>
          <ul className="max-h-[420px] overflow-y-auto py-1">
            {merged.length === 0 && <li className="px-4 py-6 text-center text-xs text-muted">No activity yet</li>}
            {merged.map((e) => (
              <li key={e.id} className="px-4 py-2.5 hover:bg-surface-2">
                <Link href={e.incident_id ? `/incidents/${e.incident_id}` : e.simulation_id ? "/chaos" : "/"} className="block">
                  <div className="flex items-center gap-2 text-[11px] text-faint">
                    <span className="font-mono">{e.action}</span>
                    <span className="ml-auto">{ago(e.ts)}</span>
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-xs text-text-2">{e.message}</div>
                  <div className="mt-0.5 text-[10px] text-faint">{e.actor}</div>
                </Link>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
