import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import ContextMenuHost from '@/components/ContextMenuHost.vue'
import { useContextMenu } from '@/composables/useContextMenu'
import { menuItems, mountWithVuetify, rightClick, tickedItems } from './helpers/vuetify'

function mountRows(items) {
  const picked = vi.fn()
  const wrapper = mountWithVuetify(
    {
      components: { ContextMenuHost },
      setup() {
        const { open } = useContextMenu()
        return {
          row: (event, label) => open(event, items(label, picked)),
        }
      },
      template: `<v-app>
        <div class="row" @contextmenu="row($event, 'first')">First <input aria-label="Note" />
          <span contenteditable="true" class="editor">Rich</span></div>
        <div class="row" @contextmenu="row($event, 'second')">Second</div>
        <div class="blank">Blank</div>
        <ContextMenuHost />
      </v-app>`,
    },
    { attachTo: document.body },
  )
  return { wrapper, picked }
}

const openAndHidden = (label, picked) => [
  { title: `Open ${label}`, action: () => picked(label) },
  { title: 'Hidden', show: false, action: () => picked('hidden') },
]

describe('shared context menu host', () => {
  it('opens with the visible items and runs the picked one', async () => {
    const { wrapper, picked } = mountRows(openAndHidden)
    const event = rightClick(wrapper.findAll('.row')[0].element, { x: 120, y: 80 })
    await flushPromises()
    expect(event.defaultPrevented).toBe(true)
    expect(menuItems()).toEqual(['Open first'])
    document.querySelector('.v-overlay--active .v-list-item').click()
    await flushPromises()
    expect(picked).toHaveBeenCalledWith('first')
  })

  it('shows a disabled item without running it', async () => {
    const { wrapper, picked } = mountRows((label, pick) => [
      { title: 'Busy', disabled: true, action: () => pick(label) },
    ])
    rightClick(wrapper.findAll('.row')[0].element)
    await flushPromises()
    expect(menuItems()).toEqual(['Busy'])
    document.querySelector('.v-overlay--active .v-list-item').click()
    await flushPromises()
    expect(picked).not.toHaveBeenCalled()
  })

  it('replaces an open menu when another row is right-clicked', async () => {
    const { wrapper } = mountRows(openAndHidden)
    rightClick(wrapper.findAll('.row')[0].element)
    await flushPromises()
    rightClick(wrapper.findAll('.row')[1].element)
    await flushPromises()
    expect(menuItems()).toEqual(['Open second'])
  })

  it('ticks the current value in a submenu', async () => {
    const { wrapper, picked } = mountRows((label, pick) => [
      {
        title: 'Status',
        children: [
          { title: 'Open', active: true, action: () => pick('open') },
          { title: 'Closed', action: () => pick('closed') },
        ],
      },
    ])
    rightClick(wrapper.findAll('.row')[0].element)
    await flushPromises()
    document.querySelector('.v-overlay--active .v-list-item').click()
    await flushPromises()
    expect(tickedItems()).toEqual(['Open'])
    ;[...document.querySelectorAll('.v-overlay--active .v-list-item')]
      .find((el) => el.textContent.trim() === 'Closed')
      .click()
    await flushPromises()
    expect(picked).toHaveBeenCalledWith('closed')
  })

  it.each([
    ['an input', (wrapper) => wrapper.get('input').element],
    ['a contenteditable editor', (wrapper) => wrapper.get('.editor').element],
  ])('leaves the browser menu inside %s', async (_, target) => {
    const { wrapper } = mountRows(openAndHidden)
    const event = rightClick(target(wrapper))
    await flushPromises()
    expect(event.defaultPrevented).toBe(false)
    expect(menuItems()).toEqual([])
  })

  it('leaves the browser menu over highlighted text', async () => {
    const { wrapper } = mountRows(openAndHidden)
    const row = wrapper.findAll('.row')[1].element
    window.getSelection().selectAllChildren(row)
    const event = rightClick(row)
    await flushPromises()
    expect(event.defaultPrevented).toBe(false)
    expect(menuItems()).toEqual([])
    window.getSelection().removeAllRanges()
  })

  it('leaves the browser menu on targets without a menu and when every item is hidden', async () => {
    const { wrapper } = mountRows(() => [{ title: 'Nope', show: false }])
    const blank = rightClick(wrapper.get('.blank').element)
    const hidden = rightClick(wrapper.findAll('.row')[0].element)
    await flushPromises()
    expect(blank.defaultPrevented).toBe(false)
    expect(hidden.defaultPrevented).toBe(false)
    expect(menuItems()).toEqual([])
  })

  it('anchors a keyboard-opened menu under its button instead of the pointer', () => {
    const button = document.createElement('button')
    button.getBoundingClientRect = () => ({ left: 300, bottom: 140 })
    const { open, state, close } = useContextMenu()
    button.addEventListener('click', (event) => open(event, [{ title: 'Rename' }]))
    button.dispatchEvent(new MouseEvent('click', { detail: 0 }))
    expect([state.x, state.y]).toEqual([300, 140])
    button.dispatchEvent(new MouseEvent('click', { detail: 1, clientX: 12, clientY: 34 }))
    expect([state.x, state.y]).toEqual([12, 34])
    button.addEventListener('contextmenu', (event) => open(event, [{ title: 'Rename' }]))
    button.dispatchEvent(
      new MouseEvent('contextmenu', { cancelable: true, clientX: 56, clientY: 78 }),
    )
    expect([state.x, state.y]).toEqual([56, 78])
    close()
  })
})
