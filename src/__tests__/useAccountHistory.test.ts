import { accountFixture, queryMock, transactionFixture } from "../test/setup";
import type { AppUser, Transaction, LedgerActionResult } from "../types";
import { effectScope, ref } from "vue";
import { onTestFinished, describe, expect, it, vi } from "vitest";
import { useAccountHistory } from "../composables/useAccountHistory";

const account = accountFixture();
const transaction: Transaction = transactionFixture({
  amount: 8, note: "奖励", created_at: "2026-09-20T00:00:00Z", is_void: false,
});
const setup = () => {
  const user = ref<AppUser | null>({ id: "parent", name: "爸爸", role: "parent" });
  const selectedAccount = ref(account);
  const voidTransaction = vi.fn(async (): Promise<LedgerActionResult> => ({ ok: true }));
  const setErrorStatus = vi.fn();
  const setSuccessStatus = vi.fn();
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const history = scope.run(() =>
    useAccountHistory({
      supabase: { rpc: vi.fn(), from: vi.fn() },
      user,
      selectedAccount,
      accounts: ref([account]),
      childUsers: ref([]),
      timeZone: ref("Asia/Singapore"),
      voidTransaction,
      setErrorStatus,
      setSuccessStatus,
    }),
  )!;
  return {
    user,
    selectedAccount,
    voidTransaction,
    setErrorStatus,
    setSuccessStatus,
    history,
  };
};
describe("useAccountHistory", () => {
  it("uses the read's calendar date even when the request finishes after midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-30T15:59:59Z"));
    const rows = [
      transactionFixture({ amount: 5, created_at: "2026-09-30T15:00:00Z" }),
      transactionFixture({ id: "october", amount: 9, created_at: "2026-09-30T16:00:00Z" }),
    ];
    let finish!: (value: { data: number; error: null }) => void;
    const rpc = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({ data: 0, error: null });
    const scope = effectScope();
    onTestFinished(() => scope.stop());
    try {
      const history = scope.run(() => useAccountHistory({
        supabase: { from: () => ({ select: () => queryMock(() => ({ data: rows, count: 2, error: null })) }), rpc },
        user: ref<AppUser | null>({ id: "child-1", name: "小乐", role: "child" }),
        accounts: ref([account]), childUsers: ref([]), selectedAccount: ref(account), timeZone: ref("Asia/Singapore"),
        voidTransaction: vi.fn(), setErrorStatus: vi.fn(), setSuccessStatus: vi.fn(),
      }))!;
      const reading = history.refresh();
      vi.setSystemTime(new Date("2026-09-30T16:00:01Z"));
      finish({ data: 0, error: null });
      expect(await reading).toBe(true);
      expect(history.monthChanges.value?.deposit).toBe(5);
      expect(history.chartPoints.value.at(-1)?.date.toISOString()).toBe("2026-09-29T16:00:00.000Z");
      await history.refresh();
      expect(history.monthChanges.value?.deposit).toBe(9);
      expect(history.chartPoints.value.at(-1)?.date.toISOString()).toBe("2026-09-30T16:00:00.000Z");
    } finally { vi.useRealTimers(); }
  });
  it("guards the selected account and child role before voiding a transaction", async () => {
    const { history, user, voidTransaction } = setup();
    await history.handleVoidTransaction({
      ...transaction,
      account_id: "other",
    });
    await history.handleVoidTransaction({ ...transaction, is_void: true });
    await history.handleVoidTransaction({ ...transaction, type: "interest" });
    user.value = { id: "child-1", name: "小宝", role: "child" };
    await history.handleVoidTransaction(transaction);
    expect(voidTransaction).not.toHaveBeenCalled();
  });
  it("owns void busy state, prevents duplicates and retains failure feedback", async () => {
    const { history, voidTransaction, setErrorStatus } = setup();
    let finish!: (result: { ok: false; message: string }) => void;
    voidTransaction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const saving = history.handleVoidTransaction(transaction);
    expect(history.transactionLoading.value).toBe(true);
    await history.handleVoidTransaction(transaction);
    expect(voidTransaction).toHaveBeenCalledTimes(1);
    expect(voidTransaction).toHaveBeenCalledWith("txn-1");
    finish({ ok: false, message: "余额不能为负数" });
    await saving;
    expect(history.transactionLoading.value).toBe(false);
    expect(setErrorStatus).toHaveBeenCalledWith("余额不能为负数");
  });
  it("does not publish an old session's result or busy state into a new login", async () => {
    const { history, user, voidTransaction, setSuccessStatus } = setup();
    let finish!: (result: { ok: true }) => void;
    voidTransaction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const saving = history.handleVoidTransaction(transaction);
    user.value = null;
    expect(history.transactionLoading.value).toBe(false);
    user.value = { id: "another-parent", name: "妈妈", role: "parent" };
    finish({ ok: true });
    await saving;
    expect(setSuccessStatus).not.toHaveBeenCalled();
    expect(history.transactionLoading.value).toBe(false);
  });
  it("explains the complete current month in ledger time, excluding voids and other accounts", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-31T12:00:00Z"));
    const rows = [
      transactionFixture({ amount: 0.1, created_at: "2025-12-31T16:00:00Z" }),
      transactionFixture({ amount: 0.2, created_at: "2026-01-10T00:00:00Z" }),
      transactionFixture({ type: "withdrawal", amount: 0.1, created_at: "2026-01-10T00:00:00Z" }),
      transactionFixture({ type: "withdrawal", investment_kind: "contribution", amount: 40, created_at: "2026-01-10T00:00:00Z" }),
      transactionFixture({ type: "deposit", investment_kind: "payout", amount: 50, created_at: "2026-01-10T00:00:00Z" }),
      transactionFixture({ type: "transfer_in", amount: 10, created_at: "2026-01-10T00:00:00Z" }),
      transactionFixture({ type: "transfer_out", amount: 3, created_at: "2026-01-10T00:00:00Z" }),
      transactionFixture({ type: "interest", amount: 0.01, interest_month: "2025-12", created_at: "2025-12-31T16:00:00Z" }),
      transactionFixture({ amount: 100, created_at: "2025-12-31T15:59:59Z" }),
      transactionFixture({ amount: 100, created_at: "2026-01-31T16:00:00Z" }),
      transactionFixture({ amount: 999, is_void: true, created_at: "2026-01-10T00:00:00Z" }),
      transactionFixture({ amount: 999, account_id: "other", created_at: "2026-01-10T00:00:00Z" }),
    ];
    const read = vi.fn(() => ({ data: rows, count: rows.length, error: null }));
    const scope = effectScope();
    onTestFinished(() => scope.stop());
    try {
      const history = scope.run(() => useAccountHistory({
        supabase: { from: () => ({ select: () => queryMock(read) }), rpc: async () => ({ data: 0, error: null }) },
        user: ref<AppUser | null>({ id: "child-1", name: "小乐", role: "child" }),
        accounts: ref([account]), childUsers: ref([]), selectedAccount: ref(account), timeZone: ref("Asia/Singapore"),
        voidTransaction: vi.fn(), setErrorStatus: vi.fn(), setSuccessStatus: vi.fn(),
      }))!;
      expect(history.monthChanges.value).toBeNull();
      expect(await history.refresh()).toBe(true);
      expect(history.monthChanges.value).toEqual({ deposit: 0.3, withdrawal: 0.1, transfer_in: 10, transfer_out: 3, interest: 0.01, contribution: 40, payout: 50 });
      read.mockImplementation(() => { throw new Error("offline"); });
      expect(await history.refresh()).toBe(false);
      expect(history.monthChanges.value).toBeNull();
    } finally { vi.useRealTimers(); }
  });

});

