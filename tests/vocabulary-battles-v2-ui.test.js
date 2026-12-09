import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const ui=read('src/vocabulary/battles-app.js');
const production=read('src/vocabulary/battles-production.js');
const css=read('vocabulary-battles-v2.css');
const html=read('vocabulary-battles.html');
const backend=read('supabase/functions/vocabulary-battles/index.ts');

test('Battle Arena V2 stylesheet and student script are fresh and ordered',()=>{
 assert.match(html,/vocabulary-battles\.css\?v=battles-mvp-v1/);
 assert.match(html,/vocabulary-battles-v2\.css\?v=champions-responsive-v1-picker-v1-art-v3-lobby-v2-click-v1/);
 assert.ok(html.indexOf('vocabulary-battles-v2.css')>html.indexOf('vocabulary-battles.css'));
 assert.match(html,/battles-production\.js\?v=shared-arena-v2/);
 assert.doesNotMatch(html,/id="battlesApp" aria-live="polite"/);
});

test('lobby includes opponent-facing matchup, class selector and weekly rankings',()=>{
 for(const marker of ['battle-lobby-hero','battle-challenge-versus','battle-choice-grid','battle-request-list','battle-class-controls','battle-rank','battle-no-ranks'])assert.ok(ui.includes(marker),marker);
 assert.match(ui,/data-battle-opponent/);
 assert.match(ui,/data-battle-unit/);
 assert.match(ui,/action:'leaderboard'/);
 assert.match(ui,/action:'lobby'/);
 assert.match(ui,/data-selected-opponent/);
});

test('ready room, live duel and result are distinct, meaningful screens',()=>{
 for(const marker of ['battle-ready-grid','battle-ready-status','battle-matchup','battle-fighter--self','battle-fighter--rival','battle-progress','battle-timer','battle-options','battle-finish__trophy','battle-final-scores'])assert.ok(ui.includes(marker),marker);
 assert.match(ui,/I’M READY/);
 assert.match(ui,/data-time-left/);
 assert.match(ui,/data-countdown/);
 assert.match(ui,/battle-question__tip/);
 assert.match(ui,/result\.correct/);
 assert.match(ui,/action:'answer'/);
 assert.match(ui,/No XP at stake/);
});

