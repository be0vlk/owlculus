import { ref } from 'vue'

export const toasts = ref([])
export const notify = (text) => toasts.value.push(text)
export const notifyError = (text) => toasts.value.push({ text, color: 'error', role: 'alert' })
