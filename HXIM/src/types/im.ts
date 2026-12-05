export interface User {
  id: string;
  name: string;
  email?: string;
  avatar: string;
  avatarColor?: string;
  initials?: string;
  department: string;
  role: string;
  isBot?: boolean;
  userType?: 'human' | 'digital_employee' | 'webhook_bot';
  agentProfile?: {
    agentId: string;
    slug: string;
    name: string;
    mode: 'LLM' | 'WEBHOOK' | 'MULTICA';
    modelName: string | null;
    apiBaseUrl: string | null;
    hasModelConfigured: boolean;
  } | null;
}

export interface ImAttachment {
  id: string;
  channelId: string;
  messageId: string | null;
  uploaderId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  createdAt: string;
}

export type CardTheme =
  | 'blue'
  | 'green'
  | 'orange'
  | 'red'
  | 'carmine'
  | 'grey'
  | 'purple';

export interface CardSource {
  provider: 'jira' | 'git' | 'ci' | 'alert' | 'agent' | 'system' | string;
  label: string;
  url?: string;
}

export interface CardAction {
  id: string;
  text: string;
  style: 'primary' | 'danger' | 'default';
  actionKey: string;
  payload?: Record<string, unknown>;
  url?: string;
  confirmText?: string;
}

export interface CardField {
  label: string;
  value: string;
  tone?: 'default' | 'blue' | 'green' | 'orange' | 'red';
  copyable?: boolean;
}

export interface CardMetricItem {
  label: string;
  value: string;
  delta?: string;
  tone?: 'default' | 'blue' | 'green' | 'orange' | 'red';
}

export interface CardStepItem {
  label: string;
  status: 'pending' | 'running' | 'success' | 'failed';
  detail?: string;
}

export interface CardElement {
  type:
    | 'markdown'
    | 'fields'
    | 'metrics'
    | 'steps'
    | 'code'
    | 'collapsible'
    | 'actions'
    | 'context'
    | 'note'
    | 'divider';
  content?: string;
  maxLines?: number;
  columns?: 1 | 2 | 3;
  fields?: CardField[];
  metrics?: CardMetricItem[];
  steps?: CardStepItem[];
  language?: string;
  title?: string;
  defaultOpen?: boolean;
  actions?: CardAction[];
  items?: Array<{ label: string; value?: string }>;
  note?: string;
}

export interface FeishuCard {
  id: string;
  version?: '1.0' | '2.0';
  size?: 'compact' | 'standard' | 'wide';
  source?: CardSource;
  jiraKey?: string;
  jiraUrl?: string;
  runId?: string;
  header: {
    title: string;
    subtitle?: string;
    theme: CardTheme;
    tag?: string;
  };
  elements: CardElement[];
  cardStatus?: {
    isResolved: boolean;
    resolvedBy?: string;
    resolvedTime?: string;
    resolvedText?: string;
    resolvedTheme?: CardTheme;
  };
}

export interface MessageReaction {
  emoji: string;
  count: number;
  users: string[]; // user names
  userIds?: string[];
}

export interface AgentToolCall {
  toolName: string;
  args?: string;
  resultSummary?: string;
}

export interface AgentArtifact {
  title: string;
  type: 'code' | 'json' | 'metrics' | 'doc';
  content: string;
  badge?: string;
}

export interface AgentTaskStep {
  id: string;
  agentName: string; // e.g. "需求分析", "代码开发", "测试门禁"
  action: string;    // e.g. "需求拆解与场景分析", "代码编写与分片实现", "自动化单测与质量门禁"
  detail: string;    // 简述说明
  status: 'completed' | 'running' | 'passed' | 'waiting'; // 状态: 已完成 / 执行中 / 已通过 / 待执行
  durationMs?: number;
  role?: string;     // e.g. "需求洞察专家", "架构研发专家", "质量准出专家"
  avatar?: string;   // 智能体独立头像
  specialtyBadge?: string; // 领域勋章，如 "数据聚类", "代码架构", "自动化测试"
  thought?: string;  // 智能体独立思考链
  toolCalls?: AgentToolCall[]; // 调用的专业工具入参与返回
  artifact?: AgentArtifact;    // 独立产出的工件/代码diff/测试报告
  handoffTo?: string;          // 交接目标智能体
  toolsUsed?: string[];
}

export interface AgentWorkflowTrace {
  id: string;
  totalDurationMs: number;
  agentsCount: number;
  steps: AgentTaskStep[];
  isSingleAgent?: boolean;
  singleAgentSummary?: string;
  teamName?: string;
}

export interface LiveAgentProgressStep {
  id: string;
  action: string;
  detail?: string;
  status: 'running' | 'completed' | 'passed';
  durationMs?: number;
  toolCalls?: AgentToolCall[];
}

export interface LiveAgentProgress {
  runId: string;
  senderId: string;
  phase: 'thinking' | 'tool_running' | 'generating' | 'done';
  headline: string;
  modelName?: string;
  reasoningText?: string;
  streamingText?: string;
  steps: LiveAgentProgressStep[];
  elapsedMs: number;
  startedAtMs?: number;
}

export interface TicketHandoverData {
  ticketId: string;
  ticketTitle: string;
  reqId: string;
  plannerId: string;
  plannerName: string;
  developerId: string;
  developerName: string;
  branch: string;
  sprint: string;
  targetChatId: string;
  goals: string[];
  jiraKey?: string;
  jiraUrl?: string;
}

export interface Message {
  id: string;
  chatId: string;
  senderId: string;
  seq?: number;
  kind?: 'TEXT' | 'CARD' | 'SYSTEM' | 'FILE';
  timestamp: string;
  createdAtIso?: string;
  content: string;
  mentions?: string[];
  reactions?: MessageReaction[];
  replyTo?: {
    id: string;
    senderName: string;
    text: string;
  };
  card?: FeishuCard;
  ticketHandover?: TicketHandoverData;
  jiraOutboundId?: string;
  isSystem?: boolean;
  isPinned?: boolean;
  editedAt?: string | null;
  recalledAt?: string | null;
  attachments?: ImAttachment[];
  agentTrace?: AgentWorkflowTrace;
}

export interface Chat {
  id: string;
  type: 'group' | 'direct';
  category: 'permanent' | 'temporary_ticket' | 'temporary_consult' | 'direct';
  name: string;
  avatar: string;
  isPinned?: boolean;
  isMuted?: boolean;
  notice?: string;
  memberIds: string[];
  unreadCount?: number;
  sessionStatus?: 'active' | 'in_progress' | 'resolved'; // For temporary sessions
  projectId?: string | null;
  issueId?: string | null;
  issueKey?: string | null;
  issueTitle?: string | null;
  issueStatusName?: string | null;
  issueStatusCategory?: string | null;
  issuePriority?: string | null;
  seqCounter?: number;
  lastMessage?: {
    senderName: string;
    content: string;
    time: string;
  };
}
