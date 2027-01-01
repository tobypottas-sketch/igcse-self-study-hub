import test from 'node:test';
import assert from 'node:assert/strict';
import { findChromium, loadPlaywright, serve } from './helpers/pathway-geometry-harness.mjs';

const executablePath=await findChromium();
const playwright=loadPlaywright();
const browserTest=executablePath && playwright ? test : test.skip;

// Drives the real app and its authentication UI gates with a synthetic session.
// Database permissions are tested separately against isolated PostgreSQL.
function fixture(role, active, reset, usageTest=false, benchmark=0, meritTest=false, compact=false) {
  let user={ id:'fixture-user', role, display_name:'Fixture teacher', active, must_change_password:reset };
  let failEvidence=false, deferred=null, detailDeferred=null, authChange=null;
  const learners=benchmark?Array.from({length:benchmark},(_,i)=>['s'+i,'Learner '+i,String(i+100)]):
    [['a','Alex Fixture','00123'],['b','Bela Fixture','00456']];
  const activityDate=new Date(Date.now()-86400000).toISOString();
  const usageEvents=benchmark?learners.flatMap(([id],i)=>Array.from({length:240},(_,j)=>({
    id:i*240+j,user_id:id,event_type:'question_attempt',occurred_at:j<12?activityDate:'2025-01-01T01:00:00.000Z',active_seconds:null
  }))):[];
  const usageMastery=benchmark?learners.flatMap(([id])=>Array.from({length:120},(_,j)=>({
    student_id:id,vocabulary_id:'v'+j,status:j%2?'secure':'building'
  }))):[];
  const catalogue=benchmark?Array.from({length:500},(_,index)=>({
    occurrence_id:'occ'+index,vocabulary_id:'v'+index,unit_number:1+Math.floor(index/50),
    unit_title:'Fixture unit',position_in_unit:index%50,set_number:1+Math.floor(index%50/10),
    sense_id:'sense'+index
  })):[];
  const coverage=Object.fromEntries([...new Set(catalogue.map(row=>row.unit_number))].map(unit=>[unit,
    Object.fromEntries(['meaning','context','word_families','paraphrasing','precision_use','spelling_recall']
      .map(path=>[path,{available:false,occurrenceIds:[]}]))
  ]));
  const fixtureItems=catalogue.map(row=>({vocabulary_id:row.vocabulary_id,term:'Fixture '+row.vocabulary_id,core_meaning:'',senses:[]}));
  const fixtureContexts=catalogue.flatMap(row=>Array.from({length:6},(_,i)=>({
    context_id:row.occurrence_id+'-'+i,occurrence_id:row.occurrence_id,vocabulary_id:row.vocabulary_id,
    prompt_text:'Sample published classroom sentence. '.repeat(4),accepted_answers:[]
  })));
  const details=benchmark?learners.flatMap(([student_id])=>Array.from({length:12},(_,i)=>[
    {record_type:'vocabulary_global_mastery',payload:{student_id,vocabulary_id:'v'+i,status:'building',strand_evidence:{}}},
    {record_type:'vocabulary_unit_mastery',payload:{student_id,occurrence_id:'occ'+i,status:'building',contextual_evidence:{}}}
  ]).flat()):[];
  const detailRows=details.length?{
    vocabulary_global_mastery:details.filter(row=>row.record_type==='vocabulary_global_mastery'),
    vocabulary_unit_mastery:details.filter(row=>row.record_type==='vocabulary_unit_mastery')
  }:{};
  const learnersById=new Map(learners.map(row=>[row[0],row]));
  const idsFor=params=>params.user_id??params.student_id??params.id;
  async function transfer(data,reporting,table){
    if(!benchmark)return;
    const rows=Array.isArray(data)?data.length:
      ['totals','daily','profiles','memberships','classes','events','missions','submissions'].reduce((sum,key)=>sum+(data?.[key]?.length??0),0);
    const bytes=new TextEncoder().encode(JSON.stringify(data)).length;
    if(reporting){window.progressFixture.routes[table]=(window.progressFixture.routes[table]??0)+1;window.progressFixture.requests++;window.progressFixture.rows+=rows;window.progressFixture.bytes+=bytes;}
    await new Promise(resolve=>setTimeout(resolve,80+bytes/12500));
    return JSON.parse(JSON.stringify(data));
  }
  const adminBenchmark=Boolean(benchmark && role==='admin');
  const classes=[{id:'assigned',class_name:'Assigned class',merit_pathways_required:2},
    {id:'empty',class_name:'Empty assigned class',merit_pathways_required:2}];
  if(adminBenchmark)for(let i=1;i<=3;i++)classes.push({id:'additional'+i,class_name:'Additional class '+i,merit_pathways_required:2});
  const classFor=index=>adminBenchmark&&index%4?classes[index%4+1]:classes[0];
  const roster=learners.map(([id,name],index)=>({record_type:'student',payload:{
    student_id:id,display_name:name,class_id:classFor(index).id,class_name:classFor(index).class_name
  }}));
  const assignedLearners=new Set(roster.filter(row=>row.payload.class_id==='assigned').map(row=>row.payload.student_id));
  window.progressFixture={
    failures(value){failEvidence=value;},
    hold(){let release;deferred=new Promise(resolve=>{release=resolve});this.release=release;},
    holdClassIntelligence(){let release;this.classGate=new Promise(resolve=>{release=resolve});this.releaseClassIntelligence=release;},
    holdDetails(){let release;detailDeferred=new Promise(resolve=>{release=resolve});this.releaseDetails=release;},
    signOut(){user=null;authChange?.('SIGNED_OUT');},
    failNextUsage:false,routes:{},
    queries:0, homeworkQueries:0, notificationQueries:0, usageQueries:0, requests:0, rows:0, bytes:0
  };
  let meritCleared=false;
  const numbered=()=>({assignedClassCount:2,students:[{studentId:'a',displayName:'Alex Fixture',className:'Assigned class',pendingNumbers:meritCleared?[]:[1],awarded:meritCleared?1:0}]});
  const client={
    functions:{invoke:async(name,{body})=>{if(name==='learning-intervention-action'){window.progressFixture.recommendation=body;return {data:{ok:true,intervention:{id:'synthetic-recommendation'}},error:null};}if(meritTest&&name==='vocabulary-merit-atomic'){meritCleared=true;return {data:{ok:true,recordedCount:body.entries.length},error:null};}throw Error('Unexpected function');}},
    auth:{
      getUser:async()=>({data:{user}}),
      onAuthStateChange(callback){authChange=callback;},
      signOut:async()=>window.progressFixture.signOut()
    },
    from(table){return query(table);},
    rpc(name, args){
      // Denied pilot access probe is not a Student Progress reporting query.
      if(name==='retention_genuine_access')return Promise.resolve({data:{student:false,classes:[]},error:null});
      if(name==='homework_catalogue')return Promise.resolve({data:[{unit_number:1,title:'Fixture unit',pathways:['paraphrasing','meaning']}],error:null});
      if(name==='homework_classes')return Promise.resolve({data:args?.p_class?[{id:args.p_class,students:roster.filter(row=>row.payload.class_id===args.p_class).map(row=>({id:row.payload.student_id,name:row.payload.display_name}))}]:classes.map(c=>({id:c.id,name:c.class_name})),error:null});
      if(name==='homework_mastered_students')return Promise.resolve({data:[],error:null});
      if(name==='homework_writing_status')return Promise.resolve({data:false,error:null});
      if(name==='homework_publish_intervention'){
        window.progressFixture.targetedHomeworkArgs=args;
        return Promise.resolve({data:'targeted-fixture',error:null});
      }
      if(name==='homework_read'&&args?.p_assignment==='targeted-fixture'){
        const a=window.progressFixture.targetedHomeworkArgs;
        const completed=window.progressFixture.targetedCompleted===true;
        return Promise.resolve({data:[{id:'targeted-fixture',title:a.p_title,class_id:a.p_class,class_name:'Assigned class',unit_number:a.p_unit,pathway_id:a.p_pathway,mission_target:a.p_target,target_count:a.p_occurrences?.length??0,due_at:a.p_due,instructions:a.p_instructions,summary:{assigned:1,completed:completed?1:0,not_started:completed?0:1},students:[{student_id:'a',display_name:'Alex Fixture',status:completed?'completed':'not_started',mission_count:completed?a.p_target:0}]}],error:null});
      }
      if(name==='homework_intervention_read'){
        const a=window.progressFixture.targetedHomeworkArgs;
        return Promise.resolve({data:a?{id:'linked-fixture',context:{evidenceStart:a.p_start,evidenceEnd:a.p_end,targetScope:a.p_occurrences?.length?'exact-targets':'unit-pathway'},reviewedAt:window.progressFixture.targetedReviewed?'2026-12-24T00:00:00Z':null,outcomeStatus:'pending'}:null,error:null});
      }
      if(name==='homework_review_intervention'){window.progressFixture.targetedReviewed=true;return Promise.resolve({data:true,error:null});}
      if(name==='class_learning_intelligence'){
        window.progressFixture.classIntelCalls=(window.progressFixture.classIntelCalls??0)+1;
        const ids=roster.filter(row=>row.payload.class_id===args.p_class).map(row=>row.payload.student_id);
        const affected=ids.slice(0,2);
        const result={error:null,data:{classId:args.p_class,evidenceContract:'phase3b-v1',eligibleStudents:ids,studentsWithEvidence:affected.length,paths:ids.length?[{unit_number:1,pathway_id:'paraphrasing',observed:affected.length,sufficient:affected.length,affected:affected.length,foundation:affected,consolidation:[],extension:[],pooled_correct:8,pooled_known:20,student_weighted_accuracy:.4}]:[],targets:window.progressFixture.includeTargets?['one','two'].map((term,i)=>({unit_number:1,pathway_id:'paraphrasing',occurrence_id:'o'+(i+1),vocabulary_id:'v'+(i+1),term:'Fixture '+term,students:affected,sufficient:affected.length,affected:affected.length})):[]}};
        const gate=args.p_class==='assigned'?window.progressFixture.classGate:null;
        return gate?gate.then(()=>result):Promise.resolve(result);
      }
      if(name==='student_learning_intelligence'){
        window.progressFixture.intelligenceCalls=(window.progressFixture.intelligenceCalls??0)+1;
        const n=args.p_student==='a'?12:24;
        return Promise.resolve({error:null,data:{evidenceContract:'phase3a-v1',summary:{attempts:n,known:n,correct:n-2,incorrect:2,first_known:n,first_correct:n-2,no_support_known:n,no_support_correct:n-2},pathways:[{unit_number:1,pathway_id:'meaning',attempts:n,known:n,correct:n-2,no_support_known:n,no_support_correct:n-2,diagnostic_known:n,diagnostic_correct:n-2,diagnostic_total:n}],daily:[],troubleSpots:args.p_student==='a'?[{term:'confidence',unit_number:1,pathway_id:'meaning',occurrence_id:'fixture-occurrence',vocabulary_id:'fixture-vocabulary',known:5,correct:2,incorrect:3,error_sessions:2,last_incorrect:activityDate},{term:'extraordinarily long vocabulary target',unit_number:1,pathway_id:'precision_use',known:9,correct:5,incorrect:4,error_sessions:2,last_incorrect:activityDate}]:[],homework:[],historyTotal:n,history:args.p_include_history?[{recorded_at:activityDate,unit_number:1,pathway_id:'meaning',correct:false,assisted:null,vocabulary_target:'Fixture target'}]:[]}});
      }
      if(meritTest&&name==='read_conditional_merit_inputs')return Promise.resolve({data:{state:'numbered',numbered:numbered()},error:null});
      if(name==='read_staff_numbered_merits')return Promise.resolve({data:compact?{assignedClassCount:2,students:learners.map(([studentId,displayName])=>({studentId,displayName,awarded:0,pendingNumbers:[]}))}:meritTest?numbered():null,error:null});
      if(name==='teacher_progress_summary'){
        if(!compact)return Promise.resolve({error:{code:'PGRST202'}});
        window.progressFixture.compactCalls=(window.progressFixture.compactCalls??0)+1;
        return Promise.resolve({error:null,data:{version:1,classes:classes.map(c=>({classId:c.id,className:c.class_name,teacherNames:[]})),vocabUnits:[{unitNumber:1,unitTitle:'Fixture'}],roster:roster.map(({payload:p})=>({id:p.student_id,classId:p.class_id,className:p.class_name,displayName:p.display_name})),students:roster.map(({payload:p})=>({studentId:p.student_id,classId:p.class_id,sufficient:true,activeDays:1,completedActivities:1,estimatedSeconds:60,learningAreas:['vocabulary_paraphrase'],activeDateKeys:[activityDate.slice(0,10)],recentActivity:[],individualUsage:{attempts:1,daily:[],areas:[]}})),lifetimePractice:[]}});
      }
      if(name==='teacher_progress_evidence'){
        if(!benchmark)return Promise.resolve({error:{code:'PGRST202'}});
        return transfer({memberships:roster.filter(row=>!adminBenchmark||!args.p_assigned_only||assignedLearners.has(row.payload.student_id)).map(({payload})=>({student_id:payload.student_id,class_id:payload.class_id,started_at:'2026-01-01T00:00:00Z'})),
          events:[{id:'fixture-event',user_id:'s0',class_id:'assigned',app_key:'reading',
            event_type:'question_attempt',occurred_at:new Date(Date.now()-1000).toISOString()}],
          missions:[],submissions:[]},true).then(data=>({data,error:null}));
      }
      if(name==='vocabulary_usage_summary'){
        window.progressFixture.usageRpcCalls=(window.progressFixture.usageRpcCalls??0)+1;
        if(!benchmark)return Promise.resolve({error:{code:'PGRST202'}});
        if(window.progressFixture.failNextUsage){
          window.progressFixture.failNextUsage=false;
          return transfer(null,true).then(()=>({error:{code:'57014'}}));
        }
        const periods=[7,30,0];
        const data={role:'teacher',asOf:args.p_as_of,windowDays:0,classes,
          profiles:learners.map(([id,display_name])=>({id,display_name,wordsLearning:120,wordsSecure:60})),
          memberships:learners.flatMap(([student_id],i)=>[{student_id,class_id:classFor(i).id},...(i===1?[{student_id,class_id:'assigned'}]:[])]),
          totals:periods.flatMap(days=>learners.map(([id])=>[days,id,days?12:240,0,days?1:2,activityDate])),
          daily:periods.flatMap(days=>[null,'assigned'].flatMap(classId=>[
            ...(days?[]:[[days,classId,'2025-01-01',benchmark*228,0,benchmark]]),
            [days,classId,activityDate.slice(0,10),benchmark*12,0,benchmark]
          ]))};
        return transfer(data,true).then(data=>({data,error:null}));
      }
      if(name==='student_notifications_read'){
        window.progressFixture.notificationQueries++;
        return Promise.resolve({data:[],error:null});
      }
      if(name==='homework_read' && args?.p_count_only===true){
        window.progressFixture.homeworkQueries++;
        return Promise.resolve({data:1,error:null});
      }
      return query('rpc',args);
    }
  };
  function query(table,args) {
    let columns='', params={};
    const q={
      select(value){columns=value;return q;},
      eq(key,value){params[key]=value;return q;}, is(){return q;}, order(){return q;},
      in(key,value){params[key]=value;return q;},
      lt(){return q;}, lte(){return q;}, gte(key,value){params[key]=value;return q;},
      then(resolve,reject){return execute().then(resolve,reject);},
      single(){return execute();}, range(from,to){return {then(resolve,reject){return execute(from,to).then(resolve,reject);}};}
    };
    async function execute(from=0,to=999) {
      let data=[];
      if(table==='profiles') data=columns.includes('display_name')?user:learners.map(([id,,number])=>({id,school_email:number+'@example.invalid'}));
      if(table==='classes') data=classes;
      if(table==='teacher_classes') data=classes.filter(c=>!adminBenchmark||!c.id.startsWith('additional')).map(c=>({class_id:c.id,teacher_id:'fixture-user'}));
      if(benchmark&&table==='classes')data=classes.map(c=>({...c,active:true}));
      if(usageTest&&table==='classes')data=[...classes,{id:'outside',class_name:'Other teacher class',active:true}];
      if(!usageTest&&!benchmark&&table==='profiles'&&params.role==='student')data=learners.map(([id,display_name])=>({id,display_name,role:'student',active:true}));
      if(usageTest&&table==='profiles'&&params.role==='student')data=[...learners.map(([id,display_name])=>({id,display_name,role:'student',active:true})),{id:'outside-student',display_name:'Outside Fixture',role:'student',active:true}].filter(p=>!params.id||params.id.includes(p.id));
      if(table==='rpc'){
        window.progressFixture.queries++;
        if(params.record_type?.includes('vocabulary_global_mastery')&&!params.record_type?.includes('student'))await detailDeferred;
        data=params.record_type?.includes('student') ? roster : (params.record_type??[]).flatMap(kind=>detailRows[kind]??[]);
        if(adminBenchmark&&args?.p_assigned_only)data=data.filter(row=>assignedLearners.has(row.payload.student_id));
        if(compact&&params['payload->>student_id']){
          const id=params['payload->>student_id'];
          (window.progressFixture.masteryIds??=[]).push(id);
          data=data.filter(row=>row.payload.student_id===id);
          data.push({record_type:'unit_check',payload:{student_id:id,unit_number:1,form_id:'A',attempt_number:1,score:id==='a'?8:4,max_score:10,completed_at:activityDate}});
        }
      }
      if(benchmark&&table==='profiles'&&params.role==='student')data=idsFor(params).map(id=>({id,display_name:learnersById.get(id)[1],active:true,role:'student'}));
      if(table==='student_class_memberships') data=learners.map(([student_id])=>({student_id,class_id:'assigned',ended_at:null,started_at:'2026-01-01T00:00:00Z'}));
      if(usageTest&&table==='student_class_memberships')data=[...data,{student_id:'outside-student',class_id:'outside'}];
      if(table==='activity_events'){
        if(params.app_key==='vocabulary_paraphrase')window.progressFixture.usageQueries++;
        await deferred;
        if(failEvidence) return {error:{message:'Fixture unavailable'}};
        data=[{id:'fixture-event',user_id:'a',class_id:'assigned',app_key:'reading',
          event_type:'question_attempt',occurred_at:new Date(Date.now()-1000).toISOString()}];
        if(benchmark)data=params.user_id?.includes('s0')?[{...data[0],user_id:'s0'}]:[];
      }
      if(compact&&['vocabulary_global_mastery','vocabulary_unit_mastery','vocabulary_missions','vocabulary_verified_adaptive_evidence'].includes(table)){
        (window.progressFixture.scopedMastery??=[]).push([table,params.student_id??null]);
        await detailDeferred;
      }
      if(benchmark){
        const ids=new Set(idsFor(params));
        if(table==='vocabulary_unit_occurrences')data=catalogue.filter(row=>!params.unit_number||params.unit_number===row.unit_number||params.unit_number.includes?.(row.unit_number));
        if(table==='vocabulary_items')data=fixtureItems.filter(row=>!params.vocabulary_id||params.vocabulary_id.includes(row.vocabulary_id));
        if(table==='vocabulary_contexts')data=fixtureContexts.filter(row=>!params.occurrence_id||params.occurrence_id.includes(row.occurrence_id));
        if(table==='merit_catalogue_revision')data=[{revision:'fixture-revision'}];
        if(table==='merit_catalogue_snapshot')data=[{version:'canonical-readiness-v1',coverage}];
        if(table==='vocabulary_missions')data=[...ids].flatMap(student_id=>Array.from({length:4},(_,i)=>({
          mission_id:student_id+'-'+i,student_id,unit_number:1,pathway_id:'meaning',mission_kind:'pathway_stage',pathway_stage:'recognise',outcome:'passed',completed_at:activityDate
        })));
        if(table==='activity_events'&&params.app_key){
          data=usageEvents.filter(row=>ids.has(row.user_id)&&(!params.occurred_at||row.occurred_at>=params.occurred_at));
        }
        if(table==='student_class_memberships'&&params.student_id)data=data.filter(row=>ids.has(row.student_id));
        if(table==='profiles'&&columns.includes('school_email')&&Array.isArray(params.id))data=data.filter(row=>ids.has(row.id));
        if(table==='vocabulary_global_mastery')data=usageMastery.filter(row=>ids.has(row.student_id));
        const count=Array.isArray(data)?data.length:null;
        const part=Array.isArray(data)?data.slice(from,to+1):data;
        const reporting=table==='rpc'||['classes','teacher_classes','student_class_memberships','activity_events','vocabulary_global_mastery','vocabulary_missions','student_writing_submissions','vocabulary_unit_occurrences','vocabulary_verified_adaptive_evidence','vocabulary_items','vocabulary_contexts','vocabulary_unit_activities','merit_catalogue_revision','merit_catalogue_snapshot'].includes(table)||(table==='profiles'&&count!==null);
        return {data:await transfer(part,reporting,table),error:null,count};
      }
      return {data,error:null,count:Array.isArray(data)?data.length:null};
    }
    return q;
  }
  return client;
}

