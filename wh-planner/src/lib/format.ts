/** 金額・割合の表示 */

const yenFmt = new Intl.NumberFormat("ja-JP");

/** 12,345円（マイナスは −12,345円） */
export function yen(n: number): string {
  const r = Math.round(n);
  return r < 0 ? `−${yenFmt.format(-r)}円` : `${yenFmt.format(r)}円`;
}

/** 符号付き（+12,345円 / −12,345円） */
export function signedYen(n: number): string {
  const r = Math.round(n);
  if (r === 0) return "±0円";
  return `${r > 0 ? "+" : "−"}${yenFmt.format(Math.abs(r))}円`;
}

/** 12,345（単位なし） */
export function num(n: number): string {
  return yenFmt.format(Math.round(n));
}

/** 108万円 / 108.5万円（1万円未満は円表記） */
export function manYen(n: number): string {
  const r = Math.round(n);
  if (Math.abs(r) < 10000) return yen(r);
  const v = Math.round((r / 10000) * 10) / 10;
  return `${v.toLocaleString("ja-JP", { maximumFractionDigits: 1 })}万円`;
}

/** グラフの軸用（0 / 5万 / 10万 / 100万） */
export function axisYen(n: number): string {
  if (n === 0) return "0";
  if (Math.abs(n) >= 10000) {
    const v = n / 10000;
    return `${Number.isInteger(v) ? v : v.toFixed(1)}万`;
  }
  return yenFmt.format(n);
}

export function pct(ratio: number, digits = 0): string {
  if (!Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(digits)}%`;
}

/** 入力文字列を円の整数に（全角数字・カンマ対応）。不正なら null */
export function parseYen(input: string): number | null {
  const normalized = input
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，、\s円]/g, "")
    .replace(/[ー−–]/g, "-");
  if (normalized === "" || normalized === "-") return null;
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  return Math.round(Number(normalized));
}
