import type { Investment } from "../types";

export const investmentName = "标普500";

// Pending cash belongs to the child even before the first fill.
export function investmentTotal(data: Investment): string {
  if (data.value === null && (data.invested > 0 || Number(data.shares) > 0)) return "暂时无法估值";
  return ((data.value ?? 0) + data.pending).toLocaleString("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }) + " USD";
}