browserTest('staff flows preserve controls, dates, sorting and navigation at desktop, tablet and mobile widths', async()=>{
  const {server,origin}=await serve(process.cwd());
  let browser;
  try {
    browser=await playwright.chromium.launch({executablePath});
    for(const width of [1440,820,390]){
      const page=await browser.newPage({viewport:{width,height:900}});
      page.setDefaultTimeout(7000);
      try {
        await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',
          body:`const client=(${fixture})('teacher',true,false); export async function getSupabaseClient(){return client;}`}));
        await page.goto(origin);
        await page.evaluate(()=>window.progressFixture.holdDetails());
        await page.getByRole('button',{name:'Student Progress',exact:true}).click();
        await page.getByText('Usage ready · loading mastery and pending merits…').waitFor();
        await page.locator('.sp-grid').getByRole('button',{name:'Assigned class',exact:true}).waitFor();
        assert.equal(await page.locator('.sp-ranking-table').count(),0);
        assert.ok(await page.locator('.sp-warm-summary').isVisible());
        assert.equal(await page.locator('[data-action="sp-scope"]').count(),0);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await page.getByRole('button',{name:'Other',exact:true}).click();
        assert.equal(await page.getByRole('button',{name:'Other',exact:true}).getAttribute('aria-pressed'),'true');
        await page.getByRole('button',{name:'All Grades',exact:true}).click();
        assert.equal(await page.getByRole('button',{name:'All Grades',exact:true}).getAttribute('aria-pressed'),'true');
        await page.locator('.sp-grid').getByRole('button',{name:'Empty assigned class'}).waitFor();
        await page.evaluate(()=>window.progressFixture.releaseDetails());
        await page.getByText('Usage ready · loading mastery and pending merits…').waitFor({state:'hidden'});
        await page.locator('.sp-grid').getByRole('button',{name:'Empty assigned class'}).click();
        await page.getByText('No enrolled students.').waitFor();
        await page.locator('.sp-workspace header').getByRole('button',{name:'‹ All classes'}).click();
        await page.locator('.sp-grid').getByRole('button',{name:'Assigned class',exact:true}).click();
        await page.locator('.sp-tabs').getByRole('button',{name:'Students',exact:true}).click();
        const search=page.getByLabel('Search students');
        assert.ok((await search.boundingBox()).width<=Math.max(260,width<=560?width:260)+1);
        assert.equal(await page.locator('#hub-build').isVisible(),false);
        const info=page.locator('.sp-report-info');
        assert.equal(await info.locator('p').isVisible(),false);
        await info.locator('summary').click();
        assert.equal(await info.locator('p').isVisible(),true);
        await info.locator('summary').click();
        await search.pressSequentially('123');
        await page.getByRole('button',{name:'Alex Fixture'}).waitFor();
        assert.equal(await page.getByRole('button',{name:'Bela Fixture'}).count(),0);
        await page.locator('[data-sp-sort]').selectOption('days');
        assert.equal(await search.inputValue(),'123');
        await search.fill('');
        assert.equal(await page.locator('.sp-table tbody tr').count(),2);
        assert.equal(await page.locator('.sp-sidebar .sp-current-class').count(),1);
        assert.ok(await page.locator('.sp-sidebar [data-action="sp-home"]').isVisible());
        if(await page.locator('.sp-sidebar-toggle').isVisible()){
          await page.locator('.sp-sidebar-toggle').click();
          assert.equal(await page.locator('.sp-sidebar-collapsed').count(),1);
          assert.equal(await page.locator('.sp-sidebar-toggle').getAttribute('aria-expanded'),'false');
          await page.locator('.sp-sidebar-toggle').click();
          assert.equal(await page.locator('.sp-sidebar-collapsed').count(),0);
          assert.equal(await page.locator('.sp-table tbody tr').count(),2);
        }
        assert.equal(await page.locator('.sp-list-table thead th').count(),8);
        assert.equal(await page.locator('.sp-list-avatar').count(),2);
        assert.equal(await page.locator('.sp-list-summary > div').count(),3);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await page.locator('.sp-tabs').getByRole('button',{name:'Learning areas',exact:true}).click();
        assert.equal(await page.locator('.sp-areas article.sp-area-tile').count(),7);
        assert.equal(await page.locator('.sp-areas [data-action="writing-activity"]').count(),3);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await page.getByLabel('Reporting period').selectOption('custom');
        await page.getByLabel('From',{exact:true}).fill('2026-11-24');
        await page.getByLabel('To',{exact:true}).fill('2026-11-26');
        await page.getByRole('button',{name:'Apply dates'}).click();
        await page.locator('.sp-tabs').getByRole('button',{name:'Learning areas',exact:true}).waitFor();
        assert.equal(await page.getByLabel('From',{exact:true}).inputValue(),'2026-11-24');
        if(width===1440){
          await page.screenshot({path:'student-intelligence-writing-entry-1440.png'});
          const preview=(await page.screenshot({type:'jpeg',quality:55})).toString('base64');
          for(let i=0;i<preview.length;i+=8000)console.log('P0_VISUAL student-progress-entry '+i+' '+preview.slice(i,i+8000));
          await page.locator('.sp-areas [data-writing-app="email_writing"]').click();
          await page.locator('[data-w-results]').waitFor();
          assert.equal(await page.locator('[data-w-class]').inputValue(),'assigned');
          assert.equal(await page.locator('[data-w-app]').inputValue(),'email_writing');
          assert.equal(await page.locator('[data-w-from]').inputValue(),'2026-11-24');
          assert.equal(await page.locator('[data-w-to]').inputValue(),'2026-11-26');
          await page.locator('[data-writing-back]').click();
          await page.locator('.sp-areas [data-writing-app="email_writing"]').waitFor();
          assert.equal(await page.getByLabel('From',{exact:true}).inputValue(),'2026-11-24');
        }
        await page.getByText('Usage ready · loading mastery and pending merits…').waitFor({state:'hidden'});

        if(width===1440) {
          await page.evaluate(()=>window.progressFixture.failures(true));
          await page.getByRole('button',{name:'Refresh'}).click();
          await page.locator('.sp-area-tile').getByText('Unavailable',{exact:true}).first().waitFor();
        assert.equal(await page.locator('.sp-area-tile').getByText('Evidence unavailable',{exact:true}).count(),7);
        assert.equal(await page.locator('.sp-area-track').count(),0);
          await page.getByText('Usage ready · loading mastery and pending merits…').waitFor({state:'hidden'});
          await page.evaluate(()=>{window.progressFixture.failures(false);window.progressFixture.hold();});
          await page.getByRole('button',{name:'Refresh'}).click();
          await page.getByText('Refreshing… showing the previous snapshot.').waitFor();
          await page.locator('.sp-workspace header').getByRole('button',{name:'‹ All classes'}).click();
          await page.locator('.sp-warm-actions').getByRole('button',{name:'‹ Back to Hub'}).click();
          await page.evaluate(()=>window.progressFixture.release());
          await page.waitForFunction(()=>!!document.querySelector('[data-action="student-progress"]'));
          assert.equal(await page.locator('.sp-shell').count(),0);
        }
      } finally { await page.close(); }
    }
    for(const role of ['teacher','admin']){
      const page=await browser.newPage({viewport:{width:820,height:900}});
      page.setDefaultTimeout(10000);
      try{
        await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:`const client=(${fixture})(${JSON.stringify(role)},true,false,true); export async function getSupabaseClient(){return client;}`}));
        await page.goto(origin);
        await page.getByRole('button',{name:'Student Progress',exact:true}).click();
        await page.locator('.sp-warm-summary').waitFor();
        assert.equal(await page.evaluate(()=>window.progressFixture.usageQueries),0);
        await page.getByRole('button',{name:'Vocabulary Usage',exact:true}).click();
        await page.locator('[data-staff-usage]').waitFor();
        assert.equal(await page.locator('[data-staff-usage]').getByText('Outside Fixture',{exact:true}).count(),0);
        await page.getByLabel('Find a student').fill('Alex');
        await page.getByRole('button',{name:'Spotlight: Alex Fixture',exact:true}).click();
        assert.ok(await page.locator('.vocab-usage-detail').isVisible());
        const spotlight=page.locator('.vocab-usage-detail');
        assert.equal(await spotlight.locator('h3').textContent(),'Alex Fixture');
        assert.deepEqual(await spotlight.locator('dt').allTextContents(),['Attempts','Practice time','In progress','Words secure','Active days']);
        assert.equal(await spotlight.locator('dd').count(),5);
        assert.equal(await spotlight.locator('.vu-spotlight-avatar').textContent(),'AF');
        // Assert the actual browser cascade, not merely that the spotlight exists.
        const assertSpotlightPalette=async()=>{
          const palette=await spotlight.locator('.vu-spotlight-header').evaluate(el=>({
            background:getComputedStyle(el).backgroundColor,
            image:getComputedStyle(el).backgroundImage,
            name:getComputedStyle(el.querySelector('h3')).color,
            subtitle:getComputedStyle(el.querySelector('.vu-spotlight-identity span')).color
          }));
          assert.equal(palette.background,'rgb(226, 243, 240)');
          assert.match(palette.image,/linear-gradient/);
          assert.equal(palette.name,'rgb(23, 62, 81)');
          assert.equal(palette.subtitle,'rgb(76, 107, 120)');
        };
        await assertSpotlightPalette();
        assert.equal(await page.locator('link[data-sp-usage-style]').getAttribute('href'),new URL('vocabulary-staff-usage.css',page.url()).href);
        const rowSpotlight=page.getByRole('button',{name:'Spotlight: Alex Fixture',exact:true});
        const rowStyle=await rowSpotlight.evaluate(el=>({background:getComputedStyle(el).backgroundColor,radius:getComputedStyle(el).borderRadius,fontWeight:getComputedStyle(el).fontWeight}));
        assert.deepEqual(rowStyle,{background:'rgb(237, 246, 245)',radius:'999px',fontWeight:'700'});
        for(const selector of ['.sp-unified-nav']){
          assert.equal(await page.locator(selector).evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
        }
        const originalViewport=page.viewportSize();
        await page.setViewportSize({width:390,height:844});
        assert.ok(await spotlight.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Spotlight should not overflow on mobile');
        await assertSpotlightPalette();
        await page.setViewportSize(originalViewport);
        const usageReads=await page.evaluate(()=>window.progressFixture.usageQueries);
        await spotlight.getByRole('button',{name:'Close detail'}).click();
        assert.equal(await spotlight.count(),0);
        assert.equal(await page.evaluate(()=>window.progressFixture.usageQueries),usageReads);
        await page.getByRole('button',{name:'Alex Fixture',exact:true}).click();
        await page.locator('.sp-individual-dashboard').waitFor();
        assert.equal(await page.locator('.sp-workspace h1').textContent(),'Alex Fixture');
        await page.getByRole('button',{name:'‹ Back to Vocabulary Usage'}).click();
        assert.equal(await page.getByLabel('Find a student').inputValue(),'Alex');
        assert.equal(await page.evaluate(()=>window.progressFixture.usageQueries),usageReads);
        // A forged ID cannot open an unauthorised student, even through the delegated action.
        await page.evaluate(()=>{const link=document.querySelector('[data-action="staff-usage-open-student"]');const original=link.dataset.value;link.dataset.value='outside-student';link.click();link.dataset.value=original;});
        assert.ok(await page.locator('[data-staff-usage]').isVisible());
        await page.getByLabel('Find a student').fill('');
        await page.getByRole('button',{name:/Not yet active/}).click();
        await page.setViewportSize({width:390,height:844});
        await page.getByRole('button',{name:'Bela Fixture',exact:true}).click();
        await page.locator('.sp-individual-dashboard').waitFor();
        assert.equal(await page.locator('.sp-workspace h1').textContent(),'Bela Fixture');
        await page.getByRole('button',{name:'‹ Back to Vocabulary Usage'}).click();
        assert.equal(await page.locator('[data-action="staff-usage-view"][data-value="inactive"]').getAttribute('aria-pressed'),'true');
        await page.setViewportSize(originalViewport);
        await page.getByRole('button',{name:/All students/}).click();
        await page.getByRole('button',{name:'Bela Fixture',exact:true}).click();
        await page.locator('.sp-individual-dashboard').waitFor();
        assert.equal(await page.locator('.sp-workspace h1').textContent(),'Bela Fixture');
        await page.getByRole('button',{name:'‹ Back to Vocabulary Usage'}).click();
        assert.equal(await page.locator('[data-action="staff-usage-view"][data-value="all"]').getAttribute('aria-pressed'),'true');
        await page.getByRole('button',{name:'7 days',exact:true}).click();
        assert.equal(await page.getByRole('button',{name:'7 days',exact:true}).getAttribute('aria-pressed'),'true');
        // Completed usage stays available across navigation without new event reads.
        const before=await page.evaluate(()=>window.progressFixture.usageQueries);
        await page.evaluate(()=>{window.savedUsagePanel=document.querySelector('[data-staff-usage]');performance.clearMeasures('reporting-tab-cached-render');});
        await page.getByRole('button',{name:'Class Overview',exact:true}).click();
        await page.getByRole('button',{name:'Vocabulary Usage',exact:true}).click();
        assert.ok(await page.locator('[data-staff-usage]').isVisible());
        assert.equal(await page.evaluate(()=>window.progressFixture.usageQueries),before);
        assert.equal(await page.evaluate(()=>window.savedUsagePanel===document.querySelector('[data-staff-usage]')),true);
        await page.waitForFunction(()=>performance.getEntriesByName('reporting-tab-cached-render').length>0);
        const timing=await page.evaluate(()=>performance.getEntriesByName('reporting-tab-cached-render').at(-1).duration);
        console.log('Cached reporting tab frame: '+timing.toFixed(1)+' ms');
        assert.ok(timing<100,'Cached tab should reach next animation frame within 100 ms; got '+timing);
        assert.equal(await page.getByRole('button',{name:'7 days',exact:true}).getAttribute('aria-pressed'),'true');
        if(role==='admin'){
          await page.getByRole('button',{name:'All Classes',exact:true}).click();
          await page.locator('[data-staff-usage]').waitFor();
          await page.getByLabel('Find a student').fill('Outside');
          assert.ok(await page.getByRole('button',{name:'Outside Fixture',exact:true}).isVisible());
          await page.getByRole('button',{name:'My Classes',exact:true}).click();
          await page.locator('[data-staff-usage]').waitFor();
          assert.equal(await page.locator('[data-staff-usage]').getByText('Outside Fixture',{exact:true}).count(),0);
        }else assert.equal(await page.getByRole('button',{name:'All Classes',exact:true}).count(),0);
        await page.getByRole('button',{name:'Class Overview',exact:true}).click();
        await page.locator('.sp-warm-summary').waitFor();
        assert.equal(await page.locator('[data-staff-usage]').count(),0);
      }finally{await page.close();}
    }
    for(const [role,active,reset] of [['student',true,false],['teacher',false,false],['teacher',true,true]]){
      const page=await browser.newPage();
      page.setDefaultTimeout(7000);
      try {
        await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',
          body:`const client=(${fixture})(${JSON.stringify(role)},${active},${reset}); export async function getSupabaseClient(){return client;}`}));
        await page.goto(origin);
        await page.locator('#app .loading').waitFor({state:'hidden'});
        assert.equal(await page.locator('[data-action="student-progress"]').count(),0);
        assert.equal(await page.evaluate(()=>window.progressFixture.queries),0);
        if(role==='student' && active && !reset){
          const homework=page.locator('button[data-action="homework-centre"][data-homework-state="outstanding"]');
          await homework.waitFor({state:'visible'});
          assert.match(await homework.innerText(),/My Homework/);
          assert.equal(await homework.locator('[data-homework-count]').innerText(),'1 outstanding');
          assert.match(await homework.locator('[data-homework-cta]').innerText(),/Start homework/);
          assert.equal(await page.evaluate(()=>window.progressFixture.homeworkQueries),1);
          await page.waitForFunction(()=>window.progressFixture.notificationQueries===1);
          assert.equal(await page.evaluate(()=>window.progressFixture.queries),0);
        } else {
          assert.equal(await page.evaluate(()=>window.progressFixture.homeworkQueries),0);
          assert.equal(await page.evaluate(()=>window.progressFixture.notificationQueries),0);
        }
      } finally {await page.close();}
    }
  } finally {
    await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  }
});

