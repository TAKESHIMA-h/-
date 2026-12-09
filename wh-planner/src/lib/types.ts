/**
 * データモデル定義
 *
 * - 金額はすべて「円」の整数で扱う（小数は使わない）。
 * - 日付は端末のローカル日付で 'YYYY-MM-DD' 文字列、月は 'YYYY-MM' 文字列。
 *   Date オブジェクトの UTC/ローカルずれで月をまたぐ集計が狂わないようにするため。
 * - すべてのレコードは SyncMeta を持つ。削除は論理削除（deletedAt）で、
 *   将来 Supabase などと updatedAt ベースで差分同期できる構成にしている。
 */

export type ISODate = string; // 'YYYY-MM-DD'
export type MonthKey = string; // 'YYYY-MM'
export type Timestamp = string; // ISO 8601

export interface SyncMeta {
  id: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /** 論理削除日時。null なら有効 */
  deletedAt: Timestamp | null;
}

// ---- 収入 ----

export const INCOME_SOURCES = [
  "fishing_port",
  "uber_eats",
  "other_job",
  "allowance",
  "other",
] as const;
export type IncomeSource = (typeof INCOME_SOURCES)[number];

/** 給与・業務委託・仕送り・その他 */
export const INCOME_KINDS = ["salary", "contract", "allowance", "other"] as const;
export type IncomeKind = (typeof INCOME_KINDS)[number];

// ---- 支出 ----

