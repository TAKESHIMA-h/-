/**
 * 銀行の入出金明細 CSV（ゆうちょ銀行など）の読み込み。
 * すべてブラウザの中で処理し、ファイルの内容を外部に送信しない。
 *
 * - 文字コードは UTF-8 を試し、読めなければ Shift_JIS として読む（ゆうちょダイレクトの CSV は Shift_JIS）。
 * - 見出し行を「取引日」「受入金額」「払出金額」「詳細」「現在高」などの言葉で探す。見つからなければ列を手で選ぶ。
 * - 日付は 20261201・2026/12/01・2026年12月1日・R8.12.1（令和）などに対応する。
 */
import type { Account, ExpenseCategory, ImportMemoryEntry, IncomeSource, ISODate, Settings, Transaction } from "../types";
import { addDays, isValidISODate, makeMonth } from "../calc/dates";
import { plannedCandidates } from "../calc/match";

// ---------------------------------------------------------------- 文字コード・CSV

export function decodeCsvBytes(buf: ArrayBuffer | Uint8Array): { text: string; encoding: "utf-8" | "shift_jis" } {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: text.replace(/^﻿/, ""), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("shift_jis").decode(bytes), encoding: "shift_jis" };
  }
}

/** CSV を行・列に分ける（ダブルクォート・改行入りの値に対応） */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").trim();

// ---------------------------------------------------------------- 列の判定

export interface ColumnMap {
  date: number;
  /** 入金（受入）額の列 */
  deposit: number | null;
  /** 出金（払出）額の列 */
  withdrawal: number | null;
  /** 入出金を符号付きで1列に持つ場合 */
  amount: number | null;
  /** 摘要・詳細（複数列ならつなげる） */
  description: number[];
  balance: number | null;
}

const KEYWORDS: Record<"date" | "deposit" | "withdrawal" | "amount" | "description" | "balance", string[]> = {
  date: ["取引日", "取扱日", "年月日", "日付", "利用日", "date"],
  deposit: ["受入金額", "預入金額", "入金額", "お預入", "預入", "受入", "入金"],
  withdrawal: ["払出金額", "支払金額", "出金額", "お引出", "引出", "払出", "支払", "出金"],
  amount: ["取引金額", "金額", "amount"],
  description: ["詳細", "摘要", "お取引内容", "取引内容", "内容", "取引先", "備考", "メモ"],
  balance: ["現在(貸付)高", "現在高", "差引残高", "残高", "balance"],
};

/** 見出しとして使わない列（明細 ID など） */
const IGNORE = /ID$|番号|^No\.?$/;

export function detectColumns(header: string[]): ColumnMap | null {
  const h = header.map(norm);
  const used = new Set<number>();
  const find = (keys: string[]) => {
    for (const k of keys) {
      const i = h.findIndex((x, idx) => !used.has(idx) && !IGNORE.test(x) && x.toLowerCase().includes(k.toLowerCase()));
      if (i >= 0) {
        used.add(i);
        return i;
      }
    }
    return null;
  };
  const date = find(KEYWORDS.date);
  if (date === null) return null;
  const balance = find(KEYWORDS.balance);
  const deposit = find(KEYWORDS.deposit);
  const withdrawal = find(KEYWORDS.withdrawal);
  const amount = deposit === null && withdrawal === null ? find(KEYWORDS.amount) : null;
  if (deposit === null && withdrawal === null && amount === null) return null;
  const description: number[] = [];
  for (const k of KEYWORDS.description) {
    h.forEach((x, idx) => {
      if (!used.has(idx) && !IGNORE.test(x) && x.includes(k)) {
        used.add(idx);
        description.push(idx);
      }
    });
  }
  return { date, deposit, withdrawal, amount, description: description.sort((a, b) => a - b), balance };
}

/** 先頭20行から見出し行を探す */
export function findHeader(rows: string[][]): { headerRow: number; map: ColumnMap } | null {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const map = detectColumns(rows[i]);
    if (map) return { headerRow: i, map };
  }
  return null;
}

// ---------------------------------------------------------------- 値の読み取り

