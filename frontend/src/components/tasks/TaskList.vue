<template>
  <v-card variant="outlined">
    <div class="d-flex flex-wrap align-center ga-3 pa-4">
      <v-btn-toggle v-model="scope" density="compact" mandatory variant="outlined" divided>
        <v-btn value="me">My tasks · {{ counts.me }}</v-btn>
        <v-btn value="unassigned">Unassigned · {{ counts.unassigned }}</v-btn>
        <v-btn value="all">All · {{ counts.all }}</v-btn>
      </v-btn-toggle>
      <v-spacer />
      <v-text-field
        v-model="search"
        density="compact"
        hide-details
        clearable
        label="Search tasks..."
        prepend-inner-icon="mdi-magnify"
        class="task-search"
      />
    </div>

    <template v-if="canLead">
      <v-divider />
      <form class="d-flex flex-wrap align-center ga-1 px-4 py-2" @submit.prevent="quickAdd">
        <v-icon icon="mdi-plus" class="text-medium-emphasis me-1" />
        <input
          ref="quickAddInput"
          v-model="draft.title"
          class="quick-add flex-grow-1 py-2"
          aria-label="New task title"
          placeholder="Add a task, press Enter"
          :disabled="adding"
          @keydown.esc="resetDraft"
        />

        <v-menu>
          <template #activator="{ props: menu }">
            <v-btn v-bind="menu" size="small" variant="text" prepend-icon="mdi-account">
              {{ draftAssignee }}
            </v-btn>
          </template>
          <v-list density="compact" role="menu">
            <v-list-item
              role="menuitem"
              v-for="user in members"
              :key="user.id"
              :title="user.id === me?.id ? `${user.username} (me)` : user.username"
              @click="draft.assigned_to_id = user.id"
            />
            <v-list-item title="Unassigned" @click="draft.assigned_to_id = null" />
          </v-list>
        </v-menu>

        <v-menu>
          <template #activator="{ props: menu }">
            <v-btn
              v-bind="menu"
              size="small"
              variant="text"
              :prepend-icon="TASK_PRIORITY_ICONS[draft.priority]"
            >
              {{ TASK_PRIORITY_LABELS[draft.priority] }}
            </v-btn>
          </template>
          <v-list density="compact" role="menu">
            <v-list-item
              role="menuitem"
              v-for="opt in TASK_PRIORITY_OPTIONS"
              :key="opt.value"
              :prepend-icon="TASK_PRIORITY_ICONS[opt.value]"
              :title="opt.title"
              @click="draft.priority = opt.value"
            />
          </v-list>
        </v-menu>

        <v-menu :close-on-content-click="false">
          <template #activator="{ props: menu }">
            <v-btn v-bind="menu" size="small" variant="text" prepend-icon="mdi-calendar">
              {{ dueLabel(draft.due_date) || 'Due date' }}
            </v-btn>
          </template>
          <DueDatePicker :value="draft.due_date" @pick="draft.due_date = $event" />
        </v-menu>

        <v-btn
          type="submit"
          size="small"
          color="primary"
          variant="flat"
          :disabled="!draft.title.trim()"
          :loading="adding"
        >
          Add
        </v-btn>
      </form>
    </template>

    <v-divider />

    <div class="task-grid text-body-small text-medium-emphasis px-4 py-2">
      <div class="select-all">
        <v-checkbox-btn
          v-if="showSelect && canUpdateStatus"
          :model-value="allSelected"
          :indeterminate="selected.length > 0 && !allSelected"
          :disabled="!selectable.length"
          density="compact"
          aria-label="Select all tasks"
          @update:model-value="selectAll"
        />
      </div>
      <span />
      <span>Title</span>
      <span>Status</span>
      <span>Priority</span>
      <span>Due</span>
      <span>Assignee</span>
      <span />
    </div>

    <v-progress-linear v-if="loading && !tasks.length" indeterminate />

    <div v-if="!visibleTasks.length && !loading" class="text-center pa-12">
      <v-icon class="mb-4" color="grey-lighten-1" icon="mdi-format-list-checks" size="64" />
      <h3 class="text-title-large font-weight-medium mb-2">{{ empty.title }}</h3>
      <p class="text-body-medium text-medium-emphasis">{{ empty.message }}</p>
    </div>

    <section v-for="group in visibleTasks.length ? groups : []" :key="group.status">
      <v-divider />
      <button
        type="button"
        class="group-head d-flex align-center ga-2 px-4 py-2 w-100"
        :aria-expanded="!collapsed[group.status]"
        @click="toggleGroup(group)"
      >
        <v-icon
          size="small"
          :icon="collapsed[group.status] ? 'mdi-chevron-right' : 'mdi-chevron-down'"
        />
        <span class="text-title-small font-weight-bold">
          {{ TASK_STATUS_LABELS[group.status] }}
        </span>
        <span class="text-medium-emphasis">{{ group.tasks.length }}</span>
      </button>

      <template v-if="!collapsed[group.status]">
        <div
          v-for="task in group.tasks"
          :key="task.id"
          class="task-wrap"
          :class="{ selected: selected.includes(task.id) }"
        >
          <div class="task-grid align-center px-4" @contextmenu="onRowMenu($event, task)">
            <div>
              <v-checkbox-btn
                v-if="showSelect && canUpdateStatus"
                :model-value="selected.includes(task.id)"
                density="compact"
                class="row-select"
                :class="{ visible: selected.length }"
                :aria-label="`Select ${task.title}`"
                @update:model-value="toggleSelect(task.id)"
              />
            </div>

            <v-btn
              v-if="canUpdateStatus"
              icon
              size="small"
              variant="text"
              :aria-label="isDone(task) ? `Reopen ${task.title}` : `Mark ${task.title} done`"
              @click="toggleDone(task)"
            >
              <v-icon :icon="isDone(task) ? 'mdi-check-circle' : 'mdi-circle-outline'" />
              <v-tooltip activator="parent" location="top">
                {{ isDone(task) ? 'Reopen' : 'Mark done' }}
              </v-tooltip>
            </v-btn>
            <v-icon
              v-else
              class="mx-auto text-medium-emphasis"
              :icon="isDone(task) ? 'mdi-check-circle' : 'mdi-circle-outline'"
            />

            <button
              type="button"
              class="task-title text-left py-3"
              :class="{ done: isDone(task) }"
              :aria-expanded="expanded === task.id"
              @click="expanded = expanded === task.id ? null : task.id"
            >
              {{ task.title }}
              <v-icon
                v-if="task.description"
                icon="mdi-text"
                size="x-small"
                class="text-medium-emphasis ms-1"
              />
            </button>

            <v-menu :disabled="!canUpdateStatus">
              <template #activator="{ props: menu }">
                <component
                  :is="canUpdateStatus ? 'button' : 'span'"
                  v-bind="canUpdateStatus ? menu : {}"
                  :type="canUpdateStatus ? 'button' : undefined"
                  class="cell text-body-medium"
                  :class="{ 'text-warning': task.status === TASK_STATUS.BLOCKED }"
                  :aria-label="canUpdateStatus ? `Update status for ${task.title}` : undefined"
                >
                  {{ TASK_STATUS_LABELS[task.status] }}
                </component>
              </template>
              <v-list density="compact" role="menu">
                <v-list-item
                  role="menuitem"
                  v-for="opt in TASK_STATUS_OPTIONS"
                  :key="opt.value"
                  :title="opt.title"
                  :active="task.status === opt.value"
                  @click="setStatus(task, opt.value)"
                />
              </v-list>
            </v-menu>

            <v-menu :disabled="!canLead">
              <template #activator="{ props: menu }">
                <component
                  :is="canLead ? 'button' : 'span'"
                  v-bind="canLead ? menu : {}"
                  :type="canLead ? 'button' : undefined"
                  class="cell text-body-small text-medium-emphasis"
                  :aria-label="canLead ? `Priority for ${task.title}` : undefined"
                >
                  <v-icon size="small" start :icon="TASK_PRIORITY_ICONS[task.priority]" />
                  {{ TASK_PRIORITY_LABELS[task.priority] }}
                </component>
              </template>
              <v-list density="compact" role="menu">
                <v-list-item
                  role="menuitem"
                  v-for="opt in TASK_PRIORITY_OPTIONS"
                  :key="opt.value"
                  :prepend-icon="TASK_PRIORITY_ICONS[opt.value]"
                  :title="opt.title"
                  :active="task.priority === opt.value"
                  @click="setField(task, { priority: opt.value }, `Priority set to ${opt.title}`)"
                />
              </v-list>
            </v-menu>

            <v-menu
              :disabled="!canLead"
              :close-on-content-click="false"
              :model-value="dueOpenTaskId === task.id"
              @update:model-value="dueOpenTaskId = $event ? task.id : null"
            >
              <template #activator="{ props: menu }">
                <component
                  :is="canLead ? 'button' : 'span'"
                  v-bind="canLead ? menu : {}"
                  :type="canLead ? 'button' : undefined"
                  class="cell text-body-medium"
                  :class="{ 'text-medium-emphasis': !task.due_date }"
                  :aria-label="canLead ? `Due date for ${task.title}` : undefined"
                >
                  {{ dueLabel(task.due_date, task) || (canLead ? 'Set date' : '—') }}
                </component>
              </template>
              <DueDatePicker
                :value="task.due_date"
                @pick="setField(task, { due_date: $event }, 'Due date changed')"
              />
            </v-menu>

            <v-menu :disabled="!canLead">
              <template #activator="{ props: menu }">
                <component
                  :is="canLead ? 'button' : 'span'"
                  v-bind="canLead ? menu : {}"
                  :type="canLead ? 'button' : undefined"
                  class="cell assignee text-body-small"
                  :aria-label="canLead ? `Assign ${task.title}` : undefined"
                >
                  <template v-if="task.assigned_to">
                    <v-avatar size="24" variant="tonal" class="me-2">
                      <span class="text-body-small">{{ initials(task.assigned_to) }}</span>
                    </v-avatar>
                    <span class="text-truncate">{{ task.assigned_to.username }}</span>
                  </template>
                  <span v-else class="text-medium-emphasis">Unassigned</span>
                </component>
              </template>
              <v-list density="compact" role="menu">
                <template v-if="isMember && task.assigned_to_id !== me?.id">
                  <v-list-item
                    role="menuitem"
                    title="Assign to me"
                    prepend-icon="mdi-account-arrow-left"
                    @click="assign(task, me.id)"
                  />
                  <v-divider />
                </template>
                <v-list-item
                  role="menuitem"
                  v-for="user in members"
                  :key="user.id"
                  :title="user.username"
                  :active="task.assigned_to_id === user.id"
                  @click="assign(task, user.id)"
                />
                <v-list-item
                  role="menuitem"
                  title="Unassign"
                  prepend-icon="mdi-account-remove-outline"
                  @click="assign(task, null)"
                />
              </v-list>
            </v-menu>

            <v-btn
              v-if="canDelete"
              icon="mdi-delete-outline"
              size="small"
              variant="text"
              class="row-delete"
              :aria-label="`Delete ${task.title}`"
              @click="remove(task)"
            />
            <span v-else />
          </div>

          <div v-if="expanded === task.id" class="expanded pe-4 pb-4">
            <p class="text-body-medium description">
              {{ task.description || 'No description.' }}
            </p>
            <div class="d-flex align-center text-body-small text-medium-emphasis mt-2 ga-4">
              <span v-if="task.assigned_by">Created by {{ task.assigned_by.username }}</span>
              <span v-if="task.completed_by">Completed by {{ task.completed_by.username }}</span>
              <v-spacer />
              <v-btn
                :to="`/case/${task.case_id}/tasks/${task.id}`"
                size="small"
                variant="text"
                append-icon="mdi-arrow-right"
              >
                Full details
              </v-btn>
            </div>
          </div>
        </div>
        <div
          v-if="!group.tasks.length"
          class="empty-group px-4 pb-3 text-medium-emphasis text-body-small"
        >
          No {{ TASK_STATUS_LABELS[group.status].toLowerCase() }} tasks.
        </div>
      </template>
    </section>

    <v-snackbar v-model="notice.show" :color="notice.color" location="bottom end" :timeout="6000">
      {{ notice.text }}
      <template #actions>
        <v-btn v-if="notice.undo" variant="text" @click="undo">Undo</v-btn>
        <v-btn variant="text" @click="notice.show = false">Close</v-btn>
      </template>
    </v-snackbar>

    <ConfirmationDialog ref="confirmDialog" />
  </v-card>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useTaskStore } from '@/stores/taskStore'
