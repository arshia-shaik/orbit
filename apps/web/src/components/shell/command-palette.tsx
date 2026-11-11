"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { Database, ShieldAlert } from "lucide-react";
import { useRouter } from "next/navigation";

import { api } from "@/lib/api";
import { titleCase } from "@/lib/format";

import { NAV } from "./nav";

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const { data: incidents } = useQuery({ queryKey: ["incidents", "palette"], queryFn: () => api.incidents({ page_size: 30 }), enabled: open });
  const { data: graph } = useQuery({ queryKey: ["lineage"], queryFn: api.lineage, enabled: open });
  const go = (href: string) => { onOpenChange(false); router.push(href); };

  const item = "flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] text-text-2 data-[selected=true]:bg-surface-3 data-[selected=true]:text-text";
  const group = "px-1 py-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-faint";

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-[18%] z-50 w-[92vw] max-w-[560px] -translate-x-1/2 overflow-hidden rounded-xl border border-border-strong bg-surface shadow-card">
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Command label="Command palette" className="flex flex-col">
            <Command.Input autoFocus placeholder="Jump to a page, incident or asset…"
              className="h-12 border-b border-border bg-transparent px-4 text-sm text-text outline-none placeholder:text-faint" />
            <Command.List className="max-h-[360px] overflow-y-auto p-1">
              <Command.Empty className="px-4 py-8 text-center text-xs text-muted">No matches</Command.Empty>
              <Command.Group heading="Navigate" className={group}>
                {NAV.map(({ href, label, icon: Icon }) => (
                  <Command.Item key={href} value={`page ${label}`} onSelect={() => go(href)} className={item}>
                    <Icon className="h-4 w-4 text-faint" /> {label}
                  </Command.Item>
                ))}
              </Command.Group>
              {!!incidents?.items.length && (
                <Command.Group heading="Incidents" className={group}>
                  {incidents.items.map((i) => (
                    <Command.Item key={i.id} value={`${i.id} ${i.title} ${i.category}`} onSelect={() => go(`/incidents/${i.id}`)} className={item}>
                      <ShieldAlert className="h-4 w-4 text-faint" />
                      <span className="font-mono text-xs text-muted">{i.id}</span>
                      <span className="truncate">{i.title}</span>
                      <span className="ml-auto text-[11px] text-faint">{titleCase(i.status)}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {!!graph?.nodes.length && (
                <Command.Group heading="Assets" className={group}>
                  {graph.nodes.map((n) => (
                    <Command.Item key={n.id} value={`asset ${n.id} ${n.asset_type}`} onSelect={() => go(`/lineage?asset=${n.id}`)} className={item}>
                      <Database className="h-4 w-4 text-faint" />
                      <span className="font-mono text-xs">{n.id}</span>
                      <span className="ml-auto text-[11px] text-faint">{titleCase(n.asset_type)}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
