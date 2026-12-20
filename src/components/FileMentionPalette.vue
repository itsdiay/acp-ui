<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{
  files: string[];
  visible: boolean;
  loading?: boolean;
}>();

const emit = defineEmits<{
  select: [filePath: string];
  close: [];
}>();

const selectedIndex = ref(0);

watch(
  () => props.files,
  () => {
    selectedIndex.value = 0;
  }
);

function basename(p: string): string {
  return p.split('/').pop() || p;
}

function dirname(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? '' : p.slice(0, idx);
}

function handleKeyDown(event: KeyboardEvent) {
  if (!props.visible || props.files.length === 0) {
    if (event.key === 'Escape') emit('close');
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    selectedIndex.value = (selectedIndex.value + 1) % props.files.length;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    selectedIndex.value = (selectedIndex.value - 1 + props.files.length) % props.files.length;
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault();
    const chosen = props.files[selectedIndex.value];
    if (chosen) emit('select', chosen);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
  }
}

defineExpose({ handleKeyDown });
</script>

<template>
  <div v-if="visible" class="mention-palette">
    <div v-if="loading && files.length === 0" class="mention-empty">Searching files…</div>
    <div v-else-if="files.length === 0" class="mention-empty">No matching files</div>
    <div v-else class="mention-list">
      <button
        v-for="(file, idx) in files"
        :key="file"
        type="button"
        :class="['mention-item', { selected: idx === selectedIndex }]"
        @mousedown.prevent="emit('select', file)"
        @mouseenter="selectedIndex = idx"
      >
        <svg class="file-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 2h5.2L12.5 5.3V14H4V2Z"/>
          <path d="M9 2v3.5h3.5"/>
        </svg>
        <span class="file-base">{{ basename(file) }}</span>
        <span class="file-dir">{{ dirname(file) }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.mention-palette {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 1rem;
  width: min(460px, calc(100vw - 2rem));
  background: #1b1b1b;
  border: 1px solid #2e2e2e;
  border-radius: 10px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
  z-index: 130;
  overflow: hidden;
}

.mention-list {
  max-height: 260px;
  overflow-y: auto;
  padding: 0.25rem;
}

.mention-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.42rem 0.6rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  color: #ececec;
  font-size: 12.5px;
}

.mention-item.selected {
  background: #2a2a2a;
}

.file-icon {
  width: 13px;
  height: 13px;
  color: #777;
  flex-shrink: 0;
}

.file-base {
  font-weight: 500;
  color: #ececec;
  flex-shrink: 0;
}

.file-dir {
  color: #707070;
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mention-empty {
  padding: 0.7rem 0.85rem;
  font-size: 12px;
  color: #777;
}

@media (max-width: 800px) {
  .mention-palette {
    left: 0.65rem;
    right: 0.65rem;
    width: auto;
  }
}
</style>
