// Canonical V3.2c completion semantics. A verified outcome is not evidence
// that its skipped standard missions/stages were performed. Existing historical
// Maintain records retain their original standard-route meaning.
export const COMPLETION={
  STANDARD:'verified_standard_completion',
  ACCELERATED:'verified_accelerated_mastery',
  SUPPORTED:'supported_learning',
  ACTIVE:'active_adaptive_challenge',
  INCOMPLETE:'incomplete',
  EXPIRED:'expired_or_disabled_challenge'
};
function validMemberSet(actual,expected) {
  return Array.isArray(actual)&&Array.isArray(expected)&&actual.length===10
    &&expected.length===10&&new Set(actual).size===10&&new Set(expected).size===10
    &&actual.every(id=>typeof id==='string'&&expected.includes(id));
}
export function classifySetCompletion({
  standardSet=null,adaptiveCompletion=null,challenge=null,currentMembership=[],
  expectedUnitNumber=null,expectedPathwayId=null,expectedSetNumber=null
}={}) {
  // A verified standard Maintain is completion of the original route, but
  // alone does not retrospectively assert independent first-response mastery.
  if(standardSet?.status==='maintain')return {
    kind:COMPLETION.STANDARD,completed:true,masteryVerified:false,
    completedStandardStages:null,actualMissionCount:null
  };
  const accelerated=adaptiveCompletion?.classification==='verified_accelerated'
    && adaptiveCompletion?.unit_number===4
    && ['meaning','context'].includes(adaptiveCompletion?.pathway_id)
    && adaptiveCompletion?.route_version===1
    // The caller may provide the Set being assessed; evidence from a different
    // Set or pathway must never satisfy that requested learning objective.
    && (expectedUnitNumber==null || adaptiveCompletion.unit_number===Number(expectedUnitNumber))
    && (expectedPathwayId==null || adaptiveCompletion.pathway_id===expectedPathwayId)
    && (expectedSetNumber==null || adaptiveCompletion.set_number===Number(expectedSetNumber))
    && validMemberSet(adaptiveCompletion?.membership_snapshot,currentMembership)
    && (!challenge||challenge.status==='completed_verified');
  if(accelerated)return {
    kind:COMPLETION.ACCELERATED,completed:true,masteryVerified:true,
    completedStandardStages:0,actualMissionCount:0
  };
  if(['supported'].includes(challenge?.status))return {
    kind:COMPLETION.SUPPORTED,completed:false,masteryVerified:false,
    completedStandardStages:0,actualMissionCount:0
  };
  if(['expired','disabled'].includes(challenge?.status))return {
    kind:COMPLETION.EXPIRED,completed:false,masteryVerified:false,
    completedStandardStages:0,actualMissionCount:0
  };
  if(['open','recall_verified'].includes(challenge?.status))return {
    kind:COMPLETION.ACTIVE,completed:false,masteryVerified:false,
    completedStandardStages:0,actualMissionCount:0
  };
  return {kind:COMPLETION.INCOMPLETE,completed:false,masteryVerified:false,
    completedStandardStages:0,actualMissionCount:0};
}
// Assignment policy is explicit. A mastery/Set outcome may accept equivalent
// verified accelerated evidence. A specific-stage/mission assignment MUST
// retain evidence of that actual activity; fabricated credits are forbidden.
export function satisfiesLearningRequirement(classification,requirement,actualActivityIds=[]) {
  if(!classification||!requirement||typeof requirement!=='object')return false;
  if(requirement.type==='set_completion'||requirement.type==='pathway_mastery')
    return classification.completed===true &&
      (requirement.type==='set_completion'||classification.masteryVerified===true);
  if(requirement.type==='specific_activity')
    return typeof requirement.activityId==='string' &&
      actualActivityIds.includes(requirement.activityId);
  if(requirement.type==='specific_stage')
    return typeof requirement.stage==='string' &&
      actualActivityIds.includes(requirement.stage);
  return false;
}