browserTest('reporting summary keeps school-size period, search and detail interactions local',async()=>{
  const benchmarkRoot=process.env.REPORTING_BENCHMARK_ROOT;
  const {server,origin}=await serve(benchmarkRoot??process.cwd());
  let browser;
  try {
    browser=await playwright.chromium.launch({executablePath});
    for(const count of (process.env.REPORTING_BENCHMARK_SIZE?[Number(process.env.REPORTING_BENCHMARK_SIZE)]:[85,250,500,1000])){
      const page=await browser.newPage({viewport:{width:1440,height:900}});
      page.setDefaultTimeout(60000);
      try {
        await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',
          body:`const client=(${fixture})('teacher',true,false,false,${count}); export async function getSupabaseClient(){return client;}`}));
        await page.goto(origin);
        await page.getByRole('button',{name:'Student Progress',exact:true}).waitFor();
        const counters=()=>page.evaluate(()=>{const {requests,rows,bytes}=window.progressFixture;return {requests,rows,bytes};});
        const action=async(selector,ready)=>page.evaluate(async ({selector,ready})=>{
          const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
          const start=performance.now();
          document.querySelector(selector).click();
          await frame();
          const acknowledgement=performance.now()-start;
          while(!document.querySelector(ready))await frame();
          await frame();await frame();
          return {started:start,paint:Math.round(performance.now()-start),acknowledgement:Math.round(acknowledgement)};
        },{selector,ready});
        const overviewButton='[data-action="sp-report-section"][data-section="classes"]';
        const usageButton='[data-action="sp-report-section"][data-section="vocabulary"]';
        const classReady='.sp-grid .sp-class-card';
        const usageReady='[data-staff-usage]';
        const overview=await action('[data-action="student-progress"]',classReady);
        const complete=await page.evaluate(async start=>{
          const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
          while(document.querySelector('.sp-load-status'))await frame();
          await frame();await frame();
          return Math.round(performance.now()-start);
        },overview.started);
        const overviewCounts=await counters();
        const catalogueCounts=await page.evaluate(()=>Object.fromEntries(Object.entries(window.progressFixture.routes)
          .filter(([route])=>/catalogue|vocabulary_(unit_occurrences|items|contexts|unit_activities)/.test(route))));
        const overviewStages=await page.evaluate(()=>performance.getEntriesByType('measure')
          .filter(entry=>entry.name.startsWith('reporting-overview-')).map(entry=>[entry.name,Math.round(entry.duration)]));
        if(!benchmarkRoot){
          assert.equal(catalogueCounts.vocabulary_unit_occurrences,1);
          assert.equal(catalogueCounts.merit_catalogue_snapshot,1);
          assert.equal(catalogueCounts.vocabulary_contexts??0,0);
          assert.ok(overviewCounts.bytes < count*5000+200000,'Cold Overview payload exceeded the fixture budget');
        }
        const usage=await action(usageButton,usageReady);
        const startUsage=await counters();
        const last7=await action('[data-action="staff-usage-days"][data-value="7"]','[data-action="staff-usage-days"][data-value="7"][aria-pressed="true"]');
        const historical=await action('[data-action="staff-usage-days"][data-value="0"]','[data-action="staff-usage-days"][data-value="0"][aria-pressed="true"]');
        const historicalCounts=await counters();
        const last30=await action('[data-action="staff-usage-days"][data-value="30"]','[data-action="staff-usage-days"][data-value="30"][aria-pressed="true"]');
        const detail=await action('[data-action="staff-usage-student"][data-value="s0"]','.vocab-usage-detail');
        await page.getByRole('button',{name:'Close detail'}).click();
        await action(overviewButton,classReady);
        const warm=await action(usageButton,usageReady);
        let counts=await counters();
        let responsiveness;
        if(!benchmarkRoot){
          assert.equal(startUsage.requests-overviewCounts.requests,1);
          assert.deepEqual(historicalCounts,startUsage);
          assert.deepEqual(counts,startUsage);
          assert.equal(await page.locator('[data-vocab-usage-student-row]').count(),10);
          await page.getByLabel('Select a class').selectOption('assigned');
          await page.getByRole('button',{name:'Show next 10 students'}).click();
          assert.equal(await page.locator('[data-vocab-usage-student-row]').count(),20);
          const chosen=page.locator('[data-action="staff-usage-open-student"]').nth(15);
          await chosen.scrollIntoViewIfNeeded();
          const name=await chosen.textContent();
          const y=await page.evaluate(()=>window.scrollY);
          const id=await chosen.getAttribute('data-value');
          const open=await action('[data-action="staff-usage-open-student"][data-value="'+id+'"]','.sp-individual-dashboard');
          assert.equal(await page.locator('.sp-workspace h1').textContent(),name);
          await page.getByRole('button',{name:'‹ Back to Vocabulary Usage'}).click();
          assert.equal(await page.getByLabel('Select a class').inputValue(),'assigned');
          assert.equal(await page.locator('[data-vocab-usage-student-row]').count(),20);
          assert.ok(Math.abs((await page.evaluate(()=>window.scrollY))-y)<10);
          assert.equal(await chosen.textContent(),name);
          console.log('Usage student navigation acknowledgement',open.acknowledgement);
          await page.getByLabel('Select a class').selectOption('all');
          counts=await counters();
          await page.getByLabel('Find a student').fill('Learner '+(count-1));
          await page.getByRole('button',{name:'Learner '+(count-1),exact:true}).waitFor();
          await action('[data-action="sp-refresh"]','[data-sp-usage-mount] [role="status"]');
          await page.waitForFunction(()=>!document.querySelector('[data-sp-usage-mount] > [role="status"]'));
          assert.equal((await counters()).requests-counts.requests,1);
          await page.evaluate(()=>{window.progressFixture.failNextUsage=true;});
          await action('[data-action="sp-refresh"]','[data-sp-usage-mount] > [role="alert"]');
          assert.ok(await page.locator(usageReady).isVisible());
          assert.equal((await counters()).requests-counts.requests,2);
          responsiveness=await page.evaluate(async count=>{
            const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
            const measure=async callback=>{const start=performance.now();callback();await frame();await frame();return Math.round(performance.now()-start);};
            const search=document.querySelector('[data-action="staff-usage-search"]');
            const usageSearch=await measure(()=>{search.value='Learner '+(count-1);search.dispatchEvent(new Event('input',{bubbles:true}));});
            return {usageSearch};
          },count);
          await action(overviewButton,classReady);
          await page.locator('.sp-grid [data-action="sp-class"][data-class-id="assigned"]').click();
          await page.locator('.sp-tabs [data-tab="students"]').click();
          const classRows=page.locator('.sp-list-table tbody tr');
          assert.equal(await classRows.count(),10);
          await page.getByRole('button',{name:'Show next 10 students'}).click();
          assert.equal(await classRows.count(),20);
          const classSort=await page.evaluate(async()=>{
            const select=document.querySelector('[data-sp-sort]');
            const start=performance.now();
            select.value='days';select.dispatchEvent(new Event('change',{bubbles:true}));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            return Math.round(performance.now()-start);
          });
          assert.equal(await classRows.count(),10);
          const classSearch=await page.evaluate(async count=>{
            const input=document.querySelector('[data-sp-search]');
            const start=performance.now();
            input.value='Learner '+(count-1);input.dispatchEvent(new Event('input',{bubbles:true}));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            return Math.round(performance.now()-start);
          },count);
          assert.equal(await classRows.count(),1);
          assert.equal(await page.getByRole('button',{name:'Show next 10 students'}).isVisible(),false);
          Object.assign(responsiveness,{classSort,classSearch});
          await action('.sp-sidebar [data-action="sp-all"]',classReady);
          await action(usageButton,usageReady);
          const beforeExpiry=await counters();
          await page.evaluate(()=>{
            const clock=Date.now;
            Date.now=()=>clock()+31000;
            try{
              document.querySelector('[data-action="staff-usage-days"][data-value="7"]').click();
              document.querySelector('[data-action="staff-usage-days"][data-value="30"]').click();
            }finally{Date.now=clock;}
          });
          assert.ok(await page.locator(usageReady).isVisible());
          await page.waitForFunction(()=>!document.querySelector('[data-sp-usage-mount] > [role="status"]'));
          assert.equal((await counters()).requests-beforeExpiry.requests,1);
          assert.equal(await page.getByRole('button',{name:'30 days',exact:true}).getAttribute('aria-pressed'),'true');
        }
        console.log(JSON.stringify({count,overview,complete,usage,last7,last30,historical,detail,warm,overviewCounts,startUsage,historicalCounts,counts,responsiveness,catalogueCounts,overviewStages}));
      }finally{await page.close();}
    }
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

