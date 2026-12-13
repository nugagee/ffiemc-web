-- Department contributions: one setup an admin can reuse for Youth and later departments.
-- The public list is the church registration roster for the department's team, plus people who type their name.

create table if not exists public.contribution_departments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  roster_team text not null default '',
  description text not null default '',
  accent text not null default 'amber',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.department_contribution_months (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.contribution_departments(id) on delete cascade,
  label text not null,
  year integer not null,
  month integer not null check (month between 1 and 12),
  slug text not null,
  intro text not null default '',
  target_amount numeric(12,2),
  is_open boolean not null default true,
  report_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (department_id, year, month),
  unique (department_id, slug)
);

create table if not exists public.department_contribution_roster (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.contribution_departments(id) on delete cascade,
  church_member_id uuid references public.church_members(id) on delete set null,
  full_name text not null,
  email text not null default '',
  phone text not null default '',
  role_label text not null default 'Member',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists department_roster_member_uidx
  on public.department_contribution_roster (department_id, church_member_id)
  where church_member_id is not null;

create index if not exists department_roster_name_idx
  on public.department_contribution_roster (department_id, lower(full_name));

create table if not exists public.department_contributions (
  id uuid primary key default gen_random_uuid(),
  month_id uuid not null references public.department_contribution_months(id) on delete cascade,
  roster_id uuid references public.department_contribution_roster(id) on delete set null,
  full_name text not null,
  amount numeric(12,2) not null check (amount > 0),
  note text not null default '',
  source text not null default 'public' check (source in ('public', 'admin')),
  receipt_url text not null default '',
  payment_date date,
  payment_batch_id uuid,
  split_total numeric(12,2),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists department_contributions_roster_month_uidx
  on public.department_contributions (month_id, roster_id)
  where roster_id is not null;

create index if not exists department_contributions_month_idx
  on public.department_contributions (month_id, created_at desc);

alter table public.contribution_departments enable row level security;
alter table public.department_contribution_months enable row level security;
alter table public.department_contribution_roster enable row level security;
alter table public.department_contributions enable row level security;

create or replace function public._dept_slugify(p_text text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v text := lower(trim(coalesce(p_text, '')));
begin
  v := regexp_replace(v, '[^a-z0-9]+', '-', 'g');
  v := regexp_replace(v, '(^-|-$)', '', 'g');
  if v = '' then v := 'department'; end if;
  return v;
end;
$$;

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

  -- Existing rows keep the name, email, phone, and role an admin last saved.
end;
$$;

revoke all on function public._sync_department_roster(uuid) from public, anon, authenticated;

create or replace function public._ensure_department_contribution_month(
  p_department_id uuid,
  p_year integer,
  p_month integer
)
returns public.department_contribution_months
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.department_contribution_months%rowtype;
  v_label text;
  v_name text;
  v_slug text;
begin
  if p_year is null or p_year < 2000 or p_year > 2100 or p_month is null or p_month < 1 or p_month > 12 then
    raise exception 'Invalid month';
  end if;

  select * into v_row
  from public.department_contribution_months
  where department_id = p_department_id and year = p_year and month = p_month;
  if found then
    return v_row;
  end if;

  v_label := trim(to_char(make_date(p_year, p_month, 1), 'FMMonth YYYY'));
  v_name := trim(to_char(make_date(p_year, p_month, 1), 'FMMonth'));
  v_slug := public._dept_slugify(v_name);
  if exists (
    select 1 from public.department_contribution_months
    where department_id = p_department_id and slug = v_slug
  ) then
    v_slug := public._dept_slugify(v_name || '-' || p_year::text);
  end if;

  insert into public.department_contribution_months (department_id, label, year, month, slug, is_open, report_public)
  values (p_department_id, v_label, p_year, p_month, v_slug, true, true)
  on conflict (department_id, year, month) do nothing;

  select * into v_row
  from public.department_contribution_months
  where department_id = p_department_id and year = p_year and month = p_month;
  if not found then
    raise exception 'Could not open that contribution month';
  end if;
  return v_row;
end;
$$;

revoke all on function public._ensure_department_contribution_month(uuid, integer, integer)
  from public, anon, authenticated;

create or replace function public._register_department_roster(
  p_department_id uuid,
  p_full_name text,
  p_email text,
  p_phone text
)
returns public.department_contribution_roster
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_full_name, ''));
  v_email text := lower(trim(coalesce(p_email, '')));
  v_phone text := trim(coalesce(p_phone, ''));
  v_row public.department_contribution_roster%rowtype;
begin
  if length(v_name) < 2 then raise exception 'Enter your full name'; end if;
  if length(v_name) > 120 then raise exception 'Name is too long'; end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid email address';
  end if;
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then
    raise exception 'Enter a phone number';
  end if;

  if exists (
    select 1 from public.department_contribution_roster
    where department_id = p_department_id and lower(trim(full_name)) = lower(v_name)
  ) then
    raise exception 'This name is already on the list. Choose it from the dropdown.';
  end if;

  if exists (
    select 1 from public.department_contribution_roster
    where department_id = p_department_id and lower(trim(email)) = v_email and trim(email) <> ''
  ) then
    raise exception 'This email is already registered. Choose your name from the list.';
  end if;

  insert into public.department_contribution_roster (
    department_id, full_name, email, phone, role_label, is_active
  ) values (
    p_department_id, v_name, v_email, v_phone, 'Member', true
  )
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public._register_department_roster(uuid, text, text, text)
  from public, anon, authenticated;

create or replace function public._apply_department_contribution_split(
  p_roster_id uuid,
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
  v_person public.department_contribution_roster%rowtype;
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
  v_month public.department_contribution_months%rowtype;
  v_existing public.department_contributions%rowtype;
  v_row public.department_contributions%rowtype;
  v_batch uuid;
  v_split_total numeric;
  v_count integer;
  v_action text;
  v_prev numeric;
  v_paid_before boolean;
  v_results jsonb := '[]'::jsonb;
  v_source text := case when p_source = 'admin' then 'admin' else 'public' end;
begin
  if p_roster_id is null then raise exception 'Choose your name or register'; end if;
  select * into v_person
  from public.department_contribution_roster
  where id = p_roster_id and is_active = true;
  if not found then raise exception 'Name not found'; end if;
  v_name := v_person.full_name;

  if p_total is null or p_total <= 0 then raise exception 'Please enter the total amount you sent'; end if;
  if v_receipt <> '' and position('http' in lower(v_receipt)) <> 1 then raise exception 'Invalid receipt URL'; end if;
  if jsonb_typeof(coalesce(p_allocations, 'null'::jsonb)) <> 'array' then raise exception 'Choose at least one month'; end if;

  for v_item in select value from jsonb_array_elements(p_allocations)
  loop
    v_month_id := nullif(v_item->>'month_id', '')::uuid;
    if v_month_id is null then
      v_month := public._ensure_department_contribution_month(
        v_person.department_id,
        nullif(v_item->>'year', '')::integer,
        nullif(v_item->>'month', '')::integer
      );
      v_month_id := v_month.id;
    else
      select * into v_month
      from public.department_contribution_months
      where id = v_month_id and department_id = v_person.department_id;
      if not found then raise exception 'Month not found'; end if;
    end if;
    if v_month_id = any(v_seen) then raise exception 'Each month can only be selected once'; end if;
    v_seen := v_seen || v_month_id;
    v_amount := round(nullif(v_item->>'amount', '')::numeric, 2);
    if v_amount is null or v_amount <= 0 then raise exception 'Each month needs an amount greater than 0'; end if;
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
    select * into v_existing
    from public.department_contributions
    where month_id = v_month_id and roster_id = p_roster_id
    order by created_at desc
    limit 1;
    v_paid_before := found;
    v_prev := case when found then v_existing.amount else null end;

    if v_paid_before then
      v_action := 'updated';
      update public.department_contributions set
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
      insert into public.department_contributions (
        month_id, roster_id, full_name, amount, note, source,
        receipt_url, payment_date, payment_batch_id, split_total, updated_by
      ) values (
        v_month_id, p_roster_id, v_name, v_amount, v_note, v_source,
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
    'email', v_person.email,
    'phone', v_person.phone,
    'roster_id', v_person.id,
    'total', round(p_total, 2),
    'payment_date', v_paid_on,
    'receipt_url', v_receipt,
    'note', v_note,
    'batch_id', v_batch,
    'allocations', v_results
  );
end;
$$;

revoke all on function public._apply_department_contribution_split(uuid, numeric, text, text, date, jsonb, text, uuid)
  from public, anon, authenticated;

create or replace function public.public_get_department_contribution_month(
  p_department_slug text,
  p_month_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dept public.contribution_departments%rowtype;
  v_month public.department_contribution_months%rowtype;
  v_members jsonb;
  v_total numeric;
  v_count integer;
begin
  select * into v_dept
  from public.contribution_departments
  where slug = lower(trim(p_department_slug)) and is_active = true;
  if not found then raise exception 'Contribution page not found'; end if;

  perform public._sync_department_roster(v_dept.id);

  select * into v_month
  from public.department_contribution_months
  where department_id = v_dept.id and slug = lower(trim(p_month_slug));
  if not found then raise exception 'Contribution month not found'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'full_name', r.full_name,
    'role_label', r.role_label,
    'paid', c.id is not null,
    'amount', c.amount
  ) order by r.full_name), '[]'::jsonb)
  into v_members
  from public.department_contribution_roster r
  left join public.department_contributions c
    on c.roster_id = r.id and c.month_id = v_month.id
  where r.department_id = v_dept.id and r.is_active = true;

  select coalesce(sum(amount), 0), count(*) into v_total, v_count
  from public.department_contributions where month_id = v_month.id;

  return jsonb_build_object(
    'department', jsonb_build_object(
      'id', v_dept.id,
      'name', v_dept.name,
      'slug', v_dept.slug,
      'description', v_dept.description,
      'accent', v_dept.accent,
      'roster_team', v_dept.roster_team
    ),
    'month', jsonb_build_object(
      'id', v_month.id,
      'label', v_month.label,
      'year', v_month.year,
      'month', v_month.month,
      'slug', v_month.slug,
      'intro', v_month.intro,
      'target_amount', v_month.target_amount,
      'is_open', v_month.is_open,
      'report_public', v_month.report_public
    ),
    'members', v_members,
    'summary', jsonb_build_object('total_raised', v_total, 'contribution_count', v_count)
  );
