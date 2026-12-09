-- Quote sections: the bride sees her quote grouped as Services, Travel fees ("Gastos de viaje":
-- location fee, hotel and travel expenses such as the assistant's) and Extras, each with a subtotal.
-- The section of a line follows its kind (lib/pricing/sections.ts); the new kind 'travel_expense'
-- is an extra that belongs under travel fees. Each quote extra in Ajustes says where it goes.
-- No new table: the existing policies on quote_extras and quote_lines apply.

alter table quote_extras add column if not exists section text not null default 'travel';
alter table quote_extras drop constraint if exists quote_extras_section_check;
alter table quote_extras add constraint quote_extras_section_check check (section in ('travel', 'extras'));
-- existing extras: the ones tied to travel (assistant, checked bag, meals per hotel night) are travel fees
update quote_extras set section = case when applies_when = 'always' then 'extras' else 'travel' end;

alter table quote_lines drop constraint if exists quote_lines_kind_check;
alter table quote_lines add constraint quote_lines_kind_check
  check (kind in ('package', 'socials', 'hair', 'travel', 'hotel', 'travel_expense', 'extra', 'discount', 'other'));

-- lines already made from a travel extra move under travel fees (amounts do not change)
update quote_lines l set kind = 'travel_expense'
  from quote_extras x
 where l.kind = 'extra' and l.source_rule_id = 'extra:' || x.id::text and x.section = 'travel';
