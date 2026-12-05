"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link2, Lock, MoreHorizontal, Pencil, Plus, Trash2 } from "@multica/ui/icons";
import { toast } from "sonner";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueLinkTypeListOptions } from "@multica/core/issues/queries";
import {
  useCreateIssueLinkType,
  useDeleteIssueLinkType,
  useUpdateIssueLinkType,
} from "@multica/core/issues/blockers";
import type { IssueLinkTypeDTO } from "@multica/core/api";
import { useCurrentMember } from "@multica/core/permissions";
import { Badge } from "@multica/ui/components/ui/badge";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Input } from "@multica/ui/components/ui/input";
import { Label as FieldLabel } from "@multica/ui/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { SettingsReadOnlyNotice, SettingsTab } from "./settings-layout";
import { CatalogHeader, CatalogRow, CatalogRows, CatalogTable } from "./catalog-table";

interface LinkTypeDraft {
  name: string;
  outward_label: string;
  inward_label: string;
}

const EMPTY_DRAFT: LinkTypeDraft = {
  name: "",
  outward_label: "",
  inward_label: "",
};

function LinkTypeFormDialog({
  open,
  onOpenChange,
  initial,
  title,
  onSubmit,
  pending,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: LinkTypeDraft;
  title: string;
  onSubmit: (draft: LinkTypeDraft) => Promise<void>;
  pending: boolean;
}) {
  const [draft, setDraft] = useState<LinkTypeDraft>(initial);
  const [error, setError] = useState<string | null>(null);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setDraft(initial);
      setError(null);
    }
    onOpenChange(next);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = draft.name.trim();
    const outward = draft.outward_label.trim();
    const inward = draft.inward_label.trim();
    if (!name || !outward || !inward) {
      setError("请填写名称、链出描述与链入描述");
      return;
    }
    setError(null);
    try {
      await onSubmit({
        name,
        outward_label: outward,
        inward_label: inward,
      });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存关联类型失败");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(e) => void handleSave(e)}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              设置双向关联描述，例如链出「导致」、链入「由其导致」。
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <FieldLabel htmlFor="link-type-name">名称</FieldLabel>
              <Input
                id="link-type-name"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="例如：因果、拆分"
                maxLength={32}
                autoFocus
              />
            </div>

            <div className="space-y-1.5">
              <FieldLabel htmlFor="link-type-outward">链出描述</FieldLabel>
              <Input
                id="link-type-outward"
                value={draft.outward_label}
                onChange={(e) => setDraft((d) => ({ ...d, outward_label: e.target.value }))}
                placeholder="例如：导致（当前任务指向目标任务时显示）"
                maxLength={32}
              />
            </div>

            <div className="space-y-1.5">
              <FieldLabel htmlFor="link-type-inward">链入描述</FieldLabel>
              <Input
                id="link-type-inward"
                value={draft.inward_label}
                onChange={(e) => setDraft((d) => ({ ...d, inward_label: e.target.value }))}
                placeholder="例如：由其导致（从目标任务反向查看时显示）"
                maxLength={32}
              />
            </div>

            {error && <p className="text-caption text-destructive">{error}</p>}
          </div>

          <DialogFooter className="mt-6">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              取消
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "保存中..." : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function IssueLinkTypesTab() {
  const wsId = useWorkspaceId();
  const { role } = useCurrentMember(wsId);
  const canEdit = role !== "guest";

  const { data: linkTypes = [], isLoading } = useQuery(issueLinkTypeListOptions(wsId));
  const createMutation = useCreateIssueLinkType(wsId);
  const updateMutation = useUpdateIssueLinkType(wsId);
  const deleteMutation = useDeleteIssueLinkType(wsId);

  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<IssueLinkTypeDTO | null>(null);
  const [deleting, setDeleting] = useState<IssueLinkTypeDTO | null>(null);

  return (
    <SettingsTab
      title="任务关联类型"
      description="管理任务之间可用的关联关系类型。内置类型固定不可改；你可以新增、编辑和删除自定义类型。"
      scope="workspace"
      actions={
        canEdit ? (
          <Button className="gap-1.5" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" />
            新建关联类型
          </Button>
        ) : undefined
      }
    >
      {!canEdit ? <SettingsReadOnlyNotice wsId={wsId} /> : null}

      <CatalogTable columns="minmax(10rem,1.4fr) minmax(8rem,1fr) minmax(8rem,1fr)">
        <CatalogHeader>
          <span>名称</span>
          <span>链出描述</span>
          <span>链入描述</span>
        </CatalogHeader>

        {isLoading ? (
          <div className="px-4 py-12 text-center text-body text-muted-foreground">
            正在加载关联类型...
          </div>
        ) : linkTypes.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <Link2 className="mx-auto size-6 text-faint-foreground" />
            <p className="mt-3 text-body font-medium">暂无任务关联类型</p>
          </div>
        ) : (
          <CatalogRows>
            {linkTypes.map((lt) => (
              <CatalogRow
                key={lt.id}
                name={
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium text-foreground">{lt.name}</span>
                    {lt.is_system && (
                      <Badge variant="secondary" className="gap-1 text-[11px] font-normal text-muted-foreground">
                        <Lock className="size-3" />
                        内置
                      </Badge>
                    )}
                  </div>
                }
                meta={
                  <>
                    <span className="truncate text-foreground/90">{lt.outward_label}</span>
                    <span className="truncate text-foreground/90">{lt.inward_label}</span>
                  </>
                }
                menu={
                  lt.is_system ? (
                    <span
                      title="内置关联类型不可修改"
                      className="inline-flex size-7 items-center justify-center text-muted-foreground/70"
                    >
                      <Lock className="size-3.5" aria-hidden="true" />
                    </span>
                  ) : canEdit ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <IconButton label={`${lt.name} 的操作`} size="icon-xs" variant="ghost">
                            <MoreHorizontal className="size-4" />
                          </IconButton>
                        }
                      />
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setEditing(lt)}>
                          <Pencil className="mr-2 size-3.5" />
                          编辑
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onClick={() => setDeleting(lt)}
                        >
                          <Trash2 className="mr-2 size-3.5" />
                          删除
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null
                }
              />
            ))}
          </CatalogRows>
        )}
      </CatalogTable>

      <LinkTypeFormDialog
        key={createOpen ? "create-open" : "create-closed"}
        open={createOpen}
        onOpenChange={setCreateOpen}
        initial={EMPTY_DRAFT}
        title="新建关联类型"
        pending={createMutation.isPending}
        onSubmit={async (draft) => {
          await createMutation.mutateAsync(draft);
          toast.success(`已创建关联类型「${draft.name}」`);
        }}
      />

      {editing && (
        <LinkTypeFormDialog
          key={`edit-${editing.id}-${editing.updated_at}`}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          initial={{
            name: editing.name,
            outward_label: editing.outward_label,
            inward_label: editing.inward_label,
          }}
          title={`编辑关联类型「${editing.name}」`}
          pending={updateMutation.isPending}
          onSubmit={async (draft) => {
            await updateMutation.mutateAsync({ id: editing.id, ...draft });
            toast.success(`已更新关联类型「${draft.name}」`);
            setEditing(null);
          }}
        />
      )}

      <AlertDialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除关联类型「{deleting?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后，使用该关联类型建立的任务关联记录也会一并移除，此操作不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (!deleting) return;
                void deleteMutation
                  .mutateAsync(deleting.id)
                  .then(() => {
                    toast.success(`已删除关联类型「${deleting.name}」`);
                    setDeleting(null);
                  })
                  .catch((err) => {
                    toast.error(err instanceof Error ? err.message : "删除失败");
                  });
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsTab>
  );
}
