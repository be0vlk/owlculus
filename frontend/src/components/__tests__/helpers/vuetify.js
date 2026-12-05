import { afterEach, beforeEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import * as directives from 'vuetify/directives'
import { defaults } from '@/plugins/vuetify'

const wrappers = []

beforeEach(() => {
  document.elementsFromPoint ??= () => []
  vi.stubGlobal('visualViewport', new EventTarget())
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

export const createTestVuetify = () =>
  createVuetify({ components, directives, defaults, theme: false })

export function mountWithVuetify(component, options = {}) {
  const wrapper = mount(component, {
    ...options,
    global: {
      ...options.global,
      plugins: [...(options.global?.plugins || []), createTestVuetify()],
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

export function rightClick(target, { x = 40, y = 60 } = {}) {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  })
  ;(target.element ?? target).dispatchEvent(event)
  return event
}

export function menuItems() {
  return [...document.querySelectorAll('.v-overlay--active .v-list-item')].map((el) =>
    el.textContent.trim(),
  )
}

export async function pickMenuItem(label) {
  ;[...document.querySelectorAll('.v-overlay--active .v-list-item')]
    .find((el) => el.textContent.trim() === label)
    .click()
  await flushPromises()
}

export async function hoverMenuItem(label) {
  const item = [...document.querySelectorAll('.v-overlay--active .v-list-item')].find(
    (el) => el.textContent.trim() === label,
  )
  if (!item) throw new Error(`Missing menu item ${label}`)
  item.dispatchEvent(new MouseEvent('mouseenter'))
  // Past VMenu's 300 ms open delay.
  await new Promise((resolve) => setTimeout(resolve, 350))
  await flushPromises()
}

export function tickedItems() {
  return [...document.querySelectorAll('.v-overlay--active [aria-checked="true"]')].map((el) =>
    el.textContent.trim(),
  )
}
