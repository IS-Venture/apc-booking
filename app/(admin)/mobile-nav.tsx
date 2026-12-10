"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavLink } from "./nav-link";
import { StaffLangSwitch, useTr } from "@/components/staff-lang";

type Item = { href: string; label: string; count?: number };

/** Phones and tablets: a top bar with the current section and a menu button that opens the full navigation as a drawer. */
export function MobileNav({ items, name, role, signOut }: { items: Item[]; name: string; role: string; signOut: () => Promise<void> }) {
  const { tr } = useTr();
  const path = usePathname();
  // remembers the page the menu was opened on, so it closes by itself after navigating
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const setOpen = (v: boolean) => setOpenOn(v ? path : null);
  const hrefs = items.map((i) => i.href);
  const current = items.filter((i) => path === i.href || path.startsWith(i.href + "/")).sort((a, b) => b.href.length - a.href.length)[0];
  const pending = items.reduce((n, i) => n + (i.count ?? 0), 0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenOn(null);
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open]);

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-paper/95 px-2 backdrop-blur lg:hidden">
        <button type="button" onClick={() => setOpen(true)} aria-label={tr("Menú")} aria-expanded={open} className="relative inline-flex size-11 items-center justify-center rounded-md hover:bg-sand">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M3 5.5h14M3 10h14M3 14.5h14" /></svg>
          {pending > 0 && <span className="absolute top-2 right-2 size-2 rounded-full bg-accent" />}
        </button>
        <Link href="/" className="serif text-xl leading-none">APC Studio</Link>
        {current && <span className="ml-auto truncate pr-2 text-sm text-muted">{tr(current.label)}</span>}
      </header>
      <div className={`fixed inset-0 z-40 lg:hidden ${open ? "" : "pointer-events-none"}`} inert={!open}>
        <div onClick={() => setOpen(false)} className={`absolute inset-0 bg-ink/40 transition-opacity ${open ? "opacity-100" : "opacity-0"}`} />
        <nav
          aria-label={tr("Menú")}
          className={`absolute inset-y-0 left-0 flex w-[min(82vw,300px)] flex-col bg-paper px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl transition-transform ${open ? "translate-x-0" : "-translate-x-full"}`}
        >
          <div className="mb-3 flex items-center justify-between px-1">
            <span className="serif text-2xl">APC Studio</span>
            <button type="button" onClick={() => setOpen(false)} aria-label={tr("Cerrar")} className="inline-flex size-10 items-center justify-center rounded-md hover:bg-sand">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M5 5l10 10M15 5L5 15" /></svg>
            </button>
          </div>
          <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
            {items.map((i) => (
              <NavLink key={i.href} href={i.href} count={i.count} siblings={hrefs} onNavigate={() => setOpen(false)}>{tr(i.label)}</NavLink>
            ))}
          </div>
          <div className="mt-3 flex items-end justify-between gap-2 border-t border-line px-1 pt-3 text-xs text-muted">
            <div className="min-w-0">
              <div className="truncate font-medium text-ink">{name}</div>
              <div>{tr(role)}</div>
              <form action={signOut}><button className="link mt-2 py-1 text-sm">{tr("Salir")}</button></form>
            </div>
            <StaffLangSwitch />
          </div>
        </nav>
      </div>
    </>
  );
}
