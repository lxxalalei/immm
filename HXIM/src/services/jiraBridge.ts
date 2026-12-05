import { Chat, FeishuCard, Message, User } from '../types/im';

export interface ServerUserDTO {
  id: string;
  name: string;
  email: string;
  avatarColor: string;
  avatarUrl?: string | null;
  initials: string;
  role: string;
  title?: string | null;
  department?: string | null;
  userType?: 'HUMAN' | 'BOT';
  isBot?: boolean;
  agentProfile?: User['agentProfile'];
}

export interface ImAttachmentDTO {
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

export interface ImMessageDTO {
  id: string;
  channelId: string;
  seq: number;
  senderId: string;
  sender: ServerUserDTO;
  kind: 'TEXT' | 'CARD' | 'SYSTEM' | 'FILE';
  content: string;
  mentions: string[];
  reactions?: import('../types/im').MessageReaction[];
  replyTo: { id: string; senderName: string; text: string } | null;
  card: FeishuCard | null;
  ticketHandover: Message['ticketHandover'] | null;
  agentTrace: Message['agentTrace'] | null;
  cardResolvedAt: string | null;
  cardResolvedByName: string | null;
  cardResolvedText: string | null;
  isPinned: boolean;
  editedAt?: string | null;
  recalledAt?: string | null;
  attachments: ImAttachmentDTO[];
  createdAt: string;
}

export interface ImChannelDTO {
  id: string;
  name: string;
  type: 'group' | 'direct';
  category: 'permanent' | 'temporary_ticket' | 'temporary_consult' | 'direct';
  avatar: string | null;
  notice: string | null;
  projectId: string | null;
  issueId: string | null;
  issueKey: string | null;
  issueTitle?: string | null;
  issueStatusName?: string | null;
  issueStatusCategory?: string | null;
  issuePriority?: string | null;
  isPinned: boolean;
  sessionStatus: 'active' | 'in_progress' | 'resolved';
  seqCounter: number;
  unreadCount: number;
  isMuted: boolean;
  memberIds: string[];
  lastMessage: { senderName: string; content: string; time: string } | null;
  createdAt: string;
  updatedAt: string;
}

export type ImRealtimeEvent =
  | {
      event: 'im_message' | 'im_message_updated';
      channelId: string;
      data: ImMessageDTO;
    }
  | {
      event: 'im_agent_progress';
      channelId: string;
      data: NonNullable<import('../types/im').LiveAgentProgress>;
    }
  | {
      event: 'im_card_updated';
      channelId: string;
      messageId: string;
      card: FeishuCard;
    }
  | {
      event: 'im_channel_created' | 'im_channel_updated';
      channelId: string;
      data: ImChannelDTO;
    }
  | {
      event: 'im_channel_removed';
      channelId: string;
    }
  | {
      event: 'im_read_updated';
      channelId: string;
      userId: string;
      lastReadSeq: number;
    };

export interface JiraSprintSummary {
  id: string;
  projectId: string;
  name: string;
  goal?: string | null;
  status: 'FUTURE' | 'ACTIVE' | 'CLOSED';
  startDate?: string | null;
  endDate?: string | null;
  position: number;
}

export interface JiraIssueSummary {
  id: string;
  key: string;
  title: string;
  type: string;
  priority: string;
  storyPoints?: number | null;
  sprintId?: string | null;
  sprint?: {
    id: string;
    name: string;
    status: 'FUTURE' | 'ACTIVE' | 'CLOSED';
  } | null;
  status: {
    key: string;
    name: string;
    category: string;
  };
  assignee?: { name: string } | null;
}

export interface GitRepoBindingDTO {
  id: string;
  name: string;
  sourceType: 'LOCAL' | 'REMOTE';
  location: string;
  defaultBranch: string;
  hasToken: boolean;
  hasWebhookSecret: boolean;
  channelId: string | null;
  projectId: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
}

export interface WorkspaceRepoCandidate {
  name: string;
  path: string;
  isGitRepo: boolean;
}

export interface GitTreeNodeDTO {
  name: string;
  path: string;
  type: 'dir' | 'file';
  size?: number;
  children?: GitTreeNodeDTO[];
}

export interface GitCommitDTO {
  sha: string;
  shortSha: string;
  authorName: string;
  authorEmail: string;
  date: string;
  message: string;
}

export interface IssueGitRefDTO {
  id: string;
  repoId: string;
  repoName: string;
  issueId: string | null;
  issueKey?: string | null;
  channelId: string | null;
  attachmentId: string | null;
  attachmentName?: string | null;
  refType: 'FILE' | 'BRANCH' | 'COMMIT' | 'MERGE_REQUEST';
  refPath: string;
  branch: string | null;
  commitSha: string | null;
  title: string | null;
  webUrl: string | null;
  createdAt: string;
}

export interface GitRepoStateDTO {
  isGitRepo: boolean;
  currentBranch: string;
  branches: string[];
  tree: GitTreeNodeDTO[];
  commits: GitCommitDTO[];
}

export interface JiraActionResult {
  ok: boolean;
  resolvedText?: string;
  error?: string;
  issue?: JiraIssueSummary;
  card?: FeishuCard;
}

function readViteEnv(key: string): string {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    return (meta?.env?.[key] ?? '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function isHostedOverHttp(): boolean {
  if (typeof window === 'undefined') return false;
  const { protocol, port } = window.location;
  // In local Vite dev (`:5173`) or Electron (`file:`), keep separate `:8080`/`:3100` defaults.
  return (protocol === 'http:' || protocol === 'https:') && port !== '5173';
}

const STORAGE_BASE_URL_KEY = 'hxim.jiraBaseUrl';
const STORAGE_AUTH_TOKEN_KEY = 'hxim.authToken';
export const DEFAULT_JIRA_BASE_URL =
  readViteEnv('VITE_API_BASE_URL') ||
  (isHostedOverHttp() ? window.location.origin : 'http://localhost:8080');

export function normalizeJiraBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed || /^https?:\/\/(?:localhost|127\.0\.0\.1):3000$/i.test(trimmed)) {
    return DEFAULT_JIRA_BASE_URL;
  }
  return trimmed;
}

