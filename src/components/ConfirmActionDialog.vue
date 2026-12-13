<template>
  <Teleport to="body">
  <div
    ref="dialogElement"
    class="fixed inset-0 z-[90] flex items-end sm:items-center justify-center overscroll-contain bg-slate-950/55 sm:px-4 backdrop-blur-sm"
    role="dialog"
    tabindex="-1"
    :aria-busy="isBusy"
    aria-modal="true"
    :aria-labelledby="titleId"
    :aria-describedby="$slots.default ? `${descriptionId} ${descriptionId}-details` : descriptionId"
    @click.self="requestCancel"
    @keydown="handleKeydown"
  >
    <section class="max-h-[90dvh] w-full max-w-sm overflow-y-auto overscroll-contain rounded-t-3xl sm:rounded-2xl bg-white p-6 sheet-footer shadow-2xl">
      <p class="section-kicker" :class="tone === 'danger' ? 'text-rose-600' : 'text-brand-700'">
        {{ kicker }}
      </p>
      <h2 :id="titleId" class="mt-2 text-xl font-semibold text-slate-950">{{ title }}</h2>
      <p :id="descriptionId" class="mt-2 text-sm leading-6 text-slate-600">
        {{ description }}
      </p>
      <p v-if="detail" class="mt-2 text-sm leading-6 text-slate-500">{{ detail }}</p>
      <div v-if="$slots.default" :id="`${descriptionId}-details`"><slot /></div>
      <slot name="actions" />
      <div class="mt-6 grid grid-cols-2 gap-3">
        <button ref="cancelButton" type="button" class="button-secondary min-h-11" :class="{ 'col-span-2': !confirmLabel }" :disabled="isBusy" @click="requestCancel">
          {{ confirmLabel ? "取消" : "关闭" }}
        </button>
        <button
          v-if="confirmLabel"
          type="button"
          class="min-h-11 rounded-2xl px-4 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50"
          :class="tone === 'danger' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-brand-700 hover:bg-brand-800'"
          :disabled="isBusy || confirmDisabled"
          @click="confirm"
        >
          {{ isBusy ? busyLabel : confirmLabel }}
        </button>
      </div>
    </section>
  </div>
  </Teleport>
</template>

<script setup lang="ts">
import { deferPwaReloadWhile } from "../app/pwaUpdates";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = withDefaults(defineProps<{
  titleId: string;
  descriptionId: string;
  kicker?: string;
  title: string;
  description: string;
  detail?: string;
  confirmLabel?: string;
  tone?: "danger" | "primary";
  loading?: boolean;
  confirmDisabled?: boolean;
  busyLabel?: string;
  focusInput?: boolean;
  onCancel: () => void;
  onConfirm?: () => void | Promise<void>;
}>(), {
  confirmLabel: "",
  onConfirm: undefined,
  kicker: "请确认",
  detail: "",
  tone: "danger",
  loading: false,
  confirmDisabled: false,
  busyLabel: "处理中…",
  focusInput: false,
});

deferPwaReloadWhile(() => Boolean(props.confirmLabel));

const confirming = ref(false);
const isBusy = computed(() => props.loading || confirming.value);
const requestCancel = () => {
  if (!isBusy.value) props.onCancel();
};
const confirm = async () => {
  if (isBusy.value || props.confirmDisabled) return;
  confirming.value = true;
  try {
    await props.onConfirm?.();
  } finally {
    confirming.value = false;
  }
};

const dialogElement = ref<HTMLElement | null>(null);
const cancelButton = ref<HTMLButtonElement | null>(null);
let previousBodyOverflow = "";
let appRoot: HTMLElement | null = null;
let appWasInert = false;
let previousAppAriaHidden: string | null = null;

watch(isBusy, async (busy) => {
  await nextTick();
  if (busy) dialogElement.value?.focus();
  else if (document.activeElement === dialogElement.value) cancelButton.value?.focus();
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
  const input = props.focusInput ? dialogElement.value?.querySelector<HTMLElement>("input, textarea") : null;
  (input ?? cancelButton.value)?.focus();
});

onBeforeUnmount(() => {
  document.body.style.overflow = previousBodyOverflow;
  if (!appRoot) return;
  if (!appWasInert) appRoot.removeAttribute("inert");
  if (previousAppAriaHidden === null) appRoot.removeAttribute("aria-hidden");
  else appRoot.setAttribute("aria-hidden", previousAppAriaHidden);
});

const handleKeydown = (event: KeyboardEvent) => {
  if (event.key === "Escape") {
    event.preventDefault();
    requestCancel();
    return;
  }
  if (event.key !== "Tab" || !dialogElement.value) return;
  const controls = Array.from(dialogElement.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
  ));
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (!first || !last) {
    event.preventDefault();
    dialogElement.value.focus();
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
