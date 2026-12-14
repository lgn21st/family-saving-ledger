<template>
  <section
v-if="data || state.error" aria-label="SPY 投资账户"
    class="rounded-2xl bg-brand-100 p-4 text-brand-900 [overflow-wrap:anywhere]">
    <header class="flex items-center justify-between gap-2">
      <h2 class="flex items-center gap-2 text-sm font-bold">
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none">
          <path
d="M12 21v-7C5 14 3 9 3 5c6 0 9 3 9 9 0-7 3-11 10-11 0 7-4 11-10 11M6 21h12"
            stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.8"/>
        </svg>
        我的投资 · SPY
      </h2>
      <span class="text-xs">美元 USD</span>
    </header>
    <template v-if="data">
      <p v-if="data.paused" class="mt-2 text-sm">定投已暂停</p>
      <p v-if="data.value !== null" class="mt-2 text-sm">
        {{ data.previousPrice || data.paused || state.error ? "上次估值" : "现在约值" }}
        <strong class="numeric ml-1 text-xl">{{ money(data.value) }}</strong>
      </p>
      <p v-else class="mt-2 font-semibold">{{ data.pending ? "等待首次买入" : data.period > 1 ? "已全部转回，等待下次赠予" : "等待第一笔赠予" }}</p>
      <p v-if="data.previousPrice && !data.paused" class="text-xs">等待下次报价</p>
      <dl class="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-white/70 p-3 text-xs text-slate-600">
        <div><dt>我投入的</dt><dd class="numeric mt-1 text-sm font-semibold">{{ money(data.personal) }}</dd></div>
        <div><dt>家人已投</dt><dd class="numeric mt-1 text-sm font-semibold">{{ money(data.family) }}</dd></div>
        <div v-if="data.profit !== null">
          <dt>{{ data.profit < 0 ? "亏了" : data.profit > 0 ? "赚了" : "不赚不亏" }}</dt>
          <dd class="numeric mt-1 text-sm font-semibold" :class="data.profit < 0 ? 'text-rose-700' : 'text-emerald-700'">
            {{ money(Math.abs(data.profit)) }}
          </dd>
        </div>
        <div v-else><dt>盈亏</dt><dd class="mt-1">待买入</dd></div>
      </dl>
      <p v-if="data.personalPending" class="mt-2 text-sm">我追加了 {{ money(data.personalPending) }}，等待买入</p>
      <p v-if="familyPending" class="mt-2 text-sm">家人另送 {{ money(familyPending) }}，等待买入</p>
      <details class="group mt-1 text-sm">
        <summary class="flex min-h-11 cursor-pointer items-center justify-between font-semibold">
          投资明细 · 第 {{ data.period }} 期
          <span aria-hidden="true" class="text-lg group-open:rotate-180">⌄</span>
        </summary>
        <p>本月已投 {{ money(data.monthInvested) }} · 本期累计 {{ money(data.invested) }}</p>
        <p>持有 {{ data.shares }} 份</p>
        <p v-if="data.published" class="mt-1 text-xs">每份 ${{ price(data.price) }} · {{ stamp(data.published) }}</p>
        <details v-if="data.movements?.length" class="mt-2 rounded-xl bg-white/70 px-3">
          <summary class="min-h-11 cursor-pointer py-3 font-semibold">追加与转回记录 · {{ data.movements.length }} 笔</summary>
          <ol class="divide-y divide-brand-200">
            <li v-for="item in data.movements" :key="item.id" class="py-2">
              <p>第 {{ item.period }} 期 · {{ item.kind === "payout" ? "全部转回" : "我追加了" }} {{ money(item.usd) }}</p>
              <p class="mt-1 text-xs text-slate-600">{{ stamp(item.created) }}</p>
              <p class="text-xs">储蓄{{ item.kind === "payout" ? "到账" : "扣款" }} {{ item.local.toFixed(2) }} {{ item.currency }}</p>
              <p v-if="item.profit !== null">本期{{ item.profit === 0 ? "不赚不亏" : (item.profit < 0 ? "亏了 " : "赚了 ") + money(Math.abs(item.profit)) }}</p>
              <p v-if="item.published" class="text-xs">{{ item.shares }} 份 · 每份 ${{ price(item.price) }} · {{ stamp(item.published) }} 报价</p>
              <p v-else class="text-xs">{{ stamp(item.due) }} 起等待买入</p>
            </li>
          </ol>
        </details>
        <p v-if="data.rows.length" class="mt-2 text-xs text-slate-600">按赠予日排列，时间采用 {{ data.timezone }}</p>
        <ol v-if="data.rows.length" class="mt-2 divide-y divide-brand-200">
          <li v-for="row in data.rows" :key="row.day" class="py-2">
            <p class="flex justify-between gap-2"><span>{{ row.day }}</span>家人送 {{ money(row.amount) }}</p>
            <template v-if="row.published">
              <p class="numeric">{{ row.shares }} 份</p>
              <p class="text-xs text-slate-600">{{ stamp(row.published) }} 买入 · 每份 ${{ price(row.price) }}</p>
            </template>
            <p v-else class="text-xs">等待买入</p>
          </li>
        </ol>
        <button
v-if="data.more && !state.error" type="button" class="button-secondary min-h-11 w-full"
          :disabled="state.loading" @click="state.more()">查看更多赠予</button>
      </details>
    </template>
    <div v-if="state.error" role="alert" class="mt-2 text-sm">
      投资记录暂时无法更新
      <button type="button" class="button-quiet min-h-11" :disabled="state.loading" @click="state.retry()">重试投资记录</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { useInvestment } from "../composables/useInvestment";

const { state } = defineProps<{ state: ReturnType<typeof useInvestment>["state"] }>();
const data = computed(() => state.data);
const familyPending = computed(() => (data.value?.pending ?? 0) - (data.value?.personalPending ?? 0));
const price = (value: string | null) => value?.replace(/(\.\d{2}\d*?)0+$/, "$1");
const money = (value: number) => "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatter = computed(() => new Intl.DateTimeFormat("zh-CN", {
  timeZone: data.value?.timezone, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}));
const stamp = (value: string) => formatter.value.format(new Date(value));
</script>
