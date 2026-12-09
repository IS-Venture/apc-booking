"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { completeTask } from "@/lib/tasks";
import { back, friendlyError, isRedirect, str } from "@/lib/actions";
import type { Executor } from "@/lib/db";
import { dismissNotice, markNoticeSent, sendNoticeNow } from "@/lib/notifications/notices";

export async function doneTask(fd: FormData) {
  const staff = await requireStaff("today");
  await asStaff(staff.id, (tx) => completeTask(tx, str(fd, "id")));
  revalidatePath("/today");
}

async function noticeAction(fd: FormData, fn: (tx: Executor, id: string, staffId: string) => Promise<unknown>, ok: string) {
  const staff = await requireStaff("inbox.reply");
  const ret = str(fd, "ret").startsWith("/") ? str(fd, "ret") : "/today";
  try {
    await asStaff(staff.id, (tx) => fn(tx, str(fd, "id"), staff.id));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath("/today");
  back(ret, { ok });
}

export async function sendNotice(fd: FormData) {
  await noticeAction(fd, sendNoticeNow, "Aviso enviado");
}
export async function noticeSent(fd: FormData) {
  await noticeAction(fd, markNoticeSent, "Aviso marcado como enviado");
}
export async function noticeDismiss(fd: FormData) {
  await noticeAction(fd, dismissNotice, "Aviso descartado");
}
