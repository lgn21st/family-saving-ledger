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
      return () => h(InvestmentCard, { state });
    },
  }));
  return { actor, child, rpc, mount };
}

it("keeps the published price, precision and cursor on a page retry", async () => {
  const { rpc, mount } = setup();
  rpc.mockResolvedValueOnce({ data: page, error: null })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: { ...page, more: false, rows: [{ ...page.rows[0], day: "2026-12-12" }] }, error: null });
  mount();
  const user = userEvent.setup();
  expect(await screen.findByText("亏了")).toBeVisible();
  expect(screen.getByText(/上次估值/)).toHaveTextContent("$12.00");
  await user.click(screen.getByText(/投资明细/));
  expect(screen.getByText(/持有/)).toHaveTextContent(page.shares);
  expect(screen.getByText(/08:10 买入/)).toHaveTextContent(/750\.00$/);
  await user.click(screen.getByText("查看更多赠予"));
  await user.click(await screen.findByText("重试投资记录"));
  expect(await screen.findByText("2026-12-12")).toBeVisible();
  expect(screen.getByText("2026-12-13")).toBeVisible();
  expect(rpc).toHaveBeenLastCalledWith("read_investment", {
    p_actor_id: "parent", p_child_id: "a", p_before: "2026-12-13",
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
  expect(screen.queryByText("亏了")).toBeNull();
  actor.value = null;
  await flushPromises();
  expect(screen.queryByLabelText("SPY 投资账户")).toBeNull();
});
