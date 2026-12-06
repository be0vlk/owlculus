import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'

let storage, keys, sessions, OwlculusAPI, data, listeners
const A = 'https://a.example'
const B = 'https://b.example'
const reply = (body, status = 200) => ({
  ok: status < 400,
  status,
  statusText: '',
  json: async () => body,
  text: async () => JSON.stringify(body),
  blob: async () => new Blob(['png'], { type: 'image/png' }),
})
const folders = [
  { id: 5, title: 'Docs', folder_path: 'Docs', parent_folder_id: null, is_folder: true },
]
const deferred = () => {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal('crypto', webcrypto)
  data = {}
  listeners = []
  const queues = new Map()
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (name, callback) => {
        const next = (queues.get(name) || Promise.resolve()).then(callback)
        queues.set(
          name,
          next.catch(() => {}),
        )
        return next
      },
    },
  })
  vi.stubGlobal('chrome', {
    storage: {
      onChanged: { addListener: (fn) => listeners.push(fn) },
      local: {
        get: (names, cb) =>
          cb(
            Object.fromEntries(
              (names || Object.keys(data)).filter((k) => k in data).map((k) => [k, data[k]]),
            ),
          ),
        set: (values, cb) => {
          const changes = Object.fromEntries(
            Object.entries(values).map(([k, v]) => [k, { oldValue: data[k], newValue: v }]),
          )
          Object.assign(data, values)
          listeners.forEach((fn) => fn(changes, 'local'))
          cb?.()
        },
        remove: (names, cb) => {
          names.forEach((k) => delete data[k])
          cb()
        },
      },
    },
    permissions: { request: vi.fn().mockResolvedValue(true) },
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 1, title: 'Page', url: 'https://page.example' }]),
    },
    runtime: { openOptionsPage: vi.fn(), getManifest: () => ({ version: '0.0.0' }) },
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const path = String(url)
      if (path.endsWith('/login'))
        return reply({ access_token: path.startsWith(A) ? 'token-a' : 'token-b' })
      if (path.endsWith('/me'))
        return reply({ username: path.startsWith(A) ? 'Alice' : 'Bob', role: 'Admin' })
      if (path.startsWith('data:')) return reply(null)
      if (path.includes('/folder-tree')) return reply(folders)
      if (path.includes('/api/evidence/?')) return reply({ created: [{ id: 9 }], failed: [] }, 201)
      return reply([{ id: 1, title: 'A case', case_number: 'A-1' }])
    }),
  )
  const module = await import('../../../extension/utils/storage.js')
  storage = module.storage
  keys = module.CONFIG_KEYS
  sessions = await import('../../../extension/utils/session.js')
  ;({ OwlculusAPI } = await import('../../../extension/utils/api.js'))
  await storage.set({ [keys.API_ENDPOINT]: A })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function loginA() {
  const api = new OwlculusAPI()
  await api.login('alice', 'password')
  await sessions.updateSession(api.snapshot, { user: { username: 'Alice' }, lastCaseId: '1' })
  return api
}

it('switches A to B without sending A credentials and permits fresh B login', async () => {
  const stale = await loginA()
  await stale.getCases()
  expect(fetch.mock.calls.at(-1)[1].headers.get('Authorization')).toBe('bearer token-a')
  await sessions.selectEndpoint(B)
  expect((await sessions.readSession()).session).toBeNull()
  await expect(stale.getCases()).rejects.toThrow('changed')
  const fresh = new OwlculusAPI()
  await expect(fresh.getCases()).rejects.toThrow('sign in')
  await fresh.login('bob', 'password')
  expect(await fresh.getCurrentUser()).toMatchObject({ username: 'Bob' })
  const calls = fetch.mock.calls.filter(([url]) => String(url).startsWith(B))
  expect(calls.map(([, options]) => options.headers.get('Authorization'))).toEqual([
    null,
    'bearer token-b',
  ])
  expect((await readSession()).session.lastCaseId).toBeUndefined()
})

// Keep all storage access through the real encrypted adapter.
async function readSession() {
  return sessions.readSession()
}

