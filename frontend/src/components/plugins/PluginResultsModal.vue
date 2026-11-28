<template>
  <v-dialog
    v-model="isOpen"
    :fullscreen="mdAndDown"
    :max-width="!mdAndDown ? '90vw' : undefined"
    aria-label="Plugin results"
    @keydown.esc="closeModal"
    persistent
    scrollable
  >
    <v-card :height="mdAndDown ? '100dvh' : '90vh'" class="d-flex flex-column">
      <v-card-title class="d-flex flex-wrap align-center ga-3 px-6 py-4">
        <v-icon :icon="getPluginIcon(pluginName)" size="24" />
        <div class="flex-grow-1 text-wrap">
          <h2 class="text-headline-small font-weight-medium">
            {{ getPluginDisplayName(pluginName) }} Results
          </h2>
          <div class="text-body-medium text-medium-emphasis">
            Executed {{ formatExecutionTime(executionTime) }}
          </div>
        </div>

        <v-chip
          v-if="executionStatus"
          :color="getStatusColor(executionStatus)"
          :prepend-icon="getStatusIcon(executionStatus)"
          variant="tonal"
        >
          {{ getStatusText(executionStatus) }}
        </v-chip>

        <div class="d-flex ga-2">
          <v-btn
            v-if="cancellable"
            :loading="cancelling"
            variant="tonal"
            color="error"
            @click="$emit('cancel')"
          >
            Cancel execution
          </v-btn>
          <v-btn
            v-if="hasResults"
            variant="tonal"
            color="primary"
            prepend-icon="mdi-download"
            @click="exportResults"
          >
            Export
          </v-btn>
          <v-btn
            icon="mdi-close"
            aria-label="Close plugin results"
            variant="text"
            @click="closeModal"
          />
        </div>
      </v-card-title>

      <v-divider />

      <v-card-text class="flex-grow-1 pa-0">
        <v-container class="py-6 px-6" style="max-width: none">
          <slot name="status" />
          <v-card
            v-if="parameters && Object.keys(parameters).length"
            variant="outlined"
            class="mb-6"
          >
            <v-card-title class="text-body-large py-3">
              <v-icon icon="mdi-cog" class="mr-2" size="20" />
              Execution Parameters
            </v-card-title>
            <v-divider />
            <v-card-text class="py-3">
              <div class="d-flex flex-wrap ga-3">
                <v-chip
                  v-for="(value, key) in parameters"
                  :key="key"
                  variant="tonal"
                  color="primary"
                  size="small"
                >
                  <strong>{{ formatParameterName(key) }}:</strong>
                  <span class="ml-1">{{ formatParameterValue(value) }}</span>
                </v-chip>
              </div>
            </v-card-text>
          </v-card>

          <v-alert
            v-if="hasResults && error && !executionStatus"
            type="warning"
            role="alert"
            class="mb-4"
          >
            <strong>Partial retained results</strong>
            <div>{{ error }}</div>
          </v-alert>
          <div
            v-if="
              hasResults || executionStatus || retrievalError || retrievalLoading || exportError
            "
            class="results-container"
          >
            <PluginResult
              :plugin-name="pluginName"
              :result="results ?? []"
              class="modal-plugin-result"
              :execution-status="executionStatus"
              :execution-error="error"
              :retrieval-loading="retrievalLoading"
              :retrieval-complete="retrievalComplete"
              :retrieval-error="retrievalError"
              :export-error="exportError"
              @retry="$emit('retry')"
            />
          </div>

          <v-alert v-else-if="error" class="ma-0" prominent type="error" variant="tonal">
            <template #title>
              <div class="d-flex align-center">
                <v-icon icon="mdi-alert-circle" class="mr-2" />
                Plugin Execution Failed
              </div>
            </template>
            <div class="text-body-large">{{ error }}</div>
          </v-alert>

          <v-card v-else variant="outlined" class="text-center pa-8">
            <v-icon class="mb-4" color="grey-darken-1" icon="mdi-file-search-outline" size="64" />
            <h3 class="text-title-large mb-2">No Results Available</h3>
            <p class="text-body-medium text-medium-emphasis">
              Plugin execution did not produce any results.
            </p>
          </v-card>
        </v-container>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed } from 'vue'
import { useDisplay } from 'vuetify'
import PluginResult from '@/components/plugins/PluginResult.vue'
import { formatDate } from '@/composables/dateUtils.js'
import {
  formatParameterName,
  getPluginDisplayName,
  getStatusColor,
  getStatusIcon,
  getStatusText,
} from '@/utils/huntDisplayUtils'

const props = defineProps({
  executionStatus: { type: String, default: null },
  cancellable: { type: Boolean, default: false },
  cancelling: { type: Boolean, default: false },
  retrievalLoading: { type: Boolean, default: false },
  retrievalComplete: { type: Boolean, default: true },
  retrievalError: { type: String, default: null },
  exportError: { type: String, default: null },
  pluginName: {
    type: String,
    required: true,
  },
  results: {
    type: Array,
    default: () => [],
  },
  error: {
    type: String,
    default: null,
  },
  parameters: {
    type: Object,
    default: () => ({}),
  },
  executionTime: {
    type: Date,
    default: () => new Date(),
  },
})

const hasResults = computed(() => props.results?.length > 0)

const emit = defineEmits(['export', 'retry', 'cancel'])

const { mdAndDown } = useDisplay()

const isOpen = defineModel({ type: Boolean, default: false })

const closeModal = () => {
  isOpen.value = false
}

const getPluginIcon = (name) => {
  const iconMap = {
    holehe: 'mdi-account-search',
    dnslookup: 'mdi-dns',
    correlationscan: 'mdi-chart-scatter-plot',
    default: 'mdi-puzzle',
  }

  const pluginKey = name?.toLowerCase().replace('plugin', '') || 'default'
  return iconMap[pluginKey] || iconMap.default
}

const formatExecutionTime = (time) => {
  if (!time) return 'Unknown time'
  return formatDate(time.toISOString())
}

const formatParameterValue = (value) => {
  if (value === null || value === undefined) return 'Not set'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

const exportResults = () => {
  // The listener fetches and fills in the current results, parameters and status.
  emit('export', { pluginName: props.pluginName, executionTime: props.executionTime })
}
</script>

<style scoped>
.results-container {
  width: 100%;
}

:deep(.modal-plugin-result) {
  /* Remove any width restrictions from the modal context */
  width: 100%;
  max-width: none;
}

/* Better pre/code formatting in wide layout */
:deep(.modal-plugin-result pre) {
  white-space: pre-wrap;
  overflow-wrap: break-word;
  max-width: 100%;
  overflow-x: auto;
}
</style>
