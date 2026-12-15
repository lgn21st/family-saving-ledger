<template>
  <section class="min-w-0 space-y-2" aria-labelledby="child-account-navigator-title">
    <template v-if="accounts.length || investment?.data || investment?.error">
      <div v-if="accounts.length && !investment?.selected" class="rounded-2xl bg-berry px-4 py-3 text-brand-900">
        <h2 id="child-account-navigator-title" class="text-sm font-semibold">我的储蓄</h2>
        <div class="flex flex-wrap gap-x-4">
          <p
            v-for="(total, currency) in currencyTotals"
            :key="currency"
            class="mt-1 break-all text-xl font-bold"
          >
            {{ formatAmount(total, currency) }}
          </p>
        </div>
      </div>
      <h3 :id="!accounts.length || investment?.selected ? 'child-account-navigator-title' : undefined" class="text-sm font-semibold text-slate-600">全部账户</h3>
      <AccountPicker
        :investment="investment"
        :accounts="accounts"
        :selected-account-id="selectedAccountId"
        :balances="balances"
        :format-amount="formatAmount"
        :on-select-account="onSelectAccount"
      />
      <section v-if="selectedAccount" class="surface-card bg-peach p-3" aria-labelledby="child-month-title">
        <h3 id="child-month-title" class="text-sm font-medium text-slate-600">
          {{ selectedAccount.name }} · 本月变化
        </h3>
        <template v-if="monthChanges">
          <details open>
            <summary class="mt-1 min-h-11 py-2 text-lg font-bold">
              {{
                monthNet === 0
                  ? "本月余额没有变化。"
                  : `本月比月初${monthNet > 0 ? "多" : "少"} ${formatAmount(Math.abs(monthNet), selectedAccount.currency)}`
              }}
            </summary>
            <dl class="mt-1 flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <template v-for="(label, type) in labels" :key="type">
                <div v-if="monthChanges[type] || ['deposit', 'withdrawal', 'interest'].includes(type)">
                  <dt class="text-slate-500">{{ label }}</dt>
                  <dd class="font-semibold">
                    {{ formatAmount(monthChanges[type] ?? 0, selectedAccount.currency) }}
                  </dd>
                </div>
              </template>
            </dl>
            <p
              v-if="monthChanges.transfer_in || monthChanges.transfer_out"
              class="mt-3 text-xs text-slate-500"
            >
              在自己的账户之间转钱，储蓄总额不变。
            </p>
          </details>
        </template>
        <p v-else class="mt-2 text-sm" role="status">
          {{ loading ? "正在加载本月变化…" : "本月变化暂不可用。" }}
        </p>
      </section>
    </template>
    <div v-else class="mt-4 rounded-2xl bg-slate-50 px-5 py-8 text-center">
      <p class="text-sm font-medium text-slate-600">还没有储蓄账户</p>
      <p class="mt-1 text-xs text-slate-500">请让家长在设置中为你创建第一个账户。</p>
    </div>
    <p v-if="selectedAccount" class="sr-only" role="status" aria-live="polite">
      当前账户：{{ selectedAccount.name }}，余额{{
        formatAmount(balances[selectedAccount.id] ?? 0, selectedAccount.currency)
      }}
    </p>
  </section>
</template>

<script setup lang="ts">
import type { InvestmentState } from "../composables/useInvestment";
import AccountPicker from "./AccountPicker.vue";
import { computed } from "vue";
import type { Account, MonthChanges } from "../types";

const props = defineProps<{
  investment?: InvestmentState;
  groupedAccounts: Record<string, Account[]>;
  selectedAccountId: string | null;
  balances: Record<string, number>;
  monthChanges: MonthChanges | null;
  loading: boolean;
  formatAmount: (amount: number, currency: string) => string;
  onSelectAccount: (id: string) => void;
}>();

const accounts = computed(() => Object.values(props.groupedAccounts).flat());
const selectedAccount = computed(() =>
  accounts.value.find((account) => account.id === props.selectedAccountId),
);
const currencyTotals = computed(() =>
  Object.fromEntries(
    Object.entries(props.groupedAccounts).map(([currency, currencyAccounts]) => [
      currency,
      currencyAccounts.reduce((total, account) => total + (props.balances[account.id] ?? 0), 0),
    ]),
  ),
);
const monthNet = computed(() => {
  const totals = props.monthChanges;
  return totals
    ? Number(
        (
          totals.deposit + (totals.payout ?? 0) - (totals.contribution ?? 0) +
          totals.transfer_in +
          totals.interest -
          totals.withdrawal -
          totals.transfer_out
        ).toFixed(2),
      )
    : 0;
});
const labels = {
  deposit: "存入",
  withdrawal: "取出",
  interest: "收到利息",
  contribution: "转入投资",
  payout: "投资转回",
  transfer_in: "转入",
  transfer_out: "转出",
};
</script>
