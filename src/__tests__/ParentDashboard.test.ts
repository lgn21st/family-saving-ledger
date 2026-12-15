import { render, screen } from "@testing-library/vue";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import ParentDashboard from "../components/ParentDashboard.vue";

const transactionLabels = {
  deposit: "存入",
  withdrawal: "取出",
  transfer_in: "转入",
  transfer_out: "转出",
  interest: "利息",
};

describe("ParentDashboard", () => {
  it("keeps management actions out of the workspace and links to settings", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();

    const { rerender } = render(ParentDashboard, {
      props: {
        childUsers: [],
        avatarOptions: [],
        formatAmount: (amount: number, currency: string) =>
          `${amount.toFixed(2)} ${currency}`,
        selectedChildId: null,
        selectedChildName: null,
        onSelectChild: vi.fn(),
        selectedChildAccounts: [],
        selectedAccountId: null,
        balances: {},
        onSelectAccount: vi.fn(),
        onOpenSettings,
        selectedAccount: null,
        canEdit: true,
        chartPoints: [],
        pagedTransactions: [],
        hasMoreTransactions: false,
        transactionLoading: false,
        transactionLabels,
        formatSignedAmount: () => "+0.00",
        transactionTone: () => "text-emerald-600",
        getTransactionNote: () => "—",
        getTransactionContext: () => "账户信息不可用",
        formatTimestamp: () => "",
        onLoadMore: vi.fn(),
        onVoidTransaction: vi.fn(),
      },
    });

    expect(screen.queryByText("创建账户")).toBeNull();
    expect(screen.queryByText("孩子管理")).toBeNull();
    await user.click(screen.getByRole("button", { name: "前往设置添加孩子" }));
    expect(onOpenSettings).toHaveBeenCalledWith("members");
    expect(screen.queryByRole("contentinfo")).toBeNull();
    await rerender({ hasPendingWrite: true });
    expect(screen.getByRole("button", { name: "记一笔" })).toBeVisible();
    const select = vi.fn();
    const investment = {
      data: { childId: "a", timezone: "Asia/Singapore", period: 1, value: null, profit: null,
        family: 0, personal: 0, pending: 5, invested: 0, monthInvested: 0, shares: "0",
        rows: [], more: false, paused: false, price: null, published: null, previousPrice: false },
      select, selected: false, error: false, loading: false, retry: vi.fn(),
    };
    await rerender({ investment });
    await user.click(screen.getByRole("button", { name: /标普500.*5.00 USD/ }));
    expect(select).toHaveBeenCalledOnce();
    await rerender({ investment: { ...investment, selected: true } });
    expect(screen.getByText("其中 $5.00 等待买入")).toBeVisible();
    expect(screen.queryByRole("button", { name: "记一笔" })).toBeNull();
    expect(screen.queryByText("近 30 天趋势")).toBeNull();
  });
});
