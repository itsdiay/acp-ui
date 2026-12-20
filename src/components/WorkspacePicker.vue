<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onBeforeUnmount } from 'vue';

export interface HostProject {
  id: string;
  name: string;
  path: string;
  folders: string[];
}

export interface HostFolder {
  name: string;
  path: string;
  branch: string | null;
}

const props = defineProps<{
  projects: HostProject[];
  folders: HostFolder[];
  modelValue: string;
  disabled?: boolean;
  locked?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [path: string];
}>();

const isOpen = ref(false);
const query = ref('');
const customPath = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);
const rootRef = ref<HTMLElement | null>(null);

const shortLabel = computed(() => {
  if (!props.modelValue) return 'Select folder';
  const matchProj = props.projects.find((p) => p.path === props.modelValue);
  if (matchProj) return matchProj.name;
  const matchFolder = props.folders.find((f) => f.path === props.modelValue);
  if (matchFolder) return matchFolder.name;
  return props.modelValue.split(/[\\/]/).filter(Boolean).pop() || props.modelValue;
});

const filteredProjects = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return props.projects;
  return props.projects.filter(
    (p) => p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q)
  );
});

const filteredFolders = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return props.folders;
  return props.folders.filter(
    (f) =>
      f.name.toLowerCase().includes(q) ||
      f.path.toLowerCase().includes(q) ||
      (f.branch || '').toLowerCase().includes(q)
  );
});

async function toggleOpen() {
  if (props.disabled || props.locked) return;
  isOpen.value = !isOpen.value;
  if (isOpen.value) {
    query.value = '';
    customPath.value = '';
    await nextTick();
    searchInputRef.value?.focus();
  }
}

function choose(path: string) {
  emit('update:modelValue', path);
  isOpen.value = false;
}

function applyCustom() {
  const p = customPath.value.trim();
  if (!p) return;
  choose(p);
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
  <div ref="rootRef" class="workspace-picker" :class="{ disabled, locked }">
    <button
      type="button"
      class="picker-pill"
      :disabled="disabled || locked"
      :title="locked ? 'Start a new chat to switch workspace' : (modelValue || 'Select workspace')"
      @click.stop="toggleOpen"
    >
      <svg class="pill-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
        <path d="M1.8 4.2A1.2 1.2 0 0 1 3 3h2.6l1.3 1.5H13a1.2 1.2 0 0 1 1.2 1.2v6.1A1.2 1.2 0 0 1 13 13H3a1.2 1.2 0 0 1-1.2-1.2V4.2Z"/>
      </svg>
      <span class="pill-label">{{ shortLabel }}</span>
      <svg v-if="!locked" class="pill-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="4 6.5 8 10.5 12 6.5"/>
      </svg>
      <svg v-else class="pill-lock" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/>
        <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>
      </svg>
    </button>

    <Transition name="popover">
      <div v-if="isOpen" class="popover-menu" @click.stop>
        <div class="popover-search-wrap">
          <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5"/>
            <line x1="10.4" y1="10.4" x2="14" y2="14"/>
          </svg>
          <input
            ref="searchInputRef"
            v-model="query"
            type="text"
            class="popover-search"
            placeholder="Filter workspaces…"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
          />
        </div>

        <div class="popover-scroll">
          <template v-if="filteredProjects.length > 0">
            <div class="section-label">Projects</div>
            <button
              v-for="proj in filteredProjects"
              :key="proj.id"
              type="button"
              :class="['menu-row', { selected: proj.path === modelValue }]"
              @click="choose(proj.path)"
            >
              <span class="row-name">{{ proj.name }}</span>
              <span v-if="proj.path === modelValue" class="row-check">✓</span>
            </button>
          </template>

          <template v-if="filteredFolders.length > 0">
            <div class="section-label">Repositories</div>
            <button
              v-for="folder in filteredFolders"
              :key="folder.path"
              type="button"
              :class="['menu-row', { selected: folder.path === modelValue }]"
              @click="choose(folder.path)"
            >
              <span class="row-name">{{ folder.name }}</span>
              <span v-if="folder.branch" class="row-branch">{{ folder.branch }}</span>
              <span v-if="folder.path === modelValue" class="row-check">✓</span>
            </button>
          </template>

          <div v-if="filteredProjects.length === 0 && filteredFolders.length === 0" class="menu-empty">
            No matching folders
          </div>
        </div>

        <form class="custom-path-row" @submit.prevent="applyCustom">
          <input
            v-model="customPath"
            type="text"
            class="custom-path-input"
            placeholder="/custom/path/on/host"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
          />
          <button type="submit" class="custom-path-btn" :disabled="!customPath.trim()">
            Use
          </button>
        </form>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.workspace-picker {
  position: relative;
  display: inline-block;
}

.workspace-picker.disabled,
.workspace-picker.locked {
  opacity: 0.72;
}

.picker-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.32rem;
  padding: 0.25rem 0.48rem;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #a3a3a3;
  font-size: 12px;
  line-height: 1.2;
  cursor: pointer;
  max-width: 170px;
  transition: background 0.12s ease, color 0.12s ease;
}

