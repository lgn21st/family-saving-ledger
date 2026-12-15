import assert from "node:assert/strict";
import { problem, restQuote, transition } from "../supabase/functions/spy-watch/market.mjs";

// Use the production collector's checks and SQL settlement, without network or wall-clock waits.
export function testHolidays(sql) {
  const steps = [`begin;
    set local simulation.instant='2026-12-24 08:00+08';
    insert into investment.watch_project(project) values('aaaaaaaaaaaaaaaaaaaa');
    do $$begin perform investment.change_plan('enable'); end$$;`];
  const expected = [];
  let health, previousSlot;
  function tick(time, pending, invested, fault = "", price = 500) {
    const now = Date.parse(time + "+08:00");
    const slot = Math.floor(now / 60000);
    steps.push(`set local simulation.instant='${new Date(now).toISOString()}';`);
    if (fault !== "missing") {
      const generatedAt = new Date(now - (fault === "stale" ? 65000 : 5000)).toISOString();
      const rest = restQuote({
        tokenSymbol: "SPY", currency: "USD", isTradingHalt: fault === "halt",
        deployments: [{ chainId: 4663, contractAddress: "0x117cc2133c37b721f49de2a7a74833232b3b4c0c" }],
        generatedAt, bid: price, ask: price, tokenBid: price, tokenAsk: price,
      }, now);
      const at = now / 1000;
      const dex = { height: slot, paused: false, valid: true, usd: 1, updated: at,
        pools: [{ price, at }, { price: fault === "gap" ? price + 10 : price, at: fault === "one" ? at - 301 : at }] };
      const data = { rest, dex };
      const reason = problem(data, now);
      const faults = { stale: "rest", one: "dex", halt: "rest", gap: "divergence" };
      if (fault) assert.equal(reason, faults[fault], time);
      const prior = previousSlot === slot - 1 ? health : health?.down ? { down: true } : null;
      health = transition(prior, reason);
      previousSlot = slot;
      steps.push(`insert into spy_watch.samples(slot,finished,data,health) values
        (${slot},simulation.instant(),'${JSON.stringify(data)}','${JSON.stringify(health)}');`);
    }
    steps.push(`select investment.watch_tick();
      select investment.watch_tick();
      select count(*),min(pending_usd),max(pending_usd),min(invested_usd),max(invested_usd)
        from investment.positions;
      select filled from investment.tick_status;`);
    expected.push({ time, pending, invested });
  }

  tick("2026-12-24T08:00", 5, 0, "missing");
  tick("2026-12-24T22:30", 5, 0); // publication at 09:29:55 NY
  tick("2026-12-24T22:31", 0, 5);
  tick("2026-12-25T01:59", 0, 5);
  // The last sample is still fresh when the session closes.
  tick("2026-12-25T02:00", 0, 5, "missing");
  tick("2026-12-25T02:01", 0, 5);
  tick("2026-12-25T07:59", 0, 5);
  tick("2026-12-25T08:00", 5, 5);
  tick("2026-12-25T23:00", 5, 5);
  tick("2026-12-26T23:00", 10, 5);
  tick("2026-12-27T23:00", 15, 5);
  tick("2026-12-28T22:29", 20, 5);
  for (const [i, fault] of ["stale", "one", "halt", "gap", "gap", "gap", "", "", ""].entries())
    tick("2026-12-28T22:3" + i, i < 8 ? 20 : 0, i < 8 ? 5 : 25, fault, 625);

  // No ticks for two full days. Catch up all gifts without using the last quote.
  tick("2026-12-31T08:00", 15, 25, "missing");
  tick("2027-01-01T04:59", 0, 40);
  tick("2027-01-01T05:00", 0, 40, "missing");
  tick("2027-01-01T08:00", 5, 40);
  tick("2027-01-01T23:00", 5, 40);
  tick("2027-01-02T23:00", 10, 40);
  tick("2027-01-03T23:00", 15, 40);
  tick("2027-01-04T22:30", 20, 40);
  tick("2027-01-04T22:31", 0, 60, "", 400);
  tick("2027-01-04T22:34", 0, 60, "missing", 400);
  steps.push(`select count(*),sum(shares),count(distinct (child_id,family_day))
      from investment_entries;
    select count(*) from investment_quotes;
    select sum(shares), (public.read_investment(child_id,child_id)->>'monthInvested')::numeric
      from investment_entries group by child_id;
    rollback;`);
  const rows = sql(steps.join("\n")).split("\n");
  const accepted = new Set([
    "2026-12-24T22:31", "2026-12-25T01:59", "2026-12-28T22:38",
    "2027-01-01T04:59", "2027-01-04T22:31",
  ]);
  for (const { time, pending, invested } of expected) {
    const status = accepted.has(time) ? "accepted" : "waiting";
    assert.equal(rows.shift(), status, time);
    assert.equal(rows.shift(), status, time + " retry");
    assert.deepEqual(rows.shift().split("|").map(Number), [2, pending, pending, invested, invested], time);
    assert.equal(rows.shift(), "0", time + " duplicate fill");
  }
  // Per child: 4 gifts at 500, 4 at 625 and 4 at 400. Five accepted minutes.
  assert.deepEqual(rows.shift().split("|").map(Number), [24, 0.244, 24]);
  assert.equal(Number(rows.shift()), accepted.size);
  // The December 31 US fill occurs on January 1 in Singapore.
  assert.deepEqual(rows.map(row => row.split("|").map(Number)), [[0.122, 35], [0.122, 35]]);
  return expected.length;
}
