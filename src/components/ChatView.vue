<script setup lang="ts">
import { ref, computed, nextTick, watch } from 'vue';
import { Marked } from 'marked';
import { useSessionStore } from '../stores/session';
import { isMobile } from '../lib/platform';
import ModePicker from './ModePicker.vue';
import ModelPicker from './ModelPicker.vue';
import WorkspacePicker, { type HostProject, type HostFolder } from './WorkspacePicker.vue';
import CommandPalette from './CommandPalette.vue';
import FileMentionPalette from './FileMentionPalette.vue';
import type { SlashCommand } from '../lib/types';

const props = defineProps<{
  selectedAgent: string;
  selectedCwd: string;
  hostProjects: { projects: HostProject[]; folders: HostFolder[] };
  isNarrowLayout: boolean;
  showSidebar: boolean;
}>();

const emit = defineEmits<{
  'update:cwd': [path: string];
  'open-sidebar': [];
  'new-chat': [];
  'open-settings': [];
  'toggle-traffic': [];
}>();

const sessionStore = useSessionStore();
const inputText = ref('');
const pendingPromptText = ref('');
const messagesContainer = ref<HTMLElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const commandPaletteRef = ref<InstanceType<typeof CommandPalette> | null>(null);
const mentionPaletteRef = ref<InstanceType<typeof FileMentionPalette> | null>(null);
const copiedMsgId = ref<string | null>(null);

// @ file mention state
const mentionFiles = ref<string[]>([]);
const mentionLoading = ref(false);
const mentionDismissed = ref(false);
let mentionTimer: ReturnType<typeof setTimeout> | null = null;

const submitOnEnter = !isMobile();
const expandedThoughts = ref<Set<string>>(new Set());

const messages = computed(() => sessionStore.messageList);
const isConnected = computed(() => sessionStore.isConnected);
const isLoading = computed(() => sessionStore.isLoading);
const isConnecting = computed(() => sessionStore.isConnecting);
const isReconnecting = computed(() => sessionStore.isReconnecting);
const currentSession = computed(() => sessionStore.currentSession);
const availableModes = computed(() => sessionStore.availableModes);
const currentModeId = computed(() => sessionStore.currentModeId);
const effectiveModels = computed(() => sessionStore.effectiveModels);
const effectiveModelId = computed(() => sessionStore.effectiveModelId);
const availableCommands = computed(() => sessionStore.availableCommands);

const isDraft = computed(
  () => !isConnected.value && !isConnecting.value && messages.value.length === 0
);

const activeCwd = computed(() => currentSession.value?.cwd || props.selectedCwd);

const workspaceName = computed(() => {
  const cwd = activeCwd.value;
  if (!cwd) return '';
  const proj = props.hostProjects.projects.find((p) => p.path === cwd);
  if (proj) return proj.name;
  const folder = props.hostProjects.folders.find((f) => f.path === cwd);
  if (folder) return folder.name;
  return cwd.split(/[\\/]/).filter(Boolean).pop() || '';
});

const workspaceBranch = computed(() => {
  const cwd = activeCwd.value;
  if (!cwd) return null;
  return props.hostProjects.folders.find((f) => f.path === cwd)?.branch ?? null;
});

const quickRepos = computed(() => {
  const seen = new Set<string>();
  const out: Array<{ name: string; path: string; branch: string | null }> = [];
  for (const p of props.hostProjects.projects) {
    if (seen.has(p.path)) continue;
    seen.add(p.path);
    const match = props.hostProjects.folders.find((f) => f.path === p.path);
    out.push({ name: p.name, path: p.path, branch: match?.branch ?? null });
  }
  for (const f of props.hostProjects.folders) {
    if (out.length >= 6) break;
    if (seen.has(f.path) || f.name === 'Code (all repos)') continue;
    seen.add(f.path);
    out.push({ name: f.name, path: f.path, branch: f.branch });
  }
  return out.slice(0, 6);
});

const starterPrompts = [
  'Review uncommitted git changes',
  'Summarize recent commits on this branch',
  'Explain this repository architecture',
];

// Custom marked renderer with Cursor-style code block header + copy button
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const md = new Marked({
  renderer: {
    code({ text, lang }: { text: string; lang?: string }) {
      const safeLang = escapeHtml((lang || 'code').trim().split(/\s+/)[0] || 'code');
      const safeCode = escapeHtml(text);
      return `<div class="code-block"><div class="code-header"><span class="code-lang">${safeLang}</span><button type="button" class="code-copy-btn">Copy</button></div><pre><code>${safeCode}</code></pre></div>`;
    },
  },
});

