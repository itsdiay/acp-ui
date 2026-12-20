<script setup lang="ts">
import { computed } from 'vue';
import { useSessionStore } from '../stores/session';
import type { SavedSession } from '../lib/types';

const props = withDefaults(
  defineProps<{
    search?: string;
  }>(),
  { search: '' }
);

const emit = defineEmits<{
  resume: [session: SavedSession];
  delete: [sessionId: string];
  sync: [];
}>();

const sessionStore = useSessionStore();

const filteredSessions = computed(() => {
  const q = props.search.trim().toLowerCase();
  const list = [...sessionStore.resumableSessions].sort(
    (a, b) => b.lastUpdated - a.lastUpdated
  );
  if (!q) return list;
  return list.filter(
    (s) =>
      s.title.toLowerCase().includes(q) ||
      (s.cwd || '').toLowerCase().includes(q)
  );
});

const groupedSessions = computed(() => {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOfWeek = startOfToday - 7 * 24 * 60 * 60 * 1000;

  const buckets: Array<{ label: string; items: SavedSession[] }> = [
    { label: 'Today', items: [] },
    { label: 'Yesterday', items: [] },
    { label: 'Previous 7 Days', items: [] },
    { label: 'Older', items: [] },
  ];

  for (const s of filteredSessions.value) {
    if (s.lastUpdated >= startOfToday) buckets[0].items.push(s);
    else if (s.lastUpdated >= startOfYesterday) buckets[1].items.push(s);
    else if (s.lastUpdated >= startOfWeek) buckets[2].items.push(s);
    else buckets[3].items.push(s);
  }

  return buckets.filter((b) => b.items.length > 0);
});

function formatCompactTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function shortFolder(cwd: string): string {
  if (!cwd) return '';
  return cwd.split(/[\\/]/).filter(Boolean).pop() || '';
}

function isActive(session: SavedSession): boolean {
  return sessionStore.currentSession?.sessionId === session.sessionId;
}

function handleResume(session: SavedSession) {
  emit('resume', session);
}

function handleDelete(sessionId: string, event: Event) {
  event.stopPropagation();
  if (confirm('Delete this chat?')) {
    emit('delete', sessionId);
  }
}
</script>

<template>
  <div class="session-list">
    <div class="session-list-top">
      <span class="list-eyebrow">Chats</span>
      <button
        class="sync-btn"
        :disabled="sessionStore.syncingSessions"
        @click="emit('sync')"
        title="Sync chats from dev-agents"
        aria-label="Sync chats from dev-agents"
      >
        <svg :class="{ spinning: sessionStore.syncingSessions }" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/>
          <polyline points="13.5 2.5 13.5 5.5 10.5 5.5"/>
        </svg>
      </button>
    </div>

    <div v-if="groupedSessions.length === 0" class="empty-state">
      <p v-if="search.trim()">No matching chats</p>
      <template v-else>
        <p>No chats yet</p>
        <p class="hint">Type a prompt to start one.</p>
      </template>
    </div>

    <div v-else class="groups">
      <div v-for="group in groupedSessions" :key="group.label" class="group">
        <div class="group-label">{{ group.label }}</div>
        <ul>
          <li
            v-for="session in group.items"
            :key="session.id"
            :class="['session-item', { active: isActive(session) }]"
            @click="handleResume(session)"
          >
            <span v-if="isActive(session) && sessionStore.isConnected" class="active-dot" aria-hidden="true"></span>
            <div class="session-info">
              <span class="session-title">{{ session.title }}</span>
              <span class="session-meta">
                {{ shortFolder(session.cwd) ? `${shortFolder(session.cwd)} · ` : '' }}{{ formatCompactTime(session.lastUpdated) }}
              </span>
            </div>
            <button
              class="delete-btn"
              @click="(e) => handleDelete(session.id, e)"
              title="Delete chat"
              aria-label="Delete chat"
            >
              ×
            </button>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.session-list {
  padding: 0.25rem 0.5rem 0.85rem;
}

.session-list-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.25rem 0.45rem 0.35rem;
}

.list-eyebrow {
  font-size: 11px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666666;
}

.sync-btn {
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: #6e6e6e;
  border-radius: 5px;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.sync-btn:hover:not(:disabled) {
  background: #252525;
  color: #ececec;
}

.sync-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.spinning {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.empty-state {
  text-align: center;
  padding: 2rem 0.75rem;
  color: #666;
  font-size: 12.5px;
}

.empty-state .hint {
  font-size: 11.5px;
  margin-top: 0.25rem;
  color: #525252;
}

.groups {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.group-label {
  padding: 0 0.55rem 0.25rem;
  font-size: 10.5px;
  font-weight: 500;
  color: #5e5e5e;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.session-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.4rem;
  padding: 0.44rem 0.55rem;
  border: 1px solid transparent;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.session-item:hover {
  background: #222222;
}

.session-item.active {
  background: #262626;
  border-color: #303030;
}

.active-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #34d399;
  flex-shrink: 0;
}

.session-info {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  overflow: hidden;
  min-width: 0;
  flex: 1;
}

.session-title {
  font-size: 12.75px;
  font-weight: 450;
  color: #e4e4e4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.session-meta {
  font-size: 11px;
  color: #707070;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.delete-btn {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: #666;
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
  border-radius: 4px;
  opacity: 0;
  transition: opacity 0.12s ease, color 0.12s ease, background 0.12s ease;
}

.session-item:hover .delete-btn,
.session-item.active .delete-btn {
  opacity: 0.7;
}

.delete-btn:hover {
  opacity: 1 !important;
  color: #f87171;
  background: rgba(248, 113, 113, 0.12);
}

@media (hover: none) {
  .delete-btn {
    opacity: 0.55;
  }
}
</style>
