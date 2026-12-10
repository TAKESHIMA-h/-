/**
 * データベースの移行（古いバージョンのデータを新しい形にする）。
 * どの移行も、登録済みの取引・口座・設定の値は消さずに、足りない項目だけを補う。
 */
import type { Transaction as DexieTx } from "dexie";
import type { Account, CalendarRule, FixedCost, Settings } from "../types";
import { addMonths, monthOf, todayISO } from "../calc/dates";
import { makeDefaultCalendarRules, migrateSettings, newId, nowTs, normalizeRecurring } from "../defaults";
import { DEFAULT_INCOME_PLAN } from "../constants";

/** v2 → v3：固定収支・サブスク・カレンダー連携・収入目標 */
export async function upgradeToV3(tx: DexieTx) {
  const now = nowTs();
  const settingsTable = tx.table<Settings, string>("settings");
  const settings = await settingsTable.get("settings");
  if (settings) await settingsTable.put(migrateSettings(settings));

  // 固定費 → 固定収支（毎月の支出）。家賃は金額が決まっているので、今日以降の予定日に自動で確定する
  // （これまでの未確定分は確認待ちのまま残す）
  const today = todayISO();
  await tx
    .table<FixedCost, string>("fixedCosts")
    .toCollection()
    .modify((fc: FixedCost) => {
      const n = normalizeRecurring(fc);
      const auto = fc.autoConfirm ?? fc.category === "rent";
      Object.assign(fc, n, { autoConfirm: auto, autoConfirmFrom: fc.autoConfirmFrom ?? (auto ? today : null) });
    });

  if (!settings?.setupCompleted) return;
  const accounts = (await tx.table<Account, string>("accounts").toArray()).filter((a) => a.deletedAt === null);
  const main = accounts.find((a) => a.kind === "bank_main") ?? accounts[0];
  const cash = accounts.find((a) => a.kind === "cash") ?? main;

  // 仕送りを固定収入として登録する。今月分は受け取り済みかどうか分からないので来月から（今月はこれまでどおり見込みで計算）
  const fixed = await tx.table<FixedCost, string>("fixedCosts").toArray();
  if (!fixed.some((f) => f.deletedAt === null && f.type === "income" && f.incomeSource === "allowance")) {
    const start = addMonths(monthOf(todayISO()), 1);
    const allowance: FixedCost = normalizeRecurring({
      id: newId(),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      name: "仕送り",
      type: "income",
      incomeSource: "allowance",
      incomeKind: "allowance",
      category: "other",
      amount: settings.monthlyAllowance || DEFAULT_INCOME_PLAN.allowance,
      dayOfMonth: 1,
      accountId: settings.defaultIncomeAccount?.allowance ?? main?.id ?? "",
      startMonth: start,
      endMonth: null,
      active: true,
      variable: false,
      autoConfirm: true,
      autoConfirmFrom: today,
      memo: "入金日はあとから変更できます",
    });
    await tx.table<FixedCost, string>("fixedCosts").add(allowance);
  }

  const rules = tx.table<CalendarRule, string>("calendarRules");
  if ((await rules.count()) === 0) {
    await rules.bulkAdd(makeDefaultCalendarRules({ cash: cash?.id ?? null, main: main?.id ?? null }, now));
  }
}