it('rejects legacy credentials and externally edited endpoint settings', async () => {
  await storage.set({ [keys.AUTH_TOKEN]: 'legacy', [keys.USER_DATA]: { username: 'Alice' } })
  await expect(new OwlculusAPI().getCurrentUser()).rejects.toThrow('sign in')
  await loginA()
  await storage.set({ [keys.API_ENDPOINT]: B })
  await expect(new OwlculusAPI().getCases()).rejects.toThrow('sign in')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it.each(['https://A.EXAMPLE:443/', '  https://a.example///  '])(
  'retains the session for equivalent endpoint %s',
  async (endpoint) => {
    const api = await loginA()
    await sessions.selectEndpoint(endpoint)
    expect((await readSession()).session.lastCaseId).toBe('1')
    await expect(api.getCurrentUser()).resolves.toMatchObject({ username: 'Alice' })
  },
)

it.each([
  'http://a.example',
  'https://a.example:444',
  'https://a.example/base',
  'https://a.example/Base',
])('signs out for distinct endpoint %s', async (endpoint) => {
  await loginA()
  await sessions.selectEndpoint(endpoint)
  expect((await readSession()).session).toBeNull()
})

it('normalizes base paths and rejects unsupported URL components before permission', async () => {
  expect(sessions.normalizeEndpoint('https://A.example:443/base/')).toBe(`${A}/base`)
  for (const value of [
    'file:///tmp',
    'https://user:pass@a.example',
    `${A}?x=1`,
    `${A}#fragment`,
    'invalid',
  ]) {
    await expect(sessions.selectEndpoint(value)).rejects.toThrow()
  }
  expect(globalThis.chrome.permissions.request).not.toHaveBeenCalled()
})

it('preserves selection, credentials, and Case when permission is denied', async () => {
  await loginA()
  const before = await readSession()
  globalThis.chrome.permissions.request.mockResolvedValue(false)
  await expect(sessions.selectEndpoint(B)).rejects.toThrow('Permission')
  expect(await readSession()).toEqual(before)
})

it('discards an old login even after switching A to B and back to A', async () => {
  const pending = deferred()
  const started = deferred()
  fetch.mockImplementationOnce(() => {
    started.resolve()
    return pending.promise
  })
  const login = new OwlculusAPI().login('alice', 'password')
  const rejected = login.catch((error) => error)
  await started.promise
  await sessions.selectEndpoint(B)
  await sessions.selectEndpoint(A)
  pending.resolve(reply({ access_token: 'late-a' }))
  expect((await rejected).message).toContain('changed')
  expect((await readSession()).session).toBeNull()
})

it('discards an old user response without overwriting a newer B session', async () => {
  const api = await loginA()
  const pending = deferred()
  const started = deferred()
  fetch.mockImplementationOnce(() => {
    started.resolve()
    return pending.promise
  })
  const user = api.getCurrentUser()
  const rejected = user.catch((error) => error)
  await started.promise
  await sessions.selectEndpoint(B)
  await new OwlculusAPI().login('bob', 'password')
  pending.resolve(reply({ username: 'Alice' }))
  expect((await rejected).message).toContain('changed')
  expect((await readSession()).session.token).toBe('token-b')
})

it('refreshes request credentials and rejects redirect/path escapes', async () => {
  await loginA()
  const api = new OwlculusAPI()
  await api.getCases()
  expect(fetch.mock.calls.at(-1)[1].redirect).toBe('error')
  await expect(api.request('/api/../../other')).rejects.toThrow('Invalid API')
  await sessions.selectEndpoint(B)
  await new OwlculusAPI().login('bob', 'password')
  await api.getCases()
  expect(fetch.mock.calls.at(-1)[1].headers.get('Authorization')).toBe('bearer token-b')
})

async function loadPage(name) {
  document.body.innerHTML = readFileSync(
    resolve(process.cwd(), `../extension/${name}/${name}.html`),
    'utf8',
  )
  const callbacks = []
  const original = document.addEventListener.bind(document)
  vi.spyOn(document, 'addEventListener').mockImplementation((event, cb, ...args) => {
    if (event === 'DOMContentLoaded') callbacks.push(cb)
    else original(event, cb, ...args)
  })
  await import(`../../../extension/${name}/${name}.js`)
  for (const callback of callbacks) await callback()
}

it('options retain authentication on permission denial and clear it on a switch', async () => {
  await loginA()
  await loadPage('options')
  expect(document.getElementById('current-user').textContent).toBe('Alice')
  globalThis.chrome.permissions.request.mockResolvedValue(false)
  const endpoint = document.getElementById('api-endpoint')
  endpoint.value = B
  endpoint.dispatchEvent(new Event('blur'))
  await vi.waitFor(() => expect(endpoint.value).toBe(A))
  expect(document.getElementById('auth-status').classList.contains('hidden')).toBe(false)
  globalThis.chrome.permissions.request.mockResolvedValue(true)
  endpoint.value = B
  endpoint.dispatchEvent(new Event('blur'))
  await vi.waitFor(() =>
    expect(document.getElementById('login-form').classList.contains('hidden')).toBe(false),
  )
  expect(document.getElementById('current-user').textContent).toBe('')
})

it('popup clears user and Case UI after an instance change', async () => {
  await loginA()
  await loadPage('popup')
  expect(document.getElementById('username').textContent).toBe('Alice')
  await sessions.selectEndpoint(B)
  expect(document.getElementById('capture-section').classList.contains('hidden')).toBe(true)
  expect(document.getElementById('username').textContent).toBe('')
  expect(document.getElementById('case-select').value).toBe('')
})

it('options login authenticates the selected instance and displays its user', async () => {
  await loadPage('options')
  document.getElementById('username').value = 'alice'
  document.getElementById('password').value = 'password'
  document.getElementById('login-btn').click()
  await vi.waitFor(() => expect(document.getElementById('current-user').textContent).toBe('Alice'))
  expect((await readSession()).session.user.username).toBe('Alice')
})

it('login pinned to a selection cannot send entered credentials after an instance switch', async () => {
  const selected = await sessions.selectEndpoint(A)
  await sessions.selectEndpoint(B)
  await expect(new OwlculusAPI(selected).login('alice', 'password')).rejects.toThrow('changed')
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['options', 'popup'])(
  '%s rejects unbound legacy authentication in its UI',
  async (page) => {
    await storage.set({ [keys.AUTH_TOKEN]: 'legacy', [keys.USER_DATA]: { username: 'Alice' } })
    await loadPage(page)
    const id = page === 'options' ? 'login-form' : 'login-section'
    expect(document.getElementById(id).classList.contains('hidden')).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  },
)

it('options discard an older storage read after the selected instance changes', async () => {
  await loginA()
  const started = deferred()
  const release = deferred()
  const original = globalThis.chrome.storage.local.get
  vi.spyOn(globalThis.chrome.storage.local, 'get').mockImplementationOnce((names, callback) => {
    original(names, (result) => {
      started.resolve()
      release.promise.then(() => callback(result))
    })
  })
  const loading = loadPage('options')
  await started.promise
  await sessions.selectEndpoint(B)
  await vi.waitFor(() => expect(document.getElementById('api-endpoint').value).toBe(B))
  release.resolve()
  await loading
  expect(document.getElementById('api-endpoint').value).toBe(B)
  expect(document.getElementById('current-user').textContent).toBe('')
})

it('interleaved requests retain their own credentials and discard obsolete responses', async () => {
  await loginA()
  const api = new OwlculusAPI()
  const started = deferred()
  const pending = deferred()
  fetch.mockImplementationOnce(() => {
    started.resolve()
    return pending.promise
  })
  const oldRequest = api.getCases().catch((error) => error)
  await started.promise
  await sessions.selectEndpoint(B)
  await new OwlculusAPI().login('bob', 'password')
  await api.getCases()
  pending.resolve(reply([{ id: 99, title: 'Old A case' }]))
  expect((await oldRequest).message).toContain('changed')
  const caseCalls = fetch.mock.calls.filter(([url]) => String(url).includes('/cases/'))
  expect(
    caseCalls.map(([url, options]) => [String(url), options.headers.get('Authorization')]),
  ).toEqual([
    [`${A}/api/cases/?skip=0&limit=500`, 'bearer token-a'],
    [`${B}/api/cases/?skip=0&limit=500`, 'bearer token-b'],
  ])
})

it('a capture started in A cannot upload an old Case selection after fresh B login', async () => {
  await loginA()
  await loadPage('popup')
  const started = deferred()
  const pending = deferred()
  globalThis.chrome.tabs.sendMessage = vi.fn(() => {
    started.resolve()
    return pending.promise
  })
  document.getElementById('case-select').value = '1'
  document.getElementById('capture-btn').click()
  await started.promise
  await sessions.selectEndpoint(B)
  await new OwlculusAPI().login('bob', 'password')
  pending.resolve({ success: true, html: '<p>Captured page</p>' })
  await vi.waitFor(() =>
    expect(document.querySelector('#capture-btn .spinner').classList.contains('hidden')).toBe(true),
  )
  expect(document.getElementById('capture-btn').disabled).toBe(true)
  expect(fetch.mock.calls.some(([url]) => String(url).includes('/evidence/?'))).toBe(false)
})

it('options cannot restore A user when its final login check finishes after a B switch', async () => {
  await loadPage('options')
  const started = deferred()
  const release = deferred()
  const originalSet = globalThis.chrome.storage.local.set
  const originalGet = globalThis.chrome.storage.local.get
  vi.spyOn(globalThis.chrome.storage.local, 'set').mockImplementation((values, callback) => {
    // The real adapter writes the user cache separately from session establishment.
    if (Object.keys(values).length === 1 && values.enc_session) {
      vi.spyOn(globalThis.chrome.storage.local, 'get').mockImplementationOnce((names, done) => {
        originalGet(names, (result) => {
          started.resolve()
          release.promise.then(() => done(result))
        })
      })
    }
    originalSet(values, callback)
  })
  document.getElementById('username').value = 'alice'
  document.getElementById('password').value = 'password'
  document.getElementById('login-btn').click()
  await started.promise
  await sessions.selectEndpoint(B)
  await vi.waitFor(() => expect(document.getElementById('api-endpoint').value).toBe(B))
  release.resolve()
  await vi.waitFor(() => expect(document.getElementById('login-btn').disabled).toBe(false))
  expect(document.getElementById('current-user').textContent).toBe('')
  expect(document.getElementById('auth-status').classList.contains('hidden')).toBe(true)
})

const evidenceCalls = () => fetch.mock.calls.filter(([url]) => String(url).includes('/evidence/?'))
const text = (id) => document.getElementById(id).textContent

async function openPopup() {
  await loginA()
  await loadPage('popup')
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  vi.spyOn(window, 'close').mockImplementation(() => {})
  globalThis.chrome.tabs.sendMessage = vi.fn().mockResolvedValue({
    success: true,
    html: '<p>Captured page</p>',
  })
  globalThis.chrome.tabs.captureVisibleTab = vi.fn().mockResolvedValue('data:image/png;base64,AA==')
  document.getElementById('folder-select').selectedIndex = 1
}

afterEach(() => {
  vi.useRealTimers()
})

it('popup reports a saved page as uploaded and keeps both buttons disabled', async () => {
  await openPopup()
  document.getElementById('capture-btn').click()
  await vi.waitFor(() => expect(text('result')).toBe('Evidence uploaded successfully!'))
  expect(document.getElementById('result').classList.contains('success')).toBe(true)
  const body = evidenceCalls()[0][1].body
  expect(body.get('parent_folder_id')).toBe('5')
  expect(body.get('folder_path')).toBe('Docs')
  await vi.waitFor(() =>
    expect(document.querySelector('#capture-btn .btn-text').textContent).toBe('Save Page'),
  )
  expect(document.getElementById('capture-btn').disabled).toBe(true)
  expect(document.getElementById('screenshot-btn').disabled).toBe(true)
  vi.advanceTimersByTime(2000)
  expect(window.close).toHaveBeenCalled()
})

it('popup reports a screenshot as uploaded without passing a PNG quality', async () => {
  await openPopup()
  document.getElementById('screenshot-btn').click()
  await vi.waitFor(() => expect(text('result')).toBe('Screenshot uploaded successfully!'))
  expect(globalThis.chrome.tabs.captureVisibleTab).toHaveBeenCalledWith(null, { format: 'png' })
  const file = evidenceCalls()[0][1].body.get('files')
  expect(file.type).toBe('image/png')
  expect(file.name).toMatch(/^Screenshot_Page_\d+\.png$/)
  expect(document.getElementById('capture-btn').disabled).toBe(true)
  expect(document.getElementById('screenshot-btn').disabled).toBe(true)
})

it('popup shows the error of a failed upload and lets the user retry', async () => {
  await openPopup()
  fetch.mockImplementationOnce(async () =>
    reply(
      {
        created: [],
        failed: [{ filename: 'page.html', error: 'File too large. Maximum size is 15 MiB' }],
      },
      201,
    ),
  )
  document.getElementById('capture-btn').click()
  await vi.waitFor(() => expect(text('result')).toBe('File too large. Maximum size is 15 MiB'))
  expect(document.getElementById('result').classList.contains('error')).toBe(true)
  await vi.waitFor(() => expect(document.getElementById('capture-btn').disabled).toBe(false))
  expect(document.getElementById('screenshot-btn').disabled).toBe(false)
  vi.advanceTimersByTime(2000)
  expect(window.close).not.toHaveBeenCalled()
})

it.each([
  ['Résumé: 日本語 — Page!', /^Resume_Page_\d+\.html$/],
  ['Ångström Report 2', /^Angstrom_Report_2_\d+\.html$/],
  ['नमस्ते दुनिया', /^capture_\d+\.html$/],
  ['!!!', /^capture_\d+\.html$/],
])('upload filename for %s is the ASCII name the backend stores', async (title, expected) => {
  const api = await loginA()
  await api.uploadEvidence(1, title, '<p>x</p>', 'https://page.example')
  expect(evidenceCalls()[0][1].body.get('files').name).toMatch(expected)
})

it.each([
  ['has no folders', reply([]), 'No folders: create one in Owlculus first'],
  ['cannot load folders', reply({ detail: 'Server error' }, 500), 'Failed to load folders'],
])('popup blocks uploads when the Case %s', async (_label, response, message) => {
  await loginA()
  fetch.mockImplementation(async (url) =>
    String(url).includes('/folder-tree')
      ? response
      : reply(
          String(url).endsWith('/me')
            ? { username: 'Alice', role: 'Admin' }
            : [{ id: 1, title: 'A case', case_number: 'A-1' }],
        ),
  )
  await loadPage('popup')
  const folderSelect = document.getElementById('folder-select')
  expect(folderSelect.options[folderSelect.selectedIndex].textContent).toBe(message)
  expect(document.getElementById('capture-btn').disabled).toBe(true)
  expect(document.getElementById('screenshot-btn').disabled).toBe(true)
})

it('popup ignores folders that arrive after a different Case was selected', async () => {
  await loginA()
  const slow = deferred()
  const otherFolders = [
    { id: 8, title: 'Other', folder_path: 'Other', parent_folder_id: null, is_folder: true },
  ]
  fetch.mockImplementation(async (url) => {
    const path = String(url)
    if (path.endsWith('/me')) return reply({ username: 'Alice', role: 'Admin' })
    if (path.includes('/case/2/folder-tree')) return slow.promise
    if (path.includes('/folder-tree')) return reply(folders)
    return reply([
      { id: 1, title: 'A case', case_number: 'A-1' },
      { id: 2, title: 'B case', case_number: 'B-1' },
    ])
  })
  await loadPage('popup')
  const loads = []
  const getFolderTree = OwlculusAPI.prototype.getFolderTree
  vi.spyOn(OwlculusAPI.prototype, 'getFolderTree').mockImplementation(function (caseId) {
    const load = getFolderTree.call(this, caseId)
    loads.push(load)
    return load
  })
  const caseSelect = document.getElementById('case-select')
  const select = (value) => {
    caseSelect.value = value
    caseSelect.dispatchEvent(new Event('change'))
  }
  select('2')
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([u]) => String(u).includes('/case/2/'))).toBe(true),
  )
  select('1')
  await vi.waitFor(() => expect(document.getElementById('capture-btn').disabled).toBe(false))
  slow.resolve(reply(otherFolders))
  await Promise.allSettled(loads)
  await Promise.resolve()
  const labels = [...document.getElementById('folder-select').options].map((o) => o.textContent)
  expect(labels.some((label) => label.includes('Docs'))).toBe(true)
  expect(labels.some((label) => label.includes('Other'))).toBe(false)
})

