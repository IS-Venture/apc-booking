-- English version of the client-facing side.
-- Each client and each quote has a language; studio texts get an optional English
-- column next to the Spanish one (empty = use the Spanish text).
alter table clients add column if not exists language text not null default 'es';
alter table clients drop constraint if exists clients_language_check;
alter table clients add constraint clients_language_check check (language in ('es', 'en'));

alter table quotes add column if not exists language text not null default 'es';
alter table quotes drop constraint if exists quotes_language_check;
alter table quotes add constraint quotes_language_check check (language in ('es', 'en'));

alter table services add column if not exists name_en text;
alter table services add column if not exists description_en text;
alter table packages add column if not exists name_en text;
alter table packages add column if not exists includes_en text;
alter table quote_extras add column if not exists name_en text;
alter table message_templates add column if not exists subject_en text;
alter table message_templates add column if not exists body_en text;
-- Existing RLS policies are per table, so the new columns follow them; nothing else to grant.
