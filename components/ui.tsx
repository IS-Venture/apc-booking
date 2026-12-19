import Link from "next/link";
import clsx from "clsx";
import { T } from "./staff-lang";
import { Icon, type IconName } from "./icons";

/** Plain strings passed to these components are staff texts: shown in the staff member's language. */
const tx = (n: React.ReactNode) => (typeof n === "string" ? <T>{n}</T> : n);

export { clsx };

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight text-balance sm:text-[2rem]">{tx(title)}</h1>
        {subtitle && <div className="mt-1 text-sm text-muted">{tx(subtitle)}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className, id }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={clsx("card", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-line px-4 py-2.5">
          <h2 className="font-sans text-sm font-semibold">{tx(title)}</h2>
          {actions}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

const TONES = {
  neutral: "border-line bg-sand/60 text-ink",
  ok: "border-ok/30 bg-ok/10 text-ok",
  warn: "border-warn/30 bg-warn/10 text-warn",
  bad: "border-bad/30 bg-bad/10 text-bad",
  accent: "border-accent/30 bg-accent/10 text-accent",
  info: "border-info/30 bg-info/10 text-info",
  novia: "border-novia/30 bg-novia/10 text-novia",
  dark: "border-ink bg-ink text-paper",
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: React.ReactNode; title?: string }) {
  return <span title={title} className={clsx("badge", TONES[tone])}>{tx(children)}</span>;
}

export function Field({ label, children, hint, className }: { label: string; children: React.ReactNode; hint?: React.ReactNode; className?: string }) {
  return (
    <label className={clsx("block", className)}>
      <span className="label">{tx(label)}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-muted">{tx(hint)}</span>}
    </label>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-md border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{tx(children)}</div>;
}

export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  const err = typeof sp.error === "string" ? sp.error : null;
  if (!ok && !err) return null;
  return (
    <div role={err ? "alert" : "status"} className={clsx("mb-4 rounded-md border px-3 py-2 text-sm", err ? "border-bad/30 bg-bad/10 text-bad" : "border-ok/30 bg-ok/10 text-ok")}>
      {tx(err ?? ok)}
    </div>
  );
}

/** Section tabs, drawn as a segmented control. */
export function Tabs({ items, active }: { items: { href: string; label: React.ReactNode; key: string }[]; active: string }) {
  return (
    <nav className="seg mb-4">
      {items.map((i) => (
        <Link key={i.key} href={i.href} aria-current={i.key === active ? "page" : undefined} className={i.key === active ? undefined : "text-muted hover:text-ink"}>
          {tx(i.label)}
        </Link>
      ))}
    </nav>
  );
}

const STAT_TONES = { bad: "bg-bad", ok: "bg-ok", warn: "bg-warn", info: "bg-info", novia: "bg-novia" } as const;

/** A number tile. `tone` colours the icon chip; red/green also colour the number, so problems stand out. */
export function Stat({ label, value, hint, tone, icon, href }: {
  label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: keyof typeof STAT_TONES; icon?: IconName; href?: string;
}) {
  const body = (
    <>
      <div className="flex items-center gap-2 text-xs font-medium text-muted">
        {icon && <span className={clsx("ico size-6", tone ? STAT_TONES[tone] : "bg-muted")}><Icon name={icon} size={13} stroke={2.4} /></span>}
        {tx(label)}
      </div>
      <div className={clsx("mt-1.5 text-[1.75rem] leading-none font-bold tracking-tight tabular-nums", tone === "bad" && "text-bad", tone === "ok" && "text-ok")}>{value}</div>
      {hint && <div className="mt-1 text-xs text-muted">{tx(hint)}</div>}
    </>
  );
  return href
    ? <Link href={href} className="card block px-4 py-3 transition-shadow hover:shadow-md">{body}</Link>
    : <div className="card px-4 py-3">{body}</div>;
}

export function Dl({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{tx(k)}</dt>
          <dd className="min-w-0 break-words">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
