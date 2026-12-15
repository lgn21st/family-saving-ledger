<template>
  <div class="surface-card divide-y divide-slate-100 overflow-hidden" role="group" aria-label="选择账户">
    <button
      v-for="account in accounts"
      :key="account.id"
      type="button"
      class="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 py-2.5 text-left text-sm font-medium hover:bg-brand-50 aria-pressed:bg-[var(--account-bg)] aria-pressed:text-[var(--account-ink)] focus-visible:outline-offset-[-4px]"
      :data-currency="account.currency"
      :aria-pressed="account.id === selectedAccountId"
      @click="onSelectAccount(account.id)"
    >
      <span class="flex min-w-0 items-center gap-2 break-all">
        <span
          class="size-2 shrink-0 rounded-full"
          :class="account.id === selectedAccountId ? 'bg-[var(--account-ink)]' : 'bg-slate-300'"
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
    <button
      v-if="investment?.data" type="button" :aria-pressed="investment.selected"
      class="flex min-h-12 w-full flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm font-medium text-brand-900 hover:bg-brand-50 aria-pressed:bg-[#eee3ff] focus-visible:outline-offset-[-4px]"
      @click="investment.select()">
      <span class="flex items-center gap-2">
        <span class="size-2 rounded-full" :class="investment.selected ? 'bg-brand-700' : 'bg-slate-300'" />
        投资账户 · {{ investmentName }}
      </span>
      <strong class="numeric ml-auto break-all" :class="investment.selected ? 'text-xl' : 'text-base'">
        {{ investmentTotal(investment.data) }}
      </strong>
    </button>
    <div v-if="investment?.error && !investment.selected" role="alert" class="px-4 text-sm">
      {{ investmentName }}账户暂时无法更新
      <button type="button" class="button-quiet min-h-11" @click="investment.retry()">重试投资记录</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { investmentName, investmentTotal } from "../utils/investment";
import type { InvestmentState } from "../composables/useInvestment";
import type { Account } from "../types";

defineProps<{
  investment?: InvestmentState;
  accounts: Account[];
  selectedAccountId: string | null;
  balances: Record<string, number>;
  formatAmount: (amount: number, currency: string) => string;
  onSelectAccount: (id: string) => void;
}>();
</script>