end;
$$;

grant execute on function public.public_get_department_contribution_month(text, text) to anon, authenticated;

create or replace function public.public_department_payment_calendar(
  p_department_slug text,
  p_month_slug text,
  p_roster_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_dept public.contribution_departments%rowtype;
  v_page public.department_contribution_months%rowtype;
  v_months jsonb;
begin
  select * into v_dept from public.contribution_departments
  where slug = lower(trim(p_department_slug)) and is_active = true;
  if not found then raise exception 'Contribution page not found'; end if;
  select * into v_page from public.department_contribution_months
  where department_id = v_dept.id and slug = lower(trim(p_month_slug));
  if not found then raise exception 'Contribution month not found'; end if;

  select coalesce(jsonb_agg(q.item order by q.year, q.month), '[]'::jsonb)
  into v_months
  from (
    select m.year, m.month, jsonb_build_object(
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
      'amount', c.amount
    ) as item
    from public.department_contribution_months m
    left join lateral (
      select c.id, c.amount
      from public.department_contributions c
      where c.month_id = m.id and p_roster_id is not null and c.roster_id = p_roster_id
      order by c.created_at desc
      limit 1
    ) c on true
    where m.department_id = v_dept.id
  ) q;

  return jsonb_build_object('page_month_id', v_page.id, 'months', v_months);
end;
$$;

grant execute on function public.public_department_payment_calendar(text, text, uuid) to anon, authenticated;

create or replace function public.submit_department_contribution_split(
  p_department_slug text,
  p_month_slug text,
  p_roster_id uuid default null,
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
  v_dept public.contribution_departments%rowtype;
  v_page public.department_contribution_months%rowtype;
  v_person public.department_contribution_roster%rowtype;
  v_roster_id uuid := p_roster_id;
  v_registered boolean := false;
  v_result jsonb;
begin
  select * into v_dept from public.contribution_departments
  where slug = lower(trim(p_department_slug)) and is_active = true;
  if not found then raise exception 'Contribution page not found'; end if;
  select * into v_page from public.department_contribution_months
  where department_id = v_dept.id and slug = lower(trim(p_month_slug));
  if not found then raise exception 'Contribution month not found'; end if;
  if not v_page.is_open then raise exception 'This month is not accepting payments'; end if;

  if v_roster_id is null and p_register is not null and jsonb_typeof(p_register) = 'object' then
    v_person := public._register_department_roster(
      v_dept.id,
      p_register->>'full_name',
      p_register->>'email',
      p_register->>'phone'
    );
    v_roster_id := v_person.id;
    v_registered := true;
  end if;

  v_result := public._apply_department_contribution_split(
    v_roster_id, p_total, p_note, p_receipt_url, p_payment_date, p_allocations, 'public', null
  );
  return v_result || jsonb_build_object(
    'registered', v_registered,
    'department_name', v_dept.name,
    'department_slug', v_dept.slug
  );
end;
$$;

grant execute on function public.submit_department_contribution_split(text, text, uuid, numeric, text, text, date, jsonb, jsonb)
  to anon, authenticated;

create or replace function public.public_get_department_contribution_report(
  p_department_slug text,
  p_month_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_page jsonb;
  v_rows jsonb;
begin
  v_page := public.public_get_department_contribution_month(p_department_slug, p_month_slug);
  if coalesce((v_page->'month'->>'report_public')::boolean, false) = false then
    raise exception 'This report is not public';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'full_name', c.full_name,
    'amount', c.amount,
    'payment_date', c.payment_date
  ) order by c.full_name), '[]'::jsonb)
  into v_rows
  from public.department_contributions c
  where c.month_id = (v_page->'month'->>'id')::uuid;
  return v_page || jsonb_build_object('payments', v_rows);
