"use client";

import { useState } from "react";
import type { IssueTaskType, UpdateIssueRequest } from "@multica/core/types";
import { TASK_TYPE_CONFIG, TASK_TYPE_ORDER } from "@multica/core/issues/config";
import { TaskTypeIcon } from "../task-type-icon";
import { PropertyPicker, PickerItem } from "./property-picker";

export function TaskTypePicker({
  taskType,
  onUpdate,
  trigger: customTrigger,
  triggerRender,
  tooltip,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  align,
  side,
}: {
  taskType: IssueTaskType;
  onUpdate: (updates: Partial<UpdateIssueRequest>) => void;
  trigger?: React.ReactNode;
  triggerRender?: React.ReactElement;
  tooltip?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  align?: "start" | "center" | "end";
  side?: React.ComponentProps<typeof PropertyPicker>["side"];
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = controlledOnOpenChange ?? setInternalOpen;
  const label = TASK_TYPE_CONFIG[taskType]?.label ?? TASK_TYPE_CONFIG.task.label;

  return (
    <PropertyPicker
      open={open}
      onOpenChange={setOpen}
      width="w-40"
      align={align}
      side={side}
      triggerRender={triggerRender}
      tooltip={tooltip}
      trigger={
        customTrigger ?? (
          <>
            <TaskTypeIcon type={taskType} />
            <span className="truncate">{label}</span>
          </>
        )
      }
    >
      {TASK_TYPE_ORDER.map((typeKey) => {
        const cfg = TASK_TYPE_CONFIG[typeKey];
        return (
          <PickerItem
            key={typeKey}
            selected={typeKey === taskType}
            onClick={() => {
              setOpen(false);
              if (typeKey !== taskType) {
                onUpdate({ task_type: typeKey });
              }
            }}
          >
            <TaskTypeIcon type={typeKey} />
            <span>{cfg.label}</span>
          </PickerItem>
        );
      })}
    </PropertyPicker>
  );
}
