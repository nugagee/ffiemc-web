-- Duplicate conduct submissions, a snapshot of the wording that was signed,
-- and a flag so the completed copy is emailed once.
-- Run after 20261222_media_conduct_document.sql.

alter table public.media_conduct_submissions
  add column if not exists document jsonb not null default '{}'::jsonb;

alter table public.media_conduct_submissions
  add column if not exists completion_emailed_at timestamptz;

create unique index if not exists media_conduct_submissions_email_uidx
  on public.media_conduct_submissions (lower(email));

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
  v_doc jsonb := '{}'::jsonb;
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
  if exists (
    select 1 from public.media_conduct_submissions s
    where lower(s.email) = v_email
  ) then
    raise exception 'You already made a submission before';
  end if;
  begin
    v_date := (p_data->>'effective_date')::date;
  exception when others then
    raise exception 'Enter the date you are signing';
  end;
  v_sig := public._conduct_signature(p_data->>'volunteer_signature');
  if v_sig = '' then raise exception 'Sign in the signature box'; end if;

  if to_regclass('public.media_conduct_document') is not null then
    select coalesce(d.content, '{}'::jsonb) into v_doc
    from public.media_conduct_document d
    where d.id = 1;
    v_doc := coalesce(v_doc, '{}'::jsonb);
  end if;

  begin
    insert into public.media_conduct_submissions (
      full_name, residence, branch_id, branch_name, section, email, phone, effective_date, volunteer_signature, document
    ) values (
      v_name, v_residence, v_branch, v_branch_name, v_section, v_email, v_phone, v_date, v_sig, v_doc
    )
    returning * into v_row;
  exception when unique_violation then
    raise exception 'You already made a submission before';
  end;

  return jsonb_build_object(
    'id', v_row.id,
    'full_name', v_row.full_name,
    'residence', v_row.residence,
    'branch_name', v_row.branch_name,
    'section', v_row.section,
    'email', v_row.email,
    'phone', v_row.phone,
    'effective_date', v_row.effective_date
  );
end;
$$;

grant execute on function public.submit_media_conduct(jsonb) to anon, authenticated;

create or replace function public.admin_mark_media_conduct_emailed(p_token text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.media_conduct_submissions%rowtype;
begin
  perform public._require_permission(p_token, 'media_conduct', 'edit');
  select * into v_row from public.media_conduct_submissions where id = p_id;
  if not found then raise exception 'Submission not found'; end if;
  if v_row.volunteer_signature = '' or v_row.leader_signature = ''
     or v_row.pastor1_signature = '' or v_row.pastor2_signature = '' then
    raise exception 'Signatures are not complete';
  end if;
  if v_row.completion_emailed_at is null then
    update public.media_conduct_submissions
      set completion_emailed_at = now(), updated_at = now()
      where id = p_id
      returning * into v_row;
  end if;
  return to_jsonb(v_row);
end;
$$;

grant execute on function public.admin_mark_media_conduct_emailed(text, uuid) to anon, authenticated;