end;
$$;

grant execute on function public.public_get_department_contribution_report(text, text) to anon, authenticated;

create or replace function public.admin_list_contribution_departments(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._require_permission(p_token, 'department_contributions', 'view');
  return coalesce((
    select jsonb_agg(to_jsonb(d) order by d.name)
    from public.contribution_departments d
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.admin_list_contribution_departments(text) to anon, authenticated;

create or replace function public.admin_upsert_contribution_department(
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
  v_row public.contribution_departments%rowtype;
  v_name text := trim(coalesce(p_data->>'name', ''));
  v_slug text := public._dept_slugify(coalesce(nullif(trim(p_data->>'slug'), ''), v_name));
  v_accent text := lower(trim(coalesce(p_data->>'accent', 'amber')));
begin
  perform public._require_permission(p_token, 'department_contributions', 'edit');
  if length(v_name) < 2 then raise exception 'Department name is required'; end if;
  if v_accent not in ('amber', 'red', 'emerald', 'sky', 'violet') then v_accent := 'amber'; end if;

  if p_id is null then
    insert into public.contribution_departments (name, slug, roster_team, description, accent, is_active)
    values (
      v_name,
      v_slug,
      trim(coalesce(p_data->>'roster_team', '')),
      trim(coalesce(p_data->>'description', '')),
      v_accent,
      coalesce((p_data->>'is_active')::boolean, true)
    )
    returning * into v_row;
    perform public._ensure_department_contribution_month(
      v_row.id,
      extract(year from current_date)::integer,
      extract(month from current_date)::integer
    );
  else
    update public.contribution_departments set
      name = v_name,
      slug = v_slug,
      roster_team = trim(coalesce(p_data->>'roster_team', roster_team)),
      description = trim(coalesce(p_data->>'description', description)),
      accent = v_accent,
      is_active = coalesce((p_data->>'is_active')::boolean, is_active),
      updated_at = now()
    where id = p_id
    returning * into v_row;
    if not found then raise exception 'Department not found'; end if;
  end if;
  perform public._sync_department_roster(v_row.id);
  return to_jsonb(v_row);
end;
$$;

grant execute on function public.admin_upsert_contribution_department(text, uuid, jsonb) to anon, authenticated;

create or replace function public.admin_upsert_department_contribution_month(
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
  v_row public.department_contribution_months%rowtype;
  v_dept uuid := nullif(p_data->>'department_id', '')::uuid;
  v_year integer := nullif(p_data->>'year', '')::integer;
  v_month integer := nullif(p_data->>'month', '')::integer;
  v_label text;
begin
  perform public._require_permission(p_token, 'department_contributions', 'edit');
  if p_id is null then
    if v_dept is null then raise exception 'Department is required'; end if;
    v_row := public._ensure_department_contribution_month(v_dept, v_year, v_month);
    v_label := coalesce(nullif(trim(p_data->>'label'), ''), v_row.label);
    update public.department_contribution_months set
      label = v_label,
      intro = coalesce(p_data->>'intro', intro),
      target_amount = nullif(p_data->>'target_amount', '')::numeric,
      is_open = coalesce((p_data->>'is_open')::boolean, is_open),
      report_public = coalesce((p_data->>'report_public')::boolean, report_public),
      updated_at = now()
    where id = v_row.id
    returning * into v_row;
  else
    update public.department_contribution_months set
      label = coalesce(nullif(trim(p_data->>'label'), ''), label),
      intro = coalesce(p_data->>'intro', intro),
      target_amount = case when p_data ? 'target_amount' then nullif(p_data->>'target_amount', '')::numeric else target_amount end,
      is_open = coalesce((p_data->>'is_open')::boolean, is_open),
      report_public = coalesce((p_data->>'report_public')::boolean, report_public),
      updated_at = now()
    where id = p_id
    returning * into v_row;
    if not found then raise exception 'Month not found'; end if;
  end if;
  return to_jsonb(v_row);
end;
$$;

grant execute on function public.admin_upsert_department_contribution_month(text, uuid, jsonb) to anon, authenticated;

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
  v_by_month jsonb;
  v_by_person jsonb;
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
    'contribution_count', coalesce(s.count, 0)
  ) order by m.year desc, m.month desc), '[]'::jsonb)
  into v_months
  from public.department_contribution_months m
  left join lateral (
    select sum(amount) as total, count(*) as count
    from public.department_contributions c where c.month_id = m.id
  ) s on true
  where m.department_id = p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'full_name', r.full_name,
    'email', r.email,
    'phone', r.phone,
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
    'created_at', c.created_at
  ) order by coalesce(c.payment_date, c.created_at::date) desc, c.full_name), '[]'::jsonb)
  into v_payments
  from public.department_contributions c
  join public.department_contribution_months m on m.id = c.month_id
  where m.department_id = p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'label', q.label, 'year', q.year, 'month', q.month, 'total', q.total, 'count', q.count
  ) order by q.year, q.month), '[]'::jsonb)
  into v_by_month
  from (
    select m.label, m.year, m.month, coalesce(sum(c.amount), 0) as total, count(c.id) as count
    from public.department_contribution_months m
    left join public.department_contributions c on c.month_id = m.id
    where m.department_id = p_id
    group by m.id, m.label, m.year, m.month
  ) q;

  select coalesce(jsonb_agg(jsonb_build_object(
    'full_name', q.full_name,
    'total', q.total,
    'payments', q.payments
  ) order by q.total desc, q.full_name), '[]'::jsonb)
  into v_by_person
  from (
    select r.full_name, coalesce(sum(c.amount), 0) as total, count(c.id) as payments
    from public.department_contribution_roster r
    left join public.department_contributions c on c.roster_id = r.id
    left join public.department_contribution_months m on m.id = c.month_id and m.department_id = p_id
    where r.department_id = p_id and r.is_active
    group by r.id, r.full_name
  ) q;

  return jsonb_build_object(
    'department', to_jsonb(v_dept),
    'months', v_months,
    'people', v_people,
    'payments', v_payments,
    'analytics', jsonb_build_object('by_month', v_by_month, 'by_person', v_by_person)
  );
