import { render, screen, waitFor, within } from "@testing-library/vue";
import userEvent from "@testing-library/user-event";

import App from "../App.vue";
import { vi } from "vitest";
import type { AppUser, Transaction } from "../types";
import { accountFixture, januaryDeposits, transactionFixture } from "../test/setup";
import { flushPromises } from "@vue/test-utils";

const supabaseMock = await vi.hoisted(async () => {
  const { createSupabaseMock } = await import("../test/ledgerMock");
  return createSupabaseMock();
});

vi.mock("../supabaseClient", () => ({
  isSupabaseConfigured: true,
  supabase: supabaseMock.supabase,
}));

const loadMockData = supabaseMock.reset;
const dad: AppUser = { id: "parent", name: "爸爸", role: "parent", pin: "1234" };
const daughter: AppUser = { id: "child-1", name: "小女儿", role: "child", pin: "1111" };
const son: AppUser = { id: "child-2", name: "小儿子", role: "child", pin: "2222" };

const loginAs = async (
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  pin: string,
) => {
  await user.click(await screen.findByRole("button", { name }));
  await user.type(screen.getByPlaceholderText("PIN"), pin);
  await user.click(screen.getByRole("button", { name: `登录 ${name}` }));
};

const selectInNavigator = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  const panel = screen.getByRole("heading", { name: "选择孩子和账户" }).closest("section");
  if (!panel) throw new Error("找不到孩子和账户选择区");
  await user.click(await within(panel).findByRole("button", { name: new RegExp(name) }));
};

const loadAllowance = (transactions: Transaction[] = []) => loadMockData({
  app_users: [dad, daughter],
  accounts: [accountFixture({ name: "零花钱", created_at: "2024-01-01T08:00:00Z" })],
  transactions,
});

const openAllowance = async (transactions?: Transaction[]) => {
  loadAllowance(transactions);
  render(App);
  const user = userEvent.setup();
  await loginAs(user, "爸爸", "1234");
  await selectInNavigator(user, "小女儿");
  await selectInNavigator(user, "零花钱");
  return user;
};

