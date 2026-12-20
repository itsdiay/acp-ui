<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { canPickFolder, pickFolder, loadKvStore, type KVStore } from './lib/host';
import { useConfigStore } from './stores/config';
import { useSessionStore } from './stores/session';
import { initTelemetry } from './lib/telemetry';
import AgentSelector from './components/AgentSelector.vue';
import SessionList from './components/SessionList.vue';
import ChatView from './components/ChatView.vue';
import PermissionDialog from './components/PermissionDialog.vue';
import SettingsView from './components/SettingsView.vue';
import AuthMethodDialog from './components/AuthMethodDialog.vue';
import TrafficMonitor from './components/TrafficMonitor.vue';
import StartupProgress from './components/StartupProgress.vue';
import type { SavedSession } from './lib/types';

const configStore = useConfigStore();
const sessionStore = useSessionStore();

const selectedAgent = ref('');
const selectedCwd = ref('');
const useCustomCwd = ref(false);
const hostProjects = ref<{
  projects: Array<{ id: string; name: string; path: string; folders: string[] }>;
  folders: Array<{ name: string; path: string; branch: string | null }>;
}>({ projects: [], folders: [] });
const hasHostProjects = computed(
  () => hostProjects.value.projects.length > 0 || hostProjects.value.folders.length > 0
);
const quickStartRepos = computed(() => {
  const seen = new Set<string>();
  const out: Array<{ name: string; path: string; branch: string | null }> = [];
  for (const p of hostProjects.value.projects) {
    if (seen.has(p.path)) continue;
    seen.add(p.path);
    const match = hostProjects.value.folders.find((f) => f.path === p.path);
    out.push({ name: p.name, path: p.path, branch: match?.branch ?? null });
  }
  for (const f of hostProjects.value.folders) {
    if (out.length >= 6) break;
    if (seen.has(f.path) || f.name === 'Code (all repos)') continue;
    seen.add(f.path);
    out.push({ name: f.name, path: f.path, branch: f.branch });
  }
  return out.slice(0, 6);
});
const knownProjectPaths = computed(() => {
  const s = new Set<string>();
  for (const p of hostProjects.value.projects) s.add(p.path);
  for (const f of hostProjects.value.folders) s.add(f.path);
  return s;
});
// On mobile / web there is no native folder picker (and the cwd refers to
// a path on the *agent's* machine, not the local device), so we expose a
// free-text field instead of the picker button.
const folderPickerAvailable = canPickFolder();
const showSidebar = ref(true);
const showSettings = ref(false);
const showTrafficMonitor = ref(false);
const showStartupDetails = ref(false);

// Reactive flag tracking whether the viewport is narrow enough to show the
// sidebar as a slide-in drawer (mobile / very narrow desktop windows). Used
// by the template to decide when the backdrop is interactive and by
// onMounted to default the drawer closed.
const isNarrowLayout = ref(false);
let narrowMql: MediaQueryList | null = null;
function syncNarrowLayout() {
  if (narrowMql) isNarrowLayout.value = narrowMql.matches;
}

