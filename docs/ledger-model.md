# Ledger model and invariants

## Tables

- `app_users`: parent/child role, PIN, avatar, active/archive audit fields.
- `accounts`: child owner, creator, currency, active/close audit fields.
- `transactions`: positive amount, currency, type, transfer links, interest month, request receipt and void audit fields.
- `settings`: annual interest rate and timezone.
- `interest_log`: per-account monthly interest audit.

## Roles and lifecycle

- Only an active parent may create or mutate ledger data.
- Children are read-only.
- Archived users cannot log in or restore a session.
- Account closure and child archival require locked authoritative zero balances.
- Closing or archiving hides active entities but retains transactions and audit history.

### Trusted family API boundary

The PIN client uses REST and invoker RPCs. Both API roles can still read family data.
They may insert children, active accounts and non-interest entries, and update only
the columns used by rename, archival, closure, note and void operations. Settings
and interest logs are read-only for these roles. Row checks on parent IDs do not
authenticate the caller. This model is unsuitable for untrusted clients.
Monthly settlement uses privileged server roles. GraphQL is disabled.

## Transactions and balances

- Types: `deposit`, `withdrawal`, `transfer_in`, `transfer_out`, `interest`.
- Amounts are positive; withdrawal and transfer-out contribute negative balance.
- Voided transactions are excluded from balances and interest.
- Withdrawal, transfer and void RPCs reject insufficient or negative resulting balances inside the database transaction.
- Voiding locks affected accounts in UUID order and refuses inactive accounts.
- Deposit/withdrawal and transfer RPCs accept an optional request UUID scoped to the active parent. The same ID and original inputs return the original transaction(s), including after voiding or closing; different inputs are rejected.
- A transfer stores its receipt on the outgoing row. Failed writes leave no receipt; legacy callers may omit the ID.

## Note corrections

- Only active parents may edit notes; children view the current note. Voided transactions and system interest notes cannot be edited.
- Note edits preserve IDs, amount, currency, account, type, time, request ID and original request input; balances and interest are unaffected.
- Only the current note is stored; there is no note-edit audit history. Each actual text change increments the concurrency version. Empty notes are normalized to null; no-op saves do not increment the version.
- Saves compare the expected revision under locks. Stale drafts receive the latest row without overwriting it, including when the text changed back to an earlier value.
- Transfer edits lock accounts and rows in UUID order, update both user notes and concurrency versions atomically, retaining their original system prefixes.
- `user_note` is derived from `note` and the stored transfer `note_prefix`. Legacy prefixes are recovered only from original receipts or exact labels/empty-note suffixes; unrecognizable legacy text remains unchanged and is not automatically editable.
- The new transfer RPC stores the system prefix separately. Original request receipts remain valid after note corrections.

## Transfers

- Source and target differ, remain active and use the same currency.
- The pair shares `transfer_group_id`, amount and currency.
- Voiding either side locks both rows in UUID order and voids both.

## Interest

- System interest transactions are read-only: ordinary transaction commands cannot edit their notes or void them.
- Interest correction is deferred until a concrete settlement error requires it; no correction operation is implemented yet.

- Use `settings.annual_rate` and `settings.timezone`.
- Compute monthly interest from daily balances.
- Stamp catch-up interest at the next month start in `settings.timezone` so later months compound.
- Enforce one non-void interest transaction and one log per account/month.
- Serialize settlement per account/month and process accounts in deterministic order.

## RPC surface

- `apply_transaction`
- `transfer_between_accounts`
- `void_transaction`
- `update_transaction_note`
- `close_account`
- `archive_child`
- `create_child`
- `update_child_name`
- `create_account`
- `update_account_name`
- `run_monthly_interest`
- `get_account_balance`
- `get_balance_before_date`

Treat migration files as the source of truth for exact signatures.

## SPY investment calendar (2A)

- One household row in `investment_plan` starts disabled. The first enable fixes the start instant. Repeated enable does not resume a paused plan.
- `investment_accounts.child_id` is both the primary key and a restrictive reference to the child. Enrollment includes active children without savings accounts. A new child joins even during a pause. Each account retains its enrollment timezone.
- Each gift in `investment_entries` starts as a pending USD 5 gift, unique by child and local day across periods. The first due instant is the later of enrollment and 08:00 local time. Subsequent days include weekends. No storage balance, savings transaction, interest or market value changes.
- The locked plan serializes catch-up from the last recorded day. Pausing defers writes without skipping days. Resume catches up through the current due day. Gift dates must form a continuous prefix and must never be deleted individually.
- Enrollment prevents ordinary archival, including during a pause. Permanent exit and settlement are not implemented in 2A. No investment relation or internal operation is granted to browser roles.

