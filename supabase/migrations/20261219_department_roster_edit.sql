-- Edit and remove people on a department contribution roster.
-- New church registrations are still added. Saved names, emails, phones, and roles stay put.
-- Run after 20261218_department_analytics_and_payment_edit.sql.

create or replace function public._sync_department_roster(p_department_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team text;
begin
  select lower(trim(coalesce(roster_team, ''))) into v_team
  from public.contribution_departments
  where id = p_department_id;
  if v_team is null or v_team = '' then
    return;
  end if;

  insert into public.department_contribution_roster (
    department_id, church_member_id, full_name, email, phone, role_label, is_active
  )
  select
    p_department_id,
    m.id,
    trim(m.full_name),
    lower(trim(coalesce(m.email, ''))),
    trim(coalesce(m.phone, '')),
    'Member',
    true
  from public.church_members m
  where m.status in ('pending', 'approved', 'active')
    and length(trim(coalesce(m.full_name, ''))) >= 2
    and (
      exists (
        select 1 from unnest(coalesce(m.audience_teams, '{}')) as team_name
        where lower(trim(team_name)) = v_team
      )
      or exists (
        select 1 from unnest(string_to_array(coalesce(m.ministry, ''), ',')) as part
        where lower(trim(part)) = v_team
      )
    )
    and not exists (
      select 1 from public.department_contribution_roster r
      where r.department_id = p_department_id and r.church_member_id = m.id
    );
end;
$$;

revoke all on function public._sync_department_roster(uuid) from public, anon, authenticated;

create or replace function public.admin_upsert_department_roster(
  p_token text,
  p_department_id uuid,
  p_id uuid default null,
  p_data jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.department_contribution_roster%rowtype;
  v_name text := trim(coalesce(p_data->>'full_name', ''));
  v_email text := lower(trim(coalesce(p_data->>'email', '')));
  v_phone text := trim(coalesce(p_data->>'phone', ''));
  v_role text := coalesce(nullif(trim(p_data->>'role_label'), ''), 'Member');
begin
  perform public._require_permission(p_token, 'department_contributions', 'edit');
  if p_department_id is null then raise exception 'Department is required'; end if;
  if not exists (select 1 from public.contribution_departments where id = p_department_id) then
    raise exception 'Department not found';
  end if;
  if length(v_name) < 2 then raise exception 'Full name is required'; end if;
  if length(v_name) > 120 then raise exception 'Name is too long'; end if;
  if v_email <> '' and v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid email address';
  end if;
  if length(v_role) > 80 then raise exception 'Role is too long'; end if;

  if exists (
    select 1 from public.department_contribution_roster
    where department_id = p_department_id
      and lower(trim(full_name)) = lower(v_name)
      and (p_id is null or id <> p_id)
  ) then
    raise exception 'This name is already on the list';
  end if;

  if v_email <> '' and exists (
    select 1 from public.department_contribution_roster
    where department_id = p_department_id
      and lower(trim(email)) = v_email
      and (p_id is null or id <> p_id)
  ) then
    raise exception 'This email is already on the list';
  end if;

  if p_id is null then
    insert into public.department_contribution_roster (
      department_id, full_name, email, phone, role_label, is_active
    ) values (
      p_department_id,
      v_name,
      v_email,
      v_phone,
      v_role,
      coalesce((p_data->>'is_active')::boolean, true)
    )
    returning * into v_row;
  else
    update public.department_contribution_roster set
      full_name = v_name,
      email = v_email,
      phone = v_phone,
      role_label = v_role,
      is_active = coalesce((p_data->>'is_active')::boolean, is_active),
      updated_at = now()
    where id = p_id and department_id = p_department_id
    returning * into v_row;
    if not found then raise exception 'Person not found'; end if;

    update public.department_contributions
    set full_name = v_name, updated_at = now()
    where roster_id = p_id;
  end if;

  return to_jsonb(v_row);
end;
$$;

grant execute on function public.admin_upsert_department_roster(text, uuid, uuid, jsonb) to anon, authenticated;

create or replace function public.admin_delete_department_roster(p_token text, p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._require_permission(p_token, 'department_contributions', 'delete');
  if p_id is null then raise exception 'Person is required'; end if;
  delete from public.department_contribution_roster where id = p_id;
  if not found then raise exception 'Person not found'; end if;
  return true;
end;
$$;

grant execute on function public.admin_delete_department_roster(text, uuid) to anon, authenticated;

create or replace function public.admin_get_department_contribution_workspace(p_token text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dept public.contribution_departments%rowtype;
  v_months jsonb;
  v_people jsonb;
  v_payments jsonb;
  v_commitments jsonb;
begin
  perform public._require_permission(p_token, 'department_contributions', 'view');
  select * into v_dept from public.contribution_departments where id = p_id;
  if not found then raise exception 'Department not found'; end if;
  perform public._sync_department_roster(p_id);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'label', m.label,
    'year', m.year,
    'month', m.month,
    'slug', m.slug,
    'intro', m.intro,
    'is_open', m.is_open,
    'report_public', m.report_public,
    'target_amount', m.target_amount,
    'total_raised', coalesce(s.total, 0),
    'contribution_count', coalesce(s.count, 0),
    'commitments_total', coalesce(k.total, 0),
    'balance', coalesce(s.total, 0) - coalesce(k.total, 0),
    'paid_roster_count', coalesce(roster.paid, 0),
    'active_roster_count', coalesce(roster.active, 0)
  ) order by m.year desc, m.month desc), '[]'::jsonb)
  into v_months
  from public.department_contribution_months m
  left join lateral (
    select coalesce(sum(amount), 0) as total, count(*) as count
    from public.department_contributions c where c.month_id = m.id
  ) s on true
  left join lateral (
    select coalesce(sum(amount), 0) as total
    from public.department_contribution_commitments x where x.month_id = m.id
  ) k on true
  left join lateral (
    select
      count(*) filter (where r.is_active) as active,
      count(*) filter (where r.is_active and c.id is not null) as paid
    from public.department_contribution_roster r
    left join public.department_contributions c
      on c.roster_id = r.id and c.month_id = m.id
    where r.department_id = p_id
  ) roster on true
  where m.department_id = p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'full_name', r.full_name,
    'email', r.email,
    'phone', r.phone,
    'role_label', r.role_label,
    'church_member_id', r.church_member_id,
    'source', case when r.church_member_id is null then 'self' else 'registration' end,
    'is_active', r.is_active
  ) order by r.full_name), '[]'::jsonb)
  into v_people
  from public.department_contribution_roster r
  where r.department_id = p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'full_name', c.full_name,
    'amount', c.amount,
    'note', c.note,
    'receipt_url', c.receipt_url,
    'payment_date', c.payment_date,
    'source', c.source,
    'month_id', c.month_id,
    'month_label', m.label,
    'month_slug', m.slug,
    'roster_id', c.roster_id,
    'payment_batch_id', c.payment_batch_id,
    'split_total', c.split_total,
    'created_at', c.created_at,
    'updated_at', c.updated_at
  ) order by coalesce(c.payment_date, c.created_at::date) desc, c.full_name), '[]'::jsonb)
  into v_payments
  from public.department_contributions c
  join public.department_contribution_months m on m.id = c.month_id
  where m.department_id = p_id;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]'::jsonb)
  into v_commitments
  from public.department_contribution_commitments x
  join public.department_contribution_months m on m.id = x.month_id
  where m.department_id = p_id;

  return jsonb_build_object(
    'department', to_jsonb(v_dept),
    'months', v_months,
    'people', v_people,
    'payments', v_payments,
    'commitments', v_commitments
  );
end;
$$;

grant execute on function public.admin_get_department_contribution_workspace(text, uuid) to anon, authenticated;
