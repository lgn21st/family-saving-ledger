<template>
  <main
    id="main-content"
    ref="content"
    tabindex="-1"
    class="page-container min-h-0 flex-1 overflow-y-auto py-5 sm:py-7"
  >
    <header>
      <h1 class="text-xl font-semibold">设置</h1>
      <nav class="mt-2 flex gap-2 border-b border-slate-200" aria-label="设置分类">
        <button
          v-for="item in navigationItems"
          :key="item.id"
          type="button"
          :aria-current="activeSection === item.id ? 'page' : undefined"
          :class="[
            '-mb-px min-h-11 border-b-2 px-4 py-2 text-sm font-semibold transition-[border-color,color] focus-visible:ring-3 focus-visible:ring-brand-100 focus-visible:outline-none',
            activeSection === item.id
              ? 'border-brand-700 text-brand-700'
              : 'border-transparent text-slate-500 hover:text-slate-900',
          ]"
          @click="activeSection = item.id"
        >
          {{ item.label }}
        </button>
      </nav>
    </header>

    <div v-show="activeSection === 'members'">
      <slot name="members" :show-accounts="showAccounts" />
    </div>
    <div v-show="activeSection === 'accounts'">
      <slot name="accounts" />
    </div>
    <footer class="mt-6 text-center text-xs text-slate-500">构建版本 {{ buildId }}</footer>
  </main>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
const buildId = __BUILD_ID__;
type SettingsSection = "members" | "accounts";
const props = withDefaults(defineProps<{ initialSection?: SettingsSection }>(), {
  initialSection: "members",
});
const activeSection = ref<SettingsSection>(props.initialSection);
const content = ref<HTMLElement | null>(null);
onMounted(() => content.value?.focus());
const showAccounts = () => {
  activeSection.value = "accounts";
  if (content.value) {
    content.value.scrollTop = 0;
    content.value.focus();
  }
};
const navigationItems: Array<{ id: SettingsSection; label: string }> = [
  { id: "members", label: "成员" },
  { id: "accounts", label: "账户" },
];
</script>
