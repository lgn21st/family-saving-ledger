export type Role = "parent" | "child";

export type AppUser = {
  id: string;
  name: string;
  role: Role;
  pin?: string;
  avatar_id?: string | null;
  is_active?: boolean;
  archived_at?: string | null;
  archived_by?: string | null;
  created_at?: string;
};

export type Account = {
  id: string;
  name: string;
  currency: string;
  owner_child_id: string;
  created_by: string;
  is_active: boolean;
  closed_at?: string | null;
  closed_by?: string | null;
  created_at?: string;
};

export type TransferTarget = Account & { ownerName: string };

export type TransactionType =
  "deposit" | "withdrawal" | "transfer_in" | "transfer_out" | "interest";

export type InvestmentKind = "contribution" | "payout";
export type MonthChanges = Record<TransactionType, number> & Partial<Record<InvestmentKind, number>>;

export type Transaction = {
  investment_kind?: InvestmentKind | null;
  id: string;
  account_id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  note: string | null;
  user_note?: string | null;
  note_prefix?: string | null;
  note_revision?: number;
  related_account_id: string | null;
  transfer_group_id?: string | null;
  created_by: string;
  created_at: string;
  interest_month?: string | null;
  is_void?: boolean;
  voided_at?: string | null;
  voided_by?: string | null;
};

export type StatusTone = "success" | "error";

export type UpdateTransactionNoteInput = {
  transactionId: string;
  note: string;
  expectedRevision: number;
};
export type TransactionNoteResult =
  | { ok: true; transactions: Transaction[] }
  | { ok: false; message: string; latest?: Transaction };

export type LedgerActionResult =
  { ok: true; warning?: string } | { ok: false; message: string; uncertain?: boolean };

// Value inputs; request IDs are added by the command boundary.
export type CreateChildInput = { name: string; pin: string; avatarId: string };
export type CreateAccountInput = {
  name: string;
  currency: string;
  ownerChildId: string;
};
export type TransactionInput = {
  accountId: string;
  type: "deposit" | "withdrawal";
  amount: number;
  note: string;
};
export type TransferInput = {
  sourceAccountId: string;
  targetAccountId: string;
  amount: number;
  note: string;
};
export type LedgerChange =
  | { kind: "members"; accountsChanged?: boolean }
  | { kind: "accounts" }
  | { kind: "transactions" };

export type InvestmentDay = {
  period?: number;
  day: string;
  amount: number;
  shares: string | null;
  published: string | null;
  price: string | null;
};

export type InvestmentPoint = { day: string; period: number; principal: number; total: number };

export type Investment = {
  today?: string;
  trend?: InvestmentPoint[];
  childId: string;
  period: number;
  timezone: string;
  paused: boolean;
  pending: number;
  personalPending?: number;
  movements?: {
    id: string;
    kind: InvestmentKind;
    period: number;
    created: string;
    local: number;
    currency: string;
    usd: number;
    due: string;
    shares: string | null;
    price: string | null;
    published: string | null;
    profit: number | null;
  }[];
  family: number;
  personal: number;
  monthInvested: number;
  invested: number;
  shares: string;
  value: number | null;
  profit: number | null;
  price: string | null;
  published: string | null;
  previousPrice: boolean;
  rows: InvestmentDay[];
  more: boolean;
};