browserTest('cold administrator All Classes includes all four populated classes without a catalogue waterfall',async()=>{
  const baseline=process.env.REPORTING_BENCHMARK_ROOT;
  const {server,origin}=await serve(baseline??process.cwd());
  let browser;
  try {
    browser=await playwright.chromium.launch({executablePath});
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',
      body:`const client=(${fixture})('admin',true,false,false,1000); export async function getSupabaseClient(){return client;}`}));
    await page.goto(origin);
    await page.getByRole('button',{name:'Student Progress',exact:true}).waitFor();
    const result=await page.evaluate(async()=>{
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      document.querySelector('[data-action="student-progress"]').click();
      const all=document.querySelector('[data-action="sp-scope"][data-scope="all"]');
      const start=performance.now();
      all.click();
      const deadline=start+15000;
      while(!document.querySelector('.sp-class-card')&&performance.now()<deadline)await frame();
      const roster=Math.round(performance.now()-start);
      while(document.querySelector('.sp-load-status')&&performance.now()<deadline)await frame();
      await frame();await frame();
      const {requests,bytes,rows,routes}=window.progressFixture;
      return {roster,complete:Math.round(performance.now()-start),requests,bytes,rows,occurrenceReads:routes.vocabulary_unit_occurrences};
    });
    assert.ok(await page.getByText('5 classes · 1000 students',{exact:true}).isVisible());
    if(!baseline)assert.ok(result.occurrenceReads<=2);
    console.log('Cold administrator All Classes fixture',JSON.stringify(result));
    if(!baseline){
      await page.getByRole('button',{name:'Vocabulary Usage',exact:true}).click();
      await page.locator('[data-staff-usage]').waitFor();
      await page.getByLabel('Select a class').selectOption('additional1');
      await page.getByLabel('Find a student').fill('Learner 1');
      await page.getByRole('button',{name:'Learner 1',exact:true}).click();
      await page.locator('.sp-individual-dashboard').waitFor();
      assert.equal(await page.locator('.sp-workspace h1').textContent(),'Learner 1');
      await page.getByRole('button',{name:'‹ Back to Vocabulary Usage'}).click();
      assert.equal(await page.getByLabel('Select a class').inputValue(),'additional1');
      assert.equal(await page.getByLabel('Find a student').inputValue(),'Learner 1');
      assert.equal(await page.getByRole('button',{name:'All Classes',exact:true}).getAttribute('aria-pressed'),'true');
    }
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

