import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavigationRail } from './components/NavigationRail';
import { ChatList } from './components/ChatList';
import { ChatWindow } from './components/ChatWindow';
import { ContactsView } from './components/ContactsView';
import { MemberProfileModal } from './components/MemberProfileModal';
import { AuthGateModal } from './components/AuthGateModal';
import { CreateChannelModal } from './components/CreateChannelModal';
import { detectProjectKey } from './lib/ticketUtils';
import {
  CardAction,
  Chat,
  ImAttachment,
  LiveAgentProgress,
  Message,
  User,
} from './types/im';
import {
  DEFAULT_MULTICA_WORKBENCH_URL,
  ImRealtimeEvent,
  JiraIssueSummary,
  JiraSprintSummary,
  createImChannel,
  executeJiraCardAction,
  fetchChannelMessages,
  fetchImBootstrap,
  fetchJiraIssues,
  getAuthToken,
  getJiraBaseUrl,
  logoutSession,
  mapServerChannel,
  mapServerMessage,
  markChannelRead,
  openJiraExternalUrl,
  openOrCreateTicketSession,
  sendChannelMessage,
  setJiraBaseUrl,
  subscribeImRealtimeStream,
  togglePinMessage,
  updateImChannel,
  updateImMessage,
  uploadImAttachment,
} from './services/jiraBridge';

const DRAFTS_STORAGE_KEY = 'hxim_channel_drafts';