describe('account note corrections', () => {
  const setupNotes = () => {
    const user = ref<AppUser | null>({ id: 'parent', name: '爸爸', role: 'parent' });
    const selectedAccount = ref(account);
    const from = vi.fn(() => ({ select: () => queryMock(() => ({ data: [transaction], count: 1, error: null })) }));
    const updateTransactionNote = vi.fn(async (): Promise<import('../types').TransactionNoteResult> => ({ ok: true, transactions: [{ ...transaction, note: '更正', user_note: '更正', note_revision: 1 }] }));
    const setSuccessStatus = vi.fn();
    const scope = effectScope();
    onTestFinished(() => scope.stop());
    const history = scope.run(() => useAccountHistory({
      supabase: { from, rpc: vi.fn(async () => ({ data: 0, error: null })) }, user, selectedAccount,
      accounts: ref([account]), childUsers: ref([]), timeZone: ref('Asia/Singapore'),
      voidTransaction: vi.fn(), updateTransactionNote, setSuccessStatus, setErrorStatus: vi.fn(),
    }))!;
    return { history, updateTransactionNote, from, user, selectedAccount, setSuccessStatus };
  };
  it('patches the loaded row without re-reading pages and exposes conflicts without claiming success', async () => {
    const { history, from, updateTransactionNote, setSuccessStatus } = setupNotes();
    await history.refresh();
    from.mockClear();
    const input = { transactionId: transaction.id, note: '更正', expectedRevision: 0 };
    expect((await history.handleUpdateTransactionNote(input)).ok).toBe(true);
    expect(history.pagedTransactions.value[0]?.note).toBe('更正');
    expect(from).not.toHaveBeenCalled();
    expect(setSuccessStatus).toHaveBeenCalledTimes(1);
    updateTransactionNote.mockResolvedValueOnce({ ok: false, message: '冲突', latest: { ...transaction, note: '最新', note_revision: 2 } });
    expect((await history.handleUpdateTransactionNote(input)).ok).toBe(false);
    expect(history.pagedTransactions.value[0]?.note).toBe('最新');
    expect(setSuccessStatus).toHaveBeenCalledTimes(1);
  });
  it('ignores old-session writes and rejects editing a row outside the loaded account', async () => {
    const { history, updateTransactionNote, user, setSuccessStatus } = setupNotes();
    await history.refresh();
    expect((await history.handleUpdateTransactionNote({ transactionId: 'other', note: '更正', expectedRevision: 0 })).ok).toBe(false);
    expect(updateTransactionNote).not.toHaveBeenCalled();
    let finish!: (result: import('../types').TransactionNoteResult) => void;
    updateTransactionNote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const saving = history.handleUpdateTransactionNote({ transactionId: transaction.id, note: '更正', expectedRevision: 0 });
    user.value = { id: 'other', name: '妈妈', role: 'parent' };
    finish({ ok: true, transactions: [{ ...transaction, note: '更正' }] });
    expect((await saving).ok).toBe(false);
    expect(setSuccessStatus).not.toHaveBeenCalled();
    expect(history.pagedTransactions.value).toEqual([]);
  });
});
