"use client";

import { useEffect, useState, type ReactNode } from "react";
import type {
  CardTemplateAction,
  CardTemplateElementSpec,
  CardTemplateField,
  CardTemplateSpec,
  RenderedFeishuCardDTO,
} from "@multica/core/api";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Blocks,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code,
  Copy,
  Eye,
  FileText,
  Info,
  LayoutGrid,
  ListChecks,
  Minus,
  Palette,
  Plus,
  Sparkles,
  Trash2,
  Zap,
} from "@multica/ui/icons";
import { toast } from "sonner";

export const ELEMENT_TYPE_META: Array<{
  type: CardTemplateElementSpec["type"];
  label: string;
}> = [
  { type: "markdown", label: "正文" },
  { type: "fields", label: "信息网格" },
  { type: "metrics", label: "数据指标" },
  { type: "steps", label: "进度步骤" },
  { type: "code", label: "引用代码" },
  { type: "note", label: "备注条" },
  { type: "divider", label: "分割线" },
  { type: "actions", label: "交互按钮" },
];

const ACTION_KEY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "RESOLVE_CARD", label: "确认完成并锁定卡片" },
  { value: "OPEN_URL", label: "打开外部链接" },
  { value: "CREATE_MULTICA_ISSUE", label: "转为协作待办任务" },
  { value: "TRANSITION_ISSUE", label: "更新关联任务状态" },
  { value: "REPLY_MESSAGE", label: "在群内发送回复" },
];

const TONE_OPTIONS = [
  { value: "default", label: "默认" },
  { value: "blue", label: "蓝" },
  { value: "green", label: "绿" },
  { value: "orange", label: "橙" },
  { value: "red", label: "红" },
];

const TONE_TEXT_CLASS: Record<string, string> = {
  default: "text-[#1f2329]",
  blue: "text-[#3370ff]",
  green: "text-[#008026]",
  orange: "text-[#c25700]",
  red: "text-[#d83931]",
};

export const HEADER_THEME_SWATCHES = [
  { value: "blue", label: "主题蓝", cls: "bg-[#3370ff]" },
  { value: "green", label: "正常绿", cls: "bg-[#00b42a]" },
  { value: "orange", label: "警示橙", cls: "bg-[#ff7d00]" },
  { value: "red", label: "严重红", cls: "bg-[#f54a45]" },
  { value: "carmine", label: "洋红", cls: "bg-[#e63973]" },
  { value: "purple", label: "紫色", cls: "bg-[#7f3bf5]" },
  { value: "grey", label: "中性灰", cls: "bg-[#86909c]" },
];

const CARD_SIZES: Array<{ value: "compact" | "standard" | "wide"; label: string }> = [
  { value: "compact", label: "紧凑 · 320px (compact)" },
  { value: "standard", label: "标准 · 390px (standard)" },
  { value: "wide", label: "宽版 · 480px (wide)" },
];

const PREVIEW_HEADER_THEME: Record<string, string> = {
  blue: "bg-[#eef4ff] text-[#1446b3] border-[#3370ff]/15",
  green: "bg-[#eafaf0] text-[#006622] border-[#00b42a]/15",
  orange: "bg-[#fff5e6] text-[#9e4700] border-[#ff7d00]/15",
  red: "bg-[#ffece8] text-[#a1151e] border-[#f54a45]/15",
  carmine: "bg-[#ffe8f1] text-[#9e1948] border-[#e63973]/15",
  purple: "bg-[#f4efff] text-[#4d1db3] border-[#7f3bf5]/15",
  grey: "bg-[#f5f6f7] text-[#1f2329] border-black/10",
};

const RESOLVED_BANNER_STYLE: Record<string, { bg: string; text: string; icon: string }> = {
  green: { bg: "bg-[#eafaf0]", text: "text-[#006622]", icon: "text-[#00b42a]" },
  blue: { bg: "bg-[#ebf3ff]", text: "text-[#1456f0]", icon: "text-[#1456f0]" },
  orange: { bg: "bg-[#fff4e5]", text: "text-[#b25e09]", icon: "text-[#f57c00]" },
  red: { bg: "bg-[#ffece8]", text: "text-[#cb2634]", icon: "text-[#f53f3f]" },
  carmine: { bg: "bg-[#ffece8]", text: "text-[#cb2634]", icon: "text-[#f53f3f]" },
  purple: { bg: "bg-[#f5ecff]", text: "text-[#6728c4]", icon: "text-[#722ed1]" },
  grey: { bg: "bg-[#f2f3f5]", text: "text-[#4e5969]", icon: "text-[#86909c]" },
};

export interface TemplateDraft {
  id?: string;
  name: string;
  description: string;
  size: "compact" | "standard" | "wide";
  tag: string;
  title: string;
  subtitle: string;
  theme: string;
  elements: CardTemplateElementSpec[];
  sampleDataJson: string;
}

export function createDefaultElement(
  type: CardTemplateElementSpec["type"],
): CardTemplateElementSpec {
  switch (type) {
    case "markdown":
      return { type: "markdown", content: "{{summary}}" };
    case "fields":
      return {
        type: "fields",
        fields: [{ label: "来源", value: "{{source}}", tone: "default" }],
      };
    case "metrics":
      return {
        type: "metrics",
        metrics: [{ label: "指标", value: "{{value}}", unit: "", tone: "blue" }],
      };
    case "steps":
      return {
        type: "steps",
        steps: [{ label: "步骤名称", status: "success", detail: "" }],
      };
    case "code":
      return { type: "code", language: "json", content: "{{detail}}" };
    case "note":
      return { type: "note", content: "{{note}}" };
    case "divider":
      return { type: "divider" };
    case "actions":
      return {
        type: "actions",
        actions: [
          {
            id: `act-${Date.now().toString(36).slice(-4)}`,
            text: "确认处理",
            style: "primary",
            actionKey: "RESOLVE_CARD",
            payload: { resolvedText: "已由 {{actor}} 确认处理", resolvedTheme: "green" },
          },
        ],
      };
    default:
      return { type: "markdown", content: "" };
  }
}

function elementTypeLabel(type: string): string {
  return ELEMENT_TYPE_META.find((m) => m.type === type)?.label ?? type;
}

function elementTypeIcon(type: string): ReactNode {
  switch (type) {
    case "markdown":
      return <FileText className="h-3.5 w-3.5 shrink-0" />;
    case "fields":
      return <LayoutGrid className="h-3.5 w-3.5 shrink-0" />;
    case "metrics":
      return <BarChart3 className="h-3.5 w-3.5 shrink-0" />;
    case "steps":
      return <ListChecks className="h-3.5 w-3.5 shrink-0" />;
    case "code":
      return <Code className="h-3.5 w-3.5 shrink-0" />;
    case "note":
      return <Info className="h-3.5 w-3.5 shrink-0" />;
    case "divider":
      return <Minus className="h-3.5 w-3.5 shrink-0" />;
    case "actions":
      return <Zap className="h-3.5 w-3.5 shrink-0" />;
    default:
      return <Blocks className="h-3.5 w-3.5 shrink-0" />;
  }
}