export function getJiraBaseUrl(): string {
  try {
    const saved = window.localStorage.getItem(STORAGE_BASE_URL_KEY);
    // When served from an intranet reverse proxy, avoid sticking on a stale localhost override.
    if (saved && isHostedOverHttp() && /^https?:\/\/(?:localhost|127\.0\.0\.1):8080$/i.test(saved)) {
      return DEFAULT_JIRA_BASE_URL;
    }
    const normalized = normalizeJiraBaseUrl(saved || DEFAULT_JIRA_BASE_URL);
    if (saved && saved !== normalized) {
      window.localStorage.setItem(STORAGE_BASE_URL_KEY, normalized);
    }
    return normalized;
  } catch {
    return DEFAULT_JIRA_BASE_URL;
  }
}

export function setJiraBaseUrl(url: string): string {
  const normalized = normalizeJiraBaseUrl(url);
  try {
    window.localStorage.setItem(STORAGE_BASE_URL_KEY, normalized);
  } catch {
    // Ignore storage error
  }
  return normalized;
}

export function getAuthToken(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(STORAGE_AUTH_TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(STORAGE_AUTH_TOKEN_KEY);
    }
  } catch {
    // Ignore storage error
  }
}

export function getAuthHeaders(): Record<string, string> {
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function mapServerUser(u: ServerUserDTO): User {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    avatar: u.avatarUrl || '',
    avatarColor: u.avatarColor,
    initials: u.initials,
    department: u.department || (u.isBot ? '自动化助手' : '研发团队'),
    role: u.title || u.role,
    isBot: Boolean(u.isBot),
    userType: u.isBot
      ? u.id === 'bot-log' && !u.agentProfile
        ? 'webhook_bot'
        : 'digital_employee'
      : 'human',
    agentProfile: u.agentProfile ?? null,
  };
}

