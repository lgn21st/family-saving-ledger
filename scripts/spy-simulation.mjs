import { execFileSync } from "node:child_process";
import { testHolidays } from "./spy-holidays.mjs";
import { testAdmin } from "./spy-admin-smoke.mjs";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, renameSync } from "node:fs";
import { strict as assert } from "node:assert";
import process from "node:process";
import { parseArgs } from "node:util";
import { URL, fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    days: { type: "string" },
    years: { type: "string" },
    scenario: { type: "string" },
  },
});
const [mode] = positionals;
const paths = {
  flat: [750, 750],
  rise: [750, 1500],
  fall: [750, 375],
  recovery: [750, 375, 750],
  reversal: [750, 1500, 750],
  crash: [750, 150],
  outage: [750, 800],
};
const snapshot = "spy-simulation.local";
if (
  positionals.length !== 1 ||
  !["seed", "simulate", "run", "test", "edge", "receipts"].includes(mode) ||
  (mode !== "simulate" && Object.keys(values).length) ||
  (values.days !== undefined && values.years !== undefined)
)
  throw Error("参数错误，请查阅 docs/development.md");
const saved =
  mode === "run" ? JSON.parse(readFileSync(snapshot, "utf8")) : null;
const scenario = saved?.scenario ?? values.scenario ?? "flat";
const start = Date.UTC(2027, 0, 1);
const days =
  saved?.days ||
  (values.years !== undefined
    ? (Date.UTC(2027 + Number(values.years), 0, 1) - start) / 86400000
    : Number(values.days ?? 1));
if (
  !Object.hasOwn(paths, scenario) ||
  !Number.isInteger(days) ||
  days < 1 ||
  days > 3653 ||
  (values.years !== undefined && !/^(10|[1-9])$/.test(values.years))
)
  throw Error("请选择有效场景和 1 至 10 年的期限");

const endpoint =
  process.env.DOCKER_CONTEXT || !process.env.DOCKER_HOST
    ? execFileSync(
        "docker",
        ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
        { encoding: "utf8" },
      ).trim()
    : process.env.DOCKER_HOST;
if (!endpoint.startsWith("unix:///")) throw Error("仅支持本机 Docker socket");
delete process.env.DOCKER_CONTEXT;
process.env.DOCKER_HOST = endpoint;
const container = "supabase_db_family-saving-ledger";
const db = "spy_test_" + randomUUID().replaceAll("-", "");
const docker = (...args) =>
  execFileSync("docker", ["exec", container, ...args]);
