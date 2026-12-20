<script setup lang="ts">
import { computed, watch } from 'vue';
import { useConfigStore } from '../stores/config';
import { restrictedTransports } from '../lib/platform';

const emit = defineEmits<{
  select: [agentName: string];
}>();

const configStore = useConfigStore();

const selectedAgent = defineModel<string>('selected', { default: '' });

const agents = computed(() => configStore.agentNames);
const hasAgents = computed(() => configStore.hasAgents);
const configPath = computed(() => configStore.configPath);
// On mobile / web the config-file path is not actionable (sandbox /
// localStorage). Point users at the Settings dialog instead of the path.
const restricted = restrictedTransports();

/** Build the display label for each agent once, instead of calling
 * `getAgentTransportKind` twice per option in the template. */
const agentLabels = computed<Record<string, string>>(() => {
  const out: Record<string, string> = {};
  for (const name of agents.value) {
    const kind = configStore.getAgentTransportKind(name);
    out[name] = kind === 'stdio' ? name : `${name} (${kind})`;
  }
  return out;
});

// Auto-select first agent when agents are available and none selected
watch(agents, (newAgents) => {
  if (newAgents.length > 0 && !selectedAgent.value) {
    selectedAgent.value = newAgents[0];
    emit('select', newAgents[0]);
  }
}, { immediate: true });

function handleSelect(event: Event) {
  const target = event.target as HTMLSelectElement;
  selectedAgent.value = target.value;
  if (target.value) {
    emit('select', target.value);
  }
}
</script>

<template>
  <div class="agent-selector">
    <label for="agent-select">Agent</label>
    <select 
      id="agent-select" 
      :value="selectedAgent"
      @change="handleSelect"
      :disabled="!hasAgents"
    >
      <option value="" disabled>
        {{ hasAgents ? 'Select an agent...' : 'No agents configured' }}
      </option>
      <option v-for="agent in agents" :key="agent" :value="agent">
        {{ agentLabels[agent] }}
      </option>
    </select>
    
    <div v-if="!hasAgents" class="config-hint">
      <template v-if="restricted">
        <p>No remote agents configured.</p>
        <p class="hint-action">Open Settings (⚙) to add one.</p>
      </template>
      <template v-else>
        <p>No agents found. Add agents to:</p>
        <code>{{ configPath }}</code>
      </template>
    </div>
  </div>
</template>

<style scoped>
.agent-selector {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

label {
  font-size: 11px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
}

select {
  width: 100%;
  padding: 0.42rem 0.55rem;
  border: 1px solid #2c2c2c;
  border-radius: 6px;
  font-size: 13px;
  background: var(--bg-input);
  color: var(--text-primary);
  outline: none;
  transition: border-color 0.12s ease;
}

select:focus {
  border-color: #4a4a4a;
}

select:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.config-hint {
  margin-top: 0.35rem;
  padding: 0.6rem 0.7rem;
  background: var(--bg-warning);
  border: 1px solid #4a3b1f;
  color: #fde68a;
  border-radius: 6px;
  font-size: 0.78rem;
}

.config-hint code {
  display: block;
  margin-top: 0.25rem;
  padding: 0.25rem 0.45rem;
  background: var(--bg-code);
  border-radius: 4px;
  font-family: var(--font-mono);
  word-break: break-all;
}

@media (max-width: 800px) {
  select {
    font-size: 16px;
  }
}
</style>
