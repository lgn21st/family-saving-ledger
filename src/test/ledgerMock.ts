import type { Account, AppUser, Transaction } from "../types";
import { fromRows } from "./rows";

type Settings = {
  id: string;
  annual_rate: number;
  timezone: string;
};

type DataStore = {
  app_users: AppUser[];
  accounts: Account[];
  transactions: Transaction[];
  settings: Settings[];
};

const rejected = (message: string, code?: string) => ({
  data: null, error: code ? { message, code } : { message },
});

export function createSupabaseMock() {
  let dataStore: DataStore;
  let idCounter = 0;
  const reset = (data: Partial<DataStore>) => {
    idCounter = 0;
    dataStore = {
      app_users: [], accounts: [], transactions: [],
      settings: [{ id: "settings", annual_rate: 5, timezone: "Asia/Singapore" }],
      ...data,
    };
  };
  reset({});
  const setMockData = (changes: Partial<DataStore>) => {
    Object.assign(dataStore, changes);
  };
  const nextId = () => `id-${(idCounter += 1)}`;
  const now = () => new Date("2024-01-01T12:00:00Z").toISOString();

  const isActiveParent = (userId: string) =>
    dataStore.app_users.some(
      (entry) =>
        entry.id === userId &&
        entry.role === "parent" &&
        entry.is_active !== false,
    );

  const signedAmount = (transaction: Transaction) =>
    transaction.type === "withdrawal" || transaction.type === "transfer_out"
      ? -transaction.amount
      : transaction.amount;

  const computeAccountBalances = () => {
    const totals = new Map<string, number>();
    dataStore.transactions.forEach((transaction) => {
      if (transaction.is_void) return;
      totals.set(
        transaction.account_id,
        (totals.get(transaction.account_id) ?? 0) + signedAmount(transaction),
      );
    });
    return Array.from(totals.entries()).map(([account_id, balance]) => ({
      account_id,
      balance: Number(balance.toFixed(2)),
    }));
  };

  const getBalance = (accountId: string) => {
    return (
      computeAccountBalances().find((row) => row.account_id === accountId)
        ?.balance ?? 0
    );
  };

  const updateRows = <T extends keyof DataStore>(
    table: T,
    updates: Partial<DataStore[T][number]>,
    filters: Array<(row: DataStore[T][number]) => boolean>,
  ) => {
    const rows = dataStore[table] as Array<DataStore[T][number]>;
    const matches = (row: DataStore[T][number]) =>
      filters.every((filter) => filter(row));
    const updated = rows.map((row) =>
      matches(row) ? { ...row, ...updates } : row,
    );
    dataStore = { ...dataStore, [table]: updated };
    return updated.filter(matches);
  };

  const supabase = {
    from: fromRows(table => table === "account_balances"
      ? computeAccountBalances()
      : dataStore[table as keyof DataStore]),
    rpc: async (
      fnName: string,
      payload: Record<string, unknown>,
    ): Promise<{
      data: unknown;
      error: { message: string; code?: string } | null;
    }> => {
      if (fnName === "read_investment" || fnName === "read_investment_history") return { data: null, error: null };
      if (fnName === "update_transaction_note") {
        const row = dataStore.transactions.find(row => row.id === payload.p_transaction_id)!;
        if ((row.note_revision ?? 0) !== payload.p_expected_revision)
          return { data: { conflict: true, transactions: [row] }, error: null };
        const note = String(payload.p_note).trim() || null;
        const updated = { ...row, note, user_note: note, note_revision: (row.note_revision ?? 0) + 1 };
        dataStore.transactions = dataStore.transactions.map(row => row.id === updated.id ? updated : row);
        return { data: { conflict: false, transactions: [updated] }, error: null };
      }
      if (fnName === "apply_transaction") {
        const accountId = String(payload.p_account_id);
        const type = String(payload.p_type) as Transaction["type"];
        const amount = Number(payload.p_amount);
        const note = payload.p_note ? String(payload.p_note) : null;
        const createdBy = String(payload.p_created_by);
        const account = dataStore.accounts.find(
          (entry) => entry.id === accountId && entry.is_active,
        );

        if (!account) return rejected("Account not found or inactive", "P0001");

        if (amount <= 0) return rejected("Amount must be positive", "P0001");

        if (type === "withdrawal" && amount > getBalance(accountId)) return rejected("Insufficient balance", "P0001");

        if (!isActiveParent(createdBy)) return rejected("Only an active parent can create transactions", "P0001");

        const inserted = {
          id: nextId(),
          account_id: accountId,
          type,
          amount,
          currency: account.currency,
          note,
          related_account_id: null,
          created_by: createdBy,
          created_at: now(),
          is_void: false,
        } satisfies Transaction;

        dataStore = {
          ...dataStore,
          transactions: [...dataStore.transactions, inserted],
        };

        return { data: inserted, error: null };
      }

      if (fnName === "transfer_between_accounts") {
        const sourceId = String(payload.p_source_account_id);
        const targetId = String(payload.p_target_account_id);
        const amount = Number(payload.p_amount);
        const note = payload.p_note ? String(payload.p_note) : "";
        const createdBy = String(payload.p_created_by);
        const source = dataStore.accounts.find(
          (entry) => entry.id === sourceId && entry.is_active,
        );
        const target = dataStore.accounts.find(
          (entry) => entry.id === targetId && entry.is_active,
        );

        if (!source || !target) return rejected("Account not found or inactive", "P0001");

        if (source.currency !== target.currency) return rejected("Transfer currency mismatch", "P0001");

        if (amount <= 0) return rejected("Amount must be positive", "P0001");

        if (amount > getBalance(sourceId)) return rejected("Insufficient balance", "P0001");

        if (!isActiveParent(createdBy)) return rejected("Only an active parent can transfer funds", "P0001");

        const transferGroupId = nextId();
        const noteSuffix = note.trim() ? ` - ${note.trim()}` : " （无备注）";
        const owner = (account: Account) =>
          dataStore.app_users.find(entry => entry.id === account.owner_child_id)?.name ?? "";
        const common = {
          amount,
          currency: source.currency,
          transfer_group_id: transferGroupId,
          created_by: createdBy,
          created_at: now(),
          is_void: false,
        };

        const sourceRow = {
          ...common,
          id: nextId(),
          account_id: sourceId,
          type: "transfer_out" as const,
          note: `转出至 ${owner(target)} ${target.name}${noteSuffix}`,
          related_account_id: targetId,
        };

        const targetRow = {
          ...common,
          id: nextId(),
          account_id: targetId,
          type: "transfer_in" as const,
          note: `来自 ${owner(source)} ${source.name}${noteSuffix}`,
          related_account_id: sourceId,
        };

        dataStore = {
          ...dataStore,
          transactions: [...dataStore.transactions, sourceRow, targetRow],
        };

        return { data: [sourceRow, targetRow], error: null };
      }

      if (fnName === "archive_child") {
        const childId = String(payload.p_child_id);
        const archivedBy = String(payload.p_archived_by);
        const child = dataStore.app_users.find(
          (entry) =>
            entry.id === childId &&
            entry.role === "child" &&
            entry.is_active !== false,
        );
        const parent = dataStore.app_users.find(
          (entry) =>
            entry.id === archivedBy &&
            entry.role === "parent" &&
            entry.is_active !== false,
        );

        if (!child || !parent) return rejected("Child not found or inactive", "P0001");

        const childAccounts = dataStore.accounts.filter(
          (entry) => entry.owner_child_id === childId && entry.is_active,
        );
        if (childAccounts.some((account) => getBalance(account.id) !== 0)) return rejected("All child account balances must be zero before archiving");

        const archivedAt = now();
        dataStore = {
          ...dataStore,
          app_users: dataStore.app_users.map((entry) =>
            entry.id === childId
              ? {
                  ...entry,
                  is_active: false,
                  archived_at: archivedAt,
                  archived_by: archivedBy,
                }
              : entry,
          ),
          accounts: dataStore.accounts.map((entry) =>
            entry.owner_child_id === childId && entry.is_active
              ? {
                  ...entry,
                  is_active: false,
                  closed_at: archivedAt,
                  closed_by: archivedBy,
                }
              : entry,
          ),
        };

        return { data: childAccounts.length, error: null };
      }

      if (fnName === "close_account") {
        const accountId = String(payload.p_account_id);
        const closedBy = String(payload.p_closed_by);
        const account = dataStore.accounts.find(
          (entry) => entry.id === accountId && entry.is_active,
        );

        if (!account) return rejected("Account not found or inactive", "P0001");

        if (getBalance(accountId) !== 0) return rejected("Account balance must be zero before closing", "P0001");

        const [closedAccount] = updateRows(
          "accounts",
          {
            is_active: false,
            closed_at: now(),
            closed_by: closedBy,
          },
          [(entry) => entry.id === accountId],
        );

        return { data: closedAccount, error: null };
      }

      if (fnName === "void_transaction") {
        const transactionId = String(payload.p_transaction_id);
        const voidedBy = String(payload.p_voided_by);
        if (!isActiveParent(voidedBy)) return rejected("Only an active parent can void transactions", "P0001");

        const target = dataStore.transactions.find(
          (entry) => entry.id === transactionId,
        );
        if (!target) return rejected("Transaction not found", "P0001");
        if (target.is_void) {
          return { data: 0, error: null };
        }

        const groupRows = target.transfer_group_id
          ? dataStore.transactions.filter(
              (entry) => entry.transfer_group_id === target.transfer_group_id,
            )
          : [target];
        const accountIds = [
          ...new Set(groupRows.map((entry) => entry.account_id)),
        ];
        const inactive = accountIds.some((accountId) => {
          const account = dataStore.accounts.find(
            (entry) => entry.id === accountId,
          );
          return !account || !account.is_active;
        });
        if (inactive) return rejected("Cannot void a transaction on an inactive account");

        for (const accountId of accountIds) {
          const current = getBalance(accountId);
          const delta = groupRows
            .filter((entry) => entry.account_id === accountId && !entry.is_void)
            .reduce((sum, entry) => sum + signedAmount(entry), 0);
          if (current - delta < 0) return rejected("Void would result in a negative balance", "P0001");
        }

        const voidedAt = now();
        dataStore = {
          ...dataStore,
          transactions: dataStore.transactions.map((entry) =>
            groupRows.some((row) => row.id === entry.id)
              ? {
                  ...entry,
                  is_void: true,
                  voided_at: voidedAt,
                  voided_by: voidedBy,
                }
              : entry,
          ),
        };
        return { data: groupRows.length, error: null };
      }

      if (fnName === "create_child") {
        const createdBy = String(payload.p_created_by);
        if (!isActiveParent(createdBy)) return rejected("Only an active parent can create children", "P0001");
        const created = {
          id: nextId(),
          name: String(payload.p_name),
          role: "child" as const,
          pin: String(payload.p_pin),
          avatar_id: String(payload.p_avatar_id),
          is_active: true,
          created_at: now(),
        };
        dataStore = {
          ...dataStore,
          app_users: [...dataStore.app_users, created],
        };
        return { data: created.id, error: null };
      }

      if (fnName === "update_child_name") {
        const updatedBy = String(payload.p_updated_by);
        const childId = String(payload.p_child_id);
        if (!isActiveParent(updatedBy)) return rejected("Only an active parent can update children", "P0001");
        const [updated] = updateRows(
          "app_users",
          { name: String(payload.p_name) },
          [
            (entry) =>
              entry.id === childId &&
              entry.role === "child" &&
              entry.is_active !== false,
          ],
        );
        if (!updated) return rejected("Child not found or inactive", "P0001");
        return { data: null, error: null };
      }

      if (fnName === "create_account") {
        const createdBy = String(payload.p_created_by);
        if (!isActiveParent(createdBy)) return rejected("Only an active parent can create accounts", "P0001");
        const created = {
          id: nextId(),
          name: String(payload.p_name),
          currency: String(payload.p_currency),
          owner_child_id: String(payload.p_owner_child_id),
          created_by: createdBy,
          is_active: true,
          created_at: now(),
        };
        dataStore = {
          ...dataStore,
          accounts: [...dataStore.accounts, created],
        };
        return { data: created.id, error: null };
      }

      if (fnName === "update_account_name") {
        const updatedBy = String(payload.p_updated_by);
        if (!isActiveParent(updatedBy)) return rejected("Only an active parent can update accounts", "P0001");
        const [updated] = updateRows(
          "accounts",
          { name: String(payload.p_name) },
          [
            (entry) =>
              entry.id === String(payload.p_account_id) && entry.is_active,
          ],
        );
        if (!updated) return rejected("Account not found or inactive", "P0001");
        return { data: null, error: null };
      }

      if (fnName === "get_balance_before_date") {
        const accountId = String(payload.p_account_id);
        const before = String(payload.p_before);
        const total = dataStore.transactions
          .filter(
            (transaction) =>
              transaction.account_id === accountId &&
              !transaction.is_void &&
              transaction.created_at < before,
          )
          .reduce((sum, transaction) => sum + signedAmount(transaction), 0);

        return { data: Number(total.toFixed(2)), error: null };
      }

      return rejected("Unsupported rpc", "P0001");
    },
  };

  return { supabase, setMockData, reset };
}
