<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { SlashCommand } from '../lib/types';

const props = defineProps<{
  commands: SlashCommand[];
  filter: string;
  visible: boolean;
}>();

const emit = defineEmits<{
  select: [command: SlashCommand];
  close: [];
}>();

const selectedIndex = ref(0);

// Filter commands based on input
const filteredCommands = computed(() => {
  const filterText = props.filter.toLowerCase();
  if (!filterText) return props.commands;
  return props.commands.filter(cmd => 
    cmd.name.toLowerCase().startsWith(filterText) ||
    cmd.description.toLowerCase().includes(filterText)
  );
});

// Reset selection when filter or visibility changes
watch([() => props.filter, () => props.visible], () => {
  selectedIndex.value = 0;
});

function handleKeyDown(event: KeyboardEvent) {
  if (!props.visible || filteredCommands.value.length === 0) return;
  
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      selectedIndex.value = (selectedIndex.value + 1) % filteredCommands.value.length;
      break;
    case 'ArrowUp':
      event.preventDefault();
      selectedIndex.value = (selectedIndex.value - 1 + filteredCommands.value.length) % filteredCommands.value.length;
      break;
    case 'Enter':
      event.preventDefault();
      if (filteredCommands.value[selectedIndex.value]) {
        emit('select', filteredCommands.value[selectedIndex.value]);
      }
      break;
    case 'Escape':
      event.preventDefault();
      emit('close');
      break;
    case 'Tab':
      event.preventDefault();
      if (filteredCommands.value[selectedIndex.value]) {
        emit('select', filteredCommands.value[selectedIndex.value]);
      }
      break;
  }
}

// Expose keyboard handler for parent to call
defineExpose({ handleKeyDown });

function selectCommand(cmd: SlashCommand) {
  emit('select', cmd);
}
</script>

<template>
  <div 
    v-if="visible && filteredCommands.length > 0"
    ref="paletteRef"
    class="command-palette"
  >
    <div class="command-list">
      <div 
        v-for="(cmd, index) in filteredCommands"
        :key="cmd.name"
        :class="['command-item', { selected: index === selectedIndex }]"
        @click="selectCommand(cmd)"
        @mouseenter="selectedIndex = index"
      >
        <div class="command-row">
          <span class="command-name">/{{ cmd.name }}</span>
          <span class="command-description">{{ cmd.description }}</span>
        </div>
      </div>
    </div>
    <!-- Tooltip on right side for selected item -->
    <div 
      v-if="filteredCommands[selectedIndex]?.description"
      class="command-tooltip"
    >
      {{ filteredCommands[selectedIndex].description }}
    </div>
  </div>
</template>

<style scoped>
.command-palette {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 1rem;
  width: min(400px, calc(100vw - 2rem));
  background: #1b1b1b;
  border: 1px solid #2e2e2e;
  border-radius: 10px;
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.55);
  max-height: 300px;
  overflow: visible;
  z-index: 100;
}

.command-list {
  max-height: 300px;
  overflow-y: auto;
  padding: 0.25rem;
}

.command-item {
  padding: 0.48rem 0.7rem;
  cursor: pointer;
  border-radius: 6px;
  background: transparent;
  display: flex;
  align-items: center;
  transition: background 0.1s ease;
  position: relative;
}

.command-item.selected {
  background: #2a2a2a;
  color: #ececec;
}

.command-item:hover:not(.selected) {
  background: #232323;
}

.command-tooltip {
  position: absolute;
  left: calc(100% + 8px);
  top: 0;
  width: 220px;
  background: #1c1c1c;
  color: #d4d4d4;
  border: 1px solid #2e2e2e;
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
  padding: 0.5rem 0.7rem;
  font-size: 0.8rem;
  white-space: normal;
  z-index: 200;
  word-break: break-word;
}

.command-row {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 0.6rem;
}

.command-name {
  font-weight: 500;
  color: #a5b4fc;
  font-family: var(--font-mono);
  font-size: 0.82rem;
  min-width: 100px;
  max-width: 140px;
  flex-shrink: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.command-description {
  color: #8a8a8a;
  font-size: 0.8rem;
  flex: 1 1 auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.command-item.selected .command-name {
  color: #ececec;
}

.command-item.selected .command-description {
  color: #b4b4b4;
}

@media (max-width: 800px) {
  .command-palette {
    left: 0.65rem;
    right: 0.65rem;
    width: auto;
  }

  .command-tooltip {
    display: none;
  }
}
</style>
