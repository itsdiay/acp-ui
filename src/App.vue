<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { canPickFolder, loadKvStore, type KVStore } from './lib/host';
import { useConfigStore } from './stores/config';
import { useSessionStore } from './stores/session';
import { initTelemetry } from './lib/telemetry';
import SessionList from './components/SessionList.vue';
import ChatView from './components/ChatView.vue';
import PermissionDialog from './components/PermissionDialog.vue';
import SettingsView from './components/SettingsView.vue';
import AuthMethodDialog from './components/AuthMethodDialog.vue';
import TrafficMonitor from './components/TrafficMonitor.vue';
import type { SavedSession } from './lib/types';
import type { HostProject, HostFolder } from './components/WorkspacePicker.vue';

const configStore = useConfigStore();
const sessionStore = useSessionStore();

const selectedAgent = ref('');
const selectedCwd = ref('');
const sessionSearch = ref('');
const chatViewRef = ref<InstanceType<typeof ChatView> | null>(null);
const folderPickerAvailable = canPickFolder();

const hostProjects = ref<{
  projects: HostProject[];
  folders: HostFolder[];
}>({ projects: [], folders: [] });

const showSidebar = ref(true);
const showSettings = ref(false);
const showTrafficMonitor = ref(false);

const isNarrowLayout = ref(false);
let narrowMql: MediaQueryList | null = null;
function syncNarrowLayout() {
  if (narrowMql) isNarrowLayout.value = narrowMql.matches;
}

let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    void sessionStore.tryReconnect();
  }, 250);
}
function handleVisibilityChange() {
  if (typeof document !== 'undefined' && !document.hidden) scheduleReconnect();
}
function handleOnline() {
  scheduleReconnect();
}

let prefsStore: KVStore | null = null;

const isConnected = computed(() => sessionStore.isConnected);
const isConnecting = computed(() => sessionStore.isConnecting);
const isReconnecting = computed(() => sessionStore.isReconnecting);
const error = computed(() => sessionStore.error || configStore.error);

const reconnectingAgentName = computed(
  () => sessionStore.currentSession?.agentName ?? 'agent'
);

const canManuallyReconnect = computed(
  () =>
    !isConnected.value &&
    !isReconnecting.value &&
    !isConnecting.value &&
    !!sessionStore.currentSession?.supportsLoadSession
);

const pendingPermission = computed(() => sessionStore.pendingPermission);
const pendingAuthMethods = computed(() => sessionStore.pendingAuthMethods);
const pendingAuthAgentName = computed(() => sessionStore.pendingAuthAgentName);

function handleGlobalKeyDown(event: KeyboardEvent) {
  const mod = event.metaKey || event.ctrlKey;
  if (mod && event.key.toLowerCase() === 'b') {
    event.preventDefault();
    toggleSidebar();
  } else if (mod && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    void handleNewChat();
  }
}

async function loadHostProjects() {
  try {
    const res = await fetch('/api/projects', { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as {
      projects?: HostProject[];
      folders?: HostFolder[];
    };
    hostProjects.value = {
      projects: Array.isArray(data.projects) ? data.projects : [],
      folders: Array.isArray(data.folders) ? data.folders : [],
    };
    if (!selectedCwd.value) {
      const first =
        hostProjects.value.projects[0]?.path ||
        hostProjects.value.folders[0]?.path ||
        '';
      if (first) {
        selectedCwd.value = first;
        if (prefsStore) {
          await prefsStore.set('lastCwd', first);
          await prefsStore.save();
        }
      }
    }
  } catch (e) {
    console.warn('Failed to load host projects:', e);
  }
}

onMounted(async () => {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    narrowMql = window.matchMedia('(max-width: 800px)');
    syncNarrowLayout();
    narrowMql.addEventListener('change', syncNarrowLayout);
    if (isNarrowLayout.value) showSidebar.value = false;
  }

  prefsStore = await loadKvStore('preferences.json');

  const telemetryEnabled = (await prefsStore.get<boolean>('telemetryEnabled')) ?? true;
  await initTelemetry(telemetryEnabled);

  await configStore.loadConfig();
  await configStore.setupHotReload();
  await sessionStore.initStore();

  if (configStore.agentNames.length > 0 && !selectedAgent.value) {
    selectedAgent.value = configStore.agentNames[0];
  }

  const savedCwd = await prefsStore.get<string>('lastCwd');
  if (savedCwd) {
    selectedCwd.value = savedCwd;
  }

  await sessionStore.loadHostModels();
  if (!folderPickerAvailable) {
    await loadHostProjects();
  }
  if (selectedAgent.value) {
    void sessionStore.syncHostSessions(selectedAgent.value);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', scheduleReconnect);
    window.addEventListener('online', handleOnline);
    window.addEventListener('keydown', handleGlobalKeyDown);
  }
});

onBeforeUnmount(() => {
  if (narrowMql) narrowMql.removeEventListener('change', syncNarrowLayout);
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('pageshow', scheduleReconnect);
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('keydown', handleGlobalKeyDown);
  }
});

