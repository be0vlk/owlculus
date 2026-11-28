import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import CaseTasks from '@/views/cases/CaseTasks.vue'
import {
  button,
  deferred,
  dialog,
  field,
  hoverMenuItem,
  menuItem,
  menuItems,
  rightClick,
  taskRecord,
  taskRow,
  taskWorkflow,
  tickedItems,
} from './helpers/taskWorkflow'

async function table(options) {
  const flow = await taskWorkflow(options)
  const wrapper = flow.mount(CaseTasks, { caseId: 7 })
  flow.store.currentTask = taskRecord()
  await flushPromises()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  return { ...flow, wrapper }
}

const has = (wrapper, label) => wrapper.find(`[aria-label="${label}"]`).exists()

describe('Task list mutation integration', () => {
  it.each([
    ['Admin', false, { create: true, status: true, lead: true, remove: true }],
    ['Investigator', true, { create: true, status: true, lead: true, remove: false }],
    ['Investigator', false, { create: false, status: true, lead: false, remove: false }],
    ['Analyst', false, { create: false, status: false, lead: false, remove: false }],
  ])('limits %s (lead: %s) to the controls the server allows', async (role, lead, allowed) => {
    const flow = await table({ user: { id: 2, role }, lead })
    expect(flow.wrapper.text()).toContain('Review evidence')
    expect(flow.wrapper.findAll('button').some((item) => item.text() === 'New Task')).toBe(
      allowed.create,
    )
    expect(has(flow.wrapper, 'New task title')).toBe(allowed.create)
    expect(has(flow.wrapper, 'Update status for Review evidence')).toBe(allowed.status)
    expect(has(flow.wrapper, 'Mark Review evidence done')).toBe(allowed.status)
    expect(has(flow.wrapper, 'Assign Review evidence')).toBe(allowed.lead)
    expect(has(flow.wrapper, 'Priority for Review evidence')).toBe(allowed.lead)
    expect(has(flow.wrapper, 'Due date for Review evidence')).toBe(allowed.lead)
    expect(has(flow.wrapper, 'Delete Review evidence')).toBe(allowed.remove)
    expect(flow.writes()).toEqual([])
  })

  it('waits for status acknowledgement, preserves a rejection, retries, and undoes', async () => {
    const flow = await table()
    await button(flow.wrapper, 'Update status for Review evidence').trigger('click')
    await flushPromises()
    const pending = deferred()
    flow.mutations.push(pending.promise)
    await menuItem('Completed')
    expect(flow.writes()[0]).toEqual({
      method: 'put',
      url: '/api/tasks/42/status',
      params: { status: 'completed' },
      data: null,
    })
    expect(flow.store.currentTask.status).toBe('not_started')
    expect(document.body.textContent).not.toContain('Completed “Review evidence”')
    pending.resolve({ status: 500, detail: 'Status service unavailable' })
    await flushPromises()
    expect(document.body.textContent).toContain('Status service unavailable')
    expect(flow.store.tasks[0].status).toBe('not_started')

    flow.mutations.push({ data: taskRecord({ status: 'completed' }) })
    await button(flow.wrapper, 'Mark Review evidence done').trigger('click')
    await flushPromises()
    expect(flow.writes()[1].params).toEqual({ status: 'completed' })
    expect(flow.store.currentTask.status).toBe('completed')
    expect(flow.store.tasks[0].status).toBe('completed')
    expect(document.body.textContent).toContain('Completed “Review evidence”')
  })

  it('reverts a status change from the undo action', async () => {
    const flow = await table()
    flow.mutations.push({ data: taskRecord({ status: 'in_progress' }) })
    await button(flow.wrapper, 'Update status for Review evidence').trigger('click')
    await flushPromises()
    await menuItem('In Progress')
    expect(document.body.textContent).toContain('Moved “Review evidence” to In Progress')
    flow.mutations.push({ data: taskRecord() })
    const undo = [...document.querySelectorAll('.v-snackbar button')].find(
      (item) => item.textContent.trim() === 'Undo',
    )
    undo.click()
    await flushPromises()
    expect(flow.writes().map((write) => write.params)).toEqual([
      { status: 'in_progress' },
      { status: 'not_started' },
    ])
    expect(flow.store.tasks[0].status).toBe('not_started')
    expect(document.body.textContent).toContain('Change undone')
  })

  it.each([403, 500])(
    'retains denied assignment (%s), reports feedback, and supports assign/unassign retry',
    async (status) => {
      const flow = await table({
        user: { id: 2, role: status === 403 ? 'Investigator' : 'Admin' },
        lead: true,
      })
      await button(flow.wrapper, 'Assign Review evidence').trigger('click')
      await flushPromises()
      flow.mutations.push({ status, detail: 'Assignment unavailable' })
      await menuItem('new-owner')
      expect(flow.store.tasks[0].assigned_to_id).toBe(9)
      expect(flow.store.currentTask.assigned_to_id).toBe(9)
      expect(document.body.textContent).toContain(
        status === 403 ? 'Only admins and case leads can assign tasks.' : 'Assignment unavailable',
      )
      const saved = taskRecord({
        assigned_to_id: 10,
        assigned_to: { id: 10, username: 'new-owner' },
      })
      flow.mutations.push({ data: saved })
      await button(flow.wrapper, 'Assign Review evidence').trigger('click')
      await flushPromises()
      await menuItem('new-owner')
      expect(flow.store.tasks[0]).toEqual(saved)
      expect(flow.store.currentTask).toEqual(saved)
      expect(flow.writes()[1]).toEqual({
        method: 'post',
        url: '/api/tasks/42/assign',
        data: null,
        params: { user_id: 10 },
      })
      expect(document.body.textContent).toContain('Assigned “Review evidence” to new-owner')
      flow.mutations.push({ data: taskRecord({ assigned_to_id: null, assigned_to: null }) })
      await button(flow.wrapper, 'Assign Review evidence').trigger('click')
      await flushPromises()
      await menuItem('Unassign')
      expect(flow.writes()[2].params).toEqual({ user_id: null })
      expect(flow.store.currentTask.assigned_to_id).toBeNull()
      expect(flow.store.tasks[0].assigned_to).toBeNull()
    },
  )

  it('reports a denied status transition without changing the acknowledged Task', async () => {
    const flow = await table({ user: { id: 2, role: 'Investigator' } })
    await button(flow.wrapper, 'Update status for Review evidence').trigger('click')
    await flushPromises()
    flow.mutations.push({ status: 403, detail: 'Forbidden' })
    await menuItem('Blocked')
    expect(document.body.textContent).toContain('You do not have permission to update this task')
    expect(flow.store.tasks[0]).toEqual(taskRecord())
    expect(flow.store.currentTask).toEqual(taskRecord())
  })

  it('saves priority and due date through the task update endpoint', async () => {
    const flow = await table()
    flow.mutations.push({ data: taskRecord({ priority: 'high' }) })
    await button(flow.wrapper, 'Priority for Review evidence').trigger('click')
    await flushPromises()
    await menuItem('High')
    flow.mutations.push({ data: taskRecord({ priority: 'high', due_date: null }) })
    await button(flow.wrapper, 'Due date for Review evidence').trigger('click')
    await flushPromises()
    const date = document.querySelector('.v-overlay--active input[type="date"]')
    date.value = '2026-12-01'
    date.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(flow.writes()).toEqual([
      { method: 'put', url: '/api/tasks/42', params: undefined, data: { priority: 'high' } },
      {
        method: 'put',
        url: '/api/tasks/42',
        params: undefined,
        data: { due_date: '2026-12-01T00:00:00.000Z' },
      },
    ])
    expect(flow.store.tasks[0].priority).toBe('high')
  })

  it('quick-adds a titled task and keeps the title when creation fails', async () => {
    const flow = await table()
    const input = flow.wrapper.get('[aria-label="New task title"]')
    await input.setValue('Pull WHOIS history')
    flow.mutations.push({ status: 500, detail: 'Create unavailable' })
    await flow.wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(document.body.textContent).toContain('Create unavailable')
    expect(input.element.value).toBe('Pull WHOIS history')
    flow.mutations.push({ data: taskRecord({ id: 44, title: 'Pull WHOIS history' }) })
    await flow.wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(flow.writes()[1]).toMatchObject({
      method: 'post',
      url: '/api/tasks/',
      data: {
        case_id: 7,
        title: 'Pull WHOIS history',
        description: '',
        priority: 'medium',
        assigned_to_id: null,
        due_date: null,
      },
    })
    expect(input.element.value).toBe('')
    expect(flow.wrapper.text()).toContain('Pull WHOIS history')
  })

  it('cancels deletion without HTTP, then removes only the confirmed Task after acknowledgement', async () => {
    const flow = await table()
    await button(flow.wrapper, 'Delete Review evidence').trigger('click')
    await flushPromises()
    await button(dialog('Confirm Deletion'), 'Cancel').trigger('click')
    await flushPromises()
    expect(flow.writes()).toEqual([])
    await button(flow.wrapper, 'Delete Review evidence').trigger('click')
    await flushPromises()
    const pending = deferred()
    flow.mutations.push(pending.promise)
    await button(dialog('Confirm Deletion'), 'Delete').trigger('click')
    await flushPromises()
    expect(flow.store.tasks).toHaveLength(2)
    pending.resolve({ data: { message: 'Deleted' } })
    await flushPromises()
    expect(flow.writes()).toEqual([
      { method: 'delete', url: '/api/tasks/42', params: undefined, data: null },
    ])
    expect(flow.store.tasks.map((task) => task.id)).toEqual([43])
    expect(flow.store.currentTask).toBeNull()
    expect(flow.wrapper.text()).not.toContain('Review evidence')
  })

  it('reports a rejected delete, retains state, and allows a fresh confirmation to retry', async () => {
    const flow = await table()
    await button(flow.wrapper, 'Delete Review evidence').trigger('click')
    await flushPromises()
    flow.mutations.push({ status: 500, detail: 'Deletion unavailable' })
    await button(dialog('Confirm Deletion'), 'Delete').trigger('click')
    await flushPromises()
    expect(flow.store.tasks).toHaveLength(2)
    expect(flow.store.currentTask).toEqual(taskRecord())
    expect(document.body.textContent).toContain('Deletion unavailable')
    await button(flow.wrapper, 'Delete Review evidence').trigger('click')
    await flushPromises()
    flow.mutations.push({ data: { message: 'Deleted' } })
    await button(dialog('Confirm Deletion'), 'Delete').trigger('click')
    await flushPromises()
    expect(flow.store.tasks.map((task) => task.id)).toEqual([43])
    expect(flow.writes()).toHaveLength(2)
  })

  it('creates a task from the New Task form without a description', async () => {
    const flow = await table()
    await button(flow.wrapper, 'New Task').trigger('click')
    await flushPromises()
    const form = dialog('Create Task')
    await field(form, 'Title').setValue('Archive the forum thread')
    flow.mutations.push({ data: taskRecord({ id: 44, title: 'Archive the forum thread' }) })
    await form.get('form').trigger('submit')
    await flushPromises()
    expect(flow.writes()[0]).toMatchObject({
      method: 'post',
      url: '/api/tasks/',
      data: { case_id: 7, title: 'Archive the forum thread', description: '' },
    })
    expect(flow.requests.at(-1)).toMatchObject({ method: 'get', url: '/api/tasks/' })
  })

  it('hides completed tasks until their group is expanded', async () => {
    const flow = await table()
    flow.store.tasks[1] = taskRecord({ id: 43, title: 'Other task', status: 'completed' })
    await flushPromises()
    expect(flow.wrapper.text()).not.toContain('Other task')
    await button(flow.wrapper, 'Completed1').trigger('click')
    expect(flow.wrapper.text()).toContain('Other task')
    await button(flow.wrapper, 'Not Started1').trigger('click')
    expect(flow.wrapper.text()).not.toContain('Review evidence')
  })

  it('opens the description in place and links to the full task page', async () => {
    const flow = await table()
    await button(flow.wrapper, 'Review evidence').trigger('click')
    await flushPromises()
    expect(flow.wrapper.text()).toContain('Read the report')
    expect(flow.wrapper.get('a[href="/case/7/tasks/42"]').text()).toContain('Full details')
  })
})

