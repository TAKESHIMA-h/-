"use client";

import * as React from "react";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ACCOUNT_KIND_LABELS } from "@/lib/constants";
import type { Account } from "@/lib/types";

/** 口座（支払い方法・受取口座）の選択 */
export function AccountSelect({
  accounts,
  value,
  onChange,
  id,
  placeholder = "選択",
}: {
  accounts: Account[];
  value: string;
  onChange: (id: string) => void;
  id?: string;
  placeholder?: string;
}) {
  const list = accounts.filter((a) => a.deletedAt === null && (!a.archived || a.id === value)).sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {list.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.name}
            <span className="text-muted-foreground ml-1 text-xs">（{ACCOUNT_KIND_LABELS[a.kind]}）</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 選択肢の行（スイッチ付き） */
export function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm">
      <span>
        {label}
        {hint && <span className="text-muted-foreground block text-xs leading-relaxed">{hint}</span>}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={typeof label === "string" ? label : undefined} />
    </label>
  );
}
