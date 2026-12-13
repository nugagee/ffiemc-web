-- Pay up to three months ahead, and skip months this person has already settled.
-- Safe to re-run after 20261213_contribution_split_payments.sql.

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
