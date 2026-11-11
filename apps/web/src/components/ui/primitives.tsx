"use client";

import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cva, type VariantProps } from "class-variance-authority";
import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { forwardRef, type ComponentProps, type ReactNode } from "react";

import { ApiError } from "@/lib/api";
import { cn } from "@/lib/format";

// ------------------------------------------------------------------ card
export function Card({ className, ...p }: ComponentProps<"div">) {
  return <div className={cn("glass rounded-2xl border border-border shadow-card", className)} {...p} />;
}

export function CardHeader({ title, description, action, className, icon }: {
  title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string; icon?: ReactNode;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-4 px-5 pt-4 pb-3", className)}>
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-[13px] font-semibold tracking-tight text-text">
          {icon}
          {title}
        </h3>
        {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ button
const button = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-[13px] font-medium transition-all " +
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45 " +
    "active:scale-[0.98] cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-[linear-gradient(180deg,color-mix(in_oklab,var(--accent)_100%,white_18%),var(--accent))] text-[#03201c] shadow-[0_0_0_1px_rgba(255,255,255,0.14)_inset,0_8px_24px_-10px_var(--accent)] hover:brightness-110",
        secondary: "bg-surface-3/70 text-text border border-border-strong backdrop-blur hover:bg-surface-3 hover:border-[color-mix(in_oklab,var(--accent)_35%,transparent)]",
        ghost: "text-text-2 hover:bg-surface-3 hover:text-text",
        danger: "bg-critical/12 text-critical border border-critical/30 hover:bg-critical/20",
        outline: "border border-border-strong text-text hover:bg-surface-3",
      },
      size: { sm: "h-7 px-2.5 text-xs", md: "h-8.5 px-3.5", lg: "h-10 px-5 text-sm", icon: "h-8 w-8" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export const Button = forwardRef<HTMLButtonElement, ComponentProps<"button"> & VariantProps<typeof button> & { loading?: boolean }>(
  function Button({ className, variant, size, loading, children, disabled, ...p }, ref) {
    return (
      <button ref={ref} className={cn(button({ variant, size }), className)} disabled={disabled || loading} {...p}>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {children}
      </button>
    );
  },
);

export function ButtonLink({ href, className, variant, size, children }: {
  href: string; className?: string; children: ReactNode;
} & VariantProps<typeof button>) {
  return <Link href={href} className={cn(button({ variant, size }), className)}>{children}</Link>;
}

// ------------------------------------------------------------------ misc
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-surface-3", className)} />;
}

export function Badge({ className, children, tone = "neutral" }: {
  className?: string; children: ReactNode; tone?: "neutral" | "accent" | "accent2" | "good" | "warning" | "serious" | "critical";
}) {
  const tones: Record<string, string> = {
    neutral: "bg-surface-3 text-text-2 border-border",
    accent: "bg-accent/10 text-accent border-accent/25",
    accent2: "bg-accent-2/10 text-accent-2 border-accent-2/25",
    good: "bg-good/10 text-good border-good/25",
    warning: "bg-warning/10 text-warning border-warning/30",
    serious: "bg-serious/10 text-serious border-serious/30",
    critical: "bg-critical/12 text-critical border-critical/30",
  };
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-none", tones[tone], className)}>
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-border-strong bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">{children}</kbd>;
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("font-mono text-[12px] text-text-2", className)}>{children}</span>;
}

export function Tip({ content, children, side = "top" }: { content: ReactNode; children: ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <TooltipPrimitive.Root delayDuration={150}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={6}
          className="z-50 max-w-xs rounded-lg border border-border-strong bg-surface-3 px-2.5 py-1.5 text-xs text-text shadow-card">
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size = "md" }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" className="inline-flex rounded-xl border border-border-strong bg-surface-2/70 p-0.5 backdrop-blur">
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={cn("rounded-md font-medium transition-colors cursor-pointer",
            size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
            value === o.value ? "bg-surface-3 text-text shadow-[0_0_0_1px_var(--border-strong),0_4px_12px_-6px_rgba(0,0,0,0.6)]" : "text-muted hover:text-text")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ states
export function EmptyState({ title, description, icon, action, className }: {
  title: string; description?: ReactNode; icon?: ReactNode; action?: ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 px-6 py-12 text-center", className)}>
      <div className="mb-1 grid h-10 w-10 place-items-center rounded-xl border border-border bg-surface-2 text-muted">
        {icon ?? <Inbox className="h-4.5 w-4.5" />}
      </div>
      <p className="text-sm font-medium text-text">{title}</p>
      {description && <p className="max-w-sm text-xs leading-relaxed text-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry, className }: { error: unknown; retry?: () => void; className?: string }) {
  const e = error instanceof ApiError ? error : null;
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 px-6 py-10 text-center", className)} role="alert">
      <div className="mb-1 grid h-10 w-10 place-items-center rounded-xl border border-critical/30 bg-critical/10 text-critical">
        <AlertTriangle className="h-4.5 w-4.5" />
      </div>
      <p className="text-sm font-medium text-text">{e?.code === "network_error" ? "API unreachable" : "Something went wrong"}</p>
      <p className="max-w-md text-xs leading-relaxed text-muted">{error instanceof Error ? error.message : String(error)}</p>
      {e?.code === "network_error" && (
        <p className="font-mono text-[11px] text-faint">make api   ·   uvicorn orbit.main:app --port 8000</p>
      )}
      {retry && (
        <Button size="sm" variant="secondary" onClick={retry} className="mt-2"><RefreshCw className="h-3 w-3" /> Retry</Button>
      )}
    </div>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: {
  title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && (
          <div className="mb-2.5 inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-accent">
            <span className="h-px w-5 bg-gradient-to-r from-transparent to-accent" aria-hidden />{eyebrow}
          </div>
        )}
        <h1 className="font-display ink-gradient text-[30px] font-semibold leading-[1.1] sm:text-[34px]">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function KeyValue({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-[minmax(110px,auto)_1fr] gap-x-4 gap-y-2 text-[13px]", className)}>
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 truncate text-text">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
