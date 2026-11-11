"use client";

import { Suspense } from "react";

import { LineageExplorer } from "@/components/lineage/explorer";
import { Skeleton } from "@/components/ui/primitives";

export default function LineagePage() {
  return (
    <Suspense fallback={<Skeleton className="h-[640px] rounded-xl" />}>
      <LineageExplorer />
    </Suspense>
  );
}