import { useTaskPermissions } from '@/composables/useTaskPermissions'
import { useContextMenu } from '@/composables/useContextMenu'
import {
  TASK_PRIORITY,
  TASK_PRIORITY_ICONS,
  TASK_PRIORITY_LABELS,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS,
  TASK_STATUS_LABELS,
  TASK_STATUS_OPTIONS,
} from '@/constants/tasks'
import { dueLabel } from '@/composables/taskDates'
import ConfirmationDialog from '@/components/ConfirmationDialog.vue'
import DueDatePicker from './DueDatePicker.vue'

const props = defineProps({
  tasks: { type: Array, required: true },
  loading: { type: Boolean, default: false },
  showSelect: { type: Boolean, default: false },
  bulkItems: { type: Array, default: () => [] },
})

const selected = defineModel('selected', { type: Array, default: () => [] })

const ORDER = [
  TASK_STATUS.IN_PROGRESS,
  TASK_STATUS.NOT_STARTED,
  TASK_STATUS.BLOCKED,
  TASK_STATUS.COMPLETED,
]
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 }

const taskStore = useTaskStore()
const { me, members, isMember, canUpdateStatus, canLead, canDelete } = useTaskPermissions()

const contextMenu = useContextMenu()

const scope = ref('me')
const search = ref('')
const expanded = ref(null)
const dueOpenTaskId = ref(null)
const adding = ref(false)
const quickAddInput = ref(null)
const confirmDialog = ref(null)
const collapsed = reactive({ [TASK_STATUS.COMPLETED]: true })
const notice = reactive({ show: false, text: '', color: undefined, undo: null })
const draft = reactive(blankDraft())

