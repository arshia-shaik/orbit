import { Compass } from "lucide-react";

import { ButtonLink, Card, EmptyState } from "@/components/ui/primitives";

export default function NotFound() {
  return (
    <Card>
      <EmptyState icon={<Compass className="h-4.5 w-4.5" />} title="Page not found"
        description="This asset, incident or page doesn't exist in this workspace."
        action={<ButtonLink href="/" variant="primary" size="sm">Back to Mission Control</ButtonLink>} />
    </Card>
  );
}
