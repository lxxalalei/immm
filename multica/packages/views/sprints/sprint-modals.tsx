"use client";

import { useEffect, useState } from "react";
import type { Sprint } from "@multica/core/api";
import { useSprintMutations } from "@multica/core/sprints";
import type { Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { toast } from "sonner";

export function CreateSprintDialog({
  open,
  onOpenChange,
  wsId,
  projects,
  defaultProjectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wsId: string;
  projects: Project[];
  defaultProjectId?: string;
}) {
  const { createSprint } = useSprintMutations(wsId);
  const [projectId, setProjectId] = useState(defaultProjectId ?? projects[0]?.id ?? "");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  useEffect(() => {
    if (open) {
      setProjectId(defaultProjectId ?? projects[0]?.id ?? "");
      setName("");
      setGoal("");
      setStartDate("");
      setEndDate("");
    }
  }, [open, defaultProjectId, projects]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await createSprint.mutateAsync({
        project_id: projectId || null,
        name: name.trim() || undefined,
        goal: goal.trim() || null,
        start_date: startDate || null,
        end_date: endDate || null,
      });
      toast.success(`已创建迭代 ${res.sprint.name}`);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "创建迭代失败");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新建迭代 Sprint</DialogTitle>
          <DialogDescription>
            创建迭代周期以规划故事点与排期，自动同步关联项目。
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          {projects.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                所属项目
              </label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground outline-none focus:border-ring"
              >
                {projects.map((proj) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              迭代名称（留空自动编号）
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如 CORE Sprint 14"
              className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground outline-none focus:border-ring"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              迭代目标 Sprint Goal
            </label>
            <textarea
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              rows={2}
              placeholder="描述本迭代需要交付的核心里程碑..."
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-ring"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                开始日期
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                结束日期
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={createSprint.isPending}>
              {createSprint.isPending ? "创建中..." : "创建迭代"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StartSprintDialog({
  sprint,
  open,
  onOpenChange,
  wsId,
}: {
  sprint: Sprint | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wsId: string;
}) {
  const { updateSprint } = useSprintMutations(wsId);
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  useEffect(() => {
    if (open && sprint) {
      const today = new Date().toISOString().slice(0, 10);
      const twoWeeks = new Date(Date.now() + 14 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      setName(sprint.name);
      setGoal(sprint.goal ?? "");
      setStartDate(sprint.start_date?.slice(0, 10) || today);
      setEndDate(sprint.end_date?.slice(0, 10) || twoWeeks);
    }
  }, [open, sprint]);

  if (!sprint) return null;

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateSprint.mutateAsync({
        sprintId: sprint.id,
        data: {
          name: name.trim() || sprint.name,
          goal: goal.trim() || null,
          status: "active",
          start_date: startDate || null,
          end_date: endDate || null,
        },
      });
      toast.success(`已启动迭代「${name.trim() || sprint.name}」`);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "启动迭代失败");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>开启迭代 · {sprint.name}</DialogTitle>
          <DialogDescription>
            该迭代包含 {sprint.issue_count} 个工作项（共{" "}
            {sprint.total_story_points} SP）。
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleStart} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              迭代名称
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground outline-none focus:border-ring"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                开始日期
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
                className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                结束日期
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
                className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              迭代目标
            </label>
            <textarea
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              rows={2}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-ring"
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={updateSprint.isPending}>
              {updateSprint.isPending ? "启动中..." : "立即开启"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CompleteSprintDialog({
  sprint,
  futureSprints,
  open,
  onOpenChange,
  wsId,
}: {
  sprint: Sprint | null;
  futureSprints: Sprint[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wsId: string;
}) {
  const { updateSprint } = useSprintMutations(wsId);
  const [moveTarget, setMoveTarget] = useState<string>("backlog");

  useEffect(() => {
    if (open) {
      setMoveTarget(futureSprints[0]?.id ?? "backlog");
    }
  }, [open, futureSprints]);

  if (!sprint) return null;
  const incompleteCount = Math.max(0, sprint.issue_count - sprint.done_count);

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateSprint.mutateAsync({
        sprintId: sprint.id,
        data: {
          status: "closed",
          move_incomplete_to: moveTarget,
        },
      });
      toast.success(
        incompleteCount > 0
          ? `已完成 ${sprint.name}，${incompleteCount} 项未完成工作项已迁移`
          : `已完成 ${sprint.name}`,
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "完成迭代失败");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>完成迭代 · {sprint.name}</DialogTitle>
          <DialogDescription>
            已完成 {sprint.done_count} 项（{sprint.completed_story_points} SP），
            未完成 {incompleteCount} 项。
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleComplete} className="space-y-3">
          {incompleteCount > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                将 {incompleteCount} 个未完成工作项移至
              </label>
              <select
                value={moveTarget}
                onChange={(e) => setMoveTarget(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground outline-none focus:border-ring"
              >
                {futureSprints.map((fs) => (
                  <option key={fs.id} value={fs.id}>
                    下一规划迭代：{fs.name}
                  </option>
                ))}
                <option value="backlog">Backlog 待办池</option>
              </select>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={updateSprint.isPending}>
              {updateSprint.isPending ? "处理中..." : "确认完成迭代"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