const inScope = (task, value) =>
  value === 'all' ||
  (value === 'me' && task.assigned_to_id === me.value?.id) ||
  (value === 'unassigned' && !task.assigned_to_id)

const counts = computed(() =>
  Object.fromEntries(
    ['me', 'unassigned', 'all'].map((value) => [
      value,
      props.tasks.filter((task) => !isDone(task) && inScope(task, value)).length,
    ]),
  ),
)

const visibleTasks = computed(() => {
  const query = (search.value || '').toLowerCase()
  return props.tasks.filter(
    (task) =>
      inScope(task, scope.value) &&
      (!query ||
        task.title.toLowerCase().includes(query) ||
        (task.description || '').toLowerCase().includes(query)),
  )
})

const groups = computed(() =>
  ORDER.map((status) => ({
    status,
    tasks: visibleTasks.value
      .filter((task) => task.status === status)
      .sort(
        (a, b) =>
          PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
          (a.due_date ?? '9').localeCompare(b.due_date ?? '9'),
      ),
  })),
)

const selectable = computed(() =>
  groups.value.filter((group) => !collapsed[group.status]).flatMap((group) => group.tasks),
)
const allSelected = computed(
  () =>
    selectable.value.length > 0 &&
    selectable.value.every((task) => selected.value.includes(task.id)),
)

