<template>
  <main
    v-show="!hidden"
    :id="hidden ? undefined : 'main-content'"
    tabindex="-1"
    class="page-container min-h-0 flex-1 overflow-y-auto py-3 sm:py-6"
  >
    <div
      class="dashboard"
      :inert="showQuickTransaction || undefined"
      :aria-hidden="showQuickTransaction ? 'true' : undefined"
    >
      <div class="min-w-0 space-y-3">
        <LedgerNavigatorPanel
          :child-users="childUsers"
          :selected-child-id="selectedChildId"
          :selected-child-name="selectedChildName"
          :avatar-options="avatarOptions"
          :accounts="selectedChildAccounts"
          :investment="investment"
          :selected-account-id="investment?.selected ? null : selectedAccountId"
          :balances="balances"
          :format-amount="formatAmount"
          :on-select-child="onSelectChild"
          :on-select-account="onSelectAccount"
          :on-open-settings="onOpenSettings"
        />

      </div>

      <InvestmentCard v-if="investment?.selected" :key="investment.data?.childId" :state="investment" />
      <AccountDetailPanel
        v-else-if="selectedAccount"
        :time-zone="timeZone"
        :balances="balances"
        :selected-account="selectedAccount"
        :chart-points="chartPoints"
        :paged-transactions="pagedTransactions"
        :has-more-transactions="hasMoreTransactions"
        :transaction-loading="transactionLoading"
        :can-void="canEdit && !transactionLoading"
        :transaction-labels="transactionLabels"
        :format-signed-amount="formatSignedAmount"
        :transaction-tone="transactionTone"
        :get-transaction-note="getTransactionNote"
        :get-transaction-context="getTransactionContext"
        :format-timestamp="formatTimestamp"
        :on-update-note="onUpdateNote"
        :on-load-more="onLoadMore"
        :on-load-all="onLoadAll"
        :on-void-transaction="onVoidTransaction"
      />
    </div>

    <slot v-if="showQuickTransaction" name="entry" :on-close="closeQuickTransaction" />
  </main>
  <footer
    v-if="!investment?.selected && (selectedAccount || hasPendingWrite)"
    v-show="!hidden"
    class="entry-actionbar shrink-0 border-t border-slate-200 bg-white pt-3"
    :inert="showQuickTransaction || undefined"
    :aria-hidden="showQuickTransaction ? 'true' : undefined"
  >
    <div class="page-container flex justify-center lg:justify-end">
      <button
        ref="quickTransactionTrigger"
        type="button"
        class="button-primary min-h-12 w-full gap-2 text-base sm:max-w-sm lg:max-w-60"
        aria-haspopup="dialog"
        :aria-expanded="showQuickTransaction"
        @click="showQuickTransaction = true"
      >
        <svg aria-hidden="true" class="size-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M4 10h12M10 4v12" />
        </svg>
        记一笔
      </button>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { nextTick, ref } from "vue";

import type { InvestmentState } from "../composables/useInvestment";
import InvestmentCard from "./InvestmentCard.vue";
import AccountDetailPanel from "./AccountDetailPanel.vue";
import LedgerNavigatorPanel from "./LedgerNavigatorPanel.vue";
import type {
  Account,
  AppUser,
  Transaction,
  UpdateTransactionNoteInput,
  TransactionNoteResult,
} from "../types";
import type { AvatarOption } from "../config";
import type { ChartPoint } from "../composables/useChartData";

const showQuickTransaction = ref(false);
const quickTransactionTrigger = ref<HTMLButtonElement | null>(null);

const closeQuickTransaction = async () => {
  showQuickTransaction.value = false;
  await nextTick();
  quickTransactionTrigger.value?.focus();
};

defineProps<{
  investment?: InvestmentState;
  hidden?: boolean;
  hasPendingWrite?: boolean;
  timeZone?: string;
  childUsers: AppUser[];
  avatarOptions: AvatarOption[];
  formatAmount: (amount: number, currency: string) => string;
  selectedChildId: string | null;
  selectedChildName: string | null;
  onSelectChild: (id: string) => void;
  selectedChildAccounts: Account[];
  selectedAccountId: string | null;
  balances: Record<string, number>;
  onSelectAccount: (id: string) => void;
  onOpenSettings: (section: "members" | "accounts") => void;
  selectedAccount: Account | null;
  canEdit: boolean;
  chartPoints: ChartPoint[];
  pagedTransactions: Transaction[];
  hasMoreTransactions: boolean;
  transactionLoading: boolean;
  transactionLabels: Record<Transaction["type"], string>;
  formatSignedAmount: (transaction: Transaction) => string;
  transactionTone: (transaction: Transaction) => string;
  getTransactionNote: (transaction: Transaction) => string;
  getTransactionContext: (transaction: Transaction) => string;
  formatTimestamp: (value: string) => string;
  onUpdateNote?: (input: UpdateTransactionNoteInput) => Promise<TransactionNoteResult>;
  onLoadMore: () => void;
  onLoadAll?: () => void | Promise<void>;
  onVoidTransaction: (transaction: Transaction) => void | Promise<void>;
}>();
</script>
