<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { Target } from '../../../shared/loadout-bridge';
import { useLoadoutBridge } from '../loadout-bridge';
import TargetGroup from './TargetGroup.vue';

const bridge = useLoadoutBridge();
const targets = ref<Target[]>([]);
const loadState = ref<'loading' | 'loaded' | 'failed'>('loading');
const statusMessage = ref('');
const errorMessage = ref('');

const detectedTargets = computed(() => targets.value.filter((target) => target.detected));
const otherTargets = computed(() => targets.value.filter((target) => !target.detected));

onMounted(async () => {
  try {
    targets.value = await bridge.listTargets();
    loadState.value = 'loaded';
  } catch (error) {
    loadState.value = 'failed';
    errorMessage.value = `loadout couldn't look for AI tools on this computer: ${messageOf(error)}`;
  }
});

function describeManagement(target: Target): string {
  return target.enabled
    ? `loadout will now manage Skills in ${target.name}.`
    : `loadout will no longer manage Skills in ${target.name}.`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function setTargetEnabled(target: Target, enabled: boolean) {
  try {
    const updated = await bridge.setTargetEnabled(target.id, enabled);
    targets.value = targets.value.map((existing) => (existing.id === updated.id ? updated : existing));
    errorMessage.value = '';
    statusMessage.value = describeManagement(updated);
  } catch (error) {
    statusMessage.value = '';
    errorMessage.value = `loadout couldn't save your choice for ${target.name}: ${messageOf(error)}`;
  }
}
</script>

<template>
  <div class="targets-screen">
    <header>
      <h1>Targets</h1>
      <p class="targets-intro">Choose which AI tools loadout installs and manages Skills for.</p>
    </header>
    <p v-if="errorMessage" role="alert" class="error-message">{{ errorMessage }}</p>
    <p v-if="loadState === 'loading'">Looking for AI tools on this computer…</p>
    <template v-else-if="loadState === 'loaded'">
      <TargetGroup
        title="Detected on this computer"
        :targets="detectedTargets"
        empty-message="No supported AI tools were found on this computer."
        @toggle="setTargetEnabled"
      />
      <TargetGroup
        title="Other supported AI tools"
        :targets="otherTargets"
        @toggle="setTargetEnabled"
      />
    </template>
    <p role="status" class="status-message">{{ statusMessage }}</p>
  </div>
</template>
