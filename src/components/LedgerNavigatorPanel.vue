<template>
  <section class="min-w-0" aria-labelledby="ledger-navigator-title">
    <h2 id="ledger-navigator-title" class="sr-only">选择孩子和账户</h2>
    <section aria-labelledby="child-switcher-title">
      <h3 id="child-switcher-title" class="sr-only">选择孩子</h3>
      <div v-if="childUsers.length" class="flex flex-wrap gap-2">
        <button
          v-for="child in childUsers"
          :key="child.id"
          type="button"
          :aria-pressed="selectedChildId === child.id"
          :class="[
            'flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-[border-color,background-color,box-shadow,transform] focus-visible:ring-3 focus-visible:ring-brand-100 focus-visible:outline-none active:translate-y-px',
            selectedChildId === child.id
              ? 'border-brand-400 bg-brand-100 text-brand-900 shadow-sm'
              : 'border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50',
          ]"
          @click="onSelectChild(child.id)"
        >
          <Avatar
            :avatar-id="child.avatar_id"
            :options="avatarOptions"
            role="child"
            class="h-7 w-7 shrink-0"
          />
          <span class="truncate text-sm font-semibold">{{ child.name }}</span>
          <span
            v-if="selectedChildId === child.id"
            class="h-2 w-2 shrink-0 rounded-full bg-brand-600"
            aria-label="当前选择"
          />
        </button>
      </div>
      <p v-else class="mt-3 text-sm text-slate-500">暂无孩子。</p>
    </section>

    <section aria-labelledby="account-switcher-title">
      <h3 id="account-switcher-title" class="py-3 text-sm font-semibold text-slate-600">
        {{ selectedChildName ? `${selectedChildName}的账户` : "选择账户" }}
      </h3>
      <AccountPicker
        v-if="accounts.length || investment?.data || investment?.error"
        :investment="investment"
        :accounts="accounts"
        :selected-account-id="selectedAccountId"
        :balances="balances"
        :format-amount="formatAmount"
        :on-select-account="onSelectAccount"
      />
      <div v-if="!accounts.length && !investment?.data" class="mt-2 rounded-xl bg-slate-50 px-4 py-3">
        <p class="text-sm font-medium text-slate-600">
          {{ selectedChildName ? "这个孩子还没有储蓄账户" : "请先选择孩子" }}
        </p>
        <button
          type="button"
          class="button-quiet mt-1 px-0"
          @click="onOpenSettings(selectedChildId ? 'accounts' : 'members')"
        >
          {{ selectedChildId ? "前往设置创建账户" : "前往设置添加孩子" }}
        </button>
      </div>
    </section>
    <p class="sr-only" role="status" aria-live="polite">
      <template v-if="selectedAccount">
        当前账户：{{ selectedChildName }} · {{ selectedAccount.name }}，余额{{
          formatAmount(balances[selectedAccount.id] ?? 0, selectedAccount.currency)
        }}
      </template>
    </p>
  </section>
</template>

<script setup lang="ts">
import type { InvestmentState } from "../composables/useInvestment";
import { computed } from "vue";
import AccountPicker from "./AccountPicker.vue";
import Avatar from "./Avatar.vue";
import type { Account, AppUser } from "../types";
import type { AvatarOption } from "../config";

const props = defineProps<{
  investment?: InvestmentState;
  childUsers: AppUser[];
  selectedChildId: string | null;
  selectedChildName: string | null;
  avatarOptions: AvatarOption[];
  accounts: Account[];
  selectedAccountId: string | null;
  balances: Record<string, number>;
  formatAmount: (amount: number, currency: string) => string;
  onSelectChild: (id: string) => void;
  onSelectAccount: (id: string) => void;
  onOpenSettings: (section: "members" | "accounts") => void;
}>();

const selectedAccount = computed(() =>
  props.accounts.find((account) => account.id === props.selectedAccountId),
);
</script>
