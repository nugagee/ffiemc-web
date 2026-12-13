-- Editable Media Team Code of Conduct wording.
-- Run after 20261220_media_code_of_conduct.sql.
-- Until an admin saves a document, the website keeps the built-in wording.

create table if not exists public.media_conduct_document (
  id integer primary key default 1 check (id = 1),
  content jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.media_conduct_document (id, content)
values (1, '{}'::jsonb)
on conflict (id) do nothing;

alter table public.media_conduct_document enable row level security;

create or replace function public._conduct_document(p_data jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_item jsonb;
  v_point text;
  v_title text;
  v_body text;
  v_points jsonb;
  v_sections jsonb := '[]'::jsonb;
  v_volunteers jsonb := '[]'::jsonb;
  v_seen text[] := array[]::text[];
  v_name text;
  v_eyebrow text;
  v_page_title text;
  v_intro text;
  v_ack_title text;
  v_ack text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'Enter the code of conduct';
  end if;
  if jsonb_typeof(p_data->'sections') <> 'array' or jsonb_array_length(p_data->'sections') < 1 then
    raise exception 'Add at least one section';
  end if;
  if jsonb_array_length(p_data->'sections') > 40 then
    raise exception 'Too many sections';
  end if;

  v_eyebrow := left(trim(coalesce(p_data->>'eyebrow', '')), 40);
  v_page_title := left(trim(coalesce(p_data->>'title', '')), 80);
  v_intro := left(trim(coalesce(p_data->>'intro', '')), 400);
  v_ack_title := left(trim(coalesce(p_data->>'acknowledgment_title', '')), 120);
  v_ack := left(trim(coalesce(p_data->>'acknowledgment', '')), 2000);
  if v_page_title = '' then raise exception 'Enter the page title'; end if;
  if v_ack_title = '' then raise exception 'Enter the acknowledgment title'; end if;
  if length(v_ack) < 20 then raise exception 'Enter the acknowledgment'; end if;

  for v_item in select value from jsonb_array_elements(p_data->'sections')
  loop
    v_title := left(trim(coalesce(v_item->>'title', '')), 160);
    v_body := left(trim(coalesce(v_item->>'body', '')), 4000);
    if v_title = '' then raise exception 'Every section needs a title'; end if;
    v_points := '[]'::jsonb;
    if v_item ? 'points' and jsonb_typeof(v_item->'points') = 'array' then
      if jsonb_array_length(v_item->'points') > 20 then
        raise exception 'A section has too many points';
      end if;
      for v_point in select value from jsonb_array_elements_text(v_item->'points')
      loop
        v_point := left(trim(coalesce(v_point, '')), 400);
        if v_point <> '' then
          v_points := v_points || jsonb_build_array(v_point);
        end if;
      end loop;
    end if;
    v_sections := v_sections || jsonb_build_array(jsonb_build_object(
      'title', v_title,
      'body', v_body,
      'points', v_points
    ));
  end loop;

  if jsonb_typeof(p_data->'volunteer_sections') <> 'array' then
    raise exception 'Add at least one media section';
  end if;
  for v_name in select value from jsonb_array_elements_text(p_data->'volunteer_sections')
  loop
    v_name := left(trim(coalesce(v_name, '')), 80);
    if v_name = '' then continue; end if;
    if length(v_name) < 2 then raise exception 'Media section names are too short'; end if;
    if lower(v_name) = any (v_seen) then continue; end if;
    v_seen := v_seen || lower(v_name);
    v_volunteers := v_volunteers || jsonb_build_array(v_name);
  end loop;
  if jsonb_array_length(v_volunteers) < 1 then
    raise exception 'Add at least one media section';
  end if;
  if jsonb_array_length(v_volunteers) > 30 then
    raise exception 'Too many media sections';
  end if;

  return jsonb_build_object(
    'eyebrow', v_eyebrow,
    'title', v_page_title,
    'intro', v_intro,
    'acknowledgment_title', v_ack_title,
    'acknowledgment', v_ack,
    'sections', v_sections,
    'volunteer_sections', v_volunteers
  );
end;
$$;

revoke all on function public._conduct_document(jsonb) from public, anon, authenticated;

create or replace function public.public_get_media_conduct_document()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select content from public.media_conduct_document where id = 1),
    '{}'::jsonb
  );
$$;

grant execute on function public.public_get_media_conduct_document() to anon, authenticated;

create or replace function public.admin_get_media_conduct_document(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.media_conduct_document%rowtype;
begin
  perform public._require_permission(p_token, 'media_conduct', 'view');
  select * into v_row from public.media_conduct_document where id = 1;
  return jsonb_build_object(
    'content', coalesce(v_row.content, '{}'::jsonb),
    'updated_at', v_row.updated_at
  );
end;
$$;

grant execute on function public.admin_get_media_conduct_document(text) to anon, authenticated;

create or replace function public.admin_save_media_conduct_document(p_token text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_content jsonb := public._conduct_document(p_data);
  v_row public.media_conduct_document%rowtype;
begin
  perform public._require_permission(p_token, 'media_conduct', 'edit');
  insert into public.media_conduct_document (id, content, updated_at)
  values (1, v_content, now())
  on conflict (id) do update
    set content = excluded.content,
        updated_at = excluded.updated_at
  returning * into v_row;
  return jsonb_build_object(
    'content', v_row.content,
    'updated_at', v_row.updated_at
  );
end;
$$;

grant execute on function public.admin_save_media_conduct_document(text, jsonb) to anon, authenticated;