it('popup shows analysts a read-only notice instead of capture buttons', async () => {
  await loginA()
  fetch.mockImplementationOnce(async () => reply({ username: 'Alice', role: 'Analyst' }))
  await loadPage('popup')
  expect(text('read-only-notice')).toContain('read-only')
  expect(document.getElementById('read-only-notice').classList.contains('hidden')).toBe(false)
  expect(document.querySelector('.button-group').classList.contains('hidden')).toBe(true)
  expect(document.getElementById('capture-btn').disabled).toBe(true)
  expect(document.getElementById('screenshot-btn').disabled).toBe(true)
})

const unauthorized = () => reply({ detail: 'Could not validate credentials' }, 401)

it('popup ends an expired session and shows the login section', async () => {
  await loginA()
  fetch.mockImplementationOnce(async () => unauthorized())
  await loadPage('popup')
  await vi.waitFor(() => expect(text('status')).toBe('Signed out. Sign in again in Settings.'))
  expect((await readSession()).session).toBeNull()
  expect(document.getElementById('login-section').classList.contains('hidden')).toBe(false)
  expect(document.getElementById('capture-section').classList.contains('hidden')).toBe(true)
})

it('options fall back to the login form when a request gets a 401', async () => {
  await loginA()
  await loadPage('options')
  expect(text('current-user')).toBe('Alice')
  const endpoint = document.getElementById('api-endpoint')
  endpoint.value = ''
  fetch.mockImplementationOnce(async () => unauthorized())
  const error = await new OwlculusAPI().getCases().catch((e) => e)
  expect(error.status).toBe(401)
  await vi.waitFor(() => expect(endpoint.value).toBe(A))
  expect(document.getElementById('login-form').classList.contains('hidden')).toBe(false)
  expect(document.getElementById('auth-status').classList.contains('hidden')).toBe(true)
  expect(text('current-user')).toBe('')
})

