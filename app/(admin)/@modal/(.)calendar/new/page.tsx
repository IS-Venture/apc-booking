import { requireStaff } from "@/lib/auth/session";
import { getStaffI18n } from "@/lib/staff-locale";
import { NewApptForm } from "../../../calendar/new/form";
import { loadNewAppt } from "../../../calendar/new/data";
import { Modal } from "../../modal";

/** Nueva cita opened from inside the app: a pop-up over the page you were on. */
export default async function NewApptModal({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("calendar.edit");
  const { locale, tr } = await getStaffI18n();
  const data = await loadNewAppt(staff, await searchParams, locale);
  return (
    <Modal label={tr("Nueva cita")}>
      <NewApptForm data={data} modal />
    </Modal>
  );
}