const args = [
  "exec",
  "-i",
  container,
  "psql",
  "-XqAt",
  "-v",
  "ON_ERROR_STOP=1",
  "-U",
  "postgres",
  "-d",
  db,
];
const sql = (input) =>
  execFileSync("docker", args, {
    input,
    encoding: "utf8",
    maxBuffer: 8e6,
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
const read = (path) => readFileSync(path, "utf8");
function migrate() {
  sql("create schema if not exists extensions;");
  const files = readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql") && f !== "20261214080100_investment_transport.sql")
    .sort();
  const parts = files
    .map((f) => {
      const source = read("supabase/migrations/" + f);
      // pg_cron belongs to the host database. Never install or schedule jobs here.
      return f === "20260117090000_settings_and_interest_cron.sql"
        ? source
            .split("select cron.unschedule")[0]
            .replace("create extension if not exists pg_cron;", "")
        : source;
    });
  if (mode === "test") {
    const cut = files.indexOf("20261213120000_investment_transfers.sql");
    assert.ok(cut > 0);
    sql(`begin;
      set local client_min_messages=warning;
      ${parts.slice(0,cut).join("\n")}
      ${read("scripts/sql/spy-upgrade.sql")}
      ${parts.slice(cut).join("\n")}
      do $$begin
        if (select entries from old_snapshot) is distinct from
            (select jsonb_agg(to_jsonb(e)-'transaction_id' order by id) from investment_entries e)
          or (select savings from old_snapshot) is distinct from
            (select to_jsonb(t)-'investment_kind' from transactions t)
          or not exists(select from investment.positions where pending_usd=5 and invested_usd=5 and value_usd=5)
          or exists(select from investment.clearance)
        then raise exception 'Upgrade changed the ledger'; end if;
      end$$;
      rollback;`);
    process.stdout.write("旧版升级通过 · 储蓄、已投和待投记录一致\n");
  }
  const schema = parts.join("\n");
  sql(
    "set client_min_messages=warning;\n" +
      schema +
      "\n" +
      (mode === "edge"
        ? "insert into app_users(name,role,pin) values ('甲','child','1111'),('乙','child','2222');"
        : read("scripts/sql/spy-simulation.sql")),
  );
}

// Independent integer reference: dollars * 10^18 divided by cents / 100.
function simulate(count, kind) {
  const prices = paths[kind];
  let units = 0n,
    waiting = 0,
    lastPrice = 0;
  const cents = Array.from({ length: count }, (_, i) => {
    const t = (i / Math.max(count - 1, 1)) * (prices.length - 1);
    const j = Math.min(Math.floor(t), prices.length - 2);
    const price =
      kind === "outage"
        ? i === 0
          ? 75000
          : 80000
        : Math.round(100 * (prices[j] + (prices[j + 1] - prices[j]) * (t - j)));
    const day = new Date(start + i * 86400000).getUTCDay();
    waiting++;
    if (kind === "outage" && i >= 1 && i <= 7) return 0;
    if (day !== 0 && day !== 6) {
      const divisor = BigInt(price);
      units += BigInt(waiting) * ((500n * 10n ** 18n + divisor / 2n) / divisor);
      lastPrice = price;
      waiting = 0;
    }
    return price;
  });
  const result = JSON.parse(
    sql(`begin;
    select simulation.replay(array[${cents}]);
    rollback;`),
  );
  for (const child of result) {
    assert.equal(child.pending, waiting * 5);
    assert.equal(child.invested, (count - waiting) * 5);
    assert.equal(BigInt(child.shares.replace(".", "")), units);
    const value =
      Number((units * BigInt(lastPrice) + 5n * 10n ** 17n) / 10n ** 18n) / 100;
    assert.equal(child.value, value);
    assert.equal(
      child.profit,
      Math.round((value - child.invested) * 100) / 100,
    );
    assert.equal(child.rows.length, count);
    assert.equal(child.trend.at(-1).principal, count * 5);
    assert.equal(child.trend.at(-1).total, value + waiting * 5);
    if (kind === "outage" && count >= 11) {
      // Jan 9 and 10 are a weekend. The first available price is Jan 11.
      for (const row of child.rows.slice(count - 11, count - 1)) {
        assert.equal(row.price, "800.00000000");
        assert.equal(row.published, "2027-01-11T00:15:00+00:00");
      }
    }
    child.rows.forEach((row, index) => {
      assert.equal(
        row.day,
        new Date(start + (count - 1 - index) * 86400000)
          .toISOString()
          .slice(0, 10),
      );
    });
  }
  assert.equal(result.length, 2);
  process.stdout.write(
    `${kind} · ${count} 天 · 每人已投 ${result[0].invested} USD · 待投 ${result[0].pending} USD · 市值 ${result[0].value} USD\n`,
  );
  return result;
}

function testConcurrency() {
  // Both sessions target this disposable database only. Hold the plan lock through commit.
  sql(`select set_config('simulation.instant','2027-01-01 07:00+08',false);
       select investment.change_plan('enable');`);
  const tick = `begin;
    set local simulation.instant='2027-01-01 08:15+08';
    select investment.book_gifts();
    select investment.settle(1,row(1,4663,'0x319724394d3a0e3669269846abe664cd621f9f6a',
      8,75000000000,1,simulation.instant(),simulation.instant())::investment_quotes,
      'RHSPY / USD',true,false,true);`;
  const lock = "select pg_sleep(0.5); commit;";
  const ps = "psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d " + db;
  const race = (statement) => docker(
    "sh",
    "-ec",
    `
    ${ps} -c "$1" & first=$!
    ${ps} -c "$1"
    wait "$first"
  `,
    "sh",
    statement + lock,
  )
    .toString()
    .trim()
    .split(/\s+/)
    .sort();
  const result = race(tick);
  assert.deepEqual(result, ["0", "0", "2", "2"]);
  assert.equal(
    sql(
      "select count(*),count(distinct child_id),count(distinct quote_round) from investment_entries",
    ),
    "2|2|1",
  );
  assert.equal(
    sql(`
    set simulation.instant='2027-01-01 08:15+08';
    do $$begin perform investment.change_plan('pause'); end$$;
    set simulation.instant='2027-01-08 08:15+08';
    do $$begin
      if investment.book_gifts() <> 0 then raise exception 'Pause ignored'; end if;
      perform investment.change_plan('resume');
      perform investment.change_plan('resume');
    end$$;
    select count(*),sum(amount_usd) from investment_entries where shares is null;
  `),
    "14|70.00",
  );
  const actor = "'00000000-0000-0000-0000-000000000001'";
  const a = "'00000000-0000-0000-0000-000000000002'";
  const b = "'00000000-0000-0000-0000-000000000003'";
  sql(`insert into accounts(id,name,currency,owner_child_id,created_by)
       values (${a},'甲','SGD',${a},${actor}),(${b},'乙','CNY',${b},${actor});
       select apply_transaction(${a},'deposit',40,'模拟',${actor},gen_random_uuid());`);
  const start = "begin; set local simulation.instant='2027-01-08 08:15+08';";
  assert.deepEqual(race(`${start} select investment.transfer(${actor},${a},${a},'contribution',40,30,${a})->>'kind';`),
    ["contribution", "contribution"]);
  const payout = `investment.transfer(${actor},${b},${b},'payout',280,null,${b},`;
  const feed = `row(2,4663,'0x319724394d3a0e3669269846abe664cd621f9f6a',8,75000000000,2,
    '2027-01-08 08:14+08',simulation.instant())::investment_quotes,3,true,false,true)`;
  const preview = sql(`set simulation.instant='2027-01-08 08:14+08'; select ${payout}null,${feed};`);
  assert.deepEqual(race(`${start} select ${payout}'${preview}'::jsonb,${feed}->>'kind';`), ["payout", "payout"]);
  assert.equal(sql(`select get_account_balance(${a})::int,get_account_balance(${b})::int,
    (select count(*) from transactions where investment_kind is not null)`), "0|280|2");
  const dump = execFileSync(
    "docker",
    [
      "exec",
      container,
      "pg_dump",
      "-U",
      "postgres",
      "--data-only",
      "--schema=public",
      db,
    ],
    { encoding: "utf8" },
  );
  const audit = `select jsonb_build_object(
    'balances',(select jsonb_agg(jsonb_build_array(id,get_account_balance(id)) order by id) from accounts),
    'positions',(select jsonb_agg(to_jsonb(p) order by child_id) from investment.positions p),
    'receipts',(select jsonb_agg(investment.receipt(created_by,request_id) order by id)
      from transactions where investment_kind is not null),
    'entries',(select jsonb_agg(to_jsonb(e) order by id) from investment_entries e),
    'quotes',(select jsonb_agg(to_jsonb(q) order by round_id) from investment_quotes q))`;
  const before = sql(audit);
  const restored = sql(`begin;
    truncate public.app_users, public.settings, public.investment_plan, public.investment_quotes cascade;
    set local session_replication_role=replica;
    ${dump}
    set local session_replication_role=origin;
    set local search_path=pg_catalog,public;
    insert into investment.restore_guard values(true);
    ${read("scripts/sql/validate-synced-ledger.sql")}
    set local simulation.instant='2027-01-11 08:15+08';
    do $$begin
      if (select count(*) from public.investment_entries) <> 18 or investment.book_gifts() <> 0 then raise exception 'Frozen copy advanced'; end if;
    end$$;
    ${audit};
    rollback;`);
  assert.equal(restored.split("\n").at(-1), before);
  process.stdout.write("冻结恢复通过 · 余额、持仓、回执、逐笔记录和报价一致\n");
  const corrupt = (change) => () => sql(`begin;
    insert into investment.restore_guard values(true);
    ${change}
    ${read("scripts/sql/validate-synced-ledger.sql")}
    rollback;`);
  assert.throws(corrupt("update investment_entries set shares=shares+1 where source='gift' and shares is not null;"),
    /份额不一致/);
  assert.throws(corrupt("update investment_entries set amount_usd=31 where source='contribution';"),
    /投资与储蓄流水/);
  assert.equal(sql(audit), before);
  // Reset only this two-child scratch fixture for the transaction-scoped scenarios.
  sql(`delete from investment_entries; delete from investment_quotes; delete from investment_accounts;
       update investment_plan set state='disabled', enabled_at=null;`);
}

docker("createdb", "-U", "postgres", db);
try {
  migrate();
  if (mode === "receipts") {
    const result = await testAdmin(sql);
    writeFileSync(db + ".local", JSON.stringify({ days: 2, scenario: mode, result }));
    renameSync(db + ".local", snapshot);
  } else if (mode === "edge") {
    execFileSync("deno", [
      "run", "--no-config", "--no-lock", "--node-modules-dir=none", "--allow-env",
      "--allow-net=127.0.0.1,rpc.mainnet.chain.robinhood.com", "scripts/spy-edge-smoke.ts", db,
    ], { stdio: "inherit" });
  } else if (mode === "test") {
    process.stdout.write(`节假日结算通过 · ${testHolidays(sql)} 个时点 · 两人各 12 笔赠予\n`);
    testConcurrency();
    sql(read("scripts/sql/spy-strategies.sql"));
    process.stdout.write("三年模拟通过 · 甲每月追加 20 USD · 乙第三年全额转回并继续定投\n");
    for (const n of [1, 31, 1826, 3653]) simulate(n, "flat");
    for (const kind of Object.keys(paths)) simulate(365, kind);
    await testAdmin(sql);
    process.stdout.write("家长七项命令及跨期重试通过\n");
  } else {
    if (mode === "seed") {
      assert.equal(
        sql(
          "select state,(select count(*) from investment_accounts),(select count(*) from investment_entries) from investment_plan",
        ),
        "disabled|0|0",
      );
      process.stdout.write("已验证两个虚构孩子，未启用，零账户，零赠予。\n");
    }
    const result = mode === "seed" ? [] : simulate(days, scenario);
    if (saved?.days) assert.deepEqual(result, saved.result);
    writeFileSync(
      db + ".local",
      JSON.stringify({ days: mode === "seed" ? 0 : days, scenario, result }),
    );
    renameSync(db + ".local", snapshot);
  }
} finally {
  docker("dropdb", "-U", "postgres", db);
}