const empty = computed(() => {
  if (search.value) {
    return {
      title: 'No tasks found',
      message: "Try adjusting your search terms to find the task you're looking for.",
    }
  }
  if (scope.value === 'me') {
    return {
      title: 'No tasks assigned to you',
      message: 'Check All or Unassigned to pick up work in this case.',
    }
  }
  if (scope.value === 'unassigned') {
    return { title: 'No unassigned tasks', message: 'Every task in this case has an owner.' }
  }
  return { title: 'No tasks yet', message: 'Add the first task to track work in this case.' }
})

const draftAssignee = computed(() => {
  if (!draft.assigned_to_id) return 'Unassigned'
  if (draft.assigned_to_id === me.value?.id) return 'Me'
  return members.value.find((user) => user.id === draft.assigned_to_id)?.username ?? 'Unassigned'
})

let scopeChosen = false
watch(
  () => props.tasks.length,
  (length) => {
    if (!length || scopeChosen) return
    scopeChosen = true
    if (!counts.value.me) scope.value = 'all'
  },
  { immediate: true },
)

watch([scope, isMember], () => (draft.assigned_to_id = defaultAssignee()), { immediate: true })

function isDone(task) {
  return task.status === TASK_STATUS.COMPLETED
}

function initials(user) {
  return user.username.slice(0, 2).toUpperCase()
}

