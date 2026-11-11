"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useState, type ReactNode } from "react";

import { Button } from "./primitives";

/** Small modal that collects a required justification (rejection reason, resolution note, approval comment). */
export function PromptDialog({ trigger, title, description, label, confirm, minLength = 3, required = true, danger, onSubmit }: {
  trigger: ReactNode; title: string; description?: ReactNode; label: string; confirm: string; minLength?: number;
  required?: boolean; danger?: boolean; onSubmit: (text: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = !required || text.trim().length >= minLength;
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setText(""); }}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[92vw] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border-strong bg-surface p-5 shadow-card">
          <Dialog.Title className="text-[15px] font-semibold text-text">{title}</Dialog.Title>
          {description && <Dialog.Description className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{description}</Dialog.Description>}
          <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-faint" htmlFor="prompt-text">{label}</label>
          <textarea id="prompt-text" value={text} onChange={(e) => setText(e.target.value)} rows={3} autoFocus
            className="mt-1.5 w-full resize-none rounded-lg border border-border-strong bg-surface-2 px-3 py-2 text-[13px] text-text outline-none placeholder:text-faint focus:border-accent" />
          <div className="mt-4 flex justify-end gap-2">
            <Dialog.Close asChild><Button variant="ghost">Cancel</Button></Dialog.Close>
            <Button variant={danger ? "danger" : "primary"} disabled={!valid} loading={busy}
              onClick={async () => {
                setBusy(true);
                try { await onSubmit(text.trim()); setOpen(false); setText(""); } catch { /* stay open; caller already surfaced the error */ } finally { setBusy(false); }
              }}>
              {confirm}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