async function handleUpdateCwd(path: string) {
  selectedCwd.value = path;
  if (prefsStore) {
    await prefsStore.set('lastCwd', path);
    await prefsStore.save();
  }
}

async function handleNewChat() {
  await sessionStore.startNewDraft();
  if (isNarrowLayout.value) showSidebar.value = false;
  chatViewRef.value?.focusComposer();
}

async function handleResumeSession(session: SavedSession) {
  selectedAgent.value = session.agentName;
  if (session.cwd) {
    selectedCwd.value = session.cwd;
  }
  if (isNarrowLayout.value) showSidebar.value = false;
  try {
    await sessionStore.resumeSession(session);
  } catch (e) {
    console.error('Failed to resume session:', e);
  }
}

async function handleDeleteSession(sessionId: string) {
  await sessionStore.deleteSession(sessionId);
}

async function handleSyncSessions() {
  if (selectedAgent.value) {
    await sessionStore.syncHostSessions(selectedAgent.value);
  }
}

async function handleDisconnect() {
  await sessionStore.disconnect();
}

async function handleManualReconnect() {
  await sessionStore.tryReconnect();
}

function handlePermissionSelect(optionId: string) {
  sessionStore.resolvePermission(optionId);
}

function handlePermissionCancel() {
  sessionStore.cancelPermission();
}

function handleAuthMethodSelect(methodId: string) {
  sessionStore.selectAuthMethod(methodId);
}

function handleAuthMethodCancel() {
  sessionStore.cancelAuthSelection();
}

function toggleSidebar() {
  showSidebar.value = !showSidebar.value;
}

function handleBackdropClick() {
  showSidebar.value = false;
}

function clearError() {
  sessionStore.clearError();
  configStore.clearError();
}

function handleConfigUpdated(newConfig: import('./lib/types').AgentsConfig) {
  configStore.updateFromEvent(newConfig);
  if (!selectedAgent.value && configStore.agentNames.length > 0) {
    selectedAgent.value = configStore.agentNames[0];
  }
}
</script>

