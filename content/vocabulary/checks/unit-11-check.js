import lexicon from '../units/unit-11-lexicon.js';

const targets = new Map(lexicon.map(([term, , meaning], i) => [
  term, { target:`u11_${String(i + 1).padStart(2, '0')}_${term.replaceAll(' ', '_')}_11`, meaning }
]));

function buildForm(id, title, passage, gaps, extras) {
  const questions = [
    ...gaps.map(([answer, diagnostic, choices], i) => ({
      type:'passage_mcq', term:answer, answer, diagnostic, choices,
      prompt:`Which word or phrase best completes gap ${i + 1}?`
    })),
    ...extras
  ].map(({ term, ...question }, i) => ({
    id:`${id}${i + 1}`, target:targets.get(term).target,
    explanation:targets.get(term).meaning, ...question
  }));
  return { id, title, passage, questions };
}

const para = (term, prompt, diagnostic, choices) => ({ term, type:'paraphrase_mcq', prompt, diagnostic, choices, answer:term });
const typed = (term, prompt, diagnostic, answer) => ({ term, type:'word_form', prompt, diagnostic, answer });
const precision = (term, prompt, diagnostic, choices, answer) => ({ term, type:'precision_mcq', prompt, diagnostic, choices, answer });

const A = buildForm('A', 'The team’s first national competition', `For their national [[1]], four young gymnasts entered an event they had previously watched on television. Each was given ninety seconds to perform a floor [[2]]. The coaches warned that leaving the marked floor to use forbidden equipment would result in immediate [[3]].

The team trained for months to make their landings [[4]]. All four had to touch the ground at exactly the same instant. Perhaps the hardest skill was a backward [[5]], in which each athlete had to turn completely in the air.

The reigning [[6]], who had set the highest official score three years earlier, congratulated them on their performance.`, [
  ['debut','This is their first national appearance.',['venture','debut','precursor','obstacle']],
  ['routine','They perform a sequence of moves on the floor.',['premise','wound','recognition','routine']],
  ['disqualification','Officials would remove them from the competition.',['disqualification','sympathy','endurance','dehydration']],
  ['synchronised','Everyone lands at the same time.',['rhythmic','competitive','synchronised','misleading']],
  ['somersault','Each gymnast turns completely in the air.',['trampoline','pole','somersault','keel']],
  ['record holder','This person holds the highest official score.',['spectator','founder','volunteer','record holder']]
], [
  para('spectator','A person watching from the balcony noticed that one mat was loose. Which word replaces “person watching”?','The person is in the audience.',['spectator','precursor','volunteer','record holder']),
  para('obstacle','Lack of space was a barrier to practising the whole sequence. Which word replaces “barrier”?','It made their progress harder.',['technique','sympathy','obstacle','premise']),
  typed('competitive','Use the correct form of competitive. “Clubs from across the region will ______ for a place in the final.”','Use the base verb after “will”.','compete'),
  precision('technique','Which sentence uses “technique” naturally?','A technique is a way to perform a skill.',[
    'The judge travelled by technique to the stadium.','She improved her landing technique by bending her knees.',
    'Each technique bought a ticket to the event.','The runners rested in the technique after training.'
  ],'She improved her landing technique by bending her knees.')
]);

const B = buildForm('B', 'Paddling around the headland', `Two friends entered a sea race in a [[1]] kayak, with one seat directly behind the other. Their route led around a rocky [[2]] that was joined to the mainland by a narrow neck of land. When the wind rose, they moved closer to the shore, where their boat was less likely to [[3]] in the waves.

Their trainer told them to carry plenty of drinking water to avoid [[4]]. He also warned them that a fall into the icy sea could lead to [[5]] as their body temperature dropped.

The last part of the crossing lasted four hours without a break and tested their [[6]].`, [
  ['tandem','The kayak has seats in a line for two paddlers.',['tandem','civil','rhythmic','precise']],
  ['peninsula','The land is surrounded by water on most sides and joined to the mainland.',['keel','pole','trampoline','peninsula']],
  ['capsize','The danger is that the boat will turn upside down.',['adapt','resemble','capsize','volunteer']],
  ['dehydration','Drinking water replaces what the body loses.',['recognition','dehydration','disqualification','sympathy']],
  ['hypothermia','Body temperature falls to a dangerous level.',['hypothermia','endurance','heroism','commitment']],
  ['endurance','They have to keep paddling for hours.',['moisture','recognition','heroism','endurance']]
], [
  para('vital','A working radio was essential because their phones had no signal. Which word replaces “essential”?','They needed the radio to call for help.',['misleading','precise','vital','rhythmic']),
  para('moisture','Dampness inside the compass made it difficult to read. Which word replaces “dampness”?','Think of tiny amounts of water.',['fluid','moisture','strain','endurance']),
  typed('adapt','Use the correct form of adapt. “The team’s ______ of the seating system made the kayak more comfortable.”','Use a noun for the change they made.','adaptation'),
  precision('keel','Which sentence uses “keel” naturally?','Look for the structure along the underside of a boat.',[
    'The sailor wrote the route with a keel.','The club held a short keel to discuss the race.',
    'The crew drank hot keel after the race.','A rock under the surface damaged the kayak’s keel.'
  ],'A rock under the surface damaged the kayak’s keel.')
]);

const C = buildForm('C', 'A workshop with a purpose', `The [[1]] of our local repair workshop was an engineer who wanted to teach teenagers useful skills. She borrowed money to set up the [[2]], even though she knew the project might fail. She advertised for help and soon [[3]] twelve students who wanted to join.

One student built a lamp that could charge from a bicycle wheel. Her [[4]] was entered in a science exhibition. Newspapers praised it and brought her work national [[5]].

The workshop still relies on the [[6]] of its members, who turn up every weekend and keep their promises to the people they help.`, [
  ['founder','This is the person who started the workshop.',['record holder','spectator','founder','role model']],
  ['venture','This is a project with a risk of failure.',['record','venture','sabre','somersault']],
  ['recruited','She found people and brought them into the group.',['resembled','underestimated','discontinued','recruited']],
  ['invention','The student devised a new kind of lamp.',['invention','routine','precursor','wound']],
  ['recognition','The newspapers helped the wider public acknowledge her work.',['sympathy','recognition','endurance','heroism']],
  ['commitment','Members put in regular effort and keep their promises.',['technique','strain','commitment','disqualification']]
], [
  para('misleading','The poster gave people the wrong impression about the cost of the sessions. Which word describes the poster?','People came away believing something incorrect.',['misleading','precise','competitive','vital']),
  para('underestimated','The judges thought the young team was much less capable than it really was. Which word best describes what they did?','Their judgement of the team was too low.',['recruited','discontinued','adapted','underestimated']),
  typed('achievement','Use the correct form of achievement. “With practical support, many more pupils can ______ their goals.”','Use the base verb after “can”.','achieve'),
  precision('sympathy','Which expression is most natural after someone has suffered a loss?','Look for the usual verb and preposition.',[
    'do sympathy to the family','put sympathy on the family',
    'express sympathy for the family','take sympathy of the family'
  ],'express sympathy for the family')
]);

export const unit11VocabularyCheck = Object.freeze({
  unitNumber:11, title:'Unit Vocabulary Check', course:'Cambridge IGCSE ESL 0511',
  maxAttempts:3, forms:Object.freeze({ A, B, C })
});

export default unit11VocabularyCheck;
