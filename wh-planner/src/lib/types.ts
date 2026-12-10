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
  "lalacoop",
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
  "subscription",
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
 * planned: 固定収支・サブスク・カレンダーの予定から自動登録された予定（実績・残高には含めない）
 * confirmed: 確定した取引
 * 予定を確定するときは同じレコードを confirmed に更新するため、二重計上されない。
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
  // 固定収支
  fixedCostId: string | null;
  period: MonthKey | null;
  memo: string;
  // ---- 以下は v3 で追加（古い記録にはない＝null と同じ扱い） ----
  /** サブスクから作った予定・支払い */
  subscriptionId?: string | null;
  /** カレンダーの予定から作った予定・実績 */
  calendarRuleId?: string | null;
  /** まとめたカレンダーの予定（`カレンダーID::予定ID`） */
  calendarEventIds?: string[] | null;
  /** 予定として登録したときの金額（確定後も残し、予定と実績の差を出す） */
  plannedAmount?: number | null;
  /** 予定として登録したときの日付 */
  plannedDate?: ISODate | null;
  /** CSV から取り込んだ明細の識別キー（同じ明細を二重に取り込まない） */
  importKey?: string | null;
  /** 日次予算の振り分けをカテゴリーと別に決める（サブスクを交際費に含めるか等）。"none" は日次予算に含めない */
  dailyBudgetKey?: DailyBudgetKey | "none" | null;
  /** 自動で確定した（予定日が来たので予定額のまま確定） */
  autoConfirmed?: boolean;
  /** 予定をユーザーが手で直した（元の設定が変わっても上書きしない） */
  userEdited?: boolean;
  /** 自動確定しない（確定を取り消した予定など） */
  holdAutoConfirm?: boolean;
  /** 予定と照合して、この記録の内容を予定側に移した（この記録は削除済み） */
  mergedInto?: string | null;
}

// ---- 固定収支（毎月などくり返す収入・支出） ----

export const RECURRENCE_FREQUENCIES = ["daily", "weekly", "monthly", "bimonthly", "yearly", "custom"] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];
export type IntervalUnit = "day" | "week" | "month" | "year";

/**
 * 固定収支。テーブル名・型名は互換のため FixedCost のまま（v2 までは毎月の固定支出だけだった）。
 * v3 で収入・くり返し頻度・変動金額・自動確定を追加。古いデータは「毎月の支出」として扱う。
 */
export interface FixedCost extends SyncMeta {
  name: string;
  /** 支出のカテゴリー（収入のときは "other" のまま使わない） */
  category: ExpenseCategory;
  /** 予定額（変動金額のときは見込み額） */
  amount: number;
  /** 支払日・入金日（月単位のくり返し。月末を超える場合は月末に丸める） */
  dayOfMonth: number;
  /** 支払い方法・受取口座 */
  accountId: string;
  startMonth: MonthKey;
  endMonth: MonthKey | null;
  active: boolean;
  type?: "income" | "expense";
  incomeSource?: IncomeSource | null;
  incomeKind?: IncomeKind | null;
  frequency?: RecurrenceFrequency;
  /** custom のときの間隔（例: 3 と "week" で3週間ごと） */
  interval?: number;
  intervalUnit?: IntervalUnit;
  /** 開始日（週・日単位のくり返しの基準日。月単位は startMonth と dayOfMonth を使う） */
  startDate?: ISODate | null;
  /** 終了日（この日より後は作らない） */
  endDate?: ISODate | null;
  /** 金額が毎回変わる（電気代など）。予定額は見込みとして扱う */
  variable?: boolean;
  /** 予定日が来たら予定額のまま実績として確定する（固定金額向け） */
  autoConfirm?: boolean;
  /** 自動確定を有効にした日。これより前の予定は自動では確定しない（確認待ちに残す） */
  autoConfirmFrom?: ISODate | null;
  memo?: string;
}
export type RecurringItem = FixedCost;

// ---- サブスクリプション ----

export type SubscriptionBilling = "monthly" | "yearly";
/** social: 交際費・その他の日次予算に含める / fixed: 別の固定費として扱う */
export type SubscriptionBudgetMode = "social" | "fixed";

export interface Subscription extends SyncMeta {
  name: string;
  /** 1回の引き落とし額（年額契約なら年額） */
  price: number;
  billing: SubscriptionBilling;
  startDate: ISODate;
  /** 次回更新日（引き落とし日）。くり返しの基準 */
  nextRenewalDate: ISODate;
  accountId: string;
  status: "active" | "cancelled";
  /** 解約した日（この日以降の引き落とし予定は作らない） */
  cancelledAt: ISODate | null;
  category: ExpenseCategory;
  autoRenew: boolean;
  budgetMode: SubscriptionBudgetMode;
  /** 更新日が来たら料金どおり実績として確定する */
  autoConfirm: boolean;
  autoConfirmFrom?: ISODate | null;
  memo: string;
}

