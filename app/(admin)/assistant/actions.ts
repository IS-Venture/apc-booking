"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { friendlyError } from "@/lib/actions";
import { trStaff } from "@/lib/staff-i18n";
import { assistantMode } from "@/lib/assistant/ask";
import { acceptAsStaff, readProposal } from "@/lib/assistant/proposals";

async function context() {
  const staff = await requireStaff();
  return { staff, ...(await assistantMode(staff.id)) };
}

/** The staff member pressed Aceptar on a proposal: apply it as them, with the same checks as the app's forms. */
export async function acceptProposal(token: string, notify: boolean): Promise<{ ok: boolean; message: string }> {
  const { staff, mode } = await context();
  if (mode !== "on") return { ok: false, message: trStaff("El asistente no puede hacer cambios: está en solo consultas o apagado.", staff.language) };
  try {
    const { id, action } = await readProposal(token, staff.id);
    const r = await acceptAsStaff(staff, id, action, { notify });
    for (const p of r.paths) revalidatePath(p);
    return { ok: true, message: r.message };
  } catch (e) {
    return { ok: false, message: trStaff(friendlyError(e), staff.language) };
  }
}
