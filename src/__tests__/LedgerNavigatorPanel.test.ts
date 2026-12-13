import { render, screen } from "@testing-library/vue";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import LedgerNavigatorPanel from "../components/LedgerNavigatorPanel.vue";

describe("LedgerNavigatorPanel", () => {
  it("shows each account balance once and switches accounts", async () => {
    const user = userEvent.setup();
    const onSelectChild = vi.fn();
    const onSelectAccount = vi.fn();
    const account = {
      id: "acc-1",
      name: "零花钱",
      currency: "CNY",
      owner_child_id: "child-1",
      created_by: "parent",
      is_active: true,
    };

    const { rerender } = render(LedgerNavigatorPanel, {
      props: {
        childUsers: [
          { id: "child-1", name: "茉莉", role: "child" },
          { id: "child-2", name: "茉茉", role: "child" },
        ],
        selectedChildId: "child-1",
        selectedChildName: "茉莉",
        avatarOptions: [],
        accounts: [account, { ...account, id: "acc-2", name: "旅行基金", currency: "SGD" }],
        selectedAccountId: "acc-1",
        balances: { "acc-1": 120, "acc-2": 30 },
        formatAmount: (amount: number, currency: string) => `${amount.toFixed(2)} ${currency}`,
        onSelectChild,
        onSelectAccount,
        onOpenSettings: vi.fn(),
      },
    });

    expect(screen.getByRole("heading", { name: "选择孩子" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "茉莉的账户" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /零花钱/, pressed: true })).toBeVisible();
    expect(screen.getAllByText("120.00 CNY")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /茉茉/ }));
    expect(onSelectChild).toHaveBeenCalledWith("child-2");
    await user.click(screen.getByRole("button", { name: /旅行基金/ }));
    expect(onSelectAccount).toHaveBeenCalledWith("acc-2");
    await rerender({ selectedAccountId: "acc-2" });
    expect(screen.getByRole("status")).toHaveTextContent("当前账户：茉莉 · 旅行基金，余额30.00 SGD");
    expect(screen.getAllByText("120.00 CNY")).toHaveLength(1);
    expect(screen.getAllByText("30.00 SGD")).toHaveLength(1);
    await rerender({
      selectedChildId: "child-2",
      selectedChildName: "茉茉",
      accounts: [{ ...account, id: "acc-3", name: "文具储蓄", owner_child_id: "child-2" }],
      selectedAccountId: "acc-3",
      balances: { "acc-3": 80 },
    });
    expect(screen.getByRole("button", { name: /文具储蓄/, pressed: true })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("当前账户：茉茉 · 文具储蓄，余额80.00 CNY");
  });

  it("routes empty account management to settings", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const { rerender } = render(LedgerNavigatorPanel, {
      props: {
        childUsers: [],
        selectedChildId: null,
        selectedChildName: null,
        avatarOptions: [],
        accounts: [],
        selectedAccountId: null,
        balances: {},
        formatAmount: (amount: number, currency: string) => `${amount.toFixed(2)} ${currency}`,
        onSelectChild: vi.fn(),
        onSelectAccount: vi.fn(),
        onOpenSettings,
      },
    });

    await user.click(screen.getByRole("button", { name: "前往设置添加孩子" }));
    expect(onOpenSettings).toHaveBeenLastCalledWith("members");
    await rerender({ selectedChildId: "child-1", selectedChildName: "小乐" });
    await user.click(screen.getByRole("button", { name: "前往设置创建账户" }));
    expect(onOpenSettings).toHaveBeenLastCalledWith("accounts");
  });
});