browserTest('individual analytics loads scoped student evidence and lazy history on desktop and mobile',async()=>{
 const {server,origin}=await serve(process.cwd());
 let browser;
 try{
  browser=await playwright.chromium.launch({executablePath});
  for(const width of [1440,390]){
   const page=await browser.newPage({viewport:{width,height:900}});
   page.setDefaultTimeout(15000);
   try{
    await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:`const client=(${fixture})('teacher',true,false); export async function getSupabaseClient(){return client;}`}));
    await page.goto(origin);
    await page.getByRole('button',{name:'Student Progress',exact:true}).click();
    await page.locator('.sp-grid').getByRole('button',{name:'Assigned class',exact:true}).click();
    await page.locator('.sp-tabs').getByRole('button',{name:'Students',exact:true}).click();
    await page.getByRole('button',{name:'Alex Fixture',exact:true}).click();
    const panel=page.locator('.sp-intel');
    await panel.locator('.sp-intel-stat').first().getByText('12',{exact:true}).waitFor();
    assert.equal(await page.locator('.sp-evidence-card,.sp-learning-areas').count(),0);
    const focus=panel.locator('.sp-focus-summary');
    await focus.getByText('Review practice recommendation',{exact:true}).click();
    assert.equal(await page.evaluate(()=>window.progressFixture.recommendation??null),null);
    await focus.getByRole('button',{name:'Confirm recommendation'}).click();
    await focus.getByText('Practice recommended. Review it in the shared follow-up workflow.').waitFor();
    const recommendation=await page.evaluate(()=>window.progressFixture.recommendation);
    assert.deepEqual(recommendation.studentIds,['a']);
    assert.equal(recommendation.interventionType,'recommendation');
    assert.deepEqual(recommendation.context,{unitNumber:1,vocabularyIds:['fixture-vocabulary'],pathwayId:'meaning',occurrenceId:'fixture-occurrence'});

    assert.ok(await page.locator('.sp-workspace header .sp-student-last-practice').isVisible());
    assert.equal(await page.locator('.sp-report-info').count(),0);
    const notes=page.locator('.sp-period-info-row .sp-evidence-notes');
    assert.equal(await notes.count(),1);assert.equal(await notes.isVisible(),false);
    await page.locator('.sp-period-info-row .sp-inline-info > summary').click();assert.ok(await notes.isVisible());
    await page.locator('.sp-period-info-row .sp-inline-info > summary').click();
    await panel.getByRole('button',{name:'Accuracy',exact:true}).click();
    assert.equal(await panel.getByRole('button',{name:'Accuracy',exact:true}).getAttribute('aria-pressed'),'true');
    await page.locator('[data-intel-tab="performance"]').click();
    await panel.locator('[data-sp-intel-unit]').selectOption('1');
    await page.locator('[data-intel-tab="trouble"]').click();
    const filter=panel.locator('[data-sp-intel-pathway]');
    await filter.evaluate(el=>el.focus());
    const geometry=()=>page.evaluate(()=>Array.from(document.querySelectorAll('.sp-fixed-trouble-table thead th')).map(el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width];}));
    const before=await geometry();
    await filter.evaluate(el=>{window.fixtureFilter=el;window.fixtureShell=document.querySelector('.sp-shell');window.fixtureHeader=document.querySelector('.sp-fixed-trouble-table thead');});
    for(const value of ['meaning','precision_use','spelling_recall','all']){
      await filter.selectOption(value);
      assert.deepEqual(await geometry(),before);
      assert.ok(await filter.evaluate(el=>el===window.fixtureFilter&&document.activeElement===el&&document.querySelector('.sp-shell')===window.fixtureShell&&document.querySelector('.sp-fixed-trouble-table thead')===window.fixtureHeader));
    }
    await filter.selectOption('meaning');
    await page.locator('[data-intel-tab="performance"]').click();
    await panel.locator('.sp-intel-history > summary').click();
    await panel.getByRole('button',{name:'Load question history'}).click();
    await panel.getByText('Fixture target',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:'student-intelligence-'+width+'.png',fullPage:true});
    await page.locator('.sp-sidebar [data-action="sp-tab"][data-tab="students"]').click();
    await page.getByRole('button',{name:'Bela Fixture',exact:true}).click();
    await panel.locator('.sp-intel-stat').first().getByText('24',{exact:true}).waitFor();
    assert.equal(await panel.getByText('Fixture target',{exact:true}).count(),0);
   }finally{await page.close();}
  }
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

