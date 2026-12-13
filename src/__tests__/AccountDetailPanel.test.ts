import { accountFixture, transactionFixture } from "../test/setup";
import { render, screen } from "@testing-library/vue";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import AccountDetailPanel from "../components/AccountDetailPanel.vue";

const transactionLabels = {
  deposit: "存入",
  withdrawal: "取出",
  transfer_in: "转入",
  transfer_out: "转出",
  interest: "利息",
};

const formatSignedAmount = () => "+1.00 CNY";
const transactionTone = () => "text-emerald-600";
const getTransactionNote = () => "备注";
const formatTimestamp = () => "2024-01-01 10:00";

describe("AccountDetailPanel", () => {
  it("renders empty state when account is missing", () => {
    render(AccountDetailPanel, {
      props: {
        selectedAccount: null,
        chartPoints: [],
        pagedTransactions: [],
        hasMoreTransactions: false,
        transactionLoading: false,
        canVoid: false,
        transactionLabels,
        formatSignedAmount,
        transactionTone,
        getTransactionNote,
        formatTimestamp,
        onLoadMore: vi.fn(),
        onVoidTransaction: vi.fn(),
      },
    });

    expect(screen.getByText("暂无账户。")).toBeTruthy();
  });

  it("keeps account details focused on trend and resets filters when the account changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(AccountDetailPanel, {
      props: {
        selectedAccount: accountFixture({ id: "acc-1", name: "零钱", currency: "CNY" }),
        chartPoints: [
          { date: new Date("2024-01-01"), balance: 8 },
          { date: new Date("2024-01-30"), balance: 10 },
        ],
        pagedTransactions: [transactionFixture({
          id: "tx-1", account_id: "acc-1", type: "deposit", amount: 1,
          currency: "CNY", note: "备注", created_at: "2024-01-01T10:00:00Z", created_by: "parent",
        })],
        hasMoreTransactions: false,
        transactionLoading: false,
        canVoid: true,
        transactionLabels,
        formatSignedAmount,
        transactionTone,
        getTransactionNote,
        formatTimestamp,
        onLoadMore: vi.fn(),
        onVoidTransaction: vi.fn(),
      },
    });

    expect(screen.getByRole("heading", { name: "近 30 天趋势" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "最近交易" })).toBeTruthy();
    expect(screen.queryByText("新增/扣减")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "全部记录与搜索" }));
    await user.type(screen.getByRole("searchbox", { name: "搜索交易" }), "不会匹配");
    expect(screen.getByText("没有匹配的交易")).toBeTruthy();
    await rerender({ selectedAccount: accountFixture({ id: "acc-2", name: "教育金", currency: "CNY" }) });
    await user.click(await screen.findByRole("button", { name: "全部记录与搜索" }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByText("备注")).toBeTruthy();
  });

  it("loads more transactions without showing a void action when read-only", async () => {
    const user = userEvent.setup();
    const onLoadMore = vi.fn();

    render(AccountDetailPanel, {
      props: {
        selectedAccount: accountFixture({
          id: "acc-1",
          name: "零钱",
          currency: "CNY",
          owner_child_id: "child-1",
          created_by: "parent",
          is_active: true,
        }),
        chartPoints: [
          { date: new Date("2024-01-01"), balance: 8 },
          { date: new Date("2024-01-30"), balance: 10 },
        ],
        pagedTransactions: [
          transactionFixture({
            id: "t-1",
            account_id: "acc-1",
            type: "deposit",
            amount: 1,
            currency: "CNY",
            note: "备注",
            related_account_id: null,
            created_by: "parent",
            created_at: "2024-01-01T00:00:00Z",
          }),
        ],
        hasMoreTransactions: true,
        transactionLoading: false,
        canVoid: false,
        transactionLabels,
        formatSignedAmount,
        transactionTone,
        getTransactionNote,
        formatTimestamp,
        onLoadMore,
      },
    });

    expect(screen.queryByText("零钱")).toBeNull();
    expect(screen.queryByRole("button", { name: /^更多操作：/ })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "全部记录与搜索" }));
    await user.click(screen.getByRole("button", { name: "加载更多" }));
    expect(onLoadMore).toHaveBeenCalled();
  });
});
