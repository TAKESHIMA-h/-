"use client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { makeMonth, monthNumber, yearOf } from "@/lib/calc/dates";

export function MonthPicker({
  value,
  onChange,
  fromYear,
  toYear,
  id,
}: {
  value: string;
  onChange: (m: string) => void;
  fromYear: number;
  toYear: number;
  id?: string;
}) {
  const y = yearOf(value);
  const m = monthNumber(value);
  const years = Array.from({ length: toYear - fromYear + 1 }, (_, i) => fromYear + i);
  return (
    <div className="flex gap-2">
      <Select value={String(y)} onValueChange={(v) => onChange(makeMonth(Number(v), m))}>
        <SelectTrigger id={id} className="w-28" aria-label="年">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {years.map((yy) => (
            <SelectItem key={yy} value={String(yy)}>
              {yy}年
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={String(m)} onValueChange={(v) => onChange(makeMonth(y, Number(v)))}>
        <SelectTrigger className="w-24" aria-label="月">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => (
            <SelectItem key={mm} value={String(mm)}>
              {mm}月
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
