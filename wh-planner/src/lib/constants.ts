import type {
  AccountKind,
  CalendarRule,
  FixedCost,
  RecurrenceFrequency,
  DailyBudgetConfig,
  DailyBudgetKey,
  ExpenseCategory,
  FundKey,
  IncomeKind,
  IncomeSource,
  ScenarioKey,
  ThresholdBasis,
} from "./types";

export const INCOME_SOURCE_LABELS: Record<IncomeSource, string> = {
  fishing_port: "漁港",
  lalacoop: "ララコープ日野・清掃",
  uber_eats: "Uber Eats",
  other_job: "その他アルバイト",
  allowance: "仕送り",
  other: "その他収入",
};

export const INCOME_KIND_LABELS: Record<IncomeKind, string> = {
  salary: "給与",
  contract: "業務委託",
  allowance: "仕送り",
  other: "その他",
};

/** 収入源を選んだときの区分の初期値 */
export const DEFAULT_KIND_BY_SOURCE: Record<IncomeSource, IncomeKind> = {
  fishing_port: "salary",
  lalacoop: "salary",
  uber_eats: "contract",
  other_job: "salary",
  allowance: "allowance",
  other: "other",
};

/** 働いて得る収入（仕送り・その他収入を除く） */
export const WORK_SOURCES: IncomeSource[] = ["fishing_port", "lalacoop", "uber_eats", "other_job"];

/** 必要経費を差し引いた利益で目標・見込みを立てる収入源 */
export const NET_PROFIT_SOURCES: IncomeSource[] = ["uber_eats"];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  rent: "家賃",
  electricity: "電気",
  water: "水道",
  gas: "ガス",
  food: "食費",
  dining: "外食",
  social: "交際費",
  transport: "交通費",
  fuel: "ガソリン代",
  daily: "日用品",
  telecom: "通信費",
  subscription: "サブスク",
  hobby: "趣味・娯楽",
  job_hunting: "就職活動費",
  wh_prep: "ワーホリ準備費",
  other: "その他",
};

export const ACCOUNT_KIND_LABELS: Record<AccountKind, string> = {
  cash: "現金",
  bank_main: "メイン銀行口座",
  bank_savings: "貯金用口座",
  cashless: "キャッシュレス決済",
  other: "その他の口座",
};

export const FUND_LABELS: Record<FundKey, string> = {
  wh_travel: "ワーホリ渡航資金",
  world_trip: "世界旅行資金",
  job_hunting: "帰国後の就活資金",
  emergency: "緊急帰国・予備資金",
  free: "その他の自由資金",
};

export const THRESHOLD_BASIS_LABELS: Record<ThresholdBasis, string> = {
  salary: "給与収入（額面）のみ",
  salary_plus_contract_income: "給与収入 ＋ 業務委託の所得（売上−必要経費）",
  salary_plus_contract_revenue: "給与収入 ＋ 業務委託の売上（経費差引前）",
};

export const SCENARIO_LABELS: Record<ScenarioKey, string> = {
  optimistic: "楽観",
  standard: "標準",
  pessimistic: "悲観",
};

/**
 * 収入源の色（データ可視化用）。
 * 隣接ペアの色覚多様性チェックをライト/ダーク両方で通過した順序。積み上げ・帯グラフはこの順で並べる。
 */
export const INCOME_SOURCE_COLORS: Record<IncomeSource, { light: string; dark: string }> = {
  fishing_port: { light: "#257de0", dark: "#338ced" },
  lalacoop: { light: "#f47230", dark: "#e76624" },
  uber_eats: { light: "#00b894", dark: "#00a888" },
  other_job: { light: "#6a4ce2", dark: "#9887ef" },
  allowance: { light: "#f2a600", dark: "#d28e05" },
  other: { light: "#ee7fac", dark: "#e24d8b" },
};