export const EXPENSE_CATEGORIES = [
  "rent",
  "electricity",
  "water",
  "gas",
  "food",
  "dining",
  "social",
  "transport",
  "fuel",
  "daily",
  "telecom",
  "hobby",
  "job_hunting",
  "wh_prep",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

// ---- 口座 ----

export const ACCOUNT_KINDS = [
  "cash",
  "bank_main",
  "bank_savings",
  "cashless",
  "other",
] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export interface Account extends SyncMeta {
  name: string;
  kind: AccountKind;
  /** openingDate 時点（その日の記録より前）の残高 */
  openingBalance: number;
  /** この日以降の取引だけが残高に反映される */
  openingDate: ISODate;
  /** 「貯金」として数える口座か */
  isSavings: boolean;
  archived: boolean;
  sortOrder: number;
}

// ---- 取引 ----

/**
 * income: 収入 / expense: 支出 / transfer: 口座間移動（収支に計上しない）
 * adjustment: 残高調整（収支に計上しない。実残高とのずれを合わせる）
 */
export type TransactionType = "income" | "expense" | "transfer" | "adjustment";

/**
 * planned: 固定費から自動登録された予定支出（実績・残高には含めない）
 * confirmed: 確定した取引
 * 予定支出を確定するときは同じレコードを confirmed に更新するため、二重計上されない。
 */
export type TransactionStatus = "planned" | "confirmed";

export interface Transaction extends SyncMeta {
  type: TransactionType;
  status: TransactionStatus;
  date: ISODate;
  /** income/expense/transfer は正の整数。adjustment は符号付き */
  amount: number;
  /** 収入: 受取口座 / 支出: 支払口座 / 振替: 移動元 */
  accountId: string;
  /** 振替: 移動先 */
  toAccountId: string | null;
  // 収入
  incomeSource: IncomeSource | null;
  incomeKind: IncomeKind | null;
  /** 勤務時間（任意） */
  hours: number | null;
  /** 源泉徴収などで差し引かれた額（任意）。額面 = amount + withheld */
  withheld: number | null;
  // 支出
  category: ExpenseCategory | null;
  /** この収入源の必要経費として扱う（例: Uber Eats のガソリン代） */
  businessSource: IncomeSource | null;
  // 固定費
  fixedCostId: string | null;
  period: MonthKey | null;
  memo: string;
}

// ---- 固定費 ----

export interface FixedCost extends SyncMeta {
  name: string;
  category: ExpenseCategory;
  amount: number;
  /** 支払日（月末を超える場合は月末に丸める） */
  dayOfMonth: number;
  accountId: string;
  startMonth: MonthKey;
  endMonth: MonthKey | null;
  active: boolean;
}

// ---- 目的別資金 ----

export const FUND_KEYS = [
  "wh_travel",
  "world_trip",
  "job_hunting",
  "emergency",
  "free",
] as const;
export type FundKey = (typeof FUND_KEYS)[number];

export interface Fund extends SyncMeta {
  key: FundKey | "custom";
  name: string;
  /** 目標額（0 なら目標なし） */
  target: number;
  /** この目的に割り当てた額。合計は貯金額を超えられない（重複計上を防ぐ） */
  allocated: number;
  sortOrder: number;
}

// ---- 年間収入基準 ----

/**
 * salary: 給与収入（額面）のみ
 * salary_plus_contract_income: 給与収入 + 業務委託の所得（売上 − 必要経費）
 * salary_plus_contract_revenue: 給与収入 + 業務委託の売上（経費差引前）
 */
export type ThresholdBasis =
  | "salary"
  | "salary_plus_contract_income"
  | "salary_plus_contract_revenue";

export interface IncomeThreshold {
  id: string;
  name: string;
  amount: number;
  basis: ThresholdBasis;
  note: string;
}

/** アプリで記録していない期間の収入（年ごとの手入力） */
export interface AnnualIncomeAdjustment {
  salary: number;
  contractRevenue: number;
  contractExpenses: number;
}

// ---- 日次予算（食費・交際費） ----

export const DAILY_BUDGET_KEYS = ["food", "social"] as const;
export type DailyBudgetKey = (typeof DAILY_BUDGET_KEYS)[number];

/**
 * 1日ごとに予算を付与し、使わなかった分（使いすぎた分）を翌日に繰り越す予算。
 * 毎月1日に繰越を0に戻す。
 */
export interface DailyBudgetConfig {
  /** 1日あたりの基本予算。0 なら月間予算をその月の日数で割る */
  dailyAmount: number;
  /** 月間予算。1日ごとの予算の合計はこの額を超えない */
  monthlyAmount: number;
  /** この予算で管理する支出カテゴリー（ほかの日次予算と重複しない） */
  categories: ExpenseCategory[];
}

// ---- シミュレーション ----

export type ScenarioKey = "optimistic" | "standard" | "pessimistic";

/** シナリオごとに変えられる不確実な値 */
export interface ScenarioVars {
  /** 日本での毎月のアルバイト収入（円） */
  jpWorkIncome: number;
  /** 海外での時給（現地通貨） */
  abroadHourlyWage: number;
  /** 海外での週の勤務時間 */
  abroadWeeklyHours: number;
  /** 海外で仕事が見つからない期間（か月） */
  abroadJoblessMonths: number;
  /** 海外での月の生活費（現地通貨） */
  abroadLivingCost: number;
  /** 渡航前の臨時出費（合計・円） */
  extraExpenses: number;
}

export interface SimulationParams {
  /** null なら実データ（総資産）を使う */
  currentSavingsOverride: number | null;
  /** 日本での月の生活費（円） */
  jpLivingCost: number;
  /** 日本での毎月の仕送り（円） */
  jpAllowance: number;
  /** 税金・社会保険料（月額・円）。全期間に適用 */
  monthlyTaxes: number;
  /** 渡航費（円） */
  flightCost: number;
  /** ビザ申請費（円） */
  visaCost: number;
  /** 海外保険費（合計・円） */
  insuranceCost: number;
  /** 世界旅行費用（合計・円） */
  worldTripCost: number;
  /** 海外滞在期間（か月） */
  abroadMonths: number;
  /** そのうち世界旅行の期間（か月・滞在の最後） */
  travelMonths: number;
  /** 現地通貨コード（表示用） */
  currency: string;
  /** 1 現地通貨 = 何円か */
  fxRate: number;
  /** 海外収入にかかる税率（%） */
  abroadTaxRate: number;
  /** 滞在中の仕送り（月額・円） */
  abroadAllowance: number;
  scenarios: Record<ScenarioKey, ScenarioVars>;
}

// ---- 設定 ----

export type ThemePreference = "system" | "light" | "dark";

export interface SavingsGoal {
  amount: number;
  startMonth: MonthKey;
  endMonth: MonthKey;
}

export interface Settings extends SyncMeta {
  id: "settings";
  setupCompleted: boolean;
  /** 記録を始めた日 */
  setupDate: ISODate | null;
  departureDate: ISODate;
  /** 年間（期間）の追加貯金目標 */
  goal: SavingsGoal;
  /** 月ごとの貯金目標を固定したい月（それ以外の月で残りを均等に割る） */
  monthlyTargetOverrides: Record<MonthKey, number>;
  /** 帰国後の就活資金 */
  postReturnFund: number;
  /** 渡航前の総貯金目標（未設定は null） */
  preDepartureTotalGoal: number | null;
  /** 毎月の仕送り（見込み） */
  monthlyAllowance: number;
  /** 月の生活予算 */
  livingBudget: number;
  /** カテゴリーごとの予算（未設定・0 のカテゴリーは「その他の自由枠」から使う）。日次予算のカテゴリーは除く */
  categoryBudgets: Partial<Record<ExpenseCategory, number>>;
  /** 食費・交際費の日次予算（繰り越しあり） */
  dailyBudgets: Record<DailyBudgetKey, DailyBudgetConfig>;
  /** 生活予算の対象外とするカテゴリー（貯金から支払う想定のもの） */
  excludedFromLivingBudget: ExpenseCategory[];
  incomeThresholds: IncomeThreshold[];
  annualIncomeAdjustments: Record<string, AnnualIncomeAdjustment>;
  simulation: SimulationParams;
  theme: ThemePreference;
  lastBackupAt: Timestamp | null;
  backupReminderDays: number;
  /** 収入源ごとの既定の受取口座 */
  defaultIncomeAccount: Partial<Record<IncomeSource, string>>;
  defaultExpenseAccountId: string | null;
}

/** アプリ全体のデータ（計算関数への入力） */
export interface AppData {
  settings: Settings;
  accounts: Account[];
  transactions: Transaction[];
  fixedCosts: FixedCost[];
  funds: Fund[];
}