function elementSummary(el: CardTemplateElementSpec): string {
  switch (el.type) {
    case "markdown":
    case "note":
      return (el.content || el.note || "").slice(0, 26) || "空内容";
    case "fields":
      if (el.fieldsFrom) return `绑定 ${el.fieldsFrom}`;
      return `${el.fields?.length ?? 0} 个字段`;
    case "metrics":
      if (el.metricsFrom) return `绑定 ${el.metricsFrom}`;
      return `${el.metrics?.length ?? 0} 个指标`;
    case "steps":
      if (el.stepsFrom) return `绑定 ${el.stepsFrom}`;
      return `${el.steps?.length ?? 0} 个步骤`;
    case "code":
      return `${el.language || "text"} 代码块`;
    case "actions":
      return `${el.actions?.length ?? 0} 个按钮`;
    case "divider":
      return "水平分隔线";
    default:
      return el.type;
  }
}

function buildSchemaFromDraft(draft: TemplateDraft): CardTemplateSpec {
  return {
    version: "2.0",
    size: draft.size,
    header: {
      tag: draft.tag.trim() || undefined,
      title: draft.title.trim() || "{{title}}",
      subtitle: draft.subtitle.trim() || undefined,
      theme: draft.theme.trim() || "blue",
    },
    elements: draft.elements,
  };
}

/** Collect all unique `{{path | fallback}}` variable paths from a schema. */
function extractTemplateVariablePaths(schema: CardTemplateSpec): string[] {
  const vars = new Set<string>();
  const scanStr = (s?: string) => {
    if (!s) return;
    const re = /\{\{\s*([^|}]+?)(?:\|[^}]*)?\}\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s)) !== null) {
      const path = m[1]?.trim();
      if (path && path !== "actor") vars.add(path);
    }
  };
  scanStr(schema.header.tag);
  scanStr(schema.header.title);
  scanStr(schema.header.subtitle);
  scanStr(schema.header.theme);
  for (const el of schema.elements) {
    scanStr(el.content);
    scanStr(el.note);
    scanStr(el.language);
    if (el.fieldsFrom) vars.add(el.fieldsFrom);
    if (el.metricsFrom) vars.add(el.metricsFrom);
    if (el.stepsFrom) vars.add(el.stepsFrom);
    el.fields?.forEach((f) => {
      scanStr(f.label);
      scanStr(f.value);
    });
    el.metrics?.forEach((m) => {
      scanStr(m.label);
      scanStr(m.value);
    });
    el.steps?.forEach((s) => {
      scanStr(s.label);
      scanStr(s.detail);
    });
    el.actions?.forEach((a) => {
      scanStr(a.text);
      scanStr(a.url);
    });
  }
  return Array.from(vars);
}

function flattenObjectKeys(obj: unknown, prefix = ""): string[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      out.push(...flattenObjectKeys(v, path));
    } else {
      out.push(path);
    }
  }
  return out;
}

function setDotPathIfMissing(target: Record<string, unknown>, dotPath: string) {
  const parts = dotPath.split(".").filter(Boolean);
  if (parts.length === 0) return;
  let curr: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]!;
    if (!curr[key] || typeof curr[key] !== "object" || Array.isArray(curr[key])) {
      curr[key] = {};
    }
    curr = curr[key] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1]!;
  if (!(leaf in curr)) {
    curr[leaf] = "";
  }
}

/** Crisp miniature card preview for template gallery tiles and routing summary. */
export function MiniCardPreview({ schema }: { schema: CardTemplateSpec }) {
  const hdrCls = PREVIEW_HEADER_THEME[schema.header?.theme || "blue"] || PREVIEW_HEADER_THEME.blue;
  const elements = schema.elements ?? [];
  return (
    <div className="rounded-md border border-black/10 bg-white overflow-hidden shadow-2xs text-[10px]">
      <div className={`px-2.5 py-1.5 border-b flex items-center gap-1.5 ${hdrCls}`}>
        {schema.header?.tag && (
          <span className="rounded px-1 py-0.2 text-[9px] bg-white/90 border border-black/10 shrink-0 truncate max-w-[70px]">
            {schema.header.tag}
          </span>
        )}
        <span className="font-semibold truncate">{schema.header?.title || "未命名卡片"}</span>
      </div>
      <div className="p-2 space-y-1 bg-white">
        {elements.slice(0, 3).map((el, i) => (
          <div key={i} className="flex items-center gap-1.5 text-[9.5px] text-[#646a73]">
            <span className="opacity-70">{elementTypeIcon(el.type)}</span>
            <span className="truncate">{elementTypeLabel(el.type)} · {elementSummary(el)}</span>
          </div>
        ))}
        {elements.length > 3 && (
          <div className="text-[9px] text-[#8f959e]">+{elements.length - 3} 个更多区块</div>
        )}
      </div>
    </div>
  );
}