// Foreground-reconnect plumbing. Mobile OSes freeze the WebView when the
// app is backgrounded and routers may drop the idle TCP connection while
// we're away. When the user returns we ask the session store to silently
// reattach to the last session if we have one.
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleReconnect() {
  // Coalesce rapid visibility/online flips into a single attempt.
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    // Skip if the browser still thinks we're offline; we'll be re-triggered
    // by the `online` event when connectivity returns.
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

// Preferences store for persisting user selections
let prefsStore: KVStore | null = null;

const isConnected = computed(() => sessionStore.isConnected);
const isLoading = computed(() => sessionStore.isLoading);
const isConnecting = computed(() => sessionStore.isConnecting);
const isReconnecting = computed(() => sessionStore.isReconnecting);
const error = computed(() => sessionStore.error || configStore.error);
const hasAgents = computed(() => configStore.hasAgents);

// Name of the agent the reconnect banner refers to. Falls back to the
// generic "agent" if the saved session has no name (shouldn't happen).
const reconnectingAgentName = computed(
  () => sessionStore.currentSession?.agentName ?? 'agent'
);

// True when there is a saved session we *could* reconnect to but the
// transport is currently down. Surfaces a manual "Reconnect" affordance on
// the error banner so users don't have to background+foreground the app to
// trigger the auto path.
const canManuallyReconnect = computed(
  () =>
    !isConnected.value &&
    !isReconnecting.value &&
    !isConnecting.value &&
    !!sessionStore.currentSession?.supportsLoadSession
);

async function handleManualReconnect() {
  await sessionStore.tryReconnect();
}

// Watch for permission requests from session store
const pendingPermission = computed(() => sessionStore.pendingPermission);

// Watch for auth method selection requests
const pendingAuthMethods = computed(() => sessionStore.pendingAuthMethods);
const pendingAuthAgentName = computed(() => sessionStore.pendingAuthAgentName);

onMounted(async () => {
  // Track viewport width so the sidebar can default-collapse into a drawer
  // on phones / narrow windows. We watch a MediaQueryList rather than
  // resize for correctness across orientation changes on iOS.
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    narrowMql = window.matchMedia('(max-width: 800px)');
    syncNarrowLayout();
    narrowMql.addEventListener('change', syncNarrowLayout);
    if (isNarrowLayout.value) showSidebar.value = false;
  }

  // Load persisted preferences first
  prefsStore = await loadKvStore('preferences.json');
  
  // Initialize telemetry (check user preference)
  const telemetryEnabled = await prefsStore.get<boolean>('telemetryEnabled') ?? true;
  await initTelemetry(telemetryEnabled);
  
  // Initialize stores
  await configStore.loadConfig();
  await configStore.setupHotReload();
  await sessionStore.initStore();
  
  const savedCwd = await prefsStore.get<string>('lastCwd');
  if (savedCwd) {
    selectedCwd.value = savedCwd;
  }

  if (!folderPickerAvailable) {
    await loadHostProjects();
  }
  if (selectedAgent.value) {
    void sessionStore.syncHostSessions(selectedAgent.value);
  }

  // Hook foreground-reconnect listeners. `pageshow` fires both on initial
  // navigation and when iOS restores a frozen WebView from the back/forward
  // cache, so it complements `visibilitychange` on Safari/iOS.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', scheduleReconnect);
    window.addEventListener('online', handleOnline);
  }
});

