<template>
  <section class="surface-card p-4" aria-label="我的投资成长">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-bold text-slate-800">我的投资成长</h3>
      <span class="text-xs text-slate-500">美元 USD</span>
    </div>
    <div class="my-2 grid grid-cols-4 rounded-xl bg-brand-50 p-1" role="group" aria-label="趋势范围">
      <button
        v-for="label in ranges"
        :key="label"
        type="button"
        :aria-pressed="range === label"
        class="min-h-11 rounded-lg text-xs text-slate-600 aria-pressed:bg-white aria-pressed:font-bold aria-pressed:text-brand-800 aria-pressed:shadow-sm"
        @click="range = label"
      >
        {{ label }}
      </button>
    </div>
    <template v-if="last">
      <div class="grid grid-cols-2 gap-2 text-xs">
        <div v-for="line in lines" :key="line.key">
          <span
            class="mr-1 inline-block w-5 align-middle"
            :style="{ borderTop: '3px ' + line.style + ' ' + line.color }"
          />
          {{ line.title }}
          <strong class="numeric block pt-1 text-base">${{ last[line.key].toFixed(2) }}</strong>
        </div>
      </div>
      <svg
        v-if="visible.length > 1"
        class="mt-2 h-32 w-full"
        viewBox="0 0 500 150"
        preserveAspectRatio="none"
        role="img"
        :aria-label="description"
      >
        <path d="M7 14H493 M7 75H493 M7 136H493" stroke="#eee7f3" stroke-dasharray="5 4" />
        <g v-for="line in lines" :key="line.key" :stroke="line.color">
          <path
            :d="path(line.key)"
            fill="none"
            :stroke-width="line.key === 'total' ? 3 : 2"
            :stroke-dasharray="line.key === 'principal' ? '5 5' : undefined"
            vector-effect="non-scaling-stroke"
            stroke-linejoin="round"
          />
          <circle
            v-for="i in endpoints"
            :key="i"
            :cx="x(visible[i])"
            :cy="y(visible[i][line.key])"
            r="4"
            :fill="line.color"
          />
        </g>
      </svg>
      <p v-else class="my-3 rounded-xl bg-brand-50 p-3 text-sm">目前只有一天记录，积累两天就能看到曲线。</p>
      <div class="flex justify-between text-xs text-slate-500">
        <span>{{ visible[0].day }}</span><span v-if="visible.length > 1">{{ last.day }}</span>
      </div>
      <p v-if="range === '全部' || endpoints.length > 1 || last.period !== period" class="mt-2 text-xs">
        每期重新计算，清仓日保留转回前的金额。
      </p>
    </template>
    <p v-else class="py-3 text-sm">这段时间还没有投资记录。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { InvestmentPoint } from "../types";

const props = defineProps<{ points: InvestmentPoint[]; period: number; today: string }>();
const ranges = ["近30天", "近1年", "本期", "全部"] as const;
const range = ref<(typeof ranges)[number]>("本期");
const lines = [
  { key: "total", title: "现在有多少钱", color: "#9361c9", style: "solid" },
  { key: "principal", title: "一共投入多少", color: "#549acc", style: "dashed" },
] as const;
const visible = computed(() => {
  const scope = range.value;
  if (scope === "全部") return props.points;
  if (scope === "本期") return props.points.filter((p) => p.period === props.period);
  const start = new Date(props.today);
  if (scope === "近1年") start.setUTCFullYear(start.getUTCFullYear() - 1);
  else start.setUTCDate(start.getUTCDate() - 30);
  return props.points.filter((p) => Date.parse(p.day) > start.getTime());
});
const last = computed(() => visible.value.at(-1));
const endpoints = computed(() =>
  visible.value.flatMap((p, i, rows) => (rows[i + 1]?.period !== p.period ? [i] : [])),
);
const bounds = computed(() => {
  const values = visible.value.flatMap((p) => [p.total, p.principal]);
  const low = Math.min(...values),
    high = Math.max(...values);
  return { low, high, first: Date.parse(visible.value[0].day), end: Date.parse(last.value!.day) };
});
function x(p: InvestmentPoint) {
  const { first, end } = bounds.value;
  return 7 + (486 * (Date.parse(p.day) - first)) / (end - first || 1);
}
function y(value: number) {
  const { low, high } = bounds.value;
  return high === low ? 75 : 136 - (122 * (value - low)) / (high - low);
}
function path(key: "principal" | "total") {
  return visible.value
    .map(
      (p, i, rows) =>
        (rows[i - 1]?.period === p.period ? "L" : "M") + x(p).toFixed(2) + "," + y(p[key]).toFixed(2),
    )
    .join(" ");
}
const description = computed(() =>
  lines.map((l) => `${l.title}从 ${visible.value[0][l.key]} 到 ${last.value?.[l.key]} 美元`).join("，"),
);
</script>