/** シナリオは順序のあるカテゴリーなのでグレーの単色ランプ（悲観ほど目立つ：ライトは濃く、ダークは明るく） */
export const SCENARIO_COLORS: Record<ScenarioKey, { light: string; dark: string }> = {
  optimistic: { light: "#8c8c8c", dark: "#6f6f6f" },
  standard: { light: "#525252", dark: "#a8a8a8" },
  pessimistic: { light: "#1a1a1a", dark: "#eeeeee" },
};

/** 収入源ごとの月間収入目標の初期値（Uber Eats は必要経費を引いた後の額） */
export const DEFAULT_INCOME_PLAN: Record<IncomeSource, number> = {
  allowance: 86000,
  lalacoop: 50000,
  uber_eats: 30000,
  fishing_port: 20000,
  other_job: 0,
  other: 0,
};

/** 予定がない月を収入目標で見込むか（仕送りは固定収支で予定を作るので不要） */
export const DEFAULT_INCOME_PLAN_FALLBACK: Record<IncomeSource, boolean> = {
  allowance: true,
  lalacoop: true,
  uber_eats: true,
  fishing_port: true,
  other_job: false,
  other: false,
};

/** 年間の理想貯金目標の初期値 */
export const DEFAULT_IDEAL_GOAL = 1200000;

export const FREQUENCY_LABELS: Record<RecurrenceFrequency, string> = {
  daily: "毎日",
  weekly: "毎週",
  monthly: "毎月",
  bimonthly: "2か月ごと",
  yearly: "毎年",
  custom: "任意の間隔",
};

/**
 * 固定収支の初期登録（ユーザーから共有された値）。
 * 固定金額（仕送り・家賃）は予定日に自動で確定、変動するもの（光熱費）は予定額として登録し、支払ったら実際の額で確定する。
 */
export const DEFAULT_RECURRING: (Pick<FixedCost, "name" | "category" | "amount" | "dayOfMonth" | "type" | "incomeSource" | "variable" | "autoConfirm">)[] = [
  { name: "仕送り", type: "income", incomeSource: "allowance", category: "other", amount: 86000, dayOfMonth: 1, variable: false, autoConfirm: true },
  { name: "家賃", type: "expense", incomeSource: null, category: "rent", amount: 26000, dayOfMonth: 25, variable: false, autoConfirm: true },
  { name: "電気代", type: "expense", incomeSource: null, category: "electricity", amount: 3600, dayOfMonth: 25, variable: true, autoConfirm: false },
  { name: "水道代", type: "expense", incomeSource: null, category: "water", amount: 1700, dayOfMonth: 25, variable: true, autoConfirm: false },
  { name: "ガス代", type: "expense", incomeSource: null, category: "gas", amount: 3200, dayOfMonth: 25, variable: true, autoConfirm: false },
];

