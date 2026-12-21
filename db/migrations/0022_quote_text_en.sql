-- Quotes in both languages: each line keeps its Spanish text (label_es, description) and its English
-- text (label_en, description_en), and the quote its notes and terms in both. The bride's page and the
-- PDF show one language fully; the English falls back to the Spanish only where it is empty.
-- Columns on quote_lines and quotes: their existing RLS policies cover them.
alter table quote_lines add column if not exists label_en text;
alter table quote_lines add column if not exists description_en text;
alter table quotes add column if not exists notes_en text;
alter table quotes add column if not exists terms_en text;

-- Until now an English quote kept its English text in the Spanish columns: copy it to the English
-- ones (its Spanish text is unknown; "Recalcular nueva versión" writes both).
update quote_lines l set label_en = l.label_es, description_en = l.description
  from quotes q where q.id = l.quote_id and q.language = 'en' and l.label_en is null;
update quotes set notes_en = notes_es, terms_en = terms_es where language = 'en' and notes_en is null and terms_en is null;
