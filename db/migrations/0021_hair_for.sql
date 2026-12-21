-- Whose hair the studio does at a wedding: the bride and her guests ('both', as before), only the
-- bride ('bride', no guests) or only the guests ('guests': no bridal hair package; the guest hair
-- lines are priced by hand on the quote). Asked on the bride form and editable on her page.
-- A column on bridal_inquiries: its existing RLS policies cover it.
alter table bridal_inquiries add column if not exists hair_for text not null default 'both';
alter table bridal_inquiries drop constraint if exists bridal_inquiries_hair_for_check;
alter table bridal_inquiries add constraint bridal_inquiries_hair_for_check check (hair_for in ('both', 'bride', 'guests'));

-- "Socials" is written "sociales" in Spanish. Studio texts saved with the old word (Spanish
-- columns only; quotes already sent keep their text).
update packages set includes_es = regexp_replace(includes_es, '\m(S|s)ocials\M', '\1ociales', 'g') where includes_es ~ '\m[Ss]ocials\M';
update packages set hair_includes_es = regexp_replace(hair_includes_es, '\m(S|s)ocials\M', '\1ociales', 'g') where hair_includes_es ~ '\m[Ss]ocials\M';
update artist_bridal set includes_es = regexp_replace(includes_es, '\m(S|s)ocials\M', '\1ociales', 'g') where includes_es ~ '\m[Ss]ocials\M';
update message_templates set body_es = regexp_replace(body_es, '\m(S|s)ocials\M', '\1ociales', 'g') where body_es ~ '\m[Ss]ocials\M';
update quick_replies set body_es = regexp_replace(body_es, '\m(S|s)ocials\M', '\1ociales', 'g') where body_es ~ '\m[Ss]ocials\M';
update settings set value = to_jsonb(regexp_replace(value #>> '{}', '\m(S|s)ocials\M', '\1ociales', 'g'))
  where key = 'bridal.studio_includes_es' and jsonb_typeof(value) = 'string' and value #>> '{}' ~ '\m[Ss]ocials\M';