export function RenderedCardPreview({
  card,
  selectedTarget,
  onSelectTarget,
  simulateResolved,
}: {
  card: RenderedFeishuCardDTO;
  selectedTarget?: "header" | number;
  onSelectTarget?: (target: "header" | number) => void;
  simulateResolved?: boolean;
}) {
  const hdrCls = PREVIEW_HEADER_THEME[card.header.theme || "blue"] || PREVIEW_HEADER_THEME.blue;
  const maxWidthClass =
    card.size === "compact"
      ? "max-w-[320px]"
      : card.size === "wide"
        ? "max-w-[460px]"
        : "max-w-[380px]";

  const resolveAction = card.elements
    .flatMap((e) => e.actions ?? [])
    .find((a) => a.actionKey === "RESOLVE_CARD");
  const resolvePayload = (resolveAction?.payload ?? {}) as Record<string, string>;
  const resolvedTheme = resolvePayload.resolvedTheme || card.header.theme || "green";
  const resolvedText = (resolvePayload.resolvedText || "已由 值班成员 确认处理").replace(
    /\{\{\s*actor\s*\}\}/g,
    "值班成员",
  );
  const bannerStyle = RESOLVED_BANNER_STYLE[resolvedTheme] ?? {
    bg: "bg-[#eafaf0]",
    text: "text-[#006622]",
    icon: "text-[#00b42a]",
  };

  return (
    <div
      className={`w-full ${maxWidthClass} mx-auto rounded-xl border border-black/10 bg-white overflow-hidden shadow-md text-xs text-[#1f2329]`}
    >
      <div
        role={onSelectTarget ? "button" : undefined}
        tabIndex={onSelectTarget ? 0 : undefined}
        onClick={() => onSelectTarget?.("header")}
        className={`px-3.5 py-2.5 border-b transition-shadow ${hdrCls} ${
          onSelectTarget ? "cursor-pointer" : ""
        } ${selectedTarget === "header" ? "ring-2 ring-inset ring-primary" : ""}`}
      >
        <div className="flex items-center gap-1.5 flex-wrap">
          {card.header.tag && (
            <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-white/90 border border-black/10">
              {card.header.tag}
            </span>
          )}
          <span className="font-semibold text-[13.5px] leading-snug">
            {card.header.title || "未命名卡片"}
          </span>
        </div>
        {card.header.subtitle && (
          <div className="mt-0.5 text-[11px] opacity-80">{card.header.subtitle}</div>
        )}
      </div>

      <div className="p-3.5 space-y-2.5 bg-white">
        {card.elements.length === 0 && (
          <div className="py-4 text-center text-[11px] text-[#8f959e]">
            暂无内容区块，请在左侧点击添加
          </div>
        )}
        {card.elements.map((el, idx) => {
          const isSelected = selectedTarget === idx;
          const wrapClass = onSelectTarget
            ? `rounded-md transition-all cursor-pointer ${
                isSelected
                  ? "ring-2 ring-primary/80 bg-primary/[0.03] p-1 -m-1"
                  : "hover:bg-black/[0.02]"
              }`
            : "";
          return (
            <div
              key={idx}
              role={onSelectTarget ? "button" : undefined}
              tabIndex={onSelectTarget ? 0 : undefined}
              onClick={() => onSelectTarget?.(idx)}
              className={wrapClass}
            >
              {el.type === "divider" && <hr className="border-black/10 my-1" />}
              {el.type === "markdown" && (
                <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#1f2329]">
                  {el.content}
                </div>
              )}
              {el.type === "note" && (
                <div className="rounded bg-[#f5f6f7] px-2.5 py-1.5 text-[11px] text-[#646a73]">
                  {el.content || el.note}
                </div>
              )}
              {el.type === "code" && (
                <pre className="rounded bg-[#f5f6f7] p-2 font-mono text-[11px] overflow-x-auto text-[#1f2329]">
                  {el.content}
                </pre>
              )}
              {el.type === "fields" && (
                <div className="grid grid-cols-2 gap-2">
                  {(el.fields?.length
                    ? el.fields
                    : [{ label: "动态字段", value: el.fieldsFrom || "fields", tone: "default" }]
                  ).map((f, fi) => (
                    <div key={fi} className="rounded-md bg-[#f7f8fa] px-2.5 py-1.5">
                      <div className="text-[10.5px] text-[#8f959e]">{f.label}</div>
                      <div
                        className={`font-medium break-all text-[12px] ${
                          TONE_TEXT_CLASS[f.tone || "default"] || TONE_TEXT_CLASS.default
                        }`}
                      >
                        {f.value}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {el.type === "metrics" && (
                <div className="grid grid-cols-3 gap-2">
                  {(el.metrics?.length ? el.metrics : [{ label: "动态指标", value: "--" }]).map(
                    (m, mi) => (
                      <div
                        key={mi}
                        className="rounded-md border border-black/[0.06] px-2 py-1.5 text-center"
                      >
                        <div className="text-[10px] text-[#8f959e]">{m.label}</div>
                        <div
                          className={`font-semibold text-[13px] mt-0.5 ${
                            TONE_TEXT_CLASS[m.tone || "default"] || TONE_TEXT_CLASS.default
                          }`}
                        >
                          {m.value}
                          {m.unit ? ` ${m.unit}` : ""}
                        </div>
                      </div>
                    ),
                  )}
                </div>
              )}
              {el.type === "steps" && (
                <div className="space-y-1">
                  {(el.steps?.length ? el.steps : [{ label: "动态步骤", status: "pending" }]).map(
                    (s, si) => (
                      <div
                        key={si}
                        className="flex items-center justify-between rounded bg-[#f7f8fa] px-2.5 py-1"
                      >
                        <span className="text-[12px] flex items-center gap-1.5">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              s.status === "success"
                                ? "bg-[#00b42a]"
                                : s.status === "failed"
                                  ? "bg-[#f54a45]"
                                  : s.status === "running"
                                    ? "bg-[#3370ff]"
                                    : "bg-[#8f959e]"
                            }`}
                          />
                          {s.label}
                        </span>
                        <span className="text-[10.5px] text-[#646a73]">{s.status}</span>
                      </div>
                    ),
                  )}
                </div>
              )}
              {el.type === "actions" && el.actions?.length && !simulateResolved && (
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-black/[0.06]">
                  {el.actions.map((a) => (
                    <span
                      key={a.id}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                        a.style === "primary"
                          ? "bg-[#3370ff] text-white"
                          : a.style === "danger"
                            ? "bg-[#f54a45] text-white"
                            : "bg-[#f5f6f7] text-[#1f2329]"
                      }`}
                    >
                      {a.text}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {simulateResolved && (
          <div
            className={`flex items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-[11px] ${bannerStyle.bg} ${bannerStyle.text}`}
          >
            <div className="flex items-center gap-1.5 font-medium min-w-0">
              <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${bannerStyle.icon}`} />
              <span className="truncate">{resolvedText}</span>
            </div>
            <span className="text-[10px] opacity-75 shrink-0">刚刚</span>
          </div>
        )}
      </div>
    </div>
  );
}

function SampleDataPanel({
  sampleDataJson,
  onChangeJson,
  schema,
  defaultExpanded = false,
}: {
  sampleDataJson: string;
  onChangeJson: (nextJson: string) => void;
  schema: CardTemplateSpec;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [mode, setMode] = useState<"kv" | "json">("kv");

  const parseKV = (): Array<[string, string]> | null => {
    try {
      const obj = JSON.parse(sampleDataJson || "{}");
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
      const entries = Object.entries(obj as Record<string, unknown>);
      if (entries.some(([, v]) => v !== null && typeof v === "object")) {
        return null;
      }
      return entries.map(([k, v]) => [k, v == null ? "" : String(v)]);
    } catch {
      return null;
    }
  };

  const kvRows = parseKV();
  const effectiveMode = mode === "kv" && kvRows === null ? "json" : mode;
  const detectedVars = extractTemplateVariablePaths(schema);

  const commitKV = (rows: Array<[string, string]>) => {
    const nextObj: Record<string, string> = {};
    for (const [k, v] of rows) {
      if (k.trim()) nextObj[k.trim()] = v;
    }
    onChangeJson(JSON.stringify(nextObj, null, 2));
  };

  const handleExtractMissingVars = () => {
    let base: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(sampleDataJson || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        base = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      base = {};
    }
    for (const v of detectedVars) {
      setDotPathIfMissing(base, v);
    }
    onChangeJson(JSON.stringify(base, null, 2));
    setExpanded(true);
    toast.success(`已同步 ${detectedVars.length} 个模板变量到测试输入`);
  };

  return (
    <div className="rounded-lg border bg-background/95 shadow-xs overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-muted/20">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1.5 text-[11px] font-medium text-foreground hover:text-primary"
        >
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          <span>模拟测试变量 ({detectedVars.length} 个已引用字段)</span>
        </button>

        <div className="flex items-center gap-1.5">
          {detectedVars.length > 0 && (
            <button
              type="button"
              onClick={handleExtractMissingVars}
              className="inline-flex items-center gap-1 rounded border bg-background px-2 py-0.5 text-[10.5px] font-medium hover:bg-muted"
            >
              <Sparkles className="h-3 w-3 text-primary" />
              自动提取变量
            </button>
          )}
          {expanded && (
            <div className="inline-flex rounded-md border bg-background p-0.5 text-[10.5px]">
              <button
                type="button"
                disabled={kvRows === null}
                onClick={() => setMode("kv")}
                className={`rounded px-1.5 py-0.5 font-medium ${
                  effectiveMode === "kv"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground disabled:opacity-40"
                }`}
              >
                表单
              </button>
              <button
                type="button"
                onClick={() => setMode("json")}
                className={`rounded px-1.5 py-0.5 font-medium ${
                  effectiveMode === "json"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground"
                }`}
              >
                JSON
              </button>
            </div>
          )}
        </div>
      </div>

      {expanded && (
        <div className="p-2.5 border-t">
          {effectiveMode === "kv" && kvRows !== null ? (
            <div className="space-y-1.5">
              {kvRows.map(([k, v], idx) => (
                <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                  <input
                    value={k}
                    onChange={(e) => {
                      const next = [...kvRows];
                      next[idx] = [e.target.value, v];
                      commitKV(next);
                    }}
                    placeholder="变量名"
                    className="col-span-4 h-7 rounded border bg-background px-2 text-xs font-mono"
                  />
                  <input
                    value={v}
                    onChange={(e) => {
                      const next = [...kvRows];
                      next[idx] = [k, e.target.value];
                      commitKV(next);
                    }}
                    placeholder="示例值"
                    className="col-span-7 h-7 rounded border bg-background px-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => commitKV(kvRows.filter((_, i) => i !== idx))}
                    className="col-span-1 text-xs text-destructive text-center"
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => commitKV([...kvRows, [`var_${kvRows.length + 1}`, ""]])}
                className="text-[11px] text-primary hover:underline"
              >
                + 添加变量
              </button>
            </div>
          ) : (
            <textarea
              rows={4}
              value={sampleDataJson}
              onChange={(e) => onChangeJson(e.target.value)}
              className="w-full rounded-md border bg-background p-2 text-xs font-mono leading-relaxed"
            />
          )}
        </div>
      )}
    </div>
  );
}

function VariableQuickChips({
  vars,
  onInsert,
}: {
  vars: string[];
  onInsert: (token: string) => void;
}) {
  if (vars.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 pt-1">
      <span className="text-[10px] text-muted-foreground">快速插入：</span>
      {vars.slice(0, 6).map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => onInsert(`{{${v}}}`)}
          className="rounded border bg-muted/40 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground hover:text-foreground hover:bg-muted"
        >
          {`{{${v}}}`}
        </button>
      ))}
    </div>
  );
}

function BlockInspector({
  element,
  availableVars,
  agents = [],
  onUpdate,
  onRemove,
}: {
  element: CardTemplateElementSpec;
  availableVars: string[];
  agents?: Array<{ id: string; name: string }>;
  onUpdate: (patch: Partial<CardTemplateElementSpec>) => void;
  onRemove: () => void;
}) {
  if (element.type === "markdown" || element.type === "note") {
    return (
      <div className="space-y-2">
        <label className="block text-xs font-medium text-muted-foreground">
          {element.type === "markdown" ? "Markdown 正文模板" : "备注提示内容"}
        </label>
        <textarea
          rows={6}
          value={element.content ?? element.note ?? ""}
          onChange={(e) =>
            onUpdate({
              content: e.target.value,
              ...(element.type === "note" ? { note: undefined } : {}),
            })
          }
          placeholder="支持 Markdown 与 {{dot.path | 默认值}} 变量插值"
          className="w-full rounded-md border bg-background p-2.5 text-xs leading-relaxed"
        />
        <VariableQuickChips
          vars={availableVars}
          onInsert={(tok) =>
            onUpdate({ content: `${element.content ?? element.note ?? ""}${tok}` })
          }
        />
      </div>
    );
  }

  if (element.type === "code") {
    return (
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            代码语言
          </label>
          <input
            value={element.language ?? ""}
            onChange={(e) => onUpdate({ language: e.target.value })}
            placeholder="json / bash / sql / text"
            className="w-full h-8 rounded-md border bg-background px-2.5 text-xs font-mono"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            内容模板
          </label>
          <textarea
            rows={6}
            value={element.content ?? ""}
            onChange={(e) => onUpdate({ content: e.target.value })}
            placeholder="{{payload}}"
            className="w-full rounded-md border bg-background p-2.5 text-xs font-mono"
          />
          <VariableQuickChips
            vars={availableVars}
            onInsert={(tok) => onUpdate({ content: `${element.content ?? ""}${tok}` })}
          />
        </div>
      </div>
    );
  }

  if (element.type === "fields") {
    return (
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            动态对象 / 数组路径 (`fieldsFrom`)
          </label>
          <input
            value={element.fieldsFrom ?? ""}
            onChange={(e) => onUpdate({ fieldsFrom: e.target.value || undefined })}
            placeholder="可选，如 meta（自动展开键值）"
            className="w-full h-8 rounded-md border bg-background px-2.5 text-xs font-mono"
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">静态 / 插值字段</span>
            <button
              type="button"
              onClick={() =>
                onUpdate({
                  fields: [...(element.fields ?? []), { label: "", value: "", tone: "default" }],
                })
              }
              className="text-xs text-primary hover:underline"
            >
              + 添加字段
            </button>
          </div>
          {(element.fields ?? []).map((f: CardTemplateField, fi: number) => (
            <div key={fi} className="rounded-md border p-2 space-y-1.5 bg-background">
              <div className="flex items-center gap-1.5">
                <input
                  value={f.label}
                  onChange={(e) => {
                    const nextFields = [...(element.fields ?? [])];
                    nextFields[fi] = { ...f, label: e.target.value };
                    onUpdate({ fields: nextFields });
                  }}
                  placeholder="标签名"
                  className="flex-1 h-7 rounded border bg-background px-2 text-xs"
                />
                <select
                  value={f.tone || "default"}
                  onChange={(e) => {
                    const nextFields = [...(element.fields ?? [])];
                    nextFields[fi] = { ...f, tone: e.target.value };
                    onUpdate({ fields: nextFields });
                  }}
                  className="h-7 rounded border bg-background px-1.5 text-xs"
                >
                  {TONE_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    onUpdate({
                      fields: (element.fields ?? []).filter((_, i) => i !== fi),
                    })
                  }
                  className="px-1.5 text-xs text-destructive"
                >
                  ×
                </button>
              </div>
              <input
                value={f.value}
                onChange={(e) => {
                  const nextFields = [...(element.fields ?? [])];
                  nextFields[fi] = { ...f, value: e.target.value };
                  onUpdate({ fields: nextFields });
                }}
                placeholder="值或 {{path}}"
                className="w-full h-7 rounded border bg-background px-2 text-xs font-mono"
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (element.type === "metrics") {
    return (
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            动态数组路径 (`metricsFrom`)
          </label>
          <input
            value={element.metricsFrom ?? ""}
            onChange={(e) => onUpdate({ metricsFrom: e.target.value || undefined })}
            placeholder="可选，如 metrics"
            className="w-full h-8 rounded-md border bg-background px-2.5 text-xs font-mono"
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">指标项</span>
            <button
              type="button"
              onClick={() =>
                onUpdate({
                  metrics: [...(element.metrics ?? []), { label: "", value: "", tone: "blue" }],
                })
              }
              className="text-xs text-primary hover:underline"
            >
              + 添加指标
            </button>
          </div>
          {(element.metrics ?? []).map((m, mi) => (
            <div key={mi} className="rounded-md border p-2 space-y-1.5 bg-background">
              <div className="flex items-center gap-1.5">
                <input
                  value={m.label}
                  onChange={(e) => {
                    const nextM = [...(element.metrics ?? [])];
                    nextM[mi] = { ...m, label: e.target.value };
                    onUpdate({ metrics: nextM });
                  }}
                  placeholder="指标名"
                  className="flex-1 h-7 rounded border bg-background px-2 text-xs"
                />
                <input
                  value={m.unit ?? ""}
                  onChange={(e) => {
                    const nextM = [...(element.metrics ?? [])];
                    nextM[mi] = { ...m, unit: e.target.value };
                    onUpdate({ metrics: nextM });
                  }}
                  placeholder="单位"
                  className="w-16 h-7 rounded border bg-background px-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdate({
                      metrics: (element.metrics ?? []).filter((_, i) => i !== mi),
                    })
                  }
                  className="px-1.5 text-xs text-destructive"
                >
                  ×
                </button>
              </div>
              <input
                value={m.value}
                onChange={(e) => {
                  const nextM = [...(element.metrics ?? [])];
                  nextM[mi] = { ...m, value: e.target.value };
                  onUpdate({ metrics: nextM });
                }}
                placeholder="数值或 {{path}}"
                className="w-full h-7 rounded border bg-background px-2 text-xs font-mono"
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (element.type === "steps") {
    return (
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-muted-foreground mb-1">
            动态数组路径 (`stepsFrom`)
          </label>
          <input
            value={element.stepsFrom ?? ""}
            onChange={(e) => onUpdate({ stepsFrom: e.target.value || undefined })}
            placeholder="可选，如 steps"
            className="w-full h-8 rounded-md border bg-background px-2.5 text-xs font-mono"
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">步骤列表</span>
            <button
              type="button"
              onClick={() =>
                onUpdate({
                  steps: [...(element.steps ?? []), { label: "", status: "pending", detail: "" }],
                })
              }
              className="text-xs text-primary hover:underline"
            >
              + 添加步骤
            </button>
          </div>
          {(element.steps ?? []).map((s, si) => (
            <div key={si} className="rounded-md border p-2 space-y-1.5 bg-background">
              <div className="flex items-center gap-1.5">
                <input
                  value={s.label}
                  onChange={(e) => {
                    const nextS = [...(element.steps ?? [])];
                    nextS[si] = { ...s, label: e.target.value };
                    onUpdate({ steps: nextS });
                  }}
                  placeholder="步骤名称"
                  className="flex-1 h-7 rounded border bg-background px-2 text-xs"
                />
                <select
                  value={s.status}
                  onChange={(e) => {
                    const nextS = [...(element.steps ?? [])];
                    nextS[si] = { ...s, status: e.target.value };
                    onUpdate({ steps: nextS });
                  }}
                  className="h-7 rounded border bg-background px-1.5 text-xs"
                >
                  <option value="pending">待执行</option>
                  <option value="running">进行中</option>
                  <option value="success">成功</option>
                  <option value="failed">失败</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    onUpdate({
                      steps: (element.steps ?? []).filter((_, i) => i !== si),
                    })
                  }
                  className="px-1.5 text-xs text-destructive"
                >
                  ×
                </button>
              </div>
              <input
                value={s.detail ?? ""}
                onChange={(e) => {
                  const nextS = [...(element.steps ?? [])];
                  nextS[si] = { ...s, detail: e.target.value };
                  onUpdate({ steps: nextS });
                }}
                placeholder="详情说明"
                className="w-full h-7 rounded border bg-background px-2 text-xs"
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (element.type === "actions") {
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">交互按钮列表</span>
          <button
            type="button"
            onClick={() =>
              onUpdate({
                actions: [
                  ...(element.actions ?? []),
                  {
                    id: `act-${Date.now().toString(36).slice(-4)}-${(element.actions ?? []).length}`,
                    text: "操作按钮",
                    style: "default",
                    actionKey: "RESOLVE_CARD",
                    payload: { resolvedText: "已由 {{actor}} 处理", resolvedTheme: "green" },
                  },
                ],
              })
            }
            className="text-xs text-primary hover:underline"
          >
            + 添加按钮
          </button>
        </div>

        {(element.actions ?? []).map((act: CardTemplateAction, ai: number) => {
          const updateAction = (patch: Partial<CardTemplateAction>) => {
            const nextActions = [...(element.actions ?? [])];
            nextActions[ai] = { ...act, ...patch };
            onUpdate({ actions: nextActions });
          };
          const payload = (act.payload ?? {}) as Record<string, string>;
          const isBuiltInKey = ACTION_KEY_OPTIONS.some((o) => o.value === act.actionKey);
          return (
            <div key={act.id || ai} className="rounded-md border p-2.5 space-y-2 bg-background">
              <div className="flex items-center gap-1.5">
                <input
                  value={act.text}
                  onChange={(e) => updateAction({ text: e.target.value })}
                  placeholder="按钮文案"
                  className="flex-1 h-7 rounded border bg-background px-2 text-xs"
                />
                <select
                  value={act.style || "default"}
                  onChange={(e) =>
                    updateAction({ style: e.target.value as CardTemplateAction["style"] })
                  }
                  className="h-7 rounded border bg-background px-1.5 text-xs"
                >
                  <option value="primary">主按钮</option>
                  <option value="default">次按钮</option>
                  <option value="danger">警示红</option>
                  <option value="outline">描边</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    onUpdate({
                      actions: (element.actions ?? []).filter((_, i) => i !== ai),
                    })
                  }
                  className="px-1.5 text-xs text-destructive"
                >
                  ×
                </button>
              </div>

              <select
                value={isBuiltInKey ? act.actionKey : "CUSTOM"}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  if (nextKey === "CUSTOM") {
                    if (isBuiltInKey) updateAction({ actionKey: "CUSTOM_ACTION" });
                  } else {
                    updateAction({ actionKey: nextKey });
                  }
                }}
                className="w-full h-7 rounded border bg-background px-2 text-xs"
              >
                {ACTION_KEY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
                <option value="CUSTOM">自定义 ActionKey</option>
              </select>

              {!isBuiltInKey && (
                <input
                  value={act.actionKey}
                  onChange={(e) => updateAction({ actionKey: e.target.value })}
                  placeholder="输入自定义 actionKey"
                  className="w-full h-7 rounded border bg-background px-2 text-xs font-mono"
                />
              )}

              {act.actionKey === "OPEN_URL" && (
                <input
                  value={act.url ?? ""}
                  onChange={(e) => updateAction({ url: e.target.value })}
                  placeholder="目标 URL，支持 {{url}}"
                  className="w-full h-7 rounded border bg-background px-2 text-xs font-mono"
                />
              )}
              {act.actionKey === "RESOLVE_CARD" && (
                <div className="space-y-1.5">
                  <input
                    value={payload.resolvedText ?? ""}
                    onChange={(e) =>
                      updateAction({ payload: { ...payload, resolvedText: e.target.value } })
                    }
                    placeholder="处理后状态文案，如 已由 {{actor}} 确认"
                    className="w-full h-7 rounded border bg-background px-2 text-xs"
                  />
                  <select
                    value={payload.resolvedTheme ?? "green"}
                    onChange={(e) =>
                      updateAction({ payload: { ...payload, resolvedTheme: e.target.value } })
                    }
                    className="w-full h-7 rounded border bg-background px-2 text-xs"
                  >
                    {HEADER_THEME_SWATCHES.map((sw) => (
                      <option key={sw.value} value={sw.value}>
                        完成横幅颜色：{sw.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {act.actionKey === "CREATE_MULTICA_ISSUE" && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-muted-foreground">点击后创建任务并派发执行</span>
                  </div>
                  <input
                    value={payload.title ?? ""}
                    onChange={(e) =>
                      updateAction({ payload: { ...payload, title: e.target.value } })
                    }
                    placeholder="任务标题，如 {{title}}"
                    className="w-full h-7 rounded border bg-background px-2 text-xs font-mono"
                  />
                  <input
                    value={payload.description ?? ""}
                    onChange={(e) =>
                      updateAction({ payload: { ...payload, description: e.target.value } })
                    }
                    placeholder="任务描述，如 {{content}}"
                    className="w-full h-7 rounded border bg-background px-2 text-xs font-mono"
                  />
                  <select
                    aria-label="指派智能体执行"
                    value={payload.assigneeAgentId ?? ""}
                    onChange={(e) =>
                      updateAction({
                        payload: {
                          ...payload,
                          assigneeAgentId: e.target.value || "",
                        },
                      })
                    }
                    className="w-full h-7 rounded border bg-background px-2 text-xs"
                  >
                    <option value="">暂不指派智能体（创建为待认领任务）</option>
                    {agents.map((ag) => (
                      <option key={ag.id} value={ag.id}>
                        创建后立即派给：{ag.name}
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      value={payload.projectKey ?? ""}
                      onChange={(e) =>
                        updateAction({ payload: { ...payload, projectKey: e.target.value } })
                      }
                      placeholder="所属项目标识（可选）"
                      className="h-7 rounded border bg-background px-2 text-xs font-mono"
                    />
                    <select
                      value={payload.priority ?? "medium"}
                      onChange={(e) =>
                        updateAction({ payload: { ...payload, priority: e.target.value } })
                      }
                      className="h-7 rounded border bg-background px-1.5 text-xs"
                    >
                      <option value="urgent">紧急</option>
                      <option value="high">高优先级</option>
                      <option value="medium">中优先级</option>
                      <option value="low">低优先级</option>
                    </select>
                  </div>
                </div>
              )}
              {act.actionKey === "TRANSITION_ISSUE" && (
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    value={payload.issueKey ?? ""}
                    onChange={(e) =>
                      updateAction({ payload: { ...payload, issueKey: e.target.value } })
                    }
                    placeholder="任务 {{issueKey}}"
                    className="h-7 rounded border bg-background px-2 text-xs font-mono"
                  />
                  <input
                    value={payload.targetStatus ?? ""}
                    onChange={(e) =>
                      updateAction({ payload: { ...payload, targetStatus: e.target.value } })
                    }
                    placeholder="目标状态 (done)"
                    className="h-7 rounded border bg-background px-2 text-xs font-mono"
                  />
                </div>
              )}
              {act.actionKey === "REPLY_MESSAGE" && (
                <input
                  value={payload.replyContent ?? ""}
                  onChange={(e) =>
                    updateAction({ payload: { ...payload, replyContent: e.target.value } })
                  }
                  placeholder="点击后回复的文案"
                  className="w-full h-7 rounded border bg-background px-2 text-xs"
                />
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="rounded-md border border-dashed p-3.5 space-y-2.5 text-xs text-muted-foreground">
      <div>水平分割线用于区分上下信息层级，无需额外参数。</div>
      <Button type="button" size="sm" variant="outline" onClick={onRemove}>
        <Trash2 className="h-3.5 w-3.5 mr-1 text-destructive" />
        移除此分割线
      </Button>
    </div>
  );
}

export function CardStudioDialog({
  open,
  onOpenChange,
  draft,
  onChangeDraft,
  agents = [],
  previewCard,
  previewing,
  saving,
  onRequestPreview,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: TemplateDraft;
  onChangeDraft: (updater: (prev: TemplateDraft) => TemplateDraft) => void;
  agents?: Array<{ id: string; name: string }>;
  previewCard: RenderedFeishuCardDTO | null;
  previewing: boolean;
  saving: boolean;
  onRequestPreview: (schema: CardTemplateSpec, sampleData: Record<string, unknown>) => void;
  onSave: (schema: CardTemplateSpec, sampleData: Record<string, unknown>) => void;
}) {
  const [studioMode, setStudioMode] = useState<"visual" | "json">("visual");
  const [selectedTarget, setSelectedTarget] = useState<"header" | number>("header");
  const [schemaJsonText, setSchemaJsonText] = useState<string>("");
  const [simulateResolved, setSimulateResolved] = useState(false);

  useEffect(() => {
    if (open) {
      setStudioMode("visual");
      setSelectedTarget("header");
      setSimulateResolved(false);
      setSchemaJsonText(JSON.stringify(buildSchemaFromDraft(draft), null, 2));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draft.id]);

  useEffect(() => {
    if (studioMode === "visual" && open) {
      setSchemaJsonText(JSON.stringify(buildSchemaFromDraft(draft), null, 2));
    }
  }, [
    open,
    studioMode,
    draft.size,
    draft.tag,
    draft.title,
    draft.subtitle,
    draft.theme,
    draft.elements,
  ]);

  const parseCurrentPayload = (): {
    schema: CardTemplateSpec;
    sampleData: Record<string, unknown>;
  } | null => {
    let schema: CardTemplateSpec;
    if (studioMode === "json") {
      try {
        const parsed = JSON.parse(schemaJsonText) as CardTemplateSpec;
        if (
          !parsed ||
          typeof parsed !== "object" ||
          !parsed.header ||
          !Array.isArray(parsed.elements)
        ) {
          toast.error("Schema 必须包含 header 对象与 elements 数组");
          return null;
        }
        schema = parsed;
      } catch {
        toast.error("Schema JSON 语法有误");
        return null;
      }
    } else {
      schema = buildSchemaFromDraft(draft);
    }

    let sampleData: Record<string, unknown> = {};
    try {
      const parsedSample = JSON.parse(draft.sampleDataJson || "{}");
      if (!parsedSample || typeof parsedSample !== "object" || Array.isArray(parsedSample)) {
        toast.error("测试变量必须是 JSON 对象");
        return null;
      }
      sampleData = parsedSample as Record<string, unknown>;
    } catch {
      toast.error("测试变量 JSON 语法有误");
      return null;
    }

    return { schema, sampleData };
  };

  const switchMode = (target: "visual" | "json") => {
    if (target === studioMode) return;
    if (target === "visual") {
      try {
        const parsed = JSON.parse(schemaJsonText) as CardTemplateSpec;
        if (
          !parsed ||
          typeof parsed !== "object" ||
          !parsed.header ||
          !Array.isArray(parsed.elements)
        ) {
          toast.error("Schema 必须包含 header 与 elements，无法切回画布模式");
          return;
        }
        onChangeDraft((prev) => ({
          ...prev,
          size: parsed.size || "standard",
          tag: parsed.header.tag || "",
          title: parsed.header.title || "",
          subtitle: parsed.header.subtitle || "",
          theme: parsed.header.theme || "blue",
          elements: parsed.elements,
        }));
        setSelectedTarget("header");
        setStudioMode("visual");
      } catch {
        toast.error("Schema JSON 语法有误，请先修正后再切回画布模式");
      }
    } else {
      setSchemaJsonText(JSON.stringify(buildSchemaFromDraft(draft), null, 2));
      setStudioMode("json");
    }
  };

  const updateElements = (nextElements: CardTemplateElementSpec[]) => {
    onChangeDraft((prev) => ({ ...prev, elements: nextElements }));
  };

  const addBlock = (type: CardTemplateElementSpec["type"]) => {
    const next = [...draft.elements, createDefaultElement(type)];
    updateElements(next);
    setSelectedTarget(next.length - 1);
  };

  const duplicateBlock = (index: number) => {
    const clone = JSON.parse(JSON.stringify(draft.elements[index])) as CardTemplateElementSpec;
    if (clone.actions) {
      clone.actions = clone.actions.map((a, i) => ({
        ...a,
        id: `${a.id}-copy-${i}`,
      }));
    }
    const next = [...draft.elements];
    next.splice(index + 1, 0, clone);
    updateElements(next);
    setSelectedTarget(index + 1);
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.elements.length) return;
    const next = [...draft.elements];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item!);
    updateElements(next);
    setSelectedTarget(target);
  };

  const removeBlock = (index: number) => {
    const next = draft.elements.filter((_, i) => i !== index);
    updateElements(next);
    if (selectedTarget === index) {
      setSelectedTarget(next.length > 0 ? Math.min(index, next.length - 1) : "header");
    } else if (typeof selectedTarget === "number" && selectedTarget > index) {
      setSelectedTarget(selectedTarget - 1);
    }
  };

  const currentSchema = buildSchemaFromDraft(draft);
  let sampleVarNames: string[] = [];
  try {
    sampleVarNames = flattenObjectKeys(JSON.parse(draft.sampleDataJson || "{}"));
  } catch {
    sampleVarNames = [];
  }
  const availableVars = Array.from(
    new Set([...sampleVarNames, ...extractTemplateVariablePaths(currentSchema)]),
  );

  const fallbackCard: RenderedFeishuCardDTO = {
    id: "live-preview",
    size: draft.size,
    header: {
      tag: draft.tag.trim() || undefined,
      title: draft.title.trim() || "卡片主标题",
      subtitle: draft.subtitle.trim() || undefined,
      theme: draft.theme.startsWith("{{") ? "blue" : draft.theme || "blue",
    },
    elements: draft.elements,
  };

  const activeBlock =
    typeof selectedTarget === "number" ? draft.elements[selectedTarget] : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-[1160px] w-[95vw] h-[88vh] max-h-[88vh] p-0 gap-0 flex flex-col overflow-hidden"
      >
        <DialogTitle className="sr-only">卡片模板设计器</DialogTitle>
        <DialogDescription className="sr-only">
          通过结构大纲、实时画布和属性面板编排 IM 交互卡片模板
        </DialogDescription>

        {/* Studio Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-background px-4 py-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary shrink-0">
              <Blocks className="h-4 w-4" />
            </div>
            <input
              value={draft.name}
              onChange={(e) => onChangeDraft((d) => ({ ...d, name: e.target.value }))}
              placeholder="输入模板名称 *"
              className="h-8 w-52 rounded-md border bg-background px-2.5 text-sm font-medium"
            />
            <input
              value={draft.description}
              onChange={(e) => onChangeDraft((d) => ({ ...d, description: e.target.value }))}
              placeholder="用途说明（可选）"
              className="hidden sm:block h-8 flex-1 max-w-xs rounded-md border bg-background px-2.5 text-xs text-muted-foreground"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => switchMode("visual")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  studioMode === "visual"
                    ? "bg-background shadow-xs text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                画布编排
              </button>
              <button
                type="button"
                onClick={() => switchMode("json")}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors ${
                  studioMode === "json"
                    ? "bg-background shadow-xs text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Code className="h-3 w-3" />
                JSON 源码
              </button>
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={previewing}
              onClick={() => {
                const payload = parseCurrentPayload();
                if (payload) onRequestPreview(payload.schema, payload.sampleData);
              }}
            >
              <Eye className="h-3.5 w-3.5 mr-1" />
              {previewing ? "渲染中..." : "刷新预览"}
            </Button>

            <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => {
                if (!draft.name.trim()) {
                  toast.error("请先填写模板名称");
                  return;
                }
                const payload = parseCurrentPayload();
                if (payload) onSave(payload.schema, payload.sampleData);
              }}
            >
              {saving ? "保存中..." : "保存模板"}
            </Button>
          </div>
        </div>

        {/* Main Studio Body */}
        {studioMode === "json" ? (
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x overflow-hidden">
            <div className="flex flex-col min-h-0 p-4 bg-background">
              <div className="text-xs font-medium text-muted-foreground mb-2">
                声明式 Card V2 Schema JSON
              </div>
              <textarea
                value={schemaJsonText}
                onChange={(e) => setSchemaJsonText(e.target.value)}
                className="flex-1 w-full rounded-md border bg-muted/20 p-3 text-xs font-mono leading-relaxed resize-none"
              />
            </div>
            <div className="flex flex-col min-h-0 p-4 bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:16px_16px] dark:bg-[radial-gradient(rgba(255,255,255,0.06)_1px,transparent_1px)] overflow-y-auto justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-muted-foreground mb-2">
                  实时渲染预览
                </div>
                <RenderedCardPreview
                  card={previewCard ?? fallbackCard}
                  simulateResolved={simulateResolved}
                />
              </div>
              <SampleDataPanel
                sampleDataJson={draft.sampleDataJson}
                onChangeJson={(nextJson) =>
                  onChangeDraft((d) => ({ ...d, sampleDataJson: nextJson }))
                }
                schema={currentSchema}
                defaultExpanded
              />
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x overflow-hidden">
            {/* Left Pane: Card Outline & Component Palette */}
            <div className="lg:col-span-3 flex flex-col min-h-0 bg-background overflow-y-auto p-3 space-y-4">
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground px-1">
                  卡片结构大纲 ({draft.elements.length} 区块)
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedTarget("header")}
                  className={`w-full flex items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                    selectedTarget === "header"
                      ? "bg-primary/10 text-primary font-medium ring-1 ring-primary/30"
                      : "hover:bg-muted/60"
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Palette className="h-3.5 w-3.5 shrink-0" />
                    卡片头部 (Header)
                  </span>
                  <span className="text-[10px] opacity-70">{draft.size}</span>
                </button>

                {draft.elements.map((el, idx) => {
                  const selected = selectedTarget === idx;
                  return (
                    <div
                      key={idx}
                      className={`group flex items-center justify-between gap-1 rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                        selected
                          ? "bg-primary/10 text-primary ring-1 ring-primary/30"
                          : "hover:bg-muted/60"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedTarget(idx)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="opacity-75">{elementTypeIcon(el.type)}</span>
                          <span className="font-medium truncate">{elementTypeLabel(el.type)}</span>
                          <span className="text-[10px] font-mono opacity-50">#{idx + 1}</span>
                        </div>
                        <div className="text-[10.5px] text-muted-foreground truncate pl-5">
                          {elementSummary(el)}
                        </div>
                      </button>

                      <div className="flex items-center shrink-0 opacity-60 group-hover:opacity-100">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveBlock(idx, -1)}
                          aria-label={`上移区块 ${idx + 1}`}
                          className="p-0.5 hover:text-foreground disabled:opacity-25"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === draft.elements.length - 1}
                          onClick={() => moveBlock(idx, 1)}
                          aria-label={`下移区块 ${idx + 1}`}
                          className="p-0.5 hover:text-foreground disabled:opacity-25"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateBlock(idx)}
                          aria-label={`复制区块 ${idx + 1}`}
                          title="复制区块"
                          className="p-0.5 hover:text-foreground"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeBlock(idx)}
                          aria-label={`删除区块 ${idx + 1}`}
                          className="p-0.5 text-destructive hover:opacity-80"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="border-t pt-3 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground px-1">
                  + 添加区块
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {ELEMENT_TYPE_META.map((item) => (
                    <Button
                      key={item.type}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => addBlock(item.type)}
                      className="h-7 justify-start px-2 text-[11px]"
                    >
                      <Plus className="h-3 w-3 mr-1 shrink-0" />
                      {item.label}
                    </Button>
                  ))}
                </div>
              </div>
            </div>

            {/* Center Pane: Dotted Canvas + State Toggle + Collapsible Mock Data */}
            <div className="lg:col-span-5 flex flex-col min-h-0 bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:16px_16px] dark:bg-[radial-gradient(rgba(255,255,255,0.06)_1px,transparent_1px)] overflow-y-auto p-4 justify-between gap-4">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground bg-background/90 border rounded-full px-2.5 py-0.5">
                    实时渲染预览 · 点击画布块选中配置
                  </span>
                  <div className="flex items-center gap-1.5">
                    <div className="inline-flex rounded-full border bg-background/95 p-0.5 text-[10.5px]">
                      <button
                        type="button"
                        onClick={() => setSimulateResolved(false)}
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          !simulateResolved ? "bg-muted text-foreground" : "text-muted-foreground"
                        }`}
                      >
                        未处理态
                      </button>
                      <button
                        type="button"
                        onClick={() => setSimulateResolved(true)}
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          simulateResolved
                            ? "bg-emerald-50 text-emerald-700"
                            : "text-muted-foreground"
                        }`}
                      >
                        已完成态
                      </button>
                    </div>
                  </div>
                </div>

                <div className="py-1">
                  <RenderedCardPreview
                    card={previewCard ?? fallbackCard}
                    selectedTarget={selectedTarget}
                    onSelectTarget={setSelectedTarget}
                    simulateResolved={simulateResolved}
                  />
                </div>
              </div>

              <SampleDataPanel
                sampleDataJson={draft.sampleDataJson}
                onChangeJson={(nextJson) =>
                  onChangeDraft((d) => ({ ...d, sampleDataJson: nextJson }))
                }
                schema={currentSchema}
              />
            </div>

            {/* Right Pane: Single-Target Property Inspector */}
            <div className="lg:col-span-4 flex flex-col min-h-0 bg-background overflow-y-auto p-4 space-y-4">
              <div className="flex items-center justify-between border-b pb-2.5">
                <div>
                  <div className="text-xs font-semibold">
                    {selectedTarget === "header"
                      ? "卡片头部属性 (Header)"
                      : activeBlock
                        ? `区块 #${(selectedTarget as number) + 1} · ${elementTypeLabel(activeBlock.type)}`
                        : "属性配置"}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    所有文本支持 `&#123;&#123;字段路径 | 回退默认值&#125;&#125;`
                  </div>
                </div>
              </div>

              {selectedTarget === "header" ? (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1">
                      头部徽标 (`header.tag`)
                    </label>
                    <input
                      value={draft.tag}
                      onChange={(e) => onChangeDraft((d) => ({ ...d, tag: e.target.value }))}
                      placeholder="{{source | 团队通知}}"
                      className="w-full h-8 rounded-md border bg-background px-2.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1">
                      主标题 (`header.title`)
                    </label>
                    <input
                      value={draft.title}
                      onChange={(e) => onChangeDraft((d) => ({ ...d, title: e.target.value }))}
                      placeholder="{{title | 事件通知}}"
                      className="w-full h-8 rounded-md border bg-background px-2.5 text-xs font-mono"
                    />
                    <VariableQuickChips
                      vars={availableVars}
                      onInsert={(tok) =>
                        onChangeDraft((d) => ({ ...d, title: `${d.title}${tok}` }))
                      }
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1">
                      副标题 (`header.subtitle`)
                    </label>
                    <input
                      value={draft.subtitle}
                      onChange={(e) => onChangeDraft((d) => ({ ...d, subtitle: e.target.value }))}
                      placeholder="{{subtitle}}"
                      className="w-full h-8 rounded-md border bg-background px-2.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1">
                      卡片宽度 (`size`)
                    </label>
                    <select
                      value={draft.size}
                      onChange={(e) =>
                        onChangeDraft((d) => ({
                          ...d,
                          size: e.target.value as "compact" | "standard" | "wide",
                        }))
                      }
                      className="w-full h-8 rounded-md border bg-background px-2.5 text-xs"
                    >
                      {CARD_SIZES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-muted-foreground">
                      主题色 (`header.theme`)
                    </label>
                    <div className="flex items-center gap-1.5">
                      {HEADER_THEME_SWATCHES.map((sw) => (
                        <button
                          key={sw.value}
                          type="button"
                          title={sw.label}
                          aria-label={`选择主题色 ${sw.label}`}
                          onClick={() => onChangeDraft((d) => ({ ...d, theme: sw.value }))}
                          className={`h-5 w-5 rounded-full ${sw.cls} transition-transform ${
                            draft.theme === sw.value
                              ? "ring-2 ring-offset-1 ring-primary scale-110"
                              : "opacity-75 hover:opacity-100"
                          }`}
                        />
                      ))}
                    </div>
                    <input
                      value={draft.theme}
                      onChange={(e) => onChangeDraft((d) => ({ ...d, theme: e.target.value }))}
                      placeholder="blue / orange / {{theme | blue}}"
                      className="w-full h-8 rounded-md border bg-background px-2.5 text-xs font-mono"
                    />
                  </div>
                </div>
              ) : activeBlock ? (
                <BlockInspector
                  element={activeBlock}
                  availableVars={availableVars}
                  agents={agents}
                  onUpdate={(patch) => {
                    const idx = selectedTarget as number;
                    updateElements(
                      draft.elements.map((el, i) => (i === idx ? { ...el, ...patch } : el)),
                    );
                  }}
                  onRemove={() => removeBlock(selectedTarget as number)}
                />
              ) : null}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
