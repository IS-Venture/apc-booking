-- Quotes made before 0022 have their text in one language only: an English quote shows English when
-- the page is in Spanish (0022 copied its English to both columns), a Spanish quote has no English.
-- This fills in the other language for the texts the app wrote itself (package, socials, hair, travel,
-- hotel, extras from Ajustes, descriptions, terms). A text typed by hand is not recognised and stays as
-- it is, and the text in the quote's own language (the one the bride read) never changes.
-- Data only: no new columns, the existing RLS policies cover it. Safe to run again.

-- the same text in both languages, per kind of line
create temp table qt_base on commit drop as
  select distinct kind, trim(es) as es, trim(en) as en from (
    select 'package' as kind, name_es as es, name_en as en from packages
    union all select * from (values
      ('package', 'Paquete de novia', 'Bridal package'), ('package', 'Maquillaje de novia', 'Bridal makeup'),
      ('socials', 'Maquillaje social adicional', 'Additional guest makeup'),
      ('hair', 'Peinado novia', 'Bridal hair'), ('hair', 'Peinado social', 'Guest hair')) v
  ) x where trim(coalesce(es, '')) <> '' and trim(coalesce(en, '')) <> '';

create temp table qt_exact on commit drop as
  select distinct trim(es) as es, trim(en) as en from (
    select name_es as es, name_en as en from quote_extras
    union all select includes_es, includes_en from packages
    union all select hair_includes_es, hair_includes_en from packages
    union all select includes_es, includes_en from artist_bridal
    union all select
      coalesce((select value #>> '{}' from settings where key = 'bridal.studio_includes_es'), 'Prueba de maquillaje y maquillaje de novia en el estudio. Los sociales se agendan aparte con los precios del estudio.'),
      coalesce((select value #>> '{}' from settings where key = 'bridal.studio_includes_en'), 'Makeup trial and bridal makeup in the studio. Guest makeup is booked separately at studio prices.')
    union all select
      coalesce((select value #>> '{}' from settings where key = 'quotes.terms_es'), 'La fecha se aparta únicamente con el pago del anticipo. El saldo se liquida 4 meses antes de la boda. Hospedaje estándar: hotel de 4 estrellas o superior, habitación individual por artista.'),
      coalesce((select value #>> '{}' from settings where key = 'quotes.terms_en'), 'The date is reserved only once the deposit is paid. The balance is due 4 months before the wedding. Standard lodging: 4-star hotel or better, one room per artist.')
    union all select * from (values
      ('Hospedaje (noche previa)', 'Hotel (night before)'), ('Hospedaje (noche posterior)', 'Hotel (night after)'),
      ('Hospedaje (noche previa y posterior)', 'Hotel (night before and after)'),
      ('Gastos de viaje', 'Travel fees'), ('Traslado', 'Travel fee')) v
  ) x where trim(coalesce(es, '')) <> '' and trim(coalesce(en, '')) <> '' and trim(es) <> trim(en);

-- a full text; null when it is unknown or has more than one translation
create function pg_temp.qt_text(t text, target text) returns text language sql as $$
  select min(case target when 'es' then es else en end) from qt_exact
  where (case target when 'es' then en else es end) = trim(t)
  having count(distinct case target when 'es' then es else en end) = 1
$$;

-- what follows the name of the service: " with Carla (in the studio) (includes 2 guest makeups)".
-- Null unless all of it is recognised, the artist included, so a line is never half translated.
create function pg_temp.qt_tail(kind text, t text, target text) returns text language plpgsql as $$
declare m text[]; tail text;
begin
  if t = '' then return ''; end if;
  if target = 'es' then
    m := regexp_match(t, '^( with ([^()]+))?(( \((in the studio|includes [0-9]+ guest makeups?|includes [0-9]+ guests)\))*)$');
  else
    m := regexp_match(t, '^( con ([^()]+))?(( \((en el estudio|incluye [0-9]+ (social|socials|sociales))\))*)$');
  end if;
  if m is null or (m[2] is not null and not exists (select 1 from artists where name = m[2])) then return null; end if;
  tail := m[3];
  if target = 'es' then
    tail := replace(tail, '(in the studio)', '(en el estudio)');
    tail := regexp_replace(tail, '\(includes ([0-9]+) guest makeup\)', '(incluye \1 social)');
    tail := regexp_replace(tail, '\(includes ([0-9]+) (guest makeups|guests)\)', '(incluye \1 sociales)');
    return coalesce(' con ' || m[2], '') || tail;
  end if;
  tail := replace(tail, '(en el estudio)', '(in the studio)');
  if kind = 'hair' then tail := regexp_replace(tail, '\(incluye ([0-9]+) (social|socials|sociales)\)', '(includes \1 guests)');
  else
    tail := regexp_replace(tail, '\(incluye 1 (social|socials|sociales)\)', '(includes 1 guest makeup)');
    tail := regexp_replace(tail, '\(incluye ([0-9]+) (social|socials|sociales)\)', '(includes \1 guest makeups)');
  end if;
  return coalesce(' with ' || m[2], '') || tail;
end $$;

-- a line's concept in the other language; null when it was typed by hand
create function pg_temp.qt_label(k text, t text, rule text, target text) returns text language plpgsql as $$
declare v text; b record; m text[];
begin
  t := trim(t);
  -- an extra: its own row in Ajustes first
  if rule like 'extra:%' then
    select case target when 'es' then name_es else name_en end into v from quote_extras
      where 'extra:' || id::text = rule and trim(case target when 'es' then name_en else name_es end) = t;
    if trim(coalesce(v, '')) <> '' then return trim(v); end if;
  end if;
  v := pg_temp.qt_text(t, target);
  if v is not null then return v; end if;
  if target = 'es' then
    m := regexp_match(t, '^Travel (fee )?to (.+)$');
    if k = 'travel' and m is not null then return 'Traslado a ' || replace(m[2], '(to be quoted)', '(por cotizar)'); end if;
  else
    m := regexp_match(t, '^Traslado a (.+)$');
    if k = 'travel' and m is not null then return 'Travel to ' || replace(m[1], '(por cotizar)', '(to be quoted)'); end if;
  end if;
  for b in select case target when 'es' then en else es end as src, case target when 'es' then es else en end as dst
           from qt_base where kind = k order by length(case target when 'es' then en else es end) desc loop
    if left(t, length(b.src)) = b.src then
      v := pg_temp.qt_tail(k, substr(t, length(b.src) + 1), target);
      if v is not null then return b.dst || v; end if;
    end if;
  end loop;
  return null;
end $$;

-- English quotes: the Spanish side still holds the English
update quote_lines l set label_es = x.v
  from (select l.id, pg_temp.qt_label(l.kind, l.label_es, l.source_rule_id, 'es') as v from quote_lines l join quotes q on q.id = l.quote_id
        where q.language = 'en' and l.label_es = l.label_en) x
  where x.id = l.id and x.v is not null;
update quote_lines l set description = pg_temp.qt_text(l.description, 'es')
  from quotes q where q.id = l.quote_id and q.language = 'en' and l.description = l.description_en and pg_temp.qt_text(l.description, 'es') is not null;
update quotes set terms_es = pg_temp.qt_text(terms_es, 'es')
  where language = 'en' and terms_es = terms_en and pg_temp.qt_text(terms_es, 'es') is not null;

-- Spanish quotes: the English side is empty
update quote_lines l set label_en = x.v
  from (select l.id, pg_temp.qt_label(l.kind, l.label_es, l.source_rule_id, 'en') as v from quote_lines l join quotes q on q.id = l.quote_id
        where q.language = 'es' and l.label_en is null) x
  where x.id = l.id and x.v is not null;
update quote_lines l set description_en = pg_temp.qt_text(l.description, 'en')
  from quotes q where q.id = l.quote_id and q.language = 'es' and l.description_en is null and pg_temp.qt_text(l.description, 'en') is not null;
update quotes set terms_en = pg_temp.qt_text(terms_es, 'en')
  where language = 'es' and terms_en is null and pg_temp.qt_text(terms_es, 'en') is not null;

drop function pg_temp.qt_label(text, text, text, text);
drop function pg_temp.qt_tail(text, text, text);
drop function pg_temp.qt_text(text, text);
