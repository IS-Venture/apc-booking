-- Proposals of the staff assistant (lib/assistant) that were accepted: one row per proposal id, so the
-- same proposal card cannot be applied twice. The proposal itself is a signed token kept in the browser.
-- Each staff member sees, adds and removes only their own rows (a failed apply removes its row again).

create table if not exists assistant_proposals (
  id uuid primary key,
  staff_user_id uuid not null references staff_users(id) on delete cascade,
  action text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

select app.define_policies('assistant_proposals', $p$staff_user_id = app.staff_id()$p$, $p$staff_user_id = app.staff_id()$p$);
drop policy if exists assistant_proposals_update on assistant_proposals;
