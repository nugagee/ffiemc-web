-- Allow the media code of conduct feature on admin accounts.

create or replace function public._sanitize_permissions(p_permissions jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v jsonb := '{}'::jsonb;
  v_pages jsonb := '{}'::jsonb;
  v_page text;
  v_section text;
  v_feature text;
  v_page_src jsonb;
  v_sec_src jsonb;
  v_feat_src jsonb;
  v_sections jsonb;
  v_access boolean;
  v_edit boolean;
  v_delete boolean;
  v_view boolean;
  v_catalog jsonb := '{
    "home": ["hero","announcements","monthWelcome","facebookLive","welcome","stats","eventsPreview","sermonsPreview","blogPreview","ministriesPreview","cta","testimoniesPreview","social"],
    "about": ["hero","mission","values","doctrines","catechism","history","pastor","visit"],
    "services": ["hero","times","programmes","expect","guidelines","cta"],
    "leadership": ["hero","team","youthEscos","departments","values","cta"],
    "ministries": ["hero","network","departments","bibleSchool","list"],
    "events": ["hero","list"],
    "sermons": ["hero","list"],
    "testimonies": ["hero","list"],
    "blog": ["hero","posts"],
    "contact": ["hero","church","hours"],
    "prayer": ["hero","categories","inbox","pastors"],
    "join": ["hero"],
    "donate": ["hero","purposes","accounts"],
    "privacy": ["hero","sections"],
    "terms": ["hero","sections"]
  }'::jsonb;
  v_features text[] := array[
    'overview', 'visitors', 'contacts', 'experience_surveys', 'banners',
    'program_types', 'programs', 'church_branches', 'church_roles', 'member_notifications',
    'program_registrations', 'volunteer_applications', 'church_members', 'form_dropdowns',
    'approvals', 'church_meetings', 'utilities', 'fire_buddy', 'social_media_contributions', 'department_contributions', 'media_conduct'
  ];
begin
  if p_permissions is null or jsonb_typeof(p_permissions) <> 'object' then
    return jsonb_build_object(
      'overview', jsonb_build_object('view', false),
      'visitors', jsonb_build_object('view', false),
      'contacts', jsonb_build_object('view', false, 'edit', false, 'delete', false),
      'experience_surveys', jsonb_build_object('view', false, 'edit', false, 'delete', false),
      'pages', '{}'::jsonb
    );
  end if;

  foreach v_feature in array v_features
  loop
    v_feat_src := coalesce(p_permissions->v_feature, '{}'::jsonb);
    if v_feature in ('overview', 'visitors') then
      v := v || jsonb_build_object(
        v_feature,
        jsonb_build_object(
          'view', coalesce((v_feat_src->>'view')::boolean, false)
        )
      );
    elsif v_feature in ('form_dropdowns', 'approvals', 'fire_buddy') then
      v_edit := coalesce((v_feat_src->>'edit')::boolean, false);
      v_view := coalesce((v_feat_src->>'view')::boolean, false) or v_edit;
      v := v || jsonb_build_object(
        v_feature,
        jsonb_build_object('view', v_view, 'edit', v_edit)
      );
    else
      v_edit := coalesce((v_feat_src->>'edit')::boolean, false);
      v_delete := coalesce((v_feat_src->>'delete')::boolean, false);
      if v_delete then v_edit := true; end if;
      v_view := coalesce((v_feat_src->>'view')::boolean, false) or v_edit or v_delete;
      v := v || jsonb_build_object(
        v_feature,
        jsonb_build_object('view', v_view, 'edit', v_edit, 'delete', v_delete)
      );
    end if;
  end loop;

  for v_page in select jsonb_object_keys(v_catalog)
  loop
    v_page_src := coalesce(p_permissions->'pages'->v_page, '{}'::jsonb);
    v_sections := '{}'::jsonb;
    v_access := coalesce((v_page_src->>'access')::boolean, false);

    for v_section in select jsonb_array_elements_text(v_catalog->v_page)
    loop
      v_sec_src := coalesce(v_page_src->'sections'->v_section, '{}'::jsonb);
      v_edit := coalesce((v_sec_src->>'edit')::boolean, false);
      v_delete := coalesce((v_sec_src->>'delete')::boolean, false);
      if v_delete then v_edit := true; end if;
      if v_edit or v_delete then v_access := true; end if;
      v_sections := v_sections || jsonb_build_object(
        v_section,
        jsonb_build_object('edit', v_edit, 'delete', v_delete)
      );
    end loop;

    if v_page = 'home' then
      if coalesce((p_permissions->'hero'->>'edit')::boolean, false) then
        v_sections := jsonb_set(v_sections, '{hero,edit}', 'true'::jsonb);
        v_access := true;
      end if;
      if coalesce((p_permissions->'hero'->>'delete')::boolean, false) then
        v_sections := jsonb_set(v_sections, '{hero,delete}', 'true'::jsonb);
        v_access := true;
      end if;
      if coalesce((p_permissions->'website'->>'edit')::boolean, false) then
        v_sections := jsonb_set(v_sections, '{welcome,edit}', 'true'::jsonb);
        v_access := true;
      end if;
    elsif v_page = 'blog' and coalesce((p_permissions->'blog'->>'edit')::boolean, false) then
      v_sections := jsonb_set(v_sections, '{posts,edit}', 'true'::jsonb); v_access := true;
    elsif v_page = 'events' and coalesce((p_permissions->'events'->>'edit')::boolean, false) then
      v_sections := jsonb_set(v_sections, '{list,edit}', 'true'::jsonb); v_access := true;
    elsif v_page = 'sermons' and coalesce((p_permissions->'sermons'->>'edit')::boolean, false) then
      v_sections := jsonb_set(v_sections, '{list,edit}', 'true'::jsonb); v_access := true;
    elsif v_page = 'ministries' and coalesce((p_permissions->'ministries'->>'edit')::boolean, false) then
      v_sections := jsonb_set(v_sections, '{list,edit}', 'true'::jsonb); v_access := true;
    elsif v_page = 'testimonies' and coalesce((p_permissions->'testimonies'->>'edit')::boolean, false) then
      v_sections := jsonb_set(v_sections, '{list,edit}', 'true'::jsonb); v_access := true;
    elsif v_page = 'prayer' and coalesce((p_permissions->'prayers'->>'edit')::boolean, false) then
      v_sections := jsonb_set(v_sections, '{inbox,edit}', 'true'::jsonb); v_access := true;
    elsif v_page = 'contact' and coalesce((p_permissions->'website'->>'edit')::boolean, false) then
      v_sections := jsonb_set(v_sections, '{church,edit}', 'true'::jsonb); v_access := true;
    end if;

    v_pages := v_pages || jsonb_build_object(
      v_page,
      jsonb_build_object('access', v_access, 'sections', v_sections)
    );
  end loop;

  return v || jsonb_build_object('pages', v_pages);
