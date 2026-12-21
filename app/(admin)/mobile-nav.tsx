"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { NavLink, isActive } from "./nav-link";
import { StaffLangSwitch, useTr } from "@/components/staff-lang";
import { Icon, type IconName } from "@/components/icons";

type Item = { href: string; label: string; icon: IconName; count?: number; alert?: number };

/** The sections that get their own tab at the bottom of the screen on phones; the rest live under "Más". */
const TABS = ["/today", "/calendar", "/inbox", "/payments"];

/**
 * Phones and tablets: a slim top bar, a tab bar at the bottom for the four busiest sections,
 * and "Más", which opens the full navigation as a drawer.
 */
export function MobileNav({ items, name, role, signOut }: { items: Item[]; name: string; role: string; signOut: () => Promise<void> }) {
  const { tr } = useTr();
  const path = usePathname();
  // remembers the page the menu was opened on, so it closes by itself after navigating
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const setOpen = (v: boolean) => setOpenOn(v ? path : null);
  const hrefs = items.map((i) => i.href);
  const current = items.find((i) => isActive(path, i.href, hrefs));
  const tabs = TABS.map((h) => items.find((i) => i.href === h)).filter((i): i is Item => !!i);
  const rest = items.filter((i) => !tabs.includes(i));
  const restActive = !!current && rest.includes(current);
  const restAlert = rest.reduce((n, i) => n + (i.alert ?? 0), 0);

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
      <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line bg-paper/85 px-3 backdrop-blur-xl lg:hidden">
        <Link href="/" className="flex items-center gap-2 text-ink">
          <span aria-hidden className="inline-flex size-6 items-center justify-center rounded-md bg-[linear-gradient(160deg,#3a3a3c,#1d1d1f)] text-[8px] font-bold text-white">APC</span>
          <span className="text-[15px] font-bold tracking-tight">{current ? tr(current.label) : "APC Studio"}</span>
        </Link>
        <button type="button" data-search-open aria-label={tr("Buscar")} className="ml-auto inline-flex size-10 items-center justify-center rounded-full text-primary hover:bg-fill">
          <Icon name="search" size={19} />
        </button>
      </header>

      <nav aria-label={tr("Secciones")} className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-paper/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
        {tabs.map((i) => {
          const on = current === i;
          return (
            <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
              className={clsx("relative flex flex-1 flex-col items-center gap-0.5 pt-1.5 pb-1 text-[10px] font-medium", on ? "text-primary" : "text-muted")}>
              <Icon name={i.icon} size={23} stroke={on ? 2.2 : 1.8} />
              {tr(i.label)}
              {!!(i.alert || i.count) && (
                <span className={clsx("absolute top-0.5 left-1/2 ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums text-white", i.alert ? "bg-bad" : "bg-muted")}>
                  {i.alert || i.count}
                </span>
              )}
            </Link>
          );
        })}
        <button type="button" onClick={() => setOpen(true)} aria-expanded={open}
          className={clsx("relative flex flex-1 flex-col items-center gap-0.5 pt-1.5 pb-1 text-[10px] font-medium", restActive ? "text-primary" : "text-muted")}>
          <Icon name="more" size={23} stroke={1.8} />
          {tr("Más")}
          {restAlert > 0 && <span className="absolute top-1 left-1/2 ml-2 size-2 rounded-full bg-bad" />}
        </button>
      </nav>

      <div className={`fixed inset-0 z-40 lg:hidden ${open ? "" : "pointer-events-none"}`} inert={!open}>
        <div onClick={() => setOpen(false)} className={`absolute inset-0 bg-black/40 transition-opacity ${open ? "opacity-100" : "opacity-0"}`} />
        <nav
          aria-label={tr("Menú")}
          className={`absolute inset-x-0 bottom-0 flex max-h-[85vh] flex-col rounded-t-2xl bg-paper px-3 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl transition-transform ${open ? "translate-y-0" : "translate-y-full"}`}
        >
          <div aria-hidden className="mx-auto mb-2 h-1 w-9 rounded-full bg-line" />
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-lg font-bold tracking-tight">APC Studio</span>
            <button type="button" onClick={() => setOpen(false)} aria-label={tr("Cerrar")} className="inline-flex size-9 items-center justify-center rounded-full bg-fill text-muted">
              <Icon name="close" size={15} stroke={2.4} />
            </button>
          </div>
          <div className="card flex flex-col gap-0.5 overflow-y-auto p-1.5">
            {items.map((i) => (
              <NavLink key={i.href} href={i.href} icon={i.icon} count={i.count} alert={i.alert} siblings={hrefs} onNavigate={() => setOpen(false)}>{tr(i.label)}</NavLink>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 px-1 text-xs text-muted">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-ink">{name}</div>
              <div>{tr(role)}</div>
            </div>
            <StaffLangSwitch />
            <form action={signOut}><button className="py-1 text-sm text-accent">{tr("Salir")}</button></form>
          </div>
        </nav>
      </div>
    </>
  );
}