function renderMarkdown(content: string): string {
  return md.parse(content, { async: false }) as string;
}

// Slash command state
const showCommandPalette = computed(() => {
  if (availableCommands.value.length === 0) return false;
  const text = inputText.value;
  if (!text.startsWith('/')) return false;
  return text.indexOf(' ') === -1;
});

const commandFilter = computed(() =>
  inputText.value.startsWith('/') ? inputText.value.slice(1) : ''
);

// @ mention detection
const mentionMatch = computed(() => {
  const m = inputText.value.match(/(?:^|\s)@([^\s@]*)$/);
  return m ? m[1] : null;
});

const showMentionPalette = computed(
  () =>
    !showCommandPalette.value &&
    !mentionDismissed.value &&
    mentionMatch.value !== null &&
    !!activeCwd.value
);

watch([mentionMatch, activeCwd], ([q, cwd]) => {
  mentionDismissed.value = false;
  if (mentionTimer) {
    clearTimeout(mentionTimer);
    mentionTimer = null;
  }
  if (q === null || !cwd) {
    mentionFiles.value = [];
    mentionLoading.value = false;
    return;
  }
  mentionLoading.value = true;
  mentionTimer = setTimeout(async () => {
    try {
      const res = await fetch(
        `/api/files?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(q)}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        mentionFiles.value = [];
        return;
      }
      const data = (await res.json()) as { files?: string[] };
      mentionFiles.value = Array.isArray(data.files) ? data.files : [];
    } catch {
      mentionFiles.value = [];
    } finally {
      mentionLoading.value = false;
    }
  }, 120);
});

// Auto-grow textarea
function resizeTextarea() {
  const el = textareaRef.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
}

watch(inputText, async () => {
  await nextTick();
  resizeTextarea();
});

// Auto-scroll to bottom when messages arrive
watch(
  [messages, isConnecting],
  async () => {
    await nextTick();
    if (messagesContainer.value) {
      messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight;
    }
  },
  { deep: true }
);

function focusComposer() {
  nextTick(() => textareaRef.value?.focus());
}

defineExpose({ focusComposer });

async function handleSend() {
  const text = inputText.value.trim();
  if (!text || isLoading.value || isConnecting.value) return;
  if (!props.selectedAgent) {
    sessionStore.error = 'No agent configured. Open Settings to add one.';
    return;
  }
  if (!isConnected.value && !props.selectedCwd.trim()) {
    sessionStore.error = 'Please choose a workspace folder in the bottom bar.';
    return;
  }

  inputText.value = '';
  pendingPromptText.value = text;
  await nextTick();
  resizeTextarea();

  try {
    await sessionStore.sendOrCreateAndSend(
      props.selectedAgent,
      props.selectedCwd.trim(),
      text
    );
  } catch (e) {
    console.error('Failed to send prompt:', e);
    if (!isConnected.value) {
      inputText.value = text;
    }
  } finally {
    pendingPromptText.value = '';
  }
}

function handleKeyDown(event: KeyboardEvent) {
  if (showCommandPalette.value && commandPaletteRef.value) {
    if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) {
      commandPaletteRef.value.handleKeyDown(event);
      return;
    }
  }

  if (showMentionPalette.value && mentionPaletteRef.value) {
    if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) {
      mentionPaletteRef.value.handleKeyDown(event);
      return;
    }
  }

  if (submitOnEnter && event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void handleSend();
  }
}

function handleCommandSelect(command: SlashCommand) {
  inputText.value = `/${command.name} `;
  focusComposer();
}

function handleCommandClose() {}

function handleMentionSelect(filePath: string) {
  inputText.value = inputText.value.replace(/(^|\s)@([^\s@]*)$/, `$1@${filePath} `);
  mentionDismissed.value = true;
  focusComposer();
}

function handleMentionClose() {
  mentionDismissed.value = true;
}

function useStarterPrompt(prompt: string) {
  inputText.value = prompt;
  focusComposer();
}

function handleCancel() {
  if (isConnecting.value) {
    void sessionStore.cancelConnection();
  } else {
    void sessionStore.cancelOperation();
  }
}

async function handleModeChange(modeId: string) {
  try {
    await sessionStore.selectMode(modeId);
  } catch (e) {
    console.error('Failed to change mode:', e);
  }
}

async function handleModelChange(modelId: string) {
  try {
    await sessionStore.selectModel(modelId);
  } catch (e) {
    console.error('Failed to change model:', e);
  }
}

function isThoughtExpanded(messageId: string): boolean {
  return expandedThoughts.value.has(messageId);
}

function toggleThought(messageId: string): void {
  if (expandedThoughts.value.has(messageId)) {
    expandedThoughts.value.delete(messageId);
  } else {
    expandedThoughts.value.add(messageId);
  }
}

function getToolLabel(kind: string): string {
  switch (kind) {
    case 'read': return 'Read';
    case 'edit': return 'Edit';
    case 'delete': return 'Delete';
    case 'move': return 'Move';
    case 'search': return 'Search';
    case 'execute': return 'Run';
    case 'think': return 'Think';
    case 'fetch': return 'Fetch';
    default: return 'Tool';
  }
}

async function copyUserMessage(id: string, content: string) {
  try {
    await navigator.clipboard.writeText(content);
    copiedMsgId.value = id;
    setTimeout(() => {
      if (copiedMsgId.value === id) copiedMsgId.value = null;
    }, 1500);
  } catch {}
}

async function handleMessagesClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (!target) return;
  const copyBtn = target.closest('.code-copy-btn') as HTMLButtonElement | null;
  if (!copyBtn) return;
  const codeBlock = copyBtn.closest('.code-block');
  const codeEl = codeBlock?.querySelector('pre code');
  if (!codeEl) return;
  try {
    await navigator.clipboard.writeText(codeEl.textContent || '');
    copyBtn.textContent = 'Copied';
    setTimeout(() => {
      copyBtn.textContent = 'Copy';
    }, 1500);
  } catch {}
}
</script>

<template>
  <div class="chat-view">
    <!-- Integrated Cursor Top Bar -->
    <header class="chat-header">
      <div class="chat-header-left">
        <button
          v-if="!showSidebar || isNarrowLayout"
          class="header-icon-btn"
          @click="emit('open-sidebar')"
          title="Open sidebar (⌘B)"
          aria-label="Open sidebar"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2"/>
            <line x1="9" y1="3" x2="9" y2="21"/>
          </svg>
        </button>
        <h2>{{ isDraft ? 'New Chat' : (currentSession?.title || 'Chat') }}</h2>
      </div>

      <div class="chat-header-right">
        <span v-if="workspaceName" class="workspace-pill" :title="activeCwd">
          <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
            <path d="M1.8 4.2A1.2 1.2 0 0 1 3 3h2.6l1.3 1.5H13a1.2 1.2 0 0 1 1.2 1.2v6.1A1.2 1.2 0 0 1 13 13H3a1.2 1.2 0 0 1-1.2-1.2V4.2Z"/>
          </svg>
          <span>{{ workspaceName }}</span>
          <span v-if="workspaceBranch" class="pill-branch">{{ workspaceBranch }}</span>
        </span>
        <button
          v-if="isNarrowLayout"
          class="header-icon-btn"
          @click="emit('new-chat')"
          title="New Chat"
          aria-label="New Chat"
        >
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <line x1="8" y1="2.5" x2="8" y2="13.5"/>
            <line x1="2.5" y1="8" x2="13.5" y2="8"/>
          </svg>
        </button>
      </div>
    </header>

    <!-- Thread / Draft Canvas -->
    <div
      ref="messagesContainer"
      class="messages-container"
      @click="handleMessagesClick"
    >
      <div class="messages-inner">
        <!-- Draft New Chat Empty State -->
        <div v-if="isDraft" class="draft-empty">
          <svg class="draft-logo" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 2.8 20.2 7.5v9L12 21.2 3.8 16.5v-9L12 2.8Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>
            <path d="M12 2.8 20.2 7.5 12 12.2 3.8 7.5 12 2.8Z" fill="currentColor" fill-opacity="0.14"/>
            <path d="M12 12.2v9M12 12.2l8.2-4.7" stroke="currentColor" stroke-width="1.1"/>
          </svg>
          <h3>What should we work on?</h3>
          <p class="draft-sub">Pick a workspace below or tap a quick repo to start on <code>dev-agents</code>.</p>

          <div v-if="quickRepos.length > 0" class="repo-pills">
            <button
              v-for="repo in quickRepos"
              :key="repo.path"
              type="button"
              :class="['repo-pill', { selected: repo.path === selectedCwd }]"
              @click="emit('update:cwd', repo.path)"
            >
              <span class="repo-pill-name">{{ repo.name }}</span>
              <span v-if="repo.branch" class="repo-pill-branch">{{ repo.branch }}</span>
            </button>
          </div>

          <div class="starter-row">
            <button
              v-for="prompt in starterPrompts"
              :key="prompt"
              type="button"
              class="starter-chip"
              @click="useStarterPrompt(prompt)"
            >
              {{ prompt }}
            </button>
          </div>
        </div>

        <!-- Connecting state with pending user prompt -->
        <template v-else-if="isConnecting && messages.length === 0">
          <div v-if="pendingPromptText" class="message message-user">
            <div class="message-content">
              <p>{{ pendingPromptText }}</p>
            </div>
          </div>
          <div class="loading-indicator">
            <span class="spinner"></span>
            <span>Connecting to dev-agents…</span>
            <button class="inline-cancel" @click="handleCancel">Cancel</button>
          </div>
        </template>

        <!-- Active Conversation Messages -->
        <template v-else>
          <div
            v-for="message in messages"
            :key="message.id"
            :class="['message', `message-${message.role}`]"
          >
            <button
              v-if="message.role === 'user'"
              type="button"
              class="user-copy-btn"
              @click="copyUserMessage(message.id, message.content)"
              title="Copy message"
            >
              {{ copiedMsgId === message.id ? 'Copied' : 'Copy' }}
            </button>

            <div v-if="message.thought && message.role === 'assistant'" class="thought-section">
              <button class="thought-toggle" @click="toggleThought(message.id)">
                <span class="thought-chevron">{{ isThoughtExpanded(message.id) ? '▾' : '▸' }}</span>
                <span class="thought-label">{{ isThoughtExpanded(message.id) ? 'Hide thought' : 'Thought' }}</span>
              </button>
              <div v-if="isThoughtExpanded(message.id)" class="thought-content">
                <div v-html="renderMarkdown(message.thought)" />
              </div>
            </div>

            <div v-if="message.toolCalls?.length" class="tool-calls-section">
              <div
                v-for="tc in message.toolCalls"
                :key="tc.toolCallId"
                :class="['tool-call-inline', `tool-${tc.status}`]"
              >
                <span :class="['status-dot', `dot-${tc.status}`]" aria-hidden="true"></span>
                <span class="tool-kind">{{ getToolLabel(tc.kind) }}</span>
                <span class="tool-name">{{ tc.title }}</span>
                <span v-if="tc.locations?.length" class="tool-location">
                  {{ tc.locations[0].path }}
                </span>
              </div>
            </div>

            <div
              v-if="message.content"
              class="message-content"
              v-html="renderMarkdown(message.content)"
            />
          </div>

          <div v-if="isLoading" class="loading-indicator">
            <span class="spinner"></span>
            <span>Generating…</span>
          </div>
        </template>
      </div>
    </div>

    <!-- ALWAYS-OPEN Cursor Bottom Composer Bar -->
    <div class="composer-wrapper">
      <CommandPalette
        ref="commandPaletteRef"
        :commands="availableCommands"
        :filter="commandFilter"
        :visible="showCommandPalette"
        @select="handleCommandSelect"
        @close="handleCommandClose"
      />
      <FileMentionPalette
        ref="mentionPaletteRef"
        :files="mentionFiles"
        :loading="mentionLoading"
        :visible="showMentionPalette"
        @select="handleMentionSelect"
        @close="handleMentionClose"
      />

      <div class="composer-card">
        <textarea
          ref="textareaRef"
          v-model="inputText"
          :placeholder="
            isReconnecting
              ? 'Reconnecting…'
              : (isDraft
                  ? 'Plan, @file, build anything…'
                  : (availableCommands.length > 0
                      ? 'Follow up… (/ commands, @ files)'
                      : 'Follow up… (@ files)'))
          "
          :disabled="isLoading || isConnecting || isReconnecting"
          @keydown="handleKeyDown"
          rows="2"
        />

        <div class="composer-toolbar">
          <div class="composer-controls">
            <ModePicker
              v-if="availableModes.length > 0"
              :modes="availableModes"
              :current-mode-id="currentModeId"
              :disabled="isLoading || isConnecting"
              @change="handleModeChange"
            />
            <ModelPicker
              v-if="effectiveModels.length > 0"
              :models="effectiveModels"
              :current-model-id="effectiveModelId"
              :disabled="isLoading || isConnecting"
              @change="handleModelChange"
            />
            <WorkspacePicker
              :projects="hostProjects.projects"
              :folders="hostProjects.folders"
              :model-value="activeCwd"
              :disabled="isLoading || isConnecting"
              :locked="isConnected"
              @update:model-value="emit('update:cwd', $event)"
            />
          </div>

          <div class="composer-actions">
            <button
              type="button"
              class="toolbar-icon-btn"
              @click="emit('open-settings')"
              title="Settings"
              aria-label="Settings"
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="3"/>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>
              </svg>
            </button>

            <button
              v-if="isLoading || isConnecting"
              type="button"
              class="stop-btn"
              @click="handleCancel"
              title="Stop"
              aria-label="Stop"
            >
              <svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor" aria-hidden="true">
                <rect x="3" y="3" width="10" height="10" rx="2"/>
              </svg>
            </button>
            <button
              v-else
              type="button"
              class="send-btn"
              :disabled="!inputText.trim() || isReconnecting"
              @click="handleSend"
              title="Send message"
              aria-label="Send message"
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="8" y1="13" x2="8" y2="3"/>
                <polyline points="4 7 8 3 12 7"/>
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chat-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-main);
}

.chat-header {
  height: 46px;
  min-height: 46px;
  padding: 0 0.9rem;
  border-bottom: 1px solid #202020;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  background: var(--bg-main);
}

.chat-header-left {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  flex: 1;
}

.chat-header h2 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.chat-header-right {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-shrink: 0;
}

.header-icon-btn {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #888;
  cursor: pointer;
  flex-shrink: 0;
}

.header-icon-btn:hover {
  background: #232323;
  color: #ececec;
}

.workspace-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.18rem 0.5rem;
  border-radius: 6px;
  background: #1b1b1b;
  border: 1px solid #282828;
  color: #a0a0a0;
  font-size: 11.5px;
  max-width: 260px;
}

.pill-branch {
  color: #666;
  font-family: var(--font-mono);
  font-size: 10.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 110px;
}

.messages-container {
  flex: 1;
  overflow-y: auto;
  padding: 1.25rem 1rem 0.75rem;
}

.messages-inner {
  max-width: 780px;
  width: 100%;
  margin: 0 auto;
}

/* Draft empty state */
.draft-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 12vh 1rem 2rem;
}

.draft-logo {
  width: 34px;
  height: 34px;
  color: #555;
  margin-bottom: 0.9rem;
}

.draft-empty h3 {
  font-size: 1.25rem;
  font-weight: 500;
  letter-spacing: -0.02em;
  color: #ececec;
  margin-bottom: 0.35rem;
}

.draft-sub {
  font-size: 0.85rem;
  color: #808080;
  margin-bottom: 1.4rem;
}

.draft-sub code {
  font-family: var(--font-mono);
  font-size: 0.8rem;
  color: #b5b5b5;
  background: #1e1e1e;
  border: 1px solid #2a2a2a;
  border-radius: 4px;
  padding: 0.08rem 0.35rem;
}

.repo-pills {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.45rem;
  margin-bottom: 1rem;
  max-width: 600px;
}

.repo-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.38rem 0.68rem;
  border: 1px solid #282828;
  border-radius: 8px;
  background: #191919;
  color: #c8c8c8;
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.repo-pill:hover {
  background: #222222;
  border-color: #3a3a3a;
  color: #fff;
}

.repo-pill.selected {
  background: #252525;
  border-color: #4a4a4a;
  color: #ececec;
}

.repo-pill-name {
  font-weight: 500;
}

.repo-pill-branch {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: #6b6b6b;
  max-width: 110px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.starter-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.4rem;
  margin-top: 0.35rem;
}

.starter-chip {
  padding: 0.3rem 0.6rem;
  border: 1px solid #222;
  border-radius: 999px;
  background: transparent;
  color: #777;
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.12s ease, color 0.12s ease, background 0.12s ease;
}

.starter-chip:hover {
  border-color: #383838;
  color: #d4d4d4;
  background: #1c1c1c;
}

/* Messages */
.message {
  position: relative;
  line-height: 1.6;
}

.message-user {
  background: #1d1d1d;
  border: 1px solid #2b2b2b;
  border-radius: 10px;
  padding: 0.7rem 0.95rem;
  margin: 0 0 1.25rem 0;
  color: #f3f3f3;
  font-size: 0.92rem;
}

.user-copy-btn {
  position: absolute;
  top: 0.45rem;
  right: 0.5rem;
  padding: 0.15rem 0.45rem;
  border: 1px solid #333;
  border-radius: 5px;
  background: #242424;
  color: #999;
  font-size: 11px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease, color 0.12s ease;
}

.message-user:hover .user-copy-btn {
  opacity: 1;
}

.user-copy-btn:hover {
  color: #ececec;
}

.message-assistant {
  background: transparent;
  padding: 0.1rem 0.2rem;
  margin: 0 0 1.5rem 0;
  color: #e4e4e4;
  font-size: 0.92rem;
}

.message-system {
  font-size: 0.8rem;
  color: var(--text-muted);
  text-align: center;
  margin: 0.75rem 0;
}

/* Tool call step chips */
.tool-calls-section {
  margin: 0.35rem 0 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.28rem;
}

.tool-call-inline {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.34rem 0.65rem;
  border-radius: 6px;
  background: #191919;
  border: 1px solid #262626;
  font-size: 12px;
  min-width: 0;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--text-muted);
}

.dot-pending { background: #f59e0b; }
.dot-in_progress { background: #60a5fa; animation: pulse 1.2s ease-in-out infinite; }
.dot-completed { background: #34d399; }
.dot-failed { background: #f87171; }

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}

.tool-kind {
  color: #7d7d7d;
  font-size: 10.5px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  flex-shrink: 0;
}

.tool-name {
  font-weight: 500;
  color: #d4d4d4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tool-location {
  flex: 1;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: right;
}

/* Thought section */
.thought-section {
  margin-bottom: 0.45rem;
}

.thought-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.2rem 0.45rem;
  margin-left: -0.45rem;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: #787878;
  font-size: 12px;
  cursor: pointer;
}

.thought-toggle:hover {
  color: #b0b0b0;
  background: #1d1d1d;
}

.thought-chevron { font-size: 10px; }
.thought-label { font-weight: 500; }

.thought-content {
  margin-top: 0.35rem;
  padding: 0.55rem 0.85rem;
  background: #181818;
  border-left: 2px solid #2c2c2c;
  border-radius: 0 6px 6px 0;
  font-size: 0.84rem;
  color: #8f8f8f;
  line-height: 1.55;
}

/* Markdown & Code blocks with Copy header */
.message-content {
  overflow-wrap: break-word;
  word-wrap: break-word;
}

.message-content :deep(p) { margin: 0.45rem 0; }
.message-content :deep(p:first-child) { margin-top: 0; }
.message-content :deep(p:last-child) { margin-bottom: 0; }

.message-content :deep(h1),
.message-content :deep(h2),
.message-content :deep(h3) {
  color: #f3f3f3;
  font-weight: 600;
  letter-spacing: -0.015em;
  margin: 0.9rem 0 0.4rem;
}

.message-content :deep(h1) { font-size: 1.18rem; }
.message-content :deep(h2) { font-size: 1.04rem; }
.message-content :deep(h3) { font-size: 0.94rem; }

.message-content :deep(a) {
  color: #8ab4f8;
  text-decoration: none;
}

.message-content :deep(a:hover) { text-decoration: underline; }

.message-content :deep(blockquote) {
  margin: 0.6rem 0;
  padding: 0.25rem 0.85rem;
  border-left: 2px solid #363636;
  color: #9b9b9b;
}

.message-content :deep(ol),
.message-content :deep(ul) {
  margin: 0.45rem 0;
  padding-left: 1.4rem;
}

.message-content :deep(li) { margin: 0.2rem 0; }

.message-content :deep(code) {
  font-family: var(--font-mono);
  background: #222222;
  border: 1px solid #2d2d2d;
  color: #e2e8f0;
  padding: 0.1em 0.35em;
  border-radius: 4px;
  font-size: 0.85em;
}

.message-content :deep(.code-block) {
  margin: 0.7rem 0;
  border: 1px solid #262626;
  border-radius: 8px;
  overflow: hidden;
  background: #101010;
}

.message-content :deep(.code-header) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.32rem 0.75rem;
  background: #181818;
  border-bottom: 1px solid #242424;
  font-size: 11px;
}

.message-content :deep(.code-lang) {
  color: #777;
  font-family: var(--font-mono);
  text-transform: lowercase;
}

.message-content :deep(.code-copy-btn) {
  padding: 0.14rem 0.48rem;
  border: 1px solid #2e2e2e;
  border-radius: 4px;
  background: #222;
  color: #b0b0b0;
  font-size: 11px;
  cursor: pointer;
}

.message-content :deep(.code-copy-btn:hover) {
  background: #2d2d2d;
  color: #fff;
}

.message-content :deep(.code-block pre) {
  margin: 0;
  padding: 0.85rem 1rem;
  overflow-x: auto;
  font-size: 0.84rem;
  line-height: 1.5;
  background: transparent;
  color: var(--text-code);
}

.message-content :deep(.code-block pre code) {
  background: transparent;
  border: none;
  padding: 0;
  font-size: inherit;
  color: inherit;
}

.message-content :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 0.65rem 0;
  font-size: 0.85rem;
}

.message-content :deep(th),
.message-content :deep(td) {
  border: 1px solid #2a2a2a;
  padding: 0.4rem 0.6rem;
  text-align: left;
}

.message-content :deep(th) {
  background: #1c1c1c;
  color: #e5e5e5;
}

.loading-indicator {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.35rem 0;
  color: var(--text-muted);
  font-size: 0.85rem;
}

.inline-cancel {
  border: 1px solid #333;
  background: transparent;
  color: #999;
  font-size: 11.5px;
  padding: 0.15rem 0.5rem;
  border-radius: 5px;
  cursor: pointer;
}

.inline-cancel:hover {
  color: #f87171;
  border-color: #7f1d1d;
}

.spinner {
  width: 13px;
  height: 13px;
  border: 2px solid #2e2e2e;
  border-top-color: #a5b4fc;
  border-radius: 50%;
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

/* Complete Cursor bottom composer bar */
.composer-wrapper {
  position: relative;
  width: 100%;
  max-width: 780px;
  margin: 0 auto;
  padding: 0.35rem 1rem calc(0.85rem + env(safe-area-inset-bottom, 0px));
}

.composer-card {
  background: #1c1c1c;
  border: 1px solid #2e2e2e;
  border-radius: 12px;
  padding: 0.65rem 0.72rem 0.45rem;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.4);
  transition: border-color 0.15s ease;
}

.composer-card:focus-within {
  border-color: #4a4a4a;
}

.composer-card textarea {
  width: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: #ececec;
  font-size: 14px;
  line-height: 1.5;
  resize: none;
  min-height: 44px;
  max-height: 200px;
  padding: 0 0.1rem;
  overflow-y: auto;
}

.composer-card textarea::placeholder {
  color: #666666;
}

.composer-card textarea:disabled {
  opacity: 0.5;
}

.composer-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem;
}

.composer-controls {
  display: flex;
  align-items: center;
  gap: 0.15rem;
  flex-wrap: wrap;
  min-width: 0;
}

.composer-actions {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  flex-shrink: 0;
}

.toolbar-icon-btn {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #7d7d7d;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.toolbar-icon-btn:hover {
  background: #262626;
  color: #ececec;
}

.send-btn,
.stop-btn {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  border: none;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.12s ease, opacity 0.12s ease;
}

.send-btn {
  background: #ececec;
  color: #141414;
}

.send-btn:hover:not(:disabled) {
  background: #ffffff;
}

.send-btn:disabled {
  background: #262626;
  color: #555555;
  cursor: not-allowed;
}

.stop-btn {
  background: #2a1d1d;
  color: #f87171;
  border: 1px solid #4c2323;
}

.stop-btn:hover {
  background: #3a2323;
}

@media (max-width: 800px) {
  .chat-header {
    padding: 0 0.6rem;
    padding-top: env(safe-area-inset-top, 0px);
    height: calc(46px + env(safe-area-inset-top, 0px));
  }

  .workspace-pill {
    max-width: 140px;
  }

  .pill-branch {
    display: none;
  }

  .draft-empty {
    padding: 6vh 0.5rem 1.5rem;
  }

  .messages-container {
    padding: 0.9rem 0.7rem 0.5rem;
  }

  .composer-wrapper {
    padding: 0.35rem 0.6rem calc(0.6rem + env(safe-area-inset-bottom, 0px));
  }

  .composer-card textarea {
    font-size: 16px; /* Prevent iOS auto-zoom */
  }

  .toolbar-icon-btn,
  .send-btn,
  .stop-btn {
    width: 32px;
    height: 32px;
  }
}
</style>
