<template>
  <section :data-currency="currency" class="surface-card px-4 pt-3 pb-1" aria-labelledby="trend-title">
    <div class="flex flex-wrap items-center justify-between gap-1">
      <h3 id="trend-title" class="text-sm font-semibold">近 30 天趋势</h3>
      <span v-if="hasTrend" class="text-sm font-medium" :class="changeTone"
        >余额变化 <strong>{{ formattedChange }}</strong> {{ currency }}</span
      >
      <span v-else>{{ currency }}</span>
    </div>
    <template v-if="hasTrend">
      <div class="mt-2">
        <svg
          viewBox="0 0 640 220"
          class="block h-12 w-full sm:h-28"
          preserveAspectRatio="none"
          role="img"
          :aria-label="chartDescription"
        >
          <defs>
            <linearGradient id="account-trend-area" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stop-color="var(--account-line)" stop-opacity="0.28" />
              <stop offset="100%" stop-color="var(--account-line)" stop-opacity="0.02" />
            </linearGradient>
            <filter id="account-trend-dot-shadow" x="-100%" y="-100%" width="300%" height="300%">
              <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="var(--account-ink)" flood-opacity="0.24" />
            </filter>
          </defs>

          <g aria-hidden="true">
            <line
              v-for="gridY in gridLines"
              :key="gridY"
              x1="12"
              x2="628"
              :y1="gridY"
              :y2="gridY"
              stroke="var(--color-slate-200)"
              stroke-width="1"
              stroke-dasharray="4 6"
            />
            <path :d="areaPath" fill="url(#account-trend-area)" />
            <path
              :d="linePath"
              fill="none"
              stroke="var(--account-line)"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              vector-effect="non-scaling-stroke"
            />
            <circle
              :cx="firstPlotPoint.x"
              :cy="firstPlotPoint.y"
              r="5"
              fill="#ffffff"
              stroke="var(--account-line)"
              stroke-width="3"
            />
            <circle
              :cx="lastPlotPoint.x"
              :cy="lastPlotPoint.y"
              r="7"
              fill="var(--account-line)"
              stroke="#ffffff"
              stroke-width="2.5"
              filter="url(#account-trend-dot-shadow)"
            />
          </g>
        </svg>

        <details class="text-xs text-slate-600" @toggle="toggleDays">
          <summary class="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
            <span>{{ formatDate(firstPoint.date) }} · {{ formatBalance(firstPoint.balance) }}</span>
            <span>{{ formatDate(lastPoint.date) }} · {{ formatBalance(lastPoint.balance) }}</span>
            <span class="font-semibold text-[var(--account-ink)]">每日明细</span>
          </summary>
          <div class="flex justify-between border-t border-slate-100 py-2">
            <span
              >最低 <b>{{ formatBalance(minBalance) }}</b></span
            >
            <span
              >最高 <b>{{ formatBalance(maxBalance) }}</b></span
            >
          </div>
          <ol
            v-if="daysOpen"
            class="max-h-64 divide-y divide-slate-100 overflow-auto overscroll-contain text-sm"
            aria-label="每日余额与有效交易"
          >
            <li v-for="point in days" :key="point.date.getTime()">
              <details>
                <summary class="min-h-11 py-3">
                  {{ formatDate(point.date) }} · 余额 {{ formatBalance(point.balance) }} {{ currency }} ·
                  {{ point.entries?.length ?? 0 }} 笔
                </summary>
                <p v-if="!point.entries?.length" class="pb-3">当日没有有效交易。</p>
                <p v-for="item in point.entries" :key="item.id" class="flex justify-between gap-2 pb-3">
                  <span class="break-all">{{ item.note }}</span>
                  <strong class="shrink-0"
                    >{{ item.amount >= 0 ? "+" : "−" }}{{ formatBalance(Math.abs(item.amount)) }}
                    {{ currency }}</strong
                  >
                </p>
              </details>
            </li>
          </ol>
        </details>
      </div>
    </template>

    <div v-else class="mt-2 flex flex-1 items-center justify-center rounded-2xl bg-slate-50 p-4">
      <div class="text-center">
        <p class="text-sm font-medium text-slate-600">暂无数据</p>
        <p class="mt-1 text-xs text-slate-400">暂时无法显示近 30 天的余额。</p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";

import type { ChartPoint } from "../composables/useChartData";

const props = defineProps<{
  timeZone?: string;
  chartPoints: ChartPoint[];
  currency: string;
}>();

type PlotPoint = ChartPoint & {
  x: number;
  y: number;
};

const daysOpen = ref(false);
const toggleDays = (event: Event) => {
  daysOpen.value = (event.currentTarget as HTMLDetailsElement).open;
};
const days = computed(() => [...props.chartPoints].reverse());
const gridLines = [24, 108, 192];
const hasTrend = computed(() => props.chartPoints.length >= 2);
const firstPoint = computed(() => props.chartPoints[0] ?? { date: new Date(), balance: 0 });
const lastPoint = computed(() => props.chartPoints[props.chartPoints.length - 1] ?? firstPoint.value);
const balances = computed(() => props.chartPoints.map((point) => point.balance));
const minBalance = computed(() => Math.min(...balances.value));
const maxBalance = computed(() => Math.max(...balances.value));
const balanceChange = computed(() => lastPoint.value.balance - firstPoint.value.balance);

const plotPoints = computed<PlotPoint[]>(() => {
  if (!hasTrend.value) return [];
  const range = maxBalance.value - minBalance.value;

  return props.chartPoints.map((point, index) => ({
    ...point,
    x: 12 + (index / (props.chartPoints.length - 1)) * 616,
    y: range === 0 ? 108 : 24 + ((maxBalance.value - point.balance) / range) * 168,
  }));
});

const firstPlotPoint = computed(() => plotPoints.value[0] ?? { x: 12, y: 108 });
const lastPlotPoint = computed(() => plotPoints.value[plotPoints.value.length - 1] ?? firstPlotPoint.value);
const linePath = computed(() => {
  const [first, ...rest] = plotPoints.value;
  if (!first) return "";
  return rest.reduce(
    (path, point) => `${path} H ${point.x.toFixed(2)} V ${point.y.toFixed(2)}`,
    `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`,
  );
});
const areaPath = computed(() => {
  if (!linePath.value) return "";
  return `${linePath.value} L ${lastPlotPoint.value.x.toFixed(2)} 204 L ${firstPlotPoint.value.x.toFixed(2)} 204 Z`;
});

const amountFormatter = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const dateFormatter = computed(
  () =>
    new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      timeZone: props.timeZone,
    }),
);
const formatBalance = (value: number) => amountFormatter.format(value);
const formatDate = (value: Date) => dateFormatter.value.format(value);
const formattedChange = computed(() => {
  const sign = balanceChange.value > 0 ? "+" : balanceChange.value < 0 ? "−" : "";
  return `${sign}${formatBalance(Math.abs(balanceChange.value))}`;
});
const changeTone = computed(() => {
  if (balanceChange.value > 0) return "text-emerald-700";
  if (balanceChange.value < 0) return "text-rose-700";
  return "text-slate-600";
});
const chartDescription = computed(
  () =>
    `近 30 天余额趋势，从 ${formatBalance(firstPoint.value.balance)} ${props.currency} ` +
    `变化到 ${formatBalance(lastPoint.value.balance)} ${props.currency}，` +
    `本期变化 ${formattedChange.value} ${props.currency}`,
);
</script>
