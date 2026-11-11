"use client";

import { Card, ErrorState } from "@/components/ui/primitives";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <Card><ErrorState error={error} retry={reset} /></Card>;
}
