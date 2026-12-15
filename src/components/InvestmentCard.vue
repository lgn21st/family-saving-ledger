<template>
  <section
    v-if="data || state.error"
    :aria-label="investmentName + '投资账户'"
    class="min-w-0 space-y-3 text-brand-900 [overflow-wrap:anywhere]"
  >
    <div v-if="data" class="rounded-2xl bg-[#eee3ff] p-4">
      <header class="flex items-center justify-between gap-2">
        <h2 class="flex items-center gap-2 text-sm font-bold">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 21v-7C5 14 3 9 3 5c6 0 9 3 9 9 0-7 3-11 10-11 0 7-4 11-10 11M6 21h12"
              stroke="currentColor"
              stroke-linejoin="round"
              stroke-linecap="round"
              stroke-width="1.8"
            />
          </svg>
          我的{{ investmentName }}
        </h2>
        <span v-if="data.paused" class="text-xs">定投已暂停</span>
      </header>

      <p class="mt-3 text-sm">
        {{ stale ? "上次估值" : "现在有多少钱" }}
        <strong class="numeric mt-1 block text-3xl font-bold">{{ investmentTotal(data) }}</strong>
      </p>
      <p v-if="stale && data.published" class="mt-1 text-xs">参考报价来自 {{ stamp(data.published) }}</p>
      <p v-if="data.trend && data.rows.length" class="mt-2 text-sm">
        从 {{ data.rows.at(-1)?.day }} 开始 · 已积累 {{ data.rows.length }} 天
      </p>
      <p v-if="!data.invested && !data.pending" class="mt-2 text-sm">
        {{ data.period > 1 ? "已全部转回，新一期从零开始" : "等待第一笔赠予" }}
      </p>
      <dl class="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-white/70 p-3 text-xs text-slate-600">
        <div>
          <dt>家人送给我</dt>
          <dd class="numeric mt-1 text-sm font-semibold">
            {{ money(data.family + (data.pending - personalPending)) }}
          </dd>
        </div>
        <div>
          <dt>我自己投入</dt>
          <dd class="numeric mt-1 text-sm font-semibold">{{ money(data.personal + personalPending) }}</dd>
        </div>
        <div v-if="data.profit !== null">
          <dt>{{ data.profit < 0 ? "亏了" : data.profit > 0 ? "赚了" : "不赚不亏" }}</dt>
          <dd
            class="numeric mt-1 text-sm font-semibold"
            :class="data.profit < 0 ? 'text-rose-700' : 'text-emerald-700'"
          >
            {{ money(Math.abs(data.profit)) }}
          </dd>
        </div>
        <div v-else>
          <dt>盈亏</dt>
          <dd class="mt-1">{{ data.invested ? "待估值" : data.pending ? "待买入" : "—" }}</dd>
        </div>
      </dl>
      <p v-if="data.pending" class="mt-2 text-sm">其中 {{ money(data.pending) }} 等待买入</p>
      <p class="mt-3 border-t border-brand-200 pt-2 text-xs text-brand-800">家庭账本按参考价格计算，由家长兑付。</p>
    </div>
    <p v-if="state.loading" role="status" class="text-sm">正在更新投资记录…</p>
    <InvestmentTrend
      v-if="data?.trend && data.today"
      :points="data.trend"
      :today="data.today"
      :period="data.period"
    />
    <section v-if="data?.trend" class="surface-card px-4 pb-3 text-sm" aria-label="投资明细">
      <header class="flex min-h-14 items-center justify-between">
        <h3 class="text-lg font-bold text-slate-900">投资明细</h3>
        <button
          v-if="months.length > 3"
          type="button"
          class="button-quiet min-h-11"
          :aria-expanded="all"
          @click="all = !all"
        >
          {{ all ? "收起" : "全部记录" }}
        </button>
      </header>
      <details class="mb-2 rounded-xl bg-brand-50 px-3">
        <summary class="min-h-11 cursor-pointer py-3 font-medium">第 {{ data.period }} 期 · 份额和参考价格</summary>
        <div class="space-y-1 pb-3 text-xs">
          <p>持有 {{ units(data.shares) }} 份</p>
          <p v-if="data.published && data.price">每份 ${{ price(data.price) }} · {{ stamp(data.published) }}</p>
          <p v-else>尚无参考报价</p>
        </div>
      </details>
      <p v-if="example" class="mb-3 text-xs leading-5 text-slate-600">
        同样是家人送的 5 美元，{{ example.high.day }} 买到 {{ example.high.shares }} 份，
        {{ example.low.day }} 买到 {{ example.low.shares }} 份。每份价格低时，同样的钱能买到更多份。
      </p>
      <p v-if="months.length > 3 && !all" class="mb-2 text-xs text-slate-500">最近三个有记录的月份</p>
      <p v-if="!months.length">还没有记录</p>
      <section
        v-for="m in all ? months : months.slice(0, 3)"
        :key="m.month"
        class="border-t border-slate-100 py-2"
      >
        <h4 class="mb-1 text-xs font-semibold text-slate-500">{{ m.month.replace("-", " 年 ") }} 月</h4>
        <details v-if="m.gifts.length" class="group" @toggle="toggleMonth(m.month, $event)">
          <summary class="min-h-11 cursor-pointer list-none py-2">
            <span class="flex justify-between gap-2 font-semibold">
              <span>家人赠予 · {{ m.gifts.length }} 天</span>
              <span
                >{{ money(m.total) }}
                <span aria-hidden="true" class="inline-block group-open:rotate-180">⌄</span></span
              >
            </span>
            <span class="text-xs text-slate-500"
              >已买入 {{ money(m.total - m.pending - m.returned) }} · 等待买入 {{ money(m.pending) }}<template v-if="m.returned"> · 已原额转回 {{ money(m.returned) }}</template></span
            >
          </summary>
          <ol v-if="expanded.has(m.month)" class="divide-y divide-brand-100 rounded-xl bg-brand-50 px-3">
            <li v-for="row in m.gifts" :key="row.day" class="py-2 text-xs">
              <p class="flex justify-between gap-2">
                <span>{{ row.day }}</span
                >第 {{ row.period }} 期 · {{ money(row.amount) }}
              </p>
              <template v-if="row.published">
                <p class="numeric mt-1">{{ units(row.shares) }} 份</p>
                <p class="text-slate-600">{{ stamp(row.published) }} 买入 · 每份 ${{ price(row.price) }}</p>
              </template>
              <p v-else>{{ row.period && row.period < data.period ? "未买入，已原额转回" : "等待买入" }}</p>
            </li>
          </ol>
        </details>
        <article v-for="item in m.movements" :key="item.id" class="mt-1 rounded-xl bg-brand-50 px-3 py-2">
          <p>
            第 {{ item.period }} 期 · {{ item.kind === "payout" ? "全部转回" : "我追加了" }} {{ money(item.usd) }}
          </p>
          <p class="mt-1 text-xs text-slate-600">{{ stamp(item.created) }}</p>
          <p class="text-xs">
            储蓄{{ item.kind === "payout" ? "到账" : "扣款" }} {{ item.local.toFixed(2) }} {{ item.currency }}
          </p>
          <p v-if="item.profit !== null">
            本期{{
              item.profit === 0 ? "不赚不亏" : (item.profit < 0 ? "亏了 " : "赚了 ") + money(Math.abs(item.profit))
            }}
          </p>
          <p v-if="item.published" class="text-xs">
            {{ units(item.shares) }} 份 · 每份 ${{ price(item.price) }} · {{ stamp(item.published) }} 报价
          </p>
          <p v-else-if="item.kind === 'payout' || item.period < data.period" class="text-xs">未买入，已原额转回</p>
          <p v-else class="text-xs">{{ stamp(item.due) }} 起等待买入</p>
        </article>
      </section>
      <p class="text-xs text-slate-500">记录时间 · {{ data.timezone }}</p>
    </section>
    <div v-if="state.error" role="alert" class="mt-2 text-sm">
      {{ investmentName }}记录暂时无法更新
      <button type="button" class="button-quiet min-h-11" :disabled="state.loading" @click="state.retry()">
        重试投资记录
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { investmentName, investmentTotal } from "../utils/investment";
import InvestmentTrend from "./InvestmentTrend.vue";
import type { Investment, InvestmentDay } from "../types";
import { computed, ref } from "vue";
import type { InvestmentState } from "../composables/useInvestment";

