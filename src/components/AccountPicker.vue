<template>
  <div class="surface-card divide-y divide-slate-100 overflow-hidden" role="group" aria-label="选择账户">
    <button
      v-for="account in accounts"
      :key="account.id"
      type="button"
      class="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 py-2.5 text-left text-sm font-medium hover:bg-brand-50 aria-pressed:bg-mint aria-pressed:text-emerald-800 focus-visible:outline-offset-[-4px]"
      :aria-pressed="account.id === selectedAccountId"
      @click="onSelectAccount(account.id)"
    >
      <span class="flex min-w-0 items-center gap-2 break-all">
        <span
          class="size-2 shrink-0 rounded-full"
          :class="account.id === selectedAccountId ? 'bg-emerald-600' : 'bg-slate-300'"
          aria-hidden="true"
        />
        {{ account.name }}
      </span>
      <strong
        class="numeric ml-auto break-all"
        :class="account.id === selectedAccountId ? 'text-xl' : 'text-base'"
      >
        {{ formatAmount(balances[account.id] ?? 0, account.currency) }}
      </strong>
    </button>
  </div>
</template>

<script setup lang="ts">
import type { Account } from "../types";

defineProps<{
  accounts: Account[];
  selectedAccountId: string | null;
  balances: Record<string, number>;
  formatAmount: (amount: number, currency: string) => string;
  onSelectAccount: (id: string) => void;
}>();
</script>
