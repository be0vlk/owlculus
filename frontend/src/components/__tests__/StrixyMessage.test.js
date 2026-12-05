import { expect, it, vi } from 'vitest'
import { mountWithVuetify } from './helpers/vuetify'
import StrixyMessage from '@/components/strixy/StrixyMessage.vue'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const label = (message, props = {}) =>
  mountWithVuetify(StrixyMessage, { props: { message, ...props } })
    .find('.message-heading span')
    .text()

it('labels questions copied from a share as another participant', () => {
  const question = { role: 'user', content: 'Q', id: 'm1' }
  expect(label(question)).toBe('You')
  expect(label({ ...question, copied: true })).toBe('Conversation participant')
  expect(label(question, { shared: true })).toBe('Conversation participant')
})

const incomplete = { complete: false, attachment_outcomes: [] }
const notice = 'Some records or attachments were not fully reviewed.'
const answerText = (props) =>
  mountWithVuetify(StrixyMessage, {
    props: {
      message: { role: 'assistant', id: 'a', content: 'A', coverage: incomplete },
      ...props,
    },
  }).text()

it('keeps the incomplete-review sentence on older answers and snapshots', () => {
  expect(answerText({})).toContain(notice)
  expect(answerText({ shared: true })).toContain(notice)
})

it('drops the incomplete-review sentence where the partial line or Continue notice says it', () => {
  const partial = answerText({
    message: { role: 'assistant', id: 'a', content: 'A', coverage: incomplete, partial: true },
  })
  expect(partial).toContain('Partial findings')
  expect(partial).not.toContain(notice)
  expect(answerText({ continueOffered: true })).not.toContain(notice)
})

it('offers a share icon button that emits the message id', async () => {
  const wrapper = mountWithVuetify(StrixyMessage, {
    props: { message: { role: 'assistant', id: 'a', content: 'A' } },
  })
  await wrapper.get('[aria-label="Share through here"]').trigger('click')
  expect(wrapper.emitted('share')).toEqual([['a']])
  await wrapper.setProps({ sharing: true })
  expect(wrapper.get('[aria-label="Share through here"]').attributes('disabled')).toBeDefined()
  await wrapper.setProps({ shared: true })
  expect(wrapper.find('[aria-label="Share through here"]').exists()).toBe(false)
})