browserTest('clearing a merit keeps the selected student visible throughout a delayed reporting refresh',async()=>{
 const {server,origin}=await serve(process.cwd());
 let browser;
 try{
  browser=await playwright.chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  try{
   page.setDefaultTimeout(15000);
   await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:`const client=(${fixture})('teacher',true,false,false,0,true); export async function getSupabaseClient(){return client;}`}));
   await page.goto(origin);
   const initial=page.locator('[data-merit-dialog][open] [data-merit-dismiss]');
   await initial.waitFor();await initial.click();
   await page.getByRole('button',{name:'Student Progress',exact:true}).click();
   await page.getByText('Usage ready · loading mastery and pending merits…').waitFor({state:'hidden'});
   await page.locator('.sp-grid').getByRole('button',{name:'Assigned class',exact:true}).click();
   await page.locator('.sp-tabs').getByRole('button',{name:'Students',exact:true}).click();
   await page.getByRole('button',{name:'Alex Fixture',exact:true}).click();
   await page.locator('.sp-intel-stat').first().getByText('12',{exact:true}).waitFor();
   await page.locator('[data-intel-tab="performance"]').click();
   await page.locator('.live-merit-mount [data-merit-bell]').click();
   await page.evaluate(()=>{
    window.progressFixture.hold();
    window.progressFixture.flashes=[];
    const root=document.querySelector('.sp-shell').parentElement;
    window.progressFixture.flashObserver=new MutationObserver(()=>{
      if(root.querySelector('.sp-workspace header h1')?.textContent!=='Alex Fixture'||
         !root.querySelector('[data-intel-tab="performance"][aria-pressed="true"]'))window.progressFixture.flashes.push(root.querySelector('h1')?.textContent??'missing');
    });
    window.progressFixture.flashObserver.observe(root,{childList:true,subtree:true});
   });
   await page.getByRole('button',{name:'Clear merits for Alex Fixture'}).click();
   await page.locator('[data-merit-dialog][open]').waitFor({state:'hidden'});
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.equal(await page.locator('.sp-workspace header h1').textContent(),'Alex Fixture');
   await page.evaluate(()=>window.progressFixture.release());
   await page.locator('.sp-intel-stat').first().getByText('12',{exact:true}).waitFor();
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.deepEqual(await page.evaluate(()=>{window.progressFixture.flashObserver.disconnect();return window.progressFixture.flashes;}),[]);
   assert.equal(await page.locator('[data-intel-tab="performance"]').getAttribute('aria-pressed'),'true');
  }finally{await page.close();}
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

