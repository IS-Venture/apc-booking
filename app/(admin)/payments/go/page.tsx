import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { bridalBookings, quotes } from "@/db/schema";

// Resolves a payment's owner (quote or bridal booking) to the bride's page.
export default async function Go({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const staff = await requireStaff("payments.view");
  const { type, id } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id ?? "")) notFound();
  const inquiryId = await asStaff(staff.id, async (tx) => {
    if (type === "quote") return (await tx.select({ i: quotes.inquiryId }).from(quotes).where(eq(quotes.id, id)))[0]?.i;
    if (type === "bridal_booking") return (await tx.select({ i: bridalBookings.inquiryId }).from(bridalBookings).where(eq(bridalBookings.id, id)))[0]?.i;
    return undefined;
  });
  if (!inquiryId) notFound();
  redirect(`/brides/${inquiryId}`);
}
