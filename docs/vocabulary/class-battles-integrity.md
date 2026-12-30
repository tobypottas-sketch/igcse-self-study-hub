# Class Battles assessment integrity

**Draft. The replacement is below the release standard.**

## Scope and root cause

Authenticated students and Teacher Student Sandbox use the same Word Blitz Edge Function. The static approved bank was introduced in commit 37cf6bcd on 27 November 2026, China time. The first two published unit banks paired definition answers with distractors written as bare words or short phrases. Later units often paired long, qualified definitions with short alternatives. The function selected ten IDs for the unit at challenge time and persisted them as JSON. Its status route returned the prompt and ordered options. The answer route stored the player's choice and calculated 100 points against the server-side index. Shuffling the question sequence did not address the option-length bias.

PR #879 is merged at cea1199d. Its demo uses the same arena renderer and a separate local service. The previous demo used one Vocabulary Builder Recognise question per occurrence, accepting any distinct four-choice question that had one answer according to its marker. It had no battle-specific quality check. In a 10,400-question seeded sample the old demo's longest-word strategy scored 26.52% with ties shared, and longest-character guessing scored 37.51%.

The candidate draws from contextual meaning and gap-fill material, rejects incompatible lengths and duplicate options, uses distinct source variants for the two banks, and preserves old question IDs and option ordering. New round references encode an independently shuffled order. The server resolves it for delivery and scoring. The response identifies the question by slot, so neither the persisted order nor a source ID containing the answer word is returned to the browser.

## Reproducible comparison

Run `node scripts/audit-battle-banks.mjs --release-gate`. The audit samples 80 ten-question rounds per unit and bank with seed 1987. Ties use seeded random choices. The static production baseline contains all 648 questions. These are within-bank simulations with repeated draws, so they do not measure educational validity.

| Metric | Authenticated before | Authenticated candidate | Demo candidate |
|---|---:|---:|---:|
| Generated questions audited | 10,400 | 10,400 | 10,400 |
| Unique items available | 648 | 559 | 478 |
| Units | 13 | 13 | 13 |
| Modes | 1 | 1 | 1 |
| Longest by word count | 95.1% | 28.95% | 31.25% |
| Longest by characters | 97.66% | 39.25% | 41.52% |
| Shortest by word count | 1.35% | 27.98% | 24.68% |
| Shortest by characters | 1.01% | 19.99% | 21.68% |
| Most structural-detail markers | 64.57% | 24.45% | 24.63% |
| Furthest in length from other options | 96.1% | 34.68% | 39.5% |
| Random guess | 25.81% | 25.12% | 24.55% |
| A | 25.42% | 25.48% | 25.23% |
| B | 25.03% | 25.35% | 25.3% |
| C | 24.66% | 24.75% | 24.34% |
| D | 24.88% | 24.42% | 25.13% |
| Correct uniquely longest by words | 93.62% | 12.02% | 13.63% |
| Correct uniquely longest by characters | 97.37% | 31.4% | 35.75% |
| Correct uniquely shortest by words | 0.59% | 9.8% | 6.52% |
| Correct uniquely shortest by characters | 0.9% | 12.91% | 16.72% |

The structural filter rejected 1599 variants. The remaining catalogue still gives a useful head start to length-based guessing, particularly Unit 10 meaning questions. Some units supply few distinct demo items. The audit reports breakdowns by unit and question type and exits unsuccessfully for statistically material deviations from 30%. The comparison does not establish the prevalence of semantic ambiguity or part-of-speech mismatches. Those require a source-by-source educational review.

## Historical exposure

A read-only production aggregate returned 31 ended, accepted regular matches and 2 ended, accepted Sandbox matches. Twelve regular matches and both Sandbox matches used approved-bank IDs. Both players answered every question in 8 of those regular matches and 1 Sandbox match. The count identifies exposure to the source, not which strategy players used. Rankings may have been affected, but the data does not establish exploitation or justify changing results.

## Deployment requirements

The GitHub Pages site serves the existing Edge Function source directly. The replacement bank in this draft is likewise derived from public source material and cannot be treated as confidential. Before release, store reviewed authenticated questions in a private deployment input, remove deployed answer-bank source from the public Pages artifact, and verify the public URL no longer exposes it. Keep immutable old ID and ordering resolution for in-flight rounds and historical scoring. Pass educational review and the statistical release gate, verify fixture gameplay and browser layout, and deploy the Edge Function for new rounds. A frontend-only rollout would leave authenticated rounds on the old bank. This draft has made no production changes.

