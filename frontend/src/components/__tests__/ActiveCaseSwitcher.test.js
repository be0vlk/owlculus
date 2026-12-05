import { shallowMount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'
import ActiveCaseSwitcher from '../ActiveCaseSwitcher.vue'
import { useActiveCaseStore } from '../../stores/activeCase'
import { useAuthStore } from '../../stores/auth'
import { caseService } from '../../services/case'
import { createTestVuetify, mountWithVuetify } from './helpers/vuetify'

vi.mock('../../services/case', () => ({ caseService: { getCases: vi.fn() } }))
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  setActivePinia(createPinia())
  useAuthStore().user = { role: 'Investigator' }
})

it('announces loading and an empty accessible-case list with assignment guidance', async () => {
  let finish
  caseService.getCases.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  const store = useActiveCaseStore()
  const pending = store.initialize()
  const wrapper = shallowMount(ActiveCaseSwitcher, { global: { plugins: [createTestVuetify()] } })
  expect(wrapper.get('[role="status"]').text()).toContain('Loading cases')
  finish([])
  await pending
  await flushPromises()
  expect(wrapper.text()).toContain('No accessible cases')
  expect(wrapper.text()).toContain('Contact an administrator')
})

it('shows failed resolution and offers a retry', async () => {
  caseService.getCases.mockRejectedValue(new Error('offline'))
  await useActiveCaseStore().initialize()
  const wrapper = shallowMount(ActiveCaseSwitcher, {
    global: {
      plugins: [createTestVuetify()],
      stubs: {
        VBtn: { template: '<button><slot /></button>' },
      },
    },
  })
  expect(wrapper.get('[role="alert"]').text()).toContain('Unable to load accessible cases')
  caseService.getCases.mockResolvedValue([])
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('No accessible cases')
})

const cases = [
  { id: 1, case_number: '2609-01', title: 'Missing person investigation', status: 'Open' },
  { id: 2, case_number: '2609-02', title: 'Corporate fraud investigation', status: 'Open' },
  { id: 3, case_number: '2609-03', title: 'Archived theft investigation', status: 'Closed' },
]

async function mountResolvedSwitcher(activeId = 1) {
  caseService.getCases.mockResolvedValue(cases)
  await useActiveCaseStore().initialize(activeId)
  return mountWithVuetify(ActiveCaseSwitcher, { attachTo: document.body })
}

it('prevents free text entry and switches to an existing case from the menu', async () => {
  const wrapper = await mountResolvedSwitcher()
  const input = wrapper.get('input:not([type="hidden"])')
  await input.setValue('A made-up case')
  expect(input.element.value).not.toContain('A made-up case')
  expect(useActiveCaseStore().activeCaseId).toBe(1)

  await wrapper.get('.v-field').trigger('mousedown')
  await flushPromises()
  const option = [...document.querySelectorAll('.v-list-item')].find((element) =>
    element.textContent.includes(cases[1].title),
  )
  expect(option).toBeTruthy()
  expect(option.textContent).toContain(cases[1].case_number)
  expect(option.textContent).not.toContain(cases[1].status)
  option.click()
  await flushPromises()

  expect(useActiveCaseStore().activeCaseId).toBe(2)
  expect(wrapper.get('.active-case-summary').text()).toContain(cases[1].case_number)
  expect(wrapper.get('.active-case-summary').text()).toContain(cases[1].title)
  expect(wrapper.find('.active-case-summary .v-chip').exists()).toBe(false)
  expect(wrapper.get('[aria-live="polite"]').text()).toContain(cases[1].title)
})

async function openMenuTitles(wrapper) {
  await wrapper.get('.v-field').trigger('mousedown')
  await flushPromises()
  return [...document.querySelectorAll('.v-list-item')].map((element) => element.textContent)
}

it('leaves closed cases out of the menu', async () => {
  const titles = await openMenuTitles(await mountResolvedSwitcher())
  expect(titles.some((text) => text.includes(cases[1].title))).toBe(true)
  expect(titles.some((text) => text.includes(cases[2].title))).toBe(false)
})

it('orders the menu by case number', async () => {
  caseService.getCases.mockResolvedValue([
    { id: 4, case_number: '2610-10', title: 'Tenth', status: 'Open' },
    { id: 5, case_number: '2610-02', title: 'Second', status: 'Open' },
    { id: 6, case_number: '2609-05', title: 'Earlier month', status: 'Open' },
  ])
  await useActiveCaseStore().initialize(4)
  const wrapper = mountWithVuetify(ActiveCaseSwitcher, { attachTo: document.body })
  const titles = await openMenuTitles(wrapper)
  expect(titles.map((text) => text.match(/\d{4}-\d+/)[0])).toEqual([
    '2609-05',
    '2610-02',
    '2610-10',
  ])
})

it('keeps a closed active case shown as the current selection', async () => {
  const wrapper = await mountResolvedSwitcher(3)
  expect(wrapper.get('.active-case-summary').text()).toContain(cases[2].title)
  expect(wrapper.get('.active-case-summary').text()).toContain('Closed')
  const titles = await openMenuTitles(wrapper)
  expect(titles.some((text) => text.includes(cases[2].title))).toBe(true)
})

it('opens with the keyboard and dismisses without changing the active case', async () => {
  const wrapper = await mountResolvedSwitcher()
  const input = wrapper.get('input:not([type="hidden"])')
  input.element.focus()
  await input.trigger('keydown', { key: 'ArrowDown' })
  await flushPromises()
  expect(input.attributes('aria-expanded')).toBe('true')

  await input.trigger('keydown', { key: 'Escape' })
  await flushPromises()
  expect(input.attributes('aria-expanded')).toBe('false')
  expect(useActiveCaseStore().activeCaseId).toBe(1)
})

it('disables switching while the accessible cases are being refreshed', async () => {
  const wrapper = await mountResolvedSwitcher()
  useActiveCaseStore().refreshing = true
  await flushPromises()
  expect(wrapper.get('input:not([type="hidden"])').element.disabled).toBe(true)
})