it('a 401 for an obsolete session leaves the newer session signed in', async () => {
  const api = await loginA()
  const started = deferred()
  const pending = deferred()
  fetch.mockImplementationOnce(() => {
    started.resolve()
    return pending.promise
  })
  const oldRequest = api.getCases().catch((error) => error)
  await started.promise
  await sessions.selectEndpoint(B)
  await new OwlculusAPI().login('bob', 'password')
  pending.resolve(unauthorized())
  expect((await oldRequest).status).toBe(401)
  expect((await readSession()).session.token).toBe('token-b')
})

it('a rejected login does not end the current session', async () => {
  await loginA()
  fetch.mockImplementationOnce(async () => unauthorized())
  await expect(new OwlculusAPI().login('alice', 'wrong')).rejects.toThrow('credentials')
  expect((await readSession()).session.token).toBe('token-a')
})

it('loads every Case page, not just the first 100', async () => {
  const api = await loginA()
  const total = 1234
  fetch.mockImplementation(async (url) => {
    const params = new URL(url).searchParams
    const skip = Number(params.get('skip') || 0)
    const limit = Number(params.get('limit') || 100)
    const ids = Array.from(
      { length: Math.max(0, Math.min(limit, total - skip)) },
      (_, i) => skip + i,
    )
    return reply(ids.map((id) => ({ id, title: `Case ${id}`, case_number: `C-${id}` })))
  })
  const cases = await api.getCases()
  expect(cases.map((c) => c.id)).toEqual(Array.from({ length: total }, (_, i) => i))
})

it('concurrent first writes from separate contexts share one encryption key', async () => {
  Object.keys(data).forEach((key) => delete data[key])
  const context = async () => {
    vi.resetModules()
    return (await import('../../../extension/utils/storage.js')).storage
  }
  const [first, second, reader] = [await context(), await context(), await context()]
  await Promise.all([first.set({ a: 1 }), first.set({ b: 2 }), second.set({ c: 3 })])
  expect(await reader.get(['a', 'b', 'c'])).toEqual({ a: 1, b: 2, c: 3 })
})

it('options show the version from the manifest', async () => {
  vi.spyOn(globalThis.chrome.runtime, 'getManifest').mockReturnValue({ version: '9.8.7' })
  await loadPage('options')
  expect(text('extension-version')).toBe('9.8.7')
})