## Examples for review

Examples pair the previous published definition item with a public-demo candidate on the same word where the target can be matched. The candidate options are listed in source order for review. Actual gameplay shuffles them.

1. **Unit 1 · What does “elite” mean?**
   - Before · average / beginner / **belonging to the highest level of ability or performance** / local
   - Candidate · Entry to the elite competition is restricted to the top ten ranked players in the country, so most club players never qualify. What does “elite” mean here? — **intended for those at the highest level** / intended for players with some local experience / intended for people learning the basic skills / intended for teams from a single region

2. **Unit 1 · What does “atmosphere” mean?**
   - Before · temperature / schedule / **the feeling or mood created in a place or situation** / audience
   - Candidate · Music and cheering created a positive atmosphere in the stadium. What does “atmosphere” mean here? — **the feeling created by the surroundings** / the noise made by people in the crowd / the space set aside for the audience / the behaviour expected of the spectators

3. **Unit 1 · What does “preference” mean?**
   - Before · requirement / **a greater liking for one option than another** / permission / result
   - Candidate · The survey showed that most people have a strong preference for fresh food over tinned food. What does “preference” mean here? — **a liking for one option over another** / a rule about which food to buy / a belief that tinned food is unsafe / a habit of eating the same meals

4. **Unit 1 · What does “afford” mean?**
   - Before · borrow / suggest / calculate / **to have enough money, time, or resources for something**
   - Candidate · The club can ____ to replace the damaged goalposts this year. — **afford** / pretend / threaten / deserve

5. **Unit 2 · What does “entertainment” mean?**
   - Before · serious news reports / school lessons / **things such as films, music and games that people watch, play or listen to for enjoyment** / private information
   - Candidate · The hotel offers live music and other entertainment every evening. What does “entertainment” mean here? — **shows, music or activities that people enjoy** / meals and drinks that guests order / rooms and services that guests book / rules and notices that guests read

6. **Unit 2 · What does “device” mean?**
   - Before · **a small machine or piece of equipment made for a particular purpose, such as a phone or tablet** / a rule that controls behaviour / a place where machines are made / a person who repairs machines
   - Candidate · I forgot to charge my ____ before the long journey. — **device** / passport / sandwich / umbrella

7. **Unit 3 · What does “participant” mean?**
   - Before · **a person who takes part in an activity or event** / a person who watches an event / a person who organises an event / a person who pays for an event
   - Candidate · Each participant in the cooking class received a free recipe book. What does “participant” mean here? — **a person who takes part in an activity** / a person who watches an activity / a person who judges an activity / a person who pays for an activity

8. **Unit 3 · What does “harmless” mean?**
   - Before · likely to cause serious illness / very expensive to produce / **not able to cause damage or injury** / too small to be seen
   - Candidate · Because the additive is ____, the government allows companies to use it in sweets. — **harmless** / dangerous / poisonous / illegal

9. **Unit 4 · What does “breathtaking” mean?**
   - Before · dangerous and difficult to reach / very tiring and uncomfortable / **extremely beautiful, impressive or exciting** / cheap and easy to find
   - Candidate · From the top of the cable car, we enjoyed a breathtaking view of the snow-covered valley. What does “breathtaking” mean here? — **extremely beautiful and impressive** / extremely cold and windy / extremely high and dangerous / extremely quiet and empty

10. **Unit 4 · What does “comfort” mean?**
   - Before · a feeling of excitement before a journey / a lack of space for people or luggage / the money paid for a ticket / **a state of being physically relaxed and free from pain or difficulty**
   - Candidate · The airline is famous for the ____ of its seats on long flights. — **comfort** / smell / weight / noise

11. **Unit 5 · What does “aerial tourism” mean?**
   - Before · **sightseeing trips and holidays in which visitors see places from the air** / business travel between cities by aeroplane / training courses for people who want to become pilots / the transport of goods by aeroplane and helicopter
   - Candidate · Our hotel offers aerial tourism packages, including a short helicopter flight above the waterfalls. What does “aerial tourism” mean here? — **sightseeing trips that show places from the air** / holiday packages that include a stay at a luxury hotel / sightseeing trips that show places from the sea / holidays based on climbing and walking in the hills

