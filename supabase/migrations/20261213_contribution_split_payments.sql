-- One bank transfer can be divided across past, current, and upcoming months.
-- A paid month stays on record and can be replaced when that month is included.

alter table public.social_media_contributions
  add column if not exists payment_batch_id uuid,
  add column if not exists split_total numeric(12,2);

comment on column public.social_media_contributions.payment_batch_id is
  'Groups the slices of one transfer that was split across more than one month.';
comment on column public.social_media_contributions.split_total is
  'Full transfer amount when this row is one slice of a split payment.';

create index if not exists social_media_contributions_batch_idx
  on public.social_media_contributions (payment_batch_id)
  where payment_batch_id is not null;

-- Creates a contribution month when someone pays ahead of the months already published.
create or replace function public._ensure_media_contribution_month(
  p_year integer,
  p_month integer
)
returns public.social_media_contribution_months
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.social_media_contribution_months%rowtype;
  v_label text;
  v_name text;
  v_slug text;
begin
  if p_year is null or p_year < 2000 or p_year > 2100 or p_month is null or p_month < 1 or p_month > 12 then
    raise exception 'Invalid month';
  end if;

  select * into v_row
  from public.social_media_contribution_months
  where year = p_year and month = p_month;
  if found then
    return v_row;
  end if;

  v_label := trim(to_char(make_date(p_year, p_month, 1), 'FMMonth YYYY'));
  v_name := trim(to_char(make_date(p_year, p_month, 1), 'FMMonth'));
  v_slug := public._smc_slugify(v_name);
  if v_slug = '' or exists (
    select 1 from public.social_media_contribution_months where slug = v_slug
  ) then
    v_slug := public._smc_slugify(v_name || '-' || p_year::text);
  end if;
  if v_slug = '' then
    v_slug := p_year::text || '-' || lpad(p_month::text, 2, '0');
  end if;

  insert into public.social_media_contribution_months (label, year, month, slug, is_open, report_public)
  values (v_label, p_year, p_month, v_slug, true, true)
  on conflict (year, month) do nothing;

  select * into v_row
  from public.social_media_contribution_months
  where year = p_year and month = p_month;
  if not found then
    raise exception 'Could not open that contribution month';
  end if;
  return v_row;
end;
$$;

revoke all on function public._ensure_media_contribution_month(integer, integer)
  from public, anon, authenticated;

