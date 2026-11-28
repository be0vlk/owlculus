<template>
  <v-app>
    <Sidebar v-if="showSidebar" />
    <FullPageLoading v-if="!authStore.isInitialized" />
    <BaseDashboard
      v-else-if="caseContextBlocked"
      :title="routeCaseId(route) ? 'Case Details' : 'Cases'"
      :loading="!activeCase.error"
      :error="activeCase.error"
    />
    <router-view v-else :key="workspaceKey" />
    <ContextMenuHost />

    <v-snackbar-queue v-model="toasts" closable :timeout="5000" />
  </v-app>
</template>

<script setup>
import { computed, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import BaseDashboard from '@/components/BaseDashboard.vue'
import Sidebar from '@/components/Sidebar.vue'
import ContextMenuHost from '@/components/ContextMenuHost.vue'
import { useActiveCaseStore } from '@/stores/activeCase'
import { routeCaseId } from '@/utils/caseNavigation'
import { useDarkMode } from '@/composables/useDarkMode'
import FullPageLoading from '@/components/FullPageLoading.vue'
import { useAuthStore } from '@/stores/auth'
import { notifyError, toasts } from '@/utils/toast'

useDarkMode()
const authStore = useAuthStore()
const activeCase = useActiveCaseStore()
const route = useRoute()
const showSidebar = computed(
  () => authStore.isInitialized && authStore.isAuthenticated && route?.meta.requiresAuth,
)
const workspaceKey = computed(() =>
  routeCaseId(route)
    ? `case-${routeCaseId(route)}-${route.name}-${route.params.id ?? ''}`
    : undefined,
)
const caseContextBlocked = computed(
  () =>
    (authStore.isAuthenticated && !activeCase.initialized) ||
    (routeCaseId(route) &&
      (!activeCase.ready || String(activeCase.activeCaseId) !== String(routeCaseId(route)))),
)
authStore.init()

const handleSessionExpired = (event) => notifyError(event.detail.message)

onMounted(() => {
  window.addEventListener('api:sessionExpired', handleSessionExpired)
})

onUnmounted(() => {
  window.removeEventListener('api:sessionExpired', handleSessionExpired)
})
</script>

<style>
body {
  font-family:
    Roboto,
    -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    Oxygen,
    Ubuntu,
    Cantarell,
    'Open Sans',
    'Helvetica Neue',
    sans-serif;
  font-size: 15px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
</style>
