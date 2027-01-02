import {practiceResult,practiceSummary,markCell,downloadPracticeCSV,combinedPractice,combinedMarkup} from './practice-marks.js';
import {reconcileTargetedRecipients,validateTargetedSelection} from '../reporting/targeted-practice.js?v=phase3c-v2-homework-ux-v1-targeted-composer-v2';
import {renderExamTask,installExamTaskStyles} from '../writing/exam-task.js';
import { escapeHtml as h } from '../views/html.js';
import { VOCABULARY_PATHWAYS } from '../vocabulary/pathway-model.js';
import { WRITING_HOMEWORK_APPS, isWritingHomework, writingAppLabel, writingTaskArgs, writingHomeworkAvailable, mountAssignedWriting, writingStudioHref } from './writing.js';

const icons = {
  clipboard: '<rect x="5" y="4" width="14" height="18" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1" fill="white"/><path d="m8 13 3 3 5-6"/>',
  target: '<circle cx="11" cy="13" r="9"/><circle cx="11" cy="13" r="5"/><path d="m11 13 9-10m-5 2 5-2-1 5"/>',
  student: '<circle cx="12" cy="7" r="4"/><path d="M4 22v-3a8 8 0 0 1 16 0v3z"/>',
  check: '<path d="m5 12 4 4 10-10"/>',
  send: '<path d="m2 11 20-9-9 20-3-8-8-3zm8 3L22 2"/>',
  pencil: '<path d="m15 4 5 5M4 20l5-1L21 7l-5-5L4 14z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z"/><path d="m9 12 2 2 4-4"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  archive: '<rect x="4" y="8" width="16" height="12" rx="2"/><path d="M3 4h18v4H3zM10 12h4"/>',
  book: '<path d="M12 6c-3-3-7-3-10-1v14c3-2 7-2 10 1 3-3 7-3 10-1V5c-3-2-7-2-10 1v14"/>',
  list: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2m-6 6h6m-6 4h6m-6 4h4"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M2 21v-3a7 7 0 0 1 14 0v3m1-16a3 3 0 0 1 0 6m5 10v-3a7 7 0 0 0-4-6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h3m3 0h2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  filter: '<path d="M3 5h18l-7 8v5l-4 2v-7z"/>',
  sort: '<path d="M8 4v16m-4-4 4 4 4-4m4-12h5m-5 5h3"/>',
  preview: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.5"/>'
};
const icon = name => `<svg class="hw-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
const studentArt=(name,cls)=>`<img class="${cls}" src="assets/homework/artwork-v2/${name}.png" alt="" decoding="async" aria-hidden="true">`;
const artwork = name => `<img class="hw-art hw-art--${name}" src="assets/homework/${name}-v1.svg" width="400" height="230" alt="" decoding="async">`;
const targetedSummary = ({recipients=0,words=0,rounds=0,recommended,hasTargets}) => `<div class="hw-t-summary" aria-label="Assignment summary">
  <div class="hw-t-stat hw-t-stat-blue">${icon('people')}<strong data-hw-summary-students>${recipients}</strong><div><b>${recommended===undefined?'Recipients':'Selected students'}</b><small>${recommended===undefined?'Students selected':recommended+' recommended'}</small></div></div>
  <div class="hw-t-stat hw-t-stat-green">${icon('book')}<strong data-hw-summary-words>${words}</strong><div><b>Vocabulary targets</b><small>${hasTargets?'Selected for practice':'Pathway practice'}</small></div></div>
  <div class="hw-t-stat hw-t-stat-amber">${icon('target')}<strong data-hw-summary-rounds>${h(rounds)}</strong><div><b>${hasTargets?'Practice rounds':'Practice missions'}</b><small>${hasTargets?'Targeted practice':'Pathway practice'}</small></div></div>
</div>`;
const panelHeading = (id, glyph, title, art) => `<header class="hw-panel-heading"><h3 id="${id}">${icon(glyph)} ${title}</h3>${artwork(art)}</header>`;

const zone = 'Asia/Shanghai';
const deadlineFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: zone
});
const labels = {
  completed: 'Completed on time', completed_late: 'Completed late',
  in_progress: 'In progress', not_started: 'Not started', overdue: 'Overdue'
};
const countOf = (summary, key) => Number.isInteger(summary?.[key]) && summary[key] >= 0 ? summary[key] : 0;
const completedOf = summary => countOf(summary,'completed') + countOf(summary,'completed_late');
const rateOf = summary => countOf(summary,'assigned') ? Math.round(100 * completedOf(summary) / countOf(summary,'assigned')) : 0;
const isCurrent = a => !a.archived_at && !a.cancelled_at;
const needsAttention = s => ['overdue','not_started','in_progress'].includes(s.status);
const eligibleRecipient = (assignment, student) => student.current_eligible !== false && (!isCurrent(assignment) || (student.active !== false && !student.transferred_at));
const populationNote = summary => Number.isInteger(summary?.originally_assigned) && summary.originally_assigned !== summary.assigned ? [`${summary.originally_assigned} originally assigned`, ...['inactive','transferred'].filter(key=>countOf(summary,key)>0).map(key=>`${countOf(summary,key)} ${key}`), `${countOf(summary,'excluded')} excluded in total`].join(' · ') : '';
const compactPopulationNote = summary => {
  const excluded = countOf(summary,'excluded');
  if (!excluded) return '';
  const reason = countOf(summary,'inactive') === excluded ? ' inactive' : countOf(summary,'transferred') === excluded ? ' transferred' : '';
  return `${excluded}${reason} student${excluded===1?'':'s'} excluded`;
};
const compactTitle = title => {
  const match = /^(.*?)\s+\(((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\s+\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+(?:\s+\d{4})?)\)$/i.exec(title);
  return match ? [match[1], match[2]+' '+match[3]] : [title,''];
};
const statusRank = s => ({overdue:0,not_started:1,in_progress:2,completed_late:3,completed:4}[s] ?? 5);
const assignmentStatus = a => a.archived_at ? 'Archived' : a.cancelled_at ? 'Cancelled'
  : countOf(a.summary,'assigned') && completedOf(a.summary) === countOf(a.summary,'assigned') ? 'Completed'
  : Date.parse(a.due_at) < Date.now() ? 'Overdue' : 'Upcoming';
const metric = (label, value, tone = '', note = '') => `<div class="hw-metric" data-tone="${tone}"><span class="hw-metric-icon">${icon(({good:'preview',attention:'people',danger:'calendar'})[tone] ?? 'list')}</span><div class="hw-metric-copy"><strong>${value}</strong><span>${label}</span>${note ? `<small>${note}</small>` : ''}</div></div>`;
const ring = summary => {
  const total = countOf(summary,'assigned'), done = completedOf(summary);
  const percent = total ? Math.min(100,Math.max(0,rateOf(summary))) : 0;
  return `<div class="hw-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43" fill="none" stroke="#d6ebe8" stroke-width="10"/><circle cx="50" cy="50" r="43" fill="none" stroke="#008b7b" stroke-width="10" pathLength="100" stroke-dasharray="${percent} 100" transform="rotate(-90 50 50)"/></svg><div><strong>${total ? percent+'%' : '—'}</strong><span>Completion</span></div></div>${total ? `<progress class="hw-sr hw-assignment-progress" value="${done}" max="${total}" aria-label="Students who completed the assignment"></progress>` : ''}`;
};
const miniStat = (label, value, glyph, tone = '') => `<div class="hw-mini-stat" data-tone="${tone}">${icon(glyph)}<strong>${value}</strong><span>${label}</span></div>`;
const statusBreakdown = summary => `<div class="hw-breakdown" aria-label="Completion breakdown">${Object.entries(labels).map(([key,label]) => `<span data-state="${key}"><i aria-hidden="true"></i><b>${countOf(summary,key)}</b> ${label}</span>`).join('')}</div>`;
const option = (value, text) => `<option value="${h(value)}">${h(text)}</option>`;
const dateLabel = value => value ? deadlineFormat.format(new Date(value)) : '—';
const localInput = value => new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(0, 16);
const utcInput = value => new Date(value + '+08:00').toISOString();

export async function homeworkRpc(client, name, args = {}) {
  const { data, error } = await client.rpc(name, args);
  if (error || data === undefined) throw new Error('The homework request could not be completed. Please check the details and try again.');
  return data;
}

function progressBar(count, target, writing=false, targeted=false) {
  if(writing)return Number.isInteger(count)?`<div class="hw-progress"><progress value="${Math.min(count,1)}" max="1" aria-label="Writing submitted"></progress><span>${count>0?'Submitted':'Not submitted'}</span></div>`:'<p>Progress unavailable</p>';
  if (!Number.isInteger(count)) return '<p>Progress unavailable</p>';
  return `<div class="hw-progress"><progress value="${count}" max="${target}" aria-label="${targeted?'Practice rounds completed':'Missions completed'}"></progress><span>${count}/${target} ${targeted?'rounds':'missions'}</span></div>`;
}

export async function openHomework({ mount, client, staff, onBack, focusAssignmentId = null, focusStudentProgress = false, interventionDraft = null, writingPolicy, practiceHref = (unit, pathway, assignmentId) => `./vocabulary.html?unit=${encodeURIComponent(unit)}&pathway=${encodeURIComponent(pathway)}&homework=${encodeURIComponent(assignmentId)}` }) {
  const title = staff ? 'Homework Centre' : 'My Homework';
  mount.innerHTML = `<main class="hw-centre ${staff ? 'hw-centre--staff' : 'hw-centre--learner'}"><header class="hw-hero"><button type="button" class="button" data-hw-back>${interventionDraft?'← Learning priorities':'← Hub home'}</button><div class="hw-hero-copy"><h1 tabindex="-1">${icon('book')} ${title}</h1><p>${staff ? 'Set homework, track class completion and identify overdue work.' : 'See what’s due and continue your homework.'}</p></div>${staff?artwork('centre'):studentArt('homework-hero','hw-art hw-learner-hero-art')}</header><p class="hw-error" role="alert" hidden></p><div data-hw-content aria-live="polite"></div></main>`;
  let dismissOpenMenu = () => {};
  const watchOutsideMenu = (container, closeMenu) => {
    dismissOpenMenu();
    const outside = event => { if (!container.contains(event.target)) closeMenu(); };
    document.addEventListener('pointerdown', outside, true);
    dismissOpenMenu = () => {
      document.removeEventListener('pointerdown', outside, true);
      dismissOpenMenu = () => {};
    };
  };
  mount.querySelector('[data-hw-back]').onclick = event => { dismissOpenMenu(); onBack(event); };
  mount.querySelector('h1').focus();
  const content = mount.querySelector('[data-hw-content]');
  const centre = mount.querySelector('.hw-centre');
  const errorBox = mount.querySelector('.hw-error');
  let classes;
  let catalogue;
  let writingEnabled=false;
  // List context belongs to this openHomework invocation (one authenticated session), not to a fetch or DOM render.
  const listState = { classId:'', search:'', status:'', sort:'due', view:'current', scroll:[] };
  let refreshList = null;
  const rememberListScroll = () => {
    if (!staff || !content.querySelector('.hw-board')) return;
    const nodes = new Set([content.ownerDocument.scrollingElement]);
    for (let node=content; node; node=node.parentElement) {
      if (node.scrollHeight>node.clientHeight || node.scrollTop) nodes.add(node);
    }
    listState.scroll = [...nodes].filter(Boolean).map(node=>({node,top:node.scrollTop,left:node.scrollLeft}));
  };
  const restoreListScroll = () => {
    for (const {node,top,left} of listState.scroll) if (node.isConnected) {
      node.scrollTo({top,left,behavior:'instant'});
    }
  };
  const requirements = (assignment, compact = false) => {
    if(isWritingHomework(assignment))return `${writingAppLabel(assignment)} · 1 written response`;
    const unit = catalogue.find(unit => unit.unit_number === assignment.unit_number);
    const pathway = VOCABULARY_PATHWAYS.find(path => path.id === assignment.pathway_id);
    return `Unit ${assignment.unit_number}${unit && !compact ? ' — ' + unit.title : ''} · ${pathway?.label ?? assignment.pathway_id} · ${assignment.mission_target} ${assignment.target_count>0?(assignment.mission_target===1?'targeted round':'targeted rounds'):(assignment.mission_target === 1 ? 'mission' : 'missions')}`;
  };
  const showError = error => {
    errorBox.hidden = false;
    errorBox.textContent = error.message;
  };
  const load = async callback => {
    dismissOpenMenu();
    if (centre.classList.contains('hw-centre--create')) {
      centre.classList.remove('hw-centre--create');
      centre.querySelector('.hw-hero h1').focus();
    }
    errorBox.hidden = true;
    content.innerHTML = '<p class="hw-message" role="status">Loading homework…</p>';
    try { await callback(); }
    catch (error) {
      showError(error);
      content.innerHTML = '<div class="hw-message"><p>Homework data is unavailable.</p><button type="button" class="button">Try again</button></div>';
      content.querySelector('button').onclick = () => load(callback);
    }
  };
  const submit = (form, callback) => {
    form.onsubmit = async event => {
      event.preventDefault();
      errorBox.hidden = true;
      const button = event.submitter ?? form.querySelector('button[type="submit"]');
      button.disabled = true;
      try { await callback(new FormData(form)); }
      catch (error) { showError(error); }
      finally { button.disabled = false; }
    };
  };

  // A single native-dialog presentation for all Homework Centre confirmations.
  // Native modality keeps the background inert; the safe action receives focus.
  const confirmHomework = ({title, description, glyph='archive', assignment=null, reassurance='', confirmLabel, danger=false, trigger, onConfirm, onSuccess}) => {
    if (centre.querySelector('.hw-confirm-dialog[open]')) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'hw-confirm-dialog';
    dialog.dataset.tone = danger ? 'danger' : 'teal';
    dialog.setAttribute('aria-labelledby','hw-confirm-title');
    dialog.setAttribute('aria-describedby','hw-confirm-description');
    const summary = assignment?.summary ?? {};
    const total = countOf(summary,'assigned'), done = completedOf(summary);
    const [name, date] = assignment ? compactTitle(assignment.title) : ['',''];
    const assignmentCard = assignment ? `<section class="hw-confirm-summary" aria-label="Assignment summary">
      <strong class="hw-confirm-assignment-title">${h(name)}</strong>
      ${date ? `<span class="hw-confirm-date">${h(date)}</span>` : ''}
      <div class="hw-confirm-meta"><span>${icon('people')} ${h(assignment.class_name)}</span><span>${icon('calendar')} Due ${h(dateLabel(assignment.due_at))}</span></div>
      <div class="hw-confirm-progress"><span>Completion</span><strong>${total ? rateOf(summary)+'%' : '—'}</strong></div>
      ${total ? `<progress max="${total}" value="${done}" aria-label="Students who completed the assignment"></progress><small>${done} of ${total} students completed</small>` : '<small>No assigned recipients</small>'}
    </section>` : '';
    dialog.innerHTML = `<form class="hw-confirm-form">
      <header class="hw-confirm-header"><span class="hw-confirm-icon">${icon(glyph)}</span><div><h2 id="hw-confirm-title">${h(title)}</h2><p id="hw-confirm-description">${h(description)}</p></div></header>
      <div class="hw-confirm-body">${assignmentCard}${reassurance ? `<div class="hw-confirm-reassurance">${icon('shield')}<p>${h(reassurance)}</p></div>` : ''}<p class="hw-confirm-error" role="alert" hidden></p></div>
      <footer class="hw-confirm-footer"><button type="button" class="button hw-confirm-cancel" data-hw-confirm-cancel data-hw-close-cancel>Cancel</button><button type="submit" class="button button--primary hw-confirm-submit" data-hw-confirm-submit data-hw-close-submit>${h(confirmLabel)}</button></footer>
    </form>`;
    centre.append(dialog);
    const cancelButton = dialog.querySelector('[data-hw-confirm-cancel]');
    const submitButton = dialog.querySelector('[data-hw-confirm-submit]');
    const error = dialog.querySelector('[role="alert"]');
    let saving = false;
    dialog.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      if (saving) return;
      saving = true;
      cancelButton.disabled = submitButton.disabled = true;
      dialog.setAttribute('aria-busy','true');
      error.hidden = true;
      try {
        await onConfirm?.();
      } catch (failure) {
        error.textContent = failure?.message ?? 'Unable to complete this action. Please try again.';
        error.hidden = false;
        saving = false;
        cancelButton.disabled = submitButton.disabled = false;
        dialog.removeAttribute('aria-busy');
        submitButton.focus();
        return;
      }
      saving = false;
      dialog.close();
      try { await onSuccess?.(); } catch (failure) { showError(failure); }
    };
    cancelButton.onclick = () => { if (!saving) dialog.close(); };
    dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Tab' || saving) return;
      if (event.shiftKey && document.activeElement === cancelButton) { event.preventDefault(); submitButton.focus(); }
      else if (!event.shiftKey && document.activeElement === submitButton) { event.preventDefault(); cancelButton.focus(); }
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (trigger?.isConnected && !trigger.closest('[hidden]')) trigger.focus({preventScroll:true});
      else if (centre.isConnected) centre.querySelector('.hw-hero h1')?.focus({preventScroll:true});
    }, {once:true});
    dialog.showModal();
    cancelButton.focus();
  };
  const confirmDiscard = trigger => confirmHomework({
    title:'Discard unpublished homework?', description:'Your unpublished changes will be lost.',
    glyph:'trash', confirmLabel:'Discard homework', danger:true, trigger, onSuccess:overview
  });

  const roster = async classId => (await homeworkRpc(client, 'homework_classes', { p_class: classId }))[0]?.students ?? [];
  const studentOptions = students => students.map(student =>
    `<label class="hw-check"><input type="checkbox" name="student" value="${h(student.id)}"> ${h(student.name)}</label>`).join('');
  const create = (source = null, targeted = null) => {
    if(isWritingHomework(source)&&!writingEnabled){showError(new Error('Writing homework is not available.'));return;}
    rememberListScroll();
    const groups = new Map();
    for(const c of classes){const grade=/^G(\d+)(?:\s|$)/i.exec(c.name)?.[1];const key=grade?'Grade '+grade:'Other classes';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(c);}
    const grouped=[...groups].sort(([a],[b])=>a.localeCompare(b,undefined,{numeric:true}));
    centre.classList.add('hw-centre--create');
    content.innerHTML = `<header class="hw-hero hw-hero--create"><button class="button" data-hw-list>← Assignments</button>
      <div class="hw-hero-copy"><h1 tabindex="-1">${icon('book')} Create homework</h1><p>${writingEnabled?'Set practice for your class in just a few steps.':'Set vocabulary practice for your class in just a few steps.'}</p></div>${artwork('create')}</header>
      <form class="hw-form hw-composer">
        <section class="hw-form-panel" aria-labelledby="hw-assignment-details">${panelHeading('hw-assignment-details', 'list', 'Assignment details', 'details')}
        ${writingEnabled?`<label>Assignment type<select name="module">${option("vocabulary","Vocabulary Builder")}${Object.entries(WRITING_HOMEWORK_APPS).map(([key,label])=>option(key,label)).join("")}</select></label>`:""}
        
        <label>Title<input name="title" required maxlength="120" placeholder="e.g. Unit 3 practice or Informal Email"></label>
        <label>Instructions (optional)<textarea name="instructions" maxlength="4000" rows="3" placeholder="Optional instructions for students"></textarea></label></section>
        <section class="hw-form-panel hw-practice" aria-labelledby="hw-practice">${panelHeading('hw-practice', 'calendar', 'Practice and deadline', 'practice')}${writingEnabled?`<label data-hw-writing-field hidden>Full examination question<textarea name="writingTask" rows="8" maxlength="12000" minlength="10" disabled></textarea></label>`:""}<div class="hw-fields">
        <label data-hw-vocab-field>Unit<select name="unit" required>${catalogue.map(unit => option(unit.unit_number, `Unit ${unit.unit_number} — ${unit.title}`)).join('')}</select></label>
        <label data-hw-vocab-field>Pathway<select name="pathway" required></select></label>
        <label data-hw-vocab-field>Missions to complete<input type="number" name="target" value="3" min="1" max="100" required></label>
        <label>Deadline (China time)<input type="datetime-local" name="due" required></label>
        </div><div data-hw-mastered-warning role="region" aria-label="Mastery review" hidden></div></section>
        <section class="hw-form-panel" aria-labelledby="hw-audience">${panelHeading('hw-audience', 'people', 'Who is it for?', 'recipients')}
        <fieldset class="hw-class-picker"><legend>Select classes</legend><div class="hw-class-toolbar"><strong data-hw-class-count role="status">0 classes selected</strong><div><button type="button" class="button" data-hw-select-all>Select all</button> <button type="button" class="button" data-hw-clear-all>Clear selection</button></div></div><div class="hw-class-groups" data-columns="${Math.max(1,Math.min(3,grouped.length))}">${grouped.length?Array.from({length:Math.min(3,grouped.length)},(_,column)=>`<div class="hw-grade-column">${grouped.map(([name,members],i)=>({name,members,i})).filter(({i})=>Math.min(i,2)===column).map(({name,members,i})=>`<section class="hw-class-group" aria-label="${h(name)}"><label class="hw-check hw-class-group-title"><input type="checkbox" data-hw-grade="${i}"> ${h(name)}</label><div class="hw-class-grid">${members.map(c=>`<label class="hw-check"><input type="checkbox" name="class" value="${h(c.id)}"> ${h(c.name)}</label>`).join('')}</div></section>`).join('')}</div>`).join(''):'<p>No authorised classes available.</p>'}</div><p data-hw-class-summary>Select at least one class.</p></fieldset>
        <fieldset class="hw-recipients"><legend>Recipients</legend><div class="hw-recipient-options">
          <label class="hw-check"><input type="radio" name="scope" value="class" checked> Entire class</label>
          <label class="hw-check"><input type="radio" name="scope" value="selected"> Selected students</label></div>
          <div class="hw-recipient-summary" data-hw-recipient-summary hidden><div><strong data-hw-student-count role="status">0 students selected</strong><p data-hw-student-summary>Choose a class first.</p></div><button type="button" class="button" data-hw-choose-students disabled>Choose students</button></div>
        </fieldset></section>
