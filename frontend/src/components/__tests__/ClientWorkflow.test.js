import { expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { menuItems, mountWithVuetify, pickMenuItem, rightClick } from './helpers/vuetify'
import ClientModal from '../ClientModal.vue'
import ContextMenuHost from '../ContextMenuHost.vue'
import ClientsDashboard from '@/views/ClientsDashboard.vue'
import { clientService } from '@/services/client'
import { useAuthStore } from '@/stores/auth'

vi.mock('@/services/client', () => ({
  clientService: {
    createClient: vi.fn(),
    updateClient: vi.fn(),
    getClients: vi.fn(),
    deleteClient: vi.fn(),
  },
}))
let wrapper
it('validates client submissions and preserves entered values after failure', async () => {
  wrapper = mountWithVuetify(ClientModal, {
    props: { isOpen: false },
    attachTo: document.body,
  })
  await wrapper.setProps({ isOpen: true })
  await flushPromises()
  const dialog = new DOMWrapper(document.querySelector('[role="dialog"]'))
  expect(dialog.attributes('aria-label')).toBe('New Client')
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(clientService.createClient).not.toHaveBeenCalled()
  expect(dialog.text()).toContain('Name is required')
  const fields = dialog.findAll('input, textarea')
  for (const [index, value] of ['Acme', 'contact@example.org', '555-0100', '1 Main St'].entries()) {
    await fields[index].setValue(value)
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
  clientService.createClient.mockRejectedValueOnce(new Error('Unavailable'))
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(dialog.get('[role="alert"]').text()).toContain('Failed to create client')
  expect(fields[0].element.value).toBe('Acme')
  clientService.createClient.mockResolvedValueOnce({ id: 7, name: 'Acme' })
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(wrapper.emitted('saved')).toEqual([[{ id: 7, name: 'Acme' }]])
})

it('allows clients with no optional contact details', async () => {
  wrapper = mountWithVuetify(ClientModal, { props: { isOpen: false }, attachTo: document.body })
  await wrapper.setProps({ isOpen: true })
  await flushPromises()
  const dialog = new DOMWrapper(document.querySelector('[role="dialog"]'))
  await dialog.get('input').setValue('Name Only')
  clientService.createClient.mockResolvedValue({ id: 8, name: 'Name Only' })
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(clientService.createClient).toHaveBeenLastCalledWith({
    name: 'Name Only',
    email: null,
    phone: '',
    address: '',
  })
  expect(wrapper.emitted('saved')).toEqual([[{ id: 8, name: 'Name Only' }]])
})

it('edits existing clients without requiring optional contacts', async () => {
  wrapper = mountWithVuetify(ClientModal, {
    props: { isOpen: false, client: { id: 4, name: 'Existing Client' } },
    attachTo: document.body,
  })
  await wrapper.setProps({ isOpen: true })
  await flushPromises()
  const dialog = new DOMWrapper(document.querySelector('[role="dialog"]'))
  await dialog.get('input').setValue('Updated Client')
  clientService.updateClient.mockResolvedValue({ id: 4, name: 'Updated Client' })
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(clientService.updateClient).toHaveBeenCalledWith(4, {
    name: 'Updated Client',
    email: null,
    phone: '',
    address: '',
  })
  expect(wrapper.emitted('saved')).toEqual([[{ id: 4, name: 'Updated Client' }]])
})

async function mountClients() {
  setActivePinia(createPinia())
  Object.assign(useAuthStore(), { isAuthenticated: true, user: { id: 1, role: 'Admin' } })
  clientService.getClients.mockResolvedValue([
    { id: 1, name: 'Acme', email: 'a@example.org', created_at: '2026-01-01T00:00:00Z' },
    { id: 2, name: 'Globex', email: 'g@example.org', created_at: '2026-01-02T00:00:00Z' },
  ])
  clientService.deleteClient.mockResolvedValue()
  mountWithVuetify(
    {
      components: { ClientsDashboard, ContextMenuHost },
      template: '<v-app><ClientsDashboard /><ContextMenuHost /></v-app>',
    },
    { attachTo: document.body },
  )
  await flushPromises()
}
const clientCell = (name) =>
  [...document.querySelectorAll('tbody td')].find((cell) => cell.textContent.trim() === name)
const openDialog = () => document.querySelector('[role="dialog"][aria-label="Edit Client"]')

it('opens, edits and deletes a client from its right-click menu', async () => {
  await mountClients()
  const event = rightClick(clientCell('Globex'))
  await flushPromises()
  expect(event.defaultPrevented).toBe(true)
  expect(menuItems()).toEqual(['Open', 'Edit', 'Delete'])
  expect(openDialog()).toBeNull()
  await pickMenuItem('Open')
  expect(openDialog().textContent).toContain('Edit Client')
  expect(openDialog().querySelector('input').value).toBe('Globex')
  const closeDialog = async () => {
    ;[...openDialog().querySelectorAll('button')]
      .find((b) => b.textContent.trim() === 'Cancel')
      .click()
    await flushPromises()
  }
  await closeDialog()

  rightClick(clientCell('Acme'))
  await flushPromises()
  await pickMenuItem('Edit')
  expect(openDialog().querySelector('input').value).toBe('Acme')
  await closeDialog()

  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
  rightClick(clientCell('Acme'))
  await flushPromises()
  await pickMenuItem('Delete')
  expect(confirm).toHaveBeenCalledWith('Are you sure you want to delete Acme?')
  expect(clientService.deleteClient).not.toHaveBeenCalled()

  confirm.mockReturnValueOnce(true)
  rightClick(clientCell('Acme'))
  await flushPromises()
  await pickMenuItem('Delete')
  expect(clientService.deleteClient).toHaveBeenCalledWith(1)
  expect(clientCell('Acme')).toBeUndefined()
})

it('leaves the browser menu on the client table header and search field', async () => {
  await mountClients()
  expect(rightClick(document.querySelector('thead th')).defaultPrevented).toBe(false)
  expect(rightClick(document.querySelector('input')).defaultPrevented).toBe(false)
})