/** 日付を読む（読めなければ null） */
export function parseDate(raw: string): ISODate | null {
  const s = norm(raw).replace(/\(.\)$/, "");
  let m = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{4})[/.\-年](\d{1,2})[/.\-月](\d{1,2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  // 和暦（令和・平成）
  m = s.match(/^(R|令和|H|平成)(\d{1,2}|元)[/.\-年](\d{1,2})[/.\-月](\d{1,2})/i);
  if (m) {
    const n = m[2] === "元" ? 1 : +m[2];
    const base = /^(R|令和)$/i.test(m[1]) ? 2018 : 1988;
    return valid(base + n, +m[3], +m[4]);
  }
  // 和暦の数字だけ（令和）例: 081201 → R08.12.01
  m = s.match(/^(\d{2})(\d{2})(\d{2})$/);
  if (m) return valid(2018 + +m[1], +m[2], +m[3]);
  return null;
}

function valid(y: number, mo: number, d: number): ISODate | null {
  if (mo < 1 || mo > 12) return null;
  const iso = `${makeMonth(y, mo)}-${String(d).padStart(2, "0")}`;
  return isValidISODate(iso) ? iso : null;
}

/** 金額を読む（空欄は 0、読めなければ null）。△・▲・括弧・マイナスは負の数 */
export function parseAmount(raw: string): number | null {
  let s = norm(raw).replace(/[,円¥\\]/g, "");
  if (s === "" || s === "-") return 0;
  let neg = false;
  if (/^[△▲-]/.test(s)) {
    neg = true;
    s = s.slice(1);
  } else if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s));
  return neg ? -n : n;
}

// ---------------------------------------------------------------- 明細

export interface Statement {
  /** CSV の行番号（1始まり） */
  line: number;
  date: ISODate;
  /** 入金は正、出金は負 */
  amount: number;
  description: string;
  balance: number | null;
}

export interface ParseResult {
  statements: Statement[];
  /** 読めなかった行 */
  skipped: { line: number; reason: string }[];
}

export function readStatements(rows: string[][], headerRow: number, map: ColumnMap): ParseResult {
  const statements: Statement[] = [];
  const skipped: ParseResult["skipped"] = [];
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const date = parseDate(r[map.date] ?? "");
    if (!date) {
      skipped.push({ line, reason: "日付が読めません" });
      continue;
    }
    let amount: number | null;
    if (map.amount !== null) amount = parseAmount(r[map.amount] ?? "");
    else {
      const dep = map.deposit !== null ? parseAmount(r[map.deposit] ?? "") : 0;
      const wd = map.withdrawal !== null ? parseAmount(r[map.withdrawal] ?? "") : 0;
      amount = dep === null || wd === null ? null : Math.abs(dep) - Math.abs(wd);
    }
    if (amount === null) {
      skipped.push({ line, reason: "金額が読めません" });
      continue;
    }
    if (amount === 0) {
      skipped.push({ line, reason: "金額が0円です" });
      continue;
    }
    const description = map.description.map((c) => (r[c] ?? "").normalize("NFKC").trim()).filter(Boolean).join(" ");
    const balance = map.balance !== null ? parseAmount(r[map.balance] ?? "") : null;
    statements.push({ line, date, amount, description, balance: balance === 0 && !(r[map.balance!] ?? "").trim() ? null : balance });
  }
  return { statements, skipped };
}

