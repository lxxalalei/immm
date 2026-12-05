"use client";

import { SprintsBacklogPage } from "@multica/views/sprints";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";

export default function SprintsPage() {
  return (
    <ErrorBoundary>
      <SprintsBacklogPage />
    </ErrorBoundary>
  );
}
