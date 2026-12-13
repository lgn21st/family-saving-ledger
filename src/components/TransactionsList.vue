<template>
  <section ref="panel" class="surface-card px-4 pb-2 sm:px-5" aria-labelledby="transactions-title">
    <div :inert="Boolean(detail || confirmingTransaction || noteTransaction) || undefined">
      <div class="flex items-center justify-between gap-2 pt-2">
        <h3 id="transactions-title" class="section-title">{{ historyOpen ? "交易记录" : "最近交易" }}</h3>
        <button
          v-if="transactions.length || historyOpen"
          type="button"
          class="button-quiet min-h-11 text-brand-700"
          :aria-expanded="historyOpen"
          @click="toggleHistory"
        >
          {{ historyOpen ? "返回最近交易" : "全部记录与搜索" }}
        </button>
      </div>

      <div v-if="historyOpen" class="mt-2 grid gap-2 sm:grid-cols-[1fr_160px]">
        <label class="sr-only" for="transaction-search">搜索交易</label>
        <input
          id="transaction-search"
          ref="searchInput"
          v-model="searchTerm"
          type="search"
          name="transaction-search"
          autocomplete="off"
          placeholder="搜索备注、金额或类型"
          aria-describedby="transaction-search-scope"
          class="app-input"
        />
        <label class="sr-only" for="transaction-type-filter">交易类型</label>
        <select
          id="transaction-type-filter"
          v-model="typeFilter"
          name="transaction-type-filter"
          class="app-input"
        >
          <option value="all">全部类型</option>
          <option v-for="(label, type) in transactionLabels" :key="type" :value="type">
            {{ label }}
          </option>
          <template v-if="transactions.some(row => row.investment_kind)">
            <option v-for="(label, type) in investmentLabels" :key="type" :value="type">{{ label }}</option>
          </template>
        </select>
      </div>

      <div v-if="historyOpen" class="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p id="transaction-search-scope" class="text-xs leading-5 text-slate-500" role="status">
          <span>{{ hasMore ? "已加载" : "共" }} {{ transactions.length }} 笔</span>
          <template v-if="hasFilters"> · 找到 {{ filteredTransactions.length }} 笔</template>
          <template v-if="hasMore"> · 仅搜索已加载的记录</template>
        </p>
        <button
          v-if="hasFilters && hasMore && onLoadAll"
          type="button"
          class="button-secondary min-h-11 text-xs"
          :disabled="loading"
          @click="searchAllHistory"
        >
          {{ loading ? "正在加载历史…" : "搜索全部历史" }}
        </button>
        <button v-if="hasFilters" type="button" class="button-quiet min-h-11 text-xs" @click="clearFilters">
          清除筛选
        </button>
      </div>

      <div
        v-if="transactions.length === 0 && loading"
        class="mt-5 rounded-2xl bg-slate-50 px-5 py-10 text-center"
        role="status"
      >
        <p class="text-sm font-medium text-slate-600">正在加载交易记录…</p>
      </div>
      <div v-else-if="transactions.length === 0" class="mt-5 rounded-2xl bg-slate-50 px-5 py-10 text-center">
        <p class="text-sm font-medium text-slate-600">暂无交易</p>
        <p class="mt-1 text-xs text-slate-400">记录第一笔收支后会显示在这里。</p>
      </div>
      <template v-else>
        <div
          v-if="filteredTransactions.length === 0"
          class="mt-5 rounded-2xl bg-slate-50 px-5 py-10 text-center"
        >
          <p class="text-sm font-medium text-slate-600">
            {{ hasMore ? "已加载记录中没有匹配的交易" : "没有匹配的交易" }}
          </p>
          <p v-if="historyOpen && hasMore" class="mt-2 text-xs text-slate-500">
            试试加载更早的记录，或调整搜索条件。
          </p>
        </div>
        <ul v-else class="mt-1">
          <template v-for="(transaction, index) in visibleRows" :key="transaction.id">
            <li
              v-if="historyOpen && shouldShowMonth(transaction, index)"
              class="sticky top-0 z-10 border-y border-slate-100 bg-white/95 py-2 text-xs font-semibold text-slate-500 backdrop-blur"
            >
              {{ formatMonth(transaction.created_at) }}
            </li>
            <li
              @pointerdown="startLongPress(transaction, $event)"
              @pointerup="cancelLongPress"
              @pointercancel="cancelLongPress"
              @pointerleave="cancelLongPress"
              @pointermove="handlePointerMove($event)"
            >
              <button
                type="button"
                class="flex w-full items-center gap-2.5 border-t border-slate-100 py-2.5 text-left hover:bg-brand-50"
                :aria-label="actionsLabel(transaction)"
                :aria-expanded="detail?.id === transaction.id"
                aria-haspopup="dialog"
                @click="openActions(transaction, $event.currentTarget)"
              >
                <TransactionIcon :type="transaction.type" />
                <span class="min-w-0 flex-1">
                  <span
                    class="block truncate text-sm font-semibold"
                    :class="{ 'line-through': transaction.is_void }"
                  >
                    {{ rowTitle(transaction) }}
                  </span>
                  <span class="block text-xs text-slate-500">
                    <span>{{ labelFor(transaction) }}</span> ·
                    <time :datetime="transaction.created_at">{{
                      formatTimestamp(transaction.created_at)
                    }}</time>
                  </span>
                </span>
                <span class="max-w-[45%] break-all text-right text-sm font-semibold">
                  <span
                    :class="
                      transaction.is_void ? 'line-through text-slate-500' : transactionTone(transaction)
                    "
                    >{{ formatSignedAmount(transaction) }}</span
                  >
                  <span v-if="transaction.is_void" class="block text-xs text-slate-600">已作废</span>
                </span>
                <span aria-hidden="true" class="text-slate-400">›</span>
              </button>
            </li>
          </template>
        </ul>
        <button
          v-if="historyOpen && hasMore"
          type="button"
          class="button-secondary mt-4 w-full"
          :disabled="loading"
          @click="onLoadMore"
        >
          {{ loading ? "加载中…" : "加载更多" }}
        </button>
      </template>
    </div>

    <ConfirmActionDialog
      v-if="detail"
      title-id="detail-title"
      description-id="detail-description"
      :kicker="detail.is_void ? '已作废 · 不计入余额' : labelFor(detail)"
      tone="primary"
      title="交易详情"
      :description="formatTimestamp(detail.created_at)"
      :on-cancel="closeActions"
    >
      <p class="mt-4 break-all text-2xl font-bold">{{ formatSignedAmount(detail) }}</p>
      <p v-if="getTransactionContext" class="mt-2 break-all text-sm text-slate-600">
        {{ getTransactionContext(detail) }}
      </p>
      <p class="mt-3 whitespace-pre-wrap break-all">{{ getTransactionNote(detail) }}</p>
      <template #actions>
        <div v-if="canManage(detail)" class="mt-5 grid gap-2">
          <button
            type="button"
            class="button-primary"
            :disabled="!canEditNote(detail)"
            @click="openNote(detail)"
          >
            修改备注
          </button>
          <p v-if="detail.related_account_id && !canEditNote(detail)" class="text-sm text-slate-500">
            旧备注无法自动分离
          </p>
          <button type="button" class="button-danger min-h-11" @click="requestVoid(detail)">作废交易</button>
        </div>
      </template>
    </ConfirmActionDialog>
    <TransactionNoteDialog
      v-if="noteTransaction && onUpdateNote"
      :transaction="noteTransaction"
      :format-signed-amount="formatSignedAmount"
      :get-transaction-context="getTransactionContext"
      :format-timestamp="formatTimestamp"
      :on-update-note="onUpdateNote"
      :on-close="closeNote"
    />
    <ConfirmActionDialog
      v-if="confirmingTransaction"
      title-id="void-dialog-title"
      description-id="void-dialog-description"
      kicker="作废后无法恢复"
      title="作废这笔交易？"
      description="交易会标记为已作废，并影响当前余额。"
      :detail="confirmingTransaction.related_account_id ? '本次会同时作废转出和转入两笔记录。' : ''"
      confirm-label="确认作废"
      :loading="loading"
      :on-cancel="cancelConfirm"
      :on-confirm="confirmVoid"
    >
      <dl class="mt-4 space-y-3 rounded-2xl bg-slate-50 p-4 text-sm">
        <div>
          <dt class="text-xs text-slate-500">
            {{ confirmingTransaction.related_account_id ? "转出 → 转入" : "账户" }}
          </dt>
          <dd class="mt-1 break-words font-medium text-slate-900">
            {{ getTransactionContext?.(confirmingTransaction) ?? "账户信息不可用" }}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-slate-500">{{ transactionLabels[confirmingTransaction.type] }}</dt>
          <dd class="numeric mt-1 font-semibold text-slate-950">
            {{ formatSignedAmount(confirmingTransaction) }}
          </dd>
        </div>
        <div v-if="voidPreview.length">
          <dt class="text-xs text-slate-500">预计作废后余额</dt>
          <dd v-for="item in voidPreview" :key="item.label" class="mt-1 font-semibold">{{ item.label }} {{ item.change }}</dd>
        </div>
        <div>
          <dt class="text-xs text-slate-500">备注</dt>
          <dd class="mt-1 break-words text-slate-700">{{ getTransactionNote(confirmingTransaction) }}</dd>
        </div>
        <div>
          <dt class="text-xs text-slate-500">交易时间</dt>
          <dd class="mt-1 text-slate-700">
            <time :datetime="confirmingTransaction.created_at">{{
              formatTimestamp(confirmingTransaction.created_at)
            }}</time>
          </dd>
        </div>
      </dl>
    </ConfirmActionDialog>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, toRefs } from "vue";