// ---- Googleカレンダー連携 ----

export interface CalendarInfo {
  id: string;
  summary: string;
  color: string | null;
  primary: boolean;
  /** 連携の対象にする */
  selected: boolean;
}

export interface GoogleCalendarSettings {
  /** Google Cloud で作った OAuth クライアント ID（ウェブアプリ） */
  clientId: string;
  /** 一度でも接続したか（接続解除で false） */
  connected: boolean;
  calendars: CalendarInfo[];
  lastSyncAt: Timestamp | null;
  lastError: string | null;
  /** アプリを開いている間の自動同期の間隔（分） */
  syncIntervalMinutes: number;
}

/** カレンダーから取り込んだ予定（読み取り専用のコピー） */
export interface CalendarEvent {
  /** `カレンダーID::予定ID` */
  id: string;
  calendarId: string;
  eventId: string;
  summary: string;
  /** 終日の予定は日付だけ */
  allDay: boolean;
  startDate: ISODate;
  /** 開始・終了時刻（ISO 8601。終日の予定は null） */
  start: string | null;
  end: string | null;
  /** 繰り返し予定の元の予定 ID */
  recurringEventId: string | null;
  updated: Timestamp;
  fetchedAt: Timestamp;
}

export type CalendarAmountMode = "fixed" | "hourly" | "manual";

export type PaydaySetting =
  | { mode: "same_day" }
  /** 締め日（0=月末）で区切り、monthOffset か月後の payDay 日に支払い */
  | { mode: "monthly"; closingDay: number; payDay: number; monthOffset: number }
  /** 勤務日の後の最初の指定曜日（0=日曜） */
  | { mode: "weekly"; weekday: number };

export interface CalendarRule extends SyncMeta {
  name: string;
  /** 対象のカレンダー（空なら連携中のすべて） */
  calendarIds: string[];
  pattern: string;
  match: "exact" | "partial";
  type: "income" | "expense";
  incomeSource: IncomeSource | null;
  incomeKind: IncomeKind | null;
  category: ExpenseCategory | null;
  amountMode: CalendarAmountMode;
  /** 1回あたりの金額（固定金額制） */
  fixedAmount: number;
  /** 時給（時給制） */
  hourlyRate: number;
  /** 無給の休憩（分） */
  unpaidBreakMinutes: number;
  /** 終日の予定を時給制で計算するときの勤務時間 */
  allDayHours: number;
  payday: PaydaySetting;
  accountId: string | null;
  enabled: boolean;
  /** 小さいほど優先（同じ予定に複数のルールが当たる場合、最優先の1つだけを使う） */
  priority: number;
  /** 予定日（支払日）が来たら予定額のまま実績として確定する */
  autoConfirm: boolean;
  autoConfirmFrom?: ISODate | null;
  memo: string;
}

/** 予定ごとの手動設定（金額の上書き・対象外） */
export interface CalendarOverride {
  /** CalendarEvent.id */
  id: string;
  amount: number | null;
  excluded: boolean;
  updatedAt: Timestamp;
}

// ---- CSV 取り込み ----

/** 取り込んだ明細の内容 → 種類・カテゴリーの対応（次回から自動で使う） */
export interface ImportMemoryEntry {
  type: "income" | "expense" | "transfer";
  category: ExpenseCategory | null;
  incomeSource: IncomeSource | null;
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
  /** 最低目標 */
  amount: number;
  /** 理想目標（未設定は null） */
  idealAmount?: number | null;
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
  // ---- v3 ----
  /** 収入源ごとの月間収入目標（Uber Eats は必要経費を引いた後の額）。仕送りは monthlyAllowance と同じ値 */
  incomePlan: Record<IncomeSource, number>;
  /** 予定（カレンダー・固定収支）がない月は収入目標の額で見込むか */
  incomePlanFallback: Record<IncomeSource, boolean>;
  google: GoogleCalendarSettings;
  importMemory: Record<string, ImportMemoryEntry>;
}

/** アプリ全体のデータ（計算関数への入力） */
export interface AppData {
  settings: Settings;
  accounts: Account[];
  transactions: Transaction[];
  fixedCosts: FixedCost[];
  funds: Fund[];
  subscriptions: Subscription[];
  calendarRules: CalendarRule[];
  calendarEvents: CalendarEvent[];
  calendarOverrides: CalendarOverride[];
}
