<template>
  <div v-if="selectedAccount" class="min-w-0 space-y-3">
    <h2 class="sr-only lg:not-sr-only lg:font-semibold">{{ selectedAccount.name }} · 账户明细</h2>
    <AccountTrendCard
      :key="`trend-${selectedAccount.id}`"
      :time-zone="timeZone"
      :chart-points="chartPoints"
      :currency="selectedAccount.currency"
    />
    <TransactionsList
      :key="selectedAccount.id"
      :time-zone="timeZone"
      :balances="balances"
      :transactions="pagedTransactions"
      :has-more="hasMoreTransactions"
      :loading="transactionLoading"
      :can-void="canVoid"
      :transaction-labels="transactionLabels"
      :format-signed-amount="formatSignedAmount"
      :transaction-tone="transactionTone"
      :get-transaction-note="getTransactionNote"
      :get-transaction-context="getTransactionContext ?? (() => selectedAccount?.name ?? '')"
      :format-timestamp="formatTimestamp"
      :on-update-note="onUpdateNote"
      :on-load-more="onLoadMore"
      :on-load-all="onLoadAll"
      :on-void-transaction="onVoidTransaction"
    />
  </div>
  <p v-else class="surface-card p-8 text-center text-sm text-slate-500">暂无账户。</p>
</template>

<script setup lang="ts">
import AccountTrendCard from "./AccountTrendCard.vue";
import TransactionsList from "./TransactionsList.vue";
import type { Account, Transaction, UpdateTransactionNoteInput, TransactionNoteResult } from "../types";
import type { ChartPoint } from "../composables/useChartData";

defineProps<{
  balances?: Record<string, number>;
  timeZone?: string;
  selectedAccount: Account | null;
  chartPoints: ChartPoint[];
  pagedTransactions: Transaction[];
  hasMoreTransactions: boolean;
  transactionLoading: boolean;
  canVoid?: boolean;
  transactionLabels: Record<Transaction["type"], string>;
  formatSignedAmount: (transaction: Transaction) => string;
  transactionTone: (transaction: Transaction) => string;
  getTransactionNote: (transaction: Transaction) => string;
  getTransactionContext?: (transaction: Transaction) => string;
  formatTimestamp: (value: string) => string;
  onUpdateNote?: (input: UpdateTransactionNoteInput) => Promise<TransactionNoteResult>;
  onLoadMore: () => void;
  onLoadAll?: () => void | Promise<void>;
  onVoidTransaction?: (transaction: Transaction) => void | Promise<void>;
}>();
</script>
