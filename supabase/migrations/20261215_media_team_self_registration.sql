-- Someone who cannot find their name registers while paying.
-- The new roster row and the contribution save in the same transaction.

create or replace function public._register_public_media_team_member(
  p_full_name text,
  p_email text,
  p_phone text,
  p_role text
)
returns public.social_media_team_members
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_full_name, ''));
  v_email text := lower(trim(coalesce(p_email, '')));
  v_phone text := trim(coalesce(p_phone, ''));
  v_role text := trim(coalesce(p_role, ''));
  v_row public.social_media_team_members%rowtype;
  v_order integer;
begin
  if length(v_name) < 2 then
    raise exception 'Enter your full name';
  end if;
  if length(v_name) > 120 then
    raise exception 'Name is too long';
  end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid email address';
  end if;
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then
    raise exception 'Enter a phone number';
  end if;
  if v_role = '' then
    v_role := 'Team member';
  end if;
  if length(v_role) > 80 then
    raise exception 'Role is too long';
  end if;

  if exists (
    select 1 from public.social_media_team_members
    where lower(trim(full_name)) = lower(v_name)
  ) then
    raise exception 'This name is already on the media team. Choose it from the list.';
  end if;

  if exists (
    select 1 from public.social_media_team_members
    where lower(trim(email)) = v_email and trim(email) <> ''
  ) then
    raise exception 'This email is already on the media team. Choose your name from the list.';
  end if;

  select coalesce(max(sort_order), 0) + 1 into v_order
  from public.social_media_team_members;

  insert into public.social_media_team_members (
    full_name, email, phone, role_label, is_active, sort_order
  ) values (
    v_name, v_email, v_phone, v_role, true, v_order
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public._register_public_media_team_member(text, text, text, text)
  from public, anon, authenticated;

drop function if exists public.submit_media_contribution_split(text, uuid, text, numeric, text, text, date, jsonb);

create or replace function public.submit_media_contribution_split(
  p_slug text,
  p_team_member_id uuid default null,
  p_full_name text default '',
  p_total numeric default null,
  p_note text default '',
  p_receipt_url text default '',
  p_payment_date date default null,
  p_allocations jsonb default '[]'::jsonb,
  p_register jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_page public.social_media_contribution_months%rowtype;
  v_member public.social_media_team_members%rowtype;
  v_member_id uuid := p_team_member_id;
  v_name text := p_full_name;
  v_email text := '';
  v_phone text := '';
  v_role text := '';
  v_registered boolean := false;
  v_result jsonb;
begin
  select * into v_page
  from public.social_media_contribution_months
  where slug = lower(trim(p_slug));
  if not found then raise exception 'Contribution month not found'; end if;

  if v_member_id is null
    and p_register is not null
    and jsonb_typeof(p_register) = 'object'
  then
    v_member := public._register_public_media_team_member(
      coalesce(nullif(trim(p_register->>'full_name'), ''), p_full_name),
      p_register->>'email',
      p_register->>'phone',
      p_register->>'role_label'
    );
    v_member_id := v_member.id;
    v_name := v_member.full_name;
    v_email := v_member.email;
    v_phone := v_member.phone;
    v_role := v_member.role_label;
    v_registered := true;
  end if;

  v_result := public._apply_media_contribution_split(
    v_member_id,
    v_name,
    p_total,
    p_note,
    p_receipt_url,
    p_payment_date,
    p_allocations,
    'public',
    null
  );

  return v_result || jsonb_build_object(
    'team_member_id', v_member_id,
    'email', v_email,
    'phone', v_phone,
    'role_label', v_role,
    'registered', v_registered
  );
end;
$$;

grant execute on function public.submit_media_contribution_split(text, uuid, text, numeric, text, text, date, jsonb, jsonb)
  to anon, authenticated;