/** 同じ明細を二度取り込まないための識別キー（同じ内容の明細が同じファイルに複数あれば連番をつける） */
export function statementKeys(accountId: string, statements: Statement[]): string[] {
  const seen = new Map<string, number>();
  return statements.map((s) => {
    const base = ["bank", accountId, s.date, s.amount, memoryKey(s.description), s.balance ?? ""].join("|");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

// ---------------------------------------------------------------- 分類

/** 学習用のキー（数字や空白の違いを無視した摘要） */
export function memoryKey(description: string): string {
  return description.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").replace(/\d+/g, "#").trim();
}

export interface Classification {
  type: "income" | "expense" | "transfer";
  category: ExpenseCategory | null;
  incomeSource: IncomeSource | null;
  /** どう決めたか */
  by: "memory" | "keyword" | "planned" | "default";
}

// 摘要は NFKC で半角カナを全角にしてから比べる（ｶｰﾄﾞ → カード、ﾃﾞﾝｷ → デンキ）
const EXPENSE_RULES: [RegExp, ExpenseCategory][] = [
  [/家賃|ヤチン|賃料|管理費/, "rent"],
  [/電気|デンキ|電力|デンリヨク|デンリョク|でんき/, "electricity"],
  [/水道|スイドウ/, "water"],
  [/ガス|(^|[^a-z])gas([^a-z]|$)/i, "gas"],
  [/ドコモ|docomo|ahamo|kddi|(^|\s)au(\s|$)|ソフトバンク|softbank|楽天モバイル|ラクテンモバイル|povo|linemo|(^|[^a-z])ntt|エヌテイテイ|通信|ツウシン/i, "telecom"],
  [/netflix|ネツトフリツクス|ネットフリックス|spotify|スポテイフアイ|スポティファイ|youtube|apple|アツプル|アップル|google|グ-グル|グーグル|amazon ?prime|アマゾンプライム|disney|hulu|u-next/i, "subscription"],
  [/(^|[^a-z])jr([^a-z]|$)|ジエイア-ル|ジェイアール|suica|スイカ|pasmo|パスモ|鉄道|テツドウ|交通/i, "transport"],
  [/eneos|エネオス|出光|イデミツ|コスモ石油|コスモセキユ|ガソリン|shell|シエル/i, "fuel"],
];

const INCOME_RULES: [RegExp, IncomeSource][] = [
  [/ララコ[ーｰ-]プ|ららこーぷ/i, "lalacoop"],
  [/uber|ウ[ーｰ-]バ[ーｰ-]/i, "uber_eats"],
  [/漁港|ギヨコウ|ギョコウ|漁協|ギヨキヨウ|ギョキョウ/, "fishing_port"],
  [/仕送|シオクリ/, "allowance"],
];

/** ATM・キャッシュカードでの引き出し（現金への移動） */
const CASH_WITHDRAWAL = /atm|引出|ヒキダシ|^カ[ーｰ-]ド(\s|$)/i;

export function classify(
  s: Pick<Statement, "amount" | "description" | "date">,
  memory: Record<string, ImportMemoryEntry>,
  txs: Transaction[],
): Classification {
  const learned = memory[memoryKey(s.description)];
  if (learned && (learned.type === "income") === s.amount > 0) return { ...learned, by: "memory" };
  const desc = s.description.normalize("NFKC");
  if (s.amount < 0) {
    if (CASH_WITHDRAWAL.test(desc)) return { type: "transfer", category: null, incomeSource: null, by: "keyword" };
    for (const [re, cat] of EXPENSE_RULES) if (re.test(desc)) return { type: "expense", category: cat, incomeSource: null, by: "keyword" };
    // 同じ金額の予定支出（家賃など）が近くにあれば、そのカテゴリー
    const p = plannedCandidates(txs, { type: "expense", date: s.date, amount: -s.amount }, { anyCategory: true }).find((t) => t.amount === -s.amount);
    if (p) return { type: "expense", category: p.category ?? "other", incomeSource: null, by: "planned" };
    return { type: "expense", category: "other", incomeSource: null, by: "default" };
  }
  for (const [re, src] of INCOME_RULES) if (re.test(desc)) return { type: "income", category: null, incomeSource: src, by: "keyword" };
  const p = plannedCandidates(txs, { type: "income", date: s.date, amount: s.amount }, { anyCategory: true }).find((t) => t.amount === s.amount);
  if (p) return { type: "income", category: null, incomeSource: p.incomeSource ?? "other", by: "planned" };
  if (/給与|給料|キユウヨ|キュウヨ|賞与/.test(desc)) return { type: "income", category: null, incomeSource: "other_job", by: "keyword" };
  return { type: "income", category: null, incomeSource: "other", by: "default" };
}

// ---------------------------------------------------------------- 取り込みの計画

export type ImportAction =
  /** 新しい記録として登録 */
  | { kind: "new" }
  /** 予定を CSV の金額・日付で確定 */
  | { kind: "confirm"; plannedId: string }
  /** 同じ内容の記録がすでにある（その記録に識別キーをつけるだけ） */
  | { kind: "link"; txId: string }
  /** 取り込み済み */
  | { kind: "duplicate" };

export interface ImportRow {
  statement: Statement;
  key: string;
  classification: Classification;
  action: ImportAction;
  include: boolean;
}

/**
 * 明細ごとに、どう取り込むかを決める。
 * 1. 取り込み済み（同じ識別キー）→ 取り込まない
 * 2. 同じ種類・カテゴリーの予定が近くにある → 予定を確定（二重計上しない）
 * 3. 同じ口座・同じ金額の記録が近くにある（手入力・自動確定）→ その記録とみなす
 * 4. それ以外 → 新規登録
 */
export function planImport(
  statements: Statement[],
  accountId: string,
  data: { transactions: Transaction[]; settings: Pick<Settings, "importMemory"> },
): ImportRow[] {
  const keys = statementKeys(accountId, statements);
  const imported = new Set(data.transactions.filter((t) => t.importKey).map((t) => t.importKey!));
  const usedPlanned = new Set<string>();
  const usedTx = new Set<string>();
  return statements.map((s, i) => {
    const key = keys[i];
    const classification = classify(s, data.settings.importMemory ?? {}, data.transactions);
    if (imported.has(key)) return { statement: s, key, classification, action: { kind: "duplicate" }, include: false };
    return { statement: s, key, classification, ...decideAction(s, classification, accountId, data.transactions, usedPlanned, usedTx) };
  });
}

/** 分類を変えたときなどに、取り込み方を決め直す */
export function decideAction(
  s: Statement,
  c: Classification,
  accountId: string,
  txs: Transaction[],
  usedPlanned = new Set<string>(),
  usedTx = new Set<string>(),
): { action: ImportAction; include: boolean } {
  const amount = Math.abs(s.amount);
  if (c.type !== "transfer") {
    // サブスクは毎回同じ金額なので、金額が違えば別のサービスとみなす（値上げなどは「予定と実績の照合」でまとめる）
    const planned = plannedCandidates(txs, { type: c.type, date: s.date, category: c.category, incomeSource: c.incomeSource, amount }).filter(
      (p) => !usedPlanned.has(p.id) && (!p.subscriptionId || p.amount === amount),
    );
    // 同じ金額の予定があれば、日付が少し遠くてもそちらを優先
    const pick = planned.find((p) => p.amount === amount) ?? planned[0];
    if (pick) {
      usedPlanned.add(pick.id);
      return { action: { kind: "confirm", plannedId: pick.id }, include: true };
    }
  }
  const type = c.type === "transfer" ? "transfer" : c.type;
  const existing = txs.find(
    (t) =>
      !usedTx.has(t.id) &&
      t.deletedAt === null &&
      t.status === "confirmed" &&
      !t.importKey &&
      t.type === type &&
      t.amount === amount &&
      t.accountId === accountId &&
      t.date >= addDays(s.date, -3) &&
      t.date <= addDays(s.date, 3),
  );
  if (existing) {
    usedTx.add(existing.id);
    return { action: { kind: "link", txId: existing.id }, include: true };
  }
  return { action: { kind: "new" }, include: true };
}

/** 現金の口座（ATM で引き出したお金の移動先） */
export function cashAccountOf(accounts: Account[]): Account | null {
  return accounts.find((a) => a.deletedAt === null && !a.archived && a.kind === "cash") ?? null;
}

/** CSV の最後の残高（日付がいちばん新しい明細の残高） */
export function lastBalance(statements: Statement[]): { date: ISODate; balance: number } | null {
  let best: Statement | null = null;
  for (const s of statements) if (s.balance !== null && (!best || s.date >= best.date)) best = s;
  return best ? { date: best.date, balance: best.balance! } : null;
}
