-- ============================================================
--  LOL CUSTOM — 실시간 반영 (Supabase Realtime)
-- ------------------------------------------------------------
--  실행 위치 : Supabase 대시보드 → SQL Editor → 아래 내용 전체 붙여넣고 RUN
--  실행 횟수 : 여러 번 실행해도 안전합니다. (idempotent — 이미 추가된
--              테이블은 건너뛰고 안내만 남깁니다)
--
--  하는 일
--    supabase_realtime publication 에 아래 7개 테이블을 추가합니다.
--      players · affiliations · matches · match_sets
--      mvp_votes · custom_events · custom_event_signups
--
--    → 누군가 저장하면 다른 사람 화면에 새로고침 없이 0.1초 안에 반영됩니다.
--
--  이 패치를 실행하지 않아도 앱은 4초 자동 동기화로 최신 상태를 유지합니다.
--  (헤더 표시가 ● 실시간 → ● 자동 동기화 로 바뀔 뿐, 기능은 그대로입니다.)
--
--  기존 데이터는 전혀 건드리지 않습니다. (publication 멤버십만 추가)
-- ============================================================

do $$
declare
  tbl      text;
  realtime_tables text[] := array[
    'players',
    'affiliations',
    'matches',
    'match_sets',
    'mvp_votes',
    'custom_events',
    'custom_event_signups'
  ];
begin
  -- Realtime 이 꺼져 있는 프로젝트라면 publication 자체가 없습니다.
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'supabase_realtime publication 이 없습니다. Supabase 대시보드 → Database → Replication 에서 Realtime 을 켜 주세요. (앱은 4초 자동 동기화로 계속 동작합니다)';
    return;
  end if;

  foreach tbl in array realtime_tables loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', tbl);
      raise notice '% 테이블을 실시간 구독에 추가했습니다.', tbl;
    exception
      when duplicate_object then
        raise notice '% 테이블은 이미 실시간 구독에 있습니다. (건너뜀)', tbl;
      when undefined_table then
        raise notice '% 테이블이 없습니다. schema.sql 을 먼저 실행한 뒤 다시 실행해 주세요. (건너뜀)', tbl;
    end;
  end loop;
end $$;

-- ------------------------------------------------------------
--  확인 (선택) — 아래 표에 7개 테이블이 모두 보이면 정상입니다.
-- ------------------------------------------------------------
-- select schemaname, tablename
--   from pg_publication_tables
--  where pubname = 'supabase_realtime'
--  order by tablename;
