import {openTeacherNotifications, resetTeacherNotifications, notificationState, setHomeworkUpdates, homeworkAcknowledgementRows} from './views/teacher-notifications.js';
import { classIntelligenceKey, renderClassIntelligence, handleClassIntelligenceControl } from './reporting/class-intelligence.js?v=phase3b-v1-ux-v1-phase3c-v1-homework-ux-v1';
import { buildClassOverview } from './reporting/student-progress-overview.js?v=class-teacher-names-v1';
import { WRITING_RETENTION_UI_ENABLED } from './writing/retention.js';
import { ASSESSMENT_CENTRE_ENABLED, assessmentTransport } from './assessment/transport.js?v=assessment-centre-v1';
import { createReportingCache } from './reporting/snapshot-cache.js?v=reporting-architecture-v1';
import {startBattleInvitations} from './vocabulary/battle-invitations.js?v=invitation-style-v1';
import { loadChecker } from './reporting/activity-checker.js?v=adaptive-v3-2c-v1';
import { fetchPendingWriting, openPendingWriting } from './writing/pending-writing.js?v=adaptive-v3-2c-v1';
import { setPendingWriting, getPendingWriting } from './views/pending-writing.js?v=adaptive-v3-2c-v1';
import { openWritingActivity } from './writing/teacher-report.js?v=2';
import { openWritingAssessor } from './assessor/controller.js';
import { takeReturnPath, clearReturnTarget, getSessionStorage } from './return-target.js';
import { takeVocabularyUsageLink } from './reporting/usage-link.js?v=unified-reporting-v1';
import { signIn, changePassword, getCurrentProfile } from './auth.js';
import { loadApps } from './api.js';
import { getSupabaseClient } from './supabase.js';
import { createStudentAccount, createTeacherAccount, resetAccountPassword, setAccountActive, deleteAccount } from './admin/accounts.js';
import { createClass, renameClass, assignTeacherToClass, unassignTeacherFromClass, transferStudent, retireClass } from './admin/classes.js';
import { loadAdminData } from './admin/data.js';
import { loadStudentMasteryDetails, loadTeacherActivityData, markMeritAwarded, markMeritsAwardedBatch, shouldUsePreviewFixture } from './admin/activity-data.js?v=merit-notification-revision-v1-merit-integrity-v1-scope-v1-timeout-v1-reporting-architecture-v1-cold-v1-class-teacher-names-v1-numbered-merits-v2-last-practice-v1-individual-analytics-v1-merit-dates-v1-server-summary-v1-individual-detail-v1-mastery-usage-v1';
import { refreshFastMeritSnapshot } from './admin/fast-merit-snapshot.js?v=merit-notification-revision-v1-merit-integrity-v1-numbered-merits-v2-merit-dates-v1';
import { applyActivityListFilters, newActivityListState } from './admin/activity-list-ui.js?v=focused-v1';
import { parseStudentCsv, validateStudentImport, bulkProvisionStudents } from './admin/import.js';
import { renderLogin } from './views/login.js?v=public-demo-v1';
import { renderChangePassword } from './views/change-password.js';
import { renderHome, resetMeritPopup, updateHomeMerits, renderExternalMerits, updateHomeHomeworkCount } from './views/home.js?v=admin-sandbox-v1-notifications-v1-design-v2-click-v1-homework-card-v1-merit-dates-v1';
import { renderAdmin } from './views/admin.js?v=numbered-merits-v2';
import { renderStudentProgress, updateProgressStudentRows, updateStudentIntelligenceFilter } from './views/student-progress.js?v=chart-alignment-v31-classroom-v1-scope-v1-polish-v1-unified-reporting-v1-reporting-architecture-v1-class-teacher-names-v1-last-practice-v1-individual-analytics-v2-design-v1-premium-ui-v1-uk-date-v1-declutter-v1-stable-filters-v1-mastery-design-v1-info-v1-phase3a-v1-individual-detail-v1-phase3b-v1-ux-v1-phase3c-v2-homework-ux-v1';
import { reportingPeriod, schoolDay } from './reporting/periods.js';
import { escapeHtml } from './views/html.js';

export function routeForProfile(profile) {
  if (!profile) return 'login';
  if (profile.must_change_password) return 'change-password';
  return 'home';
}

export async function loadAppState(client) {
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user) return { view:'login' };
  try {
    const profile = await getCurrentProfile(client);
    if (profile.must_change_password) return { view:'change-password', profile };
    const apps = await loadApps(client);
    return { view:'home', profile, apps };
  } catch (error) { return { view:'error', error }; }
}

function renderError(root, message) {
  root.innerHTML = `<section class="auth-shell"><div class="auth-card"><p class="eyebrow">iGCSE Self-Study</p><h1>Unable to continue</h1><div class="notice" role="alert">${escapeHtml(message)}</div><button class="button" data-action="retry">Try again</button></div></section>`;
}

