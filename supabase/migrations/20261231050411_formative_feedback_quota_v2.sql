-- Additive, independent practice quota. Legacy RPCs and settings remain intact for rollback.
-- Stores only counters, tickets and timestamps. Never writing, feedback, marks or task text.
alter table private.feedback_settings
  add column if not exists formative_neuron_limit integer not null default 0 check (formative_neuron_limit between 0 and 10000),
  add column if not exists formative_request_limit integer not null default 10 check (formative_request_limit between 0 and 10000),
  add column if not exists formative_daily_limit smallint not null default 2 check (formative_daily_limit between 1 and 50);
alter table private.feedback_quota_usage
  add column if not exists formative_reserved_neurons integer not null default 0 check (formative_reserved_neurons between 0 and 10000);
create table if not exists private.feedback_formative_budget (
  usage_day date primary key,
  neurons integer not null default 0 check(neurons >= 0),
  attempts integer not null default 0 check(attempts >= 0)
);
alter table private.feedback_formative_budget enable row level security;
revoke all on private.feedback_formative_budget from public, anon, authenticated;

create or replace function public.begin_student_feedback_v2(p_secret text,p_student_id uuid,p_neurons integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz:=clock_timestamp();
  v_day date:=(v_now at time zone 'utc')::date;
  v_midnight timestamptz:=(v_day+1)::timestamp at time zone 'utc';
  s private.feedback_settings%rowtype;
  u private.feedback_quota_usage%rowtype;
  v_ticket uuid:=gen_random_uuid();
  v_reserved integer;
begin
  if p_student_id is null or not private.feedback_secret_ok(p_secret) or p_neurons is null or p_neurons not between 1 and 10000 then
    return jsonb_build_object('allowed',false,'reason','not_available');
  end if;
  if not exists(select 1 from public.profiles p where p.id=p_student_id and p.role='student' and p.active and not p.must_change_password) then
    return jsonb_build_object('allowed',false,'reason','not_available');
  end if;
  select * into s from private.feedback_settings where id;
  if s.mode='off' or (s.mode='pilot' and not exists(select 1 from private.feedback_pilot_students p where p.student_id=p_student_id)) then
    return jsonb_build_object('allowed',false,'reason','not_available');
  end if;
  insert into private.feedback_quota_usage(student_id,usage_day) values(p_student_id,v_day) on conflict(student_id) do nothing;
  select * into u from private.feedback_quota_usage where student_id=p_student_id for update;
  if u.usage_day<>v_day then u.used:=0; u.refunds:=0; end if;
  if u.in_flight_until>v_now then return jsonb_build_object('allowed',false,'reason','busy','retry_after',ceil(extract(epoch from u.in_flight_until-v_now))::int); end if;
  if u.used>=s.formative_daily_limit then return jsonb_build_object('allowed',false,'reason','daily_limit','retry_after',ceil(extract(epoch from v_midnight-v_now))::int); end if;
  if u.last_request_at+make_interval(secs=>s.gap_seconds)>v_now then
    return jsonb_build_object('allowed',false,'reason','too_soon','retry_after',ceil(extract(epoch from u.last_request_at+make_interval(secs=>s.gap_seconds)-v_now))::int);
  end if;
  if s.formative_request_limit<1 or s.formative_neuron_limit<p_neurons then
    return jsonb_build_object('allowed',false,'reason','global_limit','retry_after',ceil(extract(epoch from v_midnight-v_now))::int);
  end if;
  -- Single conditional upsert serialises all concurrent reservations. The
  -- request cap counts attempts permanently (including failures). No refund
  -- can manufacture capacity. Actual measured usage later releases unused reserve.
  insert into private.feedback_formative_budget as b(usage_day,neurons,attempts) values(v_day,p_neurons,1)
  on conflict(usage_day) do update set neurons=b.neurons+excluded.neurons,attempts=b.attempts+1
  where b.neurons+excluded.neurons<=s.formative_neuron_limit and b.attempts<s.formative_request_limit
  returning b.neurons into v_reserved;
  if v_reserved is null then
    return jsonb_build_object('allowed',false,'reason','global_limit','retry_after',ceil(extract(epoch from v_midnight-v_now))::int);
  end if;
  update private.feedback_quota_usage set usage_day=v_day,used=u.used+1,refunds=u.refunds,last_request_at=v_now,
    in_flight_until=v_now+make_interval(secs=>s.in_flight_seconds),ticket=v_ticket,formative_reserved_neurons=p_neurons
  where student_id=p_student_id;
  return jsonb_build_object('allowed',true,'ticket',v_ticket);
end $$;

create or replace function public.finish_student_feedback_v2(p_secret text,p_student_id uuid,p_ticket uuid,p_refund boolean,p_actual_neurons integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u private.feedback_quota_usage%rowtype;
  s private.feedback_settings%rowtype;
  v_day date:=(now() at time zone 'utc')::date;
begin
  if p_student_id is null or p_ticket is null or not private.feedback_secret_ok(p_secret) then return jsonb_build_object('ok',true); end if;
  select * into u from private.feedback_quota_usage where student_id=p_student_id for update;
  if not found or u.ticket is distinct from p_ticket or u.formative_reserved_neurons<1 then return jsonb_build_object('ok',true); end if;
  select * into s from private.feedback_settings where id;
  -- Unknown usage remains fully reserved. If actual unexpectedly exceeds reserve,
  -- charge it anyway and block future calls; Cloudflare Free is the final hard cap.
  if p_actual_neurons between 0 and 10000 then
    update private.feedback_formative_budget set neurons=greatest(neurons-u.formative_reserved_neurons+p_actual_neurons,0) where usage_day=u.usage_day;
  end if;
  -- A failed request may refund the student's turn at most refunds_per_day times;
  -- never refund the global attempt count or confirmed provider usage.
  if coalesce(p_refund,false) and u.usage_day=v_day and u.used>0 and u.refunds<s.refunds_per_day then
    update private.feedback_quota_usage set used=used-1,refunds=refunds+1,in_flight_until=null,ticket=null,formative_reserved_neurons=0 where student_id=p_student_id;
  else
    update private.feedback_quota_usage set in_flight_until=null,ticket=null,formative_reserved_neurons=0 where student_id=p_student_id;
  end if;
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.begin_student_feedback_v2(text,uuid,integer) from public,anon,authenticated;
revoke all on function public.finish_student_feedback_v2(text,uuid,uuid,boolean,integer) from public,anon,authenticated;
grant execute on function public.begin_student_feedback_v2(text,uuid,integer) to anon,authenticated;
grant execute on function public.finish_student_feedback_v2(text,uuid,uuid,boolean,integer) to anon,authenticated;
