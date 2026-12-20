<script setup lang="ts">
import { ref, computed, nextTick, watch } from 'vue';
import { marked } from 'marked';
import { useSessionStore } from '../stores/session';
import { isMobile } from '../lib/platform';
import ModePicker from './ModePicker.vue';
import ModelPicker from './ModelPicker.vue';
import CommandPalette from './CommandPalette.vue';
import type { SlashCommand } from '../lib/types';

const sessionStore = useSessionStore();
const inputText = ref('');
const messagesContainer = ref<HTMLElement | null>(null);
const commandPaletteRef = ref<InstanceType<typeof CommandPalette> | null>(null);

// On mobile (iOS/Android) the soft-keyboard's Return key should insert a
// newline like every other native chat app; submitting is the dedicated
// Send button. On desktop, Enter still submits and Shift+Enter newlines.
const submitOnEnter = !isMobile();

// Track expanded thought sections by message id
const expandedThoughts = ref<Set<string>>(new Set());

const messages = computed(() => sessionStore.messageList);
const isLoading = computed(() => sessionStore.isLoading);
const isReconnecting = computed(() => sessionStore.isReconnecting);
const currentSession = computed(() => sessionStore.currentSession);
const availableModes = computed(() => sessionStore.availableModes);
const currentModeId = computed(() => sessionStore.currentModeId);
const availableModels = computed(() => sessionStore.availableModels);
const currentModelId = computed(() => sessionStore.currentModelId);
const availableCommands = computed(() => sessionStore.availableCommands);
const workspaceName = computed(() => {
  const cwd = currentSession.value?.cwd || '';
  return cwd.split(/[\\/]/).filter(Boolean).pop() || '';
});

// Slash command state
const showCommandPalette = computed(() => {
  if (availableCommands.value.length === 0) return false;
  const text = inputText.value;
  // Show palette when input starts with "/" and cursor is after it
  if (!text.startsWith('/')) return false;
  // Don't show if there's a space (command already entered)
  const spaceIndex = text.indexOf(' ');
  return spaceIndex === -1;
});

const commandFilter = computed(() => {
  if (!inputText.value.startsWith('/')) return '';
  return inputText.value.slice(1); // Remove the leading "/"
});

// Auto-scroll to bottom when new messages arrive
watch(messages, async () => {
  await nextTick();
  if (messagesContainer.value) {
    messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight;
  }
}, { deep: true });

async function handleSend() {
  const text = inputText.value.trim();
  if (!text || isLoading.value) return;
  
  inputText.value = '';
  try {
    await sessionStore.sendPrompt(text);
  } catch (e) {
    console.error('Failed to send prompt:', e);
  }
}

