import * as React from "react";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{title}</h1>
        <span className="bg-primary mt-2 block h-1 w-10" aria-hidden />
        {description && <p className="text-muted-foreground mt-2 text-sm">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mt-8 mb-3 flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-base font-bold">
        <span className="bg-primary h-4 w-1.5 shrink-0" aria-hidden />
        {children}
      </h2>
      {aside}
    </div>
  );
}
