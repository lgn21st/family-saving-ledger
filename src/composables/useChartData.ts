import { computed, type Ref } from "vue";
import type { Account, Transaction } from "../types";
import {
  addZonedDays,
  DEFAULT_LEDGER_TIMEZONE,
  endOfZonedDay,
  startOfZonedDay,
} from "../utils/timezone";

export type ChartPoint = {
  date: Date;
  balance: number;
  entries?: { id: string; note: string; amount: number }[];
};

export const useChartData = (params: {
  selectedAccount: Ref<Account | null>;
  chartTransactions: Ref<Transaction[]>;
  chartBaseBalance: Ref<number>;
  signedAmount: (transaction: Transaction) => number;
  timeZone?: Ref<string>;
  asOf?: Ref<Date>;
}) => {
  const {
    selectedAccount,
    chartTransactions,
    chartBaseBalance,
    signedAmount,
  } = params;
  const timeZone = computed(
    () => params.timeZone?.value || DEFAULT_LEDGER_TIMEZONE,
  );

  const chartPoints = computed<ChartPoint[]>(() => {
    if (!selectedAccount.value) return [];

    const startDate = addZonedDays(
      startOfZonedDay(params.asOf?.value ?? new Date(), timeZone.value),
      -29,
      timeZone.value,
    );

    const accountTransactions = chartTransactions.value
      .filter(
        (transaction) => !transaction.is_void && transaction.account_id === selectedAccount.value?.id,
      )
      .map((transaction) => ({
        transaction,
        effectiveDate: new Date(transaction.created_at),
      }))
      .sort(
        (left, right) =>
          left.effectiveDate.getTime() - right.effectiveDate.getTime(),
      );

    let runningBalance = chartBaseBalance.value;
    let index = 0;
    const points: ChartPoint[] = [];

    for (let day = 0; day < 30; day += 1) {
      const date = addZonedDays(startDate, day, timeZone.value);
      const dayEnd = endOfZonedDay(date, timeZone.value);

      const entries: NonNullable<ChartPoint["entries"]> = [];
      while (index < accountTransactions.length) {
        const entry = accountTransactions[index];
        if (!entry || entry.effectiveDate > dayEnd) break;
        const amount = signedAmount(entry.transaction);
        runningBalance += amount;
        if (entry.effectiveDate >= date) {
          entries.push({ id: entry.transaction.id, note: entry.transaction.note || "无备注", amount });
        }
        index += 1;
      }

      points.push({
        date,
        entries,
        balance: Number(runningBalance.toFixed(2)),
      });
    }

    return points;
  });

  return {
    chartPoints,
  };
};
