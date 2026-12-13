<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[80] flex items-end bg-slate-950/55 backdrop-blur-sm sm:items-center sm:justify-center sm:px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-transaction-title"
      @click.self="requestClose"
      @keydown="handleKeydown"
    >
      <section
        ref="panelElement"
        class="transaction-sheet flex w-full flex-col overflow-hidden rounded-t-[2rem] bg-white shadow-2xl sm:max-w-lg sm:rounded-[2rem]"
        tabindex="-1"
        :aria-busy="loading"
      >
        <div class="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 px-5 py-3">
          <div>
            <h2 id="quick-transaction-title" class="mt-1 text-xl font-semibold text-slate-950">记一笔</h2>
            <p v-if="successDetails" class="mt-1 text-sm text-slate-500">
              {{ successDetails.warning ? "交易已保存，余额暂未刷新。" : "交易已保存，并已更新账户余额。" }}
            </p>
          </div>
          <button type="button" class="button-quiet min-h-11" :disabled="loading" @click="requestClose">
            关闭
          </button>
        </div>

        <div
          v-if="successDetails"
          class="overflow-y-auto overscroll-contain p-5 text-center sm:p-6"
          role="status"
          aria-live="polite"
        >
          <div
            class="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-3xl text-emerald-700"
          >
            ✓
          </div>
          <h3 class="mt-4 text-xl font-semibold text-slate-950">
            {{ successDetails.actionLabel }} {{ successDetails.formattedAmount }}
          </h3>
          <p class="mt-2 text-sm text-slate-500">{{ successDetails.accountLabel }}</p>
          <div v-if="!successDetails.warning" class="mt-5 rounded-2xl bg-mint px-4 py-4 text-emerald-800">
            <p class="text-xs font-medium text-emerald-700">当前余额</p>
            <p class="numeric mt-1 text-lg font-semibold">{{ formattedBalance }}</p>
          </div>
          <p
            v-if="successDetails.warning"
            class="mt-5 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900"
            role="alert"
          >
            {{ successDetails.warning }}
          </p>
          <div class="mt-6 grid grid-cols-2 gap-3">
            <button
              type="button"
              class="button-secondary min-h-12"
              :disabled="Boolean(successDetails.warning)"
              @click="startAnotherEntry"
            >
              再记一笔
            </button>
            <button ref="completeButton" type="button" class="button-primary min-h-12" @click="onClose">
              完成
            </button>
          </div>
        </div>

        <div v-else-if="pendingWrite" class="space-y-4 overflow-y-auto p-5 sm:p-6">
          <p class="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900" role="alert">
            {{
              loading
                ? "正在确认交易，请稍候…"
                : (submissionError ?? "交易结果尚未确认，请先确认原操作，勿重复记账。")
            }}
          </p>
          <p class="text-sm text-slate-600">
            {{
              pendingWrite.fn === "transfer_between_accounts"
                ? "转账"
                : pendingWrite.args.p_type === "withdrawal"
                  ? "取出"
                  : "存入"
            }}
            {{ pendingWrite.args.p_amount }} · {{ pendingWrite.args.p_note || "无备注" }}
          </p>
          <button
            type="button"
            data-recover
            class="button-primary w-full"
            :disabled="loading"
            @click="recover"
          >
            {{ loading ? "正在确认…" : "确认原交易结果" }}
          </button>
        </div>

        <form v-else class="flex min-h-0 flex-1 flex-col" @submit.prevent="submit">
          <div class="min-h-0 overflow-y-auto overscroll-contain px-5 pb-5 sm:px-6">
            <div class="mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1" aria-label="记账类型">
              <button
                v-for="option in modeOptions"
                :key="option.value"
                type="button"
                class="min-h-11 rounded-xl px-2 text-sm font-semibold transition"
                :class="mode === option.value ? option.activeClass : 'text-slate-500 hover:text-slate-900'"
                :aria-pressed="mode === option.value"
                :disabled="loading"
                @click="selectMode(option.value)"
              >
                {{ option.label }}
              </button>
            </div>

            <div class="my-3 text-sm">
              <p class="break-all font-semibold">
                {{ selectedChild?.name }}
                <template v-if="selectedChildAccounts.length === 1 && selectedAccount">
                  · {{ selectedAccount.name }} · {{ selectedAccount.currency }}
                </template>
                <template v-else> · {{ mode === "transfer" ? "转出账户" : "账户" }}</template>
              </p>
              <div
                v-if="selectedChildAccounts.length > 1"
                class="mt-2 grid gap-2"
                :class="selectedChildAccounts.length === 2 ? 'grid-cols-2' : 'grid-cols-3'"
                role="group"
                aria-label="选择账户"
              >
                <button
                  v-for="account in selectedChildAccounts"
                  :key="account.id"
                  type="button"
                  class="entry-option px-1 py-1.5"
                  :aria-pressed="account.id === selectedAccountId"
                  :disabled="loading"
                  @click="chooseAccount(account.id)"
                >
                  <span class="block">{{ account.name }}</span>
                  <span class="text-xs">{{ account.currency }}</span>
                </button>
              </div>
              <p v-else-if="!selectedAccount" class="mt-2 text-slate-600">
                该孩子暂无可用账户，请返回账本重新选择。
              </p>
            </div>

            <div class="space-y-3">
              <div v-if="mode === 'transfer'" role="group" aria-label="转入账户">
                <p class="field-label">转入账户</p>
                <div v-if="transferTargets.length" class="flex flex-wrap gap-2">
                  <button
                    v-for="account in transferTargets"
                    :key="account.id"
                    type="button"
                    class="entry-option"
                    :aria-pressed="transferTargetId === account.id"
                    :disabled="loading"
                    @click="chooseTarget(account.id)"
                  >
                    {{ account.ownerName }} · {{ account.name }} · {{ account.currency }}
                  </button>
                </div>
                <p v-else class="text-sm text-slate-600">没有其他同币种账户。</p>
              </div>

              <div>
                <label for="quick-amount" class="field-label">{{ amountLabel }}</label>
                <div class="relative">
                  <input
                    id="quick-amount"
                    :value="activeAmount"
                    name="quick-amount"
                    type="number"
                    min="0.01"
                    required
                    step="0.01"
                    inputmode="decimal"
                    autocomplete="off"
                    placeholder="0.00"
                    class="app-input numeric h-14 pr-16 text-2xl font-semibold"
                    :disabled="loading"
                    @input="onAmountInput"
                  />
                  <span
                    class="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-xs font-semibold text-slate-400"
                  >
                    {{ selectedAccountCurrency }}
                  </span>
                </div>
              </div>

              <p
                v-if="selectedAccount"
                class="numeric rounded-xl bg-brand-50 px-3 py-2 text-sm"
                role="status"
              >
                {{ mode === "transfer" ? "转出账户余额" : "余额" }} {{ formattedBalance }}
                <strong v-if="preview !== null" :class="preview < 0 ? 'text-rose-700' : 'text-brand-800'">
                  →
                  {{
                    preview < 0 ? "余额不足" : "预计 " + preview.toFixed(2) + " " + selectedAccountCurrency
                  }}
                </strong>
                <span v-if="targetPreview" class="mt-1 block">转入账户余额 {{ targetPreview }}</span>
              </p>
              <div>
                <label for="quick-note" class="field-label">
                  <template v-if="mode === 'transfer'">备注（可选）</template>
                  <template v-else>用途或备注<span aria-hidden="true">（必填）</span></template>
                </label>
                <input
                  id="quick-note"
                  :value="activeNote"
                  name="quick-note"
                  type="text"
                  autocomplete="off"
                  :placeholder="notePlaceholder"
                  class="app-input"
                  :disabled="loading"
                  :required="mode !== 'transfer'"
                  @input="onNoteInput"
                />
                <div v-if="mode !== 'transfer'" class="mt-1 flex flex-wrap gap-1">
                  <button
                    v-for="note in suggestions"
                    :key="note"
                    type="button"
                    class="button-quiet min-h-11 px-2 text-brand-700"
                    :disabled="loading"
                    @click="
                      noteInput = note;
                      submissionError = null;
                    "
                  >
                    {{ note }}
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div class="sheet-footer shrink-0 border-t border-slate-100 bg-white px-5 pt-4 sm:px-6">
            <button
              type="submit"
              class="min-h-12 w-full rounded-2xl px-5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50"
              :class="submitClass"
              :disabled="submitDisabled"
              aria-describedby="quick-submit-help"
            >
              {{ loading ? "正在保存…" : submitLabel }}
            </button>
            <p id="quick-submit-help" class="mt-2 text-center text-xs text-slate-500" role="status">
              {{ loading ? "正在保存，请稍候…" : (submitDisabledReason ?? "确认账户和金额后提交。") }}
            </p>
            <p
              v-if="submissionError"
              class="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800"
              role="alert"
            >
              {{ submissionError }}
            </p>
          </div>
        </form>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { deferPwaReloadWhile } from "../app/pwaUpdates";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import type { LedgerActionResult } from "../types";
