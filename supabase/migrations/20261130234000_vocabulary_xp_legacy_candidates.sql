-- An observed milestone is evidence for reconciliation, not evidence that
-- the milestone was unpaid. Never reconstruct a credit from a wallet scalar.
create table vocabulary_xp_private.unresolved_mastery_candidates (
  student_id uuid not null references public.profiles(id) on delete cascade,
  category text not null check (category in ('stage_clear','pathway_mastery','unit_mastery','achievement')),
  earning_key text not null,
  first_observed_at timestamptz not null default clock_timestamp(),
  primary key (student_id,category,earning_key)
);
alter table vocabulary_xp_private.unresolved_mastery_candidates enable row level security;
revoke all on vocabulary_xp_private.unresolved_mastery_candidates from public,anon,authenticated,service_role;

-- Admission requires independently reviewed payment history for the exact
-- earning identity. Keep this owner-only and empty on installation.
create table vocabulary_xp_private.legacy_unpaid_unit4_identities (
  student_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  earning_key text not null,
  evidence_reference text not null check (length(btrim(evidence_reference)) > 0),
  verified_at timestamptz not null default clock_timestamp(),
  after_sequence bigint not null,
  primary key (student_id,category,earning_key),
  check ((category='pathway_mastery' and earning_key in ('4:meaning','4:context'))
    or (category='achievement' and earning_key in ('meaning_maker','context_expert')))
);
alter table vocabulary_xp_private.legacy_unpaid_unit4_identities enable row level security;
revoke all on vocabulary_xp_private.legacy_unpaid_unit4_identities from public,anon,authenticated,service_role;

create function vocabulary_xp_private.set_legacy_unit4_proof_boundary()
returns trigger language plpgsql set search_path = '' as $$
begin
  if vocabulary_xp_private.lock_writer_boundary(new.student_id) is null then
    raise exception 'Legacy reward proof requires an active cutover boundary';
  end if;
  select coalesce(max(commit_sequence),0) into new.after_sequence
    from vocabulary_xp_private.learning_commits where student_id=new.student_id;
  return new;
end;
$$;

create trigger vocabulary_xp_lock_legacy_unit4_proof
  before insert on vocabulary_xp_private.legacy_unpaid_unit4_identities
  for each row execute function vocabulary_xp_private.set_legacy_unit4_proof_boundary();
revoke all on function vocabulary_xp_private.set_legacy_unit4_proof_boundary()
  from public,anon,authenticated,service_role;

create or replace function vocabulary_xp_private.credit_mastery(p_student uuid, p_unit integer)
returns void language plpgsql set search_path = '' as $$
declare
  awards jsonb;
  opening text;
  boundary timestamptz;
