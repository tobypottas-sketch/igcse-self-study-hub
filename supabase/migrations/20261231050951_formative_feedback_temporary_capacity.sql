-- Distinguish temporary in-flight capacity pressure from permanent daily exhaustion.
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
  v_attempts integer;
  v_active bigint;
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
    -- A rejected conditional upsert holds the budget row lock. Distinguish
    -- permanently consumed budget from temporary reservations for live calls.
    select neurons,attempts into v_reserved,v_attempts from private.feedback_formative_budget where usage_day=v_day;
    select coalesce(sum(formative_reserved_neurons),0) into v_active from private.feedback_quota_usage
      where usage_day=v_day and in_flight_until>clock_timestamp() and formative_reserved_neurons>0;
    if v_attempts<s.formative_request_limit and v_active>0 and v_reserved-v_active+p_neurons<=s.formative_neuron_limit then
      return jsonb_build_object('allowed',false,'reason','global_busy','retry_after',15);
    end if;
    return jsonb_build_object('allowed',false,'reason','global_limit','retry_after',ceil(extract(epoch from v_midnight-v_now))::int);
  end if;
  update private.feedback_quota_usage set usage_day=v_day,used=u.used+1,refunds=u.refunds,last_request_at=v_now,
    in_flight_until=v_now+make_interval(secs=>s.in_flight_seconds),ticket=v_ticket,formative_reserved_neurons=p_neurons
  where student_id=p_student_id;
  return jsonb_build_object('allowed',true,'ticket',v_ticket);
end $$;

