import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import * as directives from 'vuetify/directives'
import { evidenceService } from '@/services/evidence'
import EvidenceList from '../EvidenceList.vue'
import ContextMenuHost from '../ContextMenuHost.vue'
import { copyToClipboard } from '@/utils/clipboard'
import { menuItems, mountWithVuetify, rightClick } from './helpers/vuetify'

vi.mock('@/services/evidence', () => ({
  evidenceService: { deleteEvidence: vi.fn(), deleteFolder: vi.fn(), updateEvidence: vi.fn() },
}))
vi.mock('@/utils/clipboard', () => ({ copyToClipboard: vi.fn() }))

const evidence = [
  { id: 1, title: 'Documents', is_folder: true },
  { id: 2, title: 'statement.txt', evidence_type: 'file', parent_folder_id: 1 },
]
let wrapper

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

describe('Evidence tree', () => {
  it('preserves expanded folders across refreshes and exposes named file actions', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    wrapper = mount(EvidenceList, {
      props: { evidenceList: evidence, caseId: 7 },
      attachTo: document.body,
      global: { plugins: [createVuetify({ components, directives, theme: false })] },
    })
    await wrapper.get('[role="treeitem"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[aria-label="Preview statement.txt"]').isVisible()).toBe(true)
    await wrapper.setProps({
      evidenceList: [...evidence, { id: 3, title: 'Images', is_folder: true }],
    })
    await flushPromises()
    await wrapper.get('[aria-label="Preview statement.txt"]').trigger('click')
    expect(wrapper.emitted('view-content')[0][0]).toMatchObject({ id: 2 })
    await wrapper.get('[aria-label="Select statement.txt"]').setValue(true)
    expect(wrapper.text()).toContain('1 selected')
    await wrapper.get('[aria-label="Download statement.txt"]').trigger('click')
    expect(wrapper.emitted('download')[0][0]).toMatchObject({ id: 2 })
  })
  it('shows a failed move and restores the original evidence list', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    const items = [...evidence, { id: 3, title: 'Archive', is_folder: true }]
    wrapper = mount(EvidenceList, {
      props: { evidenceList: items, caseId: 7 },
      attachTo: document.body,
      global: { plugins: [createVuetify({ components, directives, theme: false })] },
    })
    const folder = wrapper
      .findAll('[role="treeitem"]')
      .find((item) => item.text().includes('Documents'))
    await folder.trigger('click')
    await flushPromises()
    const dataTransfer = { setData: vi.fn() }
    await wrapper.get('[draggable="true"]').trigger('dragstart', { dataTransfer })
    evidenceService.updateEvidence.mockRejectedValueOnce(new Error('Move unavailable'))
    const target = wrapper
      .findAll('.tree-item-title-wrapper')
      .find((item) => item.text() === 'Archive')
    await target.trigger('drop', { dataTransfer })
    await flushPromises()
    expect(evidenceService.updateEvidence).toHaveBeenCalledWith(2, { parentFolderId: 3 })
    const [[optimistic], [restored]] = wrapper.emitted('evidence-moved')
    expect(optimistic.find((item) => item.id === 2).parent_folder_id).toBe(3)
    expect(wrapper.get('[role="alert"]').text()).toContain('Move unavailable')
    expect(restored).toEqual(items)
  })
  it('confirms deletion and reports a failed delete', async () => {
    vi.stubGlobal('visualViewport', new EventTarget())
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    evidenceService.deleteEvidence.mockRejectedValueOnce(new Error('Unavailable'))
    wrapper = mount(EvidenceList, {
      props: {
        evidenceList: [{ id: 2, title: '<img src=x>.txt', evidence_type: 'file' }],
        caseId: 7,
      },
      attachTo: document.body,
      global: { plugins: [createVuetify({ components, directives, theme: false })] },
    })
    await wrapper.get('[aria-label="Delete <img src=x>.txt"]').trigger('click')
    await flushPromises()
    const dialog = document.querySelector('[role="dialog"][aria-label="Confirm Deletion"]')
    expect(dialog.textContent).toContain('<img src=x>.txt')
    expect(dialog.querySelector('img')).toBeNull()
    const confirm = [...dialog.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === 'Delete',
    )
    confirm.click()
    await flushPromises()
    expect(evidenceService.deleteEvidence).toHaveBeenCalledWith(2)
    expect(wrapper.get('[role="alert"]').text()).toContain('Unavailable')
    expect(wrapper.emitted('refresh')).toBeUndefined()
  })
  it('refreshes after a bulk delete that fails partway', async () => {
    vi.stubGlobal('visualViewport', new EventTarget())
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    evidenceService.deleteEvidence
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(new Error('Unavailable'))
    wrapper = mount(EvidenceList, {
      props: {
        evidenceList: [
          { id: 2, title: 'a.txt', evidence_type: 'file' },
          { id: 3, title: 'b.txt', evidence_type: 'file' },
        ],
        caseId: 7,
      },
      attachTo: document.body,
      global: { plugins: [createVuetify({ components, directives, theme: false })] },
    })
    await wrapper.get('[aria-label="Select a.txt"]').setValue(true)
    await wrapper.get('[aria-label="Select b.txt"]').setValue(true)
    const deleteSelected = wrapper
      .findAll('button')
      .find((button) => button.text().trim() === 'Delete Selected')
    await deleteSelected.trigger('click')
    await flushPromises()
    const dialog = document.querySelector('[role="dialog"][aria-label="Confirm Deletion"]')
    ;[...dialog.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Delete').click()
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Unavailable')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
  })
})

const menuEvidence = [
  { id: 1, title: 'Documents', is_folder: true },
  { id: 2, title: 'notes.txt', evidence_type: 'file', file_hash: 'abc123' },
  { id: 3, title: 'photo.jpg', evidence_type: 'file', file_hash: 'def456' },
  { id: 4, title: 'dump.bin', evidence_type: 'file' },
]

