<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onBeforeUnmount } from 'vue';
import type { ModelInfo } from '../lib/types';

const props = defineProps<{
  models: ModelInfo[];
  currentModelId: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  change: [modelId: string];
}>();

const isOpen = ref(false);
const query = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);
const rootRef = ref<HTMLElement | null>(null);

const currentModel = computed(() =>
  props.models.find((m) => m.modelId === props.currentModelId)
);

const filteredModels = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return props.models;
  return props.models.filter(
    (m) =>
      m.name.toLowerCase().includes(q) ||
      m.modelId.toLowerCase().includes(q) ||
      (m.description || '').toLowerCase().includes(q)
  );
});

async function toggleDropdown() {
  if (props.disabled) return;
  isOpen.value = !isOpen.value;
  if (isOpen.value) {
    query.value = '';
    await nextTick();
    searchInputRef.value?.focus();
  }
}

function selectModel(modelId: string) {
  if (modelId !== props.currentModelId) {
    emit('change', modelId);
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
  <div ref="rootRef" class="model-picker" :class="{ disabled }">
    <button
      type="button"
      class="model-button"
      :disabled="disabled"
      @click.stop="toggleDropdown"
      :title="currentModel?.name || currentModelId"
    >
      <svg class="model-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
        <path d="M8 1.5l1.6 4.1 4.1 1.6-4.1 1.6L8 12.9 6.4 8.8 2.3 7.2l4.1-1.6L8 1.5Z"/>
      </svg>
      <span class="model-name">{{ currentModel?.name || currentModelId || 'Select model' }}</span>
      <svg class="dropdown-arrow" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="4 6.5 8 10.5 12 6.5"/>
      </svg>
    </button>

    <Transition name="dropdown">
      <div v-if="isOpen" class="dropdown-menu" @click.stop>
        <div class="search-wrap">
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5"/>
            <line x1="10.4" y1="10.4" x2="14" y2="14"/>
          </svg>
          <input
            ref="searchInputRef"
            v-model="query"
            type="text"
            class="search-input"
            placeholder="Search models…"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
          />
        </div>
        <div class="menu-scroll">
          <button
            v-for="model in filteredModels"
            :key="model.modelId"
            type="button"
            :class="['dropdown-item', { selected: model.modelId === currentModelId }]"
            @click="selectModel(model.modelId)"
          >
            <div class="item-content">
              <span class="item-name">{{ model.name }}</span>
              <span v-if="model.description" class="item-description">
                {{ model.description }}
              </span>
            </div>
            <span v-if="model.modelId === currentModelId" class="check-mark">✓</span>
          </button>
          <div v-if="filteredModels.length === 0" class="menu-empty">
            No matching models
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.model-picker {
  position: relative;
  display: inline-block;
}

.model-picker.disabled {
  opacity: 0.5;
  pointer-events: none;
}

.model-button {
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
  max-width: 195px;
}

.model-button:hover:not(:disabled) {
  background: #262626;
  color: #ececec;
}

.model-button:disabled {
  cursor: not-allowed;
}

.model-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  color: #858585;
}

.model-name {
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dropdown-arrow {
  width: 11px;
  height: 11px;
  color: #6b6b6b;
  flex-shrink: 0;
}

.dropdown-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  top: auto;
  left: 0;
  width: 280px;
  background: #1a1a1a;
  border: 1px solid #2e2e2e;
  border-radius: 10px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
  z-index: 120;
  overflow: hidden;
}

.search-wrap {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.5rem 0.65rem;
  border-bottom: 1px solid #262626;
  color: #777;
}

.search-input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  color: #ececec;
  font-size: 12.5px;
}

.search-input::placeholder {
  color: #666;
}

.menu-scroll {
  max-height: 290px;
  overflow-y: auto;
  padding: 0.3rem;
}

.dropdown-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.45rem 0.6rem;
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
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-description {
  display: block;
  font-size: 11px;
  color: #7a7a7a;
  margin-top: 0.1rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.check-mark {
  color: #ececec;
  font-size: 12px;
  flex-shrink: 0;
}

.menu-empty {
  padding: 0.9rem;
  text-align: center;
  font-size: 12px;
  color: #666;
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

  .search-input {
    font-size: 16px;
  }
}
</style>
