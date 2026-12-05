"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  type CardTemplateDTO,
  type CardTemplateElementSpec,
  type CardTemplateSpec,
  type ImWorkspaceChannelDTO,
  type ProjectImConfigDTO,
  type RenderedFeishuCardDTO,
  type ServiceWebhookConnectorDTO,
} from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectListOptions } from "@multica/core/projects/queries";
import { agentListOptions } from "@multica/core/workspace/queries";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { Switch } from "@multica/ui/components/ui/switch";
import {
  Blocks,
  Check,
  Code,
  Copy,
  Plus,
  Send,
  Settings,
  Terminal,
  Trash2,
  Webhook,
} from "@multica/ui/icons";
import { toast } from "sonner";
import {
  CardStudioDialog,
  HEADER_THEME_SWATCHES,
  MiniCardPreview,
  type TemplateDraft,
} from "./card-template-composer";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsTab,
  SettingsViewTabs,
} from "./settings-layout";

type ActiveTab = "templates" | "connectors" | "routing";

interface ConnectorDraft {
  id?: string;
  name: string;
  provider: string;
  channelId: string;
  botAgentId: string;
  templateId: string;
  enabled: boolean;
}

function emptyConnectorDraft(): ConnectorDraft {
  return {
    name: "",
    provider: "webhook",
    channelId: "",
    botAgentId: "",
    templateId: "",
    enabled: true,
  };
}

function emptyTemplateDraft(): TemplateDraft {
  const defaultElements: CardTemplateElementSpec[] = [
    { type: "markdown", content: "{{summary}}" },
    {
      type: "fields",
      fields: [{ label: "来源", value: "{{source}}", tone: "default" }],
    },
    {
      type: "actions",
      actions: [
        {
          id: "resolve",
          text: "确认处理",
          style: "primary",
          actionKey: "RESOLVE_CARD",
          payload: { resolvedText: "已由 {{actor}} 确认处理", resolvedTheme: "green" },
        },
      ],
    },
  ];
  return {
    name: "",
    description: "",
    size: "standard",
    tag: "{{source | Webhook}}",
    title: "{{title | 事件通知}}",
    subtitle: "{{subtitle}}",
    theme: "blue",
    elements: defaultElements,
    sampleDataJson: JSON.stringify(
      {
        source: "",
        title: "",
        subtitle: "",
        summary: "",
      },
      null,
      2,
    ),
  };
}

function templateToDraft(tpl: CardTemplateDTO): TemplateDraft {
  return {
    id: tpl.id,
    name: tpl.name,
    description: tpl.description || "",
    size: tpl.schema.size || "standard",
    tag: tpl.schema.header?.tag || "",
    title: tpl.schema.header?.title || "",
    subtitle: tpl.schema.header?.subtitle || "",
    theme: tpl.schema.header?.theme || "blue",
    elements: tpl.schema.elements ?? [],
    sampleDataJson: JSON.stringify(tpl.sampleData ?? {}, null, 2),
  };
}

function themeDotClass(theme: string | undefined): string {
  return (
    HEADER_THEME_SWATCHES.find((s) => s.value === theme)?.cls ?? "bg-[#3370ff]"
  );
}

