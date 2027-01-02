/**
 * The bride's name on one inquiry. Usually her client's name; when she sent the form with contact details
 * that belong to another client (a shared phone or email), the name she typed is kept in answers.formName.
 */
import { sql } from "drizzle-orm";
import { bridalInquiries, clients } from "@/db/schema";

type WithAnswers = { answers?: Record<string, unknown> | null };

export const formNameOf = (i: WithAnswers): string | null => (typeof i.answers?.formName === "string" && i.answers.formName) || null;
export const brideNameOf = (i: WithAnswers, clientName: string) => formNameOf(i) ?? clientName;
/** The same, in a query that joins bridal_inquiries and clients. */
export const brideNameSql = sql<string>`coalesce(${bridalInquiries.answers}->>'formName', ${clients.fullName})`;
