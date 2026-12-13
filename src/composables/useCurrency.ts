import { computed, type Ref } from "vue";
import type { Account } from "../types";

export const useCurrency = (accounts: Ref<Account[]>) => {
  const groupedAccounts = computed(() => {
    return accounts.value.reduce<Record<string, Account[]>>(
      (grouped, account) => {
        if (!grouped[account.currency]) {
          grouped[account.currency] = [];
        }
        grouped[account.currency]?.push(account);
        return grouped;
      },
      {},
    );
  });

  const formatAmount = (amount: number, currency: string) => {
    return `${amount.toFixed(2)} ${currency}`;
  };

  return {
    groupedAccounts,
    formatAmount,
  };
};