create or replace function public._apply_media_contribution_split(
  p_team_member_id uuid,
  p_full_name text,
  p_total numeric,
  p_note text,
  p_receipt_url text,
  p_payment_date date,
  p_allocations jsonb,
  p_source text,
  p_updated_by uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member public.social_media_team_members%rowtype;
  v_name text;
  v_receipt text := trim(coalesce(p_receipt_url, ''));
  v_paid_on date := coalesce(p_payment_date, current_date);
  v_note text := coalesce(trim(p_note), '');
  v_item jsonb;
  v_ready jsonb := '[]'::jsonb;
  v_month_id uuid;
  v_amount numeric;
  v_sum numeric := 0;
  v_seen uuid[] := array[]::uuid[];
  v_month public.social_media_contribution_months%rowtype;
  v_existing public.social_media_contributions%rowtype;
  v_row public.social_media_contributions%rowtype;
  v_batch uuid;
  v_split_total numeric;
  v_count integer;
  v_action text;
  v_prev numeric;
  v_paid_before boolean;
  v_results jsonb := '[]'::jsonb;
  v_source text := case when p_source = 'admin' then 'admin' else 'public' end;
begin
  if p_total is null or p_total <= 0 then
    raise exception 'Please enter the total amount you sent';
  end if;
  if v_receipt <> '' and position('http' in lower(v_receipt)) <> 1 then
    raise exception 'Invalid receipt URL';
  end if;

  if p_team_member_id is not null then
    select * into v_member
    from public.social_media_team_members
    where id = p_team_member_id and is_active = true;
    if not found then raise exception 'Team member not found'; end if;
    v_name := v_member.full_name;
  else
    v_name := trim(coalesce(p_full_name, ''));
    if length(v_name) < 2 then raise exception 'Please select or enter your name'; end if;
  end if;

  if jsonb_typeof(coalesce(p_allocations, 'null'::jsonb)) <> 'array' then
    raise exception 'Choose at least one month';
  end if;

  for v_item in select value from jsonb_array_elements(p_allocations)
  loop
    v_month_id := nullif(v_item->>'month_id', '')::uuid;
    if v_month_id is null then
      v_month := public._ensure_media_contribution_month(
        nullif(v_item->>'year', '')::integer,
        nullif(v_item->>'month', '')::integer
      );
      v_month_id := v_month.id;
    else
      select * into v_month from public.social_media_contribution_months where id = v_month_id;
      if not found then raise exception 'Month not found'; end if;
    end if;
    if v_month_id is null then raise exception 'Each line needs a month'; end if;
    if v_month_id = any(v_seen) then raise exception 'Each month can only be selected once'; end if;
    v_seen := v_seen || v_month_id;
    v_amount := round(nullif(v_item->>'amount', '')::numeric, 2);
    if v_amount is null or v_amount <= 0 then
      raise exception 'Each month needs an amount greater than 0';
    end if;
    v_sum := v_sum + v_amount;
    v_ready := v_ready || jsonb_build_array(jsonb_build_object(
      'month_id', v_month_id,
      'amount', v_amount,
      'label', v_month.label,
      'slug', v_month.slug
    ));
  end loop;

  v_count := jsonb_array_length(v_ready);
  if v_count < 1 then raise exception 'Choose at least one month'; end if;
  if v_count > 24 then raise exception 'Too many months in one payment'; end if;
  if abs(v_sum - round(p_total, 2)) > 0.009 then
    raise exception 'The month amounts must add up to the total sent';
  end if;

  v_batch := case when v_count > 1 then gen_random_uuid() else null end;
  v_split_total := case when v_count > 1 then round(p_total, 2) else null end;

  for v_item in select value from jsonb_array_elements(v_ready)
  loop
    v_month_id := (v_item->>'month_id')::uuid;
    v_amount := (v_item->>'amount')::numeric;
    v_paid_before := false;
    v_prev := null;
    if p_team_member_id is not null then
      select * into v_existing
      from public.social_media_contributions
      where month_id = v_month_id and team_member_id = p_team_member_id
      order by created_at desc
      limit 1;
      v_paid_before := found;
    else
      select * into v_existing
      from public.social_media_contributions
      where month_id = v_month_id
        and lower(trim(full_name)) = lower(v_name)
      order by created_at desc
      limit 1;
      v_paid_before := found;
    end if;

    if v_paid_before then
      v_action := 'updated';
      v_prev := v_existing.amount;
      update public.social_media_contributions set
        full_name = v_name,
        amount = v_amount,
        note = case when v_note <> '' then v_note else note end,
        receipt_url = case when v_receipt <> '' then v_receipt else receipt_url end,
        payment_date = v_paid_on,
        payment_batch_id = v_batch,
        split_total = v_split_total,
        updated_at = now(),
        updated_by = coalesce(p_updated_by, updated_by)
      where id = v_existing.id
      returning * into v_row;
    else
      v_action := 'recorded';
      insert into public.social_media_contributions (
        month_id, team_member_id, full_name, amount, note, source,
        receipt_url, payment_date, payment_batch_id, split_total, updated_by
      ) values (
        v_month_id, p_team_member_id, v_name, v_amount, v_note, v_source,
        v_receipt, v_paid_on, v_batch, v_split_total, p_updated_by
      )
      returning * into v_row;
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'month_id', v_month_id,
      'month_label', v_item->>'label',
      'month_slug', v_item->>'slug',
      'amount', v_row.amount,
      'action', v_action,
      'previous_amount', v_prev,
      'paid_before', v_paid_before
    ));
  end loop;

  return jsonb_build_object(
    'full_name', v_name,
    'total', round(p_total, 2),
    'payment_date', v_paid_on,
    'receipt_url', v_receipt,
    'note', v_note,
    'batch_id', v_batch,
    'allocations', v_results
  );
