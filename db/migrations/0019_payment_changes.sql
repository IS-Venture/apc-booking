-- Payment corrections: one row each time staff edit or delete a payment recorded by hand
-- (cash, the studio's terminal, a transfer straight to its bank). `before` and `after` are
-- snapshots of the payment ({amountCents, currency, method, receivedAt, reference, notes});
-- `after` is null when it was deleted. payment_id has no foreign key: a deleted payment is gone
-- from `payments` and lives on only here. Shown in the appointment's Historial next to the
-- payments themselves; also written to audit_log.
-- Append-only: no update or delete policy for staff.

create table if not exists payment_changes (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null,
  installment_id uuid references payment_installments(id) on delete cascade,
  changed_by uuid references staff_users(id) on delete set null,
  action text not null check (action in ('edited', 'deleted')),
  before jsonb not null,
  after jsonb,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payment_changes_installment on payment_changes (installment_id, created_at desc);
create index if not exists payment_changes_payment on payment_changes (payment_id);

-- read: whoever sees payments. write: whoever records them (the same people who may correct them).
select app.define_policies('payment_changes', $p$app.can('payments.view')$p$, $p$app.can('payments.record')$p$);
drop policy if exists payment_changes_update on payment_changes;
drop policy if exists payment_changes_delete on payment_changes;