## SPY settlement (2B, oracle simulation)

- A gift starts pending. Settlement assigns a quote and positive shares together, only if due at publication. Later quotes never reprice a filled row.
- The single RHSPY/USD feed has fixed chain, proxy and precision. Store raw integers and round IDs without floating point conversion. The first observation of a round is retained. Reject changed price or publication time for the same round and ignore older rounds.
- Both publication and settlement must fall within the New York weekly session and be at most 24 hours apart. External verification must cover special closures, oracle pause and sequencer recovery.
- Round each gift to 18 decimal places before summing shares. Mark the current period at the latest accepted price and round to cents. Exclude pending gifts from cost and profit. Without holdings, valuation and profit are null.

## Investment read model (2C)

- `read_investment(actor, child, before)` is read-only. An active parent may read a single active child. An active child may read only their own position. Actor IDs follow the existing trusted PIN model and do not authenticate an untrusted caller.
- Return null for a disabled plan or missing account. Read current holdings and separate cross-period receipts. Paginate gifts by exclusive family day, ten rows at a time. Quote prices and shares travel as decimal strings. Pending gifts are excluded from monthly contributions, funded principal and profit.

## SPY savings movements (3)

- Only the private backend can create linked movements. An active parent and request UUID identify a receipt across all savings commands. An exact retry returns the original result before checking new periods or quotes. Changed inputs fail.
- Debit the child's active savings account immediately. Record the independently agreed USD amount as pending until the next family day at 08:00. No FX conversion. Pending orders prevent closure, earn no savings interest and have no investment profit.
- Reconcile all due gifts before liquidation. Require a fresh verified observation for preview and a later one for confirmation. Reject any pending order or change in terms. Redeem all shares at once, rounded to USD cents, credit the agreed savings amount and advance the period atomically. The gift calendar never resets.
- A linked withdrawal or deposit retains its balance and interest direction. Classify it separately in monthly totals. Never edit, void or delete it independently. Closed profit uses the recorded payout less that period's invested principal.

## Scheduled SPY settlement (4B, oracle simulation)

- Commit due gifts before contacting the oracle. A failed fetch leaves the gifts pending. Recheck the uninterrupted active generation and restore guard under the plan lock before filling.
- Require the same reviewed continuous market interval for publication and execution, a recent block and observation (60 seconds), and a verified sequencer state past the configured recovery interval. Never price using a quote from before recovery. Missing signals prevent settlement.
- Operational status belongs to the local environment and is excluded from ledger sync. Replays reuse the existing per-day gift and fill rules.

## Parent commands (4C, oracle simulation)

- Production activation checks environment-specific clearance and scheduler credentials. Revalidate family membership, local date and generation under lock. Schedule and enqueue the first tick atomically with activation. A retry never resumes a paused plan.
- Automatic settlement and redemption use the same expiring market configuration. Redemption preview may commit due fills. Confirmation requires another observation. Once committed, matching requests return the original receipt even across periods.

## Production watch settlement (5D)

- The project binding and minute job are environment-local. Under the plan lock, active unfrozen accounts accrue gifts even without a sample. Pause prevents both operations. Resume catches up missing days.
- Use only the newest spy_watch sample with reason ok and down false. The collector verifies the Token, regular session, USDG and both pools. No diagnostic fallback. Sample age is at most 90 seconds and publication age at most 120 seconds. Reject pre-open publications, execution after close and price history regression.
- The proxy field identifies REST plus the SPY Token address. Round is the UTC minute, block is the verification height, answer is the Token bid/ask midpoint rounded to eight decimals. Keep the first accepted quote. Fill each due row once using the original 18-place rule.
- Payout confirmation rechecks the same sample and terms at a later database time. A changed minute requires another preview. No independent oracle request.

## 投资历史与账户总额

账户总额为本期持仓市值加待买入金额。累计本金包含家人赠予和个人追加，追加从储蓄扣款日计入，成交后只改变持有形式。盈亏只计算已成交部分。

选中 SPY 时调用 `read_investment_history`，沿用 `read_investment` 的身份及可见性检查。按开户时区和期号计算每日余额，使用当日结束前最后一笔有效报价，缺价沿用前值。清仓日保留兑付报价，下一期独立起算。历史按账本归属日还原，补赠归回原日，不记录当时屏幕快照。明细含各期赠予和储蓄回执。
