"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { Icon, type IconName } from "@/components/icons";
import { useSidebarCollapsed } from "./sidebar";

const matches = (path: string, href: string) => path === href || path.startsWith(href + "/");

/** Is `href` the current section (and no more specific nav entry, e.g. /calendar/time-off, matches)? */
export function isActive(path: string, href: string, siblings: string[] = []) {
  return matches(path, href) && !siblings.some((s) => s.length > href.length && matches(path, s));
}

/**
 * A sidebar entry. `count` is grey; `alert` (things that are late) shows as a red badge instead.
 */
export function NavLink({ href, children, count, alert, icon, siblings = [], onNavigate }: {
  href: string; children: React.ReactNode; count?: number; alert?: number; icon?: IconName; siblings?: string[]; onNavigate?: () => void;
}) {
  const path = usePathname();
  const active = isActive(path, href, siblings);
  const collapsed = useSidebarCollapsed();
  if (collapsed) {
    // icons only: the name shows as a tooltip and to screen readers, late items keep a red dot
    const name = typeof children === "string" ? children : undefined;
    return (
      <Link href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} aria-label={name} title={name}
        className={clsx("relative flex h-9 items-center justify-center rounded-[7px] transition-colors", active ? "bg-primary text-white" : "text-primary hover:bg-fill")}>
        {icon && <Icon name={icon} size={19} stroke={1.9} />}
        {!!alert && <span className="absolute top-1 right-1.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-bad px-1 text-[9px] font-semibold tabular-nums text-white ring-2 ring-sand">{alert}</span>}
        {!alert && !!count && <span className={clsx("absolute top-1.5 right-2 size-1.5 rounded-full", active ? "bg-white" : "bg-muted")} />}
      </Link>
    );
  }
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={clsx(
        "flex items-center gap-2.5 rounded-[7px] px-2.5 py-[5px] text-[13px] whitespace-nowrap transition-colors max-lg:py-2.5 max-lg:text-[15px]",
        active ? "bg-primary font-medium text-white" : "text-ink hover:bg-fill",
      )}
    >
      {icon && <Icon name={icon} size={17} stroke={1.9} className={active ? "text-white" : "text-primary"} />}
      <span className="flex-1 truncate">{children}</span>
      {!!alert && <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-bad px-1.5 text-[11px] font-semibold tabular-nums text-white">{alert}</span>}
      {!alert && !!count && <span className={clsx("text-xs tabular-nums", active ? "text-white" : "text-muted")}>{count}</span>}
    </Link>
  );
}