describe('Task row context menu', () => {
  it.each([
    ['Admin', false, ['Open', 'Status', 'Priority', 'Assign to', 'Due date…', 'Delete']],
    ['Investigator', true, ['Open', 'Status', 'Priority', 'Assign to', 'Due date…']],
    ['Investigator', false, ['Open', 'Status']],
    ['Analyst', false, ['Open']],
  ])('offers %s (lead: %s) only the row actions they can take', async (role, lead, items) => {
    const flow = await table({ user: { id: 2, role }, lead })
    const event = rightClick(taskRow(flow.wrapper, 'Review evidence'))
    await flushPromises()
    expect(event.defaultPrevented).toBe(true)
    expect(menuItems()).toEqual(items)
    expect(flow.wrapper.text()).not.toContain('Read the report')
    expect(flow.writes()).toEqual([])
  })

  it('opens the row in place from Open', async () => {
    const flow = await table()
    rightClick(taskRow(flow.wrapper, 'Review evidence'))
    await flushPromises()
    await menuItem('Open')
    expect(flow.wrapper.text()).toContain('Read the report')
  })

  it('ticks the current status, saves the picked one, and undoes it', async () => {
    const flow = await table()
    rightClick(taskRow(flow.wrapper, 'Review evidence'))
    await flushPromises()
    await hoverMenuItem('Status')
    expect(tickedItems()).toEqual(['Not Started'])
    flow.mutations.push({ data: taskRecord({ status: 'in_progress' }) })
    await menuItem('In Progress')
    expect(document.body.textContent).toContain('Moved “Review evidence” to In Progress')
    flow.mutations.push({ data: taskRecord() })
    ;[...document.querySelectorAll('.v-snackbar button')]
      .find((item) => item.textContent.trim() === 'Undo')
      .click()
    await flushPromises()
    expect(flow.writes().map((write) => write.params)).toEqual([
      { status: 'in_progress' },
      { status: 'not_started' },
    ])
    expect(flow.store.tasks[0].status).toBe('not_started')
  })

  it('sets priority and assignee from submenus that tick the current value', async () => {
    const flow = await table()
    rightClick(taskRow(flow.wrapper, 'Review evidence'))
    await flushPromises()
    await hoverMenuItem('Priority')
    expect(tickedItems()).toEqual(['Medium'])
    flow.mutations.push({ data: taskRecord({ priority: 'high' }) })
    await menuItem('High')
    expect(document.body.textContent).toContain('Priority set to High')

    rightClick(taskRow(flow.wrapper, 'Review evidence'))
    await flushPromises()
    await hoverMenuItem('Assign to')
    expect(tickedItems()).toEqual(['assignee'])
    flow.mutations.push({
      data: taskRecord({ assigned_to_id: 10, assigned_to: { id: 10, username: 'new-owner' } }),
    })
    await menuItem('new-owner')
    expect(flow.writes()).toEqual([
      { method: 'put', url: '/api/tasks/42', params: undefined, data: { priority: 'high' } },
      { method: 'post', url: '/api/tasks/42/assign', params: { user_id: 10 }, data: null },
    ])
    expect(document.body.textContent).toContain('Assigned “Review evidence” to new-owner')
  })

  it('opens the row due date picker from Due date…', async () => {
    const flow = await table()
    rightClick(taskRow(flow.wrapper, 'Review evidence'))
    await flushPromises()
    await menuItem('Due date…')
    const date = document.querySelector('.v-overlay--active input[type="date"]')
    expect(date).not.toBeNull()
    flow.mutations.push({ data: taskRecord({ due_date: '2026-12-01T00:00:00Z' }) })
    date.value = '2026-12-01'
    date.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(flow.writes()).toEqual([
      {
        method: 'put',
        url: '/api/tasks/42',
        params: undefined,
        data: { due_date: '2026-12-01T00:00:00.000Z' },
      },
    ])
  })

  it('deletes through the usual confirmation', async () => {
    const flow = await table()
    rightClick(taskRow(flow.wrapper, 'Review evidence'))
    await flushPromises()
    await menuItem('Delete')
    flow.mutations.push({ data: { message: 'Deleted' } })
    await button(dialog('Confirm Deletion'), 'Delete').trigger('click')
    await flushPromises()
    expect(flow.writes()).toEqual([
      { method: 'delete', url: '/api/tasks/42', params: undefined, data: null },
    ])
  })

  it('keeps the browser menu in the search field and the quick-add input', async () => {
    const flow = await table()
    for (const target of [
      flow.wrapper.get('[aria-label="New task title"]'),
      flow.wrapper.get('.task-search input'),
    ]) {
      expect(rightClick(target).defaultPrevented).toBe(false)
    }
    await flushPromises()
    expect(menuItems()).toEqual([])
  })
})
