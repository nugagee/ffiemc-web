-- Existing members can apply to the media volunteer team.
-- Approval adds the Media role beside the roles they already have.
-- Run after 20261101_household_beneficiaries.sql.

create or replace function public._member_has_media(p_member_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.church_member_roles mr
    join public.church_roles r on r.id = mr.role_id
    where mr.member_id = p_member_id
      and r.name ilike '%media%'
  )
  or exists (
    select 1
    from public.church_members m
    where m.id = p_member_id
      and (
        m.ministry ilike '%media%'
        or exists (
          select 1
          from unnest(coalesce(m.audience_teams, '{}'::text[])) as team_name
          where team_name ilike '%media%'
        )
      )
  );
$$;

revoke all on function public._member_has_media(uuid) from public, anon, authenticated;

create or replace function public._volunteer_can_add_media(p_email text, p_phone text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_member_id uuid;
begin
  if length(public.normalize_phone(p_phone)) < 10 then
    return false;
  end if;
  if nullif(lower(btrim(coalesce(p_email, ''))), '') is null then
    return false;
  end if;
  select m.id into v_member_id
  from public.church_members m
  where lower(btrim(m.email)) = lower(btrim(p_email))
    and btrim(coalesce(m.email, '')) <> ''
    and m.phone_normalized = public.normalize_phone(p_phone)
  order by m.created_at
  limit 1;
  if v_member_id is null then
    return false;
  end if;
  return not public._member_has_media(v_member_id);
end;
$$;

revoke all on function public._volunteer_can_add_media(text, text) from public, anon, authenticated;

create or replace function public._grant_media_role(p_member_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role uuid;
begin
  if p_member_id is null then
    return;
  end if;
  select r.id into v_role
  from public.church_roles r
  where r.is_active = true
    and r.name ilike '%media%'
  order by case when lower(r.name) = 'media' then 0 else 1 end, r.sort_order, r.name
  limit 1;
  if v_role is null then
    insert into public.church_roles (name, description, sort_order)
    values ('Media', 'Media team', 20)
    on conflict (name) do update set is_active = true
    returning id into v_role;
  end if;

  insert into public.church_member_roles (member_id, role_id)
  values (p_member_id, v_role)
  on conflict do nothing;

  update public.church_members m
  set role_id = coalesce(m.role_id, v_role),
      audience_teams = (
        select coalesce(array_agg(q.team order by q.ord), '{}'::text[])
        from (
          select u.team, min(u.ord) as ord
          from unnest(coalesce(m.audience_teams, '{}'::text[]) || array['Media']::text[]) with ordinality as u(team, ord)
          where btrim(u.team) <> ''
          group by u.team
        ) q
      ),
      ministry = case
        when m.ministry ilike '%media%' then m.ministry
        when btrim(coalesce(m.ministry, '')) = '' then 'Media'
        else m.ministry || ', Media'
      end,
      updated_at = now()
  where m.id = p_member_id;
end;
$$;

revoke all on function public._grant_media_role(uuid) from public, anon, authenticated;

create or replace function public.enforce_registration_duplicate()
returns trigger
language plpgsql
as $$
declare
  v_resolution text := coalesce(new.form_data->>'duplicate_resolution', '');
  v_email_same boolean;
  v_phone_same boolean;
begin
  if tg_op = 'UPDATE' then
    v_email_same := lower(btrim(coalesce(new.email, ''))) = lower(btrim(coalesce(old.email, '')));
    v_phone_same := public.normalize_phone(new.phone) = public.normalize_phone(old.phone);
    if v_email_same and v_phone_same then
      return new;
    end if;
  end if;
  if not public.registration_contact_matches_member(new.email, new.phone) then
    return new;
  end if;
  if tg_table_name = 'volunteer_applications'
     and public._volunteer_can_add_media(new.email, new.phone) then
    return new;
  end if;
  if v_resolution = 'admin_share' then
    return new;
  end if;
  if v_resolution in ('self', 'beneficiary') and exists (
    select 1
    from public.email_otp_challenges c
    where c.id = nullif(new.form_data->>'otp_challenge_id', '')::uuid
      and c.consumed_at is not null
      and c.purpose in ('account_recovery', 'beneficiary_link')
  ) then
    return new;
  end if;
  raise exception 'This email or phone is already registered. Choose That''s me, register as a beneficiary, or use a different contact.';
end;
$$;

create or replace function public.lookup_registration_duplicate(
  p_email text default '',
  p_phone text default '',
  p_exclude_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_phone text := public.normalize_phone(p_phone);
begin
  if v_email = '' and length(v_phone) < 10 then
    return jsonb_build_object('matches', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'matches',
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'masked_name', public.mask_person_name(m.full_name),
        'masked_email', public.mask_email_address(m.email),
        'masked_phone', public.mask_phone_number(m.phone),
        'has_email', nullif(btrim(coalesce(m.email, '')), '') is not null,
        'has_media', public._member_has_media(m.id),
        'match_on', case
          when v_email <> '' and lower(btrim(m.email)) = v_email
               and length(v_phone) >= 10 and m.phone_normalized = v_phone then 'both'
          when v_email <> '' and lower(btrim(m.email)) = v_email then 'email'
          else 'phone'
        end
      ) order by m.created_at)
      from (
        select *
        from public.church_members m
        where m.id is distinct from p_exclude_id
          and (
            (v_email <> '' and lower(btrim(m.email)) = v_email and btrim(coalesce(m.email, '')) <> '')
            or (length(v_phone) >= 10 and m.phone_normalized = v_phone)
          )
        order by m.created_at
        limit 3
      ) m
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.lookup_registration_duplicate(text, text, uuid) to anon, authenticated;

create or replace function public._apply_volunteer_media_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member_id uuid;
  v_slug text;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    select vt.slug into v_slug
    from public.volunteer_teams vt
    where vt.id = new.team_id;
    if v_slug is distinct from 'media-department' then
      return new;
    end if;
    select m.id into v_member_id
    from public.church_members m
    where lower(btrim(m.email)) = lower(btrim(new.email))
      and btrim(coalesce(m.email, '')) <> ''
      and length(public.normalize_phone(new.phone)) >= 10
      and m.phone_normalized = public.normalize_phone(new.phone)
    order by m.created_at
    limit 1;
    if v_member_id is not null then
      perform public._grant_media_role(v_member_id);
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public._apply_volunteer_media_role() from public, anon, authenticated;

drop trigger if exists volunteer_applications_grant_media on public.volunteer_applications;
create trigger volunteer_applications_grant_media
  after update of status on public.volunteer_applications
  for each row execute function public._apply_volunteer_media_role();