import type { EntryServices } from "./contracts";
import { useLedgerEntry } from "./useLedgerEntry";

type EntryMode = "deposit" | "withdrawal" | "transfer";

deferPwaReloadWhile(() => true);

const { services, onClose } = defineProps<{ services: EntryServices; onClose: () => void }>();
const {
  selectedChild,
  selectedChildAccounts,
  selectedAccountId,
  selectedAccount,
  selectedAccountBalance: formattedBalance,
  transferTargets,
  pendingWrite,
} = services;
const {
  amountInput,
  noteInput,
  transferAmount,
  transferTargetId,
  transferNote,
  loading,
  handleAddTransaction,
  handleTransfer,
  handleRetryPending,
} = useLedgerEntry(services);

const mode = ref<EntryMode>("deposit");
const panelElement = ref<HTMLElement | null>(null);
const completeButton = ref<HTMLButtonElement | null>(null);
const submissionError = ref<string | null>(null);
const successDetails = ref<{
  actionLabel: string;
  formattedAmount: string;
  accountLabel: string;
  warning?: string;
} | null>(null);
let previousBodyOverflow = "";
let appRoot: HTMLElement | null = null;
let appWasInert = false;
let previousAppAriaHidden: string | null = null;

const modeOptions: Array<{ value: EntryMode; label: string; activeClass: string }> = [
  { value: "deposit", label: "存入", activeClass: "bg-mint text-emerald-800 shadow-sm" },
  { value: "withdrawal", label: "取出", activeClass: "bg-berry text-rose-800 shadow-sm" },
  { value: "transfer", label: "转账", activeClass: "bg-sky-100 text-sky-900 shadow-sm" },
];
const selectedAccountCurrency = computed(() => selectedAccount.value?.currency ?? "");
const activeAmount = computed(() => (mode.value === "transfer" ? transferAmount.value : amountInput.value));
const activeNote = computed(() => (mode.value === "transfer" ? transferNote.value : noteInput.value));
const suggestions = computed(() =>
  mode.value === "deposit" ? ["家务奖励", "零花钱", "长辈赠礼"] : ["文具", "图书", "零食"],
);
const amountError = computed(() => {
  const amount = Number(activeAmount.value);
  if (!activeAmount.value) return "请输入金额。";
  if (!Number.isFinite(amount) || amount <= 0) return "请输入大于 0 的金额。";
  if (!Number.isSafeInteger(Math.round(amount * 100))) return "金额过大。";
  if (amount !== Number(amount.toFixed(2))) return "金额最多保留两位小数。";
  return null;
});
const preview = computed(() => {
  const amount = Number(activeAmount.value);
  const balance = services.balances.value[selectedAccountId.value ?? ""];
  if (balance == null || amountError.value) return null;
  return (Math.round(balance * 100) + (mode.value === "deposit" ? 1 : -1) * Math.round(amount * 100)) / 100;
});
const targetPreview = computed(() => {
  if (mode.value !== "transfer" || !transferTargetId.value || preview.value == null || preview.value < 0)
    return null;
  const before = services.balances.value[transferTargetId.value];
  if (before == null) return "暂不可用";
  const after = (Math.round(before * 100) + Math.round(Number(activeAmount.value) * 100)) / 100;
  return before.toFixed(2) + " → 预计 " + after.toFixed(2) + " " + selectedAccountCurrency.value;
});
const amountLabel = computed(
  () => ({ deposit: "存入金额", withdrawal: "取出金额", transfer: "转账金额" })[mode.value],
);
const notePlaceholder = computed(() =>
  mode.value === "transfer" ? "例如：转入教育金" : "例如：零花钱、奖励、购买文具",
);
const submitLabel = computed(
  () => ({ deposit: "确认存入", withdrawal: "确认取出", transfer: "确认转账" })[mode.value],
);
const submitClass = computed(
  () =>
    ({
      deposit: "bg-emerald-600 hover:bg-emerald-700",
      withdrawal: "bg-rose-600 hover:bg-rose-700",
      transfer: "bg-sky-600 hover:bg-sky-700",
    })[mode.value],
);
const submitDisabledReason = computed(() => {
  if (!selectedChild.value) return "请返回账本选择孩子。";
  if (!selectedAccountId.value) return "请先选择账户。";
  if (mode.value === "transfer" && !transferTargets.value.length) return "暂无可用的转入账户。";
  if (amountError.value) return amountError.value;
  if (mode.value !== "transfer" && !activeNote.value.trim()) return "请填写用途或备注。";
  if (
    mode.value === "transfer" &&
    !transferTargets.value.some((account) => account.id === transferTargetId.value)
  ) {
    return "请选择转入账户。";
  }
  return null;
});