browserTest('compact class overview opens intelligence without cohort reload and defers selected student mastery',async()=>{
 const {server,origin}=await serve(process.cwd());let browser;
 try{
  browser=await playwright.chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  try{
   page.setDefaultTimeout(15000);
   await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:`const client=(${fixture})('teacher',true,false,false,0,false,true); export async function getSupabaseClient(){return client;}`}));
   await page.goto(origin);
   await page.getByRole('button',{name:'Student Progress',exact:true}).click();
   await page.locator('.sp-grid').getByRole('button',{name:'Assigned class',exact:true}).click();
   await page.locator('.sp-tabs').getByRole('button',{name:'Students',exact:true}).click();
   const before=await page.evaluate(()=>({calls:window.progressFixture.compactCalls,queries:window.progressFixture.queries}));
   await page.getByRole('button',{name:'Alex Fixture',exact:true}).click();
   await page.locator('.sp-intel-stat').first().getByText('12',{exact:true}).waitFor();
   assert.deepEqual(await page.evaluate(()=>({calls:window.progressFixture.compactCalls,queries:window.progressFixture.queries})),before);
   assert.deepEqual(await page.evaluate(()=>window.progressFixture.masteryIds??[]),[]);
   await page.evaluate(()=>window.progressFixture.holdDetails());
   await page.locator('[data-intel-tab="mastery"]').click();
   await page.getByText('Loading Vocabulary progress…').waitFor();
   await page.waitForFunction(()=>window.progressFixture.scopedMastery?.length===4);
   assert.deepEqual(await page.evaluate(()=>window.progressFixture.masteryIds),['a']);
   assert.ok(await page.evaluate(()=>window.progressFixture.scopedMastery.every(([,id])=>id==='a')));
   // Switch before the slow request resolves: Alex's mastery cannot appear for Bela.
   await page.locator('.sp-sidebar [data-action="sp-tab"][data-tab="students"]').click();
   await page.getByRole('button',{name:'Bela Fixture',exact:true}).click();
   await page.locator('.sp-intel-stat').first().getByText('24',{exact:true}).waitFor();
   await page.evaluate(()=>window.progressFixture.releaseDetails());
   await page.locator('[data-intel-tab="mastery"]').click();
   await page.getByText('4/10',{exact:true}).waitFor();
   assert.equal(await page.getByText('8/10',{exact:true}).count(),0);
   assert.deepEqual(await page.evaluate(()=>window.progressFixture.masteryIds),['a','b']);
   assert.equal(await page.evaluate(()=>window.progressFixture.compactCalls),before.calls);
  }finally{await page.close();}
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});


