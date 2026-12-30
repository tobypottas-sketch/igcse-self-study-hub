import { buildCuratedUnit } from '../build-unit.js';
import lexicon from './unit-12-lexicon.js';
import { families, practice, misspellings, passageDetails } from './unit-12-practice.js';

const unitNumber = 12;
const status = 'approved';
const keyFor = term => term.replaceAll(' ', '_');
const needsAn = phrase => /^(?:[aeio]|u(?!ni|se|ti))/i.test(phrase);
const substitute = (sentence, phrase) => sentence
  .replace(/\b(a|an) \{term\}/gu, () => `${needsAn(phrase) ? 'an' : 'a'} {term}`)
  .replace('{term}', phrase);

// Separate lexical IDs keep Unit 12 publication from overwriting earlier units’ senses.
const vocabularyId = term => `vocab_${keyFor(term)}_12`;
const alternateSituations = {
  distributing:'Volunteers were handing out fresh fruit across the estate.',
  beside:'The rescue boat waited beside the wooden jetty until the tide rose.',
  beneath:'They stored the spare blankets beneath the stage in the hall.',
  beyond:'The footpath continued beyond the old stone bridge.',
  accidentally:'He accidentally dropped the clipboard while unpacking the van.',
  rarely:'The small coastal ferry rarely runs during winter gales.',
  gradually:'The volunteers gradually cleared the mud from the pathway.'
};
const entries = lexicon.map(([term, partOfSpeech, meaning, plain, alternative, model, retrieval, gapOptions], index) => {
  const [collocation, wrong, situation] = practice[index];
  const distractors = wrong.split('|');
  const wrongWords = gapOptions.split('|');
  const meaningSentence = substitute(model, term);
  const family = families[term] ?? [];
  return {
    term, idKey:`${keyFor(term)}_12`, partOfSpeech, meaning, paraphrases:[plain, alternative], distractors,
    wrongParaphrases:distractors,
    meaningSentence,
    paraphrase:{ source:plain, sentence:substitute(model, plain) },
    production:{ source:alternative, sentence:substitute(retrieval, alternative) },
    masteryContexts:[
      { text:substitute(retrieval, term), meaning:plain, wrongMeanings:distractors },
      { text:meaningSentence, meaning:alternative, wrongMeanings:distractors }
    ],
    situationDistractors:[
      ...wrongWords.map(word => {
        const match = lexicon.find(([candidate]) => candidate === word);
        return match ? substitute(match[5], word) : alternateSituations[word];
      }),
      'The committee postponed the annual dinner because the hall roof needed repair.'
    ],
    masteryPassages:[retrieval, model].map((sentence, i) => ({
      text:`${sentence.replace('{term}', '____')} ${passageDetails[index][i]}`, answer:term
    })),
    retrievalContexts:[retrieval, model].map((sentence, i) => ({
      id:String(i + 1), text:substitute(sentence, term), target:term
    })),
    gapDistractors:[retrieval, model].map((_, i) => ({ id:String(i + 1), answer:term, wrong:wrongWords })),
    collocations:[collocation],
    wordFamily:family.map(([form]) => form),
    ...(family.length ? { wordFamilyForms:[
      { form:term, partOfSpeech, example:meaningSentence, pedagogicallyUseful:true },
      ...family.map(([form, pos, sentence]) => ({ form, partOfSpeech:pos, example:sentence.replace('____', form), pedagogicallyUseful:true }))
    ] } : {}),
    teacherNote:`${partOfSpeech}. Common use: ${collocation}. ${situation}`
  };
});

const activities = lexicon.flatMap(([term, , , plain, alternative, model, retrieval, gapOptions], index) => {
  const [collocation, wrong] = practice[index];
  const distractors = wrong.split('|');
  const linkedVocabularyIds = [vocabularyId(term)];
  const activity = (id, contentType, data) => ({
    activityContentId:`u12_${id}_${keyFor(term)}`, unitNumber, contentType, status,
    activityData:{ ...data, linkedVocabularyIds, primaryEvidenceTargetId:linkedVocabularyIds[0] }
  });
  const precision = (suffix, source, sentence, answer = term, wrong = gapOptions.split('|')) => activity(`precision_${suffix}`, 'writing_set', {
    taskType:'improve_vocabulary', prompt:`Replace “${source}” with the best term.`,
    sourceText:substitute(sentence, source), acceptedAnswers:[answer], distractors:wrong
  });
  return [
    activity('phrase', 'phrase_set', {
      originalPhrase:collocation.replace(term, plain), equivalentPhrase:collocation, acceptedVariants:[],
      chunks:collocation.split(' '), commonMeaningDistortions:distractors.map(word => collocation.replace(term, word))
    }),
    activity('idea', 'idea_set', {
      originalIdea:substitute(retrieval, term),
      accurateParaphrases:[substitute(retrieval, alternative)],
      meaningInvariants:[{ type:'detail', value:alternative }],
      distractors:gapOptions.split('|').map(word => ({
        text:substitute(retrieval, word), misconceptionCategory:'meaning_shift', reason:`Changes the meaning of “${term}”.`
      }))
    }),
    precision('a', plain, model),
    precision('b', alternative, retrieval),
    ...(families[term] ?? []).map(([answer, , sourceText], i) => activity(`family_${i + 1}`, 'writing_set', {
      taskType:'word_family', prompt:`Use the correct form from the ${term} word family.`,
      sourceText, acceptedAnswers:[answer]
    })),
    ...(families[term] ? [activity('family_target', 'writing_set', {
      taskType:'word_family', prompt:`Use the correct form from the ${term} word family.`,
      sourceText:substitute(model, term).replace(term, '____'), acceptedAnswers:[term]
    })] : [])
  ];
});

const spelling = Object.fromEntries(Object.entries(misspellings).map(([term, variants]) => [
  vocabularyId(term), variants.split('|')
]));

export default buildCuratedUnit({
  unitNumber, unitTitle:'Organisations and Volunteers', status,
  source:'0511_UNIT_12.docx — 0511 Key Words: Unit 12, Organisations and Volunteers',
  entries, activities, lexicalSpelling:spelling
});