import ConfirmActionDialog from "./ConfirmActionDialog.vue";
import TransactionNoteDialog from "./TransactionNoteDialog.vue";
import TransactionIcon from "./TransactionIcon.vue";
import type { Transaction, UpdateTransactionNoteInput, TransactionNoteResult } from "../types";

const props = defineProps<{
  balances?: Record<string, number>;
  timeZone?: string;
  transactions: Transaction[];
  hasMore: boolean;
  loading: boolean;
  canVoid?: boolean;
  transactionLabels: Record<Transaction["type"], string>;
  formatSignedAmount: (transaction: Transaction) => string;
  transactionTone: (transaction: Transaction) => string;
  getTransactionNote: (transaction: Transaction) => string;
  getTransactionContext?: (transaction: Transaction) => string;
  formatTimestamp: (value: string) => string;
  onLoadMore: () => void;
  onLoadAll?: () => void | Promise<void>;
  onUpdateNote?: (input: UpdateTransactionNoteInput) => Promise<TransactionNoteResult>;
  onVoidTransaction?: (transaction: Transaction) => void | Promise<void>;
}>();

const { canVoid, onVoidTransaction } = toRefs(props);

const LONG_PRESS_MS = 600;
const MOVE_THRESHOLD = 10;
const pressTimer = ref<number | null>(null);
const pressTargetId = ref<string | null>(null);
const startX = ref(0);
const startY = ref(0);
const confirmingTransaction = ref<Transaction | null>(null);
const voidPreview = computed(() => {
  const row = confirmingTransaction.value;
  if (!row || !props.balances) return [];
  const preview = (id: string, label: string, sign: number) => {
    const before = props.balances?.[id];
    if (before == null) return { label, change: "余额暂不可用" };
    const after = (Math.round(before * 100) + sign * Math.round(row.amount * 100)) / 100;
    const result = after < 0 ? "余额不足" : after.toFixed(2) + " " + row.currency;
    return { label, change: before.toFixed(2) + " → " + result };
  };
  if (!row.related_account_id) return [preview(row.account_id, "", row.type === "deposit" ? -1 : 1)];
  const incoming = row.type === "transfer_in";
  return [
    preview(incoming ? row.related_account_id : row.account_id, "转出方", 1),
    preview(incoming ? row.account_id : row.related_account_id, "转入方", -1),
  ];
});
const noteTransaction = ref<Transaction | null>(null);
const detailId = ref<string | null>(null);
const detail = computed(() => props.transactions.find((row) => row.id === detailId.value));
const historyOpen = ref(false);
const panel = ref<HTMLElement | null>(null);
const toggleHistory = async () => {
  historyOpen.value = !historyOpen.value;
  clearFilters();
  await nextTick();
  if (historyOpen.value) panel.value?.scrollIntoView?.({block: "start"});
};
const investmentLabels = { contribution: "转入投资", payout: "投资转回" };
const labelFor = (row: Transaction) =>
  row.investment_kind ? investmentLabels[row.investment_kind] : props.transactionLabels[row.type];
