<template>
  <v-alert
    v-if="message"
    :type="style.type"
    variant="tonal"
    :density="type === 'status' ? 'compact' : 'default'"
    :prominent="type === 'error'"
    :title="style.title && pluginName ? `${pluginName} ${style.title}` : undefined"
    :text="message"
  />
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  type: {
    type: String,
    required: true,
    validator: (value) => ['status', 'error'].includes(value),
  },
  message: {
    type: String,
    required: true,
  },
  pluginName: {
    type: String,
    default: '',
  },
})

const styles = {
  status: { type: 'info' },
  error: { type: 'error', title: 'Error' },
}
const style = computed(() => styles[props.type])
</script>
