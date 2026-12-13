import { fromRows } from "../test/rows";
import { januaryDeposits, queryMock, transactionFixture } from "../test/setup";
import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";

import { useTransactions } from "../composables/useTransactions";

import type { Transaction } from "../types";

const transactionClient = (rows: Transaction[], baseBalance = 0) => ({
  from: fromRows(() => rows),
  rpc: async () => ({ data: baseBalance, error: null }),
});

describe("useTransactions", () => {
  it("loads pages and appends on load more", async () => {
    const supabase = transactionClient(januaryDeposits(15));
    const setErrorStatus = vi.fn();
    const {
      transactions: loaded,
      hasMoreTransactions,
      transactionPage,
      transactionTotal,
      loadTransactionsPage,
      handleLoadMoreTransactions,
    } = useTransactions({
      supabase,
      includeVoided: ref(false),
      setErrorStatus,
    });

    await loadTransactionsPage("acc-1", 1);
    expect(loaded.value).toHaveLength(10);
    expect(transactionTotal.value).toBe(15);
    expect(transactionPage.value).toBe(1);
    expect(hasMoreTransactions.value).toBe(true);

    await handleLoadMoreTransactions("acc-1");
    expect(loaded.value).toHaveLength(15);
    expect(transactionPage.value).toBe(2);
    expect(hasMoreTransactions.value).toBe(false);
  });

  it("loads all remaining history and stops on a failure without losing loaded pages", async () => {
    const rows = Array.from({ length: 25 }, (_, index) => transactionFixture({ id: `all-${index}`, is_void: false }));
    const pages = useTransactions({
      supabase: transactionClient(rows),
      includeVoided: ref(false), setErrorStatus: vi.fn(),
    });
    await pages.loadTransactionsPage("acc-1", 1);
    await pages.handleLoadAllTransactions("other-account");
    expect(pages.transactions.value).toHaveLength(10);
    await pages.handleLoadAllTransactions("acc-1");
    expect(pages.transactions.value).toHaveLength(25);
    expect(pages.hasMoreTransactions.value).toBe(false);

    const read = vi.fn().mockResolvedValueOnce({ data: rows.slice(0, 10), count: 25, error: null })
      .mockRejectedValueOnce(new Error("offline"));
    const failed = useTransactions({
      supabase: { from: () => ({ select: () => queryMock(read) }), rpc: vi.fn() },
      includeVoided: ref(false), setErrorStatus: vi.fn(),
    });
    await failed.loadTransactionsPage("acc-1", 1);
    await failed.handleLoadAllTransactions("acc-1");
    expect(read).toHaveBeenCalledTimes(2);
    expect(failed.transactions.value).toHaveLength(10);
    expect(failed.hasMoreTransactions.value).toBe(true);
    expect(failed.transactionLoading.value).toBe(false);
  });

  it("loads chart base balance and recent transactions", async () => {
    const supabase = transactionClient([
      transactionFixture({ id: "recent", amount: 10, is_void: false }),
      transactionFixture({ id: "old", created_at: "2000-01-01T00:00:00Z", is_void: false }),
    ], 12);
    const setErrorStatus = vi.fn();
    const {
      chartBaseBalance,
      chartTransactions: loaded,
      loadChartTransactions,
    } = useTransactions({
      supabase,
      includeVoided: ref(false),
      setErrorStatus,
    });

    await loadChartTransactions("acc-1");
    expect(chartBaseBalance.value).toBe(12);
    expect(loaded.value.map(row => row.id)).toEqual(["recent"]);
  });

  it("reads the entire month at a 31-day month end, including multiple read pages", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-31T12:00:00Z"));
    try {
      const rows = Array.from({ length: 205 }, (_, i) => transactionFixture({ id: `window-${i}`, is_void: false, created_at: "2025-12-31T16:00:00Z" }));
      const supabase = transactionClient(rows, 12);
      const rpc = vi.spyOn(supabase, "rpc");
      const pages = useTransactions({ supabase, includeVoided: ref(false), timeZone: ref("Asia/Singapore"), setErrorStatus: vi.fn() });
      expect(await pages.loadChartTransactions("acc-1")).toBe(true);
      expect(rpc).toHaveBeenCalledWith("get_balance_before_date", { p_account_id: "acc-1", p_before: "2025-12-31T16:00:00.000Z" });
      expect(pages.chartTransactions.value).toHaveLength(205);
      expect(pages.chartReady.value).toBe(true);
      expect(pages.chartLoading.value).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it("does not publish a partial monthly window after a later page fails", async () => {
    const rows = Array.from({ length: 100 }, (_, i) => transactionFixture({ id: `partial-${i}` }));
    const read = vi.fn().mockResolvedValueOnce({ data: rows, count: 205, error: null })
      .mockResolvedValueOnce({ data: null, count: null, error: { message: "offline" } });
    const pages = useTransactions({
      supabase: { from: () => ({ select: () => queryMock(read) }), rpc: async () => ({ data: 100, error: null }) },
      includeVoided: ref(false), setErrorStatus: vi.fn(),
    });
    expect(await pages.loadChartTransactions("acc-1")).toBe(false);
    expect(pages.chartReady.value).toBe(false);
    expect(pages.chartTransactions.value).toEqual([]);
    expect(pages.chartLoading.value).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("stops a full-history search after the account changes", async () => {
    const rows = Array.from({ length: 25 }, (_, i) => transactionFixture({ id: `old-${i}` }));
    let finish!: (result: { data: Transaction[]; count: number; error: null }) => void;
    const read = vi.fn().mockResolvedValueOnce({ data: rows.slice(0, 10), count: 25, error: null })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ data: [transactionFixture({ id: "new", account_id: "acc-2" })], count: 1, error: null });
    const pages = useTransactions({ supabase: { from: () => ({ select: () => queryMock(read) }), rpc: vi.fn() }, includeVoided: ref(false), setErrorStatus: vi.fn() });
    await pages.loadTransactionsPage("acc-1", 1);
    const oldSearch = pages.handleLoadAllTransactions("acc-1");
    await Promise.resolve();
    pages.clearTransactions();
    await pages.loadTransactionsPage("acc-2", 1);
    finish({ data: rows.slice(10, 20), count: 25, error: null });
    await oldSearch;
    expect(read).toHaveBeenCalledTimes(3);
    expect(pages.transactions.value.map(row => row.id)).toEqual(["new"]);
  });

  it.each([
    { includeVoided: false, expected: ["valid"] },
    { includeVoided: true, expected: ["void", "valid"] },
  ])("loads the selected account newest first with includeVoided=$includeVoided", async ({ includeVoided, expected }) => {
    const pages = useTransactions({
      supabase: transactionClient([
        transactionFixture({ id: "valid", is_void: false, created_at: "2024-01-01T00:00:00Z" }),
        transactionFixture({ id: "void", is_void: true, created_at: "2024-01-02T00:00:00Z" }),
        transactionFixture({ id: "other", account_id: "acc-2", is_void: false }),
      ]),
      includeVoided: ref(includeVoided),
      setErrorStatus: vi.fn(),
    });
    await pages.loadTransactionsPage("acc-1", 1);
    expect(pages.transactions.value.map(row => row.id)).toEqual(expected);
  });

  it("ignores a stale page response after the selected account changes", async () => {
    let resolveFirst:
      | ((value: { data: Transaction[]; error: null; count: number }) => void)
      | undefined;

    const supabase = {
      from: () => ({
        select: () => {
          let paged = false;
          const query = queryMock(() => {
            if (!paged) return { data: [], error: null };
            if (!resolveFirst)
              return new Promise<{
                data: Transaction[];
                error: null;
                count: number;
              }>((resolve) => {
                resolveFirst = resolve;
              });
            return {
              data: [
                transactionFixture({
                  id: "b-1",
                  account_id: "acc-2",
                  amount: 2,
                  note: "B",
                  created_at: "2024-01-02T00:00:00Z",
                }),
              ],
              error: null,
              count: 1,
            };
          });
          query.range.mockImplementation(() => {
            paged = true;
            return query;
          });
          return query;
        },
      }),
      rpc: () => Promise.resolve({ data: 0, error: null }),
    };

    const { transactions: loaded, resetSelectedAccountData } = useTransactions({
      supabase,
      includeVoided: ref(false),
      setErrorStatus: vi.fn(),
    });

    const firstLoad = resetSelectedAccountData("acc-1");
    const secondLoad = resetSelectedAccountData("acc-2");
    await secondLoad;
    resolveFirst?.({
      data: [transactionFixture({ id: "a-1", note: "A", is_void: false, created_at: "2024-01-01T00:00:00Z" })],
      error: null,
      count: 1,
    });
    await firstLoad;

    expect(loaded.value.map((row) => row.id)).toEqual(["b-1"]);
  });
  it("releases pagination after a transport failure and retries the same page", async () => {
    const rows = Array.from({ length: 11 }, (_, i) =>
      transactionFixture({ id: `t-${i}`, is_void: false }),
    );
    const read = vi.fn(async () => ({
      data: rows.slice(0, 10),
      error: null,
      count: 11,
    }));
    const setErrorStatus = vi.fn();
    const pages = useTransactions({
      supabase: {
        from: () => ({ select: () => queryMock(read) }),
        rpc: vi.fn(),
      },
      includeVoided: ref(false),
      setErrorStatus,
    });
    await pages.loadTransactionsPage("acc-1", 1);
    read.mockRejectedValueOnce(new Error("offline"));
    await pages.handleLoadMoreTransactions("acc-1");
    expect(pages.transactionLoading.value).toBe(false);
    expect(pages.transactionPage.value).toBe(1);
    expect(pages.transactions.value).toHaveLength(10);
    expect(setErrorStatus).toHaveBeenCalledWith("账户流水加载失败，请重试。");
    read.mockResolvedValueOnce({
      data: rows.slice(10),
      error: null,
      count: 11,
    });
    await pages.handleLoadMoreTransactions("acc-1");
    expect(pages.transactionPage.value).toBe(2);
    expect(pages.transactions.value).toHaveLength(11);
  });
  it("ignores a stale transport failure without clearing the new account's busy state", async () => {
    let rejectOld!: (reason: Error) => void;
    let finishNew!: (result: {
      data: Transaction[];
      error: null;
      count: number;
    }) => void;
    const read = vi
      .fn<() => Promise<{ data: Transaction[]; error: null; count: number }>>()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectOld = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishNew = resolve;
          }),
      );
    const setErrorStatus = vi.fn();
    const pages = useTransactions({
      supabase: {
        from: () => ({ select: () => queryMock(read) }),
        rpc: vi.fn(),
      },
      includeVoided: ref(false),
      setErrorStatus,
    });
    const oldLoad = pages.loadTransactionsPage("acc-1", 1);
    await Promise.resolve();
    pages.clearTransactions();
    const newLoad = pages.loadTransactionsPage("acc-2", 1);
    await Promise.resolve();
    rejectOld(new Error("old failure"));
    expect(await oldLoad).toBe(false);
    expect(setErrorStatus).not.toHaveBeenCalled();
    expect(pages.transactionLoading.value).toBe(true);
    finishNew({
      data: [transactionFixture({ account_id: "acc-2" })],
      error: null,
      count: 1,
    });
    expect(await newLoad).toBe(true);
    expect(pages.transactionLoading.value).toBe(false);
  });
  it("reports a chart transport failure but ignores one from a previous session", async () => {
    const rpc = vi.fn(async () => ({ data: 0, error: null }));
    const setErrorStatus = vi.fn();
    const pages = useTransactions({
      supabase: {
        from: () => ({
          select: () => queryMock(() => ({ data: [], error: null })),
        }),
        rpc,
      },
      includeVoided: ref(false),
      setErrorStatus,
    });
    rpc.mockRejectedValueOnce(new Error("offline"));
    expect(await pages.resetSelectedAccountData("acc-1")).toBe(false);
    expect(setErrorStatus).toHaveBeenCalledWith("账户趋势加载失败，请重试。");
    setErrorStatus.mockClear();
    let rejectOld!: (reason: Error) => void;
    rpc.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectOld = reject;
        }),
    );
    const oldChart = pages.loadChartTransactions("acc-1");
    pages.clearTransactions();
    rejectOld(new Error("old failure"));
    expect(await oldChart).toBe(false);
    expect(setErrorStatus).not.toHaveBeenCalled();
  });
});
