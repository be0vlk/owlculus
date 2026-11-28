import { reactive } from 'vue'

const state = reactive({ open: false, key: 0, x: 0, y: 0, items: [] })

const NATIVE_TARGETS =
  'input:not([type="checkbox"], [type="radio"]), textarea, select, [contenteditable]:not([contenteditable="false"])'

function visible(items) {
  return items
    .filter((item) => item.show !== false)
    .map((item) => (item.children ? { ...item, children: visible(item.children) } : item))
    .filter((item) => !item.children || item.children.length)
}

function wantsNativeMenu(event) {
  if (event.target.closest?.(NATIVE_TARGETS)) return true
  const selection = window.getSelection()
  return (
    !!selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(event.target)
  )
}

// Items: { title, icon?, show?, active?, children?, action? }
export function useContextMenu() {
  function open(event, items) {
    if (wantsNativeMenu(event)) return false
    const shown = visible(items)
    if (!shown.length) return false
    event.preventDefault()
    // A keyboard-activated button click has no pointer position; anchor under the button.
    const anchor = event.detail === 0 && event.currentTarget?.getBoundingClientRect?.()
    Object.assign(state, {
      open: true,
      key: state.key + 1,
      x: anchor ? anchor.left : event.clientX,
      y: anchor ? anchor.bottom : event.clientY,
      items: shown,
    })
    return true
  }

  function close() {
    state.open = false
  }

  return { state, open, close }
}
