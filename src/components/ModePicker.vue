<script setup lang="ts">
import { ref, computed } from 'vue';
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

const currentMode = computed(() => 
  props.modes.find(m => m.id === props.currentModeId)
);

function getModeIcon(modeId: string): string {
  switch (modeId.toLowerCase()) {
    case 'ask': return '🎯';
    case 'architect': 
    case 'plan': return '📐';
    case 'code': 
    case 'auto': return '💻';
    case 'debug': return '🐛';
    case 'review': return '👀';
    default: return '⚙️';
  }
}

function toggleDropdown() {
  if (!props.disabled) {
    isOpen.value = !isOpen.value;
  }
}

function selectMode(modeId: string) {
  if (modeId !== props.currentModeId) {
    emit('change', modeId);
  }
  isOpen.value = false;
}

function handleClickOutside(event: MouseEvent) {
  const target = event.target as HTMLElement;
  if (!target.closest('.mode-picker')) {
    isOpen.value = false;
  }
}

// Close dropdown when clicking outside
if (typeof window !== 'undefined') {
  window.addEventListener('click', handleClickOutside);
}
</script>

<template>
  <div class="mode-picker" :class="{ disabled }">
    <button 
      class="mode-button"
      :disabled="disabled"
      @click.stop="toggleDropdown"
    >
      <span class="mode-icon">{{ getModeIcon(currentModeId) }}</span>
      <span class="mode-name">{{ currentMode?.name || currentModeId }}</span>
      <span class="dropdown-arrow">{{ isOpen ? '▲' : '▼' }}</span>
    </button>
    
    <Transition name="dropdown">
      <div v-if="isOpen" class="dropdown-menu" @click.stop>
        <div 
          v-for="mode in modes"
          :key="mode.id"
          :class="['dropdown-item', { selected: mode.id === currentModeId }]"
          @click="selectMode(mode.id)"
        >
          <span class="item-icon">{{ getModeIcon(mode.id) }}</span>
          <div class="item-content">
            <span class="item-name">{{ mode.name }}</span>
            <span v-if="mode.description" class="item-description">
              {{ mode.description }}
            </span>
          </div>
          <span v-if="mode.id === currentModeId" class="check-mark">✓</span>
        </div>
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
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.25rem 0.5rem;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #a0a0a0;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.mode-button:hover:not(:disabled) {
  background: #262626;
  color: #ececec;
}

.mode-button:disabled {
  cursor: not-allowed;
}

.mode-icon {
  font-size: 0.85rem;
}

.mode-name {
  font-weight: 500;
}

.dropdown-arrow {
  font-size: 0.55rem;
  color: var(--text-muted);
  margin-left: 0.1rem;
}

.dropdown-menu {
  position: absolute;
  bottom: calc(100% + 6px);
  top: auto;
  left: 0;
  min-width: 240px;
  background: #1b1b1b;
  border: 1px solid #2e2e2e;
  border-radius: 8px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55);
  z-index: 100;
  overflow: hidden;
}

@media (max-width: 800px) {
  .dropdown-menu {
    position: fixed;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 5.75rem);
    top: auto;
    left: 0.75rem;
    right: 0.75rem;
    min-width: 0;
    max-width: none;
    max-height: calc(100vh - 9rem);
    overflow-y: auto;
  }
}

.dropdown-item {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.55rem 0.75rem;
  cursor: pointer;
  transition: background 0.1s ease;
}

.dropdown-item:hover {
  background: #252525;
}

.dropdown-item.selected {
  background: #2a2a2a;
}

.dropdown-item + .dropdown-item {
  border-top: 1px solid #242424;
}

.item-icon {
  font-size: 0.9rem;
  flex-shrink: 0;
  margin-top: 0.1rem;
}

.item-content {
  flex: 1;
  min-width: 0;
}

.item-name {
  display: block;
  font-weight: 500;
  color: #ececec;
  font-size: 13px;
}

.item-description {
  display: block;
  font-size: 11.5px;
  color: #8a8a8a;
  margin-top: 0.1rem;
}

.check-mark {
  color: #ececec;
  font-size: 0.85rem;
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
</style>