function loadStoredDrafts(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function sortChatsWithPinned(list: Chat[]): Chat[] {
  const pinned: Chat[] = [];
  const rest: Chat[] = [];
  for (const c of list) {
    if (c.isPinned) pinned.push(c);
    else rest.push(c);
  }
  return [...pinned, ...rest];
}

export const App: React.FC = () => {
  const [jiraBaseUrl, setJiraBaseUrlState] = useState<string>(() => getJiraBaseUrl());
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [users, setUsers] = useState<Record<string, User>>({});
  const [chats, setChats] = useState<Chat[]>([]);
  const [currentChatId, setCurrentChatId] = useState<string>('');
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [attachments, setAttachments] = useState<Record<string, ImAttachment[]>>({});
  const [jiraIssues, setJiraIssues] = useState<JiraIssueSummary[]>([]);
  const [jiraSprints, setJiraSprints] = useState<JiraSprintSummary[]>([]);
  const [activeProjectKey, setActiveProjectKey] = useState<string>('HXIM');
  const [jiraConnected, setJiraConnected] = useState<boolean>(false);

  const [activeNavTab, setActiveNavTab] = useState<'messages' | 'contacts'>('messages');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [liveAgentRuns, setLiveAgentRuns] = useState<
    Record<string, LiveAgentProgress>
  >({});
  const [selectedUserForProfile, setSelectedUserForProfile] =
    useState<User | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    loadStoredDrafts()
  );

  const handleDraftChange = useCallback((channelId: string, text: string) => {
    setDrafts((prev) => {
      const next = { ...prev };
      if (text.length > 0) {
        next[channelId] = text;
      } else {
        delete next[channelId];
      }
      try {
        localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota issues
      }
      return next;
    });
  }, []);

  const currentChatIdRef = useRef(currentChatId);
  const currentUserRef = useRef(currentUser);
  useEffect(() => {
    currentChatIdRef.current = currentChatId;
  }, [currentChatId]);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const refreshJiraIssues = useCallback(
    async (baseUrlOverride?: string) => {
      const targetUrl = baseUrlOverride || jiraBaseUrl;
      const res = await fetchJiraIssues({
        baseUrl: targetUrl,
      });
      if (res.ok) {
        setJiraIssues(res.issues);
        setJiraSprints(res.sprints);
        setActiveProjectKey(
          res.projectKey || detectProjectKey(res.issues, 'HXIM')
        );
      }
    },
    [jiraBaseUrl]
  );

  const loadWorkspaceBootstrap = useCallback(
    async (targetUrl: string, preferredChannelId?: string) => {
      setBootstrapError(null);
      const token = getAuthToken();
      if (!token) {
        setCurrentUser(null);
        setAuthReady(true);
        return;
      }
      try {
        const res = await fetchImBootstrap({
          baseUrl: targetUrl,
          channelId: preferredChannelId,
        });
        if (!res.ok || !res.user) {
          setCurrentUser(null);
          if (!res.unauthorized && res.error) {
            setBootstrapError(res.error);
          }
          return;
        }

        setCurrentUser(res.user);
        setUsers(res.users || {});
        setChats(res.channels || []);
        const activeId = res.activeChannelId || res.channels?.[0]?.id || '';
        setCurrentChatId(activeId);
        if (activeId) {
          setMessages((prev) => ({ ...prev, [activeId]: res.messages || [] }));
          setAttachments((prev) => ({
            ...prev,
            [activeId]: res.attachments || [],
          }));
          void markChannelRead({ baseUrl: targetUrl, channelId: activeId });
        }
        void refreshJiraIssues(targetUrl);
      } catch (err) {
        console.error('Bootstrap failed:', err);
        setCurrentUser(null);
        setBootstrapError(`无法连接服务 ${targetUrl}，请确认后端已启动或检查跨域配置`);
      } finally {
        setAuthReady(true);
      }
    },
    [refreshJiraIssues]
  );

  useEffect(() => {
    void loadWorkspaceBootstrap(jiraBaseUrl);
  }, [jiraBaseUrl, loadWorkspaceBootstrap]);

  useEffect(() => {
    if (!currentUser) {
      setJiraConnected(false);
      return;
    }
    const token = getAuthToken();
    if (!token) return;

    const handleRealtimeEvent = (evt: ImRealtimeEvent) => {
      if (evt.event === 'im_message') {
        const msg = mapServerMessage(evt.data);
        const sender = evt.data.sender;
        setMessages((prev) => {
          const list = prev[msg.chatId] || [];
          if (list.some((m) => m.id === msg.id)) return prev;
          return { ...prev, [msg.chatId]: [...list, msg] };
        });

        if (msg.attachments && msg.attachments.length > 0) {
          setAttachments((prev) => {
            const list = prev[msg.chatId] || [];
            const next = [...msg.attachments!, ...list].filter(
              (item, idx, arr) => arr.findIndex((x) => x.id === item.id) === idx
            );
            return { ...prev, [msg.chatId]: next };
          });
        }

        if (sender?.isBot) {
          setLiveAgentRuns((prev) => {
            if (!prev[msg.chatId]) return prev;
            const next = { ...prev };
            delete next[msg.chatId];
            return next;
          });
        }

        const isViewing = msg.chatId === currentChatIdRef.current;
        if (isViewing) {
          void markChannelRead({ baseUrl: jiraBaseUrl, channelId: msg.chatId });
        } else if (sender?.id !== currentUserRef.current?.id) {
          setChats((prev) => {
            const target = prev.find((c) => c.id === msg.chatId);
            if (!target?.isMuted) {
              const electronApi = (window as unknown as {
                electronAPI?: {
                  sendNotification?: (title: string, body: string) => void;
                };
              }).electronAPI;
              electronApi?.sendNotification?.(
                msg.card?.header.title || sender?.name || 'HXIM 新消息',
                msg.content
              );
            }
            return prev;
          });
        }

        setChats((prev) => {
          let moved: Chat | null = null;
          const others: Chat[] = [];
          for (const c of prev) {
            if (c.id === msg.chatId) {
              moved = {
                ...c,
                seqCounter: msg.seq ?? c.seqCounter,
                unreadCount: isViewing
                  ? 0
                  : sender?.id === currentUserRef.current?.id
                  ? c.unreadCount || 0
                  : (c.unreadCount || 0) + 1,
                lastMessage: {
                  senderName: sender?.name || '成员',
                  content: msg.card?.header.title || msg.content,
                  time: msg.timestamp,
                },
              };
            } else {
              others.push(c);
            }
          }
          if (!moved) return prev;
          return sortChatsWithPinned([moved, ...others]);
        });

        if (msg.card || msg.ticketHandover) {
          void refreshJiraIssues();
        }
        return;
      }

      if (evt.event === 'im_message_updated') {
        const msg = mapServerMessage(evt.data);
        setMessages((prev) => ({
          ...prev,
          [msg.chatId]: (prev[msg.chatId] || []).map((m) =>
            m.id === msg.id ? msg : m
          ),
        }));
        return;
      }

      if (evt.event === 'im_agent_progress') {
        const progress = evt.data;
        setLiveAgentRuns((prev) => {
          if (progress.phase === 'done') {
            if (!prev[evt.channelId]) return prev;
            const next = { ...prev };
            delete next[evt.channelId];
            return next;
          }
          const existing = prev[evt.channelId];
          return {
            ...prev,
            [evt.channelId]: {
              ...progress,
              startedAtMs: existing?.startedAtMs ?? Date.now(),
            },
          };
        });
        return;
      }

      if (evt.event === 'im_card_updated') {
        setMessages((prev) => ({
          ...prev,
          [evt.channelId]: (prev[evt.channelId] || []).map((m) =>
            m.id === evt.messageId ? { ...m, card: evt.card } : m
          ),
        }));
        void refreshJiraIssues();
        return;
      }

      if (evt.event === 'im_channel_created') {
        const ch = mapServerChannel(evt.data);
        setChats((prev) =>
          prev.some((c) => c.id === ch.id)
            ? prev
            : sortChatsWithPinned([ch, ...prev])
        );
        return;
      }

      if (evt.event === 'im_channel_updated') {
        const ch = mapServerChannel(evt.data);
        setChats((prev) =>
          sortChatsWithPinned(
            prev.map((c) =>
              c.id === ch.id
                ? {
                    ...ch,
                    unreadCount: c.id === currentChatIdRef.current ? 0 : c.unreadCount,
                  }
                : c
            )
          )
        );
        return;
      }

      if (evt.event === 'im_channel_removed') {
        setChats((prev) => {
          const filtered = prev.filter((c) => c.id !== evt.channelId);
          if (currentChatIdRef.current === evt.channelId) {
            setCurrentChatId(filtered[0]?.id || '');
          }
          return filtered;
        });
        return;
      }

      if (evt.event === 'im_read_updated') {
        setChats((prev) =>
          prev.map((c) =>
            c.id === evt.channelId ? { ...c, unreadCount: 0 } : c
          )
        );
      }
    };

    const unsubscribe = subscribeImRealtimeStream({
      baseUrl: jiraBaseUrl,
      token,
      onEvent: handleRealtimeEvent,
      onStatusChange: setJiraConnected,
    });

    return () => {
      unsubscribe();
    };
  }, [currentUser, jiraBaseUrl, refreshJiraIssues]);

  const handleSelectChat = useCallback(
    async (chatId: string) => {
      setActiveNavTab('messages');
      setCurrentChatId(chatId);
      setChats((prev) =>
        prev.map((c) => (c.id === chatId ? { ...c, unreadCount: 0 } : c))
      );
      void markChannelRead({ baseUrl: jiraBaseUrl, channelId: chatId });
      const res = await fetchChannelMessages({
        baseUrl: jiraBaseUrl,
        channelId: chatId,
      });
      if (res.ok) {
        setMessages((prev) => ({ ...prev, [chatId]: res.messages }));
        setAttachments((prev) => ({ ...prev, [chatId]: res.attachments }));
      }
    },
    [jiraBaseUrl]
  );

  const handleSendMessage = async (
    text: string,
    mentions?: string[],
    replyTo?: { id: string; senderName: string; text: string }
  ) => {
    if (!currentChatId) return;

    const expectsAssistant =
      text.trim().toLowerCase().startsWith('/jira') ||
      text.trim().toLowerCase().startsWith('/task') ||
      /@\S+/.test(text);

    const activeChatObj = chats.find((c) => c.id === currentChatId);
    const channelBots = activeChatObj
      ? activeChatObj.memberIds
          .map((id) => users[id])
          .filter((u): u is User => Boolean(u?.isBot))
      : [];
    const likelyBot =
      channelBots.find((b) => text.includes(`@${b.name}`)) ??
      channelBots.find((b) => b.id === 'bot-product' || b.id === 'bot-dev' || b.id === 'bot-mars') ??
      channelBots[0];

    const optimisticRunId = `opt-${Date.now()}`;
    if (expectsAssistant && likelyBot) {
      setLiveAgentRuns((prev) => ({
        ...prev,
        [currentChatId]: {
          runId: optimisticRunId,
          senderId: likelyBot.id,
          phase: 'thinking',
          headline: `正在唤醒 ${likelyBot.name}...`,
          modelName: likelyBot.agentProfile?.modelName || undefined,
          steps: [
            {
              id: 'opt-init',
              action: '检索实时会话与 Jira 上下文',
              status: 'running',
            },
          ],
          elapsedMs: 10,
          startedAtMs: Date.now(),
        },
      }));
      setTimeout(() => {
        setLiveAgentRuns((prev) => {
          if (prev[currentChatId]?.runId !== optimisticRunId) return prev;
          const next = { ...prev };
          delete next[currentChatId];
          return next;
        });
      }, 45000);
    }

    const res = await sendChannelMessage({
      baseUrl: jiraBaseUrl,
      channelId: currentChatId,
      content: text,
      mentions,
      replyToId: replyTo?.id ?? null,
    });

    if (res.ok && res.message) {
      const sent = res.message;
      setMessages((prev) => {
        const list = prev[currentChatId] || [];
        if (list.some((m) => m.id === sent.id)) return prev;
        return { ...prev, [currentChatId]: [...list, sent] };
      });
    } else if (expectsAssistant) {
      setLiveAgentRuns((prev) => {
        if (!prev[currentChatId]) return prev;
        const next = { ...prev };
        delete next[currentChatId];
        return next;
      });
    }
  };

  const handleCardAction = async (
    messageId: string,
    cardId: string,
    action: CardAction
  ) => {
    const res = await executeJiraCardAction({
      baseUrl: jiraBaseUrl,
      messageId,
      actionKey: action.actionKey,
      payload: action.payload,
      actorName: currentUser?.name,
    });

    if (!res.ok) {
      alert(`执行失败：${res.error || '请确认服务可用'}`);
      return;
    }

    const resolvedTime = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    setMessages((prev) => {
      const next: Record<string, Message[]> = {};
      for (const [cid, list] of Object.entries(prev)) {
        next[cid] = list.map((m) =>
          m.id === messageId && m.card?.id === cardId
            ? {
                ...m,
                card: res.card ?? {
                  ...m.card,
                  ...(res.issue
                    ? {
                        jiraKey: res.issue.key,
                        jiraUrl: `${DEFAULT_MULTICA_WORKBENCH_URL}/issues?issue=${res.issue.key}`,
                      }
                    : {}),
                  cardStatus: {
                    isResolved: true,
                    resolvedBy: currentUser?.name,
                    resolvedTime,
                    resolvedText: res.resolvedText || `已完成：${action.text}`,
                  },
                },
              }
            : m
        );
      }
      return next;
    });
    void refreshJiraIssues();
  };

  const handleUploadFile = async (file: File, caption?: string) => {
    if (!currentChatId) return;
    const res = await uploadImAttachment({
      baseUrl: jiraBaseUrl,
      channelId: currentChatId,
      file,
      caption,
    });
    if (!res.ok || !res.message) {
      alert(`上传失败：${res.error || '请检查文件大小'}`);
      return;
    }
    const uploadedMsg = res.message;
    setMessages((prev) => {
      const list = prev[currentChatId] || [];
      if (list.some((m) => m.id === uploadedMsg.id)) return prev;
      return { ...prev, [currentChatId]: [...list, uploadedMsg] };
    });
    if (res.attachment) {
      setAttachments((prev) => {
        const list = prev[currentChatId] || [];
        if (list.some((a) => a.id === res.attachment!.id)) return prev;
        return { ...prev, [currentChatId]: [res.attachment!, ...list] };
      });
    }
  };

  const handleTogglePinMessage = async (
    messageId: string,
    nextPinned: boolean
  ) => {
    const res = await togglePinMessage({
      baseUrl: jiraBaseUrl,
      messageId,
      isPinned: nextPinned,
    });
    if (res.ok && res.message) {
      const updated = res.message;
      setMessages((prev) => ({
        ...prev,
        [updated.chatId]: (prev[updated.chatId] || []).map((m) =>
          m.id === updated.id ? updated : m
        ),
      }));
    }
  };

  const handleToggleReaction = async (messageId: string, emoji: string) => {
    const res = await updateImMessage({
      baseUrl: jiraBaseUrl,
      messageId,
      toggleEmoji: emoji,
    });
    if (res.ok && res.message) {
      const updated = res.message;
      setMessages((prev) => ({
        ...prev,
        [updated.chatId]: (prev[updated.chatId] || []).map((m) =>
          m.id === updated.id ? updated : m
        ),
      }));
    }
  };

  const handleEditMessage = async (messageId: string, content: string) => {
    const res = await updateImMessage({
      baseUrl: jiraBaseUrl,
      messageId,
      content,
    });
    if (!res.ok) {
      alert(res.error || '编辑消息失败');
      return;
    }
    if (res.message) {
      const updated = res.message;
      setMessages((prev) => ({
        ...prev,
        [updated.chatId]: (prev[updated.chatId] || []).map((m) =>
          m.id === updated.id ? updated : m
        ),
      }));
    }
  };

  const handleRecallMessage = async (messageId: string) => {
    const res = await updateImMessage({
      baseUrl: jiraBaseUrl,
      messageId,
      recall: true,
    });
    if (!res.ok) {
      alert(res.error || '撤回消息失败');
      return;
    }
    if (res.message) {
      const updated = res.message;
      setMessages((prev) => ({
        ...prev,
        [updated.chatId]: (prev[updated.chatId] || []).map((m) =>
          m.id === updated.id ? updated : m
        ),
      }));
    }
  };

  const handleForwardMessage = async (msg: Message, targetChatId: string) => {
    const sender = users[msg.senderId] || currentUser;
    const bodyText = msg.card
      ? `[转发卡片] ${msg.card.header.title}\n${msg.content}`
      : `[转发自 ${sender?.name || '成员'}] ${msg.content}`;
    const res = await sendChannelMessage({
      baseUrl: jiraBaseUrl,
      channelId: targetChatId,
      content: bodyText,
    });
    if (!res.ok) {
      alert(res.error || '转发失败');
      return;
    }
    if (res.message) {
      const sent = res.message;
      setMessages((prev) => {
        const list = prev[targetChatId] || [];
        if (list.some((m) => m.id === sent.id)) return prev;
        return { ...prev, [targetChatId]: [...list, sent] };
      });
    }
  };

  const handleUpdateNotice = async (notice: string) => {
    if (!currentChatId) return;
    const res = await updateImChannel({
      baseUrl: jiraBaseUrl,
      channelId: currentChatId,
      notice,
    });
    if (res.ok && res.channel) {
      setChats((prev) =>
        sortChatsWithPinned(
          prev.map((c) => (c.id === res.channel!.id ? res.channel! : c))
        )
      );
    }
  };

  const handleToggleChatPreference = async (
    patch: { isPinned?: boolean; isMuted?: boolean; name?: string },
    channelIdOverride?: string
  ) => {
    const targetId = channelIdOverride || currentChatId;
    if (!targetId) return;
    const res = await updateImChannel({
      baseUrl: jiraBaseUrl,
      channelId: targetId,
      ...patch,
    });
    if (res.ok && res.channel) {
      setChats((prev) =>
        sortChatsWithPinned(
          prev.map((c) => (c.id === res.channel!.id ? res.channel! : c))
        )
      );
    } else if (res.error) {
      alert(res.error);
    }
  };

  const handleMarkChatReadState = async (chatId: string, unread: boolean) => {
    await markChannelRead({ baseUrl: jiraBaseUrl, channelId: chatId, unread });
    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId ? { ...c, unreadCount: unread ? Math.max(1, c.unreadCount || 0) : 0 } : c
      )
    );
  };

  const handleAddMembers = async (userIds: string[]) => {
    if (!currentChatId || userIds.length === 0) return;
    const res = await updateImChannel({
      baseUrl: jiraBaseUrl,
      channelId: currentChatId,
      addMemberIds: userIds,
    });
    if (res.ok && res.channel) {
      setChats((prev) =>
        sortChatsWithPinned(
          prev.map((c) => (c.id === res.channel!.id ? res.channel! : c))
        )
      );
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!currentChatId) return;
    const res = await updateImChannel({
      baseUrl: jiraBaseUrl,
      channelId: currentChatId,
      removeMemberId: userId,
    });
    if (!res.ok) {
      alert(res.error || '移除成员失败');
      return;
    }
    if (res.channel) {
      setChats((prev) =>
        sortChatsWithPinned(
          prev.map((c) => (c.id === res.channel!.id ? res.channel! : c))
        )
      );
    }
  };

  const handleLeaveGroup = async (channelIdOverride?: string) => {
    const targetId = channelIdOverride || currentChatId;
    if (!targetId) return;
    const res = await updateImChannel({
      baseUrl: jiraBaseUrl,
      channelId: targetId,
      leave: true,
    });
    if (!res.ok) {
      alert(res.error || '退出群聊失败');
      return;
    }
    setChats((prev) => {
      const remaining = prev.filter((c) => c.id !== targetId);
      if (targetId === currentChatId) {
        setCurrentChatId(remaining[0]?.id || '');
      }
      return remaining;
    });
  };

  const handleCreateChannel = async (params: {
    name?: string;
    type: 'group' | 'direct';
    category: 'permanent' | 'temporary_ticket' | 'temporary_consult' | 'direct';
    notice?: string;
    issueId?: string;
    issueKey?: string;
    newTaskTitle?: string;
    newTaskType?: 'STORY' | 'BUG' | 'TASK';
    memberIds: string[];
  }) => {
    if (params.category === 'temporary_ticket' && params.newTaskTitle?.trim()) {
      const issueRes = await executeJiraCardAction({
        baseUrl: jiraBaseUrl,
        actionKey: 'CREATE_JIRA_ISSUE',
        payload: {
          projectKey: activeProjectKey,
          title: params.newTaskTitle.trim(),
          type: params.newTaskType || 'TASK',
          priority: 'HIGH',
        },
        actorName: currentUser?.name,
      });
      if (!issueRes.ok || !issueRes.issue?.key) {
        alert(issueRes.error || '创建关联任务失败');
        return;
      }
      const sessRes = await openOrCreateTicketSession({
        baseUrl: jiraBaseUrl,
        issueKey: issueRes.issue.key,
        memberIds: params.memberIds,
        name: params.name,
        reopenIfResolved: true,
      });
      if (sessRes.ok && sessRes.channel) {
        const ch = sessRes.channel;
        setChats((prev) =>
          prev.some((c) => c.id === ch.id)
            ? prev.map((c) => (c.id === ch.id ? ch : c))
            : [ch, ...prev]
        );
        await handleSelectChat(ch.id);
        void refreshJiraIssues();
      } else {
        alert(sessRes.error || '创建工单会话失败');
      }
      return;
    }

    const res = await createImChannel({
      baseUrl: jiraBaseUrl,
      name: params.name,
      type: params.type,
      category: params.category,
      notice: params.notice,
      issueId: params.issueId,
      issueKey: params.issueKey,
      memberIds: params.memberIds,
    });
    if (res.ok && res.channel) {
      const created = res.channel;
      setChats((prev) =>
        prev.some((c) => c.id === created.id)
          ? prev.map((c) => (c.id === created.id ? created : c))
          : [created, ...prev]
      );
      await handleSelectChat(created.id);
    } else {
      alert(res.error || '创建会话失败');
    }
  };

  const handleOpenTicketSession = useCallback(
    async (
      issueKey: string,
      opts?: { reopenIfResolved?: boolean }
    ) => {
      const normalized = issueKey.trim().toUpperCase();
      if (!normalized) return;
      const res = await openOrCreateTicketSession({
        baseUrl: jiraBaseUrl,
        issueKey: normalized,
        reopenIfResolved: opts?.reopenIfResolved,
      });
      if (!res.ok || !res.channel) {
        alert(res.error || `打开任务 ${normalized} 工单会话失败`);
        return;
      }
      const ch = res.channel;
      setChats((prev) =>
        prev.some((c) => c.id === ch.id)
          ? prev.map((c) => (c.id === ch.id ? ch : c))
          : [ch, ...prev]
      );
      await handleSelectChat(ch.id);
    },
    [jiraBaseUrl, handleSelectChat]
  );

  const handleUpdateSessionStatus = useCallback(
    async (
      channelId: string,
      sessionStatus: 'active' | 'in_progress' | 'resolved'
    ) => {
      const res = await updateImChannel({
        baseUrl: jiraBaseUrl,
        channelId,
        sessionStatus,
      });
      if (res.ok && res.channel) {
        setChats((prev) =>
          prev.map((c) => (c.id === res.channel!.id ? res.channel! : c))
        );
      }
    },
    [jiraBaseUrl]
  );

  const handleTransitionIssue = useCallback(
    async (issueKey: string, targetStatusKey: string) => {
      const res = await executeJiraCardAction({
        baseUrl: jiraBaseUrl,
        actionKey: 'TRANSITION_ISSUE',
        payload: { issueKey, targetStatusKey },
        actorName: currentUser?.name,
      });
      if (!res.ok) {
        alert(res.error || '任务状态流转失败');
        return;
      }
      void refreshJiraIssues();
    },
    [jiraBaseUrl, currentUser?.name, refreshJiraIssues]
  );

  const displayChats = useMemo(() => {
    if (jiraIssues.length === 0) return chats;
    const byKey = new Map<string, JiraIssueSummary>();
    for (const iss of jiraIssues) {
      byKey.set(iss.key.toUpperCase(), iss);
    }
    return chats.map((ch) => {
      if (ch.category !== 'temporary_ticket' || !ch.issueKey) return ch;
      const live = byKey.get(ch.issueKey.toUpperCase());
      if (!live) return ch;
      return {
        ...ch,
        issueTitle: live.title || ch.issueTitle,
        issuePriority: live.priority || ch.issuePriority,
        issueStatusName: live.status?.name || ch.issueStatusName,
        issueStatusCategory: live.status?.category || ch.issueStatusCategory,
      };
    });
  }, [chats, jiraIssues]);

  const ticketSessionsByIssueKey = useMemo(() => {
    const map: Record<string, Chat> = {};
    for (const ch of displayChats) {
      if (ch.category === 'temporary_ticket' && ch.issueKey) {
        map[ch.issueKey.toUpperCase()] = ch;
      }
    }
    return map;
  }, [displayChats]);

  const handleStartDirectChat = async (user: User) => {
    setSelectedUserForProfile(null);
    await handleCreateChannel({
      type: 'direct',
      category: 'direct',
      memberIds: [user.id],
    });
  };

  const totalUnread = useMemo(
    () =>
      displayChats.reduce(
        (acc, c) => acc + (c.isMuted ? 0 : c.unreadCount || 0),
        0
      ),
    [displayChats]
  );

  if (!authReady) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#f2f3f5] text-xs text-[#646a73]">
        正在加载工作台...
      </div>
    );
  }

  if (!currentUser) {
    return (
      <AuthGateModal
        initialBaseUrl={jiraBaseUrl}
        initialError={bootstrapError}
        onAuthenticated={({ baseUrl }) => {
          setBootstrapError(null);
          setJiraBaseUrlState(baseUrl);
          void loadWorkspaceBootstrap(baseUrl);
        }}
      />
    );
  }

  const currentChat =
    displayChats.find((c) => c.id === currentChatId) || displayChats[0];
  const currentMessages = currentChat ? messages[currentChat.id] || [] : [];
  const currentAttachments = currentChat ? attachments[currentChat.id] || [] : [];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#eff0f1] text-[#1f2329]">
      <NavigationRail
        currentUser={currentUser}
        activeTab={activeNavTab}
        totalUnread={totalUnread}
        jiraConnected={jiraConnected}
        jiraBaseUrl={jiraBaseUrl}
        onUpdateJiraUrl={(next) => {
          const saved = setJiraBaseUrl(next);
          setJiraBaseUrlState(saved);
        }}
        onTabChange={(tab) => {
          if (tab === 'jira') {
            openJiraExternalUrl(`${jiraBaseUrl}/projects/${activeProjectKey}/board`);
            return;
          }
          if (tab === 'agent') {
            openJiraExternalUrl(`${jiraBaseUrl}/agent-platform`);
            return;
          }
          if (tab === 'messages' || tab === 'contacts') {
            setActiveNavTab(tab);
          }
        }}
        onLogout={async () => {
          await logoutSession(jiraBaseUrl);
          setCurrentUser(null);
          setChats([]);
          setMessages({});
        }}
      />

      {activeNavTab === 'contacts' ? (
        <ContactsView
          users={users}
          currentUser={currentUser}
          jiraBaseUrl={jiraBaseUrl}
          onStartDirectChat={(u) => void handleStartDirectChat(u)}
        />
      ) : (
        <>
          <ChatList
            chats={displayChats}
            users={users}
            currentUserId={currentUser.id}
            currentChatId={currentChat?.id || ''}
            drafts={drafts}
            onSelectChat={(id) => void handleSelectChat(id)}
            onCreateChat={() => setIsCreateModalOpen(true)}
            onTogglePinChat={(id, isPinned) =>
              void handleToggleChatPreference({ isPinned }, id)
            }
            onToggleMuteChat={(id, isMuted) =>
              void handleToggleChatPreference({ isMuted }, id)
            }
            onToggleReadState={(id, unread) =>
              void handleMarkChatReadState(id, unread)
            }
            onLeaveGroup={(id) => void handleLeaveGroup(id)}
          />

          {currentChat ? (
            <ChatWindow
              chat={currentChat}
              allChats={displayChats}
              messages={currentMessages}
              users={users}
              currentUser={currentUser}
              draftText={drafts[currentChat.id] || ''}
              onDraftChange={(text) => handleDraftChange(currentChat.id, text)}
              onSendMessage={handleSendMessage}
              onOpenUserProfile={(u) => setSelectedUserForProfile(u)}
              onSelectChat={(id) => void handleSelectChat(id)}
              onCardAction={handleCardAction}
              jiraBaseUrl={jiraBaseUrl}
              projectKey={activeProjectKey}
              attachments={currentAttachments}
              jiraIssues={jiraIssues}
              jiraSprints={jiraSprints}
              onRefreshJiraIssues={() => void refreshJiraIssues()}
              onUploadFile={handleUploadFile}
              onTogglePinMessage={handleTogglePinMessage}
              onToggleReaction={handleToggleReaction}
              onEditMessage={handleEditMessage}
              onRecallMessage={handleRecallMessage}
              onForwardMessage={handleForwardMessage}
              onUpdateNotice={handleUpdateNotice}
              onToggleChatPreference={(patch) =>
                handleToggleChatPreference(patch)
              }
              onAddMembers={handleAddMembers}
              onRemoveMember={handleRemoveMember}
              onLeaveGroup={() => handleLeaveGroup()}
              ticketSessionsByIssueKey={ticketSessionsByIssueKey}
              onOpenTicketSession={(issueKey, opts) =>
                void handleOpenTicketSession(issueKey, opts)
              }
              onUpdateSessionStatus={handleUpdateSessionStatus}
              onTransitionIssue={handleTransitionIssue}
              liveAgentRun={liveAgentRuns[currentChat.id] || null}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center bg-white text-xs text-[#8f959e] gap-3">
              <p>暂无会话</p>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(true)}
                className="h-8 rounded-[6px] bg-[#3370ff] px-3.5 text-white font-medium hover:bg-[#245bdb] cursor-pointer"
              >
                发起会话
              </button>
            </div>
          )}
        </>
      )}

      <CreateChannelModal
        isOpen={isCreateModalOpen}
        users={users}
        currentUser={currentUser}
        jiraIssues={jiraIssues}
        ticketSessionsByIssueKey={ticketSessionsByIssueKey}
        onClose={() => setIsCreateModalOpen(false)}
        onCreate={handleCreateChannel}
      />

      <MemberProfileModal
        user={selectedUserForProfile}
        jiraBaseUrl={jiraBaseUrl}
        onClose={() => setSelectedUserForProfile(null)}
        onStartDirectChat={(u) => void handleStartDirectChat(u)}
      />
    </div>
  );
};

export default App;
