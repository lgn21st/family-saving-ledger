import { render, screen } from "@testing-library/vue";
import userEvent from "@testing-library/user-event";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { expect, it, vi } from "vitest";
import InvestmentCard from "../components/InvestmentCard.vue";
import { useInvestment } from "../composables/useInvestment";
import type { AppUser, Investment, SupabaseRpcClient } from "../types";

const page: Investment = {
  childId: "a", period: 1, timezone: "Asia/Singapore", paused: false,
  pending: 5, invested: 15, personal: 0, family: 15, monthInvested: 15,
  shares: "0.020000000000000001", value: 12, profit: -3, price: "600.00000000",
  published: "2026-12-14T00:15:00Z", previousPrice: true,
  rows: [{ day: "2026-12-13", amount: 5, shares: "0.006666666666666667",
    published: "2026-12-14T00:10:00Z", price: "750.00000000" }],
  more: true,
};

function setup() {
  const actor = ref<AppUser | null>({ id: "parent", name: "爸爸", role: "parent" });
  const child = ref<AppUser>({ id: "a", name: "甲", role: "child" });
  const rpc = vi.fn<SupabaseRpcClient["rpc"]>();
  const mount = () => render(defineComponent({
    setup() {
      const { state } = useInvestment({ rpc }, actor, child);
      return () => h("div", [h("button", { onClick: state.select }, "查看投资"), h(InvestmentCard, { state })]);
    },
  }));
  return { actor, child, rpc, mount };
}

it("loads full history on demand and retries without losing the summary", async () => {
  const { rpc, mount } = setup();
  rpc.mockResolvedValueOnce({ data: page, error: null })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: { ...page, more: false, rows: [...page.rows, { ...page.rows[0], day: "2026-12-12" }] }, error: null });
  mount();
  const user = userEvent.setup();
  expect(await screen.findByText("亏了")).toBeVisible();
  expect(screen.getByText(/上次估值/)).toHaveTextContent("$12.00");
  await user.click(screen.getByText(/投资明细/));
  expect(screen.getByText(/持有/)).toHaveTextContent(page.shares);
  expect(screen.getByText(/08:10 买入/)).toHaveTextContent(/750\.00$/);
  await user.click(screen.getByText("查看投资"));
  await user.click(await screen.findByText("重试投资记录"));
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
  expect(screen.queryByLabelText("SPY 投资账户")).toBeNull();
});

it("recovers independently and distinguishes pending gifts from losses", async () => {
  const { rpc, mount, actor } = setup();
  rpc.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
    data: { ...page, published: null, previousPrice: false, value: null, profit: null,
      family: 0, invested: 0, shares: "0", rows: [], more: false }, error: null,
  });
  mount();
  await userEvent.setup().click(await screen.findByText("重试投资记录"));
  expect(await screen.findByText("等待首次买入")).toBeVisible();
  expect(screen.getByText("家人送给我").parentElement).toHaveTextContent("$5.00");
  expect(screen.getByText("我自己投入").parentElement).toHaveTextContent("$0.00");
  expect(screen.getByText("其中 $5.00 等待买入")).toBeVisible();
  expect(screen.queryByText("亏了")).toBeNull();
  actor.value = null;
  await flushPromises();
  expect(screen.queryByLabelText("SPY 投资账户")).toBeNull();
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
  const user = userEvent.setup();
  await user.click(screen.getByText(/投资明细/));
  await user.click(screen.getByText(/追加与转回记录/));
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
  await userEvent.click(screen.getByText(/投资明细/));
  expect(screen.getByText(/本期累计/)).toHaveTextContent("本期累计 $0.00");
  expect(screen.queryByText(/按赠予日排列/)).toBeNull();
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
