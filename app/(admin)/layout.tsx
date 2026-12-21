import Link from "next/link";
import { requireStaff, logout } from "@/lib/auth/session";
import { can, ROLE_LABELS, type Permission } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import type { IconName } from "@/components/icons";
import { navBadges } from "@/lib/nav-badges";
import { NavLink } from "./nav-link";
import { MobileNav } from "./mobile-nav";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { SidebarShell } from "./sidebar";
import { SIDEBAR_COOKIE } from "@/lib/sidebar-pref";
import { T, StaffLangProvider, StaffLangSwitch } from "@/components/staff-lang";
import { trStaff } from "@/lib/staff-i18n";
import { getSettings } from "@/lib/settings";
import { aiConfigured } from "@/lib/ai/client";
import { AssistantPanel } from "./assistant/panel";
import { CommandPalette } from "@/components/command-palette";
import { Icon } from "@/components/icons";

type NavItem = { href: string; label: string; icon: IconName; group?: "Dinero" | "Estudio"; perm: Permission | Permission[] | null };
const NAV: NavItem[] = [
  { href: "/today", label: "Hoy", icon: "home", perm: "today" },
  { href: "/inbox", label: "Inbox", icon: "inbox", perm: "inbox" },
  { href: "/brides", label: "Novias", icon: "heart", perm: "brides" },
  { href: "/calendar", label: "Calendario", icon: "calendar", perm: ["calendar.view", "calendar.own"] },
  { href: "/clients", label: "Clientes", icon: "people", perm: "clients" },
  { href: "/payments", label: "Pagos", icon: "card", group: "Dinero", perm: "payments.view" },
  { href: "/payouts", label: "Pagos a artistas", icon: "dollar", group: "Dinero", perm: "payouts" },
  { href: "/reports", label: "Reportes", icon: "chart", group: "Dinero", perm: "reports" },
  { href: "/calendar/time-off", label: "Mis bloqueos", icon: "block", group: "Estudio", perm: "timeoff.own" },
  { href: "/settings", label: "Ajustes", icon: "gear", group: "Estudio", perm: ["settings", "pricing", "users", "inbox.reply"] },
  // every signed-in person, whatever their access
  { href: "/account", label: "Mi cuenta", icon: "person", group: "Estudio", perm: null },
];

async function signOut() {
  "use server";
  await logout();
  redirect("/login");
}

