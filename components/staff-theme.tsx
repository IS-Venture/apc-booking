"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { StaffTheme } from "@/db/schema";
import { T, useTr } from "@/components/staff-lang";
import { setStaffTheme } from "./staff-theme-actions";

const OPTIONS: { value: StaffTheme; label: string; icon: React.ReactNode }[] = [
  { value: "system", label: "Automático", icon: <path d="M3 5h14v9H3zM7 17h6" /> },
  { value: "light", label: "Claro", icon: <><circle cx="10" cy="10" r="3.2" /><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3" /></> },
  { value: "dark", label: "Oscuro", icon: <path d="M15.5 12.2A6.5 6.5 0 0 1 7.8 4.5a6.5 6.5 0 1 0 7.7 7.7z" /> },
];

/** Light, dark or the device's setting. Applies at once and is saved on the staff user. */
export function StaffThemeSwitch({ value }: { value: StaffTheme }) {
  const { tr } = useTr();
  const router = useRouter();
  const [current, setCurrent] = useState(value);
  const [pending, start] = useTransition();
  const pickTheme = (t: StaffTheme) => {
    if (t === current) return;
    setCurrent(t);
    // show it right away; the saved value comes back with the refresh
    document.querySelectorAll<HTMLElement>(".staff[data-theme]").forEach((el) => { el.dataset.theme = t; });
    start(async () => { await setStaffTheme(t); router.refresh(); });
  };
  return (
    <div role="group" aria-label={tr("Apariencia")} aria-busy={pending} className="seg">
      {OPTIONS.map((o) => (
        <button key={o.value} type="button" aria-pressed={current === o.value} onClick={() => pickTheme(o.value)} className="inline-flex items-center gap-1.5">
          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{o.icon}</svg>
          <T>{o.label}</T>
        </button>
      ))}
    </div>
  );
}