const submitDisabled = computed(() => loading.value || Boolean(submitDisabledReason.value));

watch(
  () => [selectedAccountId.value, transferTargets.value] as const,
  () => {
    if (!transferTargetId.value) return;
    const stillValid = transferTargets.value.some((account) => account.id === transferTargetId.value);
    if (!stillValid) transferTargetId.value = "";
  },
);

watch(loading, async (busy) => {
  await nextTick();
  if (busy) panelElement.value?.focus();
  else if (document.activeElement === panelElement.value) {
    panelElement.value
      ?.querySelector<HTMLButtonElement>(pendingWrite.value ? "[data-recover]" : 'button[type="submit"]')
      ?.focus();
  }
});

onMounted(async () => {
  previousBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  appRoot = document.getElementById("app");
  if (appRoot) {
    appWasInert = appRoot.hasAttribute("inert");
    previousAppAriaHidden = appRoot.getAttribute("aria-hidden");
    appRoot.setAttribute("inert", "");
    appRoot.setAttribute("aria-hidden", "true");
  }
  await nextTick();
  if (pendingWrite.value) panelElement.value?.querySelector<HTMLButtonElement>("[data-recover]")?.focus();
  else panelElement.value?.querySelector<HTMLInputElement>("#quick-amount")?.focus();
});

