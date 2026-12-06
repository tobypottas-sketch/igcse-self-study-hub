import lexicon from '../units/unit-12-lexicon.js';

const targets = new Map(lexicon.map(([term, , meaning], i) => [
  term, { target:`u12_${String(i + 1).padStart(2, '0')}_${term.replaceAll(' ', '_')}_12`, meaning }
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

const A = buildForm('A', 'Setting up a neighbourhood youth hub', `Last spring, twelve teenagers started a local [[1]] to give students a safe place to study after school. Their main [[2]] was to offer free tutoring, craft workshops and a quiet reading room.

From the start, the founders wanted the centre to feel [[3]] so that shy newcomers and experienced helpers felt equally welcome. They also fitted a wide entrance ramp so the building would be [[4]] to visitors using wheelchairs.

To reach families who lived far from the town square, older members began weekly [[5]] visits to outlying estates. A sponsored walk and a book sale provided the [[6]] needed to buy desks and computers.`, [
  ['organisation','They set up a structured group working together.',['destination','organisation','nursery','consumerism']],
  ['purpose','This is the main reason the centre exists.',['agriculture','expedition','craft','purpose']],
  ['inclusive','Everyone is welcomed and no group is left out.',['inclusive','bustling','threatening','archaeological']],
  ['accessible','Everyone can reach and enter the building easily.',['democratic','mutual','accessible','accumulated']],
  ['outreach','They brought support directly to families in the community.',['consumerism','civilisation','agriculture','outreach']],
  ['fundraising','The sponsored walk and book sale collected money for the project.',['fundraising','observation','duration','destination']]
], [
  para('volunteer','An unpaid helper spent every Saturday morning mending bicycles at the hub. Which word replaces “unpaid helper”?','This person freely offers to help without pay.',['destination','nursery','volunteer','civilisation']),
  para('benefit','One lasting advantage of the scheme was that younger pupils grew much happier at school. Which word replaces “advantage”?','Look for the noun meaning a positive gain.',['disaster','benefit','emergency','consumerism']),
  typed('confidence','Use the correct form of confidence. “After leading two workshops, Sam felt far more ______ speaking to a crowd.”','Use the adjective after “felt far more”.','confident'),
  precision('mutual','Which sentence uses “mutual” naturally?','Mutual describes something shared equally by both sides.',[
    'The partnership worked well because it rested on mutual respect.',
    'She bought a mutual ticket before boarding the coach.',
    'The volunteers painted the mutual wall bright blue.',
    'He carried a heavy mutual across the community hall.'
  ],'The partnership worked well because it rested on mutual respect.')
]);

const B = buildForm('B', 'Responding when the river rose', `Early on Thursday, dark, [[1]] clouds gathered over the hills and warned residents that heavy rain was on the way. By afternoon, rising floodwater had turned the storm into a serious [[2]] requiring immediate action.

Trained volunteers from the local [[3]] unit opened the sports hall as a shelter. Teams worked side by side to stack sandbags and [[4]] the low wall beside the bridge.

Inside the hall, helpers moved quickly to [[5]] hot soup, dry blankets and bottled water to arriving families. Community officers also visited elderly neighbours to check on their [[6]] after the power cut.`, [
  ['threatening','The clouds signalled approaching danger.',['threatening','inclusive','democratic','accessible']],
  ['emergency','The sudden dangerous situation needed immediate action.',['nursery','consumerism','emergency','destination']],
  ['civil defence','Trained citizens organised protection during the crisis.',['nature exploration','consumerism','agriculture','civil defence']],
  ['reinforce','The sandbags made the flood wall stronger.',['embrace','reinforce','distribute','boost']],
  ['distribute','Helpers handed out supplies across the shelter.',['distribute','embrace','boost','reinforce']],
  ['welfare','Officers checked the health, safety and wellbeing of older residents.',['expedition','destination','consumerism','welfare']]
], [
  para('disaster','Aid agencies sent tents and clean water within hours of the major catastrophe. Which word replaces “major catastrophe”?','This event causes severe damage or suffering.',['nursery','leadership','disaster','destination']),
  para('throughout','Volunteers stayed on watch across the whole of the night until the river level fell. Which word replaces “across the whole of”?','Use the preposition meaning during the entire period.',['beside','throughout','beneath','beyond']),
  typed('stability','Use the correct form of stability. “Emergency repairs helped ______ the damaged riverbank before the next tide.”','Use the base verb after “helped”.','stabilise'),
  precision('leadership','Which sentence uses “leadership” naturally?','Leadership is the ability to guide and organise a group.',[
    'They stored the spare leadership under the wooden bench.',
    'The lorry delivered forty boxes of leadership to the clinic.',
    'She repaired the broken leadership with tape and string.',
    'Calm leadership kept the volunteer crew focused during the drill.'
  ],'Calm leadership kept the volunteer crew focused during the drill.')
]);

const C = buildForm('C', 'Studying the coast and protecting habitats', `Ten sixth-form students joined a weekend [[1]] along the rocky coastline to map seabird nests. The club runs regular [[2]] trips so young people can study wild habitats outdoors.

Careful [[3]] through binoculars helped the group count twenty nesting pairs without disturbing them. However, plastic litter washing into the cove remained a major [[4]] for local wildlife.

After clearing bags of [[5]] debris from the pebbles, the students returned home determined to act. Months of persistent [[6]] eventually persuaded the town council to install recycling bins along the harbour.`, [
  ['expedition','They took an organised journey for a scientific purpose.',['nursery','stability','expedition','consumerism']],
  ['nature exploration','They travelled outdoors to study wild habitats.',['nature exploration','civil defence','fundraising','consumerism']],
  ['observation','They watched carefully to record accurate details.',['disaster','fundraising','consumerism','observation']],
  ['environmental issue','Plastic litter harming wildlife is a serious ecological problem.',['destination','environmental issue','nursery','civilisation']],
  ['accumulated','The rubbish had built up gradually over time.',['democratic','bustling','accumulated','threatening']],
  ['campaigning','Organised public effort persuaded the council to act.',['agriculture','campaigning','consumerism','civilisation']]
], [
  para('awareness','Their assemblies increased public understanding of how litter harms coastal birds. Which word replaces “public understanding”?','It means knowing that something exists and matters.',['awareness','agriculture','destination','nursery']),
  para('unique','The island is home to a one-of-a-kind species of seabird found nowhere else. Which word replaces “one-of-a-kind”?','It describes something unlike any other.',['bustling','democratic','archaeological','unique']),
  typed('participant','Use the correct form of participant. “Every student in the year group can ______ in Friday’s coastal clean-up.”','Use the base verb after “can”.','participate'),
  precision('insight','Which expression is most natural when describing deep understanding of a problem?','Look for the usual verb and preposition with insight.',[
    'make insight on the problem','do insight to the problem',
    'gain insight into the problem','take insight at the problem'
  ],'gain insight into the problem')
]);

export const unit12VocabularyCheck = Object.freeze({
  unitNumber:12, title:'Unit Vocabulary Check', course:'Cambridge IGCSE ESL 0511',
  maxAttempts:3, forms:Object.freeze({ A, B, C })
});

export default unit12VocabularyCheck;
