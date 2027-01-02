-- The bride form drafts a quote by itself when her artist is free. That used to move her to
-- 'quote_drafted', so she never showed under "Nueva solicitud" on the board. New ones now stay
-- 'new_inquiry' until staff work on the quote; this moves back the ones already stored, only when
-- staff never touched her quote or set her stage by hand.
-- Data only: no new columns, the existing RLS policies cover it. Safe to run again.

update bridal_inquiries i set stage = 'new_inquiry'
where i.stage = 'quote_drafted'
  and exists (select 1 from quotes q where q.inquiry_id = i.id)
  and not exists (
    select 1 from quotes q where q.inquiry_id = i.id and (
      q.created_by is not null or q.status <> 'draft'
      -- changed after it was made, other than by a migration (both stamp the transaction's time)
      or (q.updated_at <> q.created_at and q.updated_at not in (select applied_at from schema_migrations))
    ))
  and not exists (select 1 from audit_log a where a.entity = 'bridal_inquiries' and a.entity_id::text = i.id::text and a.action = 'inquiry.stage');