/** カレンダー連携の初期ルール（金額が未設定のものは計算しない。例のルールは無効の状態で登録） */
export const DEFAULT_CALENDAR_RULES: Omit<CalendarRule, "id" | "createdAt" | "updatedAt" | "deletedAt" | "accountId">[] = [
  {
    name: "漁港",
    calendarIds: [],
    pattern: "漁港",
    match: "partial",
    type: "income",
    incomeSource: "fishing_port",
    incomeKind: "salary",
    category: null,
    amountMode: "fixed",
    fixedAmount: 9600,
    hourlyRate: 1200,
    unpaidBreakMinutes: 120,
    allDayHours: 8,
    payday: { mode: "same_day" },
    enabled: true,
    priority: 10,
    autoConfirm: false,
    memo: "6:30〜14:30・時給1,200円。休憩2時間が無給なら時給制に切り替えると日給7,200円になります",
  },
  {
    name: "ララコープ日野",
    calendarIds: [],
    pattern: "ララコープ",
    match: "partial",
    type: "income",
    incomeSource: "lalacoop",
    incomeKind: "salary",
    category: null,
    amountMode: "hourly",
    fixedAmount: 0,
    hourlyRate: 0,
    unpaidBreakMinutes: 0,
    allDayHours: 4,
    payday: { mode: "monthly", closingDay: 0, payDay: 25, monthOffset: 1 },
    enabled: true,
    priority: 20,
    autoConfirm: false,
    memo: "時給と給料日（締め日・支払日）を設定してください",
  },
  {
    name: "Uber Eats",
    calendarIds: [],
    pattern: "Uber",
    match: "partial",
    type: "income",
    incomeSource: "uber_eats",
    incomeKind: "contract",
    category: null,
    amountMode: "hourly",
    fixedAmount: 0,
    hourlyRate: 0,
    unpaidBreakMinutes: 0,
    allDayHours: 3,
    payday: { mode: "weekly", weekday: 1 },
    enabled: true,
    priority: 30,
    autoConfirm: false,
    memo: "ガソリン代などを引いた後の想定実質時給か、1回あたりの金額を設定してください",
  },
  ...(
    [
      ["飲み会", 3000, "social"],
      ["デート", 5000, "social"],
      ["美容院", 4000, "other"],
    ] as const
  ).map(([name, amount, category], i) => ({
    name,
    calendarIds: [],
    pattern: name,
    match: "partial" as const,
    type: "expense" as const,
    incomeSource: null,
    incomeKind: null,
    category,
    amountMode: "fixed" as const,
    fixedAmount: amount,
    hourlyRate: 0,
    unpaidBreakMinutes: 0,
    allDayHours: 0,
    payday: { mode: "same_day" as const },
    enabled: false,
    priority: 100 + i * 10,
    autoConfirm: false,
    memo: "金額は例です。使うときは有効にしてください",
  })),
];

/** 固定費の初期値（ユーザーから共有された基本生活費） */
export const DEFAULT_FIXED_COSTS: { name: string; category: ExpenseCategory; amount: number }[] = [
  { name: "家賃", category: "rent", amount: 26000 },
  { name: "電気代", category: "electricity", amount: 3600 },
  { name: "水道代", category: "water", amount: 1700 },
  { name: "ガス代", category: "gas", amount: 3200 },
];

/** カテゴリー予算の初期値（設定画面・初期設定で変更可能） */
/** カテゴリーごとの予算の初期値（食費・交際費は日次予算で管理するので含めない） */
export const DEFAULT_CATEGORY_BUDGETS: Partial<Record<ExpenseCategory, number>> = {
  rent: 26000,
  electricity: 3600,
  water: 1700,
  gas: 3200,
};

export const DAILY_BUDGET_LABELS: Record<DailyBudgetKey, string> = {
  food: "食費",
  social: "交際費・その他",
};

/** 「今月使った◯◯」などに使う短い名前 */
export const DAILY_BUDGET_SHORT_LABELS: Record<DailyBudgetKey, string> = {
  food: "食費",
  social: "交際費",
};

/**
 * 日次予算の初期値。
 * - 食費：1日1,000円。月30,000円を超えては付与しない（31日の月は31日目が0円）。
 * - 交際費・その他：月35,000円をその月の日数で割る（端数は累計で調整し、月の合計は必ず35,000円）。
 * 家賃・光熱費・通信費などの固定費、就職活動費、ワーホリ準備費は日次予算に含めない。
 */
export const DEFAULT_DAILY_BUDGETS: Record<DailyBudgetKey, DailyBudgetConfig> = {
  food: { dailyAmount: 1000, monthlyAmount: 30000, categories: ["food", "dining"] },
  social: { dailyAmount: 0, monthlyAmount: 35000, categories: ["social", "transport", "fuel", "daily", "hobby", "other"] },
};

export const DEFAULT_THRESHOLD_AMOUNT = 1360000;

export const DISCLAIMER_DEPENDENT =
  "扶養の条件は、税法上の扶養（所得税・住民税）と健康保険上の扶養で異なり、加入している健康保険組合や年度の税制改正によっても変わります。このアプリは設定した基準額との比較を表示するだけで、扶養に入れる・外れるを判定するものではありません。最新の条件は勤務先、保護者の勤務先・健康保険組合、税務署などで確認してください。";