const canManage = (row: Transaction) =>
  canVoid?.value && !props.loading && !row.is_void && !row.investment_kind && row.type !== "interest";
const canEditNote = (transaction: Transaction) =>
  Boolean(props.onUpdateNote) &&
  !transaction.is_void &&
  !transaction.investment_kind && transaction.type !== "interest" &&
  (!transaction.related_account_id || transaction.note_prefix != null);
const rowTitle = (row: Transaction) => {
  const note = row.user_note || props.getTransactionNote(row);
  return !note || note === "—" ? labelFor(row) : note;
};
const actionsLabel = (transaction: Transaction) =>
  `${canManage(transaction) ? "更多操作" : "交易详情"}：${transaction.is_void ? "已作废 " : ""}${props.getTransactionNote(transaction)}，${labelFor(transaction)}，${props.formatSignedAmount(transaction)}，${props.formatTimestamp(transaction.created_at)}`;
const restoreFocus = async () => {
  await nextTick();
  if (returnFocusElement.value?.isConnected) returnFocusElement.value.focus({ preventScroll: true });
  else searchInput.value?.focus({ preventScroll: true });
  returnFocusElement.value = null;
};
const openActions = (transaction: Transaction, trigger: EventTarget | null) => {
  if (trigger instanceof HTMLElement) returnFocusElement.value = trigger;
  detailId.value = transaction.id;
};
const closeActions = () => {
  detailId.value = null;
  void restoreFocus();
};
const openNote = (transaction: Transaction) => {
  if (!canVoid?.value || !canEditNote(transaction)) return;
  detailId.value = null;
  noteTransaction.value = transaction;
};
const closeNote = () => {
  noteTransaction.value = null;
  void restoreFocus();
};
const searchInput = ref<HTMLInputElement | null>(null);
const searchTerm = ref("");
const searchAllHistory = async () => {
  try {
    await props.onLoadAll?.();
  } finally {
    await nextTick();
    searchInput.value?.focus({ preventScroll: true });
  }
};
const typeFilter = ref<"all" | Transaction["type"] | keyof typeof investmentLabels>("all");
const hasFilters = computed(() => Boolean(searchTerm.value.trim()) || typeFilter.value !== "all");
const returnFocusElement = ref<HTMLElement | null>(null);
const monthFormatter = computed(
  () =>
    new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "long",
      timeZone: props.timeZone,
    }),
);

