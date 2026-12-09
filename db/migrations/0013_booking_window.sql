-- How far ahead each service can be booked online, in months (e.g. 6 for guest makeup).
-- Empty (or 0) = the general "Días máximos de anticipación" setting. Bride requests have their own
-- setting (bridal.max_months_ahead); settings need no migration.
-- No new table: the existing policies on services apply.

alter table services add column if not exists max_months_ahead int check (max_months_ahead >= 0);