12. **Unit 5 · What does “yacht” mean?**
   - Before · a large ship that carries goods across oceans / **a large boat with sails or an engine, used for pleasure or for racing** / a small boat used only for catching fish / a public ferry that crosses a river each day
   - Candidate · After the race, the crew lowered the sails and tied the ____ to the jetty. — **yacht** / ferry / tanker / lorry

13. **Unit 6 · What does “absorb” mean?**
   - Before · to copy information exactly from a book / to avoid learning new information / **to take in and understand information or knowledge** / to forget information after a short time
   - Candidate · Students who read slowly and make notes absorb far more from a chapter than those who only turn the pages. What does “absorb” mean here? — **to take in and understand information** / to copy information from a source exactly / to remember information only for a test / to give information to other students

14. **Unit 6 · What does “confidence” mean?**
   - Before · complete certainty that a fact is true / worry about an important test / respect for a teacher or a school / **belief in your own ability or judgement**
   - Candidate · Learners who prepare carefully for speaking tests usually perform with more ____ on the day. — **confidence** / information / homework / permission

15. **Unit 7 · What does “qualifications” mean?**
   - Before · the personal qualities that make someone popular at work / **the exam results, degrees and training that show a person is suitable for a job or course** / the questions that an employer asks in an interview / the rules that workers must follow in a company
   - Candidate · Applicants with good qualifications in science are welcome to apply for the laboratory post. What does “qualifications” mean here? — **exam results and training that show suitability** / personal opinions about science and its history / equipment needed to work in a laboratory / promises made to other workers in a laboratory

16. **Unit 7 · What does “applicant” mean?**
   - Before · **a person who makes a formal request for a job, a place on a course or a permit** / a person who is offered a job after an interview / a person who checks forms before they are sent out / a person who trains new members of staff
   - Candidate · The company asked every ____ to explain in writing why they wanted the job. — **applicant** / passenger / neighbour / umbrella

17. **Unit 8 · What does “availability” mean?**
   - Before · the price that customers must pay for something / the quality of the materials in a product / the number of people who want to buy something / **the fact that something such as a material, product or job can be found and obtained**
   - Candidate · Young people often move to big cities because of the greater availability of jobs. What does “availability” mean here? — **how many jobs can be found** / how well jobs are paid / how hard jobs are to do / how long jobs usually last

18. **Unit 8 · What does “architecture” mean?**
   - Before · the work of repairing old furniture / the study of how cities are governed / **the art and work of designing buildings and planning how they are built** / the business of selling houses and flats
   - Candidate · Lin studied ____ for seven years before she was allowed to design a hospital on her own. — **architecture** / packaging / publicity / wellbeing

19. **Unit 9 · What does “communication” mean?**
   - Before · **the process of sharing information, ideas or feelings with other people** / the process of storing information safely / the habit of working alone without help / the skill of repairing electronic devices
   - Candidate · Employers often say that communication is the most important skill a new worker can have. What does “communication” mean here? — **the ability to share ideas clearly with others** / the ability to work long hours without a break / the ability to repair computers quickly / the ability to follow rules carefully

20. **Unit 9 · What does “represent” mean?**
   - Before · to make something look more attractive / to keep something secret from others / **to be a sign or symbol of something, or to speak or act for another person or group** / to change something so it is easier to use
   - Candidate · The lawyer will ____ the family when the case goes to court. — **represent** / survive / suggest / research

21. **Unit 10 · What does “education” mean?**
   - Before · the process of finding a job after leaving school / the money a government spends on hospitals / **the process of teaching and learning, especially at school, college or university** / the free time people spend relaxing at weekends
   - Candidate · Many students take a gap year before they start higher education. What does “higher education” mean here? — **study at university or college after school** / full-time work after leaving school / a long holiday travelling abroad / training to become a driver

22. **Unit 10 · What does “education” mean?**
   - Before · the process of finding a job after leaving school / the money a government spends on hospitals / **the process of teaching and learning, especially at school, college or university** / the free time people spend relaxing at weekends
   - Candidate · Every child has the right to a free ____, whatever their background. — **education** / employment / recreation / industry

