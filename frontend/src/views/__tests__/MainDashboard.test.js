import { defineComponent } from 'vue'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import MainDashboard from '../MainDashboard.vue'
import { createTestVuetify } from '@/components/__tests__/helpers/vuetify'
import { toasts } from '@/utils/toast'

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), selectCase: vi.fn() }))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ replace: vi.fn() }),
}))
vi.mock('@/stores/activeCase', () => ({
  useActiveCaseStore: () => ({
    accessibleCases: [],
    error: null,
    refresh: mocks.refresh,
    select: mocks.selectCase,
  }),
}))
vi.mock('@/stores/clients', () => ({
  useClientsStore: () => ({ clients: [], refresh: vi.fn().mockResolvedValue() }),
}))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ requiresAdmin: () => true, user: { id: 1 } }),
}))

const BaseDashboardStub = defineComponent({ template: '<main><slot /></main>' })
const NewCaseModalStub = defineComponent({
  emits: ['close', 'created'],
  template: `<button
    data-testid="partial-case-created"
    @click="$emit('created', { id: 42, case_number: 'CASE-042' }, { assignmentWarning: '1 user assignment failed: unavailable' })"
  >Complete</button>`,
})
const PassthroughStub = defineComponent({ template: '<div><slot /></div>' })

describe('MainDashboard case creation', () => {
  beforeEach(() => {
    toasts.value = []
  })

  it('refreshes the dashboard and warns when a created case has incomplete assignments', async () => {
    const wrapper = shallowMount(MainDashboard, {
      global: {
        plugins: [createTestVuetify()],
        stubs: {
          BaseDashboard: BaseDashboardStub,
          NewCaseModal: NewCaseModalStub,
          VBtn: PassthroughStub,
        },
      },
    })
    await flushPromises()
    mocks.refresh.mockClear()

    await wrapper.get('[data-testid="partial-case-created"]').trigger('click')

    await flushPromises()
    expect(mocks.refresh).toHaveBeenCalledOnce()
    expect(mocks.selectCase).toHaveBeenCalledWith(42, { overview: true })
    expect(toasts.value).toHaveLength(1)
    expect(toasts.value[0]).toContain(
      'Case "CASE-042" was created, but 1 user assignment failed: unavailable',
    )
    expect(toasts.value[0]).toContain('Manage the case users to retry.')
  })
})