function errorText(error, action) {
  if (error.response?.status === 403) {
    return action === 'assign'
      ? 'You do not have permission to assign this task. Only admins and case leads can assign tasks.'
      : 'You do not have permission to update this task'
  }
  return error.response?.data?.detail || 'Failed to update task'
}

function notify(text, undo = null, color = undefined) {
  Object.assign(notice, { show: true, text, color, undo })
}

async function save(call, text, revert, action = 'update') {
  try {
    await call()
    notify(text, revert)
  } catch (error) {
    notify(errorText(error, action), null, 'error')
  }
}

function undo() {
  const revert = notice.undo
  notice.show = false
  revert?.()
}

function setStatus(task, status) {
  const previous = task.status
  if (status === previous) return
  return save(
    () => taskStore.updateTaskStatus(task.id, status),
    status === TASK_STATUS.COMPLETED
      ? `Completed “${task.title}”`
      : `Moved “${task.title}” to ${TASK_STATUS_LABELS[status]}`,
    () => save(() => taskStore.updateTaskStatus(task.id, previous), 'Change undone'),
  )
}

function toggleDone(task) {
  return setStatus(task, isDone(task) ? TASK_STATUS.NOT_STARTED : TASK_STATUS.COMPLETED)
}

function setField(task, changes, text) {
  const previous = Object.fromEntries(Object.keys(changes).map((key) => [key, task[key]]))
  return save(
    () => taskStore.updateTask(task.id, changes),
    text,
    () => save(() => taskStore.updateTask(task.id, previous), 'Change undone'),
  )
}

function assign(task, userId) {
  const previous = task.assigned_to_id ?? null
  if (userId === previous) return
  const name = members.value.find((user) => user.id === userId)?.username
  return save(
    () => taskStore.assignTask(task.id, userId),
    name ? `Assigned “${task.title}” to ${name}` : `Unassigned “${task.title}”`,
    () => save(() => taskStore.assignTask(task.id, previous), 'Change undone', null, 'assign'),
    'assign',
  )
}

async function remove(task) {
  try {
    await confirmDialog.value.confirmDelete(`task "${task.title}"`)
  } catch {
    return
  }
  try {
    await taskStore.deleteTask(task.id)
    notify(`Deleted “${task.title}”`)
  } catch (error) {
    notify(error.response?.data?.detail || 'Failed to delete task', null, 'error')
  }
}

function defaultAssignee() {
  return scope.value === 'me' && isMember.value ? me.value.id : null
}

function blankDraft() {
  return {
    title: '',
    priority: TASK_PRIORITY.MEDIUM,
    due_date: null,
    assigned_to_id: defaultAssignee(),
  }
}

function resetDraft() {
  Object.assign(draft, blankDraft())
}

async function quickAdd() {
  const title = draft.title.trim()
  if (!title || adding.value) return
  adding.value = true
  try {
    await taskStore.createTask({ ...draft, title, description: '' })
    notify(`Added “${title}”`)
    resetDraft()
  } catch (error) {
    notify(error.response?.data?.detail || 'Failed to create task', null, 'error')
  } finally {
    adding.value = false
    await nextTick()
    quickAddInput.value?.focus()
  }
}

function toggleGroup(group) {
  collapsed[group.status] = !collapsed[group.status]
  if (!collapsed[group.status]) return
  const hidden = new Set(group.tasks.map((task) => task.id))
  selected.value = selected.value.filter((id) => !hidden.has(id))
}

function toggleSelect(id) {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((item) => item !== id)
    : [...selected.value, id]
}