<template>
  <div class="app-container">
    <!-- Cursor-style Left Sidebar -->
    <aside
      v-show="showSidebar"
      class="sidebar"
      :class="{ 'is-drawer': isNarrowLayout }"
    >
      <div class="sidebar-header">
        <div class="brand">
          <svg class="brand-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 3.5 19.5 7.8v8.4L12 20.5 4.5 16.2V7.8L12 3.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
            <path d="M12 3.5 19.5 7.8 12 12.1 4.5 7.8 12 3.5Z" fill="currentColor" fill-opacity="0.18"/>
            <path d="M12 12.1v8.4M12 12.1l7.5-4.3" stroke="currentColor" stroke-width="1.4"/>
          </svg>
          <h1>Agents</h1>
        </div>
        <button
          class="icon-btn"
          @click="toggleSidebar"
          title="Collapse sidebar (⌘B)"
          aria-label="Collapse sidebar"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2"/>
            <line x1="9" y1="3" x2="9" y2="21"/>
          </svg>
        </button>
      </div>

      <div class="sidebar-top-controls">
        <button class="new-chat-btn" @click="handleNewChat">
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <line x1="8" y1="2.5" x2="8" y2="13.5"/>
            <line x1="2.5" y1="8" x2="13.5" y2="8"/>
          </svg>
          <span>New Chat</span>
          <kbd class="kbd-hint">⌘K</kbd>
        </button>

        <div class="sidebar-search">
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5"/>
            <line x1="10.4" y1="10.4" x2="14" y2="14"/>
          </svg>
          <input
            v-model="sessionSearch"
            type="text"
            placeholder="Search chats…"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
          />
          <button
            v-if="sessionSearch"
            class="search-clear"
            @click="sessionSearch = ''"
            aria-label="Clear search"
          >×</button>
        </div>
      </div>

      <div class="sidebar-content">
        <SessionList
          :search="sessionSearch"
          @resume="handleResumeSession"
          @delete="handleDeleteSession"
          @sync="handleSyncSessions"
        />
      </div>

      <!-- Sidebar Footer -->
      <div class="sidebar-footer">
        <div class="host-status" :title="isConnected ? 'Connected to dev-agents' : 'Ready to connect'">
          <span :class="['status-dot', { online: isConnected, busy: isConnecting }]" aria-hidden="true"></span>
          <span class="host-label">dev-agents</span>
          <button
            v-if="isConnected"
            class="disconnect-mini"
            @click="handleDisconnect"
            title="Disconnect session"
            aria-label="Disconnect session"
          >×</button>
        </div>
        <div class="footer-actions">
          <button
            class="icon-btn"
            :class="{ active: showTrafficMonitor }"
            @click="showTrafficMonitor = !showTrafficMonitor"
            title="ACP Traffic Monitor"
            aria-label="ACP Traffic Monitor"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
            </svg>
          </button>
          <button
            class="icon-btn"
            @click="showSettings = true"
            title="Settings"
            aria-label="Settings"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3"/>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>
            </svg>
          </button>
        </div>
      </div>
    </aside>

    <!-- Mobile Drawer Backdrop -->
    <div
      v-show="isNarrowLayout && showSidebar"
      class="drawer-backdrop"
      @click="handleBackdropClick"
    />

    <!-- Main Area: ALWAYS shows ChatView (Cursor draft or active chat) -->
    <div class="main-area">
      <main class="main-content">
        <div v-if="isReconnecting" class="reconnect-banner">
          <span class="reconnect-spinner" aria-hidden="true"></span>
          <span class="reconnect-text">
            Reconnecting to <strong>{{ reconnectingAgentName }}</strong>…
          </span>
        </div>

        <div v-else-if="error" class="error-banner">
          <span class="error-icon">⚠</span>
          <span class="error-text">{{ error }}</span>
          <button
            v-if="canManuallyReconnect"
            class="error-action"
            @click="handleManualReconnect"
          >Reconnect</button>
          <button class="error-close" @click="clearError" title="Dismiss">×</button>
        </div>

        <ChatView
          ref="chatViewRef"
          :selected-agent="selectedAgent"
          :selected-cwd="selectedCwd"
          :host-projects="hostProjects"
          :is-narrow-layout="isNarrowLayout"
          :show-sidebar="showSidebar"
          @update:cwd="handleUpdateCwd"
          @open-sidebar="toggleSidebar"
          @new-chat="handleNewChat"
          @open-settings="showSettings = true"
          @toggle-traffic="showTrafficMonitor = !showTrafficMonitor"
        />
      </main>

      <div v-if="showTrafficMonitor" class="traffic-panel">
        <TrafficMonitor @close="showTrafficMonitor = false" />
      </div>
    </div>

    <PermissionDialog
      v-if="pendingPermission"
      :request="pendingPermission"
      @select="handlePermissionSelect"
      @cancel="handlePermissionCancel"
    />

    <AuthMethodDialog
      v-if="pendingAuthMethods.length > 0"
      :agent-name="pendingAuthAgentName"
      :auth-methods="pendingAuthMethods"
      @select="handleAuthMethodSelect"
      @cancel="handleAuthMethodCancel"
    />

    <SettingsView
      v-if="showSettings"
      @close="showSettings = false"
      @config-updated="handleConfigUpdated"
    />
  </div>
</template>

<style scoped>
.app-container {
  display: flex;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background: var(--bg-main);
}

.sidebar {
  width: 260px;
  min-width: 260px;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
}

.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0.65rem 0 0.9rem;
  height: 46px;
  min-height: 46px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.48rem;
  color: var(--text-primary);
}

.brand-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.sidebar-header h1 {
  font-size: 0.875rem;
  font-weight: 600;
  letter-spacing: -0.015em;
  margin: 0;
}

.sidebar-top-controls {
  padding: 0.15rem 0.65rem 0.55rem;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  border-bottom: 1px solid var(--border-subtle);
}

.new-chat-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.46rem 0.65rem;
  border: 1px solid #303030;
  border-radius: 7px;
  background: #222222;
  color: #ececec;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.new-chat-btn:hover {
  background: #2a2a2a;
  border-color: #3d3d3d;
}