end;
$$;

grant execute on function public.admin_get_department_contribution_workspace(text, uuid) to anon, authenticated;

create or replace function public.admin_record_department_contribution_split(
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
  v_dept_id uuid := nullif(p_data->>'department_id', '')::uuid;
  v_roster uuid := nullif(p_data->>'roster_id', '')::uuid;
  v_person public.department_contribution_roster%rowtype;
  v_registered boolean := false;
  v_paid date;
  v_result jsonb;
begin
  v_admin := public._require_permission(p_token, 'department_contributions', 'edit');
  if v_dept_id is null then raise exception 'Department is required'; end if;
  if nullif(trim(coalesce(p_data->>'payment_date', '')), '') is not null then
    v_paid := (p_data->>'payment_date')::date;
  else
    v_paid := current_date;
  end if;

  if v_roster is null and p_data->'register' is not null and jsonb_typeof(p_data->'register') = 'object' then
    v_person := public._register_department_roster(
      v_dept_id,
      p_data->'register'->>'full_name',
      p_data->'register'->>'email',
      p_data->'register'->>'phone'
    );
    v_roster := v_person.id;
    v_registered := true;
  end if;

  v_result := public._apply_department_contribution_split(
    v_roster,
    nullif(p_data->>'total', '')::numeric,
    coalesce(p_data->>'note', ''),
    coalesce(p_data->>'receipt_url', ''),
    v_paid,
    coalesce(p_data->'allocations', '[]'::jsonb),
    'admin',
    v_admin.id
  );
  return v_result || jsonb_build_object('registered', v_registered);
end;
$$;

grant execute on function public.admin_record_department_contribution_split(text, jsonb) to anon, authenticated;

create or replace function public.admin_delete_department_contribution(p_token text, p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._require_permission(p_token, 'department_contributions', 'delete');
  delete from public.department_contributions where id = p_id;
  return true;
end;
$$;

grant execute on function public.admin_delete_department_contribution(text, uuid) to anon, authenticated;

insert into public.contribution_departments (name, slug, roster_team, description, accent)
values (
  'Youth',
  'youth',
  'Youth',
  'Monthly youth contribution. One transfer can cover a past month still due, this month, or up to three months ahead.',
  'amber'
)
on conflict (slug) do nothing;

insert into public.department_contribution_months (department_id, label, year, month, slug, intro, is_open, report_public)
select d.id, 'December 2026', 2026, 12, 'december',
  'Confirm your youth contribution after sending your payment. One transfer can cover this month, a past month still due, or a month ahead.',
  true, true
from public.contribution_departments d
where d.slug = 'youth'
on conflict (department_id, year, month) do nothing;
