-- V3 accounting foundation. Intentionally dormant: creates no triggers, changes
-- no existing V2 awards/readers, and does not activate V3.
-- One school merit = 120 units; each new eligible stage = 15 units;
-- each outstanding V2 fifteenth = 8 units.
create table private.merit_v3_policy (
  singleton boolean primary key default true check (singleton),
  mode text not null default 'standby' check (mode in ('standby','active','frozen')),
  activated_at timestamptz,
  frozen_at timestamptz,
  source_v2_cutoff timestamptz,
  check ((mode='standby' and activated_at is null) or
         (mode in ('active','frozen') and activated_at is not null))
);
insert into private.merit_v3_policy(singleton,mode) values(true,'standby');

-- All credit identities are route-independent. Only a vetted server-side
-- completion adapter may populate this table in the next runtime migration.
create table private.merit_v3_stage_credits (
  student_id uuid not null references public.profiles(id),
  unit_number integer not null check (unit_number>0),
  pathway_id text not null check (pathway_id in
    ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall')),
  set_number integer not null check (set_number>0),
  stage text not null check (stage in ('recognise','match','apply','recall','mastery')),
  verified_at timestamptz not null,
  source text not null check (source in ('standard','adaptive','reconciliation')),
  source_evidence_id uuid,
  primary key (student_id,unit_number,pathway_id,set_number,stage)
);
create index merit_v3_stage_credits_student_time
  on private.merit_v3_stage_credits(student_id,verified_at);

-- Opening and wallet are deliberately separate: historical V2 evidence is
-- immutable after activation; only the wallet is advanced by trusted writers.
create table private.merit_v3_openings (
  student_id uuid primary key references public.profiles(id),
  activated_at timestamptz not null,
  source_digest text not null check (source_digest ~ '^[0-9a-f]{64}$'),
  opening_fifteenths integer not null check(opening_fifteenths>=0),
  v2_wallet_fifteenths integer not null check(v2_wallet_fifteenths>=0),
  v2_earned_merits integer not null check(v2_earned_merits>=0),
  eligible_new_stages integer not null check(eligible_new_stages>=0),
  original_high_water integer not null check(original_high_water>=0),
  reconciled_merits integer not null check(reconciled_merits>=0),
  residual_units integer not null check(residual_units between 0 and 119)
);
create table private.merit_v3_wallets (
  student_id uuid primary key references private.merit_v3_openings(student_id),
  residual_units integer not null check(residual_units between 0 and 119),
  high_water integer not null check(high_water>=0)
);
-- Compatible numbering uses the existing V2 earnings table, but this
-- ledger records the distinct V3 stage-based earnings and their origin.
create table private.merit_v3_earnings (
  student_id uuid not null references private.merit_v3_openings(student_id),
  merit_number integer not null check(merit_number>0),
  school_day date not null,
  daily_slot integer not null check(daily_slot>0),
  earned_at timestamptz not null,
  source text not null check(source in ('retrospective','prospective')),
  primary key (student_id,merit_number),
  unique(student_id,school_day,daily_slot)
);
create index merit_v3_earnings_student_day
  on private.merit_v3_earnings(student_id,school_day);

-- Exact arithmetic; cannot accidentally count V2 learning twice by
-- summing the two alternative outstanding-credit calculations.
create function private.merit_v3_reconcile_units(
  p_opening_fifteenths bigint,
  p_wallet_fifteenths bigint,
  p_v2_earned bigint,
  p_new_stages bigint
) returns table(additional_merits bigint,residual_units bigint)
language plpgsql immutable set search_path='' as $$
declare v_credit numeric;
begin
  if p_opening_fifteenths is null or p_wallet_fifteenths is null or
     p_v2_earned is null or p_new_stages is null or
     least(p_opening_fifteenths,p_wallet_fifteenths,p_v2_earned,p_new_stages)<0 then
    raise exception 'Invalid V3 entitlement parameters' using errcode='22023';
  end if;
  v_credit:=greatest(p_wallet_fifteenths::numeric*8,
    p_opening_fifteenths::numeric*8+p_new_stages::numeric*15
      -p_v2_earned::numeric*120,0);
  if trunc(v_credit/120)>9223372036854775807 then
    raise exception 'V3 entitlement overflow' using errcode='22003';
  end if;
  return query select trunc(v_credit/120)::bigint,(mod(v_credit,120))::bigint;
end $$;

-- Permissions remain private until the reviewed activation/runtime migration.
revoke all on private.merit_v3_policy,private.merit_v3_stage_credits,
  private.merit_v3_openings,private.merit_v3_wallets,
  private.merit_v3_earnings from public,anon,authenticated,service_role;
revoke all on function private.merit_v3_reconcile_units(bigint,bigint,bigint,bigint)
  from public,anon,authenticated,service_role;