export function HximConnectorsTab() {
  const workspaceId = useWorkspaceId();
  const qc = useQueryClient();

  const [activeTab, setActiveTab] = useState<ActiveTab>("templates");

  const { data: projects = [] } = useQuery(projectListOptions(workspaceId));
  const { data: agents = [] } = useQuery(agentListOptions(workspaceId));
  const { data: channelsData } = useQuery({
    queryKey: ["im-workspace-channels", workspaceId],
    queryFn: () => api.listImWorkspaceChannels(),
  });
  const { data: connectorsData, isLoading: loadingConnectors } = useQuery({
    queryKey: ["service-connectors", workspaceId],
    queryFn: () => api.listServiceConnectors(),
  });
  const { data: templatesData, isLoading: loadingTemplates } = useQuery({
    queryKey: ["card-templates", workspaceId],
    queryFn: () => api.listCardTemplates(),
  });

  const channels: ImWorkspaceChannelDTO[] = channelsData?.channels ?? [];
  const connectors: ServiceWebhookConnectorDTO[] = connectorsData?.connectors ?? [];
  const cardTemplates: CardTemplateDTO[] = templatesData?.templates ?? [];

  // ---- Project Workflow Gate Routing ----
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [imConfig, setImConfig] = useState<ProjectImConfigDTO | null>(null);
  const [savingImCfg, setSavingImCfg] = useState(false);

  useEffect(() => {
    if (!selectedProjectId && projects.length > 0) {
      setSelectedProjectId(projects[0]!.id);
    }
  }, [projects, selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId) return;
    let active = true;
    api
      .getProjectImConfig(selectedProjectId)
      .then((res) => {
        if (active) setImConfig(res.config);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedProjectId]);

  const handleSaveProjectImConfig = async () => {
    if (!selectedProjectId || !imConfig) return;
    setSavingImCfg(true);
    try {
      const res = await api.upsertProjectImConfig(selectedProjectId, {
        enabled: imConfig.enabled,
        defaultChannelId: imConfig.defaultChannelId ?? "",
        gateTemplateId: imConfig.gateTemplateId ?? "",
        routes: imConfig.routes ?? [],
      });
      setImConfig(res.config);
      toast.success("已保存项目群聊路由配置");
    } catch {
      toast.error("保存项目群聊配置失败");
    } finally {
      setSavingImCfg(false);
    }
  };

  // ---- Card Template Studio ----
  const [studioOpen, setStudioOpen] = useState(false);
  const [tplDraft, setTplDraft] = useState<TemplateDraft>(() => emptyTemplateDraft());
  const [savingTpl, setSavingTpl] = useState(false);
  const [previewCard, setPreviewCard] = useState<RenderedFeishuCardDTO | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const runPreview = async (
    schema: CardTemplateSpec,
    sampleData: Record<string, unknown>,
    silent = false,
  ) => {
    if (!silent) setPreviewing(true);
    try {
      const res = await api.previewCardTemplate({ schema, sampleData });
      setPreviewCard(res.card);
    } catch {
      if (!silent) toast.error("卡片预览渲染失败");
    } finally {
      if (!silent) setPreviewing(false);
    }
  };

  useEffect(() => {
    if (!studioOpen) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      try {
        const sample = JSON.parse(tplDraft.sampleDataJson || "{}");
        if (!sample || typeof sample !== "object" || Array.isArray(sample)) return;
        const schema: CardTemplateSpec = {
          version: "2.0",
          size: tplDraft.size,
          header: {
            tag: tplDraft.tag.trim() || undefined,
            title: tplDraft.title.trim() || "{{title}}",
            subtitle: tplDraft.subtitle.trim() || undefined,
            theme: tplDraft.theme.trim() || "blue",
          },
          elements: tplDraft.elements,
        };
        api
          .previewCardTemplate({
            schema,
            sampleData: sample as Record<string, unknown>,
          })
          .then((res) => {
            if (!cancelled) setPreviewCard(res.card);
          })
          .catch(() => {});
      } catch {
        // Ignore transient invalid JSON while editing
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    studioOpen,
    tplDraft.size,
    tplDraft.tag,
    tplDraft.title,
    tplDraft.subtitle,
    tplDraft.theme,
    tplDraft.elements,
    tplDraft.sampleDataJson,
  ]);

  const openCreateStudio = () => {
    setTplDraft(emptyTemplateDraft());
    setPreviewCard(null);
    setStudioOpen(true);
  };

  const openEditStudio = (tpl: CardTemplateDTO) => {
    setTplDraft(templateToDraft(tpl));
    setStudioOpen(true);
    void api
      .previewCardTemplate({ templateId: tpl.id })
      .then((res) => setPreviewCard(res.card))
      .catch(() => setPreviewCard(null));
  };

  const handleSaveTemplate = async (
    schema: CardTemplateSpec,
    sampleData: Record<string, unknown>,
  ) => {
    setSavingTpl(true);
    try {
      if (tplDraft.id) {
        await api.updateCardTemplate(tplDraft.id, {
          name: tplDraft.name.trim(),
          description: tplDraft.description.trim(),
          schema,
          sampleData,
        });
        toast.success("已更新卡片模板");
      } else {
        await api.createCardTemplate({
          name: tplDraft.name.trim(),
          description: tplDraft.description.trim(),
          schema,
          sampleData,
        });
        toast.success("已创建卡片模板");
      }
      setStudioOpen(false);
      setPreviewCard(null);
      await qc.invalidateQueries({ queryKey: ["card-templates", workspaceId] });
    } catch {
      toast.error("保存卡片模板失败");
    } finally {
      setSavingTpl(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      await api.deleteCardTemplate(id);
      toast.success("已删除卡片模板");
      await qc.invalidateQueries({ queryKey: ["card-templates", workspaceId] });
      await qc.invalidateQueries({ queryKey: ["service-connectors", workspaceId] });
    } catch {
      toast.error("删除卡片模板失败");
    }
  };

  // ---- Service Webhook Connectors ----
  const [connDialogOpen, setConnDialogOpen] = useState(false);
  const [draft, setDraft] = useState<ConnectorDraft>(() => emptyConnectorDraft());
  const [savingConn, setSavingConn] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testPayloadConnectorId, setTestPayloadConnectorId] = useState<string | null>(null);
  const [curlConnectorId, setCurlConnectorId] = useState<string | null>(null);
  const [testPayloadText, setTestPayloadText] = useState<string>("{}");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const openCreateConnector = (presetTemplateId?: string) => {
    setDraft({
      ...emptyConnectorDraft(),
      channelId: channels[0]?.id ?? "",
      botAgentId: agents[0]?.id ?? "",
      templateId: presetTemplateId ?? cardTemplates[0]?.id ?? "",
    });
    setConnDialogOpen(true);
  };

  const openEditConnector = (c: ServiceWebhookConnectorDTO) => {
    setDraft({
      id: c.id,
      name: c.name,
      provider: c.provider || "webhook",
      channelId: c.channelId,
      botAgentId: c.botAgentId ?? "",
      templateId: c.templateId ?? c.template?.templateId ?? "",
      enabled: c.enabled,
    });
    setConnDialogOpen(true);
  };

  const handleSaveConnector = async () => {
    if (!draft.name.trim() || !draft.channelId) {
      toast.error("请填写接入源名称并选择目标群聊");
      return;
    }
    setSavingConn(true);
    try {
      if (draft.id) {
        await api.updateServiceConnector(draft.id, {
          name: draft.name.trim(),
          provider: draft.provider.trim() || "webhook",
          channelId: draft.channelId,
          botAgentId: draft.botAgentId || undefined,
          templateId: draft.templateId || "",
          enabled: draft.enabled,
        });
        toast.success("已更新接入通道");
      } else {
        await api.createServiceConnector({
          projectId: selectedProjectId || undefined,
          name: draft.name.trim(),
          provider: draft.provider.trim() || "webhook",
          channelId: draft.channelId,
          botAgentId: draft.botAgentId || undefined,
          templateId: draft.templateId || undefined,
          enabled: draft.enabled,
        });
        toast.success("已创建接入通道");
      }
      setConnDialogOpen(false);
      await qc.invalidateQueries({ queryKey: ["service-connectors", workspaceId] });
    } catch {
      toast.error("保存接入通道失败");
    } finally {
      setSavingConn(false);
    }
  };

  const handleDeleteConnector = async (id: string) => {
    try {
      await api.deleteServiceConnector(id);
      toast.success("已删除接入通道");
      await qc.invalidateQueries({ queryKey: ["service-connectors", workspaceId] });
    } catch {
      toast.error("删除接入通道失败");
    }
  };

  const handleToggleEnabled = async (c: ServiceWebhookConnectorDTO) => {
    try {
      await api.updateServiceConnector(c.id, { enabled: !c.enabled });
      await qc.invalidateQueries({ queryKey: ["service-connectors", workspaceId] });
    } catch {
      toast.error("更新状态失败");
    }
  };

  const handleTestConnector = async (c: ServiceWebhookConnectorDTO, rawPayload?: string) => {
    let payload: Record<string, unknown> | undefined;
    if (rawPayload && rawPayload.trim() && rawPayload.trim() !== "{}") {
      try {
        const parsed = JSON.parse(rawPayload);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          payload = { payload: parsed };
        } else {
          toast.error("测试数据必须是 JSON 对象");
          return;
        }
      } catch {
        toast.error("测试 Payload JSON 格式有误");
        return;
      }
    }
    setTestingId(c.id);
    try {
      await api.testServiceConnector(c.id, payload);
      toast.success(`已向目标群聊发送「${c.name}」卡片`);
    } catch {
      toast.error("测试推送失败");
    } finally {
      setTestingId(null);
    }
  };

  const handleCopyWebhookUrl = async (c: ServiceWebhookConnectorDTO) => {
    const text = `${c.webhookUrl}&token=${encodeURIComponent(c.webhookToken)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(c.id);
      toast.success("已复制 Webhook URL");
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      toast.error("复制失败");
    }
  };

  const templateNameById = (id: string | null | undefined) =>
    cardTemplates.find((t) => t.id === id)?.name;

  return (
    <SettingsTab
      title="群聊卡片与消息接入"
      description="设计通用交互卡片模板，配置外部系统推送或协作项目群通知。"
      scope="workspace"
    >
      <SettingsViewTabs
        label="群聊卡片与消息接入"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { value: "templates", label: "卡片模板", count: cardTemplates.length },
          { value: "connectors", label: "外部推送", count: connectors.length },
          { value: "routing", label: "项目群通知", count: projects.length },
        ]}
      />

      {/* Tab 1: 卡片模板 Library + Studio launcher */}
      {activeTab === "templates" && (
        <SettingsSection
          title="卡片模板工作台"
          description="一次设计排版与交互动作，即可直接绑定给外部推送或项目群通知使用。"
          action={
            <Button size="sm" onClick={openCreateStudio}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />
              新建模板
            </Button>
          }
        >
          {loadingTemplates ? (
            <div className="rounded-lg border px-4 py-8 text-center text-xs text-muted-foreground">
              正在加载卡片模板...
            </div>
          ) : cardTemplates.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-10 text-center space-y-2.5">
              <Blocks className="h-6 w-6 mx-auto text-muted-foreground/70" />
              <div className="text-sm font-medium">暂无自定义卡片模板</div>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                创建适用任意办公或业务通知的卡片模板，在三栏 Studio 中可视化编排头部、字段、指标与按钮。
              </p>
              <Button size="sm" onClick={openCreateStudio}>
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                打开 Studio 创建模板
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {cardTemplates.map((tpl) => {
                const boundCount = connectors.filter(
                  (c) => (c.templateId ?? c.template?.templateId) === tpl.id,
                ).length;
                return (
                  <div
                    key={tpl.id}
                    className="rounded-lg border bg-card p-4 flex flex-col justify-between gap-3 hover:border-foreground/20 transition-colors"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`h-2.5 w-2.5 rounded-full shrink-0 ${themeDotClass(
                              tpl.schema.header?.theme,
                            )}`}
                          />
                          <span className="font-medium text-sm truncate">{tpl.name}</span>
                        </div>
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground shrink-0">
                          {tpl.id}
                        </span>
                      </div>

                      <div className="text-xs text-muted-foreground line-clamp-1">
                        {tpl.description || `标题模式：${tpl.schema.header?.title || "{{title}}"}`}
                      </div>

                      <button
                        type="button"
                        onClick={() => openEditStudio(tpl)}
                        className="w-full text-left rounded-md bg-muted/30 p-2.5 border border-black/[0.04] hover:border-primary/40 transition-colors cursor-pointer"
                        title="点击进入 Studio 编辑"
                      >
                        <MiniCardPreview schema={tpl.schema} />
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="rounded bg-muted/60 px-1.5 py-0.5">
                          {(tpl.schema.elements ?? []).length} 个区块
                        </span>
                        <span className="rounded bg-muted/60 px-1.5 py-0.5">
                          宽度 {tpl.schema.size || "standard"}
                        </span>
                        {boundCount > 0 && (
                          <span className="rounded bg-primary/10 text-primary px-1.5 py-0.5">
                            已绑定 {boundCount} 个推送通道
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => openCreateConnector(tpl.id)}
                      >
                        <Plus className="h-3.5 w-3.5 mr-1" />
                        生成推送通道
                      </Button>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEditStudio(tpl)}
                        >
                          <Settings className="h-3.5 w-3.5 mr-1" />
                          编辑模板
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDeleteTemplate(tpl.id)}
                          aria-label={`删除模板 ${tpl.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SettingsSection>
      )}

      {/* Tab 2: Clean External Push Channels (Webhook) */}
      {activeTab === "connectors" && (
        <SettingsSection
          title="外部推送通道 (Webhook)"
          description="接收审批系统、CRM、表单、ERP 等外部服务的推送消息，自动套用选定模板或原样卡片结构发进群聊。"
          action={
            <Button size="sm" onClick={() => openCreateConnector()}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />
              新建推送通道
            </Button>
          }
        >
          {loadingConnectors ? (
            <div className="rounded-lg border px-4 py-8 text-center text-xs text-muted-foreground">
              正在加载推送通道...
            </div>
          ) : connectors.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-10 text-center space-y-2.5">
              <Webhook className="h-6 w-6 mx-auto text-muted-foreground/70" />
              <div className="text-sm font-medium">暂无外部推送通道</div>
              <p className="text-xs text-muted-foreground">
                创建一个接收地址并绑定「卡片模板」，外部系统即可实时推送交互卡片到群聊。
              </p>
              <Button size="sm" onClick={() => openCreateConnector()}>
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                新建推送通道
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {connectors.map((c) => {
                const targetChannel = channels.find((ch) => ch.id === c.channelId);
                const boundTplName = templateNameById(c.templateId ?? c.template?.templateId);
                const isTestingJson = testPayloadConnectorId === c.id;
                return (
                  <div key={c.id} className="rounded-lg border bg-card p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            c.enabled ? "bg-[#00b42a]" : "bg-muted-foreground/40"
                          }`}
                          title={c.enabled ? "已启用" : "已停用"}
                        />
                        <Webhook className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="font-medium text-sm">{c.name}</span>
                        <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-mono text-muted-foreground">
                          {c.provider || "webhook"}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          → #{targetChannel?.name || c.channelId}
                        </span>
                        {boundTplName ? (
                          <span className="rounded bg-primary/10 text-primary px-2 py-0.5 text-[11px]">
                            模板：{boundTplName}
                          </span>
                        ) : (
                          <span className="rounded bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                            透传 / 自动排版
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Switch
                          checked={c.enabled}
                          onCheckedChange={() => handleToggleEnabled(c)}
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            handleTestConnector(c, isTestingJson ? testPayloadText : undefined)
                          }
                          disabled={testingId === c.id}
                        >
                          <Send className="h-3.5 w-3.5 mr-1" />
                          {testingId === c.id ? "发送中..." : "发送测试卡片"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            if (isTestingJson) {
                              setTestPayloadConnectorId(null);
                            } else {
                              const linkedTpl = cardTemplates.find(
                                (t) => t.id === (c.templateId ?? c.template?.templateId),
                              );
                              setTestPayloadText(
                                JSON.stringify(linkedTpl?.sampleData ?? {}, null, 2),
                              );
                              setCurlConnectorId(null);
                              setTestPayloadConnectorId(c.id);
                            }
                          }}
                        >
                          <Code className="h-3.5 w-3.5 mr-1" />
                          {isTestingJson ? "收起数据" : "测试数据"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setTestPayloadConnectorId(null);
                            setCurlConnectorId((prev) => (prev === c.id ? null : c.id));
                          }}
                        >
                          <Terminal className="h-3.5 w-3.5 mr-1" />
                          cURL
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => openEditConnector(c)}>
                          <Settings className="h-3.5 w-3.5 mr-1" />
                          编辑
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDeleteConnector(c.id)}
                          aria-label={`删除接入 ${c.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </div>
                    </div>

                    {isTestingJson && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] text-muted-foreground">
                          测试 JSON Payload（支持直接传 `&#123; "card": &#123;...&#125; &#125;` 透传）：
                        </div>
                        <textarea
                          rows={4}
                          value={testPayloadText}
                          onChange={(e) => setTestPayloadText(e.target.value)}
                          className="w-full rounded-md border bg-background p-2 text-xs font-mono"
                        />
                      </div>
                    )}

                    {curlConnectorId === c.id && (() => {
                      const linkedTpl = cardTemplates.find(
                        (t) => t.id === (c.templateId ?? c.template?.templateId),
                      );
                      const sampleBody = JSON.stringify(
                        linkedTpl?.sampleData && Object.keys(linkedTpl.sampleData).length > 0
                          ? linkedTpl.sampleData
                          : { title: "事件标题", summary: "内容摘要" },
                      );
                      const curlCmd = `curl -X POST "${c.webhookUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "X-Webhook-Token: ${c.webhookToken}" \\\n  -d '${sampleBody}'`;
                      return (
                        <div className="space-y-1.5 pt-1">
                          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                            <span>外部服务调用示例（支持自定义 Payload 或直接附带 card JSON）</span>
                            <button
                              type="button"
                              onClick={async () => {
                                await navigator.clipboard.writeText(curlCmd).catch(() => {});
                                toast.success("已复制 cURL 命令");
                              }}
                              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10.5px] hover:bg-muted"
                            >
                              <Copy className="h-3 w-3" />
                              复制 cURL
                            </button>
                          </div>
                          <pre className="rounded-md border bg-muted/40 p-2.5 text-[11px] font-mono overflow-x-auto leading-relaxed">
                            {curlCmd}
                          </pre>
                        </div>
                      );
                    })()}

                    <div className="flex items-center gap-2 rounded bg-muted/50 px-2.5 py-1.5 text-xs">
                      <code className="flex-1 truncate font-mono text-[11px] text-muted-foreground">
                        POST {c.webhookUrl}&amp;token={c.webhookToken}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopyWebhookUrl(c)}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium hover:bg-background border shrink-0"
                      >
                        {copiedId === c.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" />
                            已复制
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            复制地址
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SettingsSection>
      )}

      {/* Tab 3: Project Team Notification Routing */}
      {activeTab === "routing" && (
        <SettingsSection
          title="项目关键节点群通知"
          description="当协作项目走到需要成员确认、审批或验收的阶段时，自动向对应 HXIM 群聊推送交互确认卡片。"
        >
          <SettingsCard>
            <SettingsRow label="协作项目" description="选择要配置群通知的目标项目" size="select-wide">
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="w-full h-9 rounded-md border bg-background px-3 text-sm"
              >
                {projects.length === 0 && <option value="">暂无项目</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </SettingsRow>

            <SettingsRow label="开启项目群通知" description="项目出现待审批或待确认阶段时自动发送群卡片">
              <Switch
                checked={imConfig?.enabled ?? true}
                onCheckedChange={(checked) =>
                  setImConfig((prev) =>
                    prev
                      ? { ...prev, enabled: checked }
                      : {
                          projectId: selectedProjectId,
                          enabled: checked,
                          defaultChannelId: null,
                          gateTemplateId: null,
                          routes: [],
                        },
                  )
                }
              />
            </SettingsRow>

            <SettingsRow label="推送目标群聊" description="通知卡片将发送到该 HXIM 群聊" size="select-wide">
              <select
                value={imConfig?.defaultChannelId ?? ""}
                onChange={(e) =>
                  setImConfig((prev) =>
                    prev
                      ? { ...prev, defaultChannelId: e.target.value || null }
                      : {
                          projectId: selectedProjectId,
                          enabled: true,
                          defaultChannelId: e.target.value || null,
                          gateTemplateId: null,
                          routes: [],
                        },
                  )
                }
                className="w-full h-9 rounded-md border bg-background px-3 text-sm"
              >
                <option value="">自动匹配（优先默认群聊）</option>
                {channels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    #{ch.name}
                  </option>
                ))}
              </select>
            </SettingsRow>

            <SettingsRow label="通知卡片模板" description="可选套用自定义卡片模板替代默认结构" size="select-wide">
              <select
                value={imConfig?.gateTemplateId ?? ""}
                onChange={(e) =>
                  setImConfig((prev) =>
                    prev
                      ? { ...prev, gateTemplateId: e.target.value || null }
                      : {
                          projectId: selectedProjectId,
                          enabled: true,
                          defaultChannelId: null,
                          gateTemplateId: e.target.value || null,
                          routes: [],
                        },
                  )
                }
                className="w-full h-9 rounded-md border bg-background px-3 text-sm"
              >
                <option value="">默认确认卡片结构</option>
                {cardTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>
            </SettingsRow>

            <SettingsRow label="保存设置" description="保存后立即应用到该项目后续协作通知">
              <Button
                size="sm"
                onClick={handleSaveProjectImConfig}
                disabled={savingImCfg || !selectedProjectId}
              >
                {savingImCfg ? "保存中..." : "保存配置"}
              </Button>
            </SettingsRow>
          </SettingsCard>

          {selectedProjectId && (
            <div className="rounded-lg border bg-muted/20 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-muted-foreground">当前通知生效摘要</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {imConfig?.enabled ?? true
                    ? `推往 #${
                        channels.find((ch) => ch.id === imConfig?.defaultChannelId)?.name ||
                        "自动匹配默认群"
                      }`
                    : "已暂停项目群通知"}
                </span>
              </div>
              {(() => {
                const gateTpl = cardTemplates.find((t) => t.id === imConfig?.gateTemplateId);
                return gateTpl ? (
                  <div className="max-w-sm">
                    <MiniCardPreview schema={gateTpl.schema} />
                  </div>
                ) : (
                  <div className="text-[11px] text-muted-foreground">
                    当前使用默认通知卡片结构（含发起人、详情摘要与「通过 / 驳回」确认按钮）。
                  </div>
                );
              })()}
            </div>
          )}
        </SettingsSection>
      )}

      {/* Modal: Clean Connector Create / Edit Dialog */}
      <Dialog open={connDialogOpen} onOpenChange={setConnDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{draft.id ? "编辑推送通道" : "新建外部推送通道"}</DialogTitle>
            <DialogDescription>
              外部系统推送数据到该通道后，将自动套用选定的卡片模板并发送到目标群聊。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                接入通道名称 *
              </label>
              <input
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="例如：ERP 审批回调"
                className="w-full h-9 rounded-md border bg-background px-3 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  来源标识 (`provider`)
                </label>
                <input
                  value={draft.provider}
                  onChange={(e) => setDraft((d) => ({ ...d, provider: e.target.value }))}
                  placeholder="webhook"
                  className="w-full h-9 rounded-md border bg-background px-3 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  目标 HXIM 群聊 *
                </label>
                <select
                  value={draft.channelId}
                  onChange={(e) => setDraft((d) => ({ ...d, channelId: e.target.value }))}
                  className="w-full h-9 rounded-md border bg-background px-3 text-sm"
                >
                  {channels.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      #{ch.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                渲染模板
              </label>
              <select
                value={draft.templateId}
                onChange={(e) => setDraft((d) => ({ ...d, templateId: e.target.value }))}
                className="w-full h-9 rounded-md border bg-background px-3 text-sm"
              >
                <option value="">不绑定模板（支持透传 {`{ card }`} 或通用自动渲染）</option>
                {cardTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({tpl.id})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                代发数字员工（可选）
              </label>
              <select
                value={draft.botAgentId}
                onChange={(e) => setDraft((d) => ({ ...d, botAgentId: e.target.value }))}
                className="w-full h-9 rounded-md border bg-background px-3 text-sm"
              >
                <option value="">默认系统助手</option>
                {agents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConnDialogOpen(false)}>
              取消
            </Button>
            <Button size="sm" onClick={handleSaveConnector} disabled={savingConn}>
              {savingConn ? "保存中..." : "保存接入通道"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Studio Modal: Feishu CardKit-style 3-pane visual designer */}
      <CardStudioDialog
        open={studioOpen}
        onOpenChange={setStudioOpen}
        draft={tplDraft}
        onChangeDraft={setTplDraft}
        agents={agents}
        previewCard={previewCard}
        previewing={previewing}
        saving={savingTpl}
        onRequestPreview={(schema, sampleData) => void runPreview(schema, sampleData)}
        onSave={(schema, sampleData) => void handleSaveTemplate(schema, sampleData)}
      />
    </SettingsTab>
  );
}