export function mapServerChannel(ch: ImChannelDTO): Chat {
  return {
    id: ch.id,
    type: ch.type,
    category: ch.category,
    name: ch.name,
    avatar: ch.avatar || '',
    isPinned: ch.isPinned,
    isMuted: ch.isMuted,
    notice: ch.notice || undefined,
    memberIds: ch.memberIds,
    unreadCount: ch.unreadCount,
    sessionStatus: ch.sessionStatus,
    projectId: ch.projectId,
    issueId: ch.issueId,
    issueKey: ch.issueKey,
    issueTitle: ch.issueTitle ?? null,
    issueStatusName: ch.issueStatusName ?? null,
    issueStatusCategory: ch.issueStatusCategory ?? null,
    issuePriority: ch.issuePriority ?? null,
    seqCounter: ch.seqCounter,
    lastMessage: ch.lastMessage || undefined,
  };
}

export function mapServerMessage(m: ImMessageDTO): Message {
  return {
    id: m.id,
    chatId: m.channelId,
    senderId: m.senderId,
    seq: m.seq,
    kind: m.kind,
    timestamp: new Date(m.createdAt).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    }),
    createdAtIso: m.createdAt,
    content: m.content,
    mentions: m.mentions,
    reactions: m.reactions ?? [],
    replyTo: m.replyTo || undefined,
    card: m.card || undefined,
    ticketHandover: m.ticketHandover || undefined,
    agentTrace: m.agentTrace || undefined,
    isPinned: m.isPinned,
    editedAt: m.editedAt ?? null,
    recalledAt: m.recalledAt ?? null,
    attachments: m.attachments,
  };
}

export const DEFAULT_MULTICA_WORKBENCH_URL =
  readViteEnv('VITE_WORKBENCH_URL') ||
  (isHostedOverHttp() ? `${window.location.origin}/hxim-lab` : 'http://localhost:3100/hxim-lab');

export function redirectJiraUrlToMultica(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return `${DEFAULT_MULTICA_WORKBENCH_URL}/issues`;
  try {
    const baseOrigin = new URL(getJiraBaseUrl()).origin;
    const parsed = new URL(trimmed, baseOrigin);
    if (
      parsed.origin !== baseOrigin &&
      !/^https?:\/\/localhost:3000$/i.test(parsed.origin)
    ) {
      return trimmed;
    }
    const browseMatch = parsed.pathname.match(/^\/browse\/([^/?#]+)/i);
    if (browseMatch?.[1]) {
      return `${DEFAULT_MULTICA_WORKBENCH_URL}/issues?issue=${encodeURIComponent(
        decodeURIComponent(browseMatch[1]),
      )}`;
    }
    if (parsed.pathname.includes('/board')) {
      return `${DEFAULT_MULTICA_WORKBENCH_URL}/issues`;
    }
    if (parsed.pathname.includes('/monitor')) {
      return `${DEFAULT_MULTICA_WORKBENCH_URL}/monitor`;
    }
    if (parsed.pathname.startsWith('/agent-platform')) {
      return `${DEFAULT_MULTICA_WORKBENCH_URL}/agents`;
    }
    return `${DEFAULT_MULTICA_WORKBENCH_URL}/issues`;
  } catch {
    return trimmed;
  }
}

export function openJiraExternalUrl(url: string): void {
  const targetUrl = redirectJiraUrlToMultica(url);
  const electronApi = (window as unknown as {
    electronAPI?: { openExternal?: (target: string) => void };
  }).electronAPI;
  if (electronApi?.openExternal) {
    electronApi.openExternal(targetUrl);
    return;
  }
  window.open(targetUrl, '_blank', 'noopener,noreferrer');
}

export async function loginWithPassword(params: {
  baseUrl: string;
  email: string;
  password: string;
}): Promise<{ ok: boolean; user?: User; token?: string; error?: string }> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: params.email, password: params.password }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    user?: ServerUserDTO;
    error?: string;
  };
  if (!res.ok || !data.token || !data.user) {
    return { ok: false, error: data.error || '登录失败' };
  }
  setAuthToken(data.token);
  return { ok: true, token: data.token, user: mapServerUser(data.user) };
}

