"use client";
import { useEffect, useRef } from "react";
import { fmt, type PublicDict } from "@/messages/public";

/**
 * Header of one step of a public form: back button, "Step n of N", a progress bar and the step's
 * title. The title takes focus when the step opens, so screen readers announce it and the page
 * scrolls back up to it on phones.
 */
export function StepHeader({ step, total, title, onBack, t, focus, children }: {
  step: number; total: number; title: string; onBack?: () => void; t: PublicDict["common"];
  /** false for the step the page opens on: the page should load at the top, not jump to the form */
  focus: boolean; children?: React.ReactNode;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focus) return;
    const h = ref.current;
    if (!h) return;
    h.focus({ preventScroll: true });
    const top = h.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.4) h.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [step, focus]);
  return (
    <div className="mb-4">
      <div className="mb-3 flex min-h-9 items-center justify-between gap-3 text-sm">
        {onBack
          ? <button type="button" onClick={onBack} className="-ml-2 inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-muted hover:bg-sand hover:text-ink">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M10 3.5 5.5 8l4.5 4.5" /></svg>
              {t.back}
            </button>
          : <span />}
        <span className="text-muted tabular-nums">{fmt(t.stepOf, { n: step + 1, total })}</span>
      </div>
      <div className="mb-4 flex gap-1" aria-hidden>
        {Array.from({ length: total }, (_, i) => <span key={i} className={`h-1 flex-1 rounded-full transition-colors ${i <= step ? "bg-ink" : "bg-line"}`} />)}
      </div>
      <h2 ref={ref} tabIndex={-1} className="scroll-mt-4 text-2xl outline-none">{title}</h2>
      {children}
    </div>
  );
}

/** What the client chose in earlier steps, each with a link back to change it. */
export function StepSummary({ items, t }: { items: { label: string; value: React.ReactNode; onChange: () => void }[]; t: PublicDict["common"] }) {
  if (!items.length) return null;
  return (
    <dl className="mb-4 divide-y divide-line rounded-md border border-line bg-paper/60 text-sm">
      {items.map((i) => (
        <div key={i.label} className="flex items-center gap-3 px-3 py-2">
          <dt className="w-20 shrink-0 text-xs text-muted">{i.label}</dt>
          <dd className="min-w-0 flex-1">{i.value}</dd>
          <button type="button" onClick={i.onChange} className="link shrink-0 text-xs">{t.change}</button>
        </div>
      ))}
    </dl>
  );
}

/** Shows the browser's own message on the first invalid field inside `el`; true when all are valid. */
export function validateWithin(el: HTMLElement | null) {
  if (!el) return true;
  for (const f of el.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea")) {
    if (!f.checkValidity()) { f.reportValidity(); return false; }
  }
  return true;
}