export default async function AdminLayout({ children, modal }: { children: React.ReactNode; modal: React.ReactNode }) {
  const staff = await requireStaff();
  const L = staff.language;
  const items = NAV.filter((n) => n.perm === null || (Array.isArray(n.perm) ? n.perm : [n.perm]).some((p) => can(staff, p)));
  const hrefs = items.map((i) => i.href);
  const { counts, alerts } = await asStaff(staff.id, (tx) => navBadges(tx, staff));
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === "collapsed";
  const initials = staff.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  // the assistant (Ajustes → Reglas → Asistente de IA) needs ANTHROPIC_API_KEY
  const assistant = aiConfigured() ? (await asStaff(staff.id, (tx) => getSettings(tx)))["ai.assistant_mode"] : "off";
  return (
    <StaffLangProvider locale={L}>
    <div lang={L} data-theme={staff.theme} className="staff flex min-h-screen">
      <SidebarShell initialCollapsed={collapsed}>
        <Link href="/" aria-label="APC Studio" className="flex items-center gap-2 px-2 text-ink group-data-[collapsed=true]/side:justify-center group-data-[collapsed=true]/side:px-0">
          <span aria-hidden className="inline-flex size-7 items-center justify-center rounded-lg bg-[linear-gradient(160deg,#3a3a3c,#1d1d1f)] text-[10px] font-bold tracking-wide text-white">APC</span>
          <span className="text-[15px] font-bold tracking-tight group-data-[collapsed=true]/side:hidden">APC Studio</span>
        </Link>
        <button type="button" data-search-open aria-label={trStaff("Buscar", L)} title={`${trStaff("Buscar", L)} (⌘K)`} className="mx-0.5 flex items-center gap-2 rounded-lg bg-fill px-2.5 py-1.5 text-[13px] text-muted hover:text-ink group-data-[collapsed=true]/side:mx-0 group-data-[collapsed=true]/side:h-9 group-data-[collapsed=true]/side:justify-center group-data-[collapsed=true]/side:px-0">
          <Icon name="search" size={14} /><span className="flex-1 text-left group-data-[collapsed=true]/side:hidden"><T>Buscar o hacer…</T></span><kbd className="rounded bg-surface/70 px-1.5 font-sans text-[11px] font-medium shadow-[0_0_0_0.5px_rgb(0_0_0/0.12)] group-data-[collapsed=true]/side:hidden">⌘K</kbd>
        </button>
        <nav aria-label={trStaff("Menú", L)} className="flex flex-1 flex-col gap-px overflow-y-auto">
          {items.map((i, n) => (
            <div key={i.href} className="contents">
              {i.group && i.group !== items[n - 1]?.group && (
                <div className="px-2.5 pt-3 pb-1 text-[11px] font-semibold text-muted group-data-[collapsed=true]/side:px-1.5 group-data-[collapsed=true]/side:pt-2.5 group-data-[collapsed=true]/side:pb-2">
                  <span className="group-data-[collapsed=true]/side:hidden">{trStaff(i.group, L)}</span>
                  <span aria-hidden className="hidden h-px bg-line group-data-[collapsed=true]/side:block" />
                </div>
              )}
              <NavLink href={i.href} icon={i.icon} count={counts[i.href]} alert={alerts[i.href]} siblings={hrefs}>{trStaff(i.label, L)}</NavLink>
            </div>
          ))}
        </nav>
        <div className="flex flex-col gap-2.5">
          <div className="group-data-[collapsed=true]/side:hidden"><StaffLangSwitch wide /></div>
          <div className="flex items-center gap-2.5 px-1.5 group-data-[collapsed=true]/side:flex-col group-data-[collapsed=true]/side:px-0">
            <span title={staff.name} className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-novia/15 text-[11px] font-semibold text-novia">{initials}</span>
            <div className="min-w-0 flex-1 text-[11px] leading-tight text-muted group-data-[collapsed=true]/side:hidden">
              <div className="truncate text-[13px] font-semibold text-ink">{staff.name}</div>
              {trStaff(ROLE_LABELS[staff.role], L)}
            </div>
            <form action={signOut}>
              <button className="text-xs text-accent hover:underline group-data-[collapsed=true]/side:hidden"><T>Salir</T></button>
              <button aria-label={trStaff("Salir", L)} title={trStaff("Salir", L)} className="hidden size-8 items-center justify-center rounded-full text-muted hover:bg-fill hover:text-ink group-data-[collapsed=true]/side:inline-flex"><Icon name="logout" size={16} /></button>
            </form>
          </div>
        </div>
      </SidebarShell>
      <div className="min-w-0 flex-1">
        <MobileNav items={items.map((i) => ({ href: i.href, label: i.label, icon: i.icon, count: counts[i.href], alert: alerts[i.href] }))} name={staff.name} role={ROLE_LABELS[staff.role]} signOut={signOut} />
        <main className="mx-auto max-w-[1400px] px-4 lg:max-w-none pt-5 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 lg:pb-8 lg:px-8 lg:pt-6">{children}</main>
        {modal}
      </div>
      <CommandPalette commands={[
        ...(can(staff, "calendar.edit") ? [{ href: "/calendar/new", label: "Nueva cita", icon: "plus" as const }] : []),
        ...items.map((i) => ({ href: i.href, label: i.label, icon: i.icon })),
      ]} />
      {(assistant === "on" || assistant === "read_only") && <AssistantPanel staffId={staff.id} mode={assistant} />}
    </div>
    </StaffLangProvider>
  );
}
