-- Virtual AR checkpoints: a clue solved by being at a place instead of typing a code.
--
-- Coordinates reuse clues.lat / clues.lng and the image reuses clues.media_url
-- (so the orphan-media cleanup keeps it). ar_config holds the rest:
--   { "radius": 20,                               -- metres
--     "object_type": "number" | "text" | "image",
--     "content": { "uk", "en", "de" } | null,     -- null for images
--     "button_label": { "uk", "en", "de" } | null }
--
-- clues.code stays mandatory: AR clues get a random one that is never shown.

alter table public.clues
  add column if not exists verification_type text not null default 'code',
  add column if not exists ar_config jsonb;

alter table public.clues
  add constraint clues_verification_type_check
    check (verification_type in ('code', 'ar_checkpoint')),
  add constraint clues_ar_checkpoint_check check (
    verification_type <> 'ar_checkpoint'
    or coalesce(
      lat between -90 and 90
      and lng between -180 and 180
      and (ar_config->>'radius')::float8 > 0
      and case ar_config->>'object_type'
            when 'image' then media_url is not null
            when 'text' then jsonb_typeof(ar_config->'content') = 'object'
            when 'number' then jsonb_typeof(ar_config->'content') = 'object'
            else false
          end,
      false
    )
  );

-- ── RPC: check_ar_checkpoint ─────────────────────────────────────────────────
-- Verifies the location, then completes the clue through check_clue_code so
-- progress, attempt log and quest completion have a single implementation.
--
-- Browser geolocation can be spoofed: this is a gameplay check, not proof of
-- physical presence. Submitted coordinates are not stored.

create or replace function public.check_ar_checkpoint(
  p_session_id uuid,
  p_clue_id    uuid,
  p_lat        float8,
  p_lng        float8,
  p_accuracy   float8,
  p_device_id  text
)
returns jsonb
language plpgsql
security definer set search_path = public
as $$
declare
  -- Metres. Keep in sync with MAX_ACCURACY_M in src/features/play/ar/geo.ts
  c_max_accuracy constant float8 := 50;
  v_session  sessions%rowtype;
  v_clue     clues%rowtype;
  v_distance float8;
begin
  select * into v_session from sessions where id = p_session_id for update;
  if not found then
    return jsonb_build_object('error', 'session_not_found');
  end if;

  -- Players have no accounts: access = the session's device or a team member's.
  if v_session.device_id is distinct from p_device_id
     and not exists (
       select 1 from team_members
        where session_id = v_session.id and device_id = p_device_id
     )
  then
    return jsonb_build_object('error', 'not_allowed');
  end if;

  select * into v_clue
    from clues where id = p_clue_id and quest_id = v_session.quest_id;
  if not found then
    return jsonb_build_object('error', 'clue_not_found');
  end if;

  -- The clue is named explicitly so a second tap (or a teammate's tap) can
  -- never be applied to the next clue.
  if v_clue."order" < v_session.current_clue then
    return jsonb_build_object('error', 'already_completed');
  end if;
  if v_clue."order" > v_session.current_clue then
    return jsonb_build_object('error', 'not_allowed');
  end if;

  if v_clue.verification_type <> 'ar_checkpoint' then
    return jsonb_build_object('error', 'wrong_verification_type');
  end if;

  -- "is not true" also rejects nulls
  if (p_lat between -90 and 90 and p_lng between -180 and 180 and p_accuracy >= 0) is not true then
    return jsonb_build_object('error', 'invalid_location');
  end if;
  if p_accuracy > c_max_accuracy then
    return jsonb_build_object('error', 'low_accuracy');
  end if;

  -- Haversine, metres
  v_distance := 2 * 6371000 * asin(least(1, sqrt(
    sin(radians(p_lat - v_clue.lat) / 2) ^ 2
    + cos(radians(v_clue.lat)) * cos(radians(p_lat))
      * sin(radians(p_lng - v_clue.lng) / 2) ^ 2
  )));
  if v_distance > (v_clue.ar_config->>'radius')::float8 then
    return jsonb_build_object('error', 'too_far');
  end if;

  return public.check_clue_code(p_session_id, v_clue.code, p_device_id);
end $$;

grant execute on function public.check_ar_checkpoint to anon, authenticated;

-- ── RPC: get_session — add verification_type + ar_config to the current clue ──

create or replace function public.get_session(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_session sessions%rowtype;
  v_quest   quests%rowtype;
  v_clue    record;
  v_total   int;
  v_wrongs  int;
begin
  select * into v_session from sessions where id = p_session_id;
  if not found then return jsonb_build_object('error', 'session_not_found'); end if;

  select * into v_quest from quests where id = v_session.quest_id;

  select count(*) into v_total from clues where quest_id = v_session.quest_id;

  select c.id, c."order", c.title, c.content, c.hint, c.found_label,
         c.location_name, c.lat, c.lng, c.media_url,
         c.verification_type, c.ar_config
    into v_clue
    from clues c
   where c.quest_id = v_session.quest_id and c."order" = v_session.current_clue;

  select count(*) into v_wrongs from attempt_log
   where session_id = p_session_id
     and clue_order = v_session.current_clue
     and is_correct = false;

  return jsonb_build_object(
    'session_id',           v_session.id,
    'quest_id',             v_session.quest_id,
    'quest_slug',           v_quest.slug,
    'quest_title',          v_quest.title,
    'quest_intro',          v_quest.intro,
    'nickname',             v_session.nickname,
    'lang',                 v_session.lang,
    'current_clue',         v_session.current_clue,
    'total_clues',          v_total,
    'started_at',           v_session.started_at,
    'finished_at',          v_session.finished_at,
    'clue',                 to_jsonb(v_clue),
    'wrongs_on_clue',       v_wrongs,
    'hint_available',       v_wrongs >= v_quest.attempts_before_hint,
    'attempts_before_hint', v_quest.attempts_before_hint
  );
end $$;

grant execute on function public.get_session to anon;