test('typography and contrasting colour groups are genuinely larger than old MVP',()=>{
 for(const color of ['--arena-cyan','--arena-purple','--arena-gold','--arena-green'])assert.ok(css.includes(color),color);
 assert.match(css,/\.battle-heading h1[\s\S]*?font-size:clamp\(3\.1rem,5vw,5\.5rem\)/);
 assert.match(css,/\.battle-question>h2\{font-size:clamp\(2rem,3\.1vw,3\.05rem\)/);
 assert.match(css,/\.battle-options \.battle-btn[\s\S]*?min-height:110px/);
 assert.match(css,/\.battle-btn:nth-child\(2\)/);
 assert.match(css,/\.battle-btn:nth-child\(3\)/);
 assert.match(css,/\.battle-btn:nth-child\(4\)/);
 assert.match(css,/\.battle-panel--invitations/);
 assert.match(css,/\.battle-panel--leaderboard/);
 assert.match(css,/@media\(max-width:720px\)/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(css,/focus-visible/);
});

test('background polling does not replace an unchanged active question',()=>{
 assert.match(ui,/const sig=matchSignature\(b\)/);
 assert.match(ui,/if\(state\.viewKey!==sig\)render\(matchMarkup\(\),sig\)/);
 assert.match(ui,/else \{patchMatchHud\(b\)/);
 assert.match(ui,/querySelector\('select:focus'\)/);
 assert.match(ui,/state\.polling=true/);
 assert.match(ui,/requestEpoch/);
 assert.match(ui,/data-own-score/);
 assert.match(ui,/data-rival-progress/);
 assert.match(ui,/setInterval\(updateClock,250\)/);
 assert.doesNotMatch(ui,/setInterval\(\(\)=>\{if\(!state\.busy\)void refresh\(\);\},3000\)/);
});

test('visual refresh remains isolated from server-scored learning and permissions',()=>{
 assert.match(production,/getSupabaseClient/);
 assert.match(production,/client\.functions\.invoke\('vocabulary-battles'/);
 assert.doesNotMatch(ui,/\.from\('vocabulary_battles'\)/);
 assert.doesNotMatch(ui,/reward_wallet|computeXp|settleMission|client\.from\('vocabulary_(?:attempts|mastery|reward_wallets)'\)/);
 assert.match(backend,/student_class_memberships/);
 assert.match(backend,/!\['student','admin'\]\.includes\(profile\.role\)/);
 assert.match(backend,/!await sandboxEnabled\(uid\)/);
 assert.match(backend,/\.eq\('sandbox_match',false\)/);
 assert.match(backend,/const LIMIT=10,DURATION=60000/);
});

test('single-class students see a class identity chip without unnecessary native dropdown',()=>{
 assert.match(ui,/state\.classes\.length===1/);
 assert.match(ui,/battle-class-static__value/);
 assert.match(ui,/battle-class-static__dot/);
 assert.match(ui,/state\.classes\[0\]\.name/);
 assert.match(ui,/battle-class-select-wrap/);
 assert.match(ui,/data-battle-class/);
 assert.match(css,/\.battle-class-static__value/);
 assert.match(css,/select\[data-battle-class\]/);
 assert.match(css,/appearance:none/);
 assert.match(css,/focus-visible/);
 assert.match(css,/\.battle-class-select-chevron/);
 assert.match(css,/@media\(max-width:720px\)/);
});

test('actual match signature changes when both peers become ready and when questions advance',()=>{
 const phaseFor=()=>phase;
 let phase='ready';
 const state={battleId:'synthetic'};
 const source=ui.slice(ui.indexOf('function matchSignature('),ui.indexOf('function matchup('));
 const signature=new Function('phaseFor','state',source+'; return matchSignature;')(phaseFor,state);
 const waiting={ready:true,opponentReady:false,answered:0};
 const ready={...waiting,opponentReady:true};
 assert.equal(typeof signature(waiting),'string');
 assert.notEqual(signature(waiting),signature(ready));
 phase='countdown';
 const countdown=signature(ready);
 phase='question';
 const first=signature({...ready,question:{id:'q1'}});
 assert.notEqual(countdown,first);
 assert.equal(first,signature({...ready,question:{id:'q1'},opponentAnswered:2}));
 assert.notEqual(first,signature({...ready,answered:1,question:{id:'q2'}}));
 phase='finished';
 assert.notEqual(first,signature({...ready,outcome:'won'}));
});

test('recovery has bounded requests, restores polling on pageshow and supports all ten units',()=>{
 assert.match(ui,/AbortController/);assert.match(ui,/Promise\.race/);assert.match(ui,/pageshow/);assert.match(ui,/pollAgain/);assert.match(ui,/serverOffset/);assert.match(ui,/Education/);assert.match(css,/select option\{font-family:/);assert.match(css,/repeat\(3,minmax\(0,1fr\)\)/);
});

test('champion cards respond to the leaderboard panel rather than only the viewport',()=>{
 assert.match(css,/#battlesApp \.battle-panel--leaderboard\{container-type:inline-size;min-width:0\}/);
 assert.match(css,/@container \(max-width: 470px\)\{#battlesApp \.battle-podium\{grid-template-columns:minmax\(0,1fr\)\}\}/);
 assert.match(css,/grid-template-rows:auto auto 1fr/);
 assert.match(css,/grid-template-rows:1fr auto;align-self:stretch/);
 assert.match(css,/word-break:normal;hyphens:none;white-space:normal/);
 assert.match(css,/overflow-wrap:break-word;text-wrap:balance/);
});

test('all three selectors use themed HTML options instead of native OS menus',()=>{
 assert.match(ui,/select\[data-battle-class\],select\[data-battle-unit\],select\[data-battle-opponent\]/);
 assert.match(ui,/select.hidden=true/);
 assert.match(ui,/select.dispatchEvent\(new Event\('change',\{bubbles:true\}\)\)/);
 assert.match(ui,/\.battle-picker\[open\], \.battle-picker:focus-within/);
 assert.match(ui,/event.key==='Escape'/);
 assert.match(css,/\.battle-picker__option\{[^}]*font:600 15px\/1\.4 Inter/);
 assert.match(css,/\.battle-picker__option\{[^}]*min-height:44px/);
});

test('clock samples account for delay and ignore stale or slow responses',()=>{
 const state={serverOffset:0,clockSample:null};
 const source=ui.slice(ui.indexOf('function synchroniseClock('),ui.indexOf('async function api('));
 const sync=new Function('state',source+';return synchroniseClock;')(state);
 sync(1050,0,100);assert.equal(state.serverOffset,1000);
 sync(1200,100,700);assert.equal(state.serverOffset,1000);
 sync(1100,-1,200);assert.equal(state.serverOffset,1000);
 sync(17050,16000,16100);assert.equal(state.serverOffset,1000);
 assert.match(ui,/seconds\(b.startsAt\)===0/);
});

test('timeout takes precedence over a cached question and finished results stay final',()=>{
 const source=ui.slice(ui.indexOf('function phaseFor('),ui.indexOf('function matchSignature('));
 const phase=new Function('seconds',source+';return phaseFor;')(value=>value==='past'?0:30);
 const base={status:'accepted',startsAt:'past',endsAt:'future',question:{id:'q1'},answered:0,total:10};
 assert.equal(phase(base),'question');
 assert.equal(phase({...base,endsAt:'past'}),'timeout');
 assert.equal(phase({...base,endsAt:'past',finished:true}),'finished');
 assert.match(ui,/Date\.now\(\)-state\.boundaryAt>=1000/);
 assert.match(ui,/!document.hidden&&!state.battle\?\.finished/);
 assert.match(ui,/action==='answer'&&!advanced/);
});

test('approved V3 art is local and compact match layout preserves dynamic controls',()=>{
 for(const name of ['shield','mail','bolt']){
  const art=readFileSync(new URL('../assets/vocabulary/battles/arena-'+name+'.webp',import.meta.url));
  assert.equal(art.toString('ascii',0,4),'RIFF');
  assert.equal(art.toString('ascii',8,12),'WEBP');
  assert.ok(art.length<5000);
 }
 assert.match(ui,/battle-shell--match/);
 assert.match(ui,/arena-shield\.webp/);
 assert.match(ui,/arena-mail\.webp/);
 assert.match(css,/arena-bolt\.webp/);
 assert.match(css,/battle-shell--match \.battle-panel--play\{[^}]*min-height:0/);
 assert.match(css,/battle-shell--match \.battle-options \.battle-btn\{[^}]*min-height:60px/);
 for(const marker of ['data-own-score','data-rival-progress','data-time-left','data-countdown','data-choice','data-primary'])assert.ok(ui.includes(marker));
});

test('compact lobby uses approved art and a single ranking table',()=>{
 const lobby=ui.slice(ui.indexOf('function lobbyMarkup()'),ui.indexOf('function phaseFor'));
 assert.match(lobby,/battle-lobby-shield/);
 assert.match(lobby,/arena-mail\.webp/);
 assert.doesNotMatch(lobby,/battle-podium/);
 assert.equal((lobby.match(/<table>/g)||[]).length,1);
 assert.match(css,/battle-shell--lobby \.battle-two-column\{[^}]*align-items:start/);
 for(const marker of ['data-battle-class','data-battle-unit','data-battle-opponent','Send Challenge','Accept challenge','Decline','Enter duel','WINS','PLAYED','POINTS'])assert.ok(lobby.includes(marker),marker);
});

test('loading a class keeps the compact lobby identity and constrained selector',()=>{
 const loading=ui.split('if(!lobby)return ')[1].split('\n')[0];
 assert.match(loading,/battle-lobby-hero/);
 assert.match(loading,/battle-class-controls/);
 assert.match(loading,/battle-loading-state/);
 assert.match(loading,/role="status"/);
 assert.doesNotMatch(loading,/panel\(classSelect/);
 assert.match(css,/battle-class-controls \.battle-class-select-wrap\{width:clamp\(160px,24vw,260px\)/);
 assert.match(css,/battle-loading-state\{[^}]*width:fit-content/);
});