end;
$$;

revoke all on function public._apply_media_contribution_split(uuid, text, numeric, text, text, date, jsonb, text, uuid)
  from public, anon, authenticated;

create or replace function public.public_media_payment_calendar(
  p_slug text,
  p_team_member_id uuid default null,
  p_full_name text default ''
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_page public.social_media_contribution_months%rowtype;
  v_name text := lower(trim(coalesce(p_full_name, '')));
  v_months jsonb;
begin
  select * into v_page
  from public.social_media_contribution_months
  where slug = lower(trim(p_slug));
  if not found then raise exception 'Contribution month not found'; end if;

  if p_team_member_id is not null and not exists (
    select 1 from public.social_media_team_members
    where id = p_team_member_id and is_active = true
  ) then
    raise exception 'Team member not found';
  end if;

  select coalesce(jsonb_agg(q.item order by q.year, q.month), '[]'::jsonb)
  into v_months
  from (
    select
      m.year,
      m.month,
      jsonb_build_object(
        'id', m.id,
        'label', m.label,
        'slug', m.slug,
        'year', m.year,
        'month', m.month,
        'is_open', m.is_open,
        'relation', case
          when (m.year, m.month) < (v_page.year, v_page.month) then 'past'
          when (m.year, m.month) > (v_page.year, v_page.month) then 'future'
          else 'current'
        end,
        'paid', c.id is not null,
        'amount', c.amount,
        'contribution_id', c.id
      ) as item
    from public.social_media_contribution_months m
    left join lateral (
      select c.id, c.amount
      from public.social_media_contributions c
      where c.month_id = m.id
        and (
          (p_team_member_id is not null and c.team_member_id = p_team_member_id)
          or (
            p_team_member_id is null
            and length(v_name) >= 2
            and lower(trim(c.full_name)) = v_name
          )
        )
      order by c.created_at desc
      limit 1
    ) c on true
  ) q;

  return jsonb_build_object(
    'page_month_id', v_page.id,
    'months', v_months
  );
end;
$$;

grant execute on function public.public_media_payment_calendar(text, uuid, text)
  to anon, authenticated;

create or replace function public.submit_media_contribution_split(
  p_slug text,
  p_team_member_id uuid default null,
  p_full_name text default '',
  p_total numeric default null,
  p_note text default '',
  p_receipt_url text default '',
  p_payment_date date default null,
  p_allocations jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_page public.social_media_contribution_months%rowtype;
begin
  select * into v_page
  from public.social_media_contribution_months
  where slug = lower(trim(p_slug));
  if not found then raise exception 'Contribution month not found'; end if;

  return public._apply_media_contribution_split(
    p_team_member_id,
    p_full_name,
    p_total,
    p_note,
    p_receipt_url,
    p_payment_date,
    p_allocations,
    'public',
    null
  );
end;
$$;

grant execute on function public.submit_media_contribution_split(text, uuid, text, numeric, text, text, date, jsonb)
  to anon, authenticated;

create or replace function public.admin_record_media_contribution_split(
  p_token text,
  p_data jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin public.admins%rowtype;
  v_paid date;
begin
  v_admin := public._require_permission(p_token, 'social_media_contributions', 'edit');
  if nullif(trim(coalesce(p_data->>'payment_date', '')), '') is not null then
    v_paid := (p_data->>'payment_date')::date;
  else
    v_paid := current_date;
  end if;

  return public._apply_media_contribution_split(
    nullif(p_data->>'team_member_id', '')::uuid,
    coalesce(p_data->>'full_name', ''),
    nullif(p_data->>'total', '')::numeric,
    coalesce(p_data->>'note', ''),
    coalesce(p_data->>'receipt_url', ''),
    v_paid,
    coalesce(p_data->'allocations', '[]'::jsonb),
    'admin',
    v_admin.id
  );
end;
$$;

grant execute on function public.admin_record_media_contribution_split(text, jsonb)
  to anon, authenticated;

create or replace function public.admin_get_media_contribution_month(p_token text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month public.social_media_contribution_months%rowtype;
  v_contributions jsonb;
  v_commitments jsonb;
  v_roster jsonb;
begin
  perform public._require_permission(p_token, 'social_media_contributions', 'view');
  select * into v_month from public.social_media_contribution_months where id = p_id;
  if not found then raise exception 'Month not found'; end if;

  select coalesce(jsonb_agg(to_jsonb(c) order by coalesce(c.payment_date, c.created_at::date) desc, c.full_name asc), '[]'::jsonb)
  into v_contributions
  from public.social_media_contributions c
  where c.month_id = p_id;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.sort_order asc, x.created_at asc), '[]'::jsonb)
  into v_commitments
  from public.social_media_month_commitments x
  where x.month_id = p_id;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'full_name', m.full_name,
      'email', m.email,
      'phone', m.phone,
      'role_label', m.role_label,
      'is_active', m.is_active,
      'paid', c.id is not null,
      'contribution_id', c.id,
      'amount', c.amount,
      'note', c.note,
      'receipt_url', c.receipt_url,
      'payment_date', c.payment_date,
      'payment_batch_id', c.payment_batch_id,
      'split_total', c.split_total,
      'contributed_at', c.created_at
    )
    order by m.sort_order asc, m.full_name asc
  ), '[]'::jsonb)
  into v_roster
  from public.social_media_team_members m
  left join public.social_media_contributions c
    on c.team_member_id = m.id and c.month_id = p_id
  where m.is_active = true;

  return jsonb_build_object(
    'month', to_jsonb(v_month),
    'summary', public._smc_month_summary(p_id),
    'contributions', v_contributions,
    'commitments', v_commitments,
    'roster', v_roster
  );
