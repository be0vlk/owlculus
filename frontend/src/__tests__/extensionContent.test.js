import { afterEach, beforeEach, expect, it, vi } from 'vitest'

let listener

beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal('chrome', {
    runtime: { onMessage: { addListener: (fn) => (listener = fn) } },
  })
  await import('../../../extension/content/content.js')
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

async function capture() {
  const result = await new Promise((resolve) => {
    expect(listener({ action: 'captureHTML' }, {}, resolve)).toBe(true)
  })
  expect(result.success).toBe(true)
  return result.html
}

it('redacts CSRF tokens in meta tags, any-case names, data attributes and text inputs', async () => {
  document.head.innerHTML = '<meta name="csrf-token" content="secret-meta">'
  document.body.innerHTML = `
    <form>
      <input type="hidden" name="CSRFToken" value="secret-upper">
      <input type="hidden" name="__RequestVerificationToken" value="secret-aspnet">
      <input type="text" name="csrf_token" value="secret-text">
      <input type="password" name="pw" value="secret-password">
      <div data-csrf="secret-data"></div>
      <input type="text" name="q" value="kept">
    </form>`
  document.querySelector('input[name="csrf_token"]').value = 'secret-typed'
  const html = await capture()
  expect(html).not.toMatch(/secret-/)
  expect(html).toContain('<meta name="csrf-token" content="[REDACTED]">')
  expect(html).toContain('name="CSRFToken" value="[REDACTED]"')
  expect(html).toContain('name="__RequestVerificationToken" value="[REDACTED]"')
  expect(html).toContain('name="csrf_token" value="[REDACTED]"')
  expect(html).toContain('data-csrf="[REDACTED]"')
  expect(html).toContain('value="kept"')
})