export async function bootApp(clientOverride = null) {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = '<div class="loading">Loading Self-Study Hub…</div>';
  let client;
  try { client = clientOverride ?? await getSupabaseClient(); }
  catch (error) {
    const code = ['HUB-START-01-DEPENDENCY','HUB-START-01-EXPORT','HUB-START-01-INIT'].includes(error?.code) ? error.code : 'HUB-START-01';
    renderError(root, 'The Self-Study service could not start. Try again. If this continues, tell your teacher the code '+code+'.');
    // Retry only initialisation, not the document or an OAuth callback URL.
    root.querySelector('[data-action="retry"]')?.addEventListener('click', () => void bootApp(), { once: true });
    return;
  }

  let currentState = { view:'login' };
  let stopBattleInvitations=()=>{};
  let stopStudentNotifications=()=>{};
  let notificationGeneration=0;
  const clearStudentNotifications=()=>{notificationGeneration++;stopStudentNotifications();};
  let assessorController = null;
  let assessmentCleanup = null;
  const disposeAssessment=()=>{assessmentCleanup?.();assessmentCleanup=null;};
  let cachedHomeState = null;
  let adminLoadPromise = null;
  let activityLoadPromise = null;
  let activityGeneration = 0;
  let progressGeneration = 0;
  let progressState = null;
  let usageStudentReturn=null;
  const progressCache = createReportingCache();
  const usageCache = createReportingCache();
  const detailCache = createReportingCache({maxEntries:2});
  const masteryCache=createReportingCache({maxEntries:4});
  const masteryPending=new Map();
  const intelligenceCache=new Map();
  const classIntelCache=new Map(),classIntelPending=new Map();
  const intelligencePending=new Map();
  let intelligenceGeneration=0;
  const invalidateIntelligence=()=>{intelligenceGeneration++;classIntelCache.clear();classIntelPending.clear();intelligenceCache.clear();intelligencePending.clear();masteryCache.clear();masteryPending.clear();if(progressState)progressState={...progressState,studentIntelligence:null,classIntelligence:null,studentMastery:null,intelHistoryLoaded:false,intelHistoryLoading:false,intelOffset:0};};
  const clearReportingData=()=>{usageStudentReturn=null;progressCache.clear();usageCache.clear();detailCache.clear();invalidateIntelligence();};
  // In-memory snapshots are tied to the current authorised reporting visit and scope.
  const reportFreshMs=30000;
  const reportPaint=(name,start)=>{
    const generation=progressGeneration;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(generation===progressGeneration)performance.measure('reporting-'+name,{start,end:performance.now()});
    }));
  };
  let usageStylePromise=null,usageModulePromise=null;
  const measureReportingStage=(name,work)=>{
    const started=performance.now();
    return Promise.resolve().then(work).finally(()=>performance.measure('reporting-'+name,{start:started,end:performance.now()}));
  };
  const prepareUsageModule=()=>usageModulePromise??=measureReportingStage('usage-module',()=>import('./vocabulary/staff-usage.js?v=unified-reporting-v1-window-v1-spotlight-v1-architecture-v1-calendar-v1-parallel-v1'))
    .catch(error=>{usageModulePromise=null;throw error;});
  // Only warm static assets after the authorised class report has painted.
  // Never fetch learner data before the user opens Vocabulary Usage.
  const warmUsageAssets=()=>{
    const warm=()=>{
      if(currentState.view!=='student-progress'||!staffProgress()||usageSection())return;
      prepareUsageModule().catch(()=>{});
      if(!document.querySelector('link[data-sp-usage-preload],link[data-sp-usage-style]')){
        const link=document.createElement('link');
        link.rel='preload';link.as='style';link.href=new URL('../vocabulary-staff-usage.css',import.meta.url).href;
        link.dataset.spUsagePreload='true';document.head.append(link);
      }
    };
    requestAnimationFrame(()=>requestAnimationFrame(()=>{if(typeof requestIdleCallback==='function')requestIdleCallback(warm);else setTimeout(warm,0);}));
  };
  // Detached DOM preserves controls and avoids duplicate IDs or hidden selectors.
  const renderedReports=new Map();
  const clearRenderedReports=()=>renderedReports.clear();
  const invalidateRosterReporting=()=>{
    activityLoadPromise=null;
    activityGeneration++;
    progressGeneration++;
    clearReportingData();
    clearRenderedReports();
    progressState=null;
    if(cachedHomeState)cachedHomeState={...cachedHomeState,activityDashboard:null};
    currentState={...currentState,activityDashboard:null};
  };
  const reportIdentity=()=>JSON.stringify([currentState.profile?.id,currentState.profile?.role,progressState?.scope]);
  const saveRenderedReport=()=>{
    const dataSavedAt=usageSection()?progressState?.usageSavedAt:progressState?.snapshotSavedAt;
    if(!dataSavedAt||Date.now()-dataSavedAt>=reportFreshMs)return;
    if(!progressState||!staffProgress()||progressState.usageStudentId||progressState.classId||progressState.studentId||progressState.loading||progressState.refreshing||progressState.usageLoading||progressState.error||progressState.usageError)return;
    const section=progressState.section;
    if(section==='classes'&&(!progressState.snapshot||progressState.snapshot.detailsPending))return;
    if(section==='vocabulary'&&!progressState.usageData)return;
    const node=root.querySelector(':scope > .sp-shell');if(!node)return;
    renderedReports.set(section,{identity:reportIdentity(),node,savedAt:dataSavedAt});
  };
  const restoreRenderedReport=section=>{
    const saved=renderedReports.get(section);
    if(!saved||saved.identity!==reportIdentity()||Date.now()-saved.savedAt>reportFreshMs)return false;
    root.replaceChildren(saved.node);return true;
  };
  let progressReturn = false;
  const staffProgress = () => ['admin','teacher'].includes(currentState.profile?.role) && currentState.profile.active === true && !currentState.profile.must_change_password;
  let usageModule=null;
  const usageSection=()=>progressState?.section==='vocabulary';
  const usageNav=()=>'<div class="sp-warm-tabs sp-unified-tabs" role="group" aria-label="Reporting sections"><button class="sp-button" data-action="sp-report-section" data-section="classes" aria-pressed="false">Class Overview</button><button class="sp-button" data-action="sp-report-section" data-section="vocabulary" aria-pressed="true">Vocabulary Usage</button></div>';
  const drawUsage=()=>{
    if(!staffProgress()||currentState.view!=='student-progress'||!usageSection())return;
    renderedReports.delete('vocabulary');
    const scope=progressState.scope==='all'&&currentState.profile.role==='admin'?'all':'mine';
    const scopeNav=currentState.profile.role==='admin'?'<div class="sp-warm-tabs sp-scope-tabs" role="group" aria-label="Class access scope">'+['mine','all'].map(s=>'<button class="sp-button" data-action="sp-scope" data-scope="'+s+'" aria-pressed="'+(s===scope)+'">'+(s==='mine'?'My Classes':'All Classes')+'</button>').join('')+'</div>':'<span class="sp-scope-label">My Classes</span>';
    root.innerHTML='<section class="sp-shell sp-warm-overview sp-unified-usage"><div class="sp-warm-hero"><div class="sp-warm-heading"><span class="sp-breadcrumb">Teacher analytics / Vocabulary Usage</span><h1>Student Progress</h1><p>Monitor vocabulary practice and progress.</p></div><div class="sp-warm-art" aria-hidden="true"></div><div class="sp-warm-actions"><button class="sp-button" data-action="sp-refresh">↻ Refresh</button><button class="sp-button" data-action="sp-home">‹ Back to Hub</button></div></div><div class="sp-unified-nav">'+usageNav()+scopeNav+'</div><div data-sp-usage-mount></div></section>';
    const mount=root.querySelector('[data-sp-usage-mount]');
    if(progressState.usageLoading&&!progressState.usageData){mount.innerHTML='<p role="status">Loading vocabulary usage…</p>';return;}
    if(!progressState.usageData||!usageModule){mount.innerHTML='<p role="alert">Vocabulary usage is unavailable.</p><button class="sp-button" data-action="sp-refresh">Try again</button>';return;}
    usageModule.renderVocabularyStaffUsage(mount,progressState.usageData,{days:progressState.usageDays,classId:progressState.usageClassId,studentId:progressState.usageStudentId,now:new Date(progressState.usageData.asOf??Date.now()),embedded:true});
    if(progressState.usageLoading)mount.insertAdjacentHTML('afterbegin','<p role="status">Refreshing vocabulary usage. Showing the previous snapshot.</p>');
    if(progressState.usageError)mount.insertAdjacentHTML('afterbegin','<p role="alert">Vocabulary usage refresh failed. Please retry.</p>');

  };
  const loadUsage=async({reuse=false}={})=>{
    if(!staffProgress()||!usageSection())return;
    const start=performance.now();
    const generation=++progressGeneration,scope=currentState.profile.role==='admin'&&progressState.scope==='all'?'all':'mine';
    const days=progressState.usageDays,identity=reportIdentity();
    const fullKey=JSON.stringify([identity,'all-recorded']),recentKey=JSON.stringify([identity,'recent']);
    const full=usageCache.get(fullKey),recent=usageCache.get(recentKey);
    const key=full?.value.totals||days===0&&!recent?.value.totals?fullKey:recentKey;
    const available=(days===0&&!recent?.value.totals?full:recent??full);
    const retained=available?.value??null;
    progressState={...progressState,usageData:retained,usageSavedAt:available?.savedAt,usageLoading:!reuse||!available||Date.now()-available.savedAt>=reportFreshMs,usageError:false};
    drawUsage();
    if(!progressState.usageLoading){reportPaint('usage-cache-hit',start);return;}
    const profile=currentState.profile;
    const valid=()=>generation===progressGeneration&&currentState.view==='student-progress'&&staffProgress()&&reportIdentity()===identity&&usageSection();
    try{
      const data=await usageCache.load(key,async()=>{
        const now=new Date();
        // Initiate the authorised RPC independently of lazy JS/CSS. No serial
        // wait for the renderer's module graph before the network request.
        const summaryRequest=typeof client.rpc==='function'?measureReportingStage('usage-rpc',()=>client.rpc('vocabulary_usage_summary',{p_assigned_only:scope!=='all',p_as_of:now.toISOString()})):Promise.resolve(undefined);
        const moduleRequest=prepareUsageModule();
        const styleRequest=usageStylePromise??=measureReportingStage('usage-style',()=>new Promise((resolve,reject)=>{
          const existing=document.querySelector('link[data-sp-usage-style]');
          if(existing?.sheet){resolve();return;}
          const link=existing??document.createElement('link');
          link.rel='stylesheet';link.href=new URL('../vocabulary-staff-usage.css',import.meta.url).href;
          link.dataset.spUsageStyle='true';
          link.addEventListener('load',resolve,{once:true});
          link.addEventListener('error',()=>{link.remove();reject(Error('Usage stylesheet unavailable'));},{once:true});
          if(!existing)document.head.append(link);
        })).catch(error=>{usageStylePromise=null;throw error;});
        const [module,summaryResult]=await Promise.all([moduleRequest,summaryRequest,styleRequest]);
        usageModule=module;
        return module.loadVocabularyStaffUsage(client,profile,{scope,days,now,summaryResult});
      });
      if(!valid())return;
      progressState={...progressState,usageData:data,usageSavedAt:usageCache.get(key)?.savedAt,usageLoading:false,usageClassId:data.classes.some(c=>c.id===progressState.usageClassId)?progressState.usageClassId:'all'};drawUsage();reportPaint('usage-ready',start);
    }catch(error){
      if(!valid())return;
      if(error?.code==='42501'){clearReportingData();clearRenderedReports();}
      const transient=['57014','PGRST003','53300'].includes(error?.code);
      progressState={...progressState,usageLoading:false,usageData:transient?retained:null,usageError:true};drawUsage();
    }
  };
  const confirmedRecommendations=new Set();
  const intelParams=(studentId,offset=0,limit=1)=>({
    p_student:studentId,p_start:new Date(progressState.period.start).toISOString(),
    p_end:new Date(progressState.period.end).toISOString(),
    p_unit:null,p_pathway:null,p_limit:limit,p_offset:offset,p_include_history:limit>1,p_assigned_only:progressState.scope!=='all'
  });
  const intelKey=id=>JSON.stringify([currentState.profile?.id,progressState?.scope,id,progressState?.period?.start,progressState?.period?.end]);
  const ensureIntelligence=()=>{
    if(!staffProgress()||!progressState?.studentId||!progressState?.period||!progressState?.snapshot||progressState.loading)return;
    if(!progressState.snapshot.students?.some(s=>s.studentId===progressState.studentId))return;
    const studentId=progressState.studentId,key=intelKey(studentId);
    if(progressState.studentIntelligence?.key===key)return;
    const cached=intelligenceCache.get(key);
    if(cached && Date.now()-cached.savedAt<reportFreshMs){
      progressState={...progressState,studentIntelligence:{studentId,key,periodStart:progressState.period.start,periodEnd:progressState.period.end,scope:progressState.scope,data:cached.data},intelHistoryLoaded:false,intelHistoryLoading:false,intelOffset:0};
      queueMicrotask(()=>{if(progressState?.studentId===studentId&&intelKey(studentId)===key)drawProgress();});
      return;
    }
    if(intelligencePending.has(key))return;
    const token=Symbol(key),generation=intelligenceGeneration;
    intelligencePending.set(key,token);
    const started=performance.now();
    client.rpc('student_learning_intelligence',intelParams(studentId)).then(({data,error})=>{
      if(error)throw error;
      if(generation!==intelligenceGeneration)return;
      intelligenceCache.set(key,{data,savedAt:Date.now()});
      while(intelligenceCache.size>12)intelligenceCache.delete(intelligenceCache.keys().next().value);
      if(currentState.view==='student-progress'&&progressState?.studentId===studentId&&intelKey(studentId)===key){
        progressState={...progressState,studentIntelligence:{studentId,key,periodStart:progressState.period.start,periodEnd:progressState.period.end,scope:progressState.scope,data},intelHistoryLoaded:false,intelOffset:0};
        drawProgress();
        performance.measure('reporting-student-intelligence',{start:started,end:performance.now()});
      }
    }).catch(error=>{
      if(generation!==intelligenceGeneration)return;
      if(error?.code==='42501')clearReportingData();
      if(currentState.view==='student-progress'&&progressState?.studentId===studentId&&intelKey(studentId)===key){
        progressState={...progressState,studentIntelligence:{studentId,key,periodStart:progressState.period.start,periodEnd:progressState.period.end,scope:progressState.scope,data:{error:true}}};
        drawProgress();
      }
    }).finally(()=>{if(intelligencePending.get(key)===token)intelligencePending.delete(key);});
  };
  const loadIntelligenceHistory=async(offset=0)=>{
    const studentId=progressState?.studentId;
    if(!studentId||!progressState?.period||!staffProgress()||progressState.intelHistoryLoading)return;
    const key=intelKey(studentId),generation=intelligenceGeneration;
    const filterKey=JSON.stringify([progressState.intelUnit,progressState.intelPathway]);
    progressState={...progressState,intelHistoryOpen:true,intelHistoryLoading:true};
    const params=intelParams(studentId,offset,20);
    params.p_unit=progressState.intelUnit&&progressState.intelUnit!=='all'?Number(progressState.intelUnit):null;
    params.p_pathway=progressState.intelPathway&&progressState.intelPathway!=='all'?progressState.intelPathway:null;
    const {data,error}=await client.rpc('student_learning_intelligence',params);
    if(generation!==intelligenceGeneration||currentState.view!=='student-progress'||progressState?.studentId!==studentId||intelKey(studentId)!==key||filterKey!==JSON.stringify([progressState.intelUnit,progressState.intelPathway]))return;
    if(error){progressState={...progressState,intelHistoryLoading:false};drawProgress();return;}
    progressState={...progressState,intelHistoryLoaded:true,intelHistoryOpen:true,intelHistoryLoading:false,intelOffset:offset,studentIntelligence:{studentId,key,periodStart:progressState.period.start,periodEnd:progressState.period.end,scope:progressState.scope,data:{...progressState.studentIntelligence?.data,history:data.history,historyTotal:data.historyTotal}}};
    drawProgress();
  };
  const masteryKey=()=>JSON.stringify([reportIdentity(),progressState?.studentId,progressState?.classId,progressState?.period?.asOf]);
  const ensureStudentMastery=()=>{
    if(!staffProgress()||!progressState?.studentId||!progressState.period||progressState.loading||
      progressState.studentIntelTab!=='mastery'||!progressState.snapshot?.masteryDeferred)return;
    const studentId=progressState.studentId,classId=progressState.classId,asOf=progressState.period.asOf;
    if(!progressState.snapshot.students?.some(s=>s.studentId===studentId&&s.classId===classId))return;
    const key=masteryKey();
    if(progressState.studentMastery?.key===key||masteryPending.has(key))return;
    const cached=masteryCache.get(key);
    const context={key,studentId,classId,asOf,scope:progressState.scope};
    const matches=()=>currentState.view==='student-progress'&&staffProgress()&&progressState?.studentId===studentId&&masteryKey()===key;
    if(masteryCache.fresh(key)){
      progressState={...progressState,studentMastery:{...context,data:cached.value}};
      queueMicrotask(()=>{if(matches())drawProgress();});return;
    }
    const token=Symbol(key),generation=intelligenceGeneration;
    masteryPending.set(key,token);
    const started=performance.now();
    const assignedActorId=progressState.scope==='all'?null:currentState.profile.id;
    masteryCache.load(key,()=>loadStudentMasteryDetails(client,{studentId,classId,asOf,assignedActorId,measure:(stage,work)=>measureReportingStage(stage,work)}))
      .then(data=>{
        if(generation!==intelligenceGeneration||!matches())return;
        progressState={...progressState,studentMastery:{...context,data}};drawProgress();
        reportPaint('student-mastery',started);
      }).catch(error=>{
        if(generation!==intelligenceGeneration||!matches())return;
        if(error?.code==='42501'){
          clearReportingData();progressState={...progressState,snapshot:null,snapshotKey:null,error:'Student reporting access is unavailable. Refresh to retry.'};
        }else progressState={...progressState,studentMastery:{...context,error:true}};
        drawProgress();
      }).finally(()=>{if(masteryPending.get(key)===token)masteryPending.delete(key);});
  };
  // One class-only RPC, independent of the existing overview paint.
  const ensureClassIntelligence=()=>{
    if(!staffProgress()||!progressState?.classId||progressState.studentId||progressState.tab!=='overview'||progressState.loading||progressState.refreshing||progressState.snapshot?.preview||!progressState.period||!progressState.snapshot)return;
    const actor=currentState.profile.id, key=classIntelligenceKey(actor,progressState);
    const {classId,scope,period}=progressState;
    const generation=intelligenceGeneration;
    const valid=()=>currentState.view==='student-progress'&&staffProgress()&&!usageSection()&&!progressState?.studentId&&progressState?.tab==='overview'&&generation===intelligenceGeneration&&classIntelligenceKey(currentState.profile.id,progressState)===key;
    const display=data=>{
      if(!valid())return;
      progressState={...progressState,classIntelligence:{classId,scope,start:period.start,end:period.end,asOf:period.asOf,data}};
      const group=buildClassOverview(progressState.snapshot).classes.find(c=>c.classId===classId);
      const panel=root.querySelector('[data-class-intelligence]');
      if(group&&panel)panel.outerHTML=renderClassIntelligence(group,data);
    };
    if(progressState.classIntelligence?.classId===classId&&progressState.classIntelligence?.scope===scope&&progressState.classIntelligence?.start===period.start&&progressState.classIntelligence?.end===period.end&&progressState.classIntelligence?.asOf===period.asOf)return;
    const cached=classIntelCache.get(key);
    if(cached&&Date.now()-cached.at<reportFreshMs){display(cached.data);return;}
    if(classIntelPending.has(key))return;
    const token=Symbol(key);
    classIntelPending.set(key,token);
    const started=performance.now();
    Promise.resolve().then(()=>client.rpc('class_learning_intelligence',{p_class:classId,p_start:new Date(period.start).toISOString(),p_end:new Date(period.end).toISOString(),p_assigned_only:scope!=='all'})).then(({data,error})=>{
      if(error)throw error;
      if(generation!==intelligenceGeneration)return;
      classIntelCache.set(key,{data,at:Date.now()});
      while(classIntelCache.size>8)classIntelCache.delete(classIntelCache.keys().next().value);
      display(data);
      performance.measure('reporting-class-intelligence',{start:started,end:performance.now()});
    }).catch(()=>display({error:true})).finally(()=>{if(classIntelPending.get(key)===token)classIntelPending.delete(key);});
  };
  const drawProgress = options => { if (currentState.view === 'student-progress' && staffProgress() && progressState) {if(usageSection())drawUsage();else {if(progressState.fromUsage&&progressState.studentId){const row=progressState.snapshot?.students?.find(s=>s.studentId===progressState.studentId);if(row)progressState.classId=row.classId;}renderedReports.delete('classes');renderStudentProgress(root,progressState,options);ensureIntelligence();ensureStudentMastery();ensureClassIntelligence();}} };
  const loadProgress = async ({reuse=false,retainCurrent=false}={}) => {
    if (!staffProgress() || !progressState) return;
    if(usageSection())return loadUsage({reuse});
    activityGeneration++;
    progressReturn=false;
    let period;
    try { period = reportingPeriod(progressState.kind,{from:progressState.from,to:progressState.to}); if (progressState.kind==='custom' && period.end-period.start > 31*86400000) throw new RangeError('Choose at most 31 calendar days.'); }
    catch(error) { progressGeneration++; progressState={...progressState,error:error.message,snapshot:null,loading:false,period:null,awaitingDates:true}; drawProgress(); return; }
    const start=performance.now();
    const generation=++progressGeneration, actor=currentState.profile.id;
    const scope=currentState.profile.role==='admin'&&progressState.scope==='all'?'all':'mine';
    const periodKey=JSON.stringify([progressState.kind,progressState.kind==='custom'?progressState.from:null,progressState.kind==='custom'?progressState.to:null,schoolDay(period.asOf),scope]);
    const identity=reportIdentity();
    const overviewKey=JSON.stringify([identity,periodKey,'overview']);
    const key=overviewKey;
    const cached=progressCache.get(key);
    const currentSnapshot=retainCurrent&&progressState.snapshotKey===periodKey?progressState.snapshot:null;
    const retained=currentSnapshot??cached?.value.snapshot??null;
    const keepVisible=Boolean(currentSnapshot);
    const isCurrent=()=>generation===progressGeneration && currentState.view==='student-progress' && staffProgress() && reportIdentity()===identity && !usageSection();
    const fresh=reuse&&progressCache.fresh(key);
    progressState={...progressState,period:keepVisible?progressState.period:cached?.value.period??period,snapshot:retained,snapshotKey:retained?periodKey:null,snapshotSavedAt:cached?.savedAt,loading:!fresh,refreshing:!fresh&&Boolean(retained),error:null,awaitingDates:false};
    // Ordinary merit reconciliation must not replace an authorised student page with a loading overview.
    if(!keepVisible)drawProgress();
    if(fresh){reportPaint('overview-cache-hit',start);warmUsageAssets();return;}
    try {
      const result=await progressCache.load(key,async publish=>{
        const snapshot=await loadTeacherActivityData(client,{now:new Date(period.asOf),selectedPeriod:period,assignedActorId:scope==='mine'?actor:null,useEvidenceRpc:true,deferMastery:true,
          measure:(stage,work)=>{
            const start=performance.now();
            const finish=()=>performance.measure('reporting-overview-'+stage,{start,end:performance.now()});
            try {
              const result=work();
              if (typeof result?.then === 'function') return Promise.resolve(result).finally(finish);
              finish();
              return result;
            } catch(error) { finish(); throw error; }
          },
          loadSharedDetails:(rosterKey,fetch)=>{
            const detailKey=JSON.stringify([identity,rosterKey]);
            return reuse&&detailCache.fresh(detailKey)?detailCache.get(detailKey).value:detailCache.load(detailKey,fetch);
          },
          onRosterReady:snapshot=>publish({period,snapshot}),onUsageReady:snapshot=>publish({period,snapshot})});
        return snapshot?{period,snapshot}:null;
      },partial=>{
        if(!isCurrent()||retained)return;
        progressState={...progressState,...partial,snapshotKey:periodKey};drawProgress();
        reportPaint(partial.snapshot.rosterPendingAnalytics?'roster-ready':'overview-usage-ready',start);
      });
      if(!isCurrent()||!result)return;
      progressState={...progressState,...result,snapshotKey:periodKey,snapshotSavedAt:progressCache.get(key)?.savedAt,refreshing:false,loading:false}; drawProgress();reportPaint('overview-ready',start);warmUsageAssets();
    } catch(error) {
      if(!isCurrent())return;
      // Fail closed on any access error, and never present stale data as refreshed.
      if(error?.code==='42501')clearReportingData();
      const transient=['57014','PGRST003','53300'].includes(error?.code);
      const partial=transient&&progressState.snapshotKey===periodKey?progressState.snapshot:null;
      progressState={...progressState,snapshot:partial,snapshotKey:partial?periodKey:null,refreshing:false,loading:false,error:transient?'Reporting request timed out. Refresh to retry; incomplete figures are not final.':'Unable to load authorised reporting data. Please retry.'}; drawProgress();
    }
  };
  const openProgress = async (section='classes') => {
    if(!staffProgress()) return;
    usageStudentReturn=null;
    clearRenderedReports();
    activityGeneration++;
    progressReturn=false;
    const today=schoolDay(Date.now());
    progressState={section,usageDays:30,usageClassId:'all',scope:'mine',canViewAll:currentState.profile.role==='admin',kind:'thisWeek',from:today,to:today,classId:null,tab:'overview',search:'',sort:'name',meritsOnly:false};
    currentState={...currentState,view:'student-progress'};
    await loadProgress({reuse:true});
  };
  let adminRefreshGeneration = 0;
  let activityListState = newActivityListState();
  const restoreActivityList = () => {
    const filters=root.querySelectorAll?.('[data-activity-filter]')??[];
    for(const control of filters){
      const type=control.dataset.activityFilter;
      if(type==='search')control.value=activityListState.search;
      if(type==='class')control.value=activityListState.classId;
      if(type==='state')control.value=activityListState.state;
    }
    applyActivityListFilters(root,activityListState);
  };

  const preloadAdminData = (force = false) => {
    if (force) { adminRefreshGeneration += 1; adminLoadPromise = null; }
    if (!adminLoadPromise) {
      const pending = loadAdminData(client).catch(error => {
        if (adminLoadPromise === pending) adminLoadPromise = null;
        throw error;
      });
      adminLoadPromise = pending;
    }
    return adminLoadPromise;
  };

  let activityCacheScope = null;
  const preloadActivityData = (force = false, scope = 'mine') => {
    const actor=currentState.profile;
    const key=actor.id+':'+scope;
    if (force || activityCacheScope !== key) activityLoadPromise = null;
    activityCacheScope=key;
    if (!activityLoadPromise) {
      const pending = loadTeacherActivityData(client,{assignedActorId:scope==='mine'?actor.id:null})
        .catch(error => { if(activityLoadPromise===pending)activityLoadPromise = null; throw error; });
      activityLoadPromise=pending;
    }
    return activityLoadPromise;
  };

  // Notifications are independent of the full Activity dashboard and of the current route.
  const meritMount = document.createElement?.('div');
  if (meritMount) {
    meritMount.className = 'live-merit-mount';
    meritMount.hidden = true;
    root.after(meritMount);
  }
  let meritSnapshot = null;
  let meritRevision = null;
  let meritScopeNeedsReload = false;
  let meritAccount = null;
  let meritGeneration = 0;
  let meritRequest = null;
  let meritTimer = null;
  let meritFirstLoad = true;
  let meritFailures = 0;
  let meritNextRead = 0;
  let meritReadNotice = '';
  const showMeritReadNotice = () => {
    const classroom = root.querySelector?.('[data-home-classroom]');
    if (!classroom || currentState.view !== 'home') return;
    let notice = classroom.querySelector('[data-merit-read-notice]');
    if (!meritReadNotice) { notice?.remove(); return; }
    if (!notice) {
      notice = document.createElement('p');
      notice.dataset.meritReadNotice = '';
      notice.setAttribute('role','status');
      Object.assign(notice.style,{fontSize:'0.875rem',lineHeight:'1.4',margin:'0.65rem 0 0'});
      classroom.append(notice);
    }
    notice.textContent = meritReadNotice;
  };
  const eligibleForMerits = () => ['teacher','admin'].includes(currentState.profile?.role)
    && currentState.profile.active === true && !currentState.profile.must_change_password
    && !['login','error','change-password'].includes(currentState.view);
  const syncMeritMount = () => {
    if (!meritMount) return;
    const external = eligibleForMerits() && currentState.view !== 'home' && meritSnapshot;
    if (!external) { meritMount.replaceChildren(); meritMount.hidden = true; return; }
    meritMount.hidden = false;
    renderExternalMerits(meritMount,currentState.profile,meritSnapshot);
    const state=notificationState(root,currentState.profile.id);
    setPendingWriting(meritMount,state.writing);setHomeworkUpdates(meritMount,currentState.profile.id,state.homework);
  };
  const stopMerits = () => {
    meritGeneration++;
    meritRequest = null;
    if (meritTimer !== null) clearInterval(meritTimer);
    meritTimer = null;
    meritSnapshot = null;
    meritRevision = null;
    meritScopeNeedsReload = false;
    meritAccount = null;
    meritFirstLoad = true;
    meritFailures = 0;
    meritNextRead = 0;
    meritReadNotice = '';
    root.querySelector?.('[data-merit-read-notice]')?.remove();
    if (meritMount) { meritMount.replaceChildren(); meritMount.hidden = true; resetTeacherNotifications(meritMount); }
  };
  const clearMeritScope = () => {
    meritSnapshot = null;
    meritRevision = null;
    meritScopeNeedsReload = true;
    if (cachedHomeState) cachedHomeState = {...cachedHomeState,meritSnapshot:null,activityDashboard:null};
    clearReportingData();clearRenderedReports();
    activityLoadPromise = null;
    activityGeneration++;
    if (currentState.view === 'home') updateHomeMerits(root,currentState.profile,null);
    if (currentState.view === 'student-progress') {
      progressGeneration++;
      if (progressState) {
        progressState = {...progressState,snapshot:null,snapshotKey:null,loading:false,refreshing:false,usageData:null,usageLoading:false};
        drawProgress();
      }
    }
    if (currentState.view === 'admin' && currentState.section === 'activity') {
      currentState = { ...currentState, activityDashboard:null, notice:'Activity access is unavailable.' };
      renderAdmin(root,currentState);
    }
    syncMeritMount();
  };
  const refreshMerits = async ({ immediate = false } = {}) => {
    if (!eligibleForMerits() || meritTimer === null || meritAccount !== currentState.profile.id || (!immediate && document.hidden)) return;
    if (meritRequest) return meritRequest;
    if(!immediate&&currentState.view==='student-progress'&&(progressState?.loading||progressState?.usageLoading))return;
    if (Date.now() < meritNextRead) { showMeritReadNotice(); return; }
    const generation = meritGeneration;
    const account = currentState.profile.id;
    const isCurrentMeritRead = () => generation === meritGeneration && account === currentState.profile?.id && eligibleForMerits();
    const onScopeChange = () => { if (isCurrentMeritRead()) clearMeritScope(); };
    const legacyMerits = () => loadTeacherActivityData(client,{meritOnly:true,assignedActorId:account});
    const request = (shouldUsePreviewFixture()
      ? legacyMerits().then(snapshot => ({snapshot,revision:null}))
      : refreshFastMeritSnapshot(client,{all:false,fallback:legacyMerits,previous:meritSnapshot,revision:meritRevision,onScopeChange}))
      .then(({snapshot,revision}) => {
        if (!isCurrentMeritRead()) return;
        meritFailures = 0;
        meritNextRead = Date.now() + 25000;
        meritReadNotice = '';
        const previous = meritSnapshot;
        meritSnapshot = snapshot;
        meritRevision = revision;
        const changed = previous !== snapshot && JSON.stringify(previous) !== JSON.stringify(snapshot);
        const reloadScope = meritScopeNeedsReload;
        meritScopeNeedsReload = false;
        if (changed || reloadScope) {
          if(changed){invalidateIntelligence();progressCache.invalidateSnapshots();detailCache.invalidateSnapshots();renderedReports.delete('classes');}
          activityLoadPromise = null;
          if (currentState.view === 'student-progress' && !progressReturn && progressState && ((!usageSection()&&progressState.snapshot) || reloadScope) && !progressState.loading && !progressState.usageLoading && !progressState.awaitingDates) {
            // Reload the authorised roster as well as merits; never merge an alert-only roster into reporting data.
            void loadProgress({retainCurrent:!reloadScope});
          }
          if (reloadScope && currentState.view === 'admin' && currentState.section === 'activity') {
            void renderActivitySection({notice:''},true);
          }
        }
        if (cachedHomeState) cachedHomeState = {...cachedHomeState,meritSnapshot:snapshot};
        if (currentState.view === 'home') {
          if (changed || meritFirstLoad) updateHomeMerits(root,currentState.profile,snapshot,{autoOpen:meritFirstLoad});
        } else if (changed || meritFirstLoad) syncMeritMount();
        meritFirstLoad = false;
        showMeritReadNotice();
      })
      .catch(error => {
        if (!isCurrentMeritRead()) return;
        meritFailures++;
        meritNextRead = Date.now() + Math.min(120000, 15000 * 2 ** Math.min(meritFailures - 1, 3));
        meritReadNotice = meritSnapshot ? 'Merit refresh delayed. Showing the last successful result; retrying automatically.' : 'Merit data temporarily unavailable. Retrying automatically.';
        // A revoked session or permission error must not leave old student names visible.
        if (['42501','PGRST301','PGRST303'].includes(error?.code) || [401,403].includes(error?.status) || error?.message==='Unable to verify assigned classes.') {
          clearMeritScope();
          meritReadNotice = 'Merit access could not be verified. Retrying automatically.';
        }
        showMeritReadNotice();
      })
      .finally(() => { if (meritRequest === request) meritRequest = null; });
    meritRequest = request;
    return request;
  };
  const startMerits = () => {
    if (!eligibleForMerits()) { stopMerits(); return; }
    if (meritAccount !== currentState.profile.id || meritTimer === null) {
      stopMerits();
      meritAccount = currentState.profile.id;
      meritTimer = setInterval(() => { void refreshMerits(); },15000 + Math.floor(Math.random()*5000));
    }
    showMeritReadNotice();
    void refreshMerits({immediate:true});
  };
  // Root renders replace their shell. This observer never watches the notification mount.
  if (meritMount && typeof MutationObserver !== 'undefined') new MutationObserver(syncMeritMount).observe(root,{childList:true});
  document.addEventListener?.('visibilitychange',() => { if (!document.hidden) void refreshMerits({immediate:true}); });
  globalThis.addEventListener?.('focus',() => { if (!document.hidden) void refreshMerits({immediate:true}); });
  let sandboxDialog=null;
  function closeSandbox(){if(sandboxDialog?.open)sandboxDialog.close();}
  function openSandbox(trigger){
    if(sandboxDialog?.open)return;
    const dialog=document.createElement('dialog');
    dialog.className='sandbox-modal';
    dialog.setAttribute('aria-labelledby','sandbox-modal-title');
    dialog.innerHTML='<header class="sandbox-modal-header"><div><strong id="sandbox-modal-title">Student Sandbox</strong><small>Administrator preview environment</small></div><button type="button" class="sandbox-modal-close" aria-label="Close Student Sandbox">Close ×</button></header><iframe title="Student Sandbox workspace" src="admin-sandbox.html?embedded=1"></iframe>';
    sandboxDialog=dialog;
    dialog.querySelector('button').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{dialog.remove();if(sandboxDialog===dialog)sandboxDialog=null;if(trigger.isConnected)trigger.focus();},{once:true});
    dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}});
    document.body.append(dialog);dialog.showModal();
  }
  client.auth.onAuthStateChange?.((event, session) => {
    if (event === 'SIGNED_OUT' || (session?.user?.id && currentState.profile?.id && session.user.id !== currentState.profile.id)) {
      closeSandbox();
      disposeAssessment();
      clearStudentNotifications();
      clearReportingData();
      activityGeneration++;
      progressGeneration++; progressState=null; usageStudentReturn=null; progressReturn=false;clearRenderedReports();
      activityLoadPromise = null;
      stopMerits();
      resetTeacherNotifications(root); markingQueueRequest++; markingQueueMount=null; markingQueueLoadedAt=0; homeworkUpdateLoadedAt=0; homeworkUpdateRequest=null;
      if (currentState.view === 'home') updateHomeMerits(root,currentState.profile,null);
      if (currentState.view === 'staff-assessment' || currentState.view === 'student-progress' || (currentState.view === 'admin' && currentState.section === 'activity')) {
        currentState = { view:'login' };
        root.replaceChildren();
        setTimeout(() => { void renderCurrentState(); },0);
      }
    }
  });
  let popupClearBusy = false;
  const clearPopupMerits = async (target, mount) => {
    if (popupClearBusy || !eligibleForMerits() || !meritSnapshot || target.disabled) return;
    const account = currentState.profile.id;
    const bulk = target.dataset.action === 'merit-popup-clear-all';
    const buttons = bulk ? [...target.closest('[data-merit-dialog]').querySelectorAll('[data-action="merit-popup-clear"]')] : [target];
    const entries = [];
    for (const button of buttons) {
      const studentId = button.dataset.studentId;
      const student = meritSnapshot.students.find(s => s.studentId === studentId);
      let displayed;
      try { displayed = JSON.parse(button.dataset.meritNumbers); } catch { continue; }
      if (!Array.isArray(displayed)) continue;
      const chosen=[...button.closest('li').querySelectorAll('[data-tn-merit-number]:checked')].map(input=>Number(input.value));
      for (const number of new Set(bulk?displayed:chosen)) {
        if (Number.isInteger(number) && student?.pendingMeritNumbers?.includes(number)) entries.push({studentId,number});
      }
    }
    if (!entries.length) return;
    if (bulk && !globalThis.confirm('Confirm all ' + entries.length + ' outstanding merits have been recorded in Engage?')) return;
    popupClearBusy = true;
    target.disabled = true;
    target.setAttribute('aria-busy','true');
    const pendingStatus = mount.querySelector('[data-merit-clear-status]');
    if (pendingStatus) pendingStatus.textContent = 'Confirming merits…';
    const confirmed = [];
    let failed = false;
    try {
      if (currentState.profile?.id !== account || !eligibleForMerits()) return;
      try { await markMeritsAwardedBatch(client, entries, account); confirmed.push(...entries); }
      catch { failed = true; }
      if (currentState.profile?.id !== account || !eligibleForMerits() || !meritSnapshot) return;
      meritGeneration++; meritRequest = null; meritRevision = null;
      activityLoadPromise = null; activityGeneration++; clearReportingData();clearRenderedReports();
      const students = meritSnapshot.students.map(s => {
        const pendingMeritNumbers = (s.pendingMeritNumbers ?? []).filter(n => !confirmed.some(c => c.studentId === s.studentId && c.number === n));
        return {...s,pendingMeritNumbers,pendingMerits:pendingMeritNumbers.length};
      }).filter(s => s.pendingMerits);
      meritSnapshot = {...meritSnapshot,students,pendingMerits:students.reduce((sum,s)=>sum+s.pendingMerits,0)};
      if (cachedHomeState) cachedHomeState = {...cachedHomeState,meritSnapshot};
      if (currentState.view === 'home') updateHomeMerits(root,currentState.profile,meritSnapshot,{force:true});
      else if (meritMount) renderExternalMerits(meritMount,currentState.profile,meritSnapshot,{force:true});
      const status = mount.querySelector('[data-merit-clear-status]');
      if (status && failed) status.textContent = 'Merits could not be confirmed. Please retry.';
      if (currentState.view === 'student-progress' && progressState && !progressReturn && !usageSection()) void loadProgress({retainCurrent:true});
      if (currentState.view === 'admin' && currentState.section === 'activity') void renderActivitySection({selectedStudentId:currentState.selectedStudentId,notice:''},true);
      // A successful write needs immediate reconciliation, even during the ordinary read cooldown.
      if (confirmed.length) meritNextRead = 0;
      void refreshMerits({immediate:true});
    } finally {
      popupClearBusy = false;
      if (target.isConnected) { target.disabled = false; target.removeAttribute('aria-busy'); }
    }
  };


  const invalidateAdminBackgroundRefreshes = () => { adminRefreshGeneration += 1; };

  const refreshAdminCacheInBackground = () => {
    const refreshGeneration = ++adminRefreshGeneration;
    const actorId = currentState.profile.id;
    loadAdminData(client)
      .then(data => {
        if (refreshGeneration !== adminRefreshGeneration || currentState?.profile?.id !== actorId ||
            currentState.profile.role !== 'admin' || currentState.profile.active === false) return;
        adminLoadPromise = Promise.resolve(data);
        if (currentState.view === 'admin') currentState = { ...currentState, ...data };
      })
      .catch(() => {});
  };

  const enhanceClassRenameControls = () => {
    const doc = root.ownerDocument ?? globalThis.document;
    if (!doc?.createElement) return;
    for (const head of root.querySelectorAll?.('.admin-class-card__head') ?? []) {
      if (head.querySelector?.('[data-action="admin-edit-class"]')) continue;
      const deleteButton = head.querySelector?.('[data-action="admin-delete-class"]');
      if (!deleteButton) continue;
      const editButton = doc.createElement('button');
      editButton.type = 'button';
      editButton.className = 'button admin-button';
      editButton.dataset.action = 'admin-edit-class';
      editButton.dataset.classId = deleteButton.dataset.classId ?? '';
      editButton.dataset.className = deleteButton.dataset.className ?? '';
      editButton.textContent = 'Edit name';
      deleteButton.before(editButton);
    }
  };

  // Follows a stored Vocabulary return target once, for active teachers/admins only.
  const resumeReturnTarget = () => {
    if (currentState.view !== 'home') return;
    const staff = ['teacher','admin'].includes(currentState.profile?.role) && currentState.profile.active !== false;
    if (!staff) { clearReturnTarget(getSessionStorage()); return; }
    const path = takeReturnPath(getSessionStorage());
    if (path) globalThis.location.replace(path);
  };

  const refreshHomeworkCount = () => {
    const count = root.querySelector('[data-homework-count]');
    if (!count) return;
    void Promise.resolve().then(() => client.rpc('homework_read', { p_count_only: true }))
      .then(({ data, error }) => {
        if (count.isConnected && !error) updateHomeHomeworkCount(root, data);
      }).catch(() => {});
  };

  let markingQueueRequest=0,markingQueueLoadedAt=0,markingQueueMount=null,markingQueueActor=null;
  const notificationMount=()=>currentState.view==='home'?root:meritMount;
  const refreshPendingWriting=async({quiet=false}={})=>{
    if(!staffProgress()||!eligibleForMerits())return;
    const actor=currentState.profile.id,mount=notificationMount();
    if(!mount?.querySelector('[data-merit-dialog]'))return;
    if(markingQueueActor!==actor){markingQueueActor=actor;markingQueueLoadedAt=0;markingQueueMount=null;}
    if(markingQueueMount)return;
    markingQueueMount=mount;const token=++markingQueueRequest;
    const apply=state=>{notificationState(root,actor);setPendingWriting(root,state);if(notificationMount()!==root&&meritMount)setPendingWriting(meritMount,state);};
    if(!quiet)apply({status:'loading',rows:[]});
    const valid=()=>token===markingQueueRequest&&eligibleForMerits()&&currentState.profile?.id===actor;
    try{const rows=await fetchPendingWriting(client);if(valid()){markingQueueLoadedAt=Date.now();apply({status:'ready',rows});}}
    catch{if(valid())apply({status:'error',rows:[]});}
    finally{if(markingQueueMount===mount)markingQueueMount=null;}
  };
  let homeworkUpdateRequest=null,homeworkUpdateLoadedAt=0,homeworkUpdateActor=null;
  const applyHomework=(actor,state)=>{setHomeworkUpdates(root,actor,state);if(notificationMount()!==root&&meritMount)setHomeworkUpdates(meritMount,actor,state);};
  const refreshTeacherHomework=async(force=false)=>{
    if(!staffProgress()||!eligibleForMerits())return;
    if(!notificationMount()?.querySelector('[data-merit-dialog]'))return;
    const actor=currentState.profile.id;
    if(homeworkUpdateActor!==actor){homeworkUpdateActor=actor;homeworkUpdateLoadedAt=0;homeworkUpdateRequest=null;}
    if(homeworkUpdateRequest)return homeworkUpdateRequest;
    if(!force&&Date.now()-homeworkUpdateLoadedAt<30000)return;
    const valid=()=>eligibleForMerits()&&currentState.profile?.id===actor;
    const promise=(async()=>{try{
      const {data,error}=await client.rpc('teacher_homework_updates');
      if(error||!data||!Array.isArray(data.rows)||!Number.isInteger(data.count))throw Error('Unavailable');
      if(valid()){homeworkUpdateLoadedAt=Date.now();applyHomework(actor,{status:'ready',rows:data.rows,count:data.count});}
    }catch{if(valid())applyHomework(actor,{...notificationState(root,actor).homework,status:'error',busy:false});}})();
    homeworkUpdateRequest=promise;try{await promise;}finally{if(homeworkUpdateRequest===promise)homeworkUpdateRequest=null;}
  };
  const refreshPendingIfStale=()=>{if(eligibleForMerits()&&staffProgress()&&(markingQueueActor!==currentState.profile.id||Date.now()-markingQueueLoadedAt>30000))void refreshPendingWriting({quiet:true});};
  globalThis.window?.addEventListener('focus',refreshPendingIfStale);
  globalThis.document?.addEventListener?.('visibilitychange',()=>{if(!document.hidden)refreshPendingIfStale();});
  const renderCurrentState = async () => {
    activityGeneration++;
    progressGeneration++; progressState=null; progressReturn=false;clearRenderedReports();
    assessorController?.dispose(); assessorController = null;
    disposeAssessment();
    stopBattleInvitations();
    clearStudentNotifications();
    currentState = await loadAppState(client);
    if(currentState.view==='home'&&currentState.profile?.role==='student')stopBattleInvitations=startBattleInvitations(client,currentState.profile);
    if(!staffProgress())clearReportingData();
    if (currentState.view === 'login') { stopMerits(); cachedHomeState = null; invalidateAdminBackgroundRefreshes(); adminLoadPromise = null; activityLoadPromise = null; renderLogin(root); return; }
    if (currentState.view === 'change-password') { stopMerits(); renderChangePassword(root, currentState.profile); return; }
    if (currentState.view === 'home') {
      currentState = { ...currentState, activityDashboard:null };
      cachedHomeState = { ...currentState };
      const retained = meritAccount === currentState.profile.id ? meritSnapshot : null;
      renderHome(root,currentState.profile,currentState.apps,retained,{autoOpenMerits:false});
      refreshHomeworkCount();
      void refreshPendingWriting();
      void refreshTeacherHomework(true);
      if(ASSESSMENT_CENTRE_ENABLED&&currentState.profile?.role==='student'){
        const notice=root.querySelector('[data-assessment-notice]'),actor=currentState.profile.id;
        if(notice)void assessmentTransport(client)({action:'list'}).then(rows=>{
          if(!notice.isConnected||currentState.profile?.id!==actor)return;
          const pending=rows.filter(row=>row.state==='ready'||row.state==='live'&&!row.submitted).length;
          notice.textContent=pending?pending+' compulsory assessment'+(pending===1?'':'s')+' — open when instructed':'No current supervised assessment';
        }).catch(()=>{});
      }
      if(currentState.profile?.role==='student' && currentState.profile.active===true) {
        const account=currentState.profile.id,generation=notificationGeneration;
        const isCurrent=()=>generation===notificationGeneration&&currentState.view==='home'&&currentState.profile?.id===account;
        void import('./homework/student-notifications.js?v=student-polish-v1-experience-v2-artwork-v2-finish-v1').then(({startStudentNotifications})=>{if(isCurrent())stopStudentNotifications=startStudentNotifications({root,client,isCurrent});}).catch(()=>{});
      }
      if (currentState.profile?.role === 'admin' && currentState.profile.active !== false) preloadAdminData().catch(() => {});
      startMerits();
      if(currentState.profile?.role==='student'&&globalThis.location?.href&&new URL(globalThis.location.href).searchParams.get('view')==='homework'){
        const url=new URL(globalThis.location.href);url.searchParams.delete('view');globalThis.history.replaceState(null,'',url);
        root.querySelector('[data-action="homework-centre"]')?.click();return;
      }
      if(staffProgress()&&takeVocabularyUsageLink(globalThis.location,globalThis.history))await openProgress('vocabulary');
      return;
    }
    stopMerits();
    renderError(root, currentState.error instanceof Error ? currentState.error.message : 'Unable to load your account.');
  };

  const renderActivitySection = async (extras = {}, refresh = false) => {
    if (!['admin','teacher'].includes(currentState?.profile?.role) || currentState.profile.active === false) return;
    const generation = ++activityGeneration;
    const actor = currentState.profile.id;
    const scope=currentState.profile.role==='admin'&&(extras.activityScope??currentState.activityScope)==='all'?'all':'mine';
    const isCurrent = () => generation === activityGeneration && currentState.profile?.id === actor && currentState.view==='admin' && currentState.section==='activity';
    root.querySelector('[data-merit-dialog]')?.close();
    progressGeneration++;
    currentState={...currentState,...extras,view:'admin',section:'activity',activityScope:scope,activityDashboard:null,activityLoading:true};
    renderAdmin(root,currentState);
    try {
      const activityDashboard = await preloadActivityData(refresh,scope);
      if (!isCurrent()) return;
      if (cachedHomeState) cachedHomeState = { ...cachedHomeState, activityDashboard };
      currentState = { ...currentState, ...extras, view:'admin', section:'activity', activityScope:scope, activityLoading:false, activityDashboard };
      renderAdmin(root, currentState);
      restoreActivityList();
    } catch {
      if (!isCurrent()) return;
      currentState = { ...currentState, ...extras, view:'admin', section:'activity', activityScope:scope, activityLoading:false, activityDashboard:null, notice:'Unable to load student activity.' };
      renderAdmin(root, currentState);
      restoreActivityList();
    }
  };

  const renderAdminSection = async (section = 'accounts', extras = {}, refresh = false) => {
    if (currentState?.profile?.role !== 'admin' || currentState.profile.active === false) return;
    try {
      const { accounts, classes, teachingAdmins } = await preloadAdminData(refresh);
      currentState = { ...currentState, ...extras, view:'admin', section, accounts, classes, teachingAdmins };
      renderAdmin(root, currentState);
      enhanceClassRenameControls();
    } catch (error) {
      currentState = { ...currentState, ...extras, view:'admin', section, accounts:currentState.accounts ?? [], classes:currentState.classes ?? [], teachingAdmins:currentState.teachingAdmins ?? [], notice:error instanceof Error ? error.message : 'Unable to load admin data.' };
      renderAdmin(root, currentState);
      enhanceClassRenameControls();
    }
  };

  const renderCachedAdminSection = (section = 'accounts', extras = {}) => {
    if (currentState?.profile?.role !== 'admin' || currentState.profile.active === false) return;
    currentState = { ...currentState, ...extras, view:'admin', section };
    const { accounts, classes, teachingAdmins } = currentState;
    if (accounts && classes && teachingAdmins) adminLoadPromise = Promise.resolve({ accounts, classes, teachingAdmins });
    renderAdmin(root, currentState);
    enhanceClassRenameControls();
  };

  const setFormBusy = (form, busy) => { const button = form?.querySelector?.('button[type="submit"]'); if (button) button.disabled = busy; };
  const runButtonAction = async (target, task) => {
    if (!target || target.disabled) return;
    target.disabled = true;
    try { await task(); }
    finally { if (target.isConnected) target.disabled = false; }
  };

  root.addEventListener('submit', async (event) => {
    const form = event.target;
    const kind = form?.dataset?.form;
    const supported = ['login','change-password','admin-create-student','admin-create-teacher','admin-create-class','admin-assign-teacher','admin-transfer-student','admin-preview-import'];
    if (!supported.includes(kind)) return;
    event.preventDefault();
    const data = new FormData(form);

    if (kind === 'login') {
      resetMeritPopup();
      try { await signIn(client, String(data.get('email') ?? '').trim(), String(data.get('password') ?? '')); await renderCurrentState(); resumeReturnTarget(); }
      catch (error) { renderLogin(root, error instanceof Error ? error.message : 'Unable to sign in.'); }
      return;
    }
    if (kind === 'change-password') {
      if (currentState.profile?.active === false || (!['teacher','admin'].includes(currentState.profile?.role) && !(currentState.view === 'change-password' && currentState.profile?.must_change_password))) return;
      const password = String(data.get('password') ?? '');
      if (password !== String(data.get('confirmPassword') ?? '')) { renderChangePassword(root, currentState.profile, 'The two passwords do not match.'); return; }
      try { await changePassword(client, password); await renderCurrentState(); resumeReturnTarget(); }
      catch (error) { renderChangePassword(root, currentState.profile, error instanceof Error ? error.message : 'Unable to change password.'); }
      return;
    }

    if (currentState.profile?.role !== 'admin' || currentState.profile?.active !== true) return;
    setFormBusy(form, true);
    try {
      if (kind === 'admin-create-student' || kind === 'admin-create-teacher') {
        const displayName = String(data.get('displayName') ?? '').trim();
        const email = String(data.get('email') ?? '').trim();
        const result = kind === 'admin-create-student' ? await createStudentAccount(client, { displayName, email, classId:String(data.get('classId') ?? '') }) : await createTeacherAccount(client, { displayName, email });
        invalidateRosterReporting();
        await renderAdminSection('accounts', { credential:{ displayName, email, temporaryPassword:result.temporaryPassword }, notice:`${kind === 'admin-create-student' ? 'Student' : 'Teacher'} account created.` }, true);
      } else if (kind === 'admin-create-class') {
        await createClass(client, String(data.get('className') ?? '').trim());
        invalidateRosterReporting();
        await renderAdminSection('classes', { notice:'Class created.', credential:null }, true);
      } else if (kind === 'admin-assign-teacher') {
        await assignTeacherToClass(client, String(data.get('teacherId') ?? ''), String(data.get('classId') ?? ''));
        invalidateRosterReporting();
        await renderAdminSection('classes', { notice:'Teacher assigned.', credential:null }, true);
      } else if (kind === 'admin-transfer-student') {
        const studentId = String(data.get('studentId') ?? '');
        const newClassId = String(data.get('newClassId') ?? '');
        const account = (currentState.accounts ?? []).find(item => item.id === studentId);
        if (account?.currentClassId === newClassId) throw new Error('Student is already in that class.');
        await transferStudent(client, studentId, newClassId);
        invalidateRosterReporting();
        await renderAdminSection('classes', { notice:'Student moved. Previous class membership was retained in history.', credential:null }, true);
      } else if (kind === 'admin-preview-import') {
        const classId = String(data.get('classId') ?? '');
        const file = data.get('csvFile');
        if (!file || typeof file.text !== 'function') throw new Error('Choose a CSV file.');
        const rows = parseStudentCsv(await file.text());
        const existingEmails = new Set((currentState.accounts ?? []).map(item => String(item.email ?? '').toLowerCase()));
        const validation = validateStudentImport(rows, existingEmails);
        renderCachedAdminSection('import', { importPreview:{ classId, fileName:String(file.name ?? 'students.csv'), ...validation }, bulkResult:null, lastImportClassId:null, notice:validation.errors.length ? 'Fix the validation errors before creating accounts.' : validation.validRows.length ? `CSV validated: ${validation.validRows.length} new student${validation.validRows.length === 1 ? '' : 's'} ready; ${validation.skippedRows.length} existing account${validation.skippedRows.length === 1 ? '' : 's'} will be skipped.` : 'All listed students already have accounts. No new accounts to create.' });
      }
    } catch (error) {
      const section = kind === 'admin-preview-import' ? 'import' : (kind.includes('class') || kind.includes('assign') || kind.includes('transfer')) ? 'classes' : 'accounts';
      if (kind === 'admin-preview-import') renderCachedAdminSection(section, { notice:error instanceof Error ? error.message : 'Admin action failed.' });
      else await renderAdminSection(section, { notice:error instanceof Error ? error.message : 'Admin action failed.' });
    } finally { setFormBusy(form, false); }
  });

  document.addEventListener('pointerdown', event => {
    const menu = root.querySelector('.home-account-menu[open]');
    if (menu && !menu.contains(event.target)) menu.open = false;
  }, { capture: true });

  const handleRootClick=async (event) => {
    const notificationRoot=event.currentTarget===meritMount?meritMount:root;
    if(handleClassIntelligenceControl(event))return;
    if(event.target?.closest?.('[data-merit-bell]')){refreshPendingIfStale();void refreshTeacherHomework();}
    if(WRITING_RETENTION_UI_ENABLED&&event.target?.closest?.('[data-merit-bell]')&&['teacher','admin'].includes(currentState.profile?.role)){
      const dialog=root.querySelector('[data-merit-dialog]');
      void import('./writing/staff-notifications.js').then(({loadWritingNotifications})=>loadWritingNotifications(dialog,client)).catch(()=>{});
    }
    const target = event.target?.closest?.('[data-action]') ?? event.target;
    const action = target?.dataset?.action;
    if(action==='teacher-notifications'){
      if(!staffProgress()||!eligibleForMerits())return;
      openTeacherNotifications(notificationRoot,target.dataset.notificationCategory??'all');void refreshTeacherHomework();refreshPendingIfStale();return;
    }
    if(action==='tn-refresh'){void refreshTeacherHomework(true);return;}
    if(['tn-ack-one','tn-ack-group','tn-ack-all'].includes(action)){
      if(!staffProgress()||!eligibleForMerits())return;
      const actor=currentState.profile.id,state=notificationState(root,actor),rows=homeworkAcknowledgementRows(root,action,target);
      if(state.homework.busy||state.homework.status!=='ready'||!rows.length)return;
      applyHomework(actor,{...state.homework,busy:true,message:''});
      try{const {error}=await client.rpc('teacher_homework_acknowledge',{p_updates:rows});if(error)throw error;
        if(currentState.profile?.id===actor&&eligibleForMerits()){if(homeworkUpdateRequest)await homeworkUpdateRequest;await refreshTeacherHomework(true);}
      }catch{if(currentState.profile?.id===actor&&eligibleForMerits())applyHomework(actor,{...state.homework,busy:false,message:'Could not mark updates as read. Please retry.'});}
      return;
    }
    if(action==='pending-writing-retry'){void refreshPendingWriting();return;}
    if(action==='mark-writing'){
      if(!staffProgress()||currentState.profile.active!==true||currentState.profile.must_change_password)return;
      const id=target.dataset.submissionId;
      if(!getPendingWriting(root)?.rows?.some(row=>row.submission_id===id))return;
      notificationRoot.querySelector('[data-merit-dialog]')?.close();
      const actor=currentState.profile.id;currentState={...currentState,view:'writing-activity'};markingQueueRequest++;
      await openPendingWriting(root,client,id,{onBack:()=>{if(currentState.profile?.id===actor&&currentState.view==='writing-activity')return renderCurrentState();}});
      return;
    }
    if (action === 'merit-popup-clear' || action === 'merit-popup-clear-all') { await clearPopupMerits(target,notificationRoot); return; }
    if (action === 'toggle-login-password') {
      const field = root.querySelector('#hub-login-password');
      if (!field || !root.contains(target)) return;
      const visible = field.type === 'password';
      field.type = visible ? 'text' : 'password';
      target.textContent = visible ? 'Hide' : 'Show';
      target.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
      target.setAttribute('aria-pressed', String(visible));
      return;
    }
    if ((action === 'admin' || (action?.startsWith?.('admin-') && action !== 'admin-back' && action !== 'admin-section-activity')) && currentState.profile?.role !== 'admin') return;
    if (action && action !== 'writing-assessor' && assessorController) { assessorController.dispose(); assessorController = null; }
    if(action==='admin-student-sandbox'){event.preventDefault();if(currentState.profile?.role==='admin'&&currentState.profile.active===true&&currentState.profile.must_change_password===false)openSandbox(target);return;}
    if(action==='staff-assessment-centre'){
      if(currentState.view!=='home'||!staffProgress())return;
      stopMerits();clearStudentNotifications();
      const actor=currentState.profile.id,profile=currentState.profile;
      currentState={...currentState,view:'staff-assessment'};
      const mount=document.createElement('div');mount.textContent='Loading Assessment Centre…';root.replaceChildren(mount);
      const isCurrent=()=>mount.isConnected&&currentState.view==='staff-assessment'&&currentState.profile?.id===actor&&staffProgress();
      try{
        const {mountStaffAssessmentCentre}=await import('./assessment/staff-centre.js');
        if(isCurrent())assessmentCleanup=mountStaffAssessmentCentre(mount,{client,profile,isCurrent,onBack:()=>{if(isCurrent())void renderCurrentState();}});
      }catch{if(isCurrent())renderError(root,'Assessment Centre unavailable. Please try again.');}
      return;
    }
    if(action==='assessment-centre' && ASSESSMENT_CENTRE_ENABLED){
      if(currentState.view!=='home'||currentState.profile?.role!=='student'||!currentState.profile.active)return;
      stopMerits();clearStudentNotifications();
      const mount=document.createElement('div');root.replaceChildren(mount);
      let cleanup;
      try{
        const {mountStudentAssessmentCentre}=await import('./assessment/student-centre.js?v=assessment-centre-v1');
        cleanup=await mountStudentAssessmentCentre(mount,{invoke:assessmentTransport(client),actorId:currentState.profile.id,onBack:()=>{cleanup?.();renderCurrentState();}});
      }catch{renderError(root,'Assessment Centre unavailable. Return to the Hub and try again.');}
      return;
    }
    if (['homework-centre','sp-ci-homework','sp-intel-homework'].includes(action)) {
      if ((!['home','student-progress'].includes(currentState.view)&&target.dataset.notificationHomework!=='true') || !currentState.profile?.active) return;
      const staff = staffProgress();
      if(currentState.view==='student-progress' && !staff)return;
      const fromNotification=target.dataset.notificationHomework==='true';
      if(fromNotification&&(!staff||!eligibleForMerits()||!notificationState(root,currentState.profile.id).homework.rows.some(r=>r.assignment_id===target.dataset.homeworkId)))return;
      const focusAssignmentId = staff && (currentState.view==='student-progress'||fromNotification) ? target.dataset.homeworkId : null;
      if(fromNotification)notificationRoot.querySelector('[data-merit-dialog]')?.close();
      let interventionDraft=null;
      if(action!=='homework-centre'){
        if(!staff||currentState.view!=='student-progress'||usageSection()||!progressState||!target.isConnected)return;
        const originalState=progressState, actor=currentState.profile.id;
        const {classTargetedDraft,individualTargetedDraft}=await import('./reporting/targeted-practice.js?v=phase3c-v2-homework-ux-v1-targeted-composer-v2');
        if(progressState!==originalState||currentState.profile?.id!==actor||currentState.view!=='student-progress'||!staffProgress()||!target.isConnected)return;
        if(action==='sp-ci-homework'){
          const row=target.closest('.sp-ci-priority');
          if(!row)return;
          const selected=[...row.querySelectorAll('[data-class-evidence-selection]:checked')].map(input=>input.value);
          interventionDraft=classTargetedDraft(progressState,{unit:Number(row.dataset.ciUnit),pathway:row.dataset.ciPath,studentIds:selected.length?selected:undefined,group:target.dataset.ciPrepareGroup??null});
        }else{
          const studentId=progressState.studentId;
          if(!studentId||progressState.studentIntelligence?.key!==intelKey(studentId))return;
          const {learningPriorities}=await import('./reporting/student-intelligence.js?v=student-analytics-design-v1-premium-ui-v1-uk-date-v1-declutter-v1-stable-filters-v1-phase3a-v1-phase3c-v2');
          if(progressState!==originalState||currentState.profile?.id!==actor||currentState.view!=='student-progress'||!staffProgress()||!target.isConnected)return;
          interventionDraft=individualTargetedDraft(progressState,learningPriorities(progressState.studentIntelligence.data,progressState).find(p=>p.key===target.dataset.priorityKey));
        }
        if(!interventionDraft)return;
      }
      if (!staff && currentState.profile.role !== 'student') return;
      stopMerits();
      clearStudentNotifications();
      currentState = { ...currentState, view: 'homework' };
      const mount = document.createElement('div');
      mount.textContent = 'Loading homework…';
      root.replaceChildren(mount);
      try {
        const { openHomework } = await import('./homework/centre.js?v=homework-student-polish-v1-experience-v2-artwork-v2-finish-v1-multiclass-v1-recipient-picker-v1-picker-polish-v1-composer-layout-v1-task-first-v1-individual-analytics-v2-editor-v1-homework-revision-p0-r1-differentiated-v1-phase3c-v2-homework-ux-v1-targeted-composer-v2');
        if (mount.isConnected) await openHomework({ mount, client, staff, focusAssignmentId, focusStudentProgress:fromNotification, interventionDraft, onBack: interventionDraft?()=>{currentState={...currentState,view:'student-progress'};drawProgress();}:renderCurrentState });
      } catch {
        if (mount.isConnected) renderError(root, 'Homework is unavailable. Please try again.');
      }
      return;
    }
    if (action === 'student-progress') { await openProgress(); return; }
    if(action?.startsWith('staff-usage-')){
      if(!staffProgress()||currentState.view!=='student-progress'||!usageSection()||!progressState.usageData||!usageModule)return;
      const value=target.dataset.value;
      if(action==='staff-usage-days'&&['7','30','0'].includes(value)){
        const start=performance.now();
        progressState.usageDays=Number(value);progressState.usageStudentId=null;
        const needsHistory=progressState.usageDays===0&&progressState.usageData.windowDays!==0;
        const expired=Date.now()-progressState.usageSavedAt>=reportFreshMs;
        if(needsHistory||expired)await loadUsage({reuse:true});
        else {drawUsage();reportPaint('usage-period-ready',start);}
      }
      else if(action==='staff-usage-class'&&(value==='all'||progressState.usageData.classes.some(c=>c.id===value))){progressState.usageClassId=value;progressState.usageStudentId=null;drawUsage();}
      else if(action==='staff-usage-open-student'){
        const student=progressState.usageData.profiles.find(p=>p.id===value);
        const memberships=progressState.usageData.memberships??[];
        const classIds=memberships.filter(m=>m.student_id===value&&progressState.usageData.classes.some(c=>c.id===m.class_id)).map(m=>m.class_id);
        if(!student||(progressState.usageClassId!=='all'&&!classIds.includes(progressState.usageClassId))||(!classIds.length&&progressState.scope!=='all'))return;
        const node=root.querySelector(':scope > .sp-shell');if(!node)return;
        const start=performance.now();
        usageStudentReturn={identity:reportIdentity(),state:{...progressState,usageLoading:false},node,scrollX:window.scrollX,scrollY:window.scrollY,focus:target};
        progressState={...progressState,section:'classes',fromUsage:true,classId:classIds.includes(progressState.usageClassId)?progressState.usageClassId:classIds[0]??null,studentId:value,fullVocabulary:false,vocabUnit:null,studentIntelTab:'overview',intelUnit:'all',intelPathway:'all',intelHistoryLoaded:false,intelHistoryOpen:false,intelHistoryLoading:false,intelOffset:0};
        const pending=loadProgress({reuse:true});
        window.scrollTo(0,0);reportPaint('usage-student-ready',start);
        await pending;return;
      }
      else if(action==='staff-usage-student'&&(!value||progressState.usageData.profiles.some(p=>p.id===value))){
        const start=performance.now();
        progressState.usageStudentId=value||null;
        usageModule.updateVocabularyUsageSpotlight(root,value);
        reportPaint('usage-student-ready',start);
      }
      else if(action==='staff-usage-view')usageModule.updateVocabularyUsageStudentRows(root,{view:value});
      else if(action==='staff-usage-more-students')usageModule.updateVocabularyUsageStudentRows(root,{more:true});
      else if(action==='staff-usage-toggle-classes'){const expanded=target.getAttribute('aria-expanded')!=='true';for(const card of root.querySelectorAll('[data-class-extra]'))card.hidden=!expanded;target.setAttribute('aria-expanded',String(expanded));target.textContent=expanded?'Show fewer classes':'Show all '+target.dataset.total+' classes';}
      return;
    }
    if (action?.startsWith('sp-')) {
      if (!staffProgress() || currentState.view!=='student-progress' || !progressState) return;
      if(action==='sp-report-section'){
        const section=target.dataset.section;if(!['classes','vocabulary'].includes(section)||section===progressState.section)return;
        const start=performance.now();
        saveRenderedReport();
        progressGeneration++;progressState={...progressState,section,fromUsage:false,classId:null,studentId:null,usageLoading:false,loading:false,refreshing:false,checkerToken:null};
        if(restoreRenderedReport(section)){
          requestAnimationFrame(()=>{if(progressState?.section===section)performance.measure('reporting-tab-cached-render',{start,end:performance.now()});});
          return;
        }
        renderedReports.delete(section);
        await loadProgress({reuse:true});return;
      }
      if (action==='sp-scope') {
        const scope=target.dataset.scope;
        if(currentState.profile.role!=='admin'||!['mine','all'].includes(scope)||scope===progressState.scope)return;
        progressGeneration++; clearReportingData();clearRenderedReports();
        progressState={...progressState,scope,usageData:null,usageClassId:'all',usageStudentId:null,classId:null,studentId:null,overviewGrade:'all',snapshot:null,snapshotKey:null,checkerToken:null,checkerKey:null,checkerRows:null,checkerLoading:false,meritsOnly:false,practiceOnly:false,inactiveOnly:false,tab:'overview'};
        await loadProgress();return;
      }
      if(action==='sp-more-students'){
        progressState.studentRowLimit=(progressState.studentRowLimit??10)+10;
        updateProgressStudentRows(root,progressState);
        return;
      }
      if (action==='sp-grade') { if(!progressState.classId && /^(all|other|\d+)$/.test(target.dataset.grade??'')){progressState={...progressState,overviewGrade:target.dataset.grade};drawProgress();root.querySelector('[data-action="sp-grade"][aria-pressed="true"]')?.focus({preventScroll:true});} return; }
      if (action==='sp-home') {await renderCurrentState();return;}
      if (action==='sp-all') {usageStudentReturn=null;progressState={...progressState,fromUsage:false,classId:null,studentId:null,fullVocabulary:false,tab:'overview',search:'',inactiveOnly:false,practiceOnly:false,meritsOnly:false};drawProgress();return;}
      if (action==='sp-sidebar-toggle') {progressState={...progressState,sidebarCollapsed:!progressState.sidebarCollapsed};drawProgress();root.querySelector('.sp-sidebar-toggle')?.focus({preventScroll:true});return;}
      if(action==='sp-back-usage'){
        const saved=usageStudentReturn;usageStudentReturn=null;
        if(!progressState.fromUsage)return;
        progressGeneration++;
        if(saved&&saved.identity===reportIdentity()){
          const start=performance.now();progressState=saved.state;root.replaceChildren(saved.node);
          saved.focus?.focus({preventScroll:true});window.scrollTo(saved.scrollX,saved.scrollY);reportPaint('usage-return-ready',start);
        }else{progressState={...progressState,section:'vocabulary',fromUsage:false,classId:null,studentId:null,usageData:null};await loadUsage({reuse:true});}
        return;
      }
      if (action==='sp-back') { activityGeneration++; if(progressState.studentId){progressState={...progressState,studentId:null,fullVocabulary:false};drawProgress();}else if(progressState.classId){progressState={...progressState,classId:null,tab:'overview',search:'',inactiveOnly:false,practiceOnly:false,meritsOnly:false};drawProgress();}else await renderCurrentState(); return; }
      if(action==='sp-class-intelligence-retry'){progressState={...progressState,classIntelligence:null};drawProgress();return;}
      if (action==='sp-refresh' || action==='sp-apply') { if(action==='sp-refresh')invalidateIntelligence();clearRenderedReports();await loadProgress({reuse:action==='sp-apply'}); return; }
      if (action==='sp-class' || action==='sp-merits') { const id=target.dataset.classId; if(!progressState.snapshot?.classes?.some(c=>c.classId===id) && !progressState.snapshot?.students?.some(s=>s.classId===id))return; usageStudentReturn=null;progressState={...progressState,fromUsage:false,classId:id,studentId:null,studentRowLimit:10,fullVocabulary:false,tab:action==='sp-merits'?'students':'overview',search:'',inactiveOnly:false,practiceOnly:false,meritsOnly:action==='sp-merits'};drawProgress();return; }
      if(action==='sp-checker-mode'){
        progressState={...progressState,checkerMode:target.dataset.mode,checkerPaths:target.dataset.mode==='any'?[]:(progressState.checkerPaths??[])};drawProgress();return;
      }
      if(action==='sp-checker-count'){
        progressState={...progressState,checkerMode:'any',checkerTarget:target.dataset.count,checkerPaths:[]};drawProgress();return;
      }
      if(action==='sp-checker-run'){
        if(progressState.checkerMode==='specific'&&!progressState.checkerPaths?.length)return;
        const classId=progressState.classId, period=progressState.period, actor=currentState.profile.id;
        const unit=progressState.checkerUnit??String([...(progressState.snapshot?.vocabUnits??[])].sort((a,b)=>Number(a.unitNumber)-Number(b.unitNumber))[0]?.unitNumber??1);
        if(!period||!classId||progressState.checkerLoading)return;
        const ids=progressState.snapshot.students.filter(s=>s.classId===classId).map(s=>s.studentId);
        const key=JSON.stringify([classId,unit,period.start,period.end]);
        const token={};
        progressState={...progressState,checkerUnit:unit,checkerToken:token,checkerLoading:true,checkerKey:null,checkerError:null};drawProgress();
        try{
          const rows=await loadChecker(client,ids,Number(unit),period);
          if(currentState.view==='student-progress'&&staffProgress()&&currentState.profile.id===actor&&progressState?.checkerToken===token){progressState={...progressState,checkerRows:rows,checkerKey:key,checkerLoading:false};drawProgress();}
        }catch{
          if(currentState.view==='student-progress'&&staffProgress()&&currentState.profile.id===actor&&progressState?.checkerToken===token){progressState={...progressState,checkerLoading:false,checkerError:'Activity evidence unavailable. Please try again.'};drawProgress();}
        }
        return;
      }
      if (action==='sp-tab' && ['overview','students','learning','checker'].includes(target.dataset.tab)) {usageStudentReturn=null;progressState={...progressState,fromUsage:false,tab:target.dataset.tab,studentId:null,fullVocabulary:false,inactiveOnly:false,practiceOnly:false};drawProgress();return;}
      if (action==='sp-overview-day') {progressState={...progressState,overviewDay:target.dataset.day};drawProgress();return;}
      if (['sp-insight-time','sp-insight-inactive','sp-insight-practice','sp-insight-completed','sp-insight-awarded','sp-clear-inactive'].includes(action)) {progressState={...progressState,tab:'students',search:'',studentRowLimit:10,meritsOnly:false,inactiveOnly:action==='sp-insight-inactive',practiceOnly:action==='sp-insight-practice',sort:({'sp-insight-time':'time','sp-insight-completed':'completed','sp-insight-awarded':'awarded','sp-insight-practice':'days'})[action]??'name'};drawProgress();return;}
      if (action==='sp-toggle-merits') {progressState={...progressState,studentRowLimit:10,inactiveOnly:false,practiceOnly:false,meritsOnly:!progressState.meritsOnly};drawProgress();return;}
      if(action==='sp-mastery-retry'){progressState={...progressState,studentMastery:null};drawProgress();return;}
      if(action==='sp-intel-tab'&&['overview','performance','trouble','mastery','homework'].includes(target.dataset.intelTab)){progressState={...progressState,studentIntelTab:target.dataset.intelTab};drawProgress();return;}
      if(action==='sp-intel-trend'){progressState={...progressState,intelTrend:target.dataset.trend};drawProgress();return;}
      if(action==='sp-intel-recommend'){
        const studentId=progressState?.studentId,key=intelKey(studentId),actor=currentState.profile?.id;
        if(!studentId||!staffProgress()||progressState.studentIntelligence?.key!==key)return;
        const {learningPriorities}=await import('./reporting/student-intelligence.js?v=student-analytics-design-v1-premium-ui-v1-uk-date-v1-declutter-v1-stable-filters-v1-phase3a-v1-phase3c-v2');
        const {buildVocabularyInterventionDraft,createLearningIntervention}=await import('./vocabulary/interventions.js');
        if(!staffProgress()||currentState.view!=='student-progress'||intelKey(studentId)!==key||progressState.studentId!==studentId||!target.isConnected)return;
        const priority=learningPriorities(progressState.studentIntelligence?.data,progressState).find(p=>p.key===target.dataset.priorityKey);
        if(!priority)return;
        const intent=JSON.stringify([actor,key,priority.key]);
        const status=target.parentElement?.querySelector('[data-priority-status]');
        if(confirmedRecommendations.has(intent)){if(status)status.textContent='Already requested in this session. Check the existing follow-up workflow.';return;}
        confirmedRecommendations.add(intent);target.disabled=true;
        if(status)status.textContent='Saving recommendation…';
        try{
          const draft=buildVocabularyInterventionDraft({studentId,strand:priority.pathway_id,unitNumber:priority.unit_number,vocabularyIds:priority.vocabulary_id?[priority.vocabulary_id]:[]});
          draft.context.pathwayId=priority.pathway_id;
          if(priority.occurrence_id)draft.context.occurrenceId=priority.occurrence_id;
          await createLearningIntervention(client,draft);
          if(status?.isConnected)status.textContent='Practice recommended. Review it in the shared follow-up workflow.';
        }catch{
          if(status?.isConnected)status.textContent='Recommendation status unavailable. Check the existing follow-up workflow before retrying.';
        }
        return;
      }
      if(action==='sp-intel-more'){progressState={...progressState,intelShowAll:!progressState.intelShowAll};drawProgress();return;}
      if(action==='sp-intel-homework-more'){progressState={...progressState,intelHomeworkAll:!progressState.intelHomeworkAll};drawProgress();return;}
      if(action==='sp-intel-history'){await loadIntelligenceHistory(0);return;}
      if(action==='sp-intel-page'){await loadIntelligenceHistory(Math.max(0,(progressState.intelOffset??0)+20*Number(target.dataset.direction||0)));return;}
      if (action==='sp-student-back') {progressState={...progressState,studentId:null,fullVocabulary:false};drawProgress();return;}
      if (action==='sp-student' || action==='sp-full-student') {const id=target.dataset.studentId;if(!progressState.snapshot?.students?.some(s=>s.studentId===id && s.classId===progressState.classId))return;
        if(action==='sp-student'){progressState={...progressState,studentId:id,fullVocabulary:false,vocabUnit:null,studentIntelTab:'overview',intelUnit:'all',intelPathway:'all',intelHistoryLoaded:false,intelHistoryOpen:false,intelHistoryLoading:false,intelOffset:0};drawProgress();root.querySelector('.sp-shell')?.scrollIntoView({block:'start'});return;}
        progressState={...progressState,studentId:id,fullVocabulary:!progressState.fullVocabulary};drawProgress();if(progressState.fullVocabulary){const record=root.querySelector('#sp-full-record');record?.focus?.({preventScroll:true});record?.scrollIntoView({block:'start'});}return;}
      return;
    }
    if (action === 'writing-activity') {
      if (!['teacher','admin'].includes(currentState.profile?.role) || currentState.profile.active !== true || currentState.profile.must_change_password) return;
      const awaitingMarking=target.dataset.writingFilter==='awaiting-marking';
      if(awaitingMarking&&!staffProgress())return;
      if(awaitingMarking){notificationRoot.querySelector('[data-merit-dialog]')?.close();markingQueueRequest++;}
      activityGeneration++;
      const actor=currentState.profile.id;
      const origin=currentState.view==='student-progress' && progressState?.classId && progressState?.period && ['email_writing','review_writing','essay_writing'].includes(target.dataset.writingApp)
        ? {...progressState,loading:false,refreshing:false,checkerLoading:false,intelHistoryLoading:false} : null;
      const context=origin?{classId:origin.classId,studentId:origin.studentId,appKey:target.dataset.writingApp,period:{...origin.period}}:null;
      progressGeneration++; progressState=null; progressReturn=false;clearRenderedReports();
      currentState = { ...currentState, view:'writing-activity' };
      const initialId=WRITING_RETENTION_UI_ENABLED?target.dataset.writingVersion??null:null;
      if(initialId)await client.rpc('writing_ack_notification',{p_submission:initialId});
      await openWritingActivity(root, client, {context,initialId,awaitingMarking,canDelete:currentState.profile.role==='admin',onBack:()=>{
        if(origin && currentState.view==='writing-activity' && currentState.profile?.id===actor && staffProgress()){
          currentState={...currentState,view:'student-progress'};progressState=origin;drawProgress();return;
        }
        return renderCurrentState();
      }});
    }
    else if (action === 'writing-assessor') {
      if (!['teacher','admin'].includes(currentState.profile?.role) || currentState.profile.active !== true || currentState.profile.must_change_password) return;
      assessorController?.dispose();
      currentState = { ...currentState, view:'assessor' };
      assessorController = openWritingAssessor(root, client, currentState.profile, { onBack:() => renderCurrentState() });
    }
    else if (action === 'logout') { closeSandbox(); clearStudentNotifications(); stopBattleInvitations(); clearReportingData();clearRenderedReports(); stopMerits(); resetMeritPopup(); resetTeacherNotifications(root); await client.auth.signOut(); clearReturnTarget(getSessionStorage()); cachedHomeState = null; invalidateAdminBackgroundRefreshes(); adminLoadPromise = null; activityLoadPromise = null; await renderCurrentState(); }
    else if (action === 'retry') await renderCurrentState();
    else if (action === 'change-password') {
      if (['teacher','admin'].includes(currentState.profile?.role) && currentState.profile.active !== false) {
        stopMerits();
        currentState = { ...currentState, view:'change-password' };
        renderChangePassword(root, currentState.profile);
      }
    }
    else if (action === 'cancel-change-password') {
      if (['teacher','admin'].includes(currentState.profile?.role) && !currentState.profile.must_change_password) await renderCurrentState();
    }
    else if (action === 'activity') { if(currentState.profile?.role==='teacher'){if(currentState.view==='home'){openTeacherNotifications(root,'merits');void refreshTeacherHomework();}else{openTeacherNotifications(meritMount,'merits');void refreshTeacherHomework();refreshPendingIfStale();}return;} activityListState=newActivityListState(); activityListState.state=target.dataset.reviewMode==='classes'?'all':'merits'; await renderActivitySection({ selectedStudentId:null, notice:'', activityScope:'mine' },true); }
    else if (action === 'activity-scope-mine' || action === 'activity-scope-all') { if(currentState.profile?.role!=='admin'||currentState.view!=='admin'||currentState.section!=='activity')return; activityListState=newActivityListState(); activityListState.state='merits'; await renderActivitySection({selectedStudentId:null,notice:'',activityScope:action==='activity-scope-all'?'all':'mine'},true); }
    else if (action === 'admin') await renderAdminSection('accounts', { credential:null, notice:'', importPreview:null, bulkResult:null, lastImportClassId:null });
    else if (action === 'admin-back') {
      activityGeneration++; progressGeneration++; progressState=null; progressReturn=false;clearRenderedReports();
      if (cachedHomeState) {
        currentState = { ...cachedHomeState };
        renderHome(root,currentState.profile,currentState.apps,meritSnapshot,{autoOpenMerits:false});
        showMeritReadNotice();
        refreshHomeworkCount();
        void refreshPendingWriting();
      void refreshTeacherHomework(true);
        void refreshMerits({immediate:true});
      } else await renderCurrentState();
    }
    else if (action?.startsWith?.('admin-section-')) {
      const section = action.slice('admin-section-'.length);
      if (section === 'activity' && currentState.profile?.role==='teacher') {await renderCurrentState();openTeacherNotifications(root,'merits');return;}
      if (section === 'activity') { activityListState=newActivityListState(); await renderActivitySection({ selectedStudentId:null, notice:'',activityScope:'mine' },true); }
      else if (['accounts','classes','import'].includes(section)) await renderAdminSection(section, { credential:null, notice:'', importPreview:null, bulkResult:null, lastImportClassId:null });
    } else if (action === 'activity-student') {
      const studentId = target?.dataset?.studentId;
      if (!studentId || !currentState.activityDashboard) return;
      currentState = { ...currentState, selectedStudentId:studentId, notice:'' };
      renderAdmin(root,currentState);
    } else if (action === 'activity-back') {
      if(progressReturn && progressState && staffProgress()){progressReturn=false;currentState={...currentState,view:'student-progress'};await loadProgress();return;}
      currentState = { ...currentState, selectedStudentId:null, notice:'' };
      renderAdmin(root,currentState);
      restoreActivityList();
    } else if (action === 'activity-show-more') {
      activityListState.limit+=10;
      applyActivityListFilters(root,activityListState);
    } else if (action === 'activity-award-merit') {
      const studentId = target?.dataset?.studentId;
      const meritNumber = Number(target?.dataset?.meritNumber);
      if (!studentId || !Number.isInteger(meritNumber) || target.disabled) return;
      await runButtonAction(target, async () => {
        try {
          await markMeritAwarded(client,studentId,meritNumber);
          // Invalidate any response started before the successful award.
          meritGeneration++; meritRequest = null; meritRevision = null;
          if (meritSnapshot) {
            const students = meritSnapshot.students.map(s => {
              if (s.studentId !== studentId) return s;
              const pendingMeritNumbers = (s.pendingMeritNumbers ?? []).filter(n => n !== meritNumber);
              return {...s,pendingMeritNumbers,pendingMerits:pendingMeritNumbers.length};
            }).filter(s=>s.pendingMerits);
            meritSnapshot = {...meritSnapshot,students,pendingMerits:students.reduce((sum,s)=>sum+s.pendingMerits,0)};
            syncMeritMount();
          }
          meritNextRead = 0;
          void refreshMerits({immediate:true});
          await renderActivitySection({ selectedStudentId:studentId, notice:`Merit ${meritNumber} marked awarded.` },true);
        } catch (error) {
          currentState = { ...currentState, notice:error instanceof Error ? error.message : 'Unable to mark merit awarded.' };
          renderAdmin(root,currentState);
        }
      });
    } else if (action === 'admin-reset-password') {
      const userId = target?.dataset?.userId;
      if (!userId || target.disabled) return;
      if (typeof globalThis.confirm === 'function' && !globalThis.confirm('Reset this account password? The old password will stop working.')) return;
      await runButtonAction(target, async () => {
        try {
          const result = await resetAccountPassword(client, userId);
          await renderAdminSection('accounts', { credential:{ displayName:target.dataset.userName ?? 'Account', email:target.dataset.userEmail ?? '', temporaryPassword:result.temporaryPassword }, notice:'Password reset. Save the one-time credential now.' }, true);
        } catch (error) { await renderAdminSection('accounts', { notice:error instanceof Error ? error.message : 'Unable to reset password.' }); }
      });
    } else if (action === 'admin-set-active') {
      const userId = target?.dataset?.userId;
      const active = target?.dataset?.nextActive === 'true';
      if (!userId || target.disabled) return;
      if (typeof globalThis.confirm === 'function' && !globalThis.confirm(`${active ? 'Reactivate' : 'Deactivate'} this account?`)) return;
      invalidateAdminBackgroundRefreshes();
      const previousAccounts = currentState.accounts ?? [];
      const previousTeachingAdmins = currentState.teachingAdmins ?? [];
      const previousClasses = currentState.classes ?? [];
      const account = previousAccounts.find(item => item.id === userId);
      const classes = account?.role === 'student' ? previousClasses.map(item => {
        const students = (item.students ?? []).filter(student => student.id !== userId);
        if (active && item.id === account.currentClassId && item.active !== false) {
          students.push({ id:account.id, displayName:account.displayName, email:account.email });
        }
        return { ...item, students };
      }) : previousClasses;
      currentState = { ...currentState, classes, accounts:previousAccounts.map(item => item.id === userId ? { ...item, active } : item), teachingAdmins:previousTeachingAdmins.map(item => item.id === userId ? { ...item, active } : item) };
      renderCachedAdminSection('accounts', { credential:null, notice:`${active ? 'Reactivating' : 'Deactivating'} account…` });
      try {
        await setAccountActive(client, userId, active);
        invalidateRosterReporting();
        renderCachedAdminSection('accounts', { credential:null, notice:`Account ${active ? 'reactivated' : 'deactivated'}.` });
        refreshAdminCacheInBackground();
      } catch (error) {
        currentState = { ...currentState, classes:previousClasses, accounts:previousAccounts, teachingAdmins:previousTeachingAdmins };
        renderCachedAdminSection('accounts', { notice:error instanceof Error ? error.message : 'Unable to update account.' });
      }
    } else if (action === 'admin-delete-account') {
      const userId = target?.dataset?.userId;
      const account = (currentState.accounts ?? []).find(item => item.id === userId);
      if (!userId || !account || target.disabled) return;
      const roleLabel = account.role === 'teacher' ? 'teacher' : 'student';
      const prompt = `Permanently delete ${account.displayName}? This removes the ${roleLabel} login and personal account details. Historical analytics are kept only as anonymised records.`;
      if (typeof globalThis.confirm === 'function' && !globalThis.confirm(prompt)) return;
      invalidateAdminBackgroundRefreshes();
      const previousAccounts = currentState.accounts ?? [];
      const previousClasses = currentState.classes ?? [];
      currentState = {
        ...currentState,
        accounts: previousAccounts.filter(item => item.id !== userId),
        classes: previousClasses.map(item => ({
          ...item,
          students:(item.students ?? []).filter(student => student.id !== userId),
          teachers:(item.teachers ?? []).filter(teacher => teacher.id !== userId)
        }))
      };
      renderCachedAdminSection('accounts', { credential:null, notice:`Deleting ${roleLabel}…` });
      try {
        await deleteAccount(client, userId);
        invalidateRosterReporting();
        renderCachedAdminSection('accounts', { credential:null, notice:`${roleLabel === 'teacher' ? 'Teacher' : 'Student'} deleted permanently. Historical analytics were retained anonymously.` });
        refreshAdminCacheInBackground();
      } catch (error) {
        currentState = { ...currentState, accounts:previousAccounts, classes:previousClasses };
        renderCachedAdminSection('accounts', { notice:error instanceof Error ? error.message : `Unable to delete ${roleLabel}.` });
      }
    } else if (action === 'admin-unassign-teacher') {
      if (target.disabled) return;
      if (typeof globalThis.confirm === 'function' && !globalThis.confirm('Remove this teacher from the class?')) return;
      await runButtonAction(target, async () => {
        try { await unassignTeacherFromClass(client, target.dataset.teacherId, target.dataset.classId); invalidateRosterReporting(); await renderAdminSection('classes', { notice:'Teacher removed from class.', credential:null }, true); }
        catch (error) { await renderAdminSection('classes', { notice:error instanceof Error ? error.message : 'Unable to remove teacher.' }); }
      });
    } else if (action === 'admin-edit-class') {
      const classId = target?.dataset?.classId;
      const currentClass = (currentState.classes ?? []).find(item => item.id === classId);
      const oldName = currentClass?.className ?? target?.dataset?.className ?? '';
      if (!classId || !oldName || target.disabled || typeof globalThis.prompt !== 'function') return;
      const proposed = globalThis.prompt('Edit class name', oldName);
      if (proposed == null) return;
      const className = String(proposed).trim();
      if (!className || className === oldName) return;
      invalidateAdminBackgroundRefreshes();
      const previousClasses = currentState.classes ?? [];
      const previousAccounts = currentState.accounts ?? [];
      currentState = {
        ...currentState,
        classes: previousClasses.map(item => item.id === classId ? { ...item, className } : item),
        accounts: previousAccounts.map(item => {
          if (item.role === 'student' && item.currentClassId === classId) return { ...item, currentClass:className };
          if (item.role === 'teacher') return { ...item, assignedClasses:(item.assignedClasses ?? []).map(link => link.id === classId ? { ...link, className } : link) };
          return item;
        })
      };
      renderCachedAdminSection('classes', { notice:'Renaming class…', credential:null });
      try {
        await renameClass(client, classId, className);
        invalidateRosterReporting();
        renderCachedAdminSection('classes', { notice:'Class name updated.', credential:null });
        refreshAdminCacheInBackground();
      } catch (error) {
        currentState = { ...currentState, classes:previousClasses, accounts:previousAccounts };
        renderCachedAdminSection('classes', { notice:error instanceof Error ? error.message : 'Unable to rename class.' });
      }
    } else if (action === 'admin-delete-class') {
      const classId = target?.dataset?.classId;
      const className = target?.dataset?.className || 'this class';
      if (!classId || target.disabled) return;
      if (typeof globalThis.confirm === 'function' && !globalThis.confirm(`Delete ${className}? Current student memberships will end, teacher assignments will be removed, and historical activity will be kept.`)) return;
      invalidateAdminBackgroundRefreshes();
      const previousClasses = currentState.classes ?? [];
      const previousAccounts = currentState.accounts ?? [];
      currentState = {
        ...currentState,
        classes: previousClasses.filter(item => item.id !== classId),
        accounts: previousAccounts.map(item => {
          if (item.role === 'student' && item.currentClassId === classId) return { ...item, currentClassId:null, currentClass:'' };
          if (item.role === 'teacher') return { ...item, assignedClasses:(item.assignedClasses ?? []).filter(link => link.id !== classId) };
          return item;
        })
      };
      renderCachedAdminSection('classes', { notice:'Deleting class…', credential:null });
      try {
        await retireClass(client, classId);
        invalidateRosterReporting();
        renderCachedAdminSection('classes', { notice:'Class deleted.', credential:null });
        refreshAdminCacheInBackground();
      } catch (error) {
        currentState = { ...currentState, classes:previousClasses, accounts:previousAccounts };
        renderCachedAdminSection('classes', { notice:error instanceof Error ? error.message : 'Unable to delete class.' });
      }
    } else if (action === 'admin-run-import') {
      const preview = currentState.importPreview;
      if (target.disabled || !preview || preview.errors?.length || !preview.validRows?.length || preview.classId !== target.dataset.classId) return;
      await runButtonAction(target, async () => {
        try {
          const result = await bulkProvisionStudents(client, preview.classId, preview.validRows);
          invalidateRosterReporting();
          await renderAdminSection('import', { importPreview:null, bulkResult:result, lastImportClassId:preview.classId, notice:`${result.created?.length ?? 0} student account${result.created?.length === 1 ? '' : 's'} created${result.failed?.length ? `; ${result.failed.length} failed.` : '.'}` }, true);
        } catch (error) { await renderAdminSection('import', { notice:error instanceof Error ? error.message : 'Bulk import failed.' }); }
      });
    } else if (action === 'admin-retry-failed') {
      const classId = currentState.lastImportClassId;
      const failedRows = currentState.bulkResult?.failed ?? [];
      if (target.disabled || !classId || classId !== target.dataset.classId || !failedRows.length) return;
      await runButtonAction(target, async () => {
        try {
          const priorCreated = currentState.bulkResult?.created ?? [];
          const result = await bulkProvisionStudents(client, classId, failedRows.map(row => ({ displayName:row.displayName, email:row.email })));
          const bulkResult = { created:[...priorCreated, ...(result.created ?? [])], failed:result.failed ?? [] };
          invalidateRosterReporting();
          await renderAdminSection('import', { importPreview:null, bulkResult, lastImportClassId:classId, notice:`Retry created ${result.created?.length ?? 0} account${result.created?.length === 1 ? '' : 's'}${result.failed?.length ? `; ${result.failed.length} still failed.` : '.'}` }, true);
        } catch (error) { await renderAdminSection('import', { notice:error instanceof Error ? error.message : 'Retry failed.' }); }
      });
    } else if (action === 'admin-copy-credentials') {
      const created = currentState.bulkResult?.created ?? [];
      const text = created.map(row => `${row.displayName}\t${row.email}\t${row.temporaryPassword}`).join('\n');
      if (text && globalThis.navigator?.clipboard?.writeText) await globalThis.navigator.clipboard.writeText(text);
    } else if (action === 'admin-print-credentials') {
      if (typeof globalThis.print === 'function') globalThis.print();
    }
  };
  root.addEventListener('click',handleRootClick);
  meritMount?.addEventListener('click',handleRootClick);

  const applyAccountFilters = () => {
    const search = String(root.querySelector?.('[data-admin-filter="account-search"]')?.value ?? '').trim().toLowerCase();
    const role = root.querySelector?.('[data-admin-filter="account-role"]')?.value ?? 'all';
    const status = root.querySelector?.('[data-admin-filter="account-status"]')?.value ?? 'all';
    const filtered = Boolean(search || status !== 'all' || role !== 'all');
    // Keep the staff directory independent of student search and filters.
    let anyStudentVisible = false;
    for (const group of root.querySelectorAll?.('[data-admin-student-group]') ?? []) {
      let visible = 0;
      for (const row of group.querySelectorAll('tbody tr[data-account-role]')) {
        const text = String(row.textContent ?? '').toLowerCase();
        const roleOk = role === 'all' || row.dataset.accountRole === role;
        const statusOk = status === 'all' || (status === 'active') === (row.dataset.accountActive === 'true');
        row.hidden = !(roleOk && statusOk && (!search || text.includes(search)));
        if (!row.hidden) {
          visible++;
          const numberCell=row.querySelector('[data-student-number]');
          if(numberCell)numberCell.textContent=String(visible);
        }
      }
      group.hidden = filtered && visible === 0;
      if (filtered && visible) group.open = true;
      anyStudentVisible ||= visible > 0;
    }
    const empty = root.querySelector?.('[data-admin-student-no-matches]');
    if (empty) empty.hidden = !filtered || anyStudentVisible;
  };

  const applyActivityFilters = (target) => {
    const type=target?.dataset?.activityFilter;
    if(!type)return;
    if(type==='search'){
      activityListState.search=String(target.value??'');
      if(activityListState.search.trim()){
        activityListState.state='all';
        const select=root.querySelector('[data-activity-filter="state"]');
        if(select)select.value='all';
      }
    }
    if(type==='class')activityListState.classId=target.value;
    if(type==='state')activityListState.state=target.value;
    activityListState.limit=10;
    applyActivityListFilters(root,activityListState);
  };

  // User-selected disclosure: keep one class open at a time.
  // Programmatic openings from search/status filtering can reveal several matching classes.
  root.addEventListener('click', event => {
    const summary = event.target?.closest?.('[data-admin-student-group] > summary');
    if (!summary) return;
    const selected = summary.parentElement;
    if (!selected) return;
    event.preventDefault();
    const willOpen = !selected.open;
    for (const group of root.querySelectorAll('[data-admin-student-group]')) {
      if (group !== selected) group.open = false;
    }
    selected.open = willOpen;
  });

  root.addEventListener('input', event => {
    if(event.target?.matches?.('[data-action="staff-usage-search"]')&&staffProgress()&&currentState.view==='student-progress'&&usageSection()&&usageModule){const query=event.target.value;usageModule.updateVocabularyUsageStudentRows(root,{...(query.trim()?{view:'all'}:{}),query});return;}
    if (event.target?.matches?.('[data-sp-search]') && currentState.view==='student-progress' && staffProgress() && progressState) {
      progressState.search=event.target.value;
      progressState.studentRowLimit=10;
      updateProgressStudentRows(root,progressState);
    }
    if (event.target?.dataset?.adminFilter) applyAccountFilters();
    if (event.target?.dataset?.activityFilter) applyActivityFilters(event.target);
  });
  root.addEventListener('change', async event => {
    if(handleClassIntelligenceControl(event))return;
    if (currentState.view==='student-progress' && staffProgress() && progressState) {
      const target=event.target;
      if(usageSection()&&target?.matches?.('[data-action="staff-usage-select-class"]')){const value=target.value;if(value==='all'||progressState.usageData?.classes.some(c=>c.id===value)){progressState.usageClassId=value;progressState.usageStudentId=null;drawUsage();}return;}
      if(target?.matches?.('[data-sp-checker-unit], [data-sp-checker-target], [data-sp-checker-path]')){
        if(target.matches('[data-sp-checker-unit]'))progressState={...progressState,checkerUnit:target.value,checkerKey:null,checkerToken:null,checkerLoading:false,checkerError:null};
        else if(target.matches('[data-sp-checker-target]'))progressState={...progressState,checkerTarget:target.value,checkerPaths:[]};
        else {const paths=new Set(progressState.checkerPaths??[]);if(target.checked)paths.add(target.value);else paths.delete(target.value);progressState={...progressState,checkerPaths:[...paths]};}
        drawProgress();return;
      }
      if(target?.matches?.('[data-sp-intel-unit]')){progressState={...progressState,intelUnit:target.value,intelHistoryLoaded:false,intelHistoryLoading:false,intelOffset:0};if(!updateStudentIntelligenceFilter(root,progressState,target))drawProgress();return;}
       if(target?.matches?.('[data-sp-intel-pathway]')){progressState={...progressState,intelPathway:target.value,intelHistoryLoaded:false,intelHistoryLoading:false,intelOffset:0};if(!updateStudentIntelligenceFilter(root,progressState,target))drawProgress();return;}
       if(target?.matches?.('[data-sp-vocab-unit]')){progressState={...progressState,vocabUnit:target.value};drawProgress();return;}
      if (target?.matches?.('[data-sp-period]')) {
        progressState={...progressState,kind:target.value,error:null};
        if (target.value==='custom') {
          progressGeneration++; activityGeneration++;
          progressState={...progressState,snapshot:null,loading:false,period:null,awaitingDates:true};
          drawProgress();
        } else await loadProgress({reuse:true});
        return;
      }
      if (target?.matches?.('[data-sp-from], [data-sp-to]')) {
        progressGeneration++; activityGeneration++;
        progressState={...progressState,[target.matches('[data-sp-from]')?'from':'to']:target.value,
          snapshot:null,loading:false,error:null,period:null,awaitingDates:true};
        drawProgress({resultsOnly:true});
        return;
      }
      if (target?.matches?.('[data-sp-sort]')) {
        progressState.sort=target.value;
        progressState.studentRowLimit=10;
        updateProgressStudentRows(root,progressState);
      }
    }
    if (event.target?.dataset?.adminFilter) applyAccountFilters();
    if (event.target?.dataset?.activityFilter) applyActivityFilters(event.target);
  });

  await renderCurrentState();
  if (currentState.view === 'home') clearReturnTarget(getSessionStorage());
}

if (typeof document !== 'undefined') {
  bootApp().then(() => {
    window.dispatchEvent(new Event('hub:startup-complete'));
  }).catch(error => {
    // The page-level watchdog still offers recovery when startup rejects unexpectedly.
    console.error('Hub startup failed', error);
  });
}

