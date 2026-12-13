-- Department analytics, commitments, and editing one payment.
-- Run after 20261217_fix_department_workspace_aggregates.sql.

create table if not exists public.department_contribution_commitments (
  id uuid primary key default gen_random_uuid(),
  month_id uuid not null references public.department_contribution_months(id) on delete cascade,
  title text not null,
  description text not null default '',
  amount numeric(12,2) not null default 0 check (amount >= 0),
  status text not null default 'planned' check (status in ('planned', 'purchased', 'achieved')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists department_contribution_commitments_month_idx
  on public.department_contribution_commitments (month_id, sort_order, created_at);

alter table public.department_contribution_commitments enable row level security;

create or replace function public.admin_upsert_department_contribution(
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
  v_admin public.admins%rowtype;
  v_existing public.department_contributions%rowtype;
  v_row public.department_contributions%rowtype;
  v_month public.department_contribution_months%rowtype;
  v_dept public.contribution_departments%rowtype;
  v_person public.department_contribution_roster%rowtype;
  v_month_id uuid := nullif(p_data->>'month_id', '')::uuid;
  v_roster_id uuid := nullif(p_data->>'roster_id', '')::uuid;
  v_amount numeric := nullif(p_data->>'amount', '')::numeric;
  v_name text;
  v_email text := '';
  v_phone text := '';
  v_receipt text := trim(coalesce(p_data->>'receipt_url', ''));
  v_paid date;
  v_target_month uuid;
  v_target_roster uuid;
begin
  v_admin := public._require_permission(p_token, 'department_contributions', 'edit');
  if p_id is null then raise exception 'Payment is required'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Enter an amount greater than 0'; end if;
  if v_receipt <> '' and position('http' in lower(v_receipt)) <> 1 then
    raise exception 'Invalid receipt URL';
  end if;
  if nullif(trim(coalesce(p_data->>'payment_date', '')), '') is not null then
    v_paid := (p_data->>'payment_date')::date;
  else
    v_paid := current_date;
  end if;

  select * into v_existing from public.department_contributions where id = p_id;
  if not found then raise exception 'Payment not found'; end if;

  v_target_month := v_existing.month_id;
  if coalesce((p_data->>'update_month')::boolean, false) and v_month_id is not null then
    v_target_month := v_month_id;
  end if;
  select * into v_month from public.department_contribution_months where id = v_target_month;
  if not found then raise exception 'Month not found'; end if;
  if v_month.department_id is distinct from (
    select department_id from public.department_contribution_months where id = v_existing.month_id
  ) then
    raise exception 'That month belongs to another department';
  end if;

  v_target_roster := coalesce(v_roster_id, v_existing.roster_id);
  if v_target_roster is not null then
    select * into v_person from public.department_contribution_roster where id = v_target_roster;
    if not found then raise exception 'Person not found'; end if;
    if v_person.department_id is distinct from v_month.department_id then
      raise exception 'That person belongs to another department';
    end if;
    v_name := v_person.full_name;
    v_email := coalesce(v_person.email, '');
    v_phone := coalesce(v_person.phone, '');
  else
    v_name := trim(coalesce(p_data->>'full_name', v_existing.full_name));
    if length(v_name) < 2 then raise exception 'Name is required'; end if;
  end if;

  if v_target_roster is not null and exists (
    select 1 from public.department_contributions
    where month_id = v_target_month
      and roster_id = v_target_roster
      and id <> p_id
  ) then
    raise exception 'This person already has a payment for that month';
  end if;

  update public.department_contributions set
    month_id = v_target_month,
    roster_id = v_target_roster,
    full_name = v_name,
    amount = round(v_amount, 2),
    note = coalesce(p_data->>'note', note),
    receipt_url = case when p_data ? 'receipt_url' then v_receipt else receipt_url end,
    payment_date = case when p_data ? 'payment_date' then v_paid else payment_date end,
    updated_at = now(),
    updated_by = v_admin.id
  where id = p_id
  returning * into v_row;

  select * into v_dept from public.contribution_departments where id = v_month.department_id;

  return to_jsonb(v_row) || jsonb_build_object(
    'email', v_email,
    'phone', v_phone,
    'month_label', v_month.label,
    'month_slug', v_month.slug,
    'department_name', v_dept.name,
    'department_slug', v_dept.slug
  );
end;
$$;

grant execute on function public.admin_upsert_department_contribution(text, uuid, jsonb) to anon, authenticated;

create or replace function public.admin_upsert_department_commitment(
  p_token text,
  p_id uuid default null,
  p_data jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.department_contribution_commitments%rowtype;
  v_title text := trim(coalesce(p_data->>'title', ''));
  v_status text := lower(trim(coalesce(p_data->>'status', 'planned')));
  v_amount numeric := coalesce(nullif(p_data->>'amount', '')::numeric, 0);
begin
  perform public._require_permission(p_token, 'department_contributions', 'edit');
  if length(v_title) < 2 then raise exception 'Commitment title is required'; end if;
  if v_status not in ('planned', 'purchased', 'achieved') then v_status := 'planned'; end if;
  if v_amount < 0 then raise exception 'Amount cannot be negative'; end if;

  if p_id is null then
    insert into public.department_contribution_commitments (month_id, title, description, amount, status)
    values (
      nullif(p_data->>'month_id', '')::uuid,
      v_title,
      trim(coalesce(p_data->>'description', '')),
      v_amount,
      v_status
    )
    returning * into v_row;
  else
    update public.department_contribution_commitments set
      title = v_title,
      description = trim(coalesce(p_data->>'description', description)),
      amount = v_amount,
      status = v_status,
      updated_at = now()
    where id = p_id
    returning * into v_row;
    if not found then raise exception 'Commitment not found'; end if;
  end if;
  return to_jsonb(v_row);
end;
$$;

grant execute on function public.admin_upsert_department_commitment(text, uuid, jsonb) to anon, authenticated;

create or replace function public.admin_delete_department_commitment(p_token text, p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._require_permission(p_token, 'department_contributions', 'delete');
  delete from public.department_contribution_commitments where id = p_id;
  return true;
end;
$$;

grant execute on function public.admin_delete_department_commitment(text, uuid) to anon, authenticated;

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

create or replace function public.admin_department_contribution_analytics(p_token text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_months jsonb;
  v_months_ranked jsonb;
  v_sources jsonb;
  v_timeline jsonb;
  v_members jsonb;
  v_commitments_status jsonb;
  v_commitments_by_month jsonb;
  v_overview jsonb;
  v_total_raised numeric;
  v_total_commitments numeric;
  v_contrib_count integer;
  v_month_count integer;
  v_with_receipt integer;
  v_avg_completion numeric;
begin
  perform public._require_permission(p_token, 'department_contributions', 'view');
  if not exists (select 1 from public.contribution_departments where id = p_id) then
    raise exception 'Department not found';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.year, x.month), '[]'::jsonb)
  into v_months
  from (
    select
      m.id,
      m.label,
      m.year,
      m.month,
      to_char(make_date(m.year, m.month, 1), 'Mon YY') as short_label,
      m.target_amount,
      m.is_open,
      coalesce(s.total, 0) as total_raised,
      coalesce(s.count, 0) as contribution_count,
      coalesce(s.public_count, 0) as public_count,
      coalesce(s.admin_count, 0) as admin_count,
      coalesce(s.with_receipt_count, 0) as with_receipt_count,
      coalesce(roster.paid, 0) as paid_roster_count,
      coalesce(roster.active, 0) as active_roster_count,
      greatest(coalesce(roster.active, 0) - coalesce(roster.paid, 0), 0) as unpaid_roster_count,
      coalesce(k.total, 0) as commitments_total,
      coalesce(s.total, 0) - coalesce(k.total, 0) as balance,
      case when coalesce(roster.active, 0) > 0
        then round((coalesce(roster.paid, 0)::numeric / roster.active) * 100, 1)
        else 0
      end as completion_pct
    from public.department_contribution_months m
    left join lateral (
      select
        coalesce(sum(amount), 0) as total,
        count(*)::integer as count,
        count(*) filter (where source = 'public')::integer as public_count,
        count(*) filter (where source = 'admin')::integer as admin_count,
        count(*) filter (where nullif(trim(coalesce(receipt_url, '')), '') is not null)::integer as with_receipt_count
      from public.department_contributions c where c.month_id = m.id
    ) s on true
    left join lateral (
      select coalesce(sum(amount), 0) as total
      from public.department_contribution_commitments x where x.month_id = m.id
    ) k on true
    left join lateral (
      select
        count(*) filter (where r.is_active)::integer as active,
        count(*) filter (where r.is_active and c.id is not null)::integer as paid
      from public.department_contribution_roster r
      left join public.department_contributions c on c.roster_id = r.id and c.month_id = m.id
      where r.department_id = p_id
    ) roster on true
    where m.department_id = p_id
  ) x;

  select coalesce(jsonb_agg(elem order by (elem->>'total_raised')::numeric desc), '[]'::jsonb)
  into v_months_ranked
  from jsonb_array_elements(v_months) elem;

  select coalesce(jsonb_agg(jsonb_build_object(
    'source', s.source, 'count', s.cnt, 'amount', s.amt
  ) order by s.amt desc), '[]'::jsonb)
  into v_sources
  from (
    select coalesce(nullif(trim(c.source), ''), 'unknown') as source,
      count(*)::integer as cnt,
      coalesce(sum(c.amount), 0) as amt
    from public.department_contributions c
    join public.department_contribution_months m on m.id = c.month_id
    where m.department_id = p_id
    group by 1
  ) s;

  select coalesce(jsonb_agg(jsonb_build_object(
    'date', t.d, 'amount', t.amt, 'count', t.cnt
  ) order by t.d), '[]'::jsonb)
  into v_timeline
  from (
    select coalesce(c.payment_date, c.created_at::date) as d,
      coalesce(sum(c.amount), 0) as amt,
      count(*)::integer as cnt
    from public.department_contributions c
    join public.department_contribution_months m on m.id = c.month_id
    where m.department_id = p_id
    group by 1
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'member_id', r.id,
    'full_name', r.full_name,
    'role_label', r.role_label,
    'is_active', r.is_active,
    'total_amount', coalesce(agg.total_amount, 0),
    'months_paid', coalesce(agg.months_paid, 0),
    'avg_amount', coalesce(agg.avg_amount, 0),
    'by_month', coalesce(agg.by_month, '[]'::jsonb)
  ) order by coalesce(agg.total_amount, 0) desc, r.full_name), '[]'::jsonb)
  into v_members
  from public.department_contribution_roster r
  left join lateral (
    select
      coalesce(sum(c.amount), 0) as total_amount,
      count(*)::integer as months_paid,
      coalesce(avg(c.amount), 0) as avg_amount,
      coalesce(jsonb_agg(jsonb_build_object(
        'month_id', mo.id,
        'label', mo.label,
        'short_label', to_char(make_date(mo.year, mo.month, 1), 'Mon YY'),
        'year', mo.year,
        'month', mo.month,
        'amount', c.amount
      ) order by mo.year, mo.month), '[]'::jsonb) as by_month
    from public.department_contributions c
    join public.department_contribution_months mo on mo.id = c.month_id
    where c.roster_id = r.id and mo.department_id = p_id
  ) agg on true
  where r.department_id = p_id and (r.is_active or coalesce(agg.months_paid, 0) > 0);

  select coalesce(jsonb_agg(jsonb_build_object(
    'status', s.status, 'count', s.cnt, 'amount', s.amt
  ) order by s.amt desc), '[]'::jsonb)
  into v_commitments_status
  from (
    select x.status, count(*)::integer as cnt, coalesce(sum(x.amount), 0) as amt
    from public.department_contribution_commitments x
    join public.department_contribution_months m on m.id = x.month_id
    where m.department_id = p_id
    group by x.status
  ) s;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'label', m.label,
    'short_label', to_char(make_date(m.year, m.month, 1), 'Mon YY'),
    'planned', coalesce(st.planned, 0),
    'purchased', coalesce(st.purchased, 0),
    'achieved', coalesce(st.achieved, 0),
    'total', coalesce(st.total, 0),
    'raised', coalesce(pay.total, 0)
  ) order by m.year, m.month), '[]'::jsonb)
  into v_commitments_by_month
  from public.department_contribution_months m
  left join lateral (
    select
      coalesce(sum(amount) filter (where status = 'planned'), 0) as planned,
      coalesce(sum(amount) filter (where status = 'purchased'), 0) as purchased,
      coalesce(sum(amount) filter (where status = 'achieved'), 0) as achieved,
      coalesce(sum(amount), 0) as total
    from public.department_contribution_commitments x
    where x.month_id = m.id
  ) st on true
  left join lateral (
    select coalesce(sum(amount), 0) as total
    from public.department_contributions c where c.month_id = m.id
  ) pay on true
  where m.department_id = p_id;

  select
    coalesce(sum((elem->>'total_raised')::numeric), 0),
    coalesce(sum((elem->>'commitments_total')::numeric), 0),
    coalesce(sum((elem->>'contribution_count')::integer), 0),
    count(*),
    coalesce(avg((elem->>'completion_pct')::numeric), 0)
  into v_total_raised, v_total_commitments, v_contrib_count, v_month_count, v_avg_completion
  from jsonb_array_elements(v_months) elem;

  select count(*)::integer into v_with_receipt
  from public.department_contributions c
  join public.department_contribution_months m on m.id = c.month_id
  where m.department_id = p_id
    and nullif(trim(coalesce(c.receipt_url, '')), '') is not null;

  v_overview := jsonb_build_object(
    'total_raised', v_total_raised,
    'total_commitments', v_total_commitments,
    'net_balance', v_total_raised - v_total_commitments,
    'contribution_count', v_contrib_count,
    'month_count', v_month_count,
    'avg_contribution', case when v_contrib_count > 0 then round(v_total_raised / v_contrib_count, 2) else 0 end,
    'avg_monthly_raised', case when v_month_count > 0 then round(v_total_raised / v_month_count, 2) else 0 end,
    'receipt_count', v_with_receipt,
    'receipt_rate', case when v_contrib_count > 0 then round((v_with_receipt::numeric / v_contrib_count) * 100, 1) else 0 end,
    'avg_roster_completion', round(coalesce(v_avg_completion, 0), 1),
    'highest_month', (
      select jsonb_build_object('label', elem->>'label', 'total_raised', (elem->>'total_raised')::numeric, 'short_label', elem->>'short_label')
      from jsonb_array_elements(v_months_ranked) elem limit 1
    ),
    'lowest_month', (
      select jsonb_build_object('label', elem->>'label', 'total_raised', (elem->>'total_raised')::numeric, 'short_label', elem->>'short_label')
      from jsonb_array_elements(v_months_ranked) elem
      order by (elem->>'total_raised')::numeric asc limit 1
    ),
    'top_contributor', (
      select jsonb_build_object('full_name', elem->>'full_name', 'total_amount', (elem->>'total_amount')::numeric, 'months_paid', (elem->>'months_paid')::integer)
      from jsonb_array_elements(v_members) elem
      where (elem->>'total_amount')::numeric > 0
      order by (elem->>'total_amount')::numeric desc limit 1
    )
  );

  return jsonb_build_object(
    'generated_at', now(),
    'overview', v_overview,
    'months', v_months,
    'months_ranked', v_months_ranked,
    'sources', v_sources,
    'payment_timeline', v_timeline,
    'members', v_members,
    'commitments_by_status', v_commitments_status,
    'commitments_by_month', v_commitments_by_month
  );
end;
$$;

grant execute on function public.admin_department_contribution_analytics(text, uuid) to anon, authenticated;