browserTest('Vocabulary Usage starts the scoped report RPC even while its renderer module is held',async()=>{
 const {server,origin}=await serve(process.cwd());let browser;let releaseModule;
 const moduleGate=new Promise(resolve=>{releaseModule=resolve;});
 try{
  browser=await playwright.chromium.launch({executablePath});
  const page=await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:`const client=(${fixture})('teacher',true,false,true,0,false,true); export async function getSupabaseClient(){return client;}`}));
  await page.route(url=>url.pathname.endsWith('/src/vocabulary/staff-usage.js'),async route=>{await moduleGate;await route.continue();});
  await page.goto(origin);
  await page.getByRole('button',{name:'Student Progress',exact:true}).click();
  await page.locator('.sp-warm-summary').waitFor();
  assert.equal(await page.evaluate(()=>window.progressFixture.usageRpcCalls??0),0);
  await page.getByRole('button',{name:'Vocabulary Usage',exact:true}).click();
  await page.waitForFunction(()=>window.progressFixture.usageRpcCalls===1);
  assert.equal(await page.locator('[data-staff-usage]').count(),0);
  releaseModule();
  await page.locator('[data-staff-usage]').waitFor();
  assert.equal(await page.evaluate(()=>window.progressFixture.usageRpcCalls),1);
  await page.close();
 }finally{releaseModule();await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

browserTest('class intelligence does not block class overview and rejects responses from a previous class',async()=>{
 const {server,origin}=await serve(process.cwd());let browser;
 try{
  browser=await playwright.chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  try{
   await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:`const client=(${fixture})('teacher',true,false,false,0,false,true); export async function getSupabaseClient(){return client;}`}));
   await page.goto(origin);
   await page.getByRole('button',{name:'Student Progress',exact:true}).click();
   await page.evaluate(()=>window.progressFixture.holdClassIntelligence());
   await page.locator('.sp-grid').getByRole('button',{name:'Assigned class',exact:true}).click();
   await page.getByText('Loading class learning evidence…').waitFor();
   await page.getByRole('heading',{name:'Learning activity'}).waitFor();
   await page.waitForFunction(()=>window.progressFixture.classIntelCalls===1);
   await page.locator('.sp-class-nav summary').click();
   await page.locator('.sp-sidebar').getByRole('button',{name:'Empty assigned class',exact:true}).click();
   await page.getByText('No qualifying practice opportunities.',{exact:false}).waitFor();
   await page.evaluate(()=>window.progressFixture.releaseClassIntelligence());
   await page.waitForFunction(()=>performance.getEntriesByName('reporting-class-intelligence').length>=2);
   assert.equal(await page.locator('[data-class-intelligence]').getByText('Unit 1 · Paraphrasing',{exact:true}).count(),0);
   await page.locator('.sp-class-nav summary').click();
   await page.locator('.sp-sidebar').getByRole('button',{name:'Assigned class',exact:true}).click();
   await page.locator('[data-class-intelligence]').getByText('Unit 1 · Paraphrasing',{exact:true}).waitFor();
   await page.locator('.sp-ci-priority').filter({hasText:'Unit 1 · Paraphrasing'}).locator('.sp-ci-evidence > summary').click();
   await page.locator('[data-class-intelligence] summary').filter({hasText:'Foundation · 2'}).click();
   await page.locator('[data-class-intelligence]').getByRole('button',{name:'Alex Fixture',exact:true}).waitFor();
   await page.locator('.sp-ci-group.is-foundation').getByRole('checkbox',{name:'Select Alex Fixture'}).check();
   await page.locator('.sp-ci-priority .sp-ci-evidence[open] [data-ci-selection]').filter({hasText:'1 selected: Alex Fixture'}).waitFor();
   await page.locator('.sp-ci-priority .sp-ci-evidence[open]').getByRole('button',{name:'Clear selection'}).click();
   await page.locator('.sp-ci-priority .sp-ci-evidence[open] [data-ci-selection]').filter({hasText:'No students selected.'}).waitFor();
   await page.locator('[data-ci-filter="path"]').selectOption('meaning');
   assert.equal(await page.locator('.sp-ci-priority:visible').count(),0);
   await page.locator('[data-ci-filter="path"]').selectOption('all');
   assert.equal(await page.locator('.sp-ci-priority:visible').count(),1);
   assert.equal(await page.evaluate(()=>window.progressFixture.compactCalls),1);
   await page.locator('[data-sp-period]').selectOption('last30');
   await page.locator('.sp-chart-long').waitFor();
   const chart=page.locator('.sp-chart-long');
   assert.ok(await chart.locator('[data-action="sp-overview-day"]').count()>=30);
   const ticks=await chart.locator('.sp-column-date:visible').evaluateAll(nodes=>nodes.map(n=>({left:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right})));
   assert.ok(ticks.length<=7);
   assert.ok(ticks.every((tick,i)=>i===0||tick.left>=ticks[i-1].right),'date ticks must not overlap');
   await chart.locator('[data-action="sp-overview-day"]').first().click();
   await page.locator('.sp-day-detail').waitFor();
  }finally{await page.close();}
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

browserTest('class priority handoff requires explicit confirmation and links only selected recipients',async()=>{
 const {server,origin}=await serve(process.cwd());let browser;
 try{
  browser=await playwright.chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  try{
   await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:`const client=(${fixture})('teacher',true,false,false,0,false,true); export async function getSupabaseClient(){return client;}`}));
   await page.goto(origin);
   await page.evaluate(()=>window.progressFixture.includeTargets=true);
   await page.getByRole('button',{name:'Student Progress',exact:true}).click();
   await page.locator('.sp-grid').getByRole('button',{name:'Assigned class',exact:true}).click();
   const priority=page.locator('.sp-ci-priority').filter({hasText:'Unit 1 · Paraphrasing'});
   await priority.waitFor();
   assert.equal(await priority.locator('.sp-ci-evidence').evaluate(el=>el.open),false);
   const prepare=priority.getByRole('button',{name:'Prepare homework',exact:true});
   assert.equal(await prepare.isEnabled(),true);
   await page.setViewportSize({width:390,height:844});
   const bounds=await prepare.boundingBox();
   assert.ok(bounds&&bounds.x>=0&&bounds.x+bounds.width<=390,'primary action fits mobile viewport');
   await page.setViewportSize({width:1440,height:900});
   await priority.getByRole('button',{name:'Prepare homework'}).click();
   const form=page.locator('.hw-composer');
   await form.waitFor();
   await page.getByText('2 students selected',{exact:true}).first().waitFor();
   await form.getByRole('button',{name:'Edit selection'}).click();
   await page.locator('[data-hw-student-dialog]').getByText('Bela Fixture',{exact:true}).click();
   await page.locator('[data-hw-student-dialog]').getByRole('button',{name:'Done'}).click();
   await page.getByText('1 student selected',{exact:true}).first().waitFor();
   assert.equal(await form.locator('[name="unit"]').inputValue(),'1');
   assert.equal(await form.locator('[name="pathway"]').inputValue(),'paraphrasing');
   assert.equal(await form.locator('[name="scope"][value="selected"]').isChecked(),true);
   await form.locator('[name="vocabularyTarget"][value="o2"]').uncheck();
   await form.locator('[name="due"]').fill('2099-12-30T12:00');
   await form.getByRole('button',{name:'Preview assignment',exact:true}).click();
   await page.getByRole('heading',{name:'Unit 1 · Paraphrasing follow-up'}).waitFor();
   assert.equal(await page.evaluate(()=>window.progressFixture.targetedHomeworkArgs??null),null);
   const roster=page.getByRole('list',{name:'Assignment recipients'});
   await roster.waitFor();
   assert.equal(await roster.locator('button,input').count(),0);
   await roster.getByText('Alex Fixture').waitFor();
   assert.equal(await roster.getByText('Bela Fixture').count(),0);
   await page.getByRole('button',{name:'Publish targeted homework'}).click();
   const linked=page.getByRole('region',{name:'Targeted intervention'});
   await linked.waitFor();
   const published=await page.evaluate(()=>window.progressFixture.targetedHomeworkArgs);
   assert.deepEqual(published.p_students,['a']);
   assert.deepEqual(published.p_occurrences,['o1']);
   assert.equal(published.p_unit,1);
   assert.equal(published.p_pathway,'paraphrasing');
   await page.evaluate(()=>window.progressFixture.targetedCompleted=true);
   await page.getByRole('button',{name:'Refresh data'}).click();
   await linked.getByText('Pending comparable independent check',{exact:false}).waitFor();
   await linked.getByRole('button',{name:'Mark practice reviewed'}).click();
   await page.getByRole('button',{name:'Confirm review'}).click();
   await linked.getByText('Insufficient independent follow-up evidence',{exact:false}).waitFor();

  }finally{await page.close();}
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

