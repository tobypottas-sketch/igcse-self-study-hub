-- Sandbox only. Apply after the already deployed moderated-cycle candidate.
-- No genuine learner activation, no retention change, no connection to genuine homework.
begin;
create table assessment_candidate.intervention_reviews(
 cycle_id uuid primary key references assessment_candidate.evidence_cycles(id) on delete cascade,
 reviewed_by uuid not null,
 reviewed_at timestamptz not null default clock_timestamp(),
 proposal jsonb not null check(jsonb_typeof(proposal)='object'),
 evidence_digest text not null
);
alter table assessment_candidate.intervention_reviews enable row level security;
revoke all on assessment_candidate.intervention_reviews from public,anon,authenticated;

-- The authenticated controlled Edge service calculates proposals from the
-- immutable released pair. The client never supplies scores or a classification.
create function public.assessment_candidate_intervention_review(p_actor uuid,p_class uuid,p_cycle uuid,p_proposal jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c assessment_candidate.evidence_cycles; r assessment_candidate.intervention_reviews; evidence jsonb;
begin
 if not public.assessment_candidate_sandbox_class_scope(p_actor,p_class) then raise exception 'ACCESS_DENIED'; end if;
 select * into c from assessment_candidate.evidence_cycles where id=p_cycle and sandbox_owner=p_actor and class_key=p_class::text for update;
 if not found then raise exception 'ACCESS_DENIED'; end if;
 select * into r from assessment_candidate.intervention_reviews where cycle_id=p_cycle;
 if found then return jsonb_build_object('reviewedAt',r.reviewed_at,'proposal',r.proposal); end if;
 if p_proposal is null then return null; end if;
 if p_proposal->>'status' is distinct from 'teacher_review_required'
  or jsonb_typeof(p_proposal->'rows') is distinct from 'array'
  or jsonb_array_length(p_proposal->'rows')<1
 then raise exception 'INVALID_TRANSITION'; end if;
 evidence:=public.assessment_candidate_cycle_report(p_actor,p_class,p_cycle);
 -- Independently enforce distinct released baseline/follow-up and prospective
 -- coverage. The Edge also validates score rows and computes the thresholds.
 if c.total<5 or c.fingerprints->>'baseline'=c.fingerprints->>'followup' or
  (select count(*) from jsonb_array_elements(evidence->'forms') f where f->>'phase' in ('baseline','followup')
    and f->>'released'='true' and f->>'coverageFingerprint'=c.coverage_fingerprint
    and f->>'benchmark'=c.fingerprints->>(f->>'phase') and (f->>'openedAt')::timestamptz>c.moderated_at)<>2
 or exists(select 1 from jsonb_array_elements(p_proposal->'rows') x
    where not (evidence->'cohort' ? (x->>'studentId'))
    or x->>'proposal' not in ('improved','persistent_weakness','inconclusive','insufficient_evidence'))
 then raise exception 'INVALID_TRANSITION'; end if;
 -- Store the reviewed synthetic pair only, not raw responses, delayed results
 -- or unrelated genuine student evidence.
 insert into assessment_candidate.intervention_reviews(cycle_id,reviewed_by,proposal,evidence_digest)
 values(p_cycle,p_actor,p_proposal,md5((jsonb_build_object('cycle',evidence->'cycle',
  'forms',(select jsonb_agg(f order by f->>'id') from jsonb_array_elements(evidence->'forms') f where f->>'phase' in ('baseline','followup')),
  'attempts',(select jsonb_agg(a order by a->>'formId',a->>'studentId') from jsonb_array_elements(evidence->'attempts') a where a->>'formId' in (c.baseline_id::text,c.followup_id::text))))::text))
 returning * into r;
 return jsonb_build_object('reviewedAt',r.reviewed_at,'proposal',r.proposal);
end $$;
revoke all on function public.assessment_candidate_intervention_review(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.assessment_candidate_intervention_review(uuid,uuid,uuid,jsonb) to service_role;
commit;
