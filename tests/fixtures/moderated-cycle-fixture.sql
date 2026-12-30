create role anon; create role authenticated; create role service_role;
create schema assessment_candidate;
create table assessment_candidate.sessions (id uuid primary key,class_key text not null,teacher_id uuid not null,title text not null,sandbox_owner uuid,evidence_phase text,state text not null,duration_seconds integer not null,opened_at timestamptz,deadline_at timestamptz,closed_at timestamptz,released_at timestamptz,scheduled_at timestamptz,makeup_of uuid,makeup_student uuid,archived_at timestamptz);
create table assessment_candidate.items(session_id uuid references assessment_candidate.sessions(id),item_id uuid default gen_random_uuid(),ordinal integer,family text,public_prompt text,accepted_answers jsonb,catalogue_version text,occurrence_key text,teacher_word text,teacher_example text);
create table assessment_candidate.audit(session_id uuid references assessment_candidate.sessions(id),actor_id uuid,action text);
create table assessment_candidate.eligibility(session_id uuid,student_id uuid,started_at timestamptz);
create table assessment_candidate.submissions(session_id uuid,student_id uuid,finalisation text,score integer,total integer,item_results jsonb);
create function public.assessment_candidate_sandbox_class_scope(p_actor uuid,p_class uuid) returns boolean language sql stable as $$ select p_actor='10000000-0000-4000-8000-000000000001'::uuid and p_class='20000000-0000-4000-8000-000000000001'::uuid $$;
create function assessment_candidate.can_manage_session(p_session uuid,p_actor uuid) returns boolean language sql stable as $$select exists(select 1 from assessment_candidate.sessions where id=p_session and teacher_id=p_actor and sandbox_owner=p_actor)$$;
insert into assessment_candidate.sessions(id,class_key,teacher_id,title,sandbox_owner,state,duration_seconds)
select ('30000000-0000-4000-8000-00000000000'||n)::uuid,'20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Synthetic '||n,'10000000-0000-4000-8000-000000000001','draft',600 from generate_series(1,3)n;
insert into assessment_candidate.items(session_id,ordinal,family,public_prompt,accepted_answers,catalogue_version,occurrence_key)
select s.id,n,case n when 1 then 'spelling' else 'meaning' end,'Synthetic prompt '||s.title||n,'["answer"]','v1','sense-'||n from assessment_candidate.sessions s cross join generate_series(1,2)n;