function selectAll(value) {
  selected.value = value ? selectable.value.map((task) => task.id) : []
}

function rowItems(task) {
  const assignees = [
    ...(isMember.value && task.assigned_to_id !== me.value?.id
      ? [{ title: 'Assign to me', action: () => assign(task, me.value.id) }]
      : []),
    ...members.value.map((user) => ({
      title: user.username,
      active: task.assigned_to_id === user.id,
      action: () => assign(task, user.id),
    })),
    { title: 'Unassign', active: !task.assigned_to_id, action: () => assign(task, null) },
  ]
  return [
    { title: 'Open', icon: 'mdi-arrow-expand', action: () => (expanded.value = task.id) },
    {
      title: 'Status',
      icon: 'mdi-progress-check',
      show: canUpdateStatus.value,
      children: TASK_STATUS_OPTIONS.map((opt) => ({
        title: opt.title,
        active: task.status === opt.value,
        action: () => setStatus(task, opt.value),
      })),
    },
    {
      title: 'Priority',
      icon: 'mdi-flag-outline',
      show: canLead.value,
      children: TASK_PRIORITY_OPTIONS.map((opt) => ({
        title: opt.title,
        active: task.priority === opt.value,
        action: () => setField(task, { priority: opt.value }, `Priority set to ${opt.title}`),
      })),
    },
    { title: 'Assign to', icon: 'mdi-account', show: canLead.value, children: assignees },
    {
      title: 'Due date…',
      icon: 'mdi-calendar',
      show: canLead.value,
      action: () => (dueOpenTaskId.value = task.id),
    },
    {
      title: 'Delete',
      icon: 'mdi-delete-outline',
      show: canDelete.value,
      action: () => remove(task),
    },
  ]
}

function onRowMenu(event, task) {
  const selecting = props.showSelect && canUpdateStatus.value
  const ids = selected.value
  if (selecting && ids.length > 1 && ids.includes(task.id)) {
    contextMenu.open(event, props.bulkItems)
    return
  }
  if (
    contextMenu.open(event, rowItems(task)) &&
    selecting &&
    ids.length &&
    !ids.includes(task.id)
  ) {
    selected.value = [task.id]
  }
}

defineExpose({ visibleTasks })
</script>

<style scoped>
.task-grid {
  display: grid;
  grid-template-columns: 32px 40px minmax(0, 1fr) 120px 100px 110px 160px 40px;
  column-gap: 8px;
}

.task-search {
  max-width: 280px;
}

.quick-add {
  outline: none;
  border: 0;
  color: inherit;
  font-size: 1rem;
  min-width: 200px;
}

.group-head {
  background: rgb(var(--v-theme-surface-light));
  border: 0;
  color: inherit;
  cursor: pointer;
}

.task-wrap + .task-wrap {
  border-top: 1px solid rgb(var(--v-border-color), var(--v-border-opacity));
}

.task-wrap:hover,
.task-wrap.selected {
  background: rgb(var(--v-theme-on-surface), 0.04);
}

.task-title {
  background: none;
  border: 0;
  color: inherit;
  cursor: pointer;
  min-width: 0;
}

.task-title.done {
  text-decoration: line-through;
  opacity: 0.6;
}

.cell {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  background: none;
  border: 0;
  color: inherit;
  text-align: left;
  padding: 4px 0;
}

.cell.text-warning {
  color: rgb(var(--v-theme-warning));
}

button.cell {
  cursor: pointer;
}

button.cell:hover {
  text-decoration: underline;
}

.task-wrap .row-select,
.task-wrap .row-delete {
  opacity: 0;
}

.task-wrap:hover .row-select,
.task-wrap:hover .row-delete,
.task-wrap .row-select:focus-within,
.task-wrap .row-delete:focus-visible,
.task-wrap .row-select.visible {
  opacity: 1;
}

.expanded,
.empty-group {
  padding-left: 96px;
}

.description {
  white-space: pre-wrap;
}

@media (width <= 960px) {
  .task-grid {
    grid-template-columns: 32px 40px minmax(0, 1fr) 110px 100px;
  }

  .task-grid > :nth-child(n + 6) {
    display: none;
  }
}
</style>