begin
  boundary := vocabulary_xp_private.lock_writer_boundary(p_student);
  if boundary is null then return; end if;
  select opening_kind into strict opening from vocabulary_xp_private.writer_boundaries
    where student_id=p_student;

  with published_sets as materialized (
    select m.pathway_id,m.set_number,array_agg(m.occurrence_id order by m.position) as members,
      count(*)=10 and bool_and(coalesce(o.active and o.status='live',false)) as complete
    from public.vocabulary_set_members m
    left join public.vocabulary_unit_occurrences o using (occurrence_id,unit_number)
    where m.unit_number=p_unit
    group by m.pathway_id,m.set_number
  ), sets as (
    select s.pathway_id,s.set_number,s.members from published_sets s
    where not exists (
      select 1 from published_sets incomplete where incomplete.pathway_id=s.pathway_id and not incomplete.complete
    )
  ), targets as (
    select pathway_id, unnest(members) as occurrence_id from sets
  ), verified as (
    select s.pathway_id,unnest(s.members) as occurrence_id
    from sets s
    join public.vocabulary_adaptive_completions a
      on a.student_id=p_student and a.unit_number=p_unit and a.pathway_id=s.pathway_id
        and a.set_number=s.set_number and a.classification='verified_accelerated'
    join public.vocabulary_adaptive_challenges c
      on c.challenge_id=a.challenge_id and c.student_id=p_student and c.membership_snapshot=s.members
  ), evidence as (
    select distinct t.pathway_id,t.occurrence_id, v.occurrence_id is not null as adaptive,
      coalesce(m.contextual_evidence->'pathwayProgress'->t.pathway_id,
        m.contextual_evidence->'pathway_progress'->t.pathway_id) as explicit_progress
    from targets t
    left join verified v using(pathway_id,occurrence_id)
    left join public.vocabulary_unit_mastery m
      on m.student_id=p_student and m.occurrence_id=t.occurrence_id
  ), pathways as (
    select pathway_id,bool_and(adaptive or vocabulary_xp_private.explicit_stage_clear(explicit_progress,5)) as mastered
    from evidence group by pathway_id
  ), stages as (
    -- The adaptive route skips standard stages. It does not mint stage XP.
    select pathway_id,s.stage
    from evidence cross join unnest(array['recognise','match','apply','recall','mastery'])
      with ordinality as s(stage,ordinal)
    group by pathway_id,s.stage,s.ordinal
    having bool_and(vocabulary_xp_private.explicit_stage_clear(explicit_progress,s.ordinal::integer))
  ), mastery_awards as (
    select 'stage_clear'::text as category, p_unit::text||':'||pathway_id||':'||stage as earning_key,40 as xp from stages
    union all
    select 'pathway_mastery',p_unit::text||':'||pathway_id,100 from pathways where mastered
    union all
    select 'unit_mastery',p_unit::text,200 where (select count(*) from pathways where mastered)=6
  ), achievement_awards as (
    select 'achievement'::text as category,ach.earning_key,25 as xp
    from pathways p join (values ('meaning','meaning_maker'),('context','context_expert'),
      ('word_families','word_builder'),('paraphrasing','paraphrase_pro'),
      ('precision_use','precision_player'),('spelling_recall','total_recall')) ach(pathway_id,earning_key)
      using (pathway_id) where p.mastered
    union all
    select 'achievement','unit_master',25 where (select count(*) from pathways where mastered)=6
    union all
    select 'achievement','stage_climber',25 where (
      select count(*) from (
        select earning_key from mastery_awards where category='stage_clear'
        union
        select earning_key from vocabulary_xp_private.credits
          where student_id=p_student and category='stage_clear'
      ) earned
    )>=5
  )
  select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) into awards
  from (select * from mastery_awards union all select * from achievement_awards) a;
  if opening='prospective_empty' then
    perform vocabulary_xp_private.record_credits(p_student,awards);
  else
    if p_unit=4 then
      perform vocabulary_xp_private.record_credits(p_student,coalesce((
        select jsonb_agg(to_jsonb(a)) from jsonb_to_recordset(awards)
          a(category text,earning_key text,xp integer)
        join vocabulary_xp_private.legacy_unpaid_unit4_identities proof
          on proof.student_id=p_student and proof.category=a.category and proof.earning_key=a.earning_key
        where exists (
          select 1 from vocabulary_xp_private.learning_commits j
          where j.student_id=p_student and j.source='adaptive_completion'
            and j.commit_sequence>proof.after_sequence
            and not exists (
              select 1 from vocabulary_xp_private.learning_commits prior
              where prior.student_id=p_student and prior.source='adaptive_completion'
                and prior.commit_sequence<=proof.after_sequence and prior.evidence->>'unit_number'='4'
                and prior.evidence->>'pathway_id'=j.evidence->>'pathway_id'
            )
            and j.evidence->>'unit_number'='4'
            and j.evidence->>'classification'='verified_accelerated'
            and jsonb_array_length(j.evidence->'membership_snapshot')=10
            and ((j.evidence->>'pathway_id'='meaning' and a.earning_key in ('4:meaning','meaning_maker'))
              or (j.evidence->>'pathway_id'='context' and a.earning_key in ('4:context','context_expert')))
        )
      ),'[]'::jsonb));
    end if;
    insert into vocabulary_xp_private.unresolved_mastery_candidates(student_id,category,earning_key)
      select p_student,a.category,a.earning_key
      from jsonb_to_recordset(awards) a(category text,earning_key text)
      where not exists (
        select 1 from vocabulary_xp_private.credits c
        where c.student_id=p_student and c.category=a.category and c.earning_key=a.earning_key
      )
      on conflict do nothing;
  end if;
end;
$$;

