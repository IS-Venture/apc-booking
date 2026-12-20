import { requireStaff } from "@/lib/auth/session";
import { getStaffI18n } from "@/lib/staff-locale";
import { NewApptForm } from "./form";
import { loadNewAppt } from "./data";

export async function generateMetadata() {
  return { title: (await getStaffI18n()).tr("Nueva cita") };
}

/** Nueva cita on its own page (a direct link or a refresh). From inside the app it opens as a pop-up: see @modal. */
export default async function NewAppt({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("calendar.edit");
  const { locale } = await getStaffI18n();
  const data = await loadNewAppt(staff, await searchParams, locale);
  return (
    <div className="card mx-auto max-w-5xl overflow-hidden rounded-[18px]! p-0! lg:-mt-2">
      <NewApptForm data={data} />
    </div>
  );
}
