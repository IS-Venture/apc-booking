"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";

const matches = (path: string, href: string) => path === href || path.startsWith(href + "/");

/** Active when the path is under `href` and no more specific nav entry (e.g. /calendar/time-off) matches it. */
export function NavLink({ href, children, count, siblings = [], onNavigate }: { href: string; children: React.ReactNode; count?: number; siblings?: string[]; onNavigate?: () => void }) {
  const path = usePathname();
  const active = matches(path, href) && !siblings.some((s) => s.length > href.length && matches(path, s));
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={clsx(
        "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm whitespace-nowrap transition-colors max-lg:py-2.5 max-lg:text-[15px]",
        active ? "bg-ink text-white" : "text-ink hover:bg-sand",
      )}
    >
      {children}
      {!!count && <span className={clsx("min-w-5 rounded-full px-1.5 text-center text-[11px] tabular-nums", active ? "bg-white/20" : "bg-accent/15 text-accent")}>{count}</span>}
    </Link>
  );
}
