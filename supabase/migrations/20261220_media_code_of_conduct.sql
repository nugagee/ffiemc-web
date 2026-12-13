-- Online Media Team Code of Conduct.
-- Volunteers sign on the public page. Leaders add their signatures from admin.
-- Run 20261220_media_conduct_permissions.sql as well so the feature can be granted.

create table if not exists public.media_conduct_submissions (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  residence text not null,
  branch_id uuid references public.church_branches(id) on delete set null,
  branch_name text not null default '',
  section text not null,
  email text not null default '',
  phone text not null default '',
  effective_date date not null,
  volunteer_signature text not null,
  leader_name text not null default '',
  leader_signature text not null default '',
  pastor1_name text not null default '',
  pastor1_signature text not null default '',
  pastor2_name text not null default '',
  pastor2_signature text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists media_conduct_submissions_created_idx
  on public.media_conduct_submissions (created_at desc);

alter table public.media_conduct_submissions enable row level security;

create or replace function public._conduct_signature(p_value text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v text := trim(coalesce(p_value, ''));
begin
  if v = '' then return ''; end if;
  if v !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' then
    raise exception 'Signature must be a drawn signature';
  end if;
  if length(v) > 500000 then
    raise exception 'Signature is too large';
  end if;
  return v;
end;
$$;

revoke all on function public._conduct_signature(text) from public, anon, authenticated;

create or replace function public.submit_media_conduct(p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_data->>'full_name', ''));
  v_residence text := trim(coalesce(p_data->>'residence', ''));
  v_section text := trim(coalesce(p_data->>'section', ''));
  v_branch uuid;
  v_branch_name text;
  v_email text := lower(trim(coalesce(p_data->>'email', '')));
  v_phone text := trim(coalesce(p_data->>'phone', ''));
  v_date date;
  v_sig text;
  v_row public.media_conduct_submissions%rowtype;
begin
  if length(v_name) < 2 then raise exception 'Enter your full name'; end if;
  if length(v_name) > 120 then raise exception 'Name is too long'; end if;
  if length(v_residence) < 2 then raise exception 'Enter where you live'; end if;
  if length(v_residence) > 160 then raise exception 'Address is too long'; end if;
  if length(v_section) < 2 then raise exception 'Choose your media section'; end if;
  if length(v_section) > 80 then raise exception 'Section name is too long'; end if;
  begin
    v_branch := nullif(trim(coalesce(p_data->>'branch_id', '')), '')::uuid;
  exception when invalid_text_representation then
    raise exception 'Choose your church branch';
  end;
  if v_branch is null then raise exception 'Choose your church branch'; end if;
  select b.name into v_branch_name
  from public.church_branches b
  where b.id = v_branch and b.is_active = true;
  if v_branch_name is null then raise exception 'Choose your church branch'; end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid email address';
  end if;
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then
    raise exception 'Enter a phone number';
  end if;
  begin
    v_date := (p_data->>'effective_date')::date;
  exception when others then
    raise exception 'Enter the date you are signing';
  end;
  v_sig := public._conduct_signature(p_data->>'volunteer_signature');
  if v_sig = '' then raise exception 'Sign in the signature box'; end if;

  insert into public.media_conduct_submissions (
    full_name, residence, branch_id, branch_name, section, email, phone, effective_date, volunteer_signature
  ) values (
    v_name, v_residence, v_branch, v_branch_name, v_section, v_email, v_phone, v_date, v_sig
  )
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'full_name', v_row.full_name,
    'effective_date', v_row.effective_date
  );
end;
$$;

grant execute on function public.submit_media_conduct(jsonb) to anon, authenticated;

create or replace function public.admin_list_media_conduct(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  perform public._require_permission(p_token, 'media_conduct', 'view');
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'full_name', s.full_name,
    'residence', s.residence,
    'branch_id', s.branch_id,
    'branch_name', s.branch_name,
    'section', s.section,
    'email', s.email,
    'phone', s.phone,
    'effective_date', s.effective_date,
    'created_at', s.created_at,
    'leader_signed', s.leader_signature <> '',
    'pastor1_signed', s.pastor1_signature <> '',
    'pastor2_signed', s.pastor2_signature <> ''
  ) order by s.created_at desc), '[]'::jsonb)
  into v_rows
  from public.media_conduct_submissions s;
  return v_rows;
end;
$$;

grant execute on function public.admin_list_media_conduct(text) to anon, authenticated;

create or replace function public.admin_get_media_conduct(p_token text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.media_conduct_submissions%rowtype;
begin
  perform public._require_permission(p_token, 'media_conduct', 'view');
  select * into v_row from public.media_conduct_submissions where id = p_id;
  if not found then raise exception 'Submission not found'; end if;
  return to_jsonb(v_row);
end;
$$;

grant execute on function public.admin_get_media_conduct(text, uuid) to anon, authenticated;

create or replace function public.admin_save_media_conduct_signatures(
  p_token text,
  p_id uuid,
  p_data jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.media_conduct_submissions%rowtype;
begin
  perform public._require_permission(p_token, 'media_conduct', 'edit');
  update public.media_conduct_submissions set
    leader_name = left(trim(coalesce(p_data->>'leader_name', leader_name)), 120),
    leader_signature = case
      when p_data ? 'leader_signature' then public._conduct_signature(p_data->>'leader_signature')
      else leader_signature
    end,
    pastor1_name = left(trim(coalesce(p_data->>'pastor1_name', pastor1_name)), 120),
    pastor1_signature = case
      when p_data ? 'pastor1_signature' then public._conduct_signature(p_data->>'pastor1_signature')
      else pastor1_signature
    end,
    pastor2_name = left(trim(coalesce(p_data->>'pastor2_name', pastor2_name)), 120),
    pastor2_signature = case
      when p_data ? 'pastor2_signature' then public._conduct_signature(p_data->>'pastor2_signature')
      else pastor2_signature
    end,
    updated_at = now()
  where id = p_id
  returning * into v_row;
  if not found then raise exception 'Submission not found'; end if;
  return to_jsonb(v_row);
end;
$$;

grant execute on function public.admin_save_media_conduct_signatures(text, uuid, jsonb) to anon, authenticated;

create or replace function public.admin_delete_media_conduct(p_token text, p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._require_permission(p_token, 'media_conduct', 'delete');
  delete from public.media_conduct_submissions where id = p_id;
  if not found then raise exception 'Submission not found'; end if;
  return true;
end;
$$;

grant execute on function public.admin_delete_media_conduct(text, uuid) to anon, authenticated;
