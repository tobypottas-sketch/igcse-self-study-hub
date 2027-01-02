"""Disposable classroom concurrency and numerical reconciliation; no live data."""
import concurrent.futures, json, os, subprocess, time, uuid
assert os.environ.get('PGDATABASE') == 'retention_genuine'
def sql(query):
    return subprocess.check_output(['psql','-X','-At','-v','ON_ERROR_STOP=1','-c',query],text=True).strip().splitlines()[-1]
def learner(n):
    return '00000000-0000-4000-8000-'+str(n).zfill(12)
def queue(n):
    t=time.monotonic()
    result=json.loads(sql(f"set role service_role;select public.retention_genuine_queue('{learner(n)}')"))
    assert result['allocated']==10 and len(result['questions'])==10
    return n,result,1000*(time.monotonic()-t)
def respond(item):
    n,queue,_=item
    rid=queue['questions'][0]['reviewId']; attempt=str(uuid.uuid4())
    answer='wrong'
    q=f"set role service_role;select public.retention_genuine_respond('{learner(n)}','{rid}','{attempt}','{answer}')"
    t=time.monotonic()
    receipt=json.loads(sql(q))
    assert not receipt['correct']
    assert receipt==json.loads(sql(q))
    return 1000*(time.monotonic()-t)
def report(label,values):
    vals=sorted(values)
    print(f'{label}: n={len(vals)} median={vals[len(vals)//2]:.1f}ms p95={vals[int(.95*(len(vals)-1))]:.1f}ms max={max(vals):.1f}ms')
with concurrent.futures.ThreadPoolExecutor(max_workers=24) as pool:
    queues=list(pool.map(queue,range(301,325)))
    report('Concurrent 24-learner queue (includes psql startup)',[q[2] for q in queues])
    report('Concurrent first response plus exact replay',[v for v in pool.map(respond,queues)])
t=time.monotonic()
r=json.loads(sql("select set_config('app.test_actor','00000000-0000-4000-8000-000000000021',false);set role authenticated;select public.retention_genuine_class_report('00000000-0000-4000-8000-000000000103')"))
assert len(r['learners'])==25 and len(r['records'])==250
assert sum(x['state']=='completed' for x in r['records'])==25
assert sum(x['correct'] is True for x in r['records'])==0
assert sum(x['state']=='open' for x in r['records'])==225
print(f"Class report reconciled 25/250 completed, 0/25 correct, 225 open in {1000*(time.monotonic()-t):.1f}ms")

cohort=json.loads(sql("select set_config('app.test_actor','00000000-0000-4000-8000-000000000021',false);set role authenticated;select public.retention_genuine_cohort_report()"))
assert len(cohort['classIds'])==4 and len(cohort['learners'])==30 and len(cohort['records'])==290
assert sum(x['state']=='completed' for x in cohort['records'])==30
assert sum(x['correct'] is True for x in cohort['records'])==1
print('Four-class cohort reconciled: 30 learners, 30/290 completed, 1/30 correct')
