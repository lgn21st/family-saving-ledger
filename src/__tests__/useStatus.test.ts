import { nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";

import { useStatus } from "../composables/useStatus";

describe("useStatus", () => {
  it("maps error messages and marks tone as error", async () => {
    const { status, statusTone, setErrorStatus } = useStatus();

    setErrorStatus("Insufficient balance");
    await nextTick();

    expect(status.value).toBe("余额不足。");
    expect(statusTone.value).toBe("error");
  });

  it("maps archive and close-account business errors", () => {
    const { status, setErrorStatus } = useStatus();

    setErrorStatus("Account balance must be zero before closing");
    expect(status.value).toBe("请先将账户余额清零后再关闭。");

    setErrorStatus("All child account balances must be zero before archiving");
    expect(status.value).toBe("请先将该孩子所有账户余额清零后再归档。");

    setErrorStatus("Child has an ongoing investment plan");
    expect(status.value).toBe("该孩子的投资计划尚未结束，暂不能归档。");

    setErrorStatus("Cannot void a transaction on an inactive account");
    expect(status.value).toBe("无法作废已关闭账户上的交易。");

    setErrorStatus("Interest transactions cannot be voided");
    expect(status.value).toBe("利息结算为只读记录，不能直接作废。");

    setErrorStatus("Void would result in a negative balance");
    expect(status.value).toBe("作废后余额不能为负。");
  });

  it("tracks success tone independently from message text", () => {
    const { status, statusTone, setSuccessStatus, clearStatus } = useStatus();

    setSuccessStatus("任意成功消息");

    expect(statusTone.value).toBe("success");
    clearStatus();
    expect(status.value).toBeNull();
  });

  it("auto clears success and error messages with different timeouts", async () => {
    vi.useFakeTimers();
    const { status, setSuccessStatus, setErrorStatus } = useStatus();

    setSuccessStatus("已保存交易。");
    await nextTick();
    vi.advanceTimersByTime(4000);
    await nextTick();
    expect(status.value).toBeNull();

    setErrorStatus("Insufficient balance");
    await nextTick();
    vi.advanceTimersByTime(6000);
    await nextTick();
    expect(status.value).toBeNull();

    vi.useRealTimers();
  });
});
