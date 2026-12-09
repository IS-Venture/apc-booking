/**
 * How far ahead the calendar is open to clients. Pure.
 * - Online booking: each service can open its own number of months ahead (e.g. 6); without one,
 *   the general "booking.max_days_ahead" applies.
 * - Bride requests: "bridal.max_months_ahead" months ahead; 0 = no limit.
 * Staff can always book any date.
 */
import { addDays, addMonths } from "../time";

export function bookingMaxDate(today: string, serviceMonths: number | null | undefined, defaultDays: number): string {
  return serviceMonths && serviceMonths > 0 ? addMonths(today, serviceMonths) : addDays(today, defaultDays);
}

export function bridalMaxDate(today: string, months: number): string | null {
  return months > 0 ? addMonths(today, months) : null;
}