export async function registerAccount(params: {
  baseUrl: string;
  name: string;
  email: string;
  password: string;
  title?: string;
  department?: string;
}): Promise<{ ok: boolean; user?: User; token?: string; error?: string }> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    user?: ServerUserDTO;
    error?: string;
  };
  if (!res.ok || !data.token || !data.user) {
    return { ok: false, error: data.error || '注册失败' };
  }
  setAuthToken(data.token);
  return { ok: true, token: data.token, user: mapServerUser(data.user) };
}

export async function logoutSession(baseUrl: string): Promise<void> {
  const base = normalizeJiraBaseUrl(baseUrl);
  await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: getAuthHeaders(),
  }).catch(() => {});
  setAuthToken(null);
}

export async function fetchImBootstrap(params: {
  baseUrl: string;
  channelId?: string;
}): Promise<{
  ok: boolean;
  unauthorized?: boolean;
  user?: User;
  users?: Record<string, User>;
  channels?: Chat[];
  activeChannelId?: string | null;
  messages?: Message[];
  attachments?: ImAttachmentDTO[];
  error?: string;
}> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const q = params.channelId
    ? `?channelId=${encodeURIComponent(params.channelId)}`
    : '';
  const res = await fetch(`${base}/api/im/bootstrap${q}`, {
    headers: getAuthHeaders(),
  });
  if (res.status === 401) {
    return { ok: false, unauthorized: true, error: '未登录' };
  }
  const data = (await res.json().catch(() => ({}))) as {
    user?: ServerUserDTO;
    users?: ServerUserDTO[];
    channels?: ImChannelDTO[];
    activeChannelId?: string | null;
    messages?: ImMessageDTO[];
    attachments?: ImAttachmentDTO[];
    error?: string;
  };
  if (!res.ok || !data.user) {
    return { ok: false, error: data.error || '加载工作台失败' };
  }

  const usersMap: Record<string, User> = {};
  for (const u of data.users ?? []) {
    usersMap[u.id] = mapServerUser(u);
  }

  return {
    ok: true,
    user: mapServerUser(data.user),
    users: usersMap,
    channels: (data.channels ?? []).map(mapServerChannel),
    activeChannelId: data.activeChannelId ?? null,
    messages: (data.messages ?? []).map(mapServerMessage),
    attachments: data.attachments ?? [],
  };
}

export async function fetchChannelMessages(params: {
  baseUrl: string;
  channelId: string;
}): Promise<{
  ok: boolean;
  messages: Message[];
  attachments: ImAttachmentDTO[];
}> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(
    `${base}/api/im/channels/${encodeURIComponent(params.channelId)}/messages`,
    { headers: getAuthHeaders() }
  );
  if (!res.ok) return { ok: false, messages: [], attachments: [] };
  const data = (await res.json()) as {
    messages?: ImMessageDTO[];
    attachments?: ImAttachmentDTO[];
  };
  return {
    ok: true,
    messages: (data.messages ?? []).map(mapServerMessage),
    attachments: data.attachments ?? [],
  };
}

export async function sendChannelMessage(params: {
  baseUrl: string;
  channelId: string;
  content: string;
  mentions?: string[];
  replyToId?: string | null;
}): Promise<{ ok: boolean; message?: Message; error?: string }> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(
    `${base}/api/im/channels/${encodeURIComponent(params.channelId)}/messages`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({
        content: params.content,
        mentions: params.mentions ?? [],
        replyToId: params.replyToId ?? null,
      }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    message?: ImMessageDTO;
    error?: string;
  };
  if (!res.ok || !data.message) {
    return { ok: false, error: data.error || '发送失败' };
  }
  return { ok: true, message: mapServerMessage(data.message) };
}

