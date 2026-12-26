// Phase 3C: hermetic handoff from the current authorised evidence view.
// No requests, writes, notifications or assignment creation occur here.
const PATHS={meaning:'Meaning',context:'Context',word_families:'Word Families',paraphrasing:'Paraphrasing',precision_use:'Precision & Use',spelling_recall:'Spelling & Recall'};
const validPeriod=p=>p&&Number.isFinite(p.start)&&Number.isFinite(p.end)&&Number.isFinite(p.asOf)&&p.end>p.start&&p.end-p.start<=366*86400000;
const unique=ids=>[...new Set(ids)];
function draft({classId,studentIds,unit,pathway,period,source,targets=[],scope}){
 if(!classId||!studentIds.length||!Number.isInteger(unit)||unit<1||!PATHS[pathway]||!validPeriod(period))return null;
 const vocabulary=targets.filter(t=>t.occurrence_id&&t.vocabulary_id&&t.term).slice(0,20).map(t=>({occurrenceId:t.occurrence_id,vocabularyId:t.vocabulary_id,term:t.term}));
 return {classId,studentIds:unique(studentIds),unitNumber:unit,pathwayId:pathway,source,scope,
  evidence:{start:new Date(period.start).toISOString(),end:new Date(period.end).toISOString(),asOf:new Date(period.asOf).toISOString(),condition:'first-response-no-presented-support'},
  targets:vocabulary,title:'Unit '+unit+' · '+PATHS[pathway]+' follow-up',
  instructions:'Practise '+PATHS[pathway].toLowerCase()+' in Unit '+unit+'.'+(vocabulary.length?' Practise the teacher-selected vocabulary targets in each round.':''),missionTarget:3};
}
export function classTargetedDraft(state,{unit,pathway,studentIds,group=null}){
 const record=state.classIntelligence, data=record?.data, p=state.period;
 if(!record||!state.classId||!validPeriod(p)||state.studentId||state.tab!=='overview'||state.loading||state.refreshing||state.snapshot?.preview||
  record?.classId!==state.classId||record.scope!==state.scope||record.start!==p.start||record.end!==p.end||record.asOf!==p.asOf||
  data?.classId!==state.classId||data.evidenceContract!=='phase3b-v1'||data.error)return null;
 const row=data.paths?.find(r=>r.unit_number===unit&&r.pathway_id===pathway);
 if(!row)return null;
 const eligible=new Set(data.eligibleStudents??[]);
 // Defaults come from the current authorised evidence, not DOM labels or counts.
 if(group!==null&&!['foundation','consolidation','extension'].includes(group))return null;
 const selected=unique(group?row[group]??[]:studentIds??row.foundation??[]);
 if(!selected.length||selected.some(id=>!eligible.has(id)))return null;
 const selectedSet=new Set(selected);
 const targets=(data.targets??[]).filter(t=>t.unit_number===unit&&t.pathway_id===pathway&&t.students?.some(id=>selectedSet.has(id)));
 const result=draft({classId:state.classId,studentIds:selected,unit,pathway,period:p,source:'class',targets,scope:state.scope});
 if(result){
  result.targetEvidence=Object.fromEntries(targets.map(t=>[t.occurrence_id,t.students.filter(id=>selectedSet.has(id))]));
  // Presentation metadata only, derived from the same authorised group membership.
  result.recommendationGroup=group??['foundation','consolidation','extension'].find(key=>selected.every(id=>(row[key]??[]).includes(id)))??null;
 }
 return result;
}
export function individualTargetedDraft(state,priority){
 const p=state.period;
 if(!priority||!state.studentId||!state.classId||state.loading||state.refreshing||state.snapshot?.preview||!validPeriod(p)||
 state.studentIntelligence?.data?.evidenceContract!=='phase3a-v1')return null;
 const member=state.snapshot?.students?.find(s=>s.studentId===state.studentId&&s.classId===state.classId);
 if(!member)return null;
 return draft({classId:state.classId,studentIds:[state.studentId],unit:priority.unit_number,pathway:priority.pathway_id,period:p,source:'individual',targets:priority.kind==='target'?[priority]:[],scope:state.scope});
}
// Reconcile with Homework Centre's current, authorised roster. Never broaden the
// recipient scope or silently remove students who have transferred since review.
export function reconcileTargetedRecipients(draft,classes,roster){
 if(!draft||!classes.some(c=>c.id===draft.classId)||!draft.studentIds.length)throw Error('This class is no longer available. Refresh learning priorities.');
 const eligible=new Set(roster.map(s=>s.id));
 if(draft.studentIds.some(id=>!eligible.has(id)))throw Error('Class membership changed. Return to learning priorities and review the recipients again.');
 return [...draft.studentIds];
}

// A removed recipient may have been the only evidence for a selected word.
export function validateTargetedSelection(draft,studentIds,targets){
 if(!draft?.targetEvidence)return;
 const selected=new Set(studentIds);
 const unsupported=targets.filter(t=>!(draft.targetEvidence[t.occurrenceId]??[]).some(id=>selected.has(id)));
 if(unsupported.length)throw Error('Remove vocabulary targets with no evidence for the remaining recipients: '+unsupported.map(t=>t.term).join(', ')+'.');
}
