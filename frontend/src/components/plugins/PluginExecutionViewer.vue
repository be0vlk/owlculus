<template>
  <PluginResultsModal
    v-if="execution"
    v-model="showResults"
    :plugin-name="execution.plugin_name"
    :results="results"
    :parameters="execution.parameters"
    :execution-status="execution.status"
    :cancellable="['queued', 'running'].includes(execution.status)"
    :cancelling="cancelling"
    :retrieval-loading="retrievalLoading"
    :retrieval-complete="retrievalComplete"
    :retrieval-error="error"
    :export-error="exportError"
    :error="execution.error?.message"
    :execution-time="new Date(execution.created_at)"
    @retry="retry"
    @cancel="cancel"
    @export="exportResults"
  >
    <template #status>
      <ExecutionWaiting :execution="execution" />
      <v-alert v-if="error || execution.error" type="error" role="alert" class="mb-4">
        {{ error || execution.error.message }}
      </v-alert>
    </template>
  </PluginResultsModal>
  <v-dialog v-else-if="error" v-model="showResults" max-width="32rem" aria-label="Plugin execution">
    <v-card>
      <v-card-text>
        <v-alert type="error" role="alert">{{ error }}</v-alert>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn @click="showResults = false">Close</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { ref, watch, onScopeDispose } from 'vue'
import { assembleCorrelationResults } from '@/utils/correlationResults'
import ExecutionWaiting from '@/components/ExecutionWaiting.vue'
import { pluginService } from '@/services/plugin'
import { downloadBlob } from '@/utils/download'
import { usePluginExecution } from '@/composables/usePluginExecution'
import PluginResultsModal from './PluginResultsModal.vue'

const props = defineProps({ executionId: { type: Number, required: true } })
const emit = defineEmits(['close'])
const showResults = ref(true)
const exportError = ref(null)
let selection = 0
onScopeDispose(() => selection++)
const {
  clearInaccessibleContent,
  execution,
  results,
  error,
  retrievalLoading,
  retrievalComplete,
  retry,
  observe,
  cancel,
  cancelling,
} = usePluginExecution()
watch(
  () => props.executionId,
  (id) => {
    selection++
    exportError.value = null
    observe(id)
  },
  { immediate: true },
)
watch(showResults, (open) => {
  if (!open) emit('close')
})

async function exportResults(data) {
  const id = props.executionId
  const current = selection
  exportError.value = null
  try {
    const state = await pluginService.getExecution(id)
    const visible = []
    let cursor = 0
    do {
      if (current !== selection) return
      const page = await pluginService.getResults(id, cursor)
      if (current !== selection) return
      visible.push(...page.items)
      cursor = page.next_cursor
    } while (cursor != null)
    if (current !== selection) return
    data = {
      ...data,
      results:
        state.plugin_name === 'CorrelationScan' ? assembleCorrelationResults(visible) : visible,
      parameters: state.parameters,
      partial: state.status !== 'completed',
      error: state.error?.message || null,
    }
    downloadBlob(
      { blob: new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }) },
      `${data.pluginName}_results.json`,
    )
  } catch (failure) {
    if (current !== selection) return
    if ([401, 403, 404].includes(failure.response?.status)) {
      clearInaccessibleContent()
    }
    exportError.value =
      'Could not export current results. Retry export or reopen the execution to check access.'
  }
}
</script>