const { state } = defineProps<{ state: InvestmentState }>();
const data = computed(() => state.data);
const stale = computed(() => data.value?.value != null && (data.value.previousPrice || data.value.paused || state.error));
const personalPending = computed(() => data.value?.personalPending ?? 0);
const price = (value: string | null) => value?.replace(/(\.\d{2}\d*?)0+$/, "$1");
const money = (value: number) =>
  "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatter = computed(
  () =>
    new Intl.DateTimeFormat("zh-CN", {
      timeZone: data.value?.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
);
const stamp = (value: string) => formatter.value.format(new Date(value));
const units = (value: string | null) => value?.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
const all = ref(false);
const expanded = ref(new Set<string>());
function toggleMonth(month: string, event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open) expanded.value.add(month);
  else expanded.value.delete(month);
}
const example = computed(() => {
  const gifts = data.value?.rows.filter(r => r.period === data.value?.period && r.price && r.shares && r.amount === 5) ?? [];
  if (gifts.length < 2) return null;
  const high = gifts.reduce((a,b) => Number(a.price) > Number(b.price) ? a : b);
  const low = gifts.reduce((a,b) => Number(a.price) < Number(b.price) ? a : b);
  const format = (r: InvestmentDay) => ({ day: r.day, shares: Number(r.shares).toFixed(6) });
  return format(high).shares === format(low).shares ? null : { high: format(high), low: format(low) };
});
const months = computed(() => {
  type Group = {
    month: string;
    gifts: InvestmentDay[];
    total: number;
    pending: number;
    returned: number;
    movements: NonNullable<Investment["movements"]>;
  };
  const groups = new Map<string, Group>();
  function group(month: string) {
    if (!groups.has(month)) groups.set(month, { month, gifts: [], total: 0, pending: 0, returned: 0, movements: [] });
    return groups.get(month)!;
  }
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: data.value?.timezone });
  for (const row of data.value?.rows ?? []) {
    const m = group(row.day.slice(0, 7));
    m.gifts.push(row);
    m.total += row.amount;
    if (!row.published) {
      if (row.period && row.period < data.value!.period) m.returned += row.amount;
      else m.pending += row.amount;
    }
  }
  for (const item of data.value?.movements ?? [])
    group(date.format(new Date(item.created)).slice(0, 7)).movements.push(item);
  return [...groups.values()].sort((a, b) => b.month.localeCompare(a.month));
});
</script>
