"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";

export function NavLink({ href, children, count, compact }: { href: string; children: React.ReactNode; count?: number; compact?: boolean }) {
  const path = usePathname();
  const active = path === href || path.startsWith(href + "/");
  return (
    <Link
      href={href}
      className={clsx(
        "flex items-center justify-between rounded-md px-2 py-1.5 text-sm whitespace-nowrap",
        active ? "bg-ink text-white" : "text-ink hover:bg-sand",
        compact && "gap-2",
      )}
    >
      {children}
      {!!count && <span className={clsx("rounded-full px-1.5 text-[11px]", active ? "bg-white/20" : "bg-accent/15 text-accent")}>{count}</span>}
    </Link>
  );
}