23. **Unit 11 · What does “sabre” mean?**
   - Before · **a sword with a curved blade or the sporting sword used in one form of fencing** / a protective jacket / a judge’s whistle / a throwing spear
   - Candidate · The fencer lifted her sabre before the bout. What does “sabre” mean here? — **curved blade** / a protective jacket / a judge’s whistle / a throwing spear

24. **Unit 11 · What does “precursor” mean?**
   - Before · a later improvement / **an earlier thing that led to or prepared the way for something later** / an unrelated discovery / an exact copy
   - Candidate · The simple glider was a ____ to the powered aircraft. — **precursor** / spectator / somersault / peninsula

25. **Unit 12 · What does “throughout” mean?**
   - Before · **in every part of a place or during the whole of a period of time** / for one brief minute / only outside the border / after the event ended
   - Candidate · Volunteers stayed on duty throughout the night to hand out hot drinks. What does “throughout” mean here? — **across the whole of** / for one brief minute / only outside the border / after the event ended

26. **Unit 12 · What does “volunteer” mean?**
   - Before · a paid full-time manager / **a person who freely offers to do work, usually without pay** / a paying customer / an official inspector
   - Candidate · Each ____ signed in at the community centre before the clean-up began. — **volunteer** / destination / expedition / civilisation

27. **Unit 13 · What does “ambassador” mean?**
   - Before · **a well-known person who officially represents and promotes a cause, sport or organisation** / a secret critic / a temporary spectator / an unnamed rival
   - Candidate · After winning Olympic gold, she became an ambassador for youth athletics across the country. What does “ambassador” mean here? — **official spokesperson** / a secret critic / a temporary spectator / an unnamed rival

28. **Unit 13 · What does “resembles” mean?**
   - Before · looks completely unlike / **looks like or is similar to someone or something else** / hides completely from / replaces entirely
   - Candidate · From the ridge above, the winding canyon ____ a silver ribbon cut into rock. — **resembles** / possessed / fuelled / maintain

## Follow-up checkpoint

The tracked Edge Function now has an empty current-bank slot. It can resolve historical IDs and scores but declines new rounds unless the private deployment bundle supplies a valid bank. The public demo continues to use its own bank. A deployment candidate cannot be staged until the exact private input and public demo both pass the seeded audit. Run `node scripts/stage-private-battle-function.mjs /absolute/path/to/reviewed-bank.json` to prepare a temporary Supabase function tree after review. The command does not deploy. Keep all historical versioned question entries in the deployment input when advancing the bank version so existing sessions remain resolvable.

Sixteen revised Unit 10 questions use four matched families of education, assessment, spoken language, and employment concepts. Each concept has two distinct definitions, one for each candidate bank. The revision reduced Unit 10 meaning longest-character guessing from 68.25% to 47.93% in the authenticated sample. Across all units the same strategy scored 38.77% for the replacement authenticated candidate and 41.06% for the demo. The gate still fails. Live keys must be authored and reviewed privately, since the candidate material and historical keys have already been visible in repository history.

## Concept-set revision

The current candidates use reviewed groups of four related, same-part-of-speech concepts. Each of the four can be correct in a given group. This supports both choosing a matching term and choosing a definition, the original production format. The generator rejects a group if an option appears verbatim in any of its clues, if the options are incompatible in length, or if it cannot find two distinct usable presentations. The unbalanced gap-fill and definition fallback variants from the first draft are no longer used.

Each candidate covers 516 of the 648 published targets, with 36–44 questions per unit. The remaining 132 targets lack a validated set with two distinct presentations. That exclusion is reported as a list of occurrence IDs by the build. The existing 10-question round format is covered for every unit. Broader semantic review of the automated definition choices remains separate from the statistical check.

| Length strategy | Existing authenticated bank | Revised authenticated candidate | Revised demo candidate |
|---|---:|---:|---:|
| Longest by characters | 97.66% | 24.66% | 24.84% |
| Furthest from the other options by character count | 96.10% | 25.36% | 25.07% |

The seeded audit passed overall and at the existing unit-by-format checks on 10,400 sampled questions per bank. The authenticated candidate is reproducible from the repository for testing. A deployable authenticated bank must use private wording and pass the same checks with the exact private input. The checked-in demo bank is public by design. This branch does not deploy to production.