function mountMenuList(userRole = 'Investigator') {
  const events = {}
  const list = mountWithVuetify(
    {
      components: { EvidenceList, ContextMenuHost },
      setup: () => ({
        props: { evidenceList: menuEvidence, caseId: 7, userRole },
        on: (name) => (payload) => (events[name] ??= []).push(payload),
      }),
      template: `<v-app>
        <EvidenceList v-bind="props" @upload-to-folder="on('upload')($event)"
          @view-content="on('view')($event)" @extract-metadata="on('extract')($event)" />
        <ContextMenuHost />
      </v-app>`,
    },
    { attachTo: document.body },
  )
  return { list, events }
}

const evidenceRow = (list, title) =>
  list
    .findAll('.evidence-row-content')
    .find((row) => row.find('.tree-item-title').text().trim() === title)

async function rightClickEvidence(list, title) {
  const event = rightClick(evidenceRow(list, title).get('.tree-item-title'))
  await flushPromises()
  return event
}

async function pickMenuItem(label) {
  ;[...document.querySelectorAll('.v-overlay--active .v-list-item')]
    .find((el) => el.textContent.trim() === label)
    .click()
  await flushPromises()
}

describe('Evidence right-click menu', () => {
  it.each(['Investigator', 'Admin'])('offers each row the actions an %s can take', async (role) => {
    const { list } = mountMenuList(role)
    expect((await rightClickEvidence(list, 'Documents')).defaultPrevented).toBe(true)
    expect(menuItems()).toEqual(['Create Subfolder', 'Upload Files', 'Rename', 'Delete'])
    await rightClickEvidence(list, 'notes.txt')
    expect(menuItems()).toEqual(['Open', 'Rename', 'Delete', 'Copy Hash'])
    await rightClickEvidence(list, 'photo.jpg')
    expect(menuItems()).toEqual(['Open', 'Rename', 'Delete', 'Extract Metadata', 'Copy Hash'])
    await rightClickEvidence(list, 'dump.bin')
    expect(menuItems()).toEqual(['Rename', 'Delete'])
  })

  it('leaves the browser menu on rows an Analyst cannot act on', async () => {
    const { list } = mountMenuList('Analyst')
    expect((await rightClickEvidence(list, 'Documents')).defaultPrevented).toBe(false)
    expect(menuItems()).toEqual([])
    expect(list.find('[aria-label="Actions for Documents"]').exists()).toBe(false)
    expect((await rightClickEvidence(list, 'dump.bin')).defaultPrevented).toBe(false)
    await rightClickEvidence(list, 'notes.txt')
    expect(menuItems()).toEqual(['Open', 'Copy Hash'])
  })

  it('shows the same items from the row kebab, and runs the picked one', async () => {
    const { list, events } = mountMenuList()
    await rightClickEvidence(list, 'photo.jpg')
    const fromRightClick = menuItems()
    await list.get('[aria-label="Actions for photo.jpg"]').trigger('click')
    await flushPromises()
    expect(menuItems()).toEqual(fromRightClick)
    await pickMenuItem('Copy Hash')
    expect(copyToClipboard).toHaveBeenCalledWith('def456')
    await rightClickEvidence(list, 'Documents')
    await pickMenuItem('Upload Files')
    expect(events.upload).toEqual([expect.objectContaining({ id: 1 })])
    await rightClickEvidence(list, 'photo.jpg')
    await pickMenuItem('Extract Metadata')
    expect(events.extract).toEqual([expect.objectContaining({ id: 3 })])
  })

  it('deletes a folder from its menu after confirmation', async () => {
    const { list } = mountMenuList()
    await rightClickEvidence(list, 'Documents')
    await pickMenuItem('Delete')
    const dialog = document.querySelector('[role="dialog"][aria-label="Confirm Deletion"]')
    expect(dialog.textContent).toContain('"Documents" and all its contents')
    ;[...dialog.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Delete').click()
    await flushPromises()
    expect(evidenceService.deleteFolder).toHaveBeenCalledWith(1)
  })

  it('applies the selection rules', async () => {
    const { list } = mountMenuList()
    const select = (title) => list.get(`[aria-label="Select ${title}"]`).setValue(true)

    await rightClickEvidence(list, 'notes.txt')
    expect(list.text()).not.toContain('selected')

    await select('notes.txt')
    await rightClickEvidence(list, 'notes.txt')
    expect(menuItems()).toEqual(['Open', 'Rename', 'Delete', 'Copy Hash'])

    await select('dump.bin')
    await rightClickEvidence(list, 'dump.bin')
    expect(menuItems()).toEqual(['Delete Selected'])
    await pickMenuItem('Delete Selected')
    const dialog = document.querySelector('[role="dialog"][aria-label="Confirm Deletion"]')
    expect(dialog.textContent).toContain('2 selected items')
    ;[...dialog.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel').click()
    await flushPromises()

    await rightClickEvidence(list, 'photo.jpg')
    expect(menuItems()).toEqual(['Open', 'Rename', 'Delete', 'Extract Metadata', 'Copy Hash'])
    expect(list.text()).toContain('1 selected')
    expect(list.get('[aria-label="Select photo.jpg"]').element.checked).toBe(true)
  })

  it('gives an Analyst no bulk menu', async () => {
    const { list } = mountMenuList('Analyst')
    await list.get('[aria-label="Select notes.txt"]').setValue(true)
    await list.get('[aria-label="Select photo.jpg"]').setValue(true)
    expect((await rightClickEvidence(list, 'photo.jpg')).defaultPrevented).toBe(false)
    expect(menuItems()).toEqual([])
  })
})
