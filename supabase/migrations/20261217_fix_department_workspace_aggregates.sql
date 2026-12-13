-- The workspace totals were nested inside jsonb_agg, which Postgres rejects.
-- Safe to run after 20261216_department_contributions.sql.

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