<footer class="hw-form-footer"><span data-hw-footer-count>0 classes selected</span><button type="submit" class="button button--primary">${icon('preview')} Preview</button></footer>
      </form><dialog class="hw-student-dialog" aria-labelledby="hw-student-dialog-title" data-hw-student-dialog><header class="hw-student-dialog-header"><div><h2 id="hw-student-dialog-title">${icon('people')} Choose students</h2><p>Choose the recipients for each selected class.</p></div><button type="button" class="button" data-hw-close-picker aria-label="Close student picker"><svg class="hw-picker-close-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header><div class="hw-student-dialog-tools"><label class="hw-picker-search"><span class="hw-sr">Search students</span><span class="hw-picker-search-field">${icon('search')}<input type="search" data-hw-student-search placeholder="Search by name"></span></label><strong data-hw-picker-count role="status"></strong></div><div class="hw-student-dialog-body" data-hw-roster></div><footer class="hw-student-dialog-footer"><span class="hw-picker-footer-note"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg> Selections are saved as you choose.</span><button type="button" class="button button--primary" data-hw-done-picker>Done</button></footer></dialog><div data-hw-preview hidden></div>`;
    content.querySelector('[data-hw-list]').onclick = overview;
    content.querySelector('h1').focus();
    const form = content.querySelector('form');
    const picker=content.querySelector('[data-hw-student-dialog]');
    const recipientList=picker.querySelector('[data-hw-roster]');
    const chooseButton=form.querySelector('[data-hw-choose-students]');
    const recipientSummary=form.querySelector('[data-hw-recipient-summary]');
    const search=picker.querySelector('[data-hw-student-search]');
    const preview = content.querySelector('[data-hw-preview]');
    const rosters=new Map();
    let rosterReady=false, generation=0;
    const inputs=[...form.querySelectorAll('input[name="class"]')];
    const chosen=()=>inputs.filter(x=>x.checked).map(x=>classes.find(c=>c.id===x.value));
    const selection=new Map();
    let targetedMastery=null, targetedMasteryPending=false, targetedMasteryAttempted=false;
    const selectedRecipientIds=()=>new Set([...selection.values()].flatMap(ids=>[...ids]));
    const syncTargetGrid=()=>{
      if(!targeted)return;
      const ids=selectedRecipientIds();
      const controls=[...form.querySelectorAll('[name="vocabularyTarget"]')];
      const removed=[];
      for(const input of controls){
        const supported=ids.size>0&&(!targeted.targetEvidence|| (targeted.targetEvidence[input.value]??[]).some(id=>ids.has(id)));
        if(!supported&&input.checked&&rosterReady){removed.push(input.closest('label').querySelector('span').textContent);input.checked=false;}
        input.disabled=!supported; input.closest('label').classList.toggle('hw-target-unsupported',!supported);
      }
      const count=controls.filter(x=>x.checked&&!x.disabled).length;
      form.querySelector('[data-hw-summary-students]').textContent=ids.size;
      form.querySelector('[data-hw-summary-words]').textContent=count;
      form.querySelector('[data-hw-summary-rounds]').textContent=form.elements.target.value||'—';
      form.querySelector('[data-hw-recipient-heading-count]').textContent=ids.size;
      form.querySelector('[data-hw-target-count]').textContent=controls.length?count+' / '+controls.length+' selected':'Pathway practice';
      form.querySelector('[data-hw-footer-count]').textContent=ids.size+' students · '+(controls.length?count+' vocabulary targets':'pathway practice');
      if(removed.length)form.querySelector('[data-hw-target-notice]').textContent='Removed targets without evidence for the remaining recipients: '+removed.join(', ')+'.';
      form.querySelector('button[type="submit"]').disabled=!rosterReady||!ids.size||(controls.length>0&&!count);
    };
    const renderTargetedRecipients=()=>{
      if(!targeted)return;
      const selected=[...(rosters.get(targeted.classId)??[])].filter(st=>selection.get(targeted.classId)?.has(st.id));
      const mastered=targetedMastery?selected.filter(st=>targetedMastery.has(st.id)):[];
      form.querySelector('[data-hw-recipient-metrics]').innerHTML=`<div class="hw-tmetric hw-tmetric-amber"><strong>${targetedMastery?selected.length-mastered.length:'—'}</strong><span>Practice · no recorded mastery</span></div><div class="hw-tmetric hw-tmetric-green"><strong>${targetedMastery?mastered.length:'—'}</strong><span>Revision eligible${targetedMasteryPending?' · checking':''}</span></div>`;
      const chips=form.querySelector('[data-hw-recipient-chips]');
      const focused=document.activeElement?.dataset?.hwRemoveRecipient;
      chips.innerHTML=selected.length?selected.map(st=>`<button type="button" class="hw-recipient-chip${targetedMastery?.has(st.id)?' hw-chip-mastered':''}" data-hw-remove-recipient="${h(st.id)}" title="${h(st.name)}${targetedMastery?.has(st.id)?' · recorded mastery; revision eligible':''}" aria-label="Remove ${h(st.name)}${targetedMastery?.has(st.id)?', revision eligible':''}">${icon('student')}<span class="hw-chip-name">${h(st.name)}</span>${targetedMastery?.has(st.id)?'<span class="hw-chip-revision" aria-hidden="true">✓</span>':''}<span class="hw-chip-remove" aria-hidden="true">×</span></button>`).join(''):'<span class="hw-target-muted">No recipients selected. Use Edit selection.</span>';
      if(focused) (Array.from(chips.querySelectorAll('button')).find(b=>b.dataset.hwRemoveRecipient===focused)||chips.querySelector('button')||chooseButton).focus();
      syncTargetGrid();
    };
    const saveSelections=()=>{for(const section of recipientList.querySelectorAll('[data-hw-class-roster]'))selection.set(section.dataset.hwClassRoster,new Set([...section.querySelectorAll('input[name="student"]:checked')].map(x=>x.value)));};
    const updateStudentSummary=()=>{
      const classes=chosen(), counts=classes.map(c=>({name:c.name,count:[...(selection.get(c.id)??[])].filter(id=>rosters.get(c.id)?.some(s=>s.id===id)).length}));
      const total=counts.reduce((n,c)=>n+c.count,0);
      const label=total+' student'+(total===1?'':'s')+' selected';
      form.querySelector('[data-hw-student-count]').textContent=label;
      picker.querySelector('[data-hw-picker-count]').textContent=label;
      form.querySelector('[data-hw-student-summary]').textContent=counts.length?counts.map(c=>c.name+': '+c.count+' selected').join(' · '):'Choose a class first.';
      if(targeted)renderTargetedRecipients();
      chooseButton.textContent=total?'Edit selection':'Choose students';
      chooseButton.disabled=!rosterReady||!classes.length;
      for(const section of recipientList.querySelectorAll('[data-hw-class-roster]')){
        const count=section.querySelectorAll('input[name="student"]:checked').length;
        section.querySelector('[data-hw-roster-count]').textContent=count+' selected';
      }
    };
    const filterStudents=()=>{
      const q=search.value.trim().toLocaleLowerCase();
      for(const section of recipientList.querySelectorAll('[data-hw-class-roster]')){
        let visible=0;
        for(const label of section.querySelectorAll('label.hw-check')){label.hidden=!!q&&!label.textContent.toLocaleLowerCase().includes(q);if(!label.hidden)visible++;}
        section.querySelector('[data-hw-no-match]').hidden=visible>0;
        if(q&&visible) section.open=true;
      }
    };
    chooseButton.onclick=()=>{if(!rosterReady)return;search.value='';filterStudents();picker.showModal();search.focus();};
    const closePicker=()=>{saveSelections();updateStudentSummary();void updateMasteredWarning();picker.close();};
    picker.querySelector('[data-hw-close-picker]').onclick=closePicker;
    picker.querySelector('[data-hw-done-picker]').onclick=closePicker;
    picker.addEventListener('close',()=>{saveSelections();updateStudentSummary();if(!chooseButton.disabled&&!recipientSummary.hidden)chooseButton.focus();});
    search.oninput=filterStudents;
    recipientList.addEventListener('change',()=>{saveSelections();updateStudentSummary();void updateMasteredWarning();});
    recipientList.addEventListener('click',event=>{
      const action=event.target.closest('[data-hw-roster-action]');if(!action)return;
      const section=action.closest('[data-hw-class-roster]');
      for(const input of section.querySelectorAll('input[name="student"]'))input.checked=action.dataset.hwRosterAction==='all';
      saveSelections();updateStudentSummary();void updateMasteredWarning();
    });
    const writingSelected=()=>!!form.elements.module && form.elements.module.value!=='vocabulary';
    const syncModule=()=>{
      const writing=writingSelected();
      form.classList.toggle('hw-composer--writing',writing);
      form.querySelector('#hw-practice').innerHTML=icon('calendar')+' '+(writing?'Question and deadline':'Practice and deadline');
      for(const field of form.querySelectorAll('[data-hw-vocab-field]')){field.hidden=writing;field.style.display=writing?'none':'';field.querySelector('input,select').disabled=writing;}
      const task=form.elements.writingTask;if(task){task.closest('label').hidden=!writing;task.closest('label').style.display=writing?'':'none';task.disabled=!writing;task.required=writing;}
    };
    const updatePathways = () => {
      const unit = catalogue.find(unit => unit.unit_number === Number(form.elements.unit.value));
      form.elements.pathway.innerHTML = VOCABULARY_PATHWAYS.filter(path => unit?.pathways.includes(path.id))
        .map(path => option(path.id,path.label)).join('');
    };

    let warningRequest = 0;
    const updateMasteredWarning = async () => {
      const token = ++warningRequest;
      const notice = form.querySelector('[data-hw-mastered-warning]');
      const selectedClasses = chosen();
      const unit = Number(form.elements.unit.value);
      const pathway = form.elements.pathway.value;
      if (writingSelected() || !selectedClasses.length || !pathway || !rosterReady) { notice.hidden = true; notice.replaceChildren(); return; }
      if(targeted){
        notice.hidden=false;
        if(!targetedMastery&&!targetedMasteryPending&&!targetedMasteryAttempted){
          targetedMasteryPending=true;targetedMasteryAttempted=true;renderTargetedRecipients();
          try{
            const response=await client.rpc('homework_mastered_students',{p_class:targeted.classId,p_unit:unit,p_pathway:pathway,p_students:(rosters.get(targeted.classId)??[]).map(s=>s.id)});
            if(response.error||!Array.isArray(response.data))throw Error('Mastery review unavailable');
            targetedMastery=new Map(response.data.map(row=>[row.student_id,row.mastered_at]));
          }catch{notice.textContent='Recorded mastery is unavailable. Current recommendations are unchanged.';return;}
          finally{targetedMasteryPending=false;if(form.isConnected)renderTargetedRecipients();}
        }
        if(!targetedMastery||!form.isConnected)return;
        const selected=(rosters.get(targeted.classId)??[]).filter(st=>selection.get(targeted.classId)?.has(st.id));
        const mastered=selected.filter(st=>targetedMastery.has(st.id));
        notice.innerHTML=`<details><summary>Recorded mastery & revision · ${mastered.length} eligible</summary><p>Pathway mastery is recorded attainment; the intervention recommendation is based on first responses without presented support in the selected reporting period. These measures can overlap. Revision eligibility does not establish current retention.</p>${mastered.length?'<ul>'+mastered.map(st=>'<li>'+h(st.name)+' — '+h(targetedMastery.get(st.id)?dateLabel(targetedMastery.get(st.id)):'date unavailable')+'</li>').join('')+'</ul><button type="button" class="button" data-hw-exclude-mastered>Exclude revision-eligible students</button>':''}</details>`;
        notice.querySelector('[data-hw-exclude-mastered]')?.addEventListener('click',()=>{for(const input of recipientList.querySelectorAll('input[name="student"]'))if(targetedMastery.has(input.value))input.checked=false;saveSelections();updateStudentSummary();void updateMasteredWarning();});
        return;
      }
      notice.hidden = false;
      notice.textContent = 'Checking who has already mastered this pathway…';
      try {
        const groups = await Promise.all(selectedClasses.map(async cls => {
          const students = (rosters.get(cls.id) ?? []).filter(s => form.elements.scope.value !== 'selected' || selection.get(cls.id)?.has(s.id));
          if (!students.length) return {cls, students, mastered:[]};
          const response = await client.rpc('homework_mastered_students', {
            p_class:cls.id, p_unit:unit, p_pathway:pathway, p_students:students.map(s=>s.id)
          });
          if (response.error || !Array.isArray(response.data)) throw new Error('Mastery review unavailable');
          const dates = new Map(response.data.map(row=>[row.student_id,row.mastered_at]));
          return {cls, students, mastered:students.filter(s=>dates.has(s.id)).map(s=>{
            const date=dates.get(s.id), time=date?Date.parse(date):NaN;
            return {...s, recency:!Number.isFinite(time)||time>Date.now()?'unknown':Date.now()-time<=14*86400000?'recent':'older'};
          })};
        }));
        if (token !== warningRequest) return;
        const total = groups.reduce((sum,g)=>sum+g.mastered.length,0);
        const selected = groups.reduce((sum,g)=>sum+g.students.length,0);
        if (!total) { notice.textContent = 'No selected students have already mastered this pathway. Students who reach mastery during homework can switch to revision.'; return; }
        const recent=groups.reduce((n,g)=>n+g.mastered.filter(s=>s.recency==='recent').length,0);
        const older=groups.reduce((n,g)=>n+g.mastered.filter(s=>s.recency==='older').length,0);
        const recencyLabel=s=>s.recency==='recent'?'Recently mastered — consider excluding':s.recency==='older'?'Mastered over 14 days ago — consider revision':'Mastery date unavailable — review individually';
        notice.innerHTML = `<strong>${total} ${total===1?'student has':'students have'} already mastered this pathway.</strong><p>${selected-total} need further practice · ${total} eligible for revision</p><p>${recent} recently mastered (within 14 days) · ${older} older mastery · ${total-recent-older} unknown date</p><details><summary>Review individual students</summary>${groups.filter(g=>g.mastered.length).map(g=>`<p><strong>${h(g.cls.name)}</strong></p><ul>${g.mastered.map(s=>`<li>${h(s.name)} — ${recencyLabel(s)}</li>`).join('')}</ul>`).join('')}</details><div class="hw-actions"><button type="button" class="button button--primary" data-hw-exclude-mastered>Exclude mastered students (${total})</button>${recent&&recent<total?`<button type="button" class="button" data-hw-exclude-recent>Exclude recently mastered (${recent})</button>`:''}<button type="button" class="button" data-hw-include-mastered>Keep everyone for revision</button></div>`;
        notice.querySelector('[data-hw-include-mastered]').onclick=()=>{notice.querySelector('.hw-actions').replaceChildren(document.createTextNode('Mastered students retained for revision.'));};
        const exclude=(recentOnly)=>{
          if(token!==warningRequest)return;
          if(selected===(recentOnly?recent:total)){notice.querySelector('.hw-actions').append(document.createTextNode(' All selected students are mastered. Choose another pathway or retain them for revision.'));return;}
          for(const g of groups){
            const mastered=new Set(g.mastered.filter(s=>!recentOnly||s.recency==='recent').map(s=>s.id));
            const remaining=g.students.filter(s=>!mastered.has(s.id)).map(s=>s.id);
            selection.set(g.cls.id,new Set(remaining));
            if(!remaining.length)inputs.find(i=>i.value===g.cls.id).checked=false;
          }
          form.querySelector('input[name="scope"][value="selected"]').checked=true;
          for(const section of recipientList.querySelectorAll('[data-hw-class-roster]'))for(const input of section.querySelectorAll('input[name="student"]'))input.checked=selection.get(section.dataset.hwClassRoster)?.has(input.value)??false;
          void updateRoster();
        };
        notice.querySelector('[data-hw-exclude-mastered]').onclick=()=>exclude(false);
        const recentButton=notice.querySelector('[data-hw-exclude-recent]');
        if(recentButton)recentButton.onclick=()=>exclude(true);
      } catch {
        if (token === warningRequest) notice.textContent = 'Mastery review is temporarily unavailable. Mastered students can still complete revision missions.';
      }
    };

    const updateRoster = async () => {
      const token=++generation, selected=chosen();
      saveSelections();
      form.querySelector('[data-hw-class-count]').textContent=selected.length+(selected.length===1?' class selected':' classes selected');
      form.querySelector('[data-hw-footer-count]').textContent=selected.length+(selected.length===1?' class selected':' classes selected');
      form.querySelector('[data-hw-class-summary]').textContent=selected.map(c=>c.name).join(' · ')||'Select at least one class.';
      grouped.forEach(([,members],i)=>{const control=form.querySelector('[data-hw-grade="'+i+'"]');const n=members.filter(c=>selected.some(x=>x.id===c.id)).length;control.checked=n===members.length;control.indeterminate=n>0&&n<members.length;});
      rosterReady=false;
      void updateMasteredWarning();
      recipientSummary.hidden=form.elements.scope.value!=='selected';
      chooseButton.disabled=true;
      recipientList.textContent=selected.length?'Loading students…':'Choose a class first.';
      updateStudentSummary();
      if(!selected.length)return;
      try{
        const result=await Promise.all(selected.map(async c=>[c.id,rosters.has(c.id)?rosters.get(c.id):await roster(c.id)]));
        if(token!==generation)return;
        for(const [id,students] of result)rosters.set(id,students);
        recipientList.innerHTML=selected.map((c,i)=>`<details data-hw-class-roster="${h(c.id)}"${i===0?' open':''}><summary><svg class="hw-picker-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg><strong>${h(c.name)}</strong><span data-hw-roster-count>0 selected</span></summary><div class="hw-roster-actions"><button type="button" class="button" data-hw-roster-action="all">Select all in this class</button><button type="button" class="button" data-hw-roster-action="clear">Clear this class</button></div><div class="hw-student-grid">${studentOptions(rosters.get(c.id))}</div><p data-hw-no-match hidden>No matching eligible students.</p></details>`).join('');
        for(const section of recipientList.querySelectorAll('[data-hw-class-roster]'))for(const input of section.querySelectorAll('input'))input.checked=selection.get(section.dataset.hwClassRoster)?.has(input.value)??false;
        rosterReady=true;
        saveSelections();updateStudentSummary();filterStudents();void updateMasteredWarning();
      }catch(error){if(token===generation)recipientList.textContent=error.message;}
    };
    if(form.elements.module)form.elements.module.onchange=()=>{syncModule();void updateMasteredWarning();};
    form.elements.unit.onchange=()=>{updatePathways();void updateMasteredWarning();};
    form.elements.pathway.onchange=()=>void updateMasteredWarning();
    form.querySelector('[data-hw-select-all]').onclick=()=>{inputs.forEach(x=>x.checked=true);updateRoster();};
    form.querySelector('[data-hw-clear-all]').onclick=()=>{inputs.forEach(x=>x.checked=false);updateRoster();};
    form.addEventListener('change',event=>{
      if(event.target.name==='class')updateRoster();
      if(event.target.hasAttribute('data-hw-grade')){const members=grouped[Number(event.target.dataset.hwGrade)][1];inputs.filter(x=>members.some(c=>c.id===x.value)).forEach(x=>x.checked=event.target.checked);updateRoster();}
      if(event.target.name==='scope'){recipientSummary.hidden=form.elements.scope.value!=='selected';updateStudentSummary();void updateMasteredWarning();}
    });
    if (source) {
      form.elements.title.value = source.title;
      form.elements.instructions.value = source.instructions ?? '';
      if(isWritingHomework(source)){form.elements.module.value=source.writing_app;form.elements.writingTask.value=source.writing_task;}
      else{form.elements.target.value = source.mission_target;form.elements.unit.value = String(source.unit_number);}
    }
    updatePathways();
    syncModule();
    if (source) {
      if(!isWritingHomework(source))form.elements.pathway.value = source.pathway_id;
      form.elements.due.value = '';
      content.querySelector('.hw-hero-copy p').textContent = 'Copied assignment. Choose a class, recipients and a new deadline before publishing.';
      content.querySelector('[data-hw-list]').onclick = event => confirmDiscard(event.currentTarget);
    }
    if(targeted){
      form.elements.title.value=targeted.title;
      form.elements.instructions.value=targeted.instructions;
      form.elements.unit.value=String(targeted.unitNumber);
      updatePathways();
      form.elements.pathway.value=targeted.pathwayId;
      form.elements.target.value=String(targeted.missionTarget);
      form.classList.add('hw-targeted-composer');
      const groupLabel={foundation:'Foundation · further practice',consolidation:'Consolidation · reinforcement',extension:'Extension · advanced practice'}[targeted.recommendationGroup]??'Evidence-backed follow-up';
      const header=content.querySelector('.hw-hero--create');
      header.classList.add('hw-targeted-header');
      header.querySelector('.hw-hero-copy').innerHTML=`<h1 tabindex="-1">${icon('clipboard')} <span data-hw-stage-title>Prepare targeted homework</span></h1><p><strong>${h(classes.find(c=>c.id===targeted.classId)?.name??'Class')}</strong> · Unit ${targeted.unitNumber} · ${h(form.elements.pathway.selectedOptions[0]?.textContent??targeted.pathwayId)}</p><span class="hw-target-reason" data-group="${h(targeted.recommendationGroup??'')}">${h(groupLabel)} · first responses without presented support</span>`;
      header.querySelector('[data-hw-list]').textContent='← Learning priorities';
      header.querySelector('h1').focus();
      const audience=form.querySelector('[aria-labelledby="hw-audience"]');
      const recipient=audience.querySelector('.hw-recipients');
      audience.querySelector('.hw-class-picker').hidden=true;
      recipient.querySelector('.hw-recipient-options').hidden=true;
      audience.querySelector('[id="hw-audience"]').innerHTML=`${icon('people')} <span>Recipients (<span data-hw-recipient-heading-count>0</span>)</span>`;
      form.insertAdjacentHTML('afterbegin',targetedSummary({recommended:targeted.studentIds.length,rounds:targeted.missionTarget,hasTargets:targeted.targets.length>0}));
      form.elements.target.addEventListener('input',syncTargetGrid);
      recipient.querySelector('legend').textContent='Selected students';
      recipientSummary.querySelector('[data-hw-student-summary]').hidden=true;
      recipientSummary.insertAdjacentHTML('beforeend','<div class="hw-recipient-metrics" data-hw-recipient-metrics></div><div class="hw-recipient-chips" data-hw-recipient-chips aria-label="Selected recipients"></div>');
      const notice=form.querySelector('[data-hw-mastered-warning]');
      recipient.append(notice);
      recipient.addEventListener('click',event=>{
        const chip=event.target.closest('[data-hw-remove-recipient]');if(!chip)return;
        for(const input of recipientList.querySelectorAll('input[name="student"]'))if(input.value===chip.dataset.hwRemoveRecipient)input.checked=false;
        saveSelections();updateStudentSummary();void updateMasteredWarning();
      });
      const targets=document.createElement('fieldset');targets.className='hw-form-panel hw-target-grid-panel';
      targets.innerHTML='<legend>'+icon('book')+' Vocabulary targets</legend><div class="hw-target-toolbar"><strong data-hw-target-count role="status"></strong><div><button type="button" class="button" data-hw-target-all>Select all</button> <button type="button" class="button" data-hw-target-clear>Clear selection</button></div></div><div class="hw-target-grid">'+targeted.targets.map(t=>'<label class="hw-check"><input type="checkbox" name="vocabularyTarget" value="'+h(t.occurrenceId)+'" checked><span>'+h(t.term)+'</span></label>').join('')+'</div><p class="hw-target-muted" data-hw-target-notice role="status"></p>';
      if(!targeted.targets.length){targets.querySelector('.hw-target-toolbar div').hidden=true;targets.querySelector('[data-hw-target-notice]').textContent='No individual target met the evidence rule; practise the pathway.';}
      form.querySelector('.hw-t-summary').after(audience);
      audience.after(targets);
      targets.after(form.querySelector('.hw-practice'));
      form.querySelector('.hw-practice').after(form.querySelector('[aria-labelledby="hw-assignment-details"]'));
      targets.addEventListener('change',syncTargetGrid);
      targets.querySelector('[data-hw-target-all]').onclick=()=>{for(const input of targets.querySelectorAll('input:not(:disabled)'))input.checked=true;syncTargetGrid();};
      targets.querySelector('[data-hw-target-clear]').onclick=()=>{for(const input of targets.querySelectorAll('input'))input.checked=false;syncTargetGrid();};
      form.elements.target.closest('label').firstChild.textContent=targeted.targets.length?'Targeted rounds':'Practice missions';
      for(const name of ['module','unit','pathway'])if(form.elements[name])form.elements[name].closest('label').hidden=true;
      const details=form.querySelector('[aria-labelledby="hw-assignment-details"]');
      const optional=document.createElement('details');optional.className='hw-target-instructions';optional.innerHTML='<summary>Instructions (optional)</summary>';
      const instructionLabel=form.elements.instructions.closest('label');instructionLabel.firstChild.textContent='';optional.append(instructionLabel);details.append(optional);
      form.elements.instructions.rows=3;
      form.elements.due.value='';
      const footer=form.querySelector('.hw-form-footer');
      footer.querySelector('button').innerHTML=icon('preview')+' Preview assignment';
      footer.querySelector('button').insertAdjacentHTML('beforebegin','<button type="button" class="button" data-hw-target-cancel>Cancel</button>');
      footer.querySelector('[data-hw-target-cancel]').onclick=event=>confirmDiscard(event.currentTarget);
      content.querySelector('[data-hw-list]').onclick=event=>confirmDiscard(event.currentTarget);
      const picked=inputs.find(i=>i.value===targeted.classId);
      if(!picked||!form.elements.unit.value||!form.elements.pathway.value){showError(Error('This class or practice pathway is unavailable. Return to learning priorities.'));form.querySelector('button[type="submit"]').disabled=true;return;}
      picked.checked=true;
      form.querySelector('input[name="scope"][value="selected"]').checked=true;
      // Keep the report context fixed; a different class/unit/pathway needs a new review.
      inputs.forEach(input=>input.disabled=true);
      for(const el of form.querySelectorAll('[data-hw-grade],[data-hw-select-all],[data-hw-clear-all],input[name="scope"]'))el.disabled=true;
      for(const name of ['module','unit','pathway'])if(form.elements[name])form.elements[name].disabled=true;
      const submitButton=form.querySelector('button[type="submit"]');submitButton.disabled=true;
      void roster(targeted.classId).then(students=>{
        if(!form.isConnected)return;
        const ids=reconcileTargetedRecipients(targeted,classes,students);
        // Restrict the selection to these confirmed recipients, allowing exclusions.
        rosters.set(targeted.classId,students.filter(s=>ids.includes(s.id)));
        selection.set(targeted.classId,new Set(ids));
        return updateRoster().then(()=>{if(form.isConnected&&rosterReady)syncTargetGrid();});
      }).catch(error=>{if(form.isConnected)showError(error);});
    }
    submit(form, data => {
      if(!rosterReady||!chosen().length)throw new Error('Choose classes and wait for eligible recipients.');
      const batches=chosen().map(c=>{
        const students=rosters.get(c.id);
        const selected=(targeted||data.get('scope')==='selected')?students.filter(x=>selection.get(c.id)?.has(x.id)).map(x=>x.id):null;
        const names=students.filter(x=>!selected||selected.includes(x.id)).map(x=>x.name);
        if(!names.length)throw new Error('Choose eligible recipients for '+c.name+'.');
        return {c,selected,names,requestId:crypto.randomUUID()};
      });
      const selectedTargets=targeted?targeted.targets.filter(t=>data.getAll('vocabularyTarget').includes(t.occurrenceId)):[];
      if(targeted?.targets.length&&!selectedTargets.length)throw new Error('Choose at least one vocabulary target.');
      if(targeted)validateTargetedSelection(targeted,batches.flatMap(b=>b.selected??[]),selectedTargets);
      const writing=writingSelected();
      if(writing&&!writingEnabled)throw new Error('Writing homework is not available.');
      const taskArgs=writing?writingTaskArgs(data.get('module'),data.get('writingTask')):{p_unit:targeted?targeted.unitNumber:Number(data.get('unit')),p_pathway:targeted?targeted.pathwayId:data.get('pathway'),p_target:Number(data.get('target'))};
      const args={p_title:data.get('title').trim(),p_instructions:data.get('instructions'),...taskArgs,p_due:utcInput(data.get('due'))};
      if (!args.p_title || Date.parse(args.p_due) <= Date.now()) throw new Error('Enter a title and a future deadline.');
      const total=batches.reduce((n,b)=>n+b.names.length,0);
      if(writing)installExamTaskStyles(content.ownerDocument);
      form.hidden = true;
      preview.hidden = false;
      preview.innerHTML = targeted ? `<section class="hw-targeted-preview" aria-label="Homework preview">
        <div class="hw-t-review">${icon('clipboard')} <strong>Review your assignment</strong><span>Not published yet. Check the details, then publish when ready.</span></div>
        ${targetedSummary({recipients:total,words:selectedTargets.length,rounds:args.p_target,hasTargets:selectedTargets.length>0})}
        <div class="hw-t-preview-grid">
          <section class="hw-t-preview-recipients hw-t-surface"><h2>${icon('people')} Recipients (${total})</h2><ul class="hw-recipient-chips hw-t-readonly-list" aria-label="Assignment recipients">${batches.flatMap(b=>b.names).map(name=>`<li class="hw-recipient-chip hw-t-readonly-chip">${icon('student')}<span class="hw-chip-name">${h(name)}</span></li>`).join('')}</ul></section>
          <section class="hw-t-preview-words hw-t-surface"><h2>${icon('book')} Vocabulary targets (${selectedTargets.length})</h2>
            ${selectedTargets.length?`<p class="hw-target-muted">Each round practises only these targets.</p><ul class="hw-target-grid hw-t-readonly-list" aria-label="Exact vocabulary targets">${selectedTargets.map(t=>`<li class="hw-t-readonly-word"><span class="hw-t-checkmark">${icon('check')}</span>${h(t.term)}</li>`).join('')}</ul>`:'<p>No individual target met the evidence rule. This assignment is unit/pathway practice.</p>'}</section>
          <section class="hw-t-preview-details hw-t-surface"><h2>${icon('list')} Assignment details</h2><dl>
            <dt>Title</dt><dd><h3>${h(args.p_title)}</h3></dd>
            <dt>Assigned practice</dt><dd>${h(requirements({unit_number:args.p_unit,pathway_id:args.p_pathway,mission_target:args.p_target,target_count:selectedTargets.length}))}</dd>
            <dt>Deadline (China time)</dt><dd><span class="hw-t-deadline">${icon('calendar')} ${h(dateLabel(args.p_due))}</span></dd>
            <dt>Instructions</dt><dd class="hw-instructions">${h(args.p_instructions || 'No additional instructions.')}</dd></dl>
            <p class="hw-target-muted">Publishing does not establish independent improvement.</p></section>
        </div>
        <p data-hw-publish-status role="status" hidden></p>
        <div class="hw-actions hw-preview-footer hw-t-preview-actions"><span>${total} students · ${selectedTargets.length?selectedTargets.length+' vocabulary targets':'pathway practice'}</span><button type="button" class="button hw-discard" data-hw-discard>Discard</button><button type="button" class="button" data-hw-edit>Edit</button><form><button type="submit" class="button button--primary">${icon('send')} Publish targeted homework</button></form></div></section>` : `<section class="hw-card hw-preview" aria-label="Homework preview">
        <header class="hw-preview-header"><div><p class="hw-kicker">${icon('preview')} ${targeted?'Targeted intervention':'Ready to publish'}</p><h3 tabindex="-1">${h(args.p_title)}</h3><p>${targeted?'Confirm the recipients, vocabulary and practice. Publishing does not establish independent improvement.':'Review the assignment before sending it to students.'}</p></div>${artwork('details')}</header>
        <div class="hw-preview-facts">
          <div><span>${icon('book')} Assigned practice</span><strong>${h(requirements(writing?{module:'writing',writing_app:args.p_app}:{ unit_number: args.p_unit, pathway_id: args.p_pathway, mission_target: args.p_target,target_count:selectedTargets.length }))}</strong></div>
          <div><span>${icon('calendar')} Deadline</span><strong>Due ${h(dateLabel(args.p_due))} (China time)</strong></div>
        </div>
        ${selectedTargets.length?`<section class="hw-preview-instructions"><h4>Exact vocabulary targets (${selectedTargets.length})</h4><p>Each round practises only these targets.</p><ul>${selectedTargets.map(t=>`<li>${h(t.term)}</li>`).join('')}</ul></section>`:targeted?'<p>No individual target met the evidence rule. This assignment is unit/pathway practice.</p>':''}
        ${writing?`<section class="hw-preview-instructions"><h4>Writing task</h4>${renderExamTask(args.p_task,args.p_app)}</section>`:''}
        <section class="hw-preview-instructions"><h4>${icon('list')} Student instructions</h4><p class="hw-instructions">${h(args.p_instructions || 'No additional instructions.')}</p></section>
        ${batches.length>1?`<p>${batches.length} classes · ${total} recipients · Separate class assignments</p>`:''}
        ${batches.map(({c,names})=>`<details class="hw-preview-roster"><summary>${icon('people')} <strong>${names.length} recipients · ${h(c.name)}</strong><span>View students</span></summary><ul>${names.map(name=>`<li>${h(name)}</li>`).join('')}</ul></details>`).join('')}
        <p data-hw-publish-status role="status" hidden></p>
        <div class="hw-actions hw-preview-footer"><button type="button" class="button hw-discard" data-hw-discard>Discard</button><button type="button" class="button" data-hw-edit>Edit</button>
        <form><button type="submit" class="button button--primary">${targeted?'Publish targeted homework':batches.length===1?'Publish homework':'Publish to '+batches.length+' classes'}</button></form></div></section>`;
      const stageTitle=content.querySelector('[data-hw-stage-title]');
      if(targeted){
        stageTitle.textContent='Final homework preview';
        content.querySelector('[data-hw-list]').textContent='← Edit homework';
        content.querySelector('.hw-targeted-header h1').focus();
      }else preview.querySelector('h3').focus();
      preview.querySelector('[data-hw-edit]').onclick = () => {
        form.hidden = false; preview.hidden = true; content.querySelector('[data-hw-list]').onclick = discardDraft;
        if(targeted){stageTitle.textContent='Prepare targeted homework';back.textContent='← Learning priorities';content.querySelector('.hw-targeted-header h1').focus();}
        else form.elements.title.focus();
      };
      const discard = preview.querySelector('[data-hw-discard]');
      const edit = preview.querySelector('[data-hw-edit]');
      const back = content.querySelector('[data-hw-list]');
      const discardDraft = event => confirmDiscard(event.currentTarget);
      discard.onclick = discardDraft;
      back.onclick = targeted?()=>edit.click():discardDraft;
      const published=new Map(),status=preview.querySelector('[data-hw-publish-status]');
      submit(preview.querySelector('form'),async()=>{
        discard.disabled=edit.disabled=back.disabled=true;
        status.hidden=false;
        try{
          if(writing&&!await writingHomeworkAvailable(client,writingPolicy))throw new Error('Writing homework is not available.');
          for(const batch of batches){
            if(published.has(batch.c.id))continue;
            status.textContent='Publishing '+batch.c.name+'… ('+published.size+' of '+batches.length+' confirmed)';
            const targeting=targeted?{p_source:targeted.source,p_start:targeted.evidence.start,p_end:targeted.evidence.end,p_as_of:targeted.evidence.asOf,p_assigned_only:targeted.scope!=='all',p_occurrences:selectedTargets.map(t=>t.occurrenceId)}:{};
            const id=await homeworkRpc(client,targeted?'homework_publish_intervention':writing?'homework_publish_writing':'homework_publish',{...args,p_request:batch.requestId,p_class:batch.c.id,p_students:batch.selected,...targeting});
            if(!id)throw new Error('Assignment confirmation unavailable.');
            published.set(batch.c.id,id);
          }
          if(batches.length===1)await detail(published.values().next().value);
          else {await overview();const notice=document.createElement('p');notice.className='hw-message';notice.setAttribute('role','status');notice.textContent='Homework published to '+batches.length+' classes.';content.prepend(notice);}
        }catch(error){
          status.textContent=published.size+' of '+batches.length+' classes confirmed. Retry to finish without duplicating confirmed assignments.';
          preview.querySelector('button[type="submit"]').textContent='Retry publishing';
          throw error;
        }
      });
    });
  };
  const deleteAssignment = (assignment, trigger) => {
    if (isCurrent(assignment)||isWritingHomework(assignment)) return;
    confirmHomework({
      title:'Permanently delete assignment?', description:'Homework completion history for this assignment will be removed. This cannot be undone.',
      glyph:'trash', assignment, reassurance:'Vocabulary progress, XP and merits will not change.',
      confirmLabel:'Delete assignment', danger:true, trigger,
      onConfirm:()=>homeworkRpc(client,'homework_delete',{p_id:assignment.id}), onSuccess:overview
    });
  };
  // Shared editor for cards and detail; only existing editable fields are submitted.
  const editAssignment = (assignment, refresh, trigger) => {
    if (!isCurrent(assignment)) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'hw-edit-dialog';
    dialog.setAttribute('aria-labelledby','hw-edit-title');
    dialog.innerHTML = `<header class="hw-edit-header"><div><h2 id="hw-edit-title">${icon('pencil')} Edit assignment</h2><p>${h(assignment.class_name)}</p></div><button type="button" class="button hw-edit-close" aria-label="Close editor">${icon('close')}</button></header>
      <form class="hw-form" data-hw-edit>
        <div class="hw-edit-body"><section class="hw-edit-task"><span>ASSIGNED TASK</span><strong>${h(requirements(assignment))}</strong><small>Existing task and student progress remain unchanged.</small><p data-hw-edit-mastered-warning role="status" hidden></p></section>
        <label>Title<input name="title" required maxlength="120" value="${h(assignment.title)}"></label>
        <label>Instructions<textarea name="instructions" maxlength="4000" rows="4">${h(assignment.instructions??'')}</textarea></label>
        <label>Deadline (China time)<input name="due" type="datetime-local" min="${localInput(assignment.due_at)}" value="${localInput(assignment.due_at)}" required></label>
        <p class="hw-edit-error" role="alert" hidden></p></div>
        <footer class="hw-edit-footer"><button type="button" class="button" data-hw-editor-cancel>Cancel</button><button type="submit" class="button button--primary">Save changes</button></footer>
      </form>`;
    content.append(dialog);
    const form=dialog.querySelector('form'), save=form.querySelector('[type="submit"]'), error=dialog.querySelector('[role="alert"]');
    let saving=false;
    const editWarning=dialog.querySelector('[data-hw-edit-mastered-warning]');
    if(!isWritingHomework(assignment))void (async()=>{
      const details=(await homeworkRpc(client,'homework_read',{p_assignment:assignment.id}))[0];
      const recipients=details?.students?.filter(student=>eligibleRecipient(assignment,student)).map(student=>student.student_id) ?? [];
      if (!recipients.length || !dialog.isConnected) return;
      const response=await client.rpc('homework_mastered_count',{
        p_class:assignment.class_id,p_unit:assignment.unit_number,
        p_pathway:assignment.pathway_id,p_students:recipients
      });
      if (response.error || !Number.isInteger(response.data) || !dialog.isConnected) return;
      const count=response.data;
      editWarning.hidden=false;
      editWarning.textContent=count
        ? `${count} ${count===1?'recipient has':'recipients have'} already mastered this pathway. ${count===1?'This student':'These students'} can fulfil this homework through revision missions.`
        : 'Students who have already mastered this pathway can still fulfil this homework through revision.';
    })().catch(()=>{});
    const close=()=>{if(!saving)dialog.close();};
    dialog.querySelector('.hw-edit-close').onclick=close;
    dialog.querySelector('[data-hw-editor-cancel]').onclick=close;
    dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
    dialog.addEventListener('close',()=>{dialog.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true});},{once:true});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(saving)return;
      saving=true;save.disabled=true;error.hidden=true;
      try{
        const data=new FormData(form);
        await homeworkRpc(client,'homework_manage',{p_id:assignment.id,p_action:'edit',p_title:data.get('title'),p_instructions:data.get('instructions'),p_due:data.get('due')===localInput(assignment.due_at)?null:utcInput(data.get('due'))});
        dialog.close();
        await refresh();
      }catch(e){error.textContent=e.message;error.hidden=false;}
      finally{saving=false;save.disabled=false;}
    };
    dialog.showModal();
    form.elements.title.focus();
  };
  const closingIds = new Set();
  const closeAndArchive = (assignment, trigger, refresh) => {
    if (closingIds.has(assignment.id)) return;
    confirmHomework({
      title:'Close & archive assignment?', description:'End homework participation and move this assignment to History.',
      assignment, reassurance:'All existing student results, completion records and educational impact data will be preserved.',
      confirmLabel:'Close & archive', trigger,
      onConfirm:async()=>{
        if (closingIds.has(assignment.id)) return;
        closingIds.add(assignment.id);
        try { await homeworkRpc(client,'homework_manage',{p_id:assignment.id,p_action:'archive'}); }
        finally { closingIds.delete(assignment.id); }
      },
      onSuccess:async()=>{
        await refresh();
        const notice=document.createElement('p');
        notice.className='hw-copy-feedback';
        notice.setAttribute('role','status');
        notice.textContent='Assignment closed and archived. Final results are available in History.';
        content.prepend(notice);
      }
    });
  };
  const detail = id => {
    rememberListScroll();
    return load(async () => {
    const [[assignment],intervention] = await Promise.all([
      homeworkRpc(client, 'homework_read', { p_assignment: id }),
      staff?homeworkRpc(client,'homework_intervention_read',{p_assignment:id}).catch(()=>null):Promise.resolve(null)
    ]);
    if (!assignment) throw new Error('This assignment is unavailable.');
    const writing=isWritingHomework(assignment);
    const markingRows=writing&&staff?await homeworkRpc(client,'homework_formative_writing_results',{p_assignment:id}).catch(()=>null):null;
    const marking=new Map((markingRows??[]).map(row=>[row.student_id,row]));
    const vocabularyMarks=staff&&!writing;
    const practiceData=vocabularyMarks?await homeworkRpc(client,'homework_practice_marks',{p_assignments:[id]}).catch(()=>null):null;
    const markRows=Array.isArray(practiceData)?practiceData.find(a=>a.id===id)?.students??null:null;
    const markMap=new Map((markRows??[]).map(row=>[row.student_id,row]));
    if(writing)installExamTaskStyles(content.ownerDocument);
    const totals = assignment.summary ?? {};
    const complete = completedOf(totals);
    const students = [...(assignment.students ?? [])].sort((a,b) => statusRank(a.status)-statusRank(b.status) || a.display_name.localeCompare(b.display_name));
    const practiceRows=students.map(student=>({student,eligible:eligibleRecipient(assignment,student),result:practiceResult(markMap.get(student.student_id)??{...student,evidence_status:'unavailable'},assignment.mission_target)}));
    const practiceMap=new Map(practiceRows.map(r=>[r.student.student_id,r.result]));
    const markSummary=practiceSummary(practiceRows.filter(r=>r.eligible).map(r=>r.result),assignment.mission_target*10);
    const attention = students.filter(s=>eligibleRecipient(assignment,s)&&needsAttention(s));
    const percentage = totals.assigned ? Math.round(100 * complete / totals.assigned)+'%' : '—';
    const editable = !assignment.cancelled_at && !assignment.archived_at;
    const canReview=intervention&&!intervention.reviewedAt&&(!editable||(totals.assigned>0&&complete===totals.assigned));
    const canArchive = !assignment.archived_at;
    const status = assignment.archived_at ? 'Archived' : assignment.cancelled_at ? 'Cancelled' : totals.assigned && complete === totals.assigned ? 'Completed' : Date.parse(assignment.due_at) < Date.now() ? 'Overdue' : 'Upcoming';
    content.innerHTML = `<div class="hw-page-tools"><button class="button hw-detail-back" data-hw-list>← Assignments</button><div class="hw-mark-actions">${vocabularyMarks?`<button class="button" data-hw-export-marks ${markRows?'':'disabled'}>Export marks (CSV)</button>`:''}<button class="button" data-hw-refresh>Refresh data</button></div></div>
      <section class="hw-detail-heading">
        <div class="hw-detail-copy"><h2>${icon('list')} ${h(assignment.title)}</h2><p>${h(assignment.class_name)} · ${h(requirements(assignment))}</p>${writing?renderExamTask(assignment.writing_task,assignment.writing_app):""}
        <p>${icon('calendar')} Due ${h(dateLabel(assignment.due_at))} (China time) · <strong>${percentage} complete</strong></p>${assignment.archived_at ? `<p>${icon('archive')} Closed ${h(dateLabel(assignment.archived_at))} (China time)</p>` : ''}</div>
        <div class="hw-detail-tools"><span class="hw-status" data-state="${status.toLowerCase()}">${status}</span>
          <button type="button" class="button hw-more" data-hw-manage aria-expanded="false" aria-controls="hw-manage-actions" aria-label="Assignment actions">⋯</button>
      <div id="hw-manage-actions" class="hw-manage-actions hw-card-menu-panel" hidden>
      ${editable ? `<button type="button" class="hw-action-item" data-hw-open-edit>${icon('pencil')} Edit assignment</button>` : ''}
      ${!intervention?'<button type="button" class="hw-action-item" data-hw-duplicate>'+icon('copy')+' Duplicate assignment</button>':''}
      ${!intervention&&!isCurrent(assignment)&&!isWritingHomework(assignment) ? '<button type="button" class="hw-action-item hw-action-danger" data-hw-delete>Delete assignment</button>' : ''}
      ${!intervention && editable && Date.parse(assignment.due_at) > Date.now() ? '<details class="hw-manage-panel" data-hw-add><summary>Add students</summary><form><div data-hw-eligible></div><button type="submit" class="button">Add selected students</button></form></details>' : ''}
      ${editable ? '<button type="button" class="hw-action-item" data-hw-cancel>Cancel assignment</button>' : ''}
      ${canArchive ? `<button type="button" class="hw-action-item" data-hw-detail-archive>${icon('archive')} Close &amp; archive assignment</button>` : ''}</div></div>
      </section>
      ${intervention?'<section class="hw-card" aria-label="Targeted intervention"><h3>Targeted intervention</h3><p>Practice evidence reference: '+h(dateLabel(intervention.context.evidenceStart))+' – '+h(dateLabel(intervention.context.evidenceEnd))+' (end exclusive). '+h(intervention.context.targetScope==='exact-targets'?assignment.target_count+' exact vocabulary targets per practice round.':'Unit/pathway practice.')+'</p><p><strong>'+h(intervention.reviewedAt?'Reviewed':assignment.cancelled_at?'Cancelled':assignment.archived_at?'Archived':complete===0?(totals.in_progress?'In progress':'Assigned'):complete===(totals.assigned??0)?'Practice completed':'In progress')+'</strong> · '+complete+' / '+(totals.assigned??0)+' completed</p><p><strong>Independent follow-up:</strong> '+h(intervention.reviewedAt?'Insufficient independent follow-up evidence':complete?'Pending comparable independent check':'Not yet evaluated')+'. Completion is not evidence of improvement.</p>'+(canReview?'<button type="button" class="button" data-hw-review>Mark practice reviewed</button>':'')+'</section>':''}
      <section class="hw-detail-summary${vocabularyMarks?' hw-mark-summary':''}" aria-label="Assignment completion">
        ${metric('Assigned', totals.assigned ?? 0,'',h(populationNote(totals)))}
        ${metric('Completed', complete, 'good', `${percentage} of recipients`)}
        ${vocabularyMarks?metric('Class average',markSummary.average===null?'—':`${markSummary.averageLabel}/${assignment.mission_target*10}`,'',markSummary.percentage===null?'Verified final marks only':`${markSummary.percentage}% · final marks only`)+metric('Verified marks',markRows?markSummary.verified:'—','good')+metric('Not final',markRows?markSummary.unverified:'—','attention','Incomplete or insufficient evidence'):metric('Outstanding', Math.max(0,(totals.assigned ?? 0)-complete), 'attention')+metric('Overdue', totals.overdue ?? 0, 'danger')}
      </section>
      <section class="hw-completion-panel" aria-label="Class completion"><div class="hw-completion-title"><h3>Class completion</h3><strong>${percentage}</strong></div>
        <progress class="hw-assignment-progress" value="${complete}" max="${Math.max(1,totals.assigned ?? 0)}" aria-label="Class completion"></progress>
        ${statusBreakdown(totals)}</section>
      <section class="hw-attention-panel" aria-labelledby="hw-attention-heading"><div class="hw-page-tools"><div><h3 id="hw-attention-heading">${attention.length ? 'Needs attention' : 'No students needing attention'}</h3><p>${attention.length ? (assignment.archived_at || assignment.cancelled_at ? 'Incomplete work at closure or last recorded status.' : 'Students who have not completed this assignment.') : 'No outstanding student status to follow up.'}</p></div>
        ${attention.length ? '<button class="button" data-hw-copy>Copy names</button>' : ''}</div>
        ${attention.length ? `<div class="hw-attention-names">${attention.slice(0,8).map(s=>`<span data-state="${h(s.status)}">${h(s.display_name)} <small>${h(labels[s.status])}</small></span>`).join('')}${attention.length>8 ? `<button class="button" data-hw-show-attention>View all ${attention.length}</button>` : ''}</div>` : ''}<p class="hw-copy-feedback" role="status" data-hw-copy-feedback hidden></p></section>
      ${vocabularyMarks?`<section class="hw-card hw-practice-combine"><div class="hw-page-tools"><div><h3>Combine assignment marks</h3><p>Combine this assignment with one other vocabulary assignment from ${h(assignment.class_name)}.</p></div><button type="button" class="button" data-hw-combine-open ${markRows?'':'disabled'}>Select second assignment</button></div><div data-hw-combine-controls hidden></div><div data-hw-combined role="status"></div></section>`:''}
      <section class="hw-student-panel" aria-labelledby="hw-student-heading"><div class="hw-page-tools"><h3 id="hw-student-heading">Student progress</h3><label class="hw-student-search"><span class="hw-sr">Search students</span><input type="search" data-hw-student-search placeholder="Search students"></label></div>
      ${vocabularyMarks?`<p class="hw-practice-explanation">${markRows?'Formative practice marks: one mark per planned activity correct on its first independent response, from the earliest qualifying missions. Independent means no recorded in-app assistance; external help cannot be ruled out. Retries and recovery do not earn marks. Incomplete work is provisional; unverifiable evidence has no final mark.':'Practice marks are unavailable. Refresh data to retry; completion remains available.'}</p><label class="hw-mark-sort">Sort <select data-hw-mark-sort><option value="status">Completion status</option><option value="mark-desc">Practice mark (high to low)</option><option value="mark-asc">Practice mark (low to high)</option><option value="name">Student name</option></select></label>`:''}
      <div class="hw-actions hw-detail-filters" aria-label="Filter students">
        <button class="button" data-hw-status="" aria-pressed="true">${students.length} originally assigned</button><button class="button" data-hw-status="attention" aria-pressed="false">${attention.length} outstanding</button>
        ${Object.entries(labels).map(([status,label]) => `<button class="button" data-hw-status="${status}" aria-pressed="false">${totals[status] ?? 0} ${label.toLowerCase()}</button>`).join('')}
      </div>
      <table class="hw-table hw-detail-table"><thead><tr><th scope="col">Student</th><th scope="col">${vocabularyMarks?(assignment.target_count>0?'Rounds completed':'Missions completed'):'Progress'}</th>${vocabularyMarks?'<th scope="col">Formative practice mark</th><th scope="col">Accuracy</th>':''}<th scope="col">${vocabularyMarks?'Completion status':'Status'}</th><th scope="col">Completed (China time)</th>${writing?'<th scope="col">Marking</th>':''}</tr></thead>
      <tbody>${students.map(student => `<tr data-status="${h(student.status)}" data-eligible="${eligibleRecipient(assignment,student)}"${vocabularyMarks?` data-practice-mark="${practiceMap.get(student.student_id).final??''}"`:''}>
        <th scope="row">${h(student.display_name)}<small>${h([student.student_number, !student.active && 'Inactive', student.transferred_at && 'Transferred', !eligibleRecipient(assignment,student) && (isCurrent(assignment) ? 'Excluded from current totals' : 'Excluded at closure')].filter(Boolean).join(' · '))}</small></th>
        <td data-label="Progress">${progressBar(student.mission_count, assignment.mission_target,isWritingHomework(assignment),assignment.target_count>0)}</td>
        ${vocabularyMarks?`<td data-label="Practice mark" class="hw-practice-cell">${markCell(practiceMap.get(student.student_id))}</td><td data-label="Accuracy" class="hw-practice-cell">${practiceMap.get(student.student_id).accuracy===null?'—':practiceMap.get(student.student_id).accuracy+'%'}</td>`:''}
        <td data-label="Status"><span class="hw-status" data-state="${h(student.status)}">${h(labels[student.status] ?? 'Unavailable')}</span></td>
        <td data-label="Completed">${h(dateLabel(student.completed_at))}</td>${writing?`<td data-label="Marking">${marking.has(student.student_id)?(marking.get(student.student_id).marking_status==='released'?'Feedback released':`<span>${marking.get(student.student_id).marking_status==='draft'?'Draft saved':'Awaiting marking'}</span> <button type="button" class="button" data-hw-mark="${h(marking.get(student.student_id).submission_id)}">Mark writing</button>`):student.completed_at?'Marking status unavailable':'—'}</td>`:''}</tr>`).join('')}</tbody></table>
      <p data-hw-none hidden>No students match this filter.</p></section>`;
    content.querySelector('[data-hw-list]').onclick = overview;
    for(const button of content.querySelectorAll('[data-hw-mark]'))button.onclick=async()=>{
      const {openPendingWriting}=await import('../writing/pending-writing.js');
      await openPendingWriting(content,client,button.dataset.hwMark,{onBack:()=>detail(id)});
    };
    if(vocabularyMarks){
      const exportButton=content.querySelector('[data-hw-export-marks]');
      exportButton.onclick=()=>downloadPracticeCSV(assignment.title,practiceRows,content.ownerDocument);
      const chooser=content.querySelector('[data-hw-combine-open]'),controls=content.querySelector('[data-hw-combine-controls]'),combined=content.querySelector('[data-hw-combined]');
      chooser.onclick=async()=>{
        chooser.disabled=true;controls.hidden=false;controls.textContent='Loading assignments…';
        try{
          const available=(await homeworkRpc(client,'homework_read',{p_class:assignment.class_id})).filter(a=>a.module==='vocabulary'&&a.id!==id);
          controls.innerHTML=available.length?'<label>Second assignment <select data-hw-second><option value="">Choose assignment…</option>'+available.map(a=>option(a.id,a.title+' (/'+a.mission_target*10+')')).join('')+'</select></label> <button class="button" data-hw-combine-run disabled>Combine selected assignments</button>':'No other permitted vocabulary assignments in this class.';
          const select=controls.querySelector('[data-hw-second]'),run=controls.querySelector('[data-hw-combine-run]');
          if(select){
            select.onchange=()=>{run.disabled=!select.value;combined.replaceChildren();};
            run.onclick=async()=>{
              const second=select.value;if(!available.some(a=>a.id===second))return;
              run.disabled=true;select.disabled=true;combined.textContent='Calculating marks…';
              try{
                const data=await homeworkRpc(client,'homework_practice_marks',{p_assignments:[id,second]});
                if(!Array.isArray(data)||data.length!==2||!data.some(a=>a.id===id)||!data.some(a=>a.id===second))throw new Error('Combined results unavailable.');
                const ordered=[data.find(a=>a.id===id),data.find(a=>a.id===second)];
                const result=combinedPractice(ordered);
                combined.innerHTML=combinedMarkup(ordered,result);
                combined.querySelector('[data-hw-combined-export]').onclick=()=>downloadPracticeCSV(ordered.map(a=>a.title).join(' + '),result,content.ownerDocument);
              }catch{combined.textContent='Combined marks unavailable. Please try again.';}
              finally{select.disabled=false;run.disabled=!select.value;}
            };
          }
        }catch{controls.textContent='Assignments unavailable. Select again to retry.';}
        finally{chooser.disabled=false;}
      };
    }
    const menuButton = content.querySelector('[data-hw-manage]');
    const menu = content.querySelector('#hw-manage-actions');
    if (menuButton) {
      const closeMenu = () => { dismissOpenMenu(); menu.hidden = true; menuButton.setAttribute('aria-expanded', 'false'); };
      menuButton.onclick = () => {
        if (!menu.hidden) { closeMenu(); return; }
        menu.hidden = false;
        menuButton.setAttribute('aria-expanded', 'true');
        watchOutsideMenu(menuButton.parentElement, closeMenu);
      };
      menuButton.parentElement.onfocusout = event => { if (!menuButton.parentElement.contains(event.relatedTarget)) closeMenu(); };
      const openEdit = menu.querySelector('[data-hw-open-edit]');
      if (openEdit) openEdit.onclick = () => { closeMenu(); editAssignment(assignment,()=>detail(id),menuButton); };
      menu.onkeydown = event => {
        if (event.key === 'Escape') { closeMenu(); menuButton.focus(); }
      };
      menuButton.onkeydown = event => { if (event.key === 'Escape') closeMenu(); };
      for (const panel of menu.querySelectorAll('details')) panel.addEventListener('toggle', () => {
        if (panel.open) for (const other of menu.querySelectorAll('details[open]')) if (other !== panel) other.open = false;
      });
    }
    const reviewButton=content.querySelector('[data-hw-review]');
    if(reviewButton)reviewButton.onclick=()=>confirmHomework({
      title:'Mark practice reviewed?',description:'This acknowledges homework review only. No independent learning improvement will be recorded.',
      glyph:'preview',confirmLabel:'Confirm review',trigger:reviewButton,
      onConfirm:()=>homeworkRpc(client,'homework_review_intervention',{p_assignment:id}),onSuccess:()=>detail(id)
    });
    const duplicateButton=content.querySelector('[data-hw-duplicate]');
    if(duplicateButton)duplicateButton.onclick = () => create(assignment);
    const deleteButton = content.querySelector('[data-hw-delete]');
    if (deleteButton) deleteButton.onclick = () => { dismissOpenMenu(); menu.hidden=true; menuButton.setAttribute('aria-expanded','false'); deleteAssignment(assignment,menuButton); };
    const filters = [...content.querySelectorAll('[data-hw-status]')];
    const rows = [...content.querySelectorAll('tbody tr')];
    const markSort=content.querySelector('[data-hw-mark-sort]');
    if(markSort)markSort.onchange=()=>{
      const name=(a,b)=>a.querySelector('th').textContent.localeCompare(b.querySelector('th').textContent);
      const compare=(a,b)=>{
        if(markSort.value==='name')return name(a,b);
        if(markSort.value==='status')return statusRank(a.dataset.status)-statusRank(b.dataset.status)||name(a,b);
        const x=a.dataset.practiceMark,y=b.dataset.practiceMark;
        if(x===''||y==='')return x===y?name(a,b):x===''?1:-1;
        return (markSort.value==='mark-desc'?Number(y)-Number(x):Number(x)-Number(y))||name(a,b);
      };
      rows.sort(compare).forEach(row=>row.parentElement.append(row));
    };
    let selectedStatus = '';
    const studentSearch = content.querySelector('[data-hw-student-search]');
    const filterRows = () => {
      const query = studentSearch.value.trim().toLowerCase();
      for (const row of rows) {
        const matches = !selectedStatus || (row.dataset.eligible !== 'false' && (selectedStatus === 'attention' ? needsAttention({status:row.dataset.status}) : row.dataset.status === selectedStatus));
        row.hidden = !matches || !row.querySelector('th').textContent.toLowerCase().includes(query);
      }
      content.querySelector('[data-hw-none]').hidden = rows.some(row => !row.hidden);
    };
    for (const button of filters) button.onclick = () => {
      selectedStatus = button.dataset.hwStatus;
      for (const other of filters) other.setAttribute('aria-pressed', String(button === other));
      filterRows();
    };
    studentSearch.oninput = filterRows;
    content.querySelector('[data-hw-refresh]').onclick = () => detail(id);
    const showAttention = content.querySelector('[data-hw-show-attention]');
    if (showAttention) showAttention.onclick = () => {
      studentSearch.value = '';
      filters.find(b=>b.dataset.hwStatus==='attention').click();
      studentSearch.focus();
    };
    const copy = content.querySelector('[data-hw-copy]');
    if (copy) copy.onclick = async () => {
      const feedback = content.querySelector('[data-hw-copy-feedback]');
      feedback.hidden = false;
      try {
        await navigator.clipboard.writeText(attention.map(s=>s.display_name).join('\n'));
        feedback.textContent = 'Outstanding student names copied.';
      } catch { feedback.textContent = 'Clipboard unavailable. Select the names in the student table.'; }
    };
    const manage = async (action, args = {}) => {
      await homeworkRpc(client, 'homework_manage', { p_id: id, p_action: action, ...args });
      await detail(id);
    };
    const detailArchive = content.querySelector('[data-hw-detail-archive]');
    if (detailArchive) detailArchive.onclick = () => { dismissOpenMenu(); menu.hidden=true; menuButton.setAttribute('aria-expanded','false'); closeAndArchive(assignment,menuButton,overview); };
    const cancelAssignment=content.querySelector('[data-hw-cancel]');
    if(cancelAssignment)cancelAssignment.onclick=()=>{
      dismissOpenMenu(); menu.hidden=true; menuButton.setAttribute('aria-expanded','false');
      confirmHomework({title:'Cancel assignment?',description:'Cancellation closes homework for all recipients.',glyph:'close',assignment,confirmLabel:'Confirm cancellation',trigger:menuButton,
        onConfirm:()=>homeworkRpc(client,'homework_manage',{p_id:id,p_action:'cancel'}),onSuccess:()=>detail(id)});
    };
    const add = content.querySelector('[data-hw-add]');
    if (add) {
      const eligible = add.querySelector('[data-hw-eligible]');
      const form = add.querySelector('form');
      const button = form.querySelector('button');
      button.disabled = true;
      add.ontoggle = async () => {
        if (!add.open || !button.disabled) return;
        eligible.textContent = 'Loading eligible students…';
        try {
          const assigned = new Set((assignment.students ?? []).map(s => s.student_id));
          const candidates = (await roster(assignment.class_id)).filter(s => !assigned.has(s.id));
          eligible.innerHTML = studentOptions(candidates) || '<p>No eligible unassigned students.</p>';
          button.disabled = !candidates.length;
        } catch (error) { eligible.textContent = error.message; }
      };
      submit(form, data => manage('add_recipients', { p_students: data.getAll('student') }));
    }
    });
  };
  const overview = () => {
    // When the list is open, refresh only its data. Do not replace controls, focus or view state.
    if (staff && content.querySelector('.hw-board') && refreshList) return refreshList();
    return load(async () => {
    let assignments = await homeworkRpc(client, 'homework_read');
    if (!staff) {
      const groups = { overdue: [], upcoming: [], completed: [] };
      let finished=0;
      for (const a of [...assignments].sort((a,b)=>Date.parse(a.due_at)-Date.parse(b.due_at))) {
        const student = a.students?.[0];
        const complete = Boolean(student?.completed_at);
        const closed = Boolean(a.archived_at || a.cancelled_at || student?.transferred_at || student?.current_eligible === false);
        const group = complete || closed ? 'completed' : student?.status === 'overdue' ? 'overdue' : 'upcoming';
        if (complete) finished++;
        const status=closed&&!complete?'Closed':labels[student?.status]??'Progress unavailable';
        const state=complete?'completed':closed?'closed':student?.status??'unknown';
        const writing=isWritingHomework(a);
        const unit=catalogue.find(u=>u.unit_number===a.unit_number);
        const pathway=VOCABULARY_PATHWAYS.find(p=>p.id===a.pathway_id);
        const unitLabel=writing?writingAppLabel(a):'Unit '+a.unit_number+(unit?' — '+unit.title:'');
        const pathwayLabel=pathway?.label??a.pathway_id;
        const missionLabel=a.target_count>0?(a.mission_target===1?'targeted round':'targeted rounds'):(a.mission_target===1?'mission':'missions');
        groups[group].push(`<article class="hw-card hw-learner-card" data-state="${h(state)}">
          <header class="hw-learner-card-head"><span class="hw-learner-icon">${icon(complete?'preview':'book')}</span><div><span class="hw-learner-eyebrow">${writing?"WRITING ACADEMY":"VOCABULARY BUILDER"}</span><h3>${h(a.title)}</h3></div><span class="hw-status" data-state="${h(state)}">${h(status)}</span></header>
          <section class="hw-learner-task" aria-label="Your task">
            <div class="hw-learner-task-copy"><span class="hw-learner-task-label">YOUR TASK</span><strong class="hw-learner-task-unit">${h(unitLabel)}</strong>${writing?'':`<span class="hw-learner-task-pathway">${h(pathwayLabel)}</span>`}</div>
            ${writing?'':studentArt(Number(a.unit_number)===3?'food':Number(a.unit_number)===4?'transport':'vocabulary','hw-learner-unit-art')}
            <div class="hw-learner-task-target">${icon('list')} <strong>${writing?'Submit one written response':`${complete?'Assigned:':'Complete'} ${h(a.mission_target)} ${missionLabel}`}</strong></div>
            ${!writing&&a.instructions?`<p class="hw-instructions hw-learner-instructions"><span>TEACHER INSTRUCTIONS</span>${h(a.instructions)}</p>`:''}
          </section>
          <div class="hw-learner-deadline">${icon('calendar')} <span class="hw-learner-deadline-copy"><strong>Deadline</strong><span>${h(dateLabel(a.due_at))} <small>· China time</small></span></span>${!complete&&!closed&&Number.isFinite(Date.parse(a.due_at))?`<b class="hw-time-left">${Date.parse(a.due_at)<=Date.now()?'Past due':Date.parse(a.due_at)-Date.now()<3600000?'Due within 1 hour':Date.parse(a.due_at)-Date.now()<86400000?'Due in '+Math.ceil((Date.parse(a.due_at)-Date.now())/3600000)+'h':'Due in '+Math.ceil((Date.parse(a.due_at)-Date.now())/86400000)+'d'}</b>`:''} </div>
          <div class="hw-learner-progress"><div><strong>Your progress</strong></div>${progressBar(student?.mission_count,a.mission_target,writing,a.target_count>0)}</div>
          <footer class="hw-learner-footer">${!complete&&!closed?(writing?(writingEnabled?(writingPolicy?.inline!==false?`<button class="button button--primary" data-hw-writing-id="${h(a.id)}">Start writing →</button>`:`<a class="button button--primary" href="${h(writingStudioHref(a.writing_app,a.id))}">Start writing →</a>`):'<span>Writing homework is unavailable.</span>'):`<a class="button button--primary" href="${h(practiceHref(a.unit_number, a.pathway_id, a.id))}">${student?.mission_count?'Continue homework':'Start homework'} <span aria-hidden="true">→</span></a>`):`<span class="hw-learner-finished">${icon(complete?'preview':'list')} ${complete?(writing?'Writing submitted':'Practice completed'):'Assignment closed'}</span>${complete&&writing?`<button type="button" class="button" data-hw-feedback="${h(a.id)}">Teacher feedback</button>`:''}`}</footer></article>`);
      }
      const outstanding=[...groups.overdue,...groups.upcoming];
      content.innerHTML = `<section class="hw-learner-summary" aria-label="Your homework overview">${metric('Upcoming',groups.upcoming.length)}${metric('Overdue',groups.overdue.length,'danger')}${metric('Completed',finished,'good')}</section>
        <div class="hw-learner-groups"><section class="hw-student-group" data-group="current"><header class="hw-learner-section"><div><h2>${icon('book')} To do <span>${outstanding.length}</span></h2><p>${groups.overdue.length?'Overdue work first, then nearest deadline.':'Your next assignments, in deadline order.'}</p></div></header>${outstanding.length?`<div class="hw-learner-grid">${outstanding.join('')}</div>`:`<p class="hw-learner-empty">${studentArt('history','hw-empty-art')}<span>You’re all caught up. No homework to do!</span></p>`}</section>
        <details class="hw-student-group hw-learner-history" data-group="completed"><summary class="hw-learner-section"><strong>${icon('preview')} History <span>${groups.completed.length}</span></strong><span class="hw-history-toggle">Completed & closed · Show / hide</span>${studentArt('history','hw-learner-history-art')}</summary>${groups.completed.length?`<div class="hw-learner-grid">${groups.completed.join('')}</div>`:'<p class="hw-learner-empty">No homework history yet.</p>'}</details></div>`;
      for(const button of content.querySelectorAll('[data-hw-feedback]'))button.onclick=()=>load(async()=>{
        const rows=await homeworkRpc(client,'homework_formative_writing_results',{p_assignment:button.dataset.hwFeedback});
        const assignment=assignments.find(a=>a.id===button.dataset.hwFeedback);
        const row=rows?.[0];
        content.innerHTML='<section class="hw-card"><button class="button" data-return>← My Homework</button><h2>Teacher feedback</h2><div data-feedback></div></section>';
        content.querySelector('[data-return]').onclick=overview;
        const host=content.querySelector('[data-feedback]');
        if(row?.marking_status!=='released'){host.textContent='Writing submitted. Awaiting teacher feedback.';return;}
        const {getReleasedFormativeFeedback,renderReleasedFeedback}=await import('../writing/formative-feedback.js');
        const feedback=await getReleasedFormativeFeedback(client,assignment.writing_app);
        if(host.isConnected)renderReleasedFeedback(host,feedback.filter(f=>f.submission_id===row.submission_id));
      });
      for(const button of content.querySelectorAll('[data-hw-writing-id]'))button.onclick=()=>{return load(()=>mountAssignedWriting(content,{client,id:button.dataset.hwWritingId,onBack:overview,...writingPolicy}));};
      return;
    }
    content.innerHTML = `<section class="hw-board" aria-labelledby="hw-assignments"><header class="hw-board-head"><h2 id="hw-assignments">${icon('list')} Assignments <span>${assignments.length}</span></h2><div class="hw-actions"><button class="button" data-hw-refresh>Refresh data</button><button class="button button--primary" data-hw-create>${icon('plus')} Create homework</button></div></header>
      <div data-hw-overview-metrics></div><div class="hw-actions hw-filters">
      <label><span>${icon('people')} Class</span><select data-hw-class>${option('', 'All classes')}${classes.map(c => option(c.id,c.name)).join('')}</select></label>
      <label><span>${icon('search')} Search</span><input type="search" data-hw-search placeholder="Search assignments"></label>
      <label><span>${icon('filter')} Status</span><select data-hw-filter>${option('', 'All assignments')}${['Upcoming','Overdue','Completed','Cancelled','Archived'].map(s => option(s,s)).join('')}</select></label>
      <label><span>${icon('sort')} Sort</span><select data-hw-sort>${option('due','Deadline')}${option('new','Newest first')}${option('title','Title')}${option('overdue','Most overdue')}${option('lowest','Lowest completion')}${option('highest','Highest completion')}</select></label></div>
      <div class="hw-view-tabs" aria-label="Assignment views"><button type="button" class="button" data-hw-view="current" aria-pressed="true">Active</button><button type="button" class="button" data-hw-view="history" aria-pressed="false">History</button></div><div class="hw-results-heading"><h3>${icon('list')} <span data-hw-result-title>Assignments</span></h3><span data-hw-result-count></span></div><div data-hw-results class="hw-assignment-grid"></div></section>`;
    content.querySelector('[data-hw-create]').onclick = () => create();
    content.querySelector('[data-hw-refresh]').onclick = overview;
    const classFilter = content.querySelector('[data-hw-class]');
    const search = content.querySelector('[data-hw-search]');
    const statusFilter = content.querySelector('[data-hw-filter]');
    const sort = content.querySelector('[data-hw-sort]');
    const results = content.querySelector('[data-hw-results]');
    // Class options always come from homework_classes, even when a class has no assignments.
    if (listState.classId && !classes.some(c=>String(c.id)===listState.classId)) listState.classId='';
    classFilter.value=listState.classId;
    search.value=listState.search;
    sort.value=listState.sort;
    const tabs = [...content.querySelectorAll('[data-hw-view]')];
    const draw = () => {
      dismissOpenMenu();
      const {classId, search:query, status:requestedStatus, sort:order, view} = listState;
      const availableStatuses = view === 'history' ? ['Cancelled','Archived'] : ['Upcoming','Overdue','Completed'];
      statusFilter.innerHTML = option('', 'All statuses') + availableStatuses.map(s => option(s,s)).join('');
      const statusSelection = availableStatuses.includes(requestedStatus) ? requestedStatus : '';
      listState.status = statusSelection;
      statusFilter.value = statusSelection;
      const scoped = assignments.filter(a=>!classId || a.class_id===classId);
      const current = scoped.filter(isCurrent);
      const total = current.reduce((n,a)=>n+countOf(a.summary,'assigned'),0);
      const done = current.reduce((n,a)=>n+completedOf(a.summary),0);
      const overdue = current.reduce((n,a)=>n+countOf(a.summary,'overdue'),0);
      const active = current.filter(a=>assignmentStatus(a)!=='Completed');
      content.querySelector('[data-hw-overview-metrics]').innerHTML = `<p class="hw-scope-label">Current assignments · ${classId ? 'Selected class' : 'All your classes'} · archived and cancelled excluded</p><section class="hw-dashboard-metrics" aria-label="Current homework overview">
        ${metric('Active assignments',active.length,'', 'Open and overdue')}
        ${metric('Completion rate',total ? Math.round(100*done/total)+'%' : '—','good', `${done} of ${total} student assignments`)}
        ${metric('Outstanding',Math.max(0,total-done),'attention','Student assignments')}
        ${metric('Overdue',overdue,'danger','Student assignments')}
        </section>`;
      const sorted = [...assignments].sort((a,b) => order === 'overdue' ? countOf(b.summary,'overdue')-countOf(a.summary,'overdue')
        : order === 'lowest' ? rateOf(a.summary)-rateOf(b.summary)
        : order === 'highest' ? rateOf(b.summary)-rateOf(a.summary)
        : order === 'title' ? a.title.localeCompare(b.title)
        : order === 'new' ? Date.parse(b.assigned_at) - Date.parse(a.assigned_at) : Date.parse(a.due_at) - Date.parse(b.due_at));
      let visibleCount = 0;
      results.innerHTML = sorted.map(a => {
        const summary = a.summary ?? {};
        const assigned = summary.assigned ?? 0;
        const done = (summary.completed ?? 0) + (summary.completed_late ?? 0);
        const remaining = assigned - done;
        const status = a.archived_at ? 'Archived' : a.cancelled_at ? 'Cancelled'
          : assigned && !remaining ? 'Completed' : Date.parse(a.due_at) < Date.now() ? 'Overdue' : 'Upcoming';
        if ((view === 'current' && !isCurrent(a)) || (view === 'history' && isCurrent(a)) ||
            (classId && a.class_id !== classId) ||
            (statusSelection && status !== statusSelection) ||
            !`${a.title} ${a.class_name}`.toLowerCase().includes(query.trim().toLowerCase())) return '';
        visibleCount++;
        const [cardTitle, cardDate] = compactTitle(a.title);
        const eligibilityNote = compactPopulationNote(summary);
        const secondary = [['in_progress','in progress'],['not_started','not started'],['completed_late','late']].filter(([key])=>countOf(summary,key)>0);
        return `<article class="hw-card hw-row hw-assignment-card" data-state="${status.toLowerCase()}">
          <div class="hw-assignment-info"><div class="hw-card-top"><h3><button class="hw-card-title" data-hw-id="${h(a.id)}" aria-label="View details for ${h(a.title)}">${h(cardTitle)}</button></h3><span class="hw-status" data-state="${status.toLowerCase()}">${status}</span><div class="hw-card-menu"><button type="button" class="hw-menu-toggle" aria-label="Actions for ${h(a.title)}" aria-expanded="false">⋯</button><div class="hw-card-menu-panel" hidden>${isCurrent(a) ? `<button type="button" class="hw-action-item" data-hw-card-edit>${icon('pencil')} Edit assignment</button>` : ''}<button type="button" class="hw-action-item" data-hw-card-view>${icon('preview')} View details</button><button type="button" class="hw-action-item" data-hw-card-duplicate>${icon('copy')} Duplicate assignment</button>${!a.archived_at ? `<button type="button" class="hw-action-item" data-hw-card-archive>${icon('archive')} Close &amp; archive assignment</button>` : ''}${!isCurrent(a)&&!isWritingHomework(a) ? '<button type="button" class="hw-action-item hw-action-danger" data-hw-card-delete>Delete assignment</button>' : ''}</div></div></div>
          ${cardDate?`<p class="hw-card-date">${h(cardDate)}</p>`:'' }<p class="hw-class-name">${h(a.class_name)} <span class="hw-recipient-count">${icon('people')} ${assigned} student${assigned===1?'':'s'}</span></p><p class="hw-card-requirements">${h(requirements(a,true))}</p></div>
          <div class="hw-card-performance">${ring(summary)}<div class="hw-assignment-stats"><div class="hw-mini-stats">
          ${miniStat('Completed',done+'/'+assigned,'preview','good')}
          ${miniStat('Outstanding',Math.max(0,remaining),'people','attention')}
          ${miniStat('Overdue',countOf(summary,'overdue'),'calendar','danger')}
          </div>${secondary.length?`<div class="hw-card-secondary">${secondary.map(([key,label])=>`<span>${countOf(summary,key)} ${label}</span>`).join('')}</div>`:''}</div></div>
          ${eligibilityNote?`<button type="button" class="hw-eligibility-note" data-hw-id="${h(a.id)}" aria-label="View eligibility details for ${h(a.title)}">${h(eligibilityNote)} <span aria-hidden="true">›</span></button>`:''}<div class="hw-card-footer"><span class="hw-deadline">${icon('calendar')} Due ${h(dateLabel(a.due_at))}</span><span class="hw-open-hint">${a.archived_at ? 'Closed '+h(dateLabel(a.archived_at))+' · China time' : 'China time'}</span></div></article>`;
      }).join('') || (assignments.length || classId || query || statusSelection || view==='history'
        ? '<div class="hw-empty"><h3>No matching assignments</h3><p>Try changing the class, search or status.</p><button class="button" data-hw-reset>Clear filters</button></div>'
        : `<div class="hw-empty hw-empty--first">${artwork('empty')}<div><h3>No homework assigned yet</h3><p>Create a vocabulary assignment for a whole class or selected students.</p><button class="button button--primary" data-hw-first>${icon('plus')} Create your first assignment</button></div></div>`);
      content.querySelector('[data-hw-result-title]').textContent = view === 'history' ? 'Assignment history' : 'Active assignments';
      content.querySelector('[data-hw-result-count]').textContent = visibleCount + (visibleCount === 1 ? ' assignment' : ' assignments');
      content.querySelector('#hw-assignments span').textContent = visibleCount;
      for (const tab of tabs) tab.setAttribute('aria-pressed',String(tab.dataset.hwView===view));
      const first = results.querySelector('[data-hw-first]');
      if (first) first.onclick = () => create();
      const reset = results.querySelector('[data-hw-reset]');
      if (reset) reset.onclick = () => {
        Object.assign(listState,{view:'current',classId:'',search:'',status:''});
        classFilter.value = search.value = statusFilter.value = '';
        draw();
        search.focus();
      };
      for (const button of results.querySelectorAll('[data-hw-id]')) button.onclick = () => detail(button.dataset.hwId);
      const menus = [...results.querySelectorAll('.hw-card-menu')];
      const close = menu => {
        if (!menu.querySelector('.hw-card-menu-panel').hidden) dismissOpenMenu();
        menu.querySelector('.hw-card-menu-panel').hidden = true;
        menu.querySelector('.hw-menu-toggle').setAttribute('aria-expanded','false');
      };
      for (const menu of menus) {
        const a = assignments.find(item => item.id === menu.closest('article').querySelector('[data-hw-id]').dataset.hwId);
        const toggle = menu.querySelector('.hw-menu-toggle');
        const panel = menu.querySelector('.hw-card-menu-panel');
        toggle.onclick = () => {
          const opening = panel.hidden;
          menus.forEach(close);
          if (opening) {
            panel.hidden = false;
            toggle.setAttribute('aria-expanded','true');
            watchOutsideMenu(menu, () => close(menu));
          }
        };
        menu.onkeydown = event => {
          if (event.key === 'Escape') { close(menu); toggle.focus(); }
        };
        menu.onfocusout = event => { if (!menu.contains(event.relatedTarget)) close(menu); };
        const edit = panel.querySelector('[data-hw-card-edit]');
        if(edit)edit.onclick=()=>{close(menu);editAssignment(a,overview,toggle);};
        panel.querySelector('[data-hw-card-view]').onclick = () => detail(a.id);
        panel.querySelector('[data-hw-card-duplicate]').onclick = () => create(a);
        const archive = panel.querySelector('[data-hw-card-archive]');
        if (archive) archive.onclick = () => { close(menu); closeAndArchive(a, toggle, overview); };
        const remove = panel.querySelector('[data-hw-card-delete]');
        if (remove) remove.onclick = () => { close(menu); deleteAssignment(a, toggle); };
      }
    };
    for (const tab of tabs) tab.onclick = () => {
      if (listState.view === tab.dataset.hwView) return;
      // Keep the results footprint when the next tab has fewer cards, so
      // the browser cannot clamp the page (or enclosing scroller) upward.
      results.style.minHeight = Math.ceil(results.getBoundingClientRect().height) + 'px';
      results.style.alignContent = 'start';
      listState.view = tab.dataset.hwView;
      listState.status = '';
      draw();
    };
    search.oninput = () => { listState.search=search.value; draw(); };
    classFilter.onchange = () => { listState.classId=classFilter.value; draw(); };
    statusFilter.onchange = () => { listState.status=statusFilter.value; draw(); };
    sort.onchange = () => { listState.sort=sort.value; draw(); };
    const board=content.querySelector('.hw-board');
    let refreshVersion=0;
    refreshList=async()=>{
      const version=++refreshVersion;
      errorBox.hidden=true;
      try {
        const updated=await homeworkRpc(client,'homework_read');
        if (!board.isConnected || version!==refreshVersion) return;
        rememberListScroll();
        // A refresh replaces the previous action feedback just as a fresh list did.
        content.querySelectorAll(':scope > .hw-copy-feedback, :scope > .hw-message').forEach(note=>note.remove());
        assignments=updated;
        draw();
        restoreListScroll();
      } catch (error) {
        if (board.isConnected && version===refreshVersion) showError(error);
      }
    };
    draw();
    restoreListScroll();
    });
  };
  await load(async () => {
    [catalogue, classes] = await Promise.all([
      homeworkRpc(client, 'homework_catalogue'),
      staff ? homeworkRpc(client, 'homework_classes') : Promise.resolve([])
    ]);
    writingEnabled=await writingHomeworkAvailable(client,writingPolicy);
    if (staff && interventionDraft) create(null,interventionDraft);
    else if (staff && focusAssignmentId) {await detail(focusAssignmentId);if(focusStudentProgress){const heading=content.querySelector('#hw-student-heading');heading?.setAttribute('tabindex','-1');heading?.focus({preventScroll:true});heading?.scrollIntoView({block:'start'});}}
    else await overview();
  });
}
