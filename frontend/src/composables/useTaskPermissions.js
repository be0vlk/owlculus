import { computed } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useActiveCaseStore } from '@/stores/activeCase'

// Mirrors backend case_access: status needs a writable member, other edits and creation need a lead.
export function useTaskPermissions() {
  const auth = useAuthStore()
  const activeCase = useActiveCaseStore()

  const me = computed(() => auth.user)
  const members = computed(() => activeCase.activeCase?.users ?? [])
  const membership = computed(() => members.value.find((user) => user.id === me.value?.id))
  const isAdmin = computed(() => me.value?.role === 'Admin')
  const isInvestigator = computed(() => me.value?.role === 'Investigator')

  return {
    me,
    members,
    isMember: computed(() => !!membership.value),
    canUpdateStatus: computed(() => isAdmin.value || (isInvestigator.value && !!membership.value)),
    canLead: computed(
      () => isAdmin.value || (isInvestigator.value && membership.value?.is_lead === true),
    ),
    canDelete: isAdmin,
  }
}
