import { render, screen } from "@testing-library/vue";
import userEvent from "@testing-library/user-event";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, ref, type Ref } from "vue";
import { expect, it, vi } from "vitest";
import InvestmentCard from "../components/InvestmentCard.vue";
import { useInvestment } from "../composables/useInvestment";
import type { AppUser, Investment, SupabaseRpcClient } from "../types";

const page: Investment = {
  childId: "a", period: 1, timezone: "Asia/Singapore", paused: false,
  trend: [], today: "2026-12-14", pending: 5, invested: 15, personal: 0, family: 15, monthInvested: 15,
  shares: "0.020000000000000001", value: 12, profit: -3, price: "600.00000000",
  published: "2026-12-14T00:15:00Z", previousPrice: true,
  rows: [{ day: "2026-12-13", amount: 5, shares: "0.006666666666666667",
    published: "2026-12-14T00:10:00Z", price: "750.00000000" }],
  more: true,
};

function setup(savingsId?: Ref<string | null>) {
  const actor = ref<AppUser | null>({ id: "parent", name: "爸爸", role: "parent" });
  const child = ref<AppUser>({ id: "a", name: "甲", role: "child" });
  const rpc = vi.fn<SupabaseRpcClient["rpc"]>();
  const mount = () => render(defineComponent({
    setup() {
      const { state } = useInvestment({ rpc }, actor, child, savingsId);
      return () => h("div", [h("button", { onClick: state.select }, "查看投资"), h(InvestmentCard, { state })]);
    },
  }));
  return { actor, child, rpc, mount };
}

it("loads full history on demand and retries without losing the summary", async () => {
  const { rpc, mount } = setup();
  rpc.mockResolvedValueOnce({ data: { ...page, trend: undefined }, error: null })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: { ...page, more: false, rows: [...page.rows, { ...page.rows[0], day: "2026-12-12" }] }, error: null });
  mount();
  const user = userEvent.setup();
  expect(await screen.findByText("亏了")).toBeVisible();
  expect(screen.getByText(/上次估值/)).toHaveTextContent("17.00 USD");

  await user.click(screen.getByText("查看投资"));
  await user.click(await screen.findByText("重试投资记录"));
  await user.click(await screen.findByText(/份额和参考价格/));
  expect(screen.getByText(/持有/)).toHaveTextContent(page.shares);
  await user.click(screen.getByText(/家人赠予/));
  expect((await screen.findAllByText(/08:10 买入/))[0]).toHaveTextContent(/750\.00$/);
  expect(await screen.findByText("2026-12-12")).toBeVisible();
  expect(screen.getByText("2026-12-13")).toBeVisible();
  expect(rpc).toHaveBeenLastCalledWith("read_investment_history", {
    p_actor_id: "parent", p_child_id: "a",
  });
});

it("ignores a late response after a switch and hides a disabled plan", async () => {
  const { rpc, mount, child } = setup();
  let finish!: () => void;
  rpc.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ data: page, error: null });
  })).mockResolvedValueOnce({ data: null, error: null });
  mount();
  child.value = { ...child.value, id: "b" };
  await flushPromises();
  finish();
  await flushPromises();
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(screen.queryByLabelText("标普500投资账户")).toBeNull();
});

it("recovers independently and distinguishes pending gifts from losses", async () => {
  const { rpc, mount, actor } = setup();
  rpc.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
    data: { ...page, published: null, previousPrice: false, value: null, profit: null,
      family: 0, invested: 0, shares: "0", rows: [], more: false }, error: null,
  });
  mount();
  await userEvent.setup().click(await screen.findByText("重试投资记录"));
  expect(await screen.findByText("5.00 USD")).toBeVisible();
  expect(screen.getByText("家人送给我").parentElement).toHaveTextContent("$5.00");
  expect(screen.getByText("我自己投入").parentElement).toHaveTextContent("$0.00");
  expect(screen.getByText("其中 $5.00 等待买入")).toBeVisible();
  expect(screen.queryByText("亏了")).toBeNull();
  actor.value = null;
  await flushPromises();
  expect(screen.queryByLabelText("标普500投资账户")).toBeNull();
});

it("separates pending savings from gifts and keeps the closed period receipt", async () => {
  const { rpc, mount } = setup();
  rpc.mockResolvedValueOnce({ data: { ...page, period: 2, pending: 35, personalPending: 30,
    movements: [{ id: "receipt", kind: "payout", period: 1, created: page.published,
      local: 5500, currency: "CNY", usd: 795, profit: 745, shares: "1.06",
      price: "750.00", published: page.published, due: page.published }],
  }, error: null });
  mount();
  expect(await screen.findByText("其中 $35.00 等待买入")).toBeVisible();
  expect(screen.getByText("家人送给我").parentElement).toHaveTextContent("$20.00");
  expect(screen.getByText("我自己投入").parentElement).toHaveTextContent("$30.00");
  expect(screen.getByText(/第 1 期 · 全部转回/)).toHaveTextContent("$795.00");
  expect(screen.getByText(/储蓄到账 5500.00 CNY/)).toBeVisible();
  expect(screen.getByText("本期赚了 $745.00")).toBeVisible();
});

