"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { back, friendlyError, isRedirect, str } from "@/lib/actions";
import { saveStaffUser } from "@/lib/admin/staff-users";
import type { Role } from "@/db/schema";

const RET = "/settings/users";

export async function saveStaffUserAction(fd: FormData) {
  const staff = await requireStaff("users");
  const id = str(fd, "id") || null;
  try {
    await asStaff(staff.id, (tx) => saveStaffUser(tx, staff, {
      id,
      name: str(fd, "name"),
      email: str(fd, "email"),
      role: str(fd, "role") as Role,
      artistId: str(fd, "artistId") || null,
      active: fd.get("active") === "on",
      // only sent for admin and quoter users; an empty list means no access beyond Hoy
      permissions: fd.get("customAccess") ? fd.getAll("permissions").map(String) : undefined,
    }));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(RET, { error: friendlyError(e) });
  }
  revalidatePath("/", "layout");
  back(RET, { ok: id ? "Guardado" : "Usuario agregado. Ya puede entrar con su correo." });
}