.kbd-hint {
  margin-left: auto;
  font-family: var(--font-sans);
  font-size: 10.5px;
  color: #6e6e6e;
  background: #1a1a1a;
  border: 1px solid #2c2c2c;
  border-radius: 4px;
  padding: 0.05rem 0.32rem;
}

.sidebar-search {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.35rem 0.55rem;
  border: 1px solid #242424;
  border-radius: 6px;
  background: #141414;
  color: #666;
  transition: border-color 0.12s ease;
}

.sidebar-search:focus-within {
  border-color: #3c3c3c;
  color: #999;
}

.sidebar-search input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: #ececec;
  font-size: 12.5px;
}

.sidebar-search input::placeholder {
  color: #5e5e5e;
}

.search-clear {
  border: none;
  background: transparent;
  color: #666;
  cursor: pointer;
  font-size: 1rem;
  line-height: 1;
  padding: 0 0.15rem;
}

.search-clear:hover {
  color: #ececec;
}

.sidebar-content {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}

.sidebar-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.45rem 0.6rem;
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-sidebar);
}

.host-status {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 12px;
  color: #888;
  min-width: 0;
  padding-left: 0.25rem;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #4b4b4b;
  flex-shrink: 0;
}

.status-dot.online {
  background: #34d399;
}

.status-dot.busy {
  background: #f59e0b;
}

.host-label {
  font-family: var(--font-mono);
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.disconnect-mini {
  border: none;
  background: transparent;
  color: #666;
  cursor: pointer;
  font-size: 0.95rem;
  line-height: 1;
  padding: 0 0.25rem;
  border-radius: 4px;
}

.disconnect-mini:hover {
  color: #f87171;
  background: rgba(248, 113, 113, 0.12);
}

.footer-actions {
  display: flex;
  align-items: center;
  gap: 0.1rem;
}

.icon-btn {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  color: var(--text-muted);
  transition: background 0.12s ease, color 0.12s ease;
}

.icon-btn svg {
  width: 15px;
  height: 15px;
}

.icon-btn:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.icon-btn.active {
  color: var(--text-accent);
  background: var(--bg-active);
}

.main-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-width: 0;
}

.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-main);
}

.traffic-panel {
  flex-shrink: 0;
  border-top: 1px solid var(--border-color);
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.55rem 1rem;
  background: #261416;
  color: #fca5a5;
  border-bottom: 1px solid #4c1d24;
  font-size: 0.82rem;
}

.error-icon {
  flex-shrink: 0;
}

.error-text {
  flex: 1;
}

.error-close {
  flex-shrink: 0;
  padding: 0.15rem 0.45rem;
  border: none;
  background: transparent;
  color: #f87171;
  font-size: 1.1rem;
  line-height: 1;
  cursor: pointer;
  border-radius: 4px;
}

.error-close:hover {
  background: rgba(248, 113, 113, 0.12);
}

.error-action {
  flex-shrink: 0;
  padding: 0.22rem 0.55rem;
  margin-right: 0.25rem;
  border: 1px solid #f87171;
  border-radius: 5px;
  background: transparent;
  color: #f87171;
  font-size: 0.78rem;
  font-weight: 500;
  cursor: pointer;
}

.reconnect-banner {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.55rem 1rem;
  background: #17202e;
  color: #93c5fd;
  border-bottom: 1px solid #24344d;
  font-size: 0.82rem;
}

.reconnect-text {
  flex: 1;
}

.reconnect-spinner {
  flex-shrink: 0;
  width: 13px;
  height: 13px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: reconnect-spin 0.9s linear infinite;
}

@keyframes reconnect-spin {
  to { transform: rotate(360deg); }
}

.drawer-backdrop {
  display: none;
}

@media (max-width: 800px) {
  .app-container {
    overflow-x: hidden;
  }

  .kbd-hint {
    display: none;
  }

  .sidebar-search input {
    font-size: 16px;
  }

  .sidebar.is-drawer {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: 84vw;
    max-width: 310px;
    z-index: 100;
    box-shadow: 4px 0 28px rgba(0, 0, 0, 0.6);
    padding-top: env(safe-area-inset-top, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }

  .drawer-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.62);
    backdrop-filter: blur(2px);
    z-index: 90;
  }

  .icon-btn {
    width: 34px;
    height: 34px;
  }
}
</style>
