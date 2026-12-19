"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { useTr } from "@/components/staff-lang";
// remembered per browser, read by the layout so the page is drawn at the right width straight away
import { SIDEBAR_COOKIE } from "@/lib/sidebar-pref";

const Collapsed = createContext(false);
/** True inside a collapsed sidebar (icons only). */
export function useSidebarCollapsed() {
  return useContext(Collapsed);
}

/**
 * The desktop sidebar. It can shrink to icons only (button at the bottom, or ⌘\ / Ctrl+\) to give the page more room.
 * Children use `group-data-[collapsed=true]/side:` classes, or useSidebarCollapsed(), to adapt.
 */
export function SidebarShell({ initialCollapsed, children }: { initialCollapsed: boolean; children: React.ReactNode }) {
  const { tr } = useTr();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  useEffect(() => {
    document.cookie = `${SIDEBAR_COOKIE}=${collapsed ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
  }, [collapsed]);
  const toggle = () => setCollapsed((c) => !c);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "\\") { e.preventDefault(); setCollapsed((c) => !c); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const label = tr(collapsed ? "Mostrar menú completo" : "Reducir menú");
  return (
    <Collapsed.Provider value={collapsed}>
      <aside
        data-collapsed={collapsed} data-testid="sidebar"
        className={`group/side sticky top-0 flex h-screen shrink-0 flex-col gap-3 border-r border-line bg-sand pt-4 pb-3 transition-[width] duration-200 max-lg:hidden ${collapsed ? "w-[60px] px-2" : "w-56 px-2.5"}`}
      >
        {children}
        <button type="button" onClick={toggle} aria-label={label} title={`${label} (⌘\\)`} aria-expanded={!collapsed}
          className={`flex items-center gap-2 rounded-[7px] py-1.5 text-[13px] text-muted hover:bg-fill hover:text-ink ${collapsed ? "justify-center" : "px-2.5"}`}>
          <Icon name="sidebar" size={17} stroke={1.9} />
          {!collapsed && <span>{tr("Reducir menú")}</span>}
        </button>
      </aside>
    </Collapsed.Provider>
  );
}