function handleKeyDown(event: KeyboardEvent) {
  // Let CommandPalette handle navigation keys when visible
  if (showCommandPalette.value && commandPaletteRef.value) {
    if (['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) {
      commandPaletteRef.value.handleKeyDown(event);
      return;
    }
  }

  // Enter-to-send is desktop only. On mobile we let the textarea insert a
  // newline like every other native chat app and require an explicit tap
  // on the Send button.
  if (submitOnEnter && event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    handleSend();
  }
}

function handleCommandSelect(command: SlashCommand) {
  // Replace current input with the command
  if (command.hint) {
    inputText.value = `/${command.name} `;
  } else {
    inputText.value = `/${command.name} `;
  }
}

function handleCommandClose() {
  // Just dismiss, keep the text
}

function handleCancel() {
  sessionStore.cancelOperation();
}

async function handleModeChange(modeId: string) {
  try {
    await sessionStore.setMode(modeId);
  } catch (e) {
    console.error('Failed to change mode:', e);
  }
}

async function handleModelChange(modelId: string) {
  try {
    await sessionStore.setModel(modelId);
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

function renderMarkdown(content: string): string {
  return marked.parse(content, { async: false }) as string;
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
</script>

<template>
  <div class="chat-view">
    <header class="chat-header">
      <div class="chat-header-left">
        <h2>{{ currentSession?.title || 'New Agent' }}</h2>
        <span v-if="workspaceName" class="workspace-badge">{{ workspaceName }}</span>
      </div>
    </header>

    <div ref="messagesContainer" class="messages-container">
      <div class="messages-inner">
        <div
          v-if="messages.length === 0 && !isLoading"
          class="chat-empty"
        >
          <p class="chat-empty-title">{{ currentSession?.title || 'Agent ready' }}</p>
          <p class="chat-empty-sub">Ask anything about <code>{{ workspaceName || currentSession?.cwd }}</code></p>
        </div>

        <div
          v-for="message in messages"
          :key="message.id"
          :class="['message', `message-${message.role}`]"
        >
          <!-- Agent thinking section (collapsible, minimal Cursor style) -->
          <div v-if="message.thought && message.role === 'assistant'" class="thought-section">
            <button class="thought-toggle" @click="toggleThought(message.id)">
              <span class="thought-chevron">{{ isThoughtExpanded(message.id) ? '▾' : '▸' }}</span>
              <span class="thought-label">{{ isThoughtExpanded(message.id) ? 'Hide thought' : 'Thought' }}</span>
            </button>
            <div v-if="isThoughtExpanded(message.id)" class="thought-content">
              <div v-html="renderMarkdown(message.thought)" />
            </div>
          </div>

          <!-- Tool calls rendered as compact Cursor step chips -->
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

        <!-- Loading indicator -->
        <div v-if="isLoading" class="loading-indicator">
          <span class="spinner"></span>
          <span>Generating…</span>
        </div>
      </div>
    </div>

    <!-- Cursor floating bottom composer -->
    <div class="composer-wrapper">
      <CommandPalette
        ref="commandPaletteRef"
        :commands="availableCommands"
        :filter="commandFilter"
        :visible="showCommandPalette"
        @select="handleCommandSelect"
        @close="handleCommandClose"
      />
      <div class="composer-card">
        <textarea
          v-model="inputText"
          :placeholder="
            isReconnecting
              ? 'Reconnecting…'
              : (availableCommands.length > 0
                  ? 'Plan, search, build anything… (/ for commands)'
                  : 'Plan, search, build anything…')
          "
          :disabled="isLoading || isReconnecting"
          @keydown="handleKeyDown"
          rows="2"
        />
        <div class="composer-toolbar">
          <div class="composer-controls">
            <ModePicker
              v-if="availableModes.length > 0"
              :modes="availableModes"
              :current-mode-id="currentModeId"
              :disabled="isLoading"
              @change="handleModeChange"
            />
            <ModelPicker
              v-if="availableModels.length > 0"
              :models="availableModels"
              :current-model-id="currentModelId"
              :disabled="isLoading"
              @change="handleModelChange"
            />
          </div>
          <div class="composer-actions">
            <button
              v-if="isLoading"
              class="stop-btn"
              @click="handleCancel"
              title="Stop generating"
              aria-label="Stop generating"
            >
              <svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor" aria-hidden="true">
                <rect x="3" y="3" width="10" height="10" rx="2"/>
              </svg>
            </button>
            <button
              v-else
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
  padding: 0 1rem;
  border-bottom: 1px solid #222222;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  background: var(--bg-main);
}

.chat-header-left {
  display: flex;
  align-items: center;
  gap: 0.6rem;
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

.workspace-badge {
  flex-shrink: 0;
  padding: 0.12rem 0.45rem;
  border-radius: 5px;
  background: #1e1e1e;
  border: 1px solid #2b2b2b;
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: 11.5px;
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

.chat-empty {
  text-align: center;
  padding: 4rem 1rem 2rem;
  color: var(--text-muted);
}

.chat-empty-title {
  font-size: 1rem;
  font-weight: 500;
  color: var(--text-secondary);
  margin-bottom: 0.35rem;
}

.chat-empty-sub {
  font-size: 0.85rem;
}

.chat-empty-sub code {
  font-family: var(--font-mono);
  font-size: 0.82rem;
  padding: 0.1rem 0.35rem;
  border-radius: 4px;
  background: #1e1e1e;
  border: 1px solid #2a2a2a;
  color: #cbd5e1;
}

.message {
  line-height: 1.6;
}

.message-user {
  background: #1d1d1d;
  border: 1px solid #2b2b2b;
  border-radius: 10px;
  padding: 0.7rem 0.95rem;
  margin: 0 0 1.25rem 0;
  color: #f3f3f3;
  font-size: 0.925rem;
}

.message-assistant {
  background: transparent;
  padding: 0.15rem 0.2rem;
  margin: 0 0 1.5rem 0;
  color: #e4e4e4;
  font-size: 0.925rem;
}

.message-system {
  font-size: 0.8rem;
  color: var(--text-muted);
  text-align: center;
  margin: 0.75rem 0;
}

/* Tool calls rendered as compact step chips */
.tool-calls-section {
  margin: 0.35rem 0 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.tool-call-inline {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.35rem 0.65rem;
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
  font-size: 11px;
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
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: right;
}

/* Thought section */
.thought-section {
  margin-bottom: 0.5rem;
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
  transition: color 0.12s ease, background 0.12s ease;
}

.thought-toggle:hover {
  color: #b0b0b0;
  background: #1d1d1d;
}

.thought-chevron {
  font-size: 10px;
}

.thought-label {
  font-weight: 500;
}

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

.thought-content :deep(p) {
  margin: 0 0 0.4rem 0;
}

.thought-content :deep(p:last-child) {
  margin-bottom: 0;
}

.thought-content :deep(code) {
  background: #222;
  padding: 0.1em 0.3em;
  border-radius: 3px;
  font-family: var(--font-mono);
  font-size: 0.85em;
}

/* Markdown styling */
.message-content {
  overflow-wrap: break-word;
  word-wrap: break-word;
}

.message-content :deep(p) {
  margin: 0.45rem 0;
}

.message-content :deep(p:first-child) {
  margin-top: 0;
}

.message-content :deep(p:last-child) {
  margin-bottom: 0;
}

.message-content :deep(h1),
.message-content :deep(h2),
.message-content :deep(h3) {
  color: #f3f3f3;
  font-weight: 600;
  letter-spacing: -0.015em;
  margin: 0.9rem 0 0.4rem;
}

.message-content :deep(h1) { font-size: 1.2rem; }
.message-content :deep(h2) { font-size: 1.05rem; }
.message-content :deep(h3) { font-size: 0.95rem; }

.message-content :deep(a) {
  color: #8ab4f8;
  text-decoration: none;
}

.message-content :deep(a:hover) {
  text-decoration: underline;
}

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

.message-content :deep(li) {
  margin: 0.2rem 0;
}

.message-content :deep(code) {
  font-family: var(--font-mono);
  background: #222222;
  border: 1px solid #2d2d2d;
  color: #e2e8f0;
  padding: 0.1em 0.35em;
  border-radius: 4px;
  font-size: 0.85em;
}

.message-content :deep(pre) {
  background: #101010;
  border: 1px solid #262626;
  color: var(--text-code);
  padding: 0.85rem 1rem;
  border-radius: 8px;
  overflow-x: auto;
  margin: 0.65rem 0;
  font-size: 0.84rem;
  line-height: 1.5;
}

.message-content :deep(pre code) {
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

/* Cursor floating composer */
.composer-wrapper {
  position: relative;
  width: 100%;
  max-width: 780px;
  margin: 0 auto;
  padding: 0.4rem 1rem calc(0.85rem + env(safe-area-inset-bottom, 0px));
}

.composer-card {
  background: #1c1c1c;
  border: 1px solid #2e2e2e;
  border-radius: 12px;
  padding: 0.65rem 0.75rem 0.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.35);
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
  padding: 0;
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
  gap: 0.5rem;
}

.composer-controls {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  flex-wrap: wrap;
  min-width: 0;
}

.composer-actions {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-shrink: 0;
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
    padding-left: 3.35rem;
    padding-right: 0.75rem;
  }

  .messages-container {
    padding: 0.9rem 0.75rem 0.5rem;
  }

  .composer-wrapper {
    padding: 0.35rem 0.65rem calc(0.6rem + env(safe-area-inset-bottom, 0px));
  }

  .composer-card textarea {
    font-size: 16px; /* Prevent iOS auto-zoom */
  }

  .send-btn,
  .stop-btn {
    width: 34px;
    height: 34px;
  }
}
</style>
