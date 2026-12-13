-- Church branch on media conduct submissions.
-- Run after 20261220_media_code_of_conduct.sql.
-- Safe if that file was already applied before the branch columns existed.

alter table public.media_conduct_submissions
  add column if not exists branch_id uuid references public.church_branches(id) on delete set null;

alter table public.media_conduct_submissions
  add column if not exists branch_name text not null default '';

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
