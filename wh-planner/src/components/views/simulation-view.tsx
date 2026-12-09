"use client";

import * as React from "react";
import { toast } from "sonner";
import { CheckCircle2, AlertTriangle, RotateCcw, Save } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Row } from "@/components/common/stat";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { ScenarioChart } from "@/components/charts/scenario-chart";
import { defaultSimulation, runScenario, WEEKS_PER_MONTH, type SimResult } from "@/lib/calc/simulation";
import { goalLength } from "@/lib/calc/goals";
import { formatDateJa, formatMonthJa, monthOf } from "@/lib/calc/dates";
import { SCENARIO_LABELS } from "@/lib/constants";
import type { ScenarioKey, ScenarioVars, SimulationParams } from "@/lib/types";
import { manYen, signedYen, yen } from "@/lib/format";
import { updateSettings } from "@/lib/db/repo";
import { cn } from "@/lib/utils";

const KEYS: ScenarioKey[] = ["optimistic", "standard", "pessimistic"];

/** 小数を含む数値の入力（時給・時間・為替など） */
function DecimalInput({
  value,
  onChange,
  suffix,
  id,
  min = 0,
}: {
  value: number;
  onChange: (v: number) => void;
  suffix?: string;
  id?: string;
  min?: number;
}) {
  const [text, setText] = React.useState(String(value));
  const last = React.useRef(value);
  React.useEffect(() => {
    if (value !== last.current) {
      setText(String(value));
      last.current = value;
    }
  }, [value]);
  return (
    <div className="relative">
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        className={cn("num", suffix && "pr-14")}
        value={text}
        onChange={(e) => {
          const raw = e.target.value.replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
          setText(raw);
          const n = Number(raw);
          if (raw.trim() !== "" && Number.isFinite(n) && n >= min) {
            last.current = n;
            onChange(n);
          }
        }}
        onBlur={() => setText(String(last.current))}
      />
      {suffix && <span className="text-muted-foreground pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm">{suffix}</span>}
    </div>
  );
}

function YenField({ label, id, value, onChange, hint }: { label: string; id: string; value: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <AmountInput id={id} value={value} onChange={(v) => onChange(v ?? 0)} />
    </Field>
  );
}

