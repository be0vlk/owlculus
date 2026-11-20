<template>
  <v-card class="pa-3 d-flex flex-column ga-2">
    <div class="d-flex ga-1">
      <v-chip
        v-for="preset in PRESETS"
        :key="preset.label"
        size="small"
        @click="$emit('pick', dueDateFromToday(preset.days))"
      >
        {{ preset.label }}
      </v-chip>
    </div>
    <input
      type="date"
      aria-label="Due date"
      class="date-input"
      :value="toDateInput(value)"
      @change="$emit('pick', fromDateInput($event.target.value))"
    />
    <v-btn v-if="value" size="small" variant="text" @click="$emit('pick', null)">
      Clear date
    </v-btn>
  </v-card>
</template>

<script setup>
import { dueDateFromToday, fromDateInput, toDateInput } from '@/composables/taskDates'

defineProps({ value: { type: String, default: null } })
defineEmits(['pick'])

const PRESETS = [
  { label: 'Today', days: 0 },
  { label: 'Tomorrow', days: 1 },
  { label: 'Next week', days: 7 },
]
</script>

<style scoped>
.date-input {
  color: inherit;
  padding: 4px 8px;
  border: 1px solid rgb(var(--v-border-color), var(--v-border-opacity));
  border-radius: 4px;
}
</style>
