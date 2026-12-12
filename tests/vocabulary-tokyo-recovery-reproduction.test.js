import test from 'node:test';
import assert from 'node:assert/strict';
import precision from '../content/vocabulary/units/unit-04-precision-use.js';
import { validateVocabularyAttempt } from '../supabase/functions/vocabulary-attempt-action/validation.js';
import {createAttemptPersistence} from '../src/vocabulary/attempt-persistence.js';

test('Tokyo recovery fixture: valid launch succeeds; a preceding blank Match blocks ordered saving with the exact reported error',async()=>{
 const activity=precision.find(x=>x.activityContentId==='u4_writing_precision_launch_b');
 assert.equal(activity.activityData.sourceText,'The airline will begin a new service to Tokyo in March.');
 const base={occurrenceId:'u4_launch',contentSource:'unit_activity',activityContentId:activity.activityContentId,
 pathwayId:'precision_use',pathwayStage:'match',questionType:'precision_match',servedPathwayStage:'match',rawAnswer:''};
 const recovery={...base,questionType:'precision_choice',servedPathwayStage:'recognise',supportLevel:'light',recoveredLater:true,rawAnswer:activity.activityData.acceptedAnswers[0]};
 assert.equal(validateVocabularyAttempt(recovery).rawAnswer,'launch');
 const applied=[];let failure;
 const queue=createAttemptPersistence({autoRetries:0,submit:async payload=>{const validated=validateVocabularyAttempt(payload);return {correct:validated.rawAnswer==='launch'};},apply:(_entry,result)=>applied.push(result),onBlocked:error=>{failure=error.message;},newId:()=>crypto.randomUUID()});
 await queue.enqueue({payload:base,localCorrect:false});
 await queue.enqueue({payload:recovery,localCorrect:true});
 assert.equal(failure,'Answer must contain 1–500 characters.');
 assert.equal(queue.pending,2);assert.equal(applied.length,0);
});