function ResultCard({ r }: { r: SimResult }) {
  return (
    <Card data-testid={`sim-${r.scenario}`} className="gap-3">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>{SCENARIO_LABELS[r.scenario]}</CardTitle>
          <span className={cn("flex items-center gap-1 text-xs font-medium", r.ok ? "text-positive" : "text-warning")}>
            {r.ok ? <CheckCircle2 className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
            {r.ok ? "就活資金を確保" : r.surplus < 0 ? "就活資金が不足" : "途中で資金不足"}
          </span>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-3">
          <div className="text-muted-foreground text-xs">帰国時（{formatMonthJa(r.returnMonth)}）の残高</div>
          <div className={cn("num text-2xl font-bold", r.atReturn < 0 && "text-warning")}>{yen(r.atReturn)}</div>
          <div className={cn("num text-sm", r.surplus < 0 ? "text-warning" : "text-muted-foreground")}>
            就活資金 {manYen(r.postReturnFund)} に対して {signedYen(r.surplus)}
          </div>
        </div>
        <div className="divide-y text-sm">
          <Row label="渡航直前の資金" value={yen(r.atDeparture)} />
          <Row label="渡航費・ビザ・保険の後" value={yen(r.afterDepartureCosts)} />
          <Row label="海外での月の手取り" value={yen(r.abroadMonthlyIncome)} hint="仕事が見つかってから" />
          <Row label="海外での月の生活費" value={yen(r.abroadMonthlyLiving)} />
          <Row label="世界旅行の直前" value={yen(r.beforeTravel)} />
          <Row label="最も少なくなる時期" value={`${formatMonthJa(r.minMonth)} ${yen(r.minBalance)}`} tone={r.minBalance < 0 ? "warning" : "default"} />
          <Row
            label="就活資金に必要な週の勤務時間"
            value={r.breakEvenWeeklyHours === null ? "—" : `${r.breakEvenWeeklyHours}時間`}
            hint="仕事がある月の平均"
          />
          <Row label="耐えられる無職期間" value={`${r.maxJoblessMonths}か月まで`} hint={`就労できる期間 ${r.workMonths}か月のうち`} />
        </div>
      </CardContent>
    </Card>
  );
}

export function SimulationView() {
  const ctx = useReadyData();
  const [draft, setDraft] = React.useState<SimulationParams | null>(null);
  if (!ctx) return null;
  const { data, snapshot: s, today } = ctx;
  const { settings } = data;
  const p = draft ?? settings.simulation;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(settings.simulation);
  const set = (patch: Partial<SimulationParams>) => setDraft({ ...p, ...patch });
  const setVar = (k: ScenarioKey, patch: Partial<ScenarioVars>) => setDraft({ ...p, scenarios: { ...p.scenarios, [k]: { ...p.scenarios[k], ...patch } } });

  const actualAssets = s.assets.total;
  const simCtx = {
    currentSavings: p.currentSavingsOverride ?? actualAssets,
    today,
    departureDate: settings.departureDate,
    postReturnFund: settings.postReturnFund,
  };
  const departed = today >= settings.departureDate;
  const results = KEYS.map((k) => runScenario(p, k, simCtx));
  const std = results[1];
  const stdVars = p.scenarios.standard;
  const noJob = runScenario({ ...p, scenarios: { ...p.scenarios, standard: { ...stdVars, abroadJoblessMonths: p.abroadMonths } } }, "standard", simCtx);
  const lowHours = runScenario({ ...p, scenarios: { ...p.scenarios, standard: { ...stdVars, abroadWeeklyHours: 15 } } }, "standard", simCtx);

  const save = async () => {
    await updateSettings({ simulation: p });
    setDraft(null);
    toast.success("シミュレーションの条件を保存しました");
  };
  const reset = () => {
    setDraft(
      defaultSimulation({
        monthlyAllowance: settings.monthlyAllowance,
        livingBudget: settings.livingBudget,
        monthlyWorkTarget: Math.round(settings.goal.amount / Math.max(1, goalLength(settings))),
      }),
    );
    toast("初期値に戻しました（保存するまで反映されません）");
  };

  return (
    <div>
      <PageHeader
        title="ワーホリ資金シミュレーション"
        description={`渡航日 ${formatDateJa(settings.departureDate, true)}・滞在 ${p.abroadMonths}か月（最後の${p.travelMonths}か月は世界旅行）`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={reset}>
              <RotateCcw /> 初期値
            </Button>
            <Button size="sm" onClick={save} disabled={!dirty}>
              <Save /> {dirty ? "条件を保存" : "保存済み"}
            </Button>
          </>
        }
      />

      {departed && (
        <p className="text-warning mb-4 flex items-center gap-1.5 text-sm" role="alert">
          <AlertTriangle className="size-4" aria-hidden /> 渡航日を過ぎています。目標ページで渡航日を更新してください。
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {results.map((r) => (
          <ResultCard key={r.scenario} r={r} />
        ))}
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>資金残高の推移</CardTitle>
          <CardDescription>今月から帰国まで。横線は帰国後の就活資金（{manYen(settings.postReturnFund)}）。</CardDescription>
        </CardHeader>
        <CardContent>
          <ScenarioChart results={results} postReturnFund={settings.postReturnFund} departureMonth={monthOf(settings.departureDate)} />
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>うまくいかなかった場合の確認（標準シナリオがベース）</CardTitle>
        </CardHeader>
        <CardContent className="divide-y text-sm">
          <Row
            label="現地で仕事が見つからなかった場合"
            value={`帰国時 ${yen(noJob.atReturn)}`}
            tone={noJob.surplus < 0 ? "warning" : "positive"}
            hint={noJob.surplus < 0 ? `就活資金まで ${yen(-noJob.surplus)} 不足` : `就活資金を確保できます（${signedYen(noJob.surplus)}）`}
          />
          <Row
            label="勤務時間が週15時間しかない場合"
            value={`帰国時 ${yen(lowHours.atReturn)}`}
            tone={lowHours.surplus < 0 ? "warning" : "positive"}
            hint={lowHours.surplus < 0 ? `就活資金まで ${yen(-lowHours.surplus)} 不足` : `就活資金を確保できます（${signedYen(lowHours.surplus)}）`}
          />
          <Row
            label="標準シナリオで就活資金を守れる無職期間"
            value={`${std.maxJoblessMonths}か月まで`}
            hint={std.breakEvenWeeklyHours !== null ? `仕事がある月は週${std.breakEvenWeeklyHours}時間以上の勤務が必要` : undefined}
          />
        </CardContent>
      </Card>

      <SectionTitle>共通の条件</SectionTitle>
      <Card>
        <CardContent className="space-y-6">
          <div>
            <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <span>
                <span className="block text-sm font-medium">現在の資金に実データを使う</span>
                <span className="text-muted-foreground block text-xs">現在の総資産 {yen(actualAssets)}（全口座の合計）</span>
              </span>
              <Switch
                checked={p.currentSavingsOverride === null}
                onCheckedChange={(on) => set({ currentSavingsOverride: on ? null : actualAssets })}
                aria-label="現在の資金に実データを使う"
              />
            </label>
            {p.currentSavingsOverride !== null && (
              <div className="mt-3 max-w-xs">
                <YenField label="現在の資金（仮の値）" id="sim-cur" value={p.currentSavingsOverride} onChange={(v) => set({ currentSavingsOverride: v })} />
              </div>
            )}
          </div>
          <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <legend className="mb-3 text-sm font-semibold">渡航までの日本での生活（毎月）</legend>
            <YenField label="生活費" id="sim-jp-living" value={p.jpLivingCost} onChange={(v) => set({ jpLivingCost: v })} />
            <YenField label="仕送り" id="sim-jp-allow" value={p.jpAllowance} onChange={(v) => set({ jpAllowance: v })} />
            <YenField label="税金・社会保険料" id="sim-tax" value={p.monthlyTaxes} onChange={(v) => set({ monthlyTaxes: v })} hint="滞在中も含めて毎月かかる額" />
          </fieldset>
          <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <legend className="mb-3 text-sm font-semibold">渡航・旅行の費用（合計）</legend>
            <YenField label="渡航費" id="sim-flight" value={p.flightCost} onChange={(v) => set({ flightCost: v })} />
            <YenField label="ビザ申請費" id="sim-visa" value={p.visaCost} onChange={(v) => set({ visaCost: v })} />
            <YenField label="海外保険費" id="sim-ins" value={p.insuranceCost} onChange={(v) => set({ insuranceCost: v })} />
            <YenField label="世界旅行費用" id="sim-trip" value={p.worldTripCost} onChange={(v) => set({ worldTripCost: v })} />
          </fieldset>
          <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <legend className="mb-3 text-sm font-semibold">海外での滞在</legend>
            <Field label="滞在期間" htmlFor="sim-months">
              <DecimalInput id="sim-months" value={p.abroadMonths} onChange={(v) => set({ abroadMonths: Math.round(v) })} suffix="か月" />
            </Field>
            <Field label="そのうち世界旅行" htmlFor="sim-travel">
              <DecimalInput id="sim-travel" value={p.travelMonths} onChange={(v) => set({ travelMonths: Math.round(v) })} suffix="か月" />
            </Field>
            <Field label="滞在中の仕送り（毎月）" htmlFor="sim-abroad-allow">
              <AmountInput id="sim-abroad-allow" value={p.abroadAllowance} onChange={(v) => set({ abroadAllowance: v ?? 0 })} />
            </Field>
            <Field label="現地通貨" htmlFor="sim-cur-code">
              <Input id="sim-cur-code" value={p.currency} maxLength={4} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} />
            </Field>
            <Field label={`為替レート（1 ${p.currency || "現地通貨"} あたり）`} htmlFor="sim-fx">
              <DecimalInput id="sim-fx" value={p.fxRate} onChange={(v) => set({ fxRate: v })} suffix="円" />
            </Field>
            <Field label="現地の収入にかかる税率" htmlFor="sim-abroad-tax">
              <DecimalInput id="sim-abroad-tax" value={p.abroadTaxRate} onChange={(v) => set({ abroadTaxRate: Math.min(100, v) })} suffix="%" />
            </Field>
          </fieldset>
        </CardContent>
      </Card>

      <SectionTitle>シナリオごとの条件</SectionTitle>
      <Card>
        <CardContent>
          <Tabs defaultValue="standard">
            <TabsList className="w-full sm:w-auto">
              {KEYS.map((k) => (
                <TabsTrigger key={k} value={k}>
                  {SCENARIO_LABELS[k]}
                </TabsTrigger>
              ))}
            </TabsList>
            {KEYS.map((k) => {
              const v = p.scenarios[k];
              const monthly = Math.round(v.abroadHourlyWage * v.abroadWeeklyHours * WEEKS_PER_MONTH * p.fxRate * (1 - p.abroadTaxRate / 100));
              return (
                <TabsContent key={k} value={k} className="grid gap-4 pt-2 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="日本での毎月のアルバイト収入" htmlFor={`sim-${k}-jp`} hint={s.pace.basis === "actual" ? `直近の実績：月平均 ${yen(s.pace.monthly)} の貯金` : undefined}>
                    <AmountInput id={`sim-${k}-jp`} value={v.jpWorkIncome} onChange={(x) => setVar(k, { jpWorkIncome: x ?? 0 })} />
                  </Field>
                  <Field label="渡航前の臨時出費（合計）" htmlFor={`sim-${k}-extra`}>
                    <AmountInput id={`sim-${k}-extra`} value={v.extraExpenses} onChange={(x) => setVar(k, { extraExpenses: x ?? 0 })} />
                  </Field>
                  <Field label={`現地の時給（${p.currency}）`} htmlFor={`sim-${k}-wage`}>
                    <DecimalInput id={`sim-${k}-wage`} value={v.abroadHourlyWage} onChange={(x) => setVar(k, { abroadHourlyWage: x })} suffix={p.currency} />
                  </Field>
                  <Field label="週の勤務時間" htmlFor={`sim-${k}-hours`} hint={`月の手取り 約${yen(monthly)}`}>
                    <DecimalInput id={`sim-${k}-hours`} value={v.abroadWeeklyHours} onChange={(x) => setVar(k, { abroadWeeklyHours: x })} suffix="時間" />
                  </Field>
                  <Field label="仕事が見つからない期間" htmlFor={`sim-${k}-jobless`}>
                    <DecimalInput id={`sim-${k}-jobless`} value={v.abroadJoblessMonths} onChange={(x) => setVar(k, { abroadJoblessMonths: x })} suffix="か月" />
                  </Field>
                  <Field label={`現地の月の生活費（${p.currency}）`} htmlFor={`sim-${k}-living`} hint={`約${yen(Math.round(v.abroadLivingCost * p.fxRate))}`}>
                    <DecimalInput id={`sim-${k}-living`} value={v.abroadLivingCost} onChange={(x) => setVar(k, { abroadLivingCost: x })} suffix={p.currency} />
                  </Field>
                </TabsContent>
              );
            })}
          </Tabs>
        </CardContent>
      </Card>

      <p className="text-muted-foreground mt-4 text-xs leading-relaxed">
        海外側の初期値は仮の値です。滞在する国・都市が決まったら、時給・生活費・税率・為替レートを調べて入力してください。日本での期間は今日から渡航日まで（約{std.jpMonths.toFixed(1)}か月）、毎月「アルバイト収入＋仕送り−生活費−税金」が貯まる前提で計算しています。
      </p>
    </div>
  );
}
