<template>
  <v-menu
    v-if="state.open"
    :key="state.key"
    :model-value="state.open"
    :target="[state.x, state.y]"
    location="bottom start"
    @update:model-value="!$event && close()"
  >
    <v-list density="compact" role="menu" min-width="200">
      <template v-for="item in state.items" :key="item.title">
        <v-menu v-if="item.children" submenu open-on-hover>
          <template #activator="{ props: sub }">
            <v-list-item
              v-bind="sub"
              role="menuitem"
              :title="item.title"
              :prepend-icon="item.icon"
              append-icon="mdi-menu-right"
            />
          </template>
          <v-list density="compact" role="menu">
            <v-list-item
              v-for="child in item.children"
              :key="child.title"
              role="menuitemradio"
              :aria-checked="!!child.active"
              :title="child.title"
              :prepend-icon="child.active ? 'mdi-check' : 'mdi-blank'"
              @click="child.action?.()"
            />
          </v-list>
        </v-menu>
        <v-list-item
          v-else
          role="menuitem"
          :title="item.title"
          :prepend-icon="item.icon"
          :disabled="item.disabled"
          @click="!item.disabled && item.action?.()"
        />
      </template>
    </v-list>
  </v-menu>
</template>

<script setup>
import { onBeforeUnmount } from 'vue'
import { useContextMenu } from '@/composables/useContextMenu'

const { state, close } = useContextMenu()
onBeforeUnmount(close)
</script>