onBeforeUnmount(() => {
  document.body.style.overflow = previousBodyOverflow;
  if (!appRoot) return;
  if (!appWasInert) appRoot.removeAttribute("inert");
  if (previousAppAriaHidden === null) appRoot.removeAttribute("aria-hidden");
  else appRoot.setAttribute("aria-hidden", previousAppAriaHidden);
});

const chooseAccount = (id: string) => {
  if (id === selectedAccountId.value) return;
  submissionError.value = null;
  services.selectAccount(id);
};
const onAmountInput = (event: Event) => {
  submissionError.value = null;
  const value = (event.target as HTMLInputElement | null)?.value ?? "";
  if (mode.value === "transfer") transferAmount.value = value;
  else amountInput.value = value;
};
const onNoteInput = (event: Event) => {
  submissionError.value = null;
  const value = (event.target as HTMLInputElement | null)?.value ?? "";
  if (mode.value === "transfer") transferNote.value = value;
  else noteInput.value = value;
};
const chooseTarget = (id: string) => {
  submissionError.value = null;
  transferTargetId.value = id;
};
const selectMode = (nextMode: EntryMode) => {
  submissionError.value = null;
  mode.value = nextMode;
};
const requestClose = () => {
  if (!loading.value) onClose();
};
const recover = async () => {
  submissionError.value = null;
  try {
    const result = await handleRetryPending();
    if (result.ok) onClose();
    else submissionError.value = result.message;
  } catch {
    submissionError.value = "交易结果尚未确认，请稍后重试确认。";
  }
};
const submit = async () => {
  if (submitDisabled.value) return;
  submissionError.value = null;
  const submittedMode = mode.value;
  const amount = Number.parseFloat(activeAmount.value);
  const sourceAccount = selectedAccount.value;
  const childName = selectedChild.value?.name;
  const transferTarget = transferTargets.value.find((account) => account.id === transferTargetId.value);
  let result: LedgerActionResult;
  try {
    result =
      submittedMode === "transfer" ? await handleTransfer() : await handleAddTransaction(submittedMode);
  } catch {
    submissionError.value = "暂时无法确认保存结果，请稍后查看交易记录再操作。";
    return;
  }

  if (!result.ok) {
    submissionError.value = result.message;
    return;
  }

  const sourceLabel = [childName, sourceAccount?.name].filter(Boolean).join(" · ");
  const targetLabel = transferTarget ? `${transferTarget.ownerName} · ${transferTarget.name}` : "";
  successDetails.value = {
    warning: result.warning,
    actionLabel: { deposit: "已存入", withdrawal: "已取出", transfer: "已转账" }[submittedMode],
    formattedAmount: `${amount.toFixed(2)} ${sourceAccount?.currency ?? ""}`.trim(),
    accountLabel: submittedMode === "transfer" ? `${sourceLabel} → ${targetLabel}` : sourceLabel,
  };
  await nextTick();
  completeButton.value?.focus();
};
const startAnotherEntry = async () => {
  successDetails.value = null;
  submissionError.value = null;
  await nextTick();
  panelElement.value?.querySelector<HTMLInputElement>("#quick-amount")?.focus();
};
const handleKeydown = (event: KeyboardEvent) => {
  if (event.key === "Escape") {
    event.preventDefault();
    requestClose();
    return;
  }
  if (event.key !== "Tab" || !panelElement.value) return;
  const controls = Array.from(
    panelElement.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (!first || !last) {
    event.preventDefault();
    panelElement.value.focus();
    return;
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
};
</script>
