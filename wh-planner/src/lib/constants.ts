import type {
  AccountKind,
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
  uber_eats: "contract",
  other_job: "salary",
  allowance: "allowance",
  other: "other",
};

/** 働いて得る収入（仕送り・その他収入を除く） */
export const WORK_SOURCES: IncomeSource[] = ["fishing_port", "uber_eats", "other_job"];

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
  uber_eats: { light: "#00b894", dark: "#00a888" },
  other_job: { light: "#6a4ce2", dark: "#9887ef" },
  allowance: { light: "#f2a600", dark: "#d28e05" },
  other: { light: "#ee7fac", dark: "#e24d8b" },
};

/** シナリオは順序のあるカテゴリーなので青の単色ランプ（悲観ほど濃い） */
export const SCENARIO_COLORS: Record<ScenarioKey, { light: string; dark: string }> = {
  optimistic: { light: "#6aabf1", dark: "#84b9f3" },
  standard: { light: "#2370cd", dark: "#338ced" },
  pessimistic: { light: "#0e3d7e", dark: "#1757ac" },
};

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