.picker-pill:hover:not(:disabled) {
  background: #262626;
  color: #ececec;
}

.picker-pill:disabled {
  cursor: default;
}

.pill-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  color: #858585;
}

.pill-label {
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pill-chevron,
.pill-lock {
  width: 11px;
  height: 11px;
  flex-shrink: 0;
  color: #6b6b6b;
}

.popover-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  width: 290px;
  background: #1a1a1a;
  border: 1px solid #2e2e2e;
  border-radius: 10px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
  z-index: 120;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.popover-search-wrap {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.5rem 0.65rem;
  border-bottom: 1px solid #262626;
  color: #777;
}

.popover-search {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  color: #ececec;
  font-size: 12.5px;
}

.popover-search::placeholder {
  color: #666;
}

.popover-scroll {
  max-height: 250px;
  overflow-y: auto;
  padding: 0.3rem;
}

.section-label {
  padding: 0.35rem 0.5rem 0.2rem;
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666;
}

.menu-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.42rem 0.55rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #d8d8d8;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background 0.1s ease;
}

.menu-row:hover {
  background: #252525;
  color: #ffffff;
}

.menu-row.selected {
  background: #2a2a2a;
  color: #ececec;
}

.row-name {
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-branch {
  margin-left: auto;
  max-width: 110px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: #777;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-check {
  margin-left: auto;
  color: #ececec;
  font-size: 11.5px;
  flex-shrink: 0;
}

.row-branch + .row-check {
  margin-left: 0.3rem;
}

.menu-empty {
  padding: 0.9rem;
  text-align: center;
  font-size: 12px;
  color: #666;
}

.custom-path-row {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.45rem 0.5rem;
  border-top: 1px solid #262626;
  background: #161616;
}

.custom-path-input {
  flex: 1;
  min-width: 0;
  padding: 0.32rem 0.48rem;
  border: 1px solid #2c2c2c;
  border-radius: 5px;
  background: #1f1f1f;
  color: #ececec;
  font-family: var(--font-mono);
  font-size: 11.5px;
  outline: none;
}

.custom-path-input:focus {
  border-color: #4a4a4a;
}

.custom-path-btn {
  padding: 0.32rem 0.6rem;
  border: 1px solid #333;
  border-radius: 5px;
  background: #262626;
  color: #ececec;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}

.custom-path-btn:hover:not(:disabled) {
  background: #333;
}

.custom-path-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.popover-enter-active,
.popover-leave-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.popover-enter-from,
.popover-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

@media (max-width: 800px) {
  .popover-menu {
    position: fixed;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 5.75rem);
    left: 0.75rem;
    right: 0.75rem;
    width: auto;
  }

  .popover-search,
  .custom-path-input {
    font-size: 16px;
  }
}
</style>