describe("Home Bank UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
  });

  describe("ledger freshness", () => {
    const openLedger = async () => {
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      const reward = transactionFixture({ amount: 5, note: "原奖励", is_void: false });
      const secondReward = transactionFixture({ id: "second", account_id: "acc-2", amount: 3, note: "旅行奖励", is_void: false });
      loadMockData({
        app_users: [{ id: "child-1", name: "小乐", role: "child", pin: "1111" }],
        accounts: [accountFixture(), accountFixture({ id: "acc-2", name: "旅行" })],
        transactions: [reward, secondReward],
      });
      sessionStorage.setItem("homebank.session", JSON.stringify({ userId: "child-1", expiresAt: Date.now() + 86400000 }));
      const view = render(App);
      await vi.waitFor(() => expect(screen.getByText("本月比月初多 5.00 CNY")).toBeVisible());
      return { ...view, reward, secondReward };
    };

    it("refreshes on resume and reconnect without losing selection or search, and stops after logout or unmount", async () => {
      const { unmount, reward, secondReward } = await openLedger();
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: /旅行/ }));
      await user.click(await screen.findByRole("button", { name: "全部记录与搜索" }));
      await user.type(screen.getByRole("searchbox", { name: "搜索交易" }), "新的");
      const from = vi.spyOn(supabaseMock.supabase, "from");
      let hidden = true;
      vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      expect(from).not.toHaveBeenCalled();
      supabaseMock.setMockData({ transactions: [reward, secondReward, transactionFixture({ id: "new", account_id: "acc-2", amount: 7, note: "新的奖励", is_void: false })] });
      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      expect(await screen.findByText("本月比月初多 10.00 CNY")).toBeVisible();
      expect(await screen.findByText("新的奖励")).toBeVisible();
      expect(from.mock.calls.filter(([table]) => table === "accounts")).toHaveLength(1);
      expect(screen.getByRole("button", { name: /旅行/, pressed: true })).toBeVisible();
      expect(screen.getByRole("searchbox", { name: "搜索交易" })).toHaveValue("新的");
      await user.click(screen.getByRole("button", { name: "退出" }));
      from.mockClear();
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
      expect(from).not.toHaveBeenCalled();
      unmount();
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      expect(from).not.toHaveBeenCalled();
    });

    it("keeps a retry action after a failed refresh and clears the warning when it recovers", async () => {
      const { unmount } = await openLedger();
      try {
        const user = userEvent.setup();
        vi.spyOn(supabaseMock.supabase, "from").mockImplementationOnce(() => { throw new Error("Offline"); });
        await user.click(screen.getByRole("button", { name: "刷新账本" }));
        expect(await screen.findByRole("button", { name: "重试刷新账本" })).toBeEnabled();
        expect(screen.getByText("账本刷新失败，显示的可能是旧数据，请重试。")).toBeVisible();
        expect(screen.getByText("本月比月初多 5.00 CNY")).toBeVisible();
        await user.click(screen.getByRole("button", { name: "重试刷新账本" }));
        await waitFor(() => expect(screen.getByRole("button", { name: "刷新账本" })).toBeEnabled());
        expect(screen.queryByText("账本刷新失败，显示的可能是旧数据，请重试。")).toBeNull();
      } finally { unmount(); }
    });

    it("preserves an unsaved account draft when refreshing in settings", async () => {
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      loadMockData({
        app_users: [dad, { id: "child-1", name: "小乐", role: "child", pin: "1111" }],
        accounts: [accountFixture()],
      });
      const { unmount } = render(App);
      try {
        const user = userEvent.setup();
        await loginAs(user, "爸爸", "1234");
        await user.click(screen.getByRole("button", { name: "打开设置" }));
        await user.click(screen.getByRole("button", { name: "账户" }));
        await user.click(screen.getByRole("button", { name: "创建账户" }));
        await user.type(screen.getByRole("textbox", { name: "账户名称" }), "生日基金");
        window.dispatchEvent(new Event("online"));
        await waitFor(() => expect(screen.getByRole("button", { name: "刷新账本" })).toBeEnabled());
        expect(screen.getByRole("textbox", { name: "账户名称" })).toHaveValue("生日基金");
        expect(screen.getByRole("combobox", { name: "归属" })).toHaveValue("child-1");
      } finally { unmount(); }
    });

    it("discards a refresh failure that arrives after logout", async () => {
      const { unmount } = await openLedger();
      try {
        let finish!: (value: Awaited<ReturnType<typeof supabaseMock.supabase.rpc>>) => void;
        vi.spyOn(supabaseMock.supabase, "rpc").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const user = userEvent.setup();
        await user.click(screen.getByRole("button", { name: "刷新账本" }));
        await vi.waitFor(() => expect(finish).toBeDefined());
        await user.click(screen.getByRole("button", { name: "退出" }));
        finish({ data: null, error: { message: "Old failure" } });
        await flushPromises();
        expect(screen.getByRole("heading", { name: "选择你的身份" })).toBeVisible();
        expect(screen.queryByText(/刷新失败|Old failure/)).toBeNull();
      } finally { unmount(); }
    });

    it("rolls over the month at midnight in ledger time and removes its timer on unmount", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-09-30T15:59:59Z"));
      let unmount: (() => void) | undefined;
      try {
        const view = await openLedger();
        unmount = view.unmount;
        const from = vi.spyOn(supabaseMock.supabase, "from");
        supabaseMock.setMockData({ transactions: [view.reward, view.secondReward, transactionFixture({ id: "october", amount: 9, note: "十月奖励", created_at: "2026-09-30T16:00:00Z", is_void: false })] });
        await vi.advanceTimersByTimeAsync(1000);
        await vi.waitFor(() => expect(screen.getByText("本月比月初多 9.00 CNY")).toBeVisible());
        expect(from.mock.calls.filter(([table]) => table === "accounts")).toHaveLength(1);
        expect(screen.queryByText("本月比月初多 14.00 CNY")).toBeNull();
        unmount();
        unmount = undefined;
        from.mockClear();
        await vi.advanceTimersByTimeAsync(86400000);
        expect(from).not.toHaveBeenCalled();
      } finally { unmount?.(); vi.useRealTimers(); }
    });

    it("repeats a refresh that was still in flight at midnight", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-09-30T15:59:59Z"));
      let unmount: (() => void) | undefined;
      try {
        const view = await openLedger();
        unmount = view.unmount;
        let finish!: (value: Awaited<ReturnType<typeof supabaseMock.supabase.rpc>>) => void;
        vi.spyOn(supabaseMock.supabase, "rpc").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const from = vi.spyOn(supabaseMock.supabase, "from");
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTimeAsync });
        await user.click(screen.getByRole("button", { name: "刷新账本" }));
        await vi.waitFor(() => expect(finish).toBeDefined());
        await vi.advanceTimersByTimeAsync(1000);
        supabaseMock.setMockData({ transactions: [view.reward, transactionFixture({ id: "october", amount: 9, created_at: "2026-09-30T16:00:00Z", is_void: false })] });
        finish({ data: 0, error: null });
        await vi.waitFor(() => expect(screen.getByText("本月比月初多 9.00 CNY")).toBeVisible());
        expect(from.mock.calls.filter(([table]) => table === "accounts")).toHaveLength(2);
        expect(screen.getByRole("button", { name: "刷新账本" })).toBeEnabled();
      } finally { unmount?.(); vi.useRealTimers(); }
    });
  });

  it("opens account creation for the child selected on the empty ledger", async () => {
    loadMockData({
      app_users: [
        dad,
        { id: "child-1", name: "小乐", role: "child", pin: "1111" },
        { id: "child-2", name: "小雨", role: "child", pin: "2222" },
      ],
    });
    render(App);
    const user = userEvent.setup();
    await loginAs(user, "爸爸", "1234");
    await selectInNavigator(user, "小雨");
    await user.click(screen.getByRole("button", { name: "前往设置创建账户" }));
    expect(screen.getByRole("button", { name: "账户" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("main")).toHaveFocus();
    expect(screen.getByRole("button", { name: "创建账户" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "创建孩子" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "创建账户" }));
    expect(screen.getByRole("combobox", { name: "归属" })).toHaveValue("child-2");
    await user.click(screen.getByRole("button", { name: "返回账本" }));
    expect(screen.getByRole("button", { name: /小雨/ })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "打开设置" }));
    expect(screen.getByRole("button", { name: "成员" })).toHaveAttribute("aria-current", "page");
  });

  it("opens member management when no child exists", async () => {
    loadMockData({ app_users: [dad] });
    render(App);
    const user = userEvent.setup();
    await loginAs(user, "爸爸", "1234");
    await user.click(screen.getByRole("button", { name: "前往设置添加孩子" }));
    expect(screen.getByRole("button", { name: "成员" })).toHaveAttribute("aria-current", "page");
  });

  it("recovers a failed member read and selects the first member on retry", async () => {
    loadMockData({ app_users: [dad] });
    const from = supabaseMock.supabase.from;
    let failMemberRead = true;
    vi.spyOn(supabaseMock.supabase, "from").mockImplementation((table) => {
      if (table === "app_users" && failMemberRead) {
        failMemberRead = false;
        throw new Error("Network unavailable");
      }
      return from(table);
    });
    render(App);
    const user = userEvent.setup();
    expect(screen.getByRole("status")).toHaveTextContent("正在加载家庭成员");
    await user.click(await screen.findByRole("button", { name: "重新加载成员" }));
    expect(await screen.findByRole("button", { name: "爸爸" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(screen.getByPlaceholderText("PIN")).toHaveFocus());
    expect(screen.queryByRole("alert")).toBeNull();
    await user.type(screen.getByPlaceholderText("PIN"), "1234");
    await user.click(screen.getByRole("button", { name: "登录 爸爸" }));
    expect(await screen.findByRole("button", { name: "打开设置" })).toBeVisible();
  });

  it("continues loading members when the timezone request rejects", async () => {
    loadMockData({ app_users: [dad] });
    vi.spyOn(supabaseMock.supabase, "from").mockImplementationOnce(() => {
      throw new Error("Network unavailable");
    });
    render(App);
    expect(await screen.findByRole("button", { name: "爸爸" })).toBeVisible();
    expect(screen.getByText("账本时区加载失败，暂时使用默认时区。")).toBeVisible();
  });

  it("preserves the ledger scroll position and selected account across settings", async () => {
    loadMockData({
      app_users: [
        dad,
        { id: "child-1", name: "小乐", role: "child", pin: "1111" },
      ],
      accounts: [accountFixture({ name: "零花钱" })],
    });
    render(App);
    const user = userEvent.setup();
    await loginAs(user, "爸爸", "1234");
    const ledger = screen.getByRole("main");
    ledger.scrollTop = 400;
    await user.click(screen.getByRole("button", { name: "打开设置" }));
    const settings = screen.getByRole("main");
    expect(settings).not.toBe(ledger);
    expect(settings.scrollTop).toBe(0);
    settings.scrollTop = 200;
    await user.click(screen.getByRole("button", { name: "返回账本" }));
    expect(screen.getByRole("main").scrollTop).toBe(400);
    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.getAllByRole("button")).toHaveLength(1);
    expect(footer.getByRole("button", { name: "记一笔" })).toBeVisible();
    expect(footer.queryByText(/零花钱/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "打开设置" }));
    await user.click(screen.getByRole("button", { name: "账户" }));
    expect(screen.getByRole("heading", { name: "账户列表" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "成员" }));
    await user.click(screen.getByRole("button", { name: "管理账户" }));
    expect(screen.getByRole("button", { name: "账户" })).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: "返回账本" }));
    expect(screen.getByRole("button", { name: /零花钱/, pressed: true })).toBeVisible();
  });

  it.each([
    ["123", "请输入 4 位 PIN。"],
    ["0000", "PIN 无效，请重试。"],
  ])("rejects PIN %s with the matching explanation", async (pin, message) => {
    loadMockData({ app_users: [dad] });
    render(App);
    await loginAs(userEvent.setup(), "爸爸", pin);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("renders parent view with accounts and balances", async () => {
    loadMockData({
      app_users: [dad, daughter, son],
      accounts: [
        accountFixture({
          name: "学习基金",
          currency: "SGD",
          created_at: "2024-01-01T08:00:00Z",
        }),
        accountFixture({
          id: "acc-2",
          name: "旅行基金",
          owner_child_id: "child-2",
          created_at: "2024-01-01T08:00:00Z",
        }),
      ],
      transactions: [
        transactionFixture({
          id: "t-1",
          amount: 50,
          currency: "SGD",
          note: "储蓄",
          is_void: false,
          created_at: "2024-01-02T10:00:00Z",
        }),
        transactionFixture({
          id: "t-2",
          account_id: "acc-2",
          amount: 100,
          note: "储蓄",
          is_void: false,
          created_at: "2024-01-03T10:00:00Z",
        }),
      ],
    });

    render(App);
    const user = userEvent.setup();

    await loginAs(user, "爸爸", "1234");

    expect(
      await screen.findByRole("heading", { name: "选择孩子" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/家庭资产/)).toBeNull();
    const childList = screen
      .getByRole("heading", { name: "选择孩子" })
      .closest("section");
    expect(childList).not.toBeNull();

    expect(
      within(childList as HTMLElement).getByRole("button", {
        name: /小女儿/,
      }),
    ).toBeInTheDocument();
    expect(
      within(childList as HTMLElement).getByRole("button", {
        name: /小儿子/,
      }),
    ).toBeInTheDocument();
  });

  it("allows parent to add a deposit", async () => {
    const user = await openAllowance();

    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await user.type(screen.getByLabelText("存入金额"), "20");
    await user.type(screen.getByLabelText(/^用途或备注/), "零花钱发放");
    await user.click(screen.getByRole("button", { name: "确认存入" }));

    expect(await screen.findByText("零花钱发放")).toBeInTheDocument();
  });

  it("edits a loaded historical note in place and reopens the current note without extra queries", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => transactionFixture({ id: `note-${i}`, amount: 20,
      note: `奖励记录${i}`, user_note: `奖励记录${i}`, note_revision: 0,
      created_at: `2024-01-${String(i + 1).padStart(2, '0')}T10:00:00Z` }));
    const user = await openAllowance(rows);
    await user.click(await screen.findByRole("button", { name: "全部记录与搜索" }));
    await user.click(await screen.findByRole("button", { name: "加载更多" }));
    await screen.findByText("奖励记录0");
    await user.type(screen.getByRole("searchbox"), "奖励记录0");
    const from = vi.spyOn(supabaseMock.supabase, "from");
    await user.click(screen.getByRole("button", { name: /^更多操作：奖励记录0/ }));
    await user.click(screen.getByRole("button", { name: "修改备注" }));
    await user.clear(screen.getByRole("textbox", { name: "备注" }));
    await user.type(screen.getByRole("textbox", { name: "备注" }), "奖励记录0（已更正）");
    await user.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByText("奖励记录0（已更正）")).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("奖励记录0");
    expect(screen.getByText("共 12 笔")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(from).not.toHaveBeenCalled();
    expect(screen.queryByText("已修改")).toBeNull();
    await user.click(screen.getByRole("button", { name: /^更多操作：奖励记录0（已更正）/ }));
    await user.click(screen.getByRole("button", { name: "修改备注" }));
    expect(screen.getByRole("textbox", { name: "备注" })).toHaveValue("奖励记录0（已更正）");
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
    expect(from).not.toHaveBeenCalled();
  });

  it("voids a deposit through the database RPC", async () => {
    const user = await openAllowance([
      transactionFixture({ id: "t-1", amount: 20, note: "可作废存款", is_void: false, created_at: "2024-01-02T10:00:00Z" }),
    ]);

    expect(await screen.findByText("可作废存款")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^更多操作：/ }));
    await user.click(screen.getByRole("button", { name: "作废交易" }));
    expect(screen.getByText("20.00 → 0.00 CNY")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "确认作废" }));

    expect(await screen.findByText("已作废")).toBeInTheDocument();
  });

  it("filters transfer targets by currency", async () => {
    loadMockData({
      app_users: [dad, daughter, son],
      accounts: [
        accountFixture({
          name: "旅行基金",
          currency: "SGD",
          created_at: "2024-01-01T08:00:00Z",
        }),
        accountFixture({
          id: "acc-2",
          name: "零花钱",
          owner_child_id: "child-2",
          created_at: "2024-01-02T08:00:00Z",
        }),
        accountFixture({
          id: "acc-3",
          name: "旅行基金",
          currency: "SGD",
          owner_child_id: "child-2",
          created_at: "2024-01-03T08:00:00Z",
        }),
      ],
    });

    render(App);
    const user = userEvent.setup();

    await loginAs(user, "爸爸", "1234");
    await selectInNavigator(user, "小女儿");
    await selectInNavigator(user, "旅行基金");

    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await user.click(screen.getByRole("button", { name: "转账" }));
    const select = screen.getByRole("group", { name: "转入账户" });

    expect(
      within(select).getByText("小儿子 · 旅行基金 · SGD"),
    ).toBeInTheDocument();
    expect(
      within(select).queryByText("小儿子 · 零花钱 · CNY"),
    ).not.toBeInTheDocument();
  });

  const archiveDaughter = async (transactions: Transaction[] = []) => {
    loadAllowance(transactions);
    render(App);
    const user = userEvent.setup();

    await loginAs(user, "爸爸", "1234");
    await user.click(screen.getByRole("button", { name: "打开设置" }));

    const childCard = screen.getByTestId("child-card");
    const childRow = within(childCard).getByText("小女儿").closest("li");
    expect(childRow).not.toBeNull();

    await user.click(within(childRow as HTMLElement).getByRole("button", { name: "编辑" }));
    await user.click(
      within(childRow as HTMLElement).getByRole("button", { name: "归档" }),
    );
    await user.click(screen.getByRole("button", { name: "确认归档" }));

    return within(childCard);
  };

  it("archives a child with zero-balance accounts", async () => {
    const card = await archiveDaughter();
    expect(card.queryByText("小女儿")).not.toBeInTheDocument();
  });

  it("keeps a child active when an account still has a balance", async () => {
    const card = await archiveDaughter([transactionFixture({ amount: 10, note: "余额" })]);
    expect(
      await screen.findByText("请先将该孩子所有账户余额清零后再归档。"),
    ).toBeInTheDocument();
    expect(card.getByLabelText("孩子姓名")).toHaveValue("小女儿");
  });

  it("closes a zero-balance account through the database RPC", async () => {
    loadMockData({
      app_users: [dad, daughter],
      accounts: [
        accountFixture({
          name: "空账户",
        }),
      ],
    });

    render(App);
    const user = userEvent.setup();

    await loginAs(user, "爸爸", "1234");
    await selectInNavigator(user, "小女儿");
    await user.click(screen.getByRole("button", { name: "打开设置" }));
    await user.click(screen.getByRole("button", { name: "账户" }));

    const accountSection = screen
      .getByRole("heading", { name: "账户列表" })
      .closest("section");
    expect(accountSection).not.toBeNull();

    await user.click(
      within(accountSection as HTMLElement).getByRole("button", {
        name: "编辑",
      }),
    );
    await user.click(screen.getByRole("button", { name: "关闭账户" }));
    await user.click(screen.getByRole("button", { name: "确认关闭" }));

    expect(await screen.findByText("该孩子暂无账户。")).toBeInTheDocument();
  });

  it("updates child name from list", async () => {
    loadMockData({
      app_users: [dad, daughter],
    });

    render(App);
    const user = userEvent.setup();

    await loginAs(user, "爸爸", "1234");
    await user.click(screen.getByRole("button", { name: "打开设置" }));

    const childCard = screen.getByTestId("child-card");
    const childRow = within(childCard).getByText("小女儿").closest("li");
    expect(childRow).not.toBeNull();

    await user.click(
      within(childRow as HTMLElement).getByRole("button", { name: "编辑" }),
    );

    const input = within(childRow as HTMLElement).getByDisplayValue("小女儿");
    await user.clear(input);
    await user.type(input, "小宝");
    await user.click(
      within(childRow as HTMLElement).getByRole("button", { name: "保存" }),
    );

    expect(await within(childCard).findByText("小宝")).toBeInTheDocument();
  });

  it("updates account name from list", async () => {
    loadMockData({
      app_users: [
        { id: "parent", name: "妈妈", role: "parent", pin: "2222" },
        { id: "child-1", name: "小朋友", role: "child", pin: "1111" },
      ],
      accounts: [
        accountFixture({
          name: "目标基金",
          created_at: "2024-01-01T08:00:00Z",
        }),
      ],
    });

    render(App);
    const user = userEvent.setup();

    await loginAs(user, "妈妈", "2222");
    await selectInNavigator(user, "小朋友");
    await user.click(screen.getByRole("button", { name: "打开设置" }));
    await user.click(screen.getByRole("button", { name: "账户" }));

    const accountSection = screen
      .getByRole("heading", { name: "账户列表" })
      .closest("section");
    expect(accountSection).not.toBeNull();

    await user.click(
      within(accountSection as HTMLElement).getByRole("button", {
        name: "编辑",
      }),
    );

    const inputs = within(accountSection as HTMLElement).getAllByDisplayValue(
      "目标基金",
    );
    const input = inputs[0];
    await user.clear(input);
    await user.type(input, "心愿账户");
    await user.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await within(accountSection as HTMLElement).findByText("心愿账户"),
    ).toBeInTheDocument();
  });

  it("renders child view as read-only", async () => {
    loadMockData({
      app_users: [
        { id: "child-1", name: "大女儿", role: "child", pin: "1111" },
      ],
      accounts: [
        accountFixture({
          name: "大女儿-日常",
          created_at: "2024-01-01T08:00:00Z",
        }),
      ],
      transactions: [
        transactionFixture({
          id: "t-1",
          amount: 20,
          note: "家务奖励",
          is_void: false,
          created_at: "2024-01-01T10:00:00Z",
        }),
      ],
    });

    render(App);
    const user = userEvent.setup();

    await loginAs(user, "大女儿", "1111");

    expect(
      await screen.findByRole("heading", { name: "大女儿" }),
    ).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "记一笔" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^更多操作/ })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /大女儿-日常/, pressed: true })).toBeVisible();
    expect(screen.getByText("家务奖励")).toBeInTheDocument();
  });

  it("explains the child's full month rather than only the first history page", async () => {
    loadMockData({
      app_users: [{ id: "child-1", name: "小乐", role: "child", pin: "1111" }],
      accounts: [accountFixture({ name: "日常" })],
      transactions: Array.from({ length: 15 }, (_, i) => transactionFixture({ id: `month-${i}`, note: "奖励", is_void: false })),
    });
    render(App);
    const user = userEvent.setup();
    await loginAs(user, "小乐", "1111");
    expect(await screen.findByText("本月比月初多 15.00 CNY")).toBeInTheDocument();
    expect(screen.getAllByText("奖励")).toHaveLength(4);
    await user.click(await screen.findByRole("button", { name: "全部记录与搜索" }));
    expect(screen.getByText("已加载 10 笔")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^更多操作/ })).toBeNull();
  });

  it("renders interest transaction with interest_month", async () => {
    loadMockData({
      app_users: [
        { id: "child-1", name: "小朋友", role: "child", pin: "1111" },
      ],
      accounts: [
        accountFixture({
          name: "利息账户",
          created_at: "2024-01-01T08:00:00Z",
        }),
      ],
      transactions: [
        transactionFixture({
          id: "t-1",
          type: "interest",
          amount: 1.23,
          note: "2024年01月结息，利率 10%",
          is_void: false,
          created_at: "2024-02-01T10:00:00Z",
          interest_month: "2024-01-01",
        }),
      ],
    });

    render(App);
    const user = userEvent.setup();

    await loginAs(user, "小朋友", "1111");

    expect(await screen.findByRole("button", { name: /利息账户/, pressed: true })).toBeVisible();

    expect(
      await screen.findByText("利息", { selector: "span" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2024年01月结息，利率 10%")).toBeInTheDocument();
  });

  it("paginates transactions when loading more", async () => {
    const user = await openAllowance(januaryDeposits(15));

    await user.click(await screen.findByRole("button", { name: "全部记录与搜索" }));
    expect(screen.queryByText("记录-5")).not.toBeInTheDocument();
    expect(await screen.findByText("记录-15")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "加载更多" })[0]);

    expect(await screen.findByText("记录-5")).toBeInTheDocument();
  });

  it("prevents withdrawal when balance is insufficient via rpc", async () => {
    const user = await openAllowance();

    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await user.click(screen.getByRole("button", { name: "取出" }));
    await user.type(screen.getByLabelText("取出金额"), "10");
    await user.type(screen.getByLabelText(/^用途或备注/), "测试扣减");
    await user.click(screen.getByRole("button", { name: "确认取出" }));

    expect(await screen.findByText("余额不足。")).toBeInTheDocument();
    expect(screen.queryByText("测试扣减")).not.toBeInTheDocument();
  });
  it("keeps feature drafts isolated, preserves section drafts and clears them across sessions", async () => {
    loadAllowance();
    render(App);
    const user = userEvent.setup();
    await loginAs(user, "爸爸", "1234");
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await user.type(screen.getByLabelText("存入金额"), "12");
    await user.type(screen.getByLabelText(/^用途或备注/), "未提交草稿");
    await user.click(screen.getByRole("button", { name: "关闭" }));
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    expect(screen.getByLabelText("存入金额")).toHaveValue(null);
    expect(screen.getByLabelText(/^用途或备注/)).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "关闭" }));
    await user.click(screen.getByRole("button", { name: "打开设置" }));
    await user.click(screen.getByRole("button", { name: "添加孩子" }));
    await user.type(
      screen.getByLabelText("孩子姓名", { exact: true }),
      "成员草稿",
    );
    await user.click(screen.getByRole("button", { name: "账户" }));
    await user.click(screen.getByRole("button", { name: "创建账户" }));
    await user.type(
      screen.getByLabelText("账户名称", { exact: true }),
      "账户草稿",
    );
    await user.click(screen.getByRole("button", { name: "成员" }));
    expect(screen.getByLabelText("孩子姓名", { exact: true })).toHaveValue(
      "成员草稿",
    );
    await user.click(screen.getByRole("button", { name: "退出" }));
    await loginAs(user, "爸爸", "1234");
    await user.click(screen.getByRole("button", { name: "打开设置" }));
    await user.click(screen.getByRole("button", { name: "添加孩子" }));
    expect(screen.getByLabelText("孩子姓名", { exact: true })).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "账户" }));
    await user.click(screen.getByRole("button", { name: "创建账户" }));
    expect(screen.getByLabelText("账户名称", { exact: true })).toHaveValue("");
  });
  it("recovers a committed transaction after a lost response and app reload", async () => {
    loadAllowance();
    const originalRpc = supabaseMock.supabase.rpc;
    type Receipt = Awaited<ReturnType<typeof originalRpc>>;
    const receipts = new Map<string, Receipt>();
    let loseResponse = true;
    const rpc = vi
      .spyOn(supabaseMock.supabase, "rpc")
      .mockImplementation(async (fn, args) => {
        if (fn !== "apply_transaction") return originalRpc(fn, args);
        const requestId = String(args.p_request_id);
        const receipt =
          receipts.get(requestId) ?? (await originalRpc(fn, args));
        receipts.set(requestId, receipt);
        if (loseResponse) {
          loseResponse = false;
          throw new Error("response lost after commit");
        }
        return receipt;
      });
    const first = render(App);
    const user = userEvent.setup();
    await loginAs(user, "爸爸", "1234");
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await user.type(screen.getByLabelText("存入金额"), "20");
    await user.type(screen.getByLabelText(/^用途或备注/), "奖励");
    await user.click(screen.getByRole("button", { name: "确认存入" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "交易结果尚未确认",
    );
    expect(screen.queryByLabelText("存入金额")).toBeNull();
    await user.click(screen.getByRole("button", { name: "关闭" }));
    first.unmount();
    render(App);
    await screen.findByRole("heading", { name: "爸爸" });
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    await user.click(
      await screen.findByRole("button", { name: "确认原交易结果" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("原交易已确认保存。")).toBeInTheDocument();
    const writes = rpc.mock.calls.filter(([fn]) => fn === "apply_transaction");
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    expect(screen.getAllByText("20.00 CNY").length).toBeGreaterThan(0);
    expect(localStorage.getItem("homebank.pending-write.parent")).toBeNull();
    await user.click(screen.getByRole("button", { name: "记一笔" }));
    expect(screen.getByLabelText("存入金额")).toHaveValue(null);
  });
});
