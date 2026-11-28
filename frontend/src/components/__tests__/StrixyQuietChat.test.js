import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { menuItems, mountWithVuetify, pickMenuItem, rightClick } from './helpers/vuetify'
import ContextMenuHost from '../ContextMenuHost.vue'
import StrixyChat from '@/views/StrixyChat.vue'
import { useActiveCaseStore } from '@/stores/activeCase'
import api from '@/services/api'

vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {}, params: {} }),
  useRouter: () => ({ replace: vi.fn() }),
}))
let wrapper, history, transcript
const base = '/api/strixy/cases/2/conversations'
beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  const active = useActiveCaseStore()
  Object.assign(active, { initialized: true, accessibleCases: [{ id: 2, case_number: 'CASE-2' }] })
  active.resolve(2)
  history = []
  transcript = { messages: [], runs: [] }
  api.get.mockImplementation(async (url) => ({
    data: url.endsWith('availability')
      ? { is_configured: true }
      : url.endsWith('/shares')
        ? []
        : url === base
          ? history
          : transcript,
  }))
  api.post.mockImplementation(async (url) => ({
    data: url === base ? { id: 'one' } : { id: 'run', status: 'completed' },
  }))
})
afterEach(() => wrapper?.unmount())
async function mountChat() {
  wrapper?.unmount()
  wrapper = mountWithVuetify(
    {
      components: { StrixyChat, ContextMenuHost },
      template: '<v-app><StrixyChat /><ContextMenuHost /></v-app>',
    },
    { attachTo: document.body },
  )
  await flushPromises()
}
it('starts a new conversation from a prompt without opening a menu', async () => {
  await mountChat()
  expect(wrapper.text()).toContain('Where should we start?')
  expect(wrapper.text()).not.toContain('Focus on records')
  await wrapper.findAll('.strixy-starters button')[0].trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith(base)
  expect(api.post).toHaveBeenCalledWith(`${base}/one/messages`, {
    content: 'Give me a quick briefing on this case.',
  })
})
it('uses the active case without loading a record catalog or asking for scope', async () => {
  await mountChat()
  expect(wrapper.find('[aria-label="Choose sources"]').exists()).toBe(false)
  expect(wrapper.find('select, [role="combobox"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('Entire case')
  expect(api.get.mock.calls.some(([url]) => url.endsWith('/sources'))).toBe(false)
  expect(api.get).toHaveBeenCalledWith(base)
  await wrapper.get('[aria-label="Message input"]').setValue('Which employees share an address?')
  await wrapper.get('[aria-label="Send message"]').trigger('submit')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith(`${base}/one/messages`, {
    content: 'Which employees share an address?',
  })
})
it('keeps Shift+Enter and IME composition from submitting a draft', async () => {
  await mountChat()
  const input = wrapper.get('[aria-label="Message input"]')
  await input.setValue('Two lines')
  await input.trigger('keydown', { key: 'Enter', shiftKey: true })
  await input.trigger('keydown', { key: 'Enter', isComposing: true })
  expect(api.post).not.toHaveBeenCalled()
  await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith(`${base}/one/messages`, { content: 'Two lines' })
})
it('refreshes and searches named history before reopening its transcript', async () => {
  await mountChat()
  history = [{ id: 'one', title: 'Who is Ada?', created_at: '2026-09-12T12:00:00Z' }]
  transcript = {
    messages: [
      { id: 'question', role: 'user', content: 'Who is Ada?', timestamp: '2026-09-12T12:00:00Z' },
    ],
    runs: [],
  }
  await wrapper.get('[aria-label="Conversations"]').trigger('click')
  await flushPromises()
  const dialog = new DOMWrapper(document.body).get('[role="dialog"]')
  expect(dialog.text()).toContain('Who is Ada?')
  await dialog.find('input[type="text"]').setValue('Ada')
  await dialog
    .find('.v-field__clearable button, .v-field__clearable [role="button"]')
    .trigger('click')
  await flushPromises()
  expect(dialog.text()).toContain('Who is Ada?')
  await dialog.find('.v-list-item').trigger('click')
  await flushPromises()
  expect(api.get).toHaveBeenCalledWith(`${base}/one`)
  expect(wrapper.find('.user-message').text()).toContain('Who is Ada?')
})
it.each([
  ['provider_failed', 'Provider returned 429: Rate limited', 'Provider returned 429: Rate limited'],
  ['invalid_citation', null, 'quoted text that isn’t in the case records'],
  ['provider_failed', null, 'Strixy couldn’t finish this reply.'],
])('explains a %s failure', async (error_code, error_detail, shown) => {
  history = [{ id: 'one', title: 'Timeline', created_at: '2026-09-12T12:00:00Z' }]
  transcript = {
    messages: [{ id: 'q', role: 'user', content: 'Timeline', timestamp: '2026-09-12T12:00:00Z' }],
    runs: [{ id: 'run', position: 1, status: 'failed', error_code, error_detail }],
  }
  await mountChat()
  const notice = wrapper.get('.run-notice').text()
  expect(notice).toContain('Strixy couldn’t finish this reply.')
  expect(notice).toContain(shown)
  expect(notice).toContain('Retry analysis')
})
it('keeps the conversation and raises no error when deletion is cancelled', async () => {
  const rejections = []
  const onRejection = (reason) => rejections.push(reason)
  globalThis.process.on('unhandledRejection', onRejection)
  history = [{ id: 'one', title: 'Who is Ada?', created_at: '2026-09-12T12:00:00Z' }]
  await mountChat()
  const body = new DOMWrapper(document.body)
  await wrapper.get('[aria-label="Conversation actions"]').trigger('click')
  await flushPromises()
  await body
    .findAll('.v-list-item')
    .find((item) => item.text() === 'Delete conversation')
    .trigger('click')
  await flushPromises()
  await body
    .get('[aria-label="Delete conversation"]')
    .findAll('button')
    .find((button) => button.text() === 'Cancel')
    .trigger('click')
  await flushPromises()
  globalThis.process.off('unhandledRejection', onRejection)
  expect(api.delete).not.toHaveBeenCalled()
  expect(rejections).toEqual([])
})

async function openKebab(label) {
  await wrapper.get(`[aria-label="${label}"]`).trigger('click')
  await flushPromises()
  return menuItems()
}
async function headerMenu(target) {
  const event = rightClick(target)
  await flushPromises()
  return event
}
it('mirrors the conversation and message kebabs on right-click', async () => {
  await mountChat()
  expect((await headerMenu(wrapper.get('header'))).defaultPrevented).toBe(false)

  history = [{ id: 'one', title: 'Who is Ada?', created_at: '2026-09-12T12:00:00Z' }]
  transcript = {
    messages: [
      { id: 'q', role: 'user', content: 'Who is Ada?', timestamp: '2026-09-12T12:00:00Z' },
      { id: 'a', role: 'assistant', content: 'An analyst.', timestamp: '2026-09-12T12:00:01Z' },
    ],
    runs: [],
  }
  await mountChat()
  const conversation = await openKebab('Conversation actions')
  expect(conversation).toEqual(['Export conversation', 'Delete conversation'])
  expect((await headerMenu(wrapper.get('header h1'))).defaultPrevented).toBe(true)
  expect(menuItems()).toEqual(conversation)

  const answer = wrapper.get('.assistant-message')
  expect((await headerMenu(answer.get('.message-heading'))).defaultPrevented).toBe(true)
  expect(menuItems()).toEqual(['Share through here'])
  await pickMenuItem('Share through here')
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  expect((await headerMenu(answer.get('.message-content p'))).defaultPrevented).toBe(false)

  transcript.runs = [{ id: 'run', position: 1, status: 'completed' }]
  await mountChat()
  expect(await openKebab('Conversation actions')).toContain('Reanalyze current data')
  await headerMenu(wrapper.get('header'))
  expect(menuItems()).toContain('Reanalyze current data')
})

it('shares through a message from its icon button and never keeps a stale target', async () => {
  history = [{ id: 'one', title: 'Who is Ada?', created_at: '2026-09-12T12:00:00Z' }]
  transcript = {
    messages: [
      { id: 'q', role: 'user', content: 'Who is Ada?', timestamp: '2026-09-12T12:00:00Z' },
      { id: 'a', role: 'assistant', content: 'An analyst.', timestamp: '2026-09-12T12:00:01Z' },
    ],
    runs: [],
  }
  await mountChat()
  const body = new DOMWrapper(document.body)
  await wrapper.get('.assistant-message [aria-label="Share through here"]').trigger('click')
  await flushPromises()
  expect(body.get('[role="dialog"]').text()).toContain('Create snapshot')
  await body.get('[aria-label="Close sharing"]').trigger('click')
  await flushPromises()

  wrapper.findComponent(StrixyChat).vm.sharingOpen = true
  await flushPromises()
  const dialog = body.get('[role="dialog"]')
  expect(dialog.text()).toContain('Shared snapshots')
  expect(dialog.text()).not.toContain('Create snapshot')
  expect(dialog.text()).not.toContain('No snapshots have been shared.')
})

it('drops the incomplete-review sentence only from the answer the Continue notice covers', async () => {
  const coverage = { complete: false, attachment_outcomes: [] }
  const turn = (n, position) => [
    { id: `q${n}`, role: 'user', content: `Q${n}`, position, timestamp: '2026-09-12T12:00:00Z' },
    {
      id: `a${n}`,
      role: 'assistant',
      content: `A${n}`,
      position: position + 1,
      coverage,
      timestamp: '2026-09-12T12:00:01Z',
    },
  ]
  history = [{ id: 'one', title: 'Q1', created_at: '2026-09-12T12:00:00Z' }]
  transcript = {
    messages: [...turn(1, 0), ...turn(2, 2)],
    runs: [
      { id: 'r1', position: 0, status: 'completed', source_coverage: coverage },
      { id: 'r2', position: 2, status: 'completed', source_coverage: coverage },
    ],
  }
  await mountChat()
  expect(wrapper.get('.run-notice').text()).toContain('The review is incomplete')
  const answers = wrapper.findAll('.assistant-message')
  expect(answers[0].text()).toContain('not fully reviewed')
  expect(answers[1].text()).not.toContain('not fully reviewed')
})