end;
$$;

create or replace function public._has_perm(p_admin public.admins, p_feature text, p_action text)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  v_page text;
  v_section text;
  v_pages jsonb;
  v_sec jsonb;
  v_legacy text;
begin
  if p_admin.role = 'superadmin' then return true; end if;
  if p_feature is null or p_action is null then return false; end if;

  if p_feature in (
    'overview', 'visitors', 'contacts', 'experience_surveys',
    'program_types', 'programs', 'program_registrations', 'church_roles', 'church_members',
    'church_branches', 'member_notifications', 'volunteer_applications', 'banners',
    'approvals', 'church_meetings', 'form_dropdowns', 'utilities', 'fire_buddy',
    'social_media_contributions',
    'department_contributions',
    'media_conduct'
  ) then
    if p_action = 'view' then
      return coalesce((p_admin.permissions -> p_feature ->> 'view')::boolean, false)
          or coalesce((p_admin.permissions -> p_feature ->> 'edit')::boolean, false)
          or coalesce((p_admin.permissions -> p_feature ->> 'delete')::boolean, false);
    end if;
    return coalesce((p_admin.permissions -> p_feature ->> p_action)::boolean, false);
  end if;

  v_pages := coalesce(p_admin.permissions -> 'pages', '{}'::jsonb);

  if position('.' in p_feature) > 0 then
    v_page := split_part(p_feature, '.', 1);
    v_section := split_part(p_feature, '.', 2);
    v_sec := v_pages -> v_page -> 'sections' -> v_section;
    if p_action = 'view' then
      if coalesce((v_pages -> v_page ->> 'access')::boolean, false)
        or coalesce((v_sec ->> 'edit')::boolean, false)
        or coalesce((v_sec ->> 'delete')::boolean, false) then
        return true;
      end if;
    elsif coalesce((v_sec ->> p_action)::boolean, false) then
      return true;
    end if;

    v_legacy := case p_feature
      when 'home.hero' then 'hero'
      when 'blog.posts' then 'blog'
      when 'events.list' then 'events'
      when 'sermons.list' then 'sermons'
      when 'ministries.list' then 'ministries'
      when 'testimonies.list' then 'testimonies'
      when 'prayer.inbox' then 'prayers'
      when 'contact.church' then 'website'
      when 'home.welcome' then 'website'
      when 'services.times' then 'website'
      else null
    end;
    if v_legacy is not null then
      if p_action = 'view' then
        return coalesce((p_admin.permissions -> v_legacy ->> 'view')::boolean, false)
            or coalesce((p_admin.permissions -> v_legacy ->> 'edit')::boolean, false)
            or coalesce((p_admin.permissions -> v_legacy ->> 'delete')::boolean, false);
      end if;
      return coalesce((p_admin.permissions -> v_legacy ->> p_action)::boolean, false);
    end if;
    return false;
  end if;

  return false;
end;
$$;

grant execute on function public._sanitize_permissions(jsonb) to anon, authenticated;