it("keeps the new period empty after redemption without showing gift ordering hints", async () => {
  const { rpc, mount } = setup();
  rpc.mockResolvedValueOnce({ data: { ...page, period: 2, value: null, invested: 0, family: 0,
    shares: "0", pending: 0, profit: null, monthInvested: 0, rows: [], more: false }, error: null });
  mount();
  expect(await screen.findByText(/已全部转回/)).toBeVisible();
  expect(screen.getByText("0.00 USD")).toBeVisible();
  expect(screen.getByText("这段时间还没有投资记录。")).toBeVisible();
});

it("keeps both totals after settlement and hides the pending reminder", async () => {
  const { rpc, mount } = setup();
  rpc.mockResolvedValueOnce({ data: { ...page, pending: 0, family: 20, personal: 30,
    invested: 50, monthInvested: 50, value: 47 }, error: null });
  mount();
  expect((await screen.findByText("家人送给我")).parentElement).toHaveTextContent("$20.00");
  expect(screen.getByText("我自己投入").parentElement).toHaveTextContent("$30.00");
  expect(screen.queryByText(/其中.*等待买入/)).toBeNull();
  expect(screen.getByText("亏了").parentElement).toHaveTextContent("$3.00");
});

it("groups complete months and keeps previous periods separate on the chart", async () => {
  const { rpc, mount } = setup();
  const rows = ["2026-12-14","2026-12-13","2026-11-04","2026-09-01","2025-10-01"]
    .map((day, i) => ({ ...page.rows[0], day, published: i ? page.published : null, period: i < 2 ? 2 : 1 }));
  const trend = rows.map(({day, period}, i) => ({ day, period, principal: 5, total: 10 - i })).reverse();
  rpc.mockResolvedValueOnce({data: { ...page, rows, trend, period: 2 }, error: null});
  mount();
  const user = userEvent.setup();
  const chart = await screen.findByRole("img");
  expect(chart).toHaveAccessibleName(/从 9 到 10/);
  await user.click(screen.getByRole("button", {name: "全部"}));
  expect(chart).toHaveAccessibleName(/从 6 到 10/);
  expect(chart.querySelector("g path")?.getAttribute("d")?.match(/M/g)).toHaveLength(2);
  await user.click(screen.getByRole("button", {name: "近1年"}));
  expect(chart).toHaveAccessibleName(/从 7 到 10/);
  await user.click(screen.getByRole("button", {name: "近30天"}));
  expect(chart).toHaveAccessibleName(/从 9 到 10/);
  expect(screen.getByText("家人赠予 · 2 天").closest("summary")).toHaveTextContent("已买入 $5.00 · 等待买入 $5.00");
  expect(screen.queryByText("2025 年 10 月")).toBeNull();
  await user.click(screen.getByRole("button", {name: "全部记录"}));
  expect(screen.getByText("2025 年 10 月")).toBeVisible();
});

it("loads the summary while the first savings account is being selected", async () => {
  const savings = ref<string | null>(null);
  const { rpc, mount } = setup(savings);
  rpc.mockResolvedValueOnce({ data: { ...page, trend: undefined }, error: null });
  mount();
  savings.value = "sgd";
  await flushPromises();
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(["read_investment"]);
});

it("keeps the summary and offers retry when an investment-only child cannot load history", async () => {
  const { rpc, mount } = setup(ref<string | null>(null));
  rpc.mockResolvedValueOnce({ data: { ...page, trend: undefined }, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "missing history RPC" } })
    .mockResolvedValueOnce({ data: page, error: null });
  mount();
  await flushPromises();
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(["read_investment", "read_investment_history"]);
  expect(screen.getByText(/上次估值/)).toHaveTextContent("17.00 USD");
  await userEvent.click(screen.getByText("重试投资记录"));
  expect(await screen.findByText("我的投资成长")).toBeVisible();
});

it("never treats an unpriced holding as zero", async () => {
  const { rpc, mount } = setup();
  rpc.mockResolvedValueOnce({ data: { ...page, value: null, profit: null, published: null }, error: null });
  mount();
  expect(await screen.findByText("暂时无法估值")).toBeVisible();
  expect(screen.getByText("待估值")).toBeVisible();
  expect(screen.getByRole("heading", { name: "我的标普500" })).toBeVisible();
  expect(screen.queryByText("5.00 USD")).toBeNull();
});

it("distinguishes cash returned before purchase and compares only this period's gift units", async () => {
  const { rpc, mount } = setup();
  rpc.mockResolvedValueOnce({ data: { ...page, period: 2, pending: 0, rows: [
    { period: 2, day: "2026-12-13", amount: 5, price: "500", shares: "0.01", published: page.published },
    { period: 2, day: "2026-12-12", amount: 5, price: "625", shares: "0.008", published: page.published },
    { period: 1, day: "2026-12-11", amount: 5, price: null, shares: null, published: null },
  ], movements: [{ id: "cash", kind: "payout", period: 1, created: page.published, local: 7,
    currency: "SGD", usd: 5, profit: 0, shares: null, price: null, published: null, due: page.published }],
  }, error: null });
  mount();
  expect(await screen.findByText(/同样是家人送的/)).toHaveTextContent(/0.008000.*0.010000/);
  expect(screen.getByText(/已原额转回 \$5.00/)).toBeVisible();
  expect(screen.getByText("未买入，已原额转回")).toBeVisible();
  expect(screen.queryByText(/起等待买入/)).toBeNull();
});
