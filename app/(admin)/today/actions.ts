"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { completeTask } from "@/lib/tasks";
import { str } from "@/lib/actions";

export async function doneTask(fd: FormData) {
  const staff = await requireStaff("today");
  await asStaff(staff.id, (tx) => completeTask(tx, str(fd, "id")));
  revalidatePath("/today");
}
