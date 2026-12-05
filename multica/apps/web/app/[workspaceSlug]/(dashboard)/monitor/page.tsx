"use client";

import { MonitorPage } from "@multica/views/monitor";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";

export default function WorkspaceMonitorPage() {
  return (
    <ErrorBoundary>
      <MonitorPage />
    </ErrorBoundary>
  );
}
