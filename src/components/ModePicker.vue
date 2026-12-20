<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import type { SessionMode } from '../lib/types';

const props = defineProps<{
  modes: SessionMode[];
  currentModeId: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  change: [modeId: string];
}>();

const isOpen = ref(false);
const rootRef = ref<HTMLElement | null>(null);

const currentMode = computed(() =>
  props.modes.find((m) => m.id === props.currentModeId)
);

function modeKind(modeId: string): 'ask' | 'plan' | 'agent' {
  const lower = modeId.toLowerCase();
  if (lower.includes('ask') || lower.includes('chat')) return 'ask';
  if (lower.includes('plan') || lower.includes('architect')) return 'plan';
  return 'agent';
}

function toggleDropdown() {
  if (props.disabled) return;
  isOpen.value = !isOpen.value;
}

function selectMode(modeId: string) {
  if (modeId !== props.currentModeId) {
    emit('change', modeId);
  }
  isOpen.value = false;
}

function handleClickOutside(event: MouseEvent) {
  if (!isOpen.value) return;
  const target = event.target as Node;
  if (rootRef.value && !rootRef.value.contains(target)) {
    isOpen.value = false;
  }
}

function handleKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isOpen.value) {
    isOpen.value = false;
  }
}

onMounted(() => {
  window.addEventListener('click', handleClickOutside);
  window.addEventListener('keydown', handleKeyDown);
});

onBeforeUnmount(() => {
  window.removeEventListener('click', handleClickOutside);
  window.removeEventListener('keydown', handleKeyDown);
});
</script>

<template>
  <div ref="rootRef" class="mode-picker" :class="{ disabled }">
    <button
      type="button"
      class="mode-button"
      :disabled="disabled"
      @click.stop="toggleDropdown"
    >
      <svg v-if="modeKind(currentModeId) === 'ask'" class="mode-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
        <path d="M2.5 3.5h11v7.5H7l-3.2 2.5V11H2.5V3.5Z"/>
      </svg>
      <svg v-else-if="modeKind(currentModeId) === 'plan'" class="mode-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
        <line x1="5" y1="4" x2="13" y2="4"/>
        <line x1="5" y1="8" x2="13" y2="8"/>
        <line x1="5" y1="12" x2="13" y2="12"/>
        <circle cx="2.7" cy="4" r="0.8" fill="currentColor" stroke="none"/>
        <circle cx="2.7" cy="8" r="0.8" fill="currentColor" stroke="none"/>
        <circle cx="2.7" cy="12" r="0.8" fill="currentColor" stroke="none"/>
      </svg>
      <svg v-else class="mode-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M5.2 10.5c-1.5 0-2.7-1.1-2.7-2.5s1.2-2.5 2.7-2.5c1.7 0 2.5 2.5 2.8 2.5s1.1-2.5 2.8-2.5c1.5 0 2.7 1.1 2.7 2.5s-1.2 2.5-2.7 2.5c-1.7 0-2.5-2.5-2.8-2.5s-1.1 2.5-2.8 2.5Z"/>
      </svg>
      <span class="mode-name">{{ currentMode?.name || currentModeId || 'Agent' }}</span>
      <svg class="dropdown-arrow" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="4 6.5 8 10.5 12 6.5"/>
      </svg>
    </button>

    <Transition name="dropdown">
      <div v-if="isOpen" class="dropdown-menu" @click.stop>
        <button
          v-for="mode in modes"
          :key="mode.id"
          type="button"
          :class="['dropdown-item', { selected: mode.id === currentModeId }]"
          @click="selectMode(mode.id)"
        >
          <div class="item-content">
            <span class="item-name">{{ mode.name }}</span>
            <span v-if="mode.description" class="item-description">
              {{ mode.description }}
            </span>
          </div>
          <span v-if="mode.id === currentModeId" class="check-mark">✓</span>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.mode-picker {
  position: relative;
  display: inline-block;
}

.mode-picker.disabled {
  opacity: 0.5;
  pointer-events: none;
}

.mode-button {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.25rem 0.48rem;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #a3a3a3;
  font-size: 12px;
  line-height: 1.2;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.mode-button:hover:not(:disabled) {
  background: #262626;
  color: #ececec;
}

.mode-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  color: #858585;
}

.mode-name {
  font-weight: 500;
}

.dropdown-arrow {
  width: 11px;
  height: 11px;
  color: #6b6b6b;
}

.dropdown-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  top: auto;
  left: 0;
  width: 240px;
  background: #1a1a1a;
  border: 1px solid #2e2e2e;
  border-radius: 10px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
  z-index: 120;
  padding: 0.3rem;
}

.dropdown-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.48rem 0.6rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background 0.1s ease;
}

.dropdown-item:hover {
  background: #252525;
}

.dropdown-item.selected {
  background: #2a2a2a;
}

.item-content {
  flex: 1;
  min-width: 0;
}

.item-name {
  display: block;
  font-weight: 500;
  color: #ececec;
  font-size: 12.5px;
}

.item-description {
  display: block;
  font-size: 11px;
  color: #7a7a7a;
  margin-top: 0.1rem;
}

.check-mark {
  color: #ececec;
  font-size: 12px;
  flex-shrink: 0;
}

.dropdown-enter-active,
.dropdown-leave-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

@media (max-width: 800px) {
  .dropdown-menu {
    position: fixed;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 5.75rem);
    top: auto;
    left: 0.75rem;
    right: 0.75rem;
    width: auto;
  }
}
</style>