end;
$$;

grant execute on function public.admin_get_media_contribution_month(text, uuid)
  to anon, authenticated;

create or replace function public.contribution_payment_email_context(
  p_token text,
  p_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin public.admins%rowtype;
  v_row public.social_media_contributions%rowtype;
  v_month public.social_media_contribution_months%rowtype;
  v_email text := '';
  v_editor text;
begin
  if p_id is null then
    raise exception 'Contribution is required';
  end if;
  v_admin := public._require_permission(p_token, 'social_media_contributions', 'edit');
  select * into v_row from public.social_media_contributions where id = p_id;
  if not found then raise exception 'Contribution not found'; end if;
  select * into v_month from public.social_media_contribution_months where id = v_row.month_id;

  if v_row.team_member_id is not null then
    select coalesce(trim(email), '') into v_email
    from public.social_media_team_members
    where id = v_row.team_member_id;
  end if;

  v_editor := coalesce(
    nullif(trim(v_admin.full_name), ''),
    nullif(trim(v_admin.username), ''),
    'An administrator'
  );

  return jsonb_build_object(
    'id', v_row.id,
    'full_name', v_row.full_name,
    'amount', v_row.amount,
    'note', v_row.note,
    'receipt_url', v_row.receipt_url,
    'payment_date', v_row.payment_date,
    'source', v_row.source,
    'month_label', coalesce(v_month.label, ''),
    'month_slug', coalesce(v_month.slug, ''),
    'member_email', coalesce(v_email, ''),
    'updated_at', v_row.updated_at,
    'updated_by_name', v_editor,
    'split_total', v_row.split_total,
    'payment_batch_id', v_row.payment_batch_id
  );
end;
$$;

revoke all on function public.contribution_payment_email_context(text, uuid)
  from public, anon, authenticated;
grant execute on function public.contribution_payment_email_context(text, uuid)
  to service_role;