const formatMonth = (value: string) => monthFormatter.value.format(new Date(value));
const filteredTransactions = computed(() => {
  const query = searchTerm.value.trim().toLocaleLowerCase("zh-CN");
  return props.transactions.filter((transaction) => {
    if (typeFilter.value !== "all" && (transaction.investment_kind ?? transaction.type) !== typeFilter.value) return false;
    if (!query) return true;
    const searchable = [
      labelFor(transaction),
      props.getTransactionNote(transaction),
      props.formatSignedAmount(transaction),
      props.formatTimestamp(transaction.created_at),
    ]
      .join(" ")
      .toLocaleLowerCase("zh-CN");
    return searchable.includes(query);
  });
});

const visibleRows = computed(() =>
  historyOpen.value ? filteredTransactions.value : props.transactions.slice(0, 4),
);

const shouldShowMonth = (transaction: Transaction, index: number) => {
  if (index === 0) return true;
  const previous = filteredTransactions.value[index - 1];
  return !previous || formatMonth(previous.created_at) !== formatMonth(transaction.created_at);
};

const clearFilters = () => {
  searchTerm.value = "";
  typeFilter.value = "all";
};

const clearPressTimer = () => {
  if (pressTimer.value === null) return;
  window.clearTimeout(pressTimer.value);
  pressTimer.value = null;
};

const requestVoid = (transaction: Transaction) => {
  if (!canManage(transaction)) return;
  detailId.value = null;
  confirmingTransaction.value = transaction;
};

const startLongPress = (transaction: Transaction, event: PointerEvent) => {
  if (!canManage(transaction)) return;
  const trigger = (event.currentTarget as HTMLElement).querySelector("button");
  pressTargetId.value = transaction.id;
  startX.value = event.clientX;
  startY.value = event.clientY;
  clearPressTimer();
  pressTimer.value = window.setTimeout(() => {
    pressTimer.value = null;
    if (pressTargetId.value === transaction.id) openActions(transaction, trigger);
  }, LONG_PRESS_MS);
};

const cancelLongPress = () => {
  clearPressTimer();
  pressTargetId.value = null;
};

onBeforeUnmount(cancelLongPress);

const handlePointerMove = (event: PointerEvent) => {
  if (pressTimer.value === null) return;
  const deltaX = Math.abs(event.clientX - startX.value);
  const deltaY = Math.abs(event.clientY - startY.value);
  if (deltaX > MOVE_THRESHOLD || deltaY > MOVE_THRESHOLD) cancelLongPress();
};

const cancelConfirm = async () => {
  confirmingTransaction.value = null;
  await restoreFocus();
};

const confirmVoid = async () => {
  if (confirmingTransaction.value && onVoidTransaction?.value) {
    await onVoidTransaction.value(confirmingTransaction.value);
  }
  confirmingTransaction.value = null;
  await restoreFocus();
};
</script>