export async function markChannelRead(params: {
  baseUrl: string;
  channelId: string;
  unread?: boolean;
}): Promise<void> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  await fetch(
    `${base}/api/im/channels/${encodeURIComponent(params.channelId)}/read`,
    {
      method: 'POST',
      headers: params.unread
        ? { 'Content-Type': 'application/json', ...getAuthHeaders() }
        : getAuthHeaders(),
      ...(params.unread ? { body: JSON.stringify({ unread: true }) } : {}),
    }
  ).catch(() => {});
}

export async function createImChannel(params: {
  baseUrl: string;
  name?: string;
  type: 'group' | 'direct';
  category?: 'permanent' | 'temporary_ticket' | 'temporary_consult' | 'direct';
  notice?: string;
  projectId?: string;
  issueId?: string;
  issueKey?: string;
  memberIds: string[];
}): Promise<{ ok: boolean; channel?: Chat; existed?: boolean; error?: string }> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(`${base}/api/im/channels`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    channel?: ImChannelDTO;
    existed?: boolean;
    error?: string;
  };
  if (!res.ok || !data.channel) {
    return { ok: false, error: data.error || '创建会话失败' };
  }
  return {
    ok: true,
    channel: mapServerChannel(data.channel),
    existed: data.existed,
  };
}

export async function openOrCreateTicketSession(params: {
  baseUrl: string;
  issueId?: string;
  issueKey?: string;
  memberIds?: string[];
  name?: string;
  reopenIfResolved?: boolean;
}): Promise<{ ok: boolean; channel?: Chat; created?: boolean; error?: string }> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(`${base}/api/im/channels/by-issue`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify({
      ...(params.issueId ? { issueId: params.issueId } : {}),
      ...(params.issueKey ? { issueKey: params.issueKey } : {}),
      ...(params.memberIds ? { memberIds: params.memberIds } : {}),
      ...(params.name ? { name: params.name } : {}),
      ...(params.reopenIfResolved !== undefined
        ? { reopenIfResolved: params.reopenIfResolved }
        : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    channel?: ImChannelDTO;
    created?: boolean;
    error?: string;
  };
  if (!res.ok || !data.channel) {
    return { ok: false, error: data.error || '打开工单会话失败' };
  }
  return {
    ok: true,
    channel: mapServerChannel(data.channel),
    created: data.created,
  };
}

export async function updateImChannel(params: {
  baseUrl: string;
  channelId: string;
  notice?: string | null;
  isPinned?: boolean;
  isMuted?: boolean;
  sessionStatus?: 'active' | 'in_progress' | 'resolved';
  name?: string;
  addMemberIds?: string[];
  removeMemberId?: string;
  leave?: boolean;
}): Promise<{ ok: boolean; channel?: Chat; leftChannelId?: string; error?: string }> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(
    `${base}/api/im/channels/${encodeURIComponent(params.channelId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({
        ...(params.notice !== undefined ? { notice: params.notice } : {}),
        ...(params.isPinned !== undefined ? { isPinned: params.isPinned } : {}),
        ...(params.isMuted !== undefined ? { isMuted: params.isMuted } : {}),
        ...(params.sessionStatus !== undefined
          ? { sessionStatus: params.sessionStatus }
          : {}),
        ...(params.name !== undefined ? { name: params.name } : {}),
        ...(params.addMemberIds ? { addMemberIds: params.addMemberIds } : {}),
        ...(params.removeMemberId ? { removeMemberId: params.removeMemberId } : {}),
        ...(params.leave ? { leave: true } : {}),
      }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    leftChannelId?: string;
    channel?: ImChannelDTO;
    error?: string;
  };
  if (!res.ok) {
    return { ok: false, error: data.error || '更新群设置失败' };
  }
  if (params.leave && data.leftChannelId) {
    return { ok: true, leftChannelId: data.leftChannelId };
  }
  if (!data.channel) {
    return { ok: false, error: data.error || '更新群设置失败' };
  }
  return { ok: true, channel: mapServerChannel(data.channel) };
}

export async function updateImMessage(params: {
  baseUrl: string;
  messageId: string;
  isPinned?: boolean;
  content?: string;
  toggleEmoji?: string;
  recall?: boolean;
}): Promise<{ ok: boolean; message?: Message; error?: string }> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(
    `${base}/api/im/messages/${encodeURIComponent(params.messageId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({
        ...(params.isPinned !== undefined ? { isPinned: params.isPinned } : {}),
        ...(params.content !== undefined ? { content: params.content } : {}),
        ...(params.toggleEmoji !== undefined
          ? { toggleEmoji: params.toggleEmoji }
          : {}),
        ...(params.recall ? { recall: true } : {}),
      }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    message?: ImMessageDTO;
    error?: string;
  };
  if (!res.ok || !data.message) {
    return { ok: false, error: data.error || '更新消息失败' };
  }
  return { ok: true, message: mapServerMessage(data.message) };
}

export async function togglePinMessage(params: {
  baseUrl: string;
  messageId: string;
  isPinned: boolean;
}): Promise<{ ok: boolean; message?: Message }> {
  const res = await updateImMessage(params);
  return { ok: res.ok, message: res.message };
}

export async function uploadImAttachment(params: {
  baseUrl: string;
  channelId: string;
  file: File;
  caption?: string;
}): Promise<{
  ok: boolean;
  attachment?: ImAttachmentDTO;
  message?: Message;
  error?: string;
}> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const form = new FormData();
  form.append('file', params.file);
  form.append('channelId', params.channelId);
  if (params.caption) form.append('caption', params.caption);

  const res = await fetch(`${base}/api/im/attachments`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: form,
  });
  const data = (await res.json().catch(() => ({}))) as {
    attachment?: ImAttachmentDTO;
    message?: ImMessageDTO;
    error?: string;
  };
  if (!res.ok || !data.attachment || !data.message) {
    return { ok: false, error: data.error || '上传失败' };
  }
  return {
    ok: true,
    attachment: data.attachment,
    message: mapServerMessage(data.message),
  };
}

export function subscribeImRealtimeStream(params: {
  baseUrl: string;
  token: string;
  onEvent: (event: ImRealtimeEvent) => void;
  onStatusChange: (connected: boolean) => void;
}): () => void {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const source = new EventSource(
    `${base}/api/im/stream?token=${encodeURIComponent(params.token)}`
  );

  source.addEventListener('connected', () => {
    params.onStatusChange(true);
  });

  const forward = (eventName: ImRealtimeEvent['event']) => {
    source.addEventListener(eventName, (raw) => {
      try {
        const parsed = JSON.parse((raw as MessageEvent).data) as ImRealtimeEvent;
        params.onEvent(parsed);
      } catch {
        // Ignore malformed SSE packet
      }
    });
  };

  forward('im_message');
  forward('im_message_updated');
  forward('im_agent_progress');
  forward('im_card_updated');
  forward('im_channel_created');
  forward('im_channel_updated');
  forward('im_channel_removed');
  forward('im_read_updated');

  source.onerror = () => {
    params.onStatusChange(false);
  };

  return () => {
    source.close();
  };
}

export async function executeJiraCardAction(params: {
  baseUrl: string;
  messageId?: string;
  actionKey: string;
  payload?: Record<string, unknown>;
  actorName?: string;
}): Promise<JiraActionResult> {
  const res = await fetch(
    `${normalizeJiraBaseUrl(params.baseUrl)}/api/integrations/hxim/action`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({
        actionKey: params.actionKey,
        payload: {
          ...(params.payload ?? {}),
          ...(params.messageId ? { messageId: params.messageId } : {}),
        },
        actorName: params.actorName,
      }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as JiraActionResult;
  if (!res.ok) {
    return {
      ok: false,
      error: data.error || `Multica 返回错误 (${res.status})`,
    };
  }
  return data;
}

export async function fetchJiraIssues(params: {
  baseUrl: string;
  projectKey?: string;
}): Promise<{
  ok: boolean;
  projectKey: string;
  issues: JiraIssueSummary[];
  sprints: JiraSprintSummary[];
  error?: string;
}> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const candidates = params.projectKey
    ? [params.projectKey]
    : ['HXIM', 'BGPT'];

  let lastError = 'HTTP 404';
  for (let idx = 0; idx < candidates.length; idx += 1) {
    const candidate = candidates[idx];
    try {
      const res = await fetch(
        `${base}/api/im/issues?projectKey=${encodeURIComponent(candidate)}`,
        {
          headers: getAuthHeaders(),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          issues?: JiraIssueSummary[];
          sprints?: JiraSprintSummary[];
        };
        return {
          ok: true,
          projectKey: candidate,
          issues: data.issues ?? [],
          sprints: data.sprints ?? [],
        };
      }
      lastError = `HTTP ${res.status}`;
      if (res.status !== 404) {
        return {
          ok: false,
          projectKey: candidate,
          issues: [],
          sprints: [],
          error: lastError,
        };
      }
    } catch (err) {
      return {
        ok: false,
        projectKey: candidate,
        issues: [],
        sprints: [],
        error: err instanceof Error ? err.message : '无法连接 Multica 服务',
      };
    }
  }

  return {
    ok: false,
    projectKey: candidates[0] || 'HXIM',
    issues: [],
    sprints: [],
    error: lastError,
  };
}

export async function updateIssueSprint(params: {
  baseUrl: string;
  issueKey: string;
  sprintId: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const base = normalizeJiraBaseUrl(params.baseUrl);
    const res = await fetch(
      `${base}/api/im/issues/${encodeURIComponent(params.issueKey)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ sprintId: params.sprintId }),
      }
    );
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '切换迭代失败',
    };
  }
}

export async function fetchGitBindings(params: {
  baseUrl: string;
  channelId?: string;
}): Promise<{
  ok: boolean;
  bindings: GitRepoBindingDTO[];
  candidates: WorkspaceRepoCandidate[];
}> {
  try {
    const base = normalizeJiraBaseUrl(params.baseUrl);
    const q = params.channelId
      ? `?channelId=${encodeURIComponent(params.channelId)}`
      : '';
    const res = await fetch(`${base}/api/git/bindings${q}`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) return { ok: false, bindings: [], candidates: [] };
    const data = (await res.json()) as {
      bindings?: GitRepoBindingDTO[];
      candidates?: WorkspaceRepoCandidate[];
    };
    return {
      ok: true,
      bindings: data.bindings ?? [],
      candidates: data.candidates ?? [],
    };
  } catch {
    return { ok: false, bindings: [], candidates: [] };
  }
}

export async function createGitBinding(params: {
  baseUrl: string;
  name: string;
  sourceType: 'LOCAL' | 'REMOTE';
  location: string;
  defaultBranch: string;
  accessToken?: string;
  channelId?: string;
  projectKey?: string;
  initGit?: boolean;
}): Promise<{
  ok: boolean;
  binding?: GitRepoBindingDTO;
  state?: GitRepoStateDTO;
  error?: string;
}> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(`${base}/api/git/bindings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    binding?: GitRepoBindingDTO;
    state?: GitRepoStateDTO;
    error?: string;
  };
  if (!res.ok || !data.binding) {
    return { ok: false, error: data.error || '绑定仓库失败' };
  }
  return { ok: true, binding: data.binding, state: data.state };
}

export async function deleteGitBinding(params: {
  baseUrl: string;
  bindingId: string;
}): Promise<boolean> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(
    `${base}/api/git/bindings/${encodeURIComponent(params.bindingId)}`,
    { method: 'DELETE', headers: getAuthHeaders() }
  );
  return res.ok;
}

export async function fetchGitRepoTree(params: {
  baseUrl: string;
  bindingId: string;
  branch?: string;
}): Promise<{
  ok: boolean;
  state?: GitRepoStateDTO;
  refs?: IssueGitRefDTO[];
  error?: string;
}> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const q = params.branch ? `?branch=${encodeURIComponent(params.branch)}` : '';
  const res = await fetch(
    `${base}/api/git/bindings/${encodeURIComponent(params.bindingId)}/tree${q}`,
    { headers: getAuthHeaders() }
  );
  const data = (await res.json().catch(() => ({}))) as {
    state?: GitRepoStateDTO;
    refs?: IssueGitRefDTO[];
    error?: string;
  };
  if (!res.ok || !data.state) {
    return { ok: false, error: data.error || '读取仓库目录失败' };
  }
  return { ok: true, state: data.state, refs: data.refs ?? [] };
}

export async function syncGitRepo(params: {
  baseUrl: string;
  bindingId: string;
  action?: 'SYNC' | 'INIT_GIT';
  branch?: string;
}): Promise<{
  ok: boolean;
  binding?: GitRepoBindingDTO;
  state?: GitRepoStateDTO;
  error?: string;
}> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(
    `${base}/api/git/bindings/${encodeURIComponent(params.bindingId)}/sync`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({
        action: params.action ?? 'SYNC',
        branch: params.branch,
      }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    binding?: GitRepoBindingDTO;
    state?: GitRepoStateDTO;
    error?: string;
  };
  if (!res.ok || !data.state) {
    return { ok: false, error: data.error || '同步失败' };
  }
  return { ok: true, binding: data.binding, state: data.state };
}

export async function fetchGitRepoFile(params: {
  baseUrl: string;
  bindingId: string;
  filePath: string;
  branch?: string;
}): Promise<{
  ok: boolean;
  path?: string;
  content?: string;
  binary?: boolean;
  sizeBytes?: number;
  error?: string;
}> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const sp = new URLSearchParams({ path: params.filePath });
  if (params.branch) sp.set('branch', params.branch);
  const res = await fetch(
    `${base}/api/git/bindings/${encodeURIComponent(params.bindingId)}/file?${sp.toString()}`,
    { headers: getAuthHeaders() }
  );
  const data = (await res.json().catch(() => ({}))) as {
    path?: string;
    content?: string;
    binary?: boolean;
    sizeBytes?: number;
    error?: string;
  };
  if (!res.ok) return { ok: false, error: data.error || '读取文件失败' };
  return {
    ok: true,
    path: data.path,
    content: data.content,
    binary: data.binary,
    sizeBytes: data.sizeBytes,
  };
}

export async function commitAttachmentToGit(params: {
  baseUrl: string;
  bindingId: string;
  attachmentId: string;
  targetPath: string;
  branch?: string;
  commitMessage: string;
  issueKey?: string;
  pushRemote?: boolean;
}): Promise<{ ok: boolean; ref?: IssueGitRefDTO; error?: string }> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(
    `${base}/api/git/bindings/${encodeURIComponent(params.bindingId)}/commit-attachment`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(params),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    ref?: IssueGitRefDTO;
    error?: string;
  };
  if (!res.ok || !data.ref) {
    return { ok: false, error: data.error || '提交到仓库失败' };
  }
  return { ok: true, ref: data.ref };
}

export async function createIssueGitRef(params: {
  baseUrl: string;
  repoId: string;
  issueKey: string;
  channelId?: string;
  refType: 'FILE' | 'BRANCH' | 'COMMIT' | 'MERGE_REQUEST';
  refPath: string;
  branch?: string;
  commitSha?: string;
  title?: string;
}): Promise<{ ok: boolean; ref?: IssueGitRefDTO; error?: string }> {
  const base = normalizeJiraBaseUrl(params.baseUrl);
  const res = await fetch(`${base}/api/git/refs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ref?: IssueGitRefDTO;
    error?: string;
  };
  if (!res.ok || !data.ref) {
    return { ok: false, error: data.error || '关联工单失败' };
  }
  return { ok: true, ref: data.ref };
}
