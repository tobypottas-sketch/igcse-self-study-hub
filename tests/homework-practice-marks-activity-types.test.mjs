import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {markCuratedAnswer} from '../supabase/functions/_shared/vocabulary-engine.js';
import {buildStoredAttemptMetadata,authoritativeSupportLevel} from '../supabase/functions/vocabulary-attempt-action/validation.js';
const types=["meaning_match","paraphrase_match","context_inference","question_text_bridge","context_gap_fill","replace_phrase","produce_paraphrase","use_target","identify_inaccurate_paraphrase","mini_mixed_check","which_situation_fits","meaning_in_context","correct_usage","collocation_builder","word_family_switch","find_evidence","phrase_match","build_paraphrase","complete_paraphrase","rewrite_phrase","same_idea","spot_meaning_change","build_same_idea","rewrite_idea","improve_vocabulary","explain_another_way","definition_to_word","word_definition_match","drag_word_definition","drag_definition_word","gap_fill_bank","drag_word_sentence","type_missing_word","spell_word","choose_word_sentence","word_family_choice","type_word_from_definition","context_sentence_match","word_family_match","precision_choice","precision_match","spelling_choice","spelling_cue_match","spelling_rebuild","spell_in_context","gloss_in_context_type","type_in_passage","word_family_identify","family_multi_form","precision_type_cued","upgrade_passage","spot_the_error"];
test('every accepted question type is explicitly in the matrix',async()=>{
 const source=await readFile(new URL('../supabase/functions/vocabulary-attempt-action/validation.js',import.meta.url),'utf8');
 const declared=source.match(/const QUESTION_TYPES = new Set\(\[([\s\S]*?)\]\);/)[1].match(/'[^']+'/g).map(x=>x.slice(1,-1));
 assert.deepEqual(types,declared);
});
for(const type of types)test(type+' — authoritative answer, wrong answer, support, retry',()=>{
 const inaccurate=['identify_inaccurate_paraphrase','spot_meaning_change'].includes(type);
 const context={contextId:'ctx',acceptedAnswers:['colour','color'],distractors:[{text:'wrong meaning',misconceptionCategory:'meaning_confusion'}]};
 const sense={masteryContexts:[{contextId:'ctx',meaning:'colour',wrongMeanings:['wrong meaning']}],wrongParaphrases:['wrong meaning'],acceptedParaphrases:['colour','color']};
 // Spot meaning change uses a context-specific distractor; verify separately with authored map shape.
 const good=inaccurate?'wrong meaning':'colour',bad=inaccurate?'colour':'unlisted answer';
 const mark=rawAnswer=>markCuratedAnswer({item:{vocabularyId:'synthetic'},sense,context,questionType:type,rawAnswer}).correct;
 assert.equal(mark(good),true);assert.equal(mark(bad),false);
 if(!inaccurate&&type!=='meaning_in_context')assert.equal(mark('color'),true,'explicit accepted spelling variant');
 const meta=(rawAnswer,flags={})=>buildStoredAttemptMetadata({unitNumber:1,strand:'meaning',questionType:type,correct:mark(rawAnswer),supportLevel:authoritativeSupportLevel(flags),vocabularyId:'synthetic',occurrenceId:'synthetic',firstAttempt:flags.firstAttempt,retryUsed:flags.retryUsed,recoveredLater:flags.recoveredLater});
 assert.equal(meta(good).outcome,'correct');assert.equal(meta(bad).outcome,'try_again');assert.equal(meta(good,{firstAttempt:false,retryUsed:true}).attempt_number,2);
 assert.equal(meta(good,{firstAttempt:false,retryUsed:true}).support_level,'light');assert.equal(meta(good,{pathwayId:'meaning',pathwayStage:'match',servedPathwayStage:'recognise'}).support_level,'light');
});
