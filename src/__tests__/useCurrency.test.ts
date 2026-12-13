import { accountFixture } from "../test/setup";
import { ref } from "vue";
import { describe, expect, it } from "vitest";

import { useCurrency } from "../composables/useCurrency";

describe("useCurrency", () => {
  it("groups accounts by currency", () => {
    const accounts = ref([
      accountFixture({ id: "acc-1", currency: "CNY" }),
      accountFixture({ id: "acc-2", currency: "CNY" }),
      accountFixture({ id: "acc-3", currency: "SGD" }),
    ]);
    const { groupedAccounts } = useCurrency(accounts);

    expect(groupedAccounts.value.CNY).toHaveLength(2);
    expect(groupedAccounts.value.SGD).toHaveLength(1);
  });

  it("formats amount with currency", () => {
    const { formatAmount } = useCurrency(ref([]));

    expect(formatAmount(2, "CNY")).toBe("2.00 CNY");
  });
});
