-- What the bride's makeup includes, shown in lighter text under the package line of the quote
-- (quote page, PDF, staff editor). Each artist can have her own text (artist_bridal.includes_es/_en);
-- empty = the text of her tier's package. Any quote line can carry a description; staff can edit it.
-- No new table: the existing policies on artist_bridal and quote_lines apply.

alter table artist_bridal add column if not exists includes_es text;
alter table artist_bridal add column if not exists includes_en text;
alter table quote_lines add column if not exists description text;

-- open quotes (draft or sent) get the package text under their package line; amounts do not change
update quote_lines l
   set description = case when q.language = 'en' and nullif(trim(p.includes_en), '') is not null then p.includes_en else p.includes_es end
  from quotes q
  join bridal_inquiries i on i.id = q.inquiry_id
  join lateral (select * from packages p where p.option = i.option and p.active order by p.created_at limit 1) p on true
 where l.quote_id = q.id and l.kind = 'package' and l.description is null
   and q.status in ('draft', 'sent') and nullif(trim(p.includes_es), '') is not null;
