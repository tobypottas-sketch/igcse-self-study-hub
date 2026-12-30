-- Milestone identities describe the curriculum achievement, independent of
-- the Set, revision, route and retry that produced the evidence.
create function vocabulary_xp_private.explicit_stage_clear(p_evidence jsonb, p_through integer)
returns boolean language sql immutable set search_path = '' as $$
  select p_evidence is not null and not exists (
    select 1 from unnest(array['recognise','match','apply','recall','mastery'])
      with ordinality as stages(stage, ordinal)
    where ordinal <= p_through and not coalesce(
      case
        when jsonb_typeof(p_evidence->'completedStages') = 'array'
          then (p_evidence->'completedStages') ? stage
        when jsonb_typeof(p_evidence->'completed_stages') = 'array'
          then (p_evidence->'completed_stages') ? stage
        else p_evidence #> array['stages', stage, 'completed'] = 'true'::jsonb
      end, false)
  );
$$;

create function vocabulary_xp_private.credit_mastery(p_student uuid, p_unit integer)
returns void language plpgsql set search_path = '' as $$
declare
  awards jsonb;
begin
  if vocabulary_xp_private.lock_writer_boundary(p_student) is null or not exists (
    select 1 from vocabulary_xp_private.writer_boundaries
    where student_id = p_student and opening_kind = 'prospective_empty'
  ) then return; end if;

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
  perform vocabulary_xp_private.record_credits(p_student,awards);
end;
$$;

create function vocabulary_xp_private.credit_mastery_from_evidence()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  unit integer;
begin
  if tg_table_name='vocabulary_unit_mastery' then
    if tg_op='UPDATE' and old.contextual_evidence is not distinct from new.contextual_evidence then return new; end if;
    select unit_number into unit from public.vocabulary_unit_occurrences
      where occurrence_id=new.occurrence_id and active and status='live';
  else
    unit := new.unit_number;
  end if;
  if unit is not null then perform vocabulary_xp_private.credit_mastery(new.student_id,unit); end if;
  return new;
end;
$$;

create trigger vocabulary_xp_credit_standard_mastery
  after insert or update of contextual_evidence on public.vocabulary_unit_mastery
  for each row execute function vocabulary_xp_private.credit_mastery_from_evidence();
create trigger vocabulary_xp_credit_adaptive_mastery
  after insert on public.vocabulary_adaptive_completions
  for each row execute function vocabulary_xp_private.credit_mastery_from_evidence();

revoke all on function vocabulary_xp_private.explicit_stage_clear(jsonb,integer),
  vocabulary_xp_private.credit_mastery(uuid,integer),
  vocabulary_xp_private.credit_mastery_from_evidence() from public,anon,authenticated,service_role;
