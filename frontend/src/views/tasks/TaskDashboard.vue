<template>
  <BaseDashboard title="Tasks">
    <v-alert v-if="usersError && !kind" type="error" class="mb-4">
      {{ usersError }}
      <v-btn :loading="usersLoading" @click="loadUsers">Retry users</v-btn>
    </v-alert>
    <v-alert v-if="error" type="error" class="mb-4">{{ error }}</v-alert>
    <template #header-actions>
      <div class="d-flex align-center ga-2">
        <v-btn
          v-if="canLead"
          color="white"
          prepend-icon="mdi-plus"
          variant="text"
          @click="showCreateDialog = true"
        >
          New Task
        </v-btn>
        <v-tooltip location="bottom" text="Refresh tasks">
          <template #activator="{ props }">
            <v-btn
              :loading="loading"
              icon="mdi-refresh"
              v-bind="props"
              variant="outlined"
              aria-label="Refresh tasks"
              :disabled="pending"
              ref="refreshButton"
              @click="loadTasks"
            />
          </template>
        </v-tooltip>
      </div>
    </template>

    <TaskList
      ref="taskList"
      v-model:selected="selected"
      :loading="loading"
      :show-select="true"
      :tasks="caseTasks"
      :bulk-items="bulkItems"
    />

    <v-slide-y-reverse-transition>
      <v-sheet
        v-if="selected.length > 0"
        elevation="5"
        rounded="pill"
        class="bulk-bar d-flex align-center ga-2 px-4 py-2"
      >
        <span class="me-2" role="status">{{ selected.length }} Tasks selected</span>
        <v-btn
          :disabled="!canAssign || pending"
          size="small"
          variant="tonal"
          @click="openBulk('assign', $event)"
        >
          Bulk Assign
        </v-btn>
        <v-btn
          :disabled="!canUpdate || pending"
          size="small"
          variant="tonal"
          @click="openBulk('status', $event)"
        >
          Bulk Update Status
        </v-btn>
        <v-btn :disabled="pending" size="small" variant="text" @click="selected = []">Clear</v-btn>
      </v-sheet>
    </v-slide-y-reverse-transition>

    <v-dialog
      :model-value="!!kind"
      :aria-label="kind === 'assign' ? 'Bulk Assign' : 'Bulk Update Status'"
      :persistent="pending"
      max-width="480"
      @update:model-value="
        (visible) => {
          if (!visible) close()
        }
      "
      @after-leave="restoreBulkFocus"
    >
      <v-card v-if="kind">
        <form @submit.prevent="submit">
          <v-card-title>{{
            kind === 'assign' ? 'Bulk Assign' : 'Bulk Update Status'
          }}</v-card-title>
          <v-card-text>
            <p class="mb-4">{{ targetedCount }} Tasks targeted</p>
            <v-alert v-if="feedback" type="warning" role="alert" class="mb-4">{{
              feedback
            }}</v-alert>
            <v-alert v-if="kind === 'assign' && usersError" type="error" class="mb-4">
              {{ usersError }}
              <v-btn :loading="usersLoading" @click="loadUsers">Retry users</v-btn>
            </v-alert>
            <v-select
              v-model="value"
              :items="kind === 'assign' ? assigneeOptions : TASK_STATUS_OPTIONS"
              :label="kind === 'assign' ? 'Assign To' : 'New Status'"
              :disabled="pending || (kind === 'assign' && (usersLoading || !!usersError))"
              :loading="kind === 'assign' && usersLoading"
            />
            <p v-if="pending" role="status">Applying Task updates…</p>
            <v-btn v-if="needsRefresh" :disabled="pending" @click="refresh">Refresh Tasks</v-btn>
          </v-card-text>
          <v-card-actions>
            <v-spacer />
            <v-btn :disabled="pending" @click="close">Cancel</v-btn>
            <v-btn type="submit" color="primary" :disabled="!canSubmit" :loading="pending"
              >Apply</v-btn
            >
          </v-card-actions>
        </form>
      </v-card>
    </v-dialog>
    <v-snackbar v-model="snackbar.show" :color="snackbar.color" :timeout="snackbar.timeout">
      {{ snackbar.text }}
      <template #actions><v-btn @click="snackbar.show = false">Close</v-btn></template>
    </v-snackbar>

    <v-dialog aria-label="Create Task" v-model="showCreateDialog" max-width="600">
      <TaskForm :saving="loading" @cancel="showCreateDialog = false" @save="handleCreateTask" />
    </v-dialog>
  </BaseDashboard>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useBulkTaskActions } from '@/composables/useBulkTaskActions'
import { useTaskPermissions } from '@/composables/useTaskPermissions'
import { useActiveCaseStore } from '@/stores/activeCase'
import { useTaskStore } from '@/stores/taskStore'
import { TASK_STATUS_OPTIONS } from '@/constants/tasks'
import TaskForm from '@/components/tasks/TaskForm.vue'
import TaskList from '@/components/tasks/TaskList.vue'
import BaseDashboard from '@/components/BaseDashboard.vue'

const taskStore = useTaskStore()
const { canLead } = useTaskPermissions()

const showCreateDialog = ref(false)
const context = useActiveCaseStore()
const refreshButton = ref(null)
const taskList = ref(null)
let bulkActivator
let bulkCaseId

const loading = computed(() => taskStore.loading)
const error = computed(() => taskStore.error)
const caseTasks = computed(() =>
  taskStore.tasks.filter((task) => task.case_id === context.activeCaseId),
)
const displayedTasks = computed(() => taskList.value?.visibleTasks ?? [])

const {
  selected,
  targetedCount,
  kind,
  value,
  pending,
  feedback,
  usersLoading,
  usersError,
  needsRefresh,
  canAssign,
  canUpdate,
  canSubmit,
  assigneeOptions,
  snackbar,
  open,
  close,
  submit,
  loadUsers,
  refresh,
} = useBulkTaskActions(displayedTasks)

const bulkItems = computed(() => [
  {
    title: 'Assign…',
    icon: 'mdi-account-multiple',
    show: canAssign.value && !pending.value,
    action: () => openBulk('assign'),
  },
  {
    title: 'Change status…',
    icon: 'mdi-progress-check',
    show: canUpdate.value && !pending.value,
    action: () => openBulk('status'),
  },
])

function openBulk(action, event) {
  bulkCaseId = context.activeCaseId
  bulkActivator = event?.currentTarget
  open(action)
}

function restoreBulkFocus() {
  if (kind.value || bulkCaseId !== context.activeCaseId) return
  const target =
    bulkActivator?.isConnected && !bulkActivator.disabled ? bulkActivator : refreshButton.value?.$el
  target?.focus()
}

async function loadTasks() {
  await taskStore.loadTasks()
}

async function handleCreateTask(taskData) {
  if (loading.value) return
  try {
    await taskStore.createTask(taskData)
    showCreateDialog.value = false
    await loadTasks()
  } catch (error) {
    console.error('Failed to create task:', error)
  }
}

onMounted(async () => {
  try {
    await loadTasks()
  } catch (error) {
    console.error('Failed to load data:', error)
  }
})
</script>

<style scoped>
.bulk-bar {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 1000;
}
</style>
