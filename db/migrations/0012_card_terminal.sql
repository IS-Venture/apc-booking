-- Card payments taken on the studio's own card terminal (not through Stripe) are recorded as
-- their own method, so the end-of-service collection can tell cash, terminal and payment link apart.
-- No new table: the existing policies on payments apply (owner and admin record payments).

alter table payments drop constraint if exists payments_method_check;
alter table payments add constraint payments_method_check
  check (method in ('card', 'spei', 'cash', 'terminal', 'external_transfer', 'other'));
