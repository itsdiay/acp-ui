<script setup lang="ts">
import { computed } from 'vue';
import { useSessionStore } from '../stores/session';
import type { SavedSession } from '../lib/types';

const emit = defineEmits<{
  resume: [session: SavedSession];
  delete: [sessionId: string];
  sync: [];
}>();

const sessionStore = useSessionStore();

const sessions = computed(() =>
  [...sessionStore.resumableSessions].sort((a, b) => b.lastUpdated - a.lastUpdated)
);

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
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
  if (confirm('Delete this session?')) {
    emit('delete', sessionId);
  }
}
</script>

<template>
  <div class="session-list">
    <div class="session-list-header">
      <h3>Recent</h3>
      <button
        class="sync-btn"
        :disabled="sessionStore.syncingSessions"
        @click="emit('sync')"
        title="Sync sessions from host"
        aria-label="Sync sessions from host"
      >
        ↻
      </button>
    </div>

    <div v-if="sessions.length === 0" class="empty-state">
      <p>No recent sessions</p>
      <p class="hint">Start an agent above to begin.</p>
    </div>

    <ul v-else>
      <li
        v-for="session in sessions"
        :key="session.id"
        :class="['session-item', { active: isActive(session) }]"
        @click="handleResume(session)"
      >
        <div class="session-info">
          <span class="session-title">{{ session.title }}</span>
          <span class="session-meta">
            {{ shortFolder(session.cwd) ? `${shortFolder(session.cwd)} · ` : '' }}{{ formatRelativeTime(session.lastUpdated) }}
          </span>
        </div>
        <button
          class="delete-btn"
          @click="(e) => handleDelete(session.id, e)"
          title="Delete session"
          aria-label="Delete session"
        >
          ×
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.session-list {
  padding: 0.65rem 0.5rem 1rem;
}

.session-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0.35rem 0.4rem;
}

h3 {
  margin: 0;
  font-size: 11px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #6e6e6e;
}

.sync-btn {
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--text-muted);
  border-radius: 5px;
  cursor: pointer;
  font-size: 0.85rem;
  line-height: 1;
  transition: background 0.12s ease, color 0.12s ease;
}

.sync-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.sync-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.empty-state {
  text-align: center;
  padding: 1.5rem 0.75rem;
  color: var(--text-muted);
  font-size: 0.8125rem;
}

.empty-state .hint {
  font-size: 0.75rem;
  margin-top: 0.25rem;
  color: #555;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.session-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.4rem;
  padding: 0.48rem 0.6rem;
  border: 1px solid transparent;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.session-item:hover {
  background: #232323;
}

.session-item.active {
  background: #262626;
  border-color: #323232;
}

.session-info {
  display: flex;
  flex-direction: column;
  gap: 0.12rem;
  overflow: hidden;
  min-width: 0;
  flex: 1;
}

.session-title {
  font-size: 13px;
  font-weight: 450;
  color: #e5e5e5;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.session-meta {
  font-size: 11.5px;
  color: #787878;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.delete-btn {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--text-muted);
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