async function loadHostProjects() {
  try {
    const res = await fetch('/api/projects', { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as {
      projects?: Array<{ id: string; name: string; path: string; folders: string[] }>;
      folders?: Array<{ name: string; path: string; branch: string | null }>;
    };
    hostProjects.value = {
      projects: Array.isArray(data.projects) ? data.projects : [],
      folders: Array.isArray(data.folders) ? data.folders : [],
    };
    if (!selectedCwd.value && hasHostProjects.value) {
      const first =
        hostProjects.value.projects[0]?.path || hostProjects.value.folders[0]?.path || '';
      if (first) {
        selectedCwd.value = first;
        if (prefsStore) {
          await prefsStore.set('lastCwd', first);
          await prefsStore.save();
        }
      }
    } else if (
      selectedCwd.value &&
      hasHostProjects.value &&
      !knownProjectPaths.value.has(selectedCwd.value)
    ) {
      useCustomCwd.value = true;
    }
  } catch (e) {
    console.warn('Failed to load host projects:', e);
  }
}

async function handleCwdSelect(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  if (value === '__custom__') {
    useCustomCwd.value = true;
    return;
  }
  useCustomCwd.value = false;
  selectedCwd.value = value;
  if (prefsStore) {
    await prefsStore.set('lastCwd', value);
    await prefsStore.save();
  }
}

async function handleSyncSessions() {
  if (selectedAgent.value) {
    await sessionStore.syncHostSessions(selectedAgent.value);
  }
}

async function handleAgentSelect(agentName: string) {
  const changed = selectedAgent.value !== agentName;
  selectedAgent.value = agentName;
  if (changed && agentName) {
    void sessionStore.syncHostSessions(agentName);
  }
}

async function handleSelectFolder() {
  const folder = await pickFolder('Select Working Directory');
  if (folder) {
    selectedCwd.value = folder;
    // Persist the selection
    if (prefsStore) {
      await prefsStore.set('lastCwd', folder);
      await prefsStore.save();
    }
  }
}

/** Persist a typed cwd as the user edits it (mobile / web field). */
async function handleCwdInput(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  selectedCwd.value = value;
  if (prefsStore) {
    await prefsStore.set('lastCwd', value);
    await prefsStore.save();
  }
}

async function handleQuickStart(path: string) {
  useCustomCwd.value = false;
  selectedCwd.value = path;
  if (prefsStore) {
    await prefsStore.set('lastCwd', path);
    await prefsStore.save();
  }
  await handleNewSession();
}

async function handleNewSession() {
  if (!selectedAgent.value) return;

  // ACP requires an absolute working directory; passing '.' is rejected by
  // most agents. On desktop the folder picker always returns an absolute
  // path, but on mobile the user types it, so validate up-front and surface
  // a helpful error rather than letting the agent reject `session/new`.
  const cwd = selectedCwd.value.trim();
  if (!cwd) {
    sessionStore.error = 'Please enter a working directory (absolute path on the agent\u2019s machine).';
    return;
  }
  const isAbsolute = cwd.startsWith('/') || /^[A-Za-z]:[\\/]/.test(cwd);
  if (!isAbsolute) {
    sessionStore.error = `Working directory must be an absolute path (got: ${cwd}).`;
    return;
  }

  try {
    await sessionStore.createSession(selectedAgent.value, cwd);
  } catch (e) {
    console.error('Failed to create session:', e);
  }
}

async function handleResumeSession(session: SavedSession) {
  selectedAgent.value = session.agentName;
  try {
    await sessionStore.resumeSession(session);
  } catch (e) {
    console.error('Failed to resume session:', e);
  }
}

async function handleDeleteSession(sessionId: string) {
  await sessionStore.deleteSession(sessionId);
}

async function handleDisconnect() {
  await sessionStore.disconnect();
}

async function handleCancelConnection() {
  await sessionStore.cancelConnection();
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

/** Close the drawer when the user taps the backdrop on a narrow viewport. */
function handleBackdropClick() {
  if (isNarrowLayout.value) showSidebar.value = false;
}

onBeforeUnmount(() => {
  if (narrowMql) {
    narrowMql.removeEventListener('change', syncNarrowLayout);
    narrowMql = null;
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('pageshow', scheduleReconnect);
    window.removeEventListener('online', handleOnline);
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
});

function clearError() {
  sessionStore.clearError();
  configStore.clearError();
}
</script>

<template>
  <div class="app-container" :class="{ 'narrow-layout': isNarrowLayout }">
    <!-- Sidebar (slides in as a drawer on narrow viewports) -->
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
        <div class="header-actions">
          <button
            class="icon-btn"
            :class="{ active: showTrafficMonitor }"
            @click="showTrafficMonitor = !showTrafficMonitor"
            title="ACP Traffic Monitor"
            aria-label="ACP Traffic Monitor"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
            </svg>
          </button>
          <button
            class="icon-btn"
            @click="showSettings = true"
            title="Settings"
            aria-label="Settings"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3"/>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>
            </svg>
          </button>
          <button
            class="icon-btn"
            @click="toggleSidebar"
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2"/>
              <line x1="9" y1="3" x2="9" y2="21"/>
            </svg>
          </button>
        </div>
      </div>
      
      <div class="sidebar-content">
        <!-- Agent Selection -->
        <div class="section">
          <AgentSelector 
            v-model:selected="selectedAgent"
            @select="handleAgentSelect"
          />
          
          <!-- Working Directory Picker -->
          <div class="cwd-picker">
            <label>Workspace</label>
            <!-- Desktop: read-only display + folder picker. -->
            <div v-if="folderPickerAvailable" class="cwd-row">
              <span class="cwd-path" :title="selectedCwd || 'Current directory'">
                {{ selectedCwd ? selectedCwd.split(/[\\/]/).pop() : '.' }}
              </span>
              <button 
                class="cwd-btn" 
                @click="handleSelectFolder"
                title="Select folder"
                :disabled="isConnecting || isConnected"
              >
                📁
              </button>
            </div>
            <!-- Mobile / web: host project/folder dropdown with custom path fallback. -->
            <template v-else>
              <select
                v-if="hasHostProjects"
                class="cwd-select"
                :value="useCustomCwd ? '__custom__' : selectedCwd"
                @change="handleCwdSelect"
                :disabled="isConnecting || isConnected"
              >
                <optgroup v-if="hostProjects.projects.length > 0" label="Projects">
                  <option
                    v-for="proj in hostProjects.projects"
                    :key="proj.id"
                    :value="proj.path"
                  >
                    {{ proj.name }}
                  </option>
                </optgroup>
                <optgroup v-if="hostProjects.folders.length > 0" label="Code Folders">
                  <option
                    v-for="folder in hostProjects.folders"
                    :key="folder.path"
                    :value="folder.path"
                  >
                    {{ folder.branch ? `${folder.name} (${folder.branch})` : folder.name }}
                  </option>
                </optgroup>
                <option value="__custom__">Custom path…</option>
              </select>
              <input
                v-if="!hasHostProjects || useCustomCwd"
                class="cwd-input"
                type="text"
                :value="selectedCwd"
                @input="handleCwdInput"
                :disabled="isConnecting || isConnected"
                placeholder="/absolute/path/on/agent"
                autocapitalize="none"
                autocorrect="off"
                spellcheck="false"
              />
            </template>
          </div>
          
          <button 
            v-if="hasAgents && !isConnected && !isConnecting"
            class="new-session-btn"
            :disabled="!selectedAgent || isLoading"
            @click="handleNewSession"
          >
            {{ isLoading ? 'Starting…' : '+ New Agent' }}
          </button>
          
          <!-- Startup Progress -->
          <StartupProgress 
            v-if="isConnecting"
            :agent-name="selectedAgent"
            :phase="sessionStore.startupPhase"
            :logs="sessionStore.startupLogs"
            :elapsed-seconds="sessionStore.startupElapsed"
            :show-details="showStartupDetails"
            @cancel="handleCancelConnection"
            @toggle-details="showStartupDetails = !showStartupDetails"
          />
          
          <button 
            v-if="isConnected"
            class="disconnect-btn"
            @click="handleDisconnect"
          >
            Disconnect
          </button>
        </div>
        
        <!-- Session List -->
        <div class="section">
          <SessionList 
            @resume="handleResumeSession"
            @delete="handleDeleteSession"
            @sync="handleSyncSessions"
          />
        </div>
      </div>
    </aside>
    
    <!-- Backdrop behind the drawer on narrow viewports. Only intercepts
         taps when the layout is narrow; on desktop it's display:none. -->
    <div
      v-show="isNarrowLayout && showSidebar"
      class="drawer-backdrop"
      @click="handleBackdropClick"
    />

    <!-- Mobile hamburger to open the drawer when collapsed. The desktop
         chevron toggle (`.sidebar-toggle-collapsed`) is hidden on narrow
         viewports via CSS so we don't show two affordances. -->
    <button
      v-show="isNarrowLayout && !showSidebar"
      class="mobile-hamburger"
      @click="showSidebar = true"
      aria-label="Open menu"
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <line x1="4" y1="7" x2="20" y2="7"/>
        <line x1="4" y1="12" x2="20" y2="12"/>
        <line x1="4" y1="17" x2="20" y2="17"/>
      </svg>
    </button>

    <!-- Collapsed sidebar toggle -->
    <button
      v-if="!showSidebar"
      class="sidebar-toggle-collapsed"
      @click="toggleSidebar"
      title="Open sidebar"
      aria-label="Open sidebar"
    >
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="2"/>
        <line x1="9" y1="3" x2="9" y2="21"/>
      </svg>
    </button>
    
    <!-- Main Content Area -->
    <div class="main-area">
      <main class="main-content">
        <!-- Reconnect banner takes priority over the error banner: while a
             reconnect is in progress we don't want a contradictory red
             "Connection lost" pill. -->
        <div v-if="isReconnecting" class="reconnect-banner">
          <span class="reconnect-spinner" aria-hidden="true"></span>
          <span class="reconnect-text">
            Reconnecting to <strong>{{ reconnectingAgentName }}</strong>…
          </span>
        </div>

        <!-- Error display (suppressed while reconnecting). -->
        <div v-else-if="error" class="error-banner">
          <span class="error-icon">⚠</span>
          <span class="error-text">{{ error }}</span>
          <button
            v-if="canManuallyReconnect"
            class="error-action"
            @click="handleManualReconnect"
            title="Reconnect"
          >Reconnect</button>
          <button class="error-close" @click="clearError" title="Dismiss">×</button>
        </div>
        
        <!-- Chat View when connected -->
        <ChatView v-if="isConnected" />
        
        <!-- Welcome screen when not connected -->
        <div v-else class="welcome-screen">
          <div class="welcome-inner">
            <svg class="welcome-logo" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 2.8 20.2 7.5v9L12 21.2 3.8 16.5v-9L12 2.8Z" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/>
              <path d="M12 2.8 20.2 7.5 12 12.2 3.8 7.5 12 2.8Z" fill="currentColor" fill-opacity="0.14"/>
              <path d="M12 12.2v9M12 12.2l8.2-4.7" stroke="currentColor" stroke-width="1.15"/>
            </svg>
            <h2>What would you like to build?</h2>
            <p class="welcome-subtitle">Choose a repository to start an agent session on dev-agents.</p>

            <div v-if="quickStartRepos.length > 0 && hasAgents" class="quick-grid">
              <button
                v-for="repo in quickStartRepos"
                :key="repo.path"
                class="quick-chip"
                :disabled="isLoading || isConnecting"
                @click="handleQuickStart(repo.path)"
              >
                <span class="quick-chip-name">{{ repo.name }}</span>
                <span v-if="repo.branch" class="quick-chip-branch">{{ repo.branch }}</span>
              </button>
            </div>

            <p v-if="!hasAgents" class="hint">
              Open Settings to configure an agent.
            </p>
          </div>
        </div>
      </main>
      
      <!-- Traffic Monitor Panel -->
      <div v-if="showTrafficMonitor" class="traffic-panel">
        <TrafficMonitor @close="showTrafficMonitor = false" />
      </div>
    </div>
    
    <!-- Permission Dialog -->
    <PermissionDialog 
      v-if="pendingPermission"
      :request="pendingPermission"
      @select="handlePermissionSelect"
      @cancel="handlePermissionCancel"
    />

    <!-- Auth Method Dialog -->
    <AuthMethodDialog 
      v-if="pendingAuthMethods.length > 0"
      :auth-methods="pendingAuthMethods"
      :agent-name="pendingAuthAgentName"
      @select="handleAuthMethodSelect"
      @cancel="handleAuthMethodCancel"
    />

    <!-- Settings -->
    <SettingsView 
      v-if="showSettings"
      @close="showSettings = false"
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
  width: 268px;
  min-width: 268px;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
}

.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.7rem 0.75rem 0.7rem 0.9rem;
  height: 46px;
  border-bottom: 1px solid var(--border-subtle);
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--text-primary);
}

.brand-icon {
  width: 16px;
  height: 16px;
  color: var(--text-primary);
  flex-shrink: 0;
}

.sidebar-header h1 {
  font-size: 0.875rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  margin: 0;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 0.15rem;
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

.sidebar-content {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.section {
  padding: 0.75rem;
  border-bottom: 1px solid var(--border-subtle);
}

.section:last-child {
  border-bottom: none;
  padding: 0;
  flex: 1;
  min-height: 0;
}

.new-session-btn,
.disconnect-btn {
  width: 100%;
  margin-top: 0.7rem;
  padding: 0.5rem 0.75rem;
  border-radius: 7px;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.new-session-btn {
  border: 1px solid transparent;
  background: var(--bg-primary);
  color: var(--text-on-primary);
}

.new-session-btn:hover:not(:disabled) {
  background: var(--bg-primary-hover);
}

.new-session-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cwd-picker {
  margin-top: 0.65rem;
}

.cwd-picker label {
  display: block;
  font-size: 11px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
  margin-bottom: 0.3rem;
}

.cwd-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.cwd-path {
  flex: 1;
  padding: 0.35rem 0.55rem;
  background: var(--bg-input);
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  font-size: 0.8rem;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cwd-btn {
  padding: 0.35rem 0.5rem;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--bg-input);
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 0.9rem;
}

.cwd-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.cwd-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.cwd-select,
.cwd-input {
  width: 100%;
  padding: 0.42rem 0.55rem;
  border: 1px solid #2c2c2c;
  border-radius: 6px;
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
  transition: border-color 0.12s ease;
}

.cwd-select {
  margin-bottom: 0.35rem;
}

.cwd-input {
  font-family: var(--font-mono);
}

.cwd-select:focus,
.cwd-input:focus {
  border-color: #4a4a4a;
}

.cwd-select:disabled,
.cwd-input:disabled {
  opacity: 0.45;
}

.disconnect-btn {
  background: #202020;
  border: 1px solid #323232;
  color: #d4d4d4;
}

.disconnect-btn:hover {
  border-color: #ef4444;
  color: #f87171;
  background: rgba(239, 68, 68, 0.08);
}

.sidebar-toggle-collapsed {
  position: fixed;
  top: 9px;
  left: 10px;
  z-index: 40;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-surface);
  color: var(--text-secondary);
  cursor: pointer;
}

.sidebar-toggle-collapsed:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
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
  padding: 0.6rem 1rem;
  background: #261416;
  color: #fca5a5;
  border-bottom: 1px solid #4c1d24;
  font-size: 0.85rem;
}

.error-icon {
  flex-shrink: 0;
}

.error-text {
  flex: 1;
}

.error-close {
  flex-shrink: 0;
  padding: 0.2rem 0.45rem;
  border: none;
  background: transparent;
  color: #f87171;
  font-size: 1.1rem;
  line-height: 1;
  cursor: pointer;
  opacity: 0.7;
  border-radius: 4px;
}

.error-close:hover {
  opacity: 1;
  background: rgba(248, 113, 113, 0.12);
}

.error-action {
  flex-shrink: 0;
  padding: 0.25rem 0.6rem;
  margin-right: 0.25rem;
  border: 1px solid #f87171;
  border-radius: 5px;
  background: transparent;
  color: #f87171;
  font-size: 0.78rem;
  font-weight: 500;
  cursor: pointer;
}

.error-action:hover {
  background: rgba(248, 113, 113, 0.12);
}

.reconnect-banner {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.6rem 1rem;
  background: #17202e;
  color: #93c5fd;
  border-bottom: 1px solid #24344d;
  font-size: 0.85rem;
}

.reconnect-text {
  flex: 1;
}

.reconnect-text strong {
  font-weight: 600;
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

.welcome-screen {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2rem 1.5rem;
}

.welcome-inner {
  width: 100%;
  max-width: 520px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.welcome-logo {
  width: 34px;
  height: 34px;
  color: var(--text-muted);
  margin-bottom: 1rem;
}

.welcome-screen h2 {
  font-size: 1.25rem;
  font-weight: 500;
  letter-spacing: -0.02em;
  color: var(--text-primary);
  margin-bottom: 0.4rem;
}

.welcome-subtitle {
  font-size: 0.875rem;
  color: var(--text-secondary);
  margin-bottom: 1.5rem;
}

.quick-grid {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  width: 100%;
}

.quick-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.45rem 0.75rem;
  background: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 0.8125rem;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.quick-chip:hover:not(:disabled) {
  background: var(--bg-hover);
  border-color: var(--border-strong);
}

.quick-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.quick-chip-name {
  font-weight: 500;
}

.quick-chip-branch {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  color: var(--text-muted);
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.welcome-screen .hint {
  margin-top: 1rem;
  font-size: 0.85rem;
  color: var(--text-muted);
}

/* ---------- Mobile / narrow-viewport layout ---------- */

.drawer-backdrop {
  display: none;
}

.mobile-hamburger {
  display: none;
}

@media (max-width: 800px) {
  .app-container {
    overflow-x: hidden;
  }

  .cwd-select,
  .cwd-input {
    font-size: 16px; /* Prevent iOS auto-zoom */
  }

  .reconnect-banner,
  .error-banner {
    padding-top: calc(0.6rem + env(safe-area-inset-top, 0px));
    padding-left: 3.5rem;
  }

  .sidebar.is-drawer {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: 85vw;
    max-width: 320px;
    z-index: 100;
    box-shadow: 4px 0 28px rgba(0, 0, 0, 0.55);
    padding-top: env(safe-area-inset-top, 0px);
  }

  .drawer-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(2px);
    z-index: 90;
  }

  .sidebar-toggle-collapsed {
    display: none;
  }

  .mobile-hamburger {
    display: flex;
    align-items: center;
    justify-content: center;
    position: fixed;
    top: calc(env(safe-area-inset-top, 0px) + 0.45rem);
    left: 0.55rem;
    z-index: 50;
    width: 36px;
    height: 36px;
    padding: 0;
    background: #1c1c1c;
    border: 1px solid #2c2c2c;
    border-radius: 8px;
    cursor: pointer;
    color: #ececec;
  }

  .icon-btn {
    width: 36px;
    height: 36px;
  }

  .main-area {
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
}
</style>
