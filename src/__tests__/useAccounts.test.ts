import { describe, expect, it, vi } from "vitest";
import { useAccounts } from "../composables/useAccounts";
import { accountFixture } from "../test/setup";
import { fromRows } from "../test/rows";

describe("useAccounts", () => {
  it.each([
    {
      actor: { id: "parent", name: "爸爸", role: "parent" },
      expected: { "acc-1": 12.5, "acc-2": 4 },
    },
    {
      actor: { id: "child-1", name: "小乐", role: "child" },
      expected: { "acc-1": 12.5 },
    },
  ] as const)("loads only active accounts and their balances for $actor.role", async ({ actor, expected }) => {
    const tables = {
      accounts: [
        accountFixture(),
        accountFixture({ id: "acc-2", owner_child_id: "child-2" }),
        accountFixture({ id: "closed", is_active: false }),
      ],
      account_balances: [
        { account_id: "acc-1", balance: 12.5 },
        { account_id: "acc-2", balance: 4 },
        { account_id: "closed", balance: 0 },
      ],
    };
    const setErrorStatus = vi.fn();
    const { accounts, balances, loadAccounts } = useAccounts({
      supabase: { from: fromRows(table => tables[table as keyof typeof tables]) },
      setErrorStatus,
    });

    await loadAccounts(actor);
    expect(accounts.value.map(account => account.id)).toEqual(Object.keys(expected));
    expect(balances.value).toEqual(expected);
    expect(setErrorStatus).not.toHaveBeenCalled();
  });
});
