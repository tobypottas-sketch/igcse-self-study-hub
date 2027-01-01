import { test, expect } from 'playwright/test';

const hub = 'http://127.0.0.1:4173/igcse-self-study-hub/';
const baseline = 'http://127.0.0.1:4174/';
const viewports = [1920, 1440, 1024, 768, 390];

test.use({ actionTimeout: 5000 });

async function open(page, { populated = false, staff = true, url = hub, realisticClasses = false, eligibilityExample = false, viewStateFixture = false } = {}) {
  await page.route(url + 'homework-test', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="styles.css"><link rel="stylesheet" href="homework.css">
      <body><div id="mount"></div></body></html>`
  }));
  await page.goto(url + 'homework-test');
  await page.evaluate(async ({ populated, staff, realisticClasses, eligibilityExample, viewStateFixture }) => {
    const { openHomework } = await import(new URL('src/homework/centre.js', location.href).href);
    const student = { id: 's1', name: 'Example Student' };
    const classes = viewStateFixture && realisticClasses
      ? [{id:'c1',name:'G9 ESL 2'},{id:'c2',name:'G10 ESL 5'}]
      : realisticClasses
      ? ['G9 ESL 1','G9 ESL 2','G9 ESL 3','G9 ESL 4','G9 ESL 5','G9 ESL+EFL','G10 ESL 1','G10 ESL 2','G10 ESL 4','G10 ESL 5','G10 ESL 6','G10 ESL 7','G11 ESL 1','G11 ESL 2','G11 ESL 3','TEST CLASS'].map((name,i)=>({name,id:'c'+(i+1)}))
      : [{ id: 'c1', name: 'Example Class' }, { id: 'c2', name: 'Other Class' }];
    const due = new Date(Date.now() + 86400000 * 7).toISOString();
    const assignment = {
      id: 'a1', title: 'Vocabulary review', instructions: '', class_name: classes[0].name, class_id: 'c1',
      unit_number: 1, pathway_id: 'meaning', mission_target: 3, due_at: due, assigned_at: '2026-01-03',
      summary: { assigned: 2, completed: 1, not_started: 1 },
      students: [{ student_id: 's1', display_name: student.name, mission_count: 0, status: 'not_started', active: true }]
    };
    const other = { ...assignment, id: 'a2', title: 'Context practice', class_id: 'c2', class_name: classes[1].name,
      due_at: '2020-01-01T00:00:00Z', assigned_at: '2026-01-02', summary: { assigned: 2 } };
    if (eligibilityExample) {
      assignment.title = 'Unit 6 vocabulary practice (Wednesday 9th December)';
      assignment.summary = { assigned:15, originally_assigned:18, excluded:3, inactive:3, transferred:0, completed:7, completed_late:1, overdue:7 };
    }
    const assignments = populated ? staff ? [assignment, ...(viewStateFixture ? [{...assignment,id:'a3',title:'Vocabulary review two'}, {...assignment,id:'a4',title:'Vocabulary review three'}] : []), other] : [assignment] : [];
    let failAction=false, failRead=false;
    const mount = document.querySelector('#mount');
    window.homeworkCalls = [];
    const options = { mount, staff, onBack: () => { mount.textContent = 'Hub home opened'; } };
    const client = {
      async rpc(name, args) {
        window.homeworkCalls.push({ name, args });
        switch (name) {
          case 'homework_catalogue':
            return { data: [{ unit_number: 1, title: 'Identity', pathways: ['meaning'] },
              { unit_number: 2, title: 'Digital life', pathways: ['context'] }] };
          case 'homework_classes':
            return { data: args.p_class ? [{ students: [student, { id: 's2', name: 'Other Student' }] }] : classes };
          case 'homework_read':
            if (viewStateFixture && !args.p_assignment && failRead) { failRead=false; return {error:{message:'Synthetic refresh failure'}}; }
            return { data: args.p_assignment ? (viewStateFixture ? assignments.filter(a=>a.id===args.p_assignment) : [assignment]) : assignments };
          case 'homework_mastered_students':
            return {data:args.p_students.filter(id=>id==='s1').map(student_id=>({student_id,mastered_at:new Date(Date.now()-5*86400000).toISOString()}))};
          case 'homework_mastered_count':
            return { data:args.p_students ? args.p_students.length : 2 };
          case 'homework_publish':
            if (viewStateFixture) {
              const published={...assignment,id:'published',title:args.p_title,due_at:args.p_due,class_id:args.p_class,class_name:classes.find(c=>c.id===args.p_class)?.name,archived_at:null,cancelled_at:null};
              assignments.push(published); return {data:published.id};
            }
            Object.assign(assignment, { title: args.p_title, due_at: args.p_due });
            return { data: assignment.id };
          case 'homework_delete':
            if (!assignment.archived_at && !assignment.cancelled_at) return {error:{message:'Close first'}};
            assignments.splice(assignments.findIndex(a=>a.id===args.p_id),1);
            return {data:null};
          case 'homework_manage':
            if (viewStateFixture && failAction) { failAction=false; return {error:{message:'Synthetic assignment action failure'}}; }
            const target=viewStateFixture ? assignments.find(a=>a.id===args.p_id) : assignment;
            if (!target) throw new Error('Unknown synthetic assignment');
            if (args.p_action === 'edit') target.title = args.p_title;
            if (args.p_action === 'cancel') target.cancelled_at = due;
            if (args.p_action === 'archive') target.archived_at = due;
            return { data: true };
          default:
            throw new Error('Unexpected RPC: ' + name);
        }
      }
    };
    await openHomework({...options,client});
    if (viewStateFixture) window.homeworkFixture={
      failNextAction:()=>{failAction=true;}, failNextRead:()=>{failRead=true;},
      switchAccount:async()=>openHomework({...options,client:{async rpc(name,args){
        if(name==='homework_classes'&&!args.p_class) return {data:[classes[0],{id:'c3',name:'Second teacher class'}]};
        if(name==='homework_read') return {data:[{...assignment,id:'b1',title:'Second teacher assignment',archived_at:null,cancelled_at:null}]};
        return client.rpc(name,args);
      }}})
    };
  }, { populated, staff, realisticClasses, eligibilityExample, viewStateFixture });
}

async function verifyLayout(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  expect(await page.locator('.hw-centre img').evaluateAll(images => Promise.all(images.map(async image => {
    try { await image.decode(); return image.naturalWidth > 0; } catch { return false; }
  })))).not.toContain(false);
}

for (const width of viewports) {
  test(`dashboard and composer fit ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await open(page);
    await expect(page.getByRole('heading', { name: 'No homework assigned yet' })).toBeVisible();
    await verifyLayout(page);
    const capture = [1440, 1024, 768].includes(width);
    if (capture) await page.screenshot({ path: info.outputPath(`after-dashboard-${width}.png`), fullPage: true });
    await page.keyboard.press('Shift+Tab');
    const home = page.getByRole('button', { name: 'Hub home' });
    await expect(home).toBeFocused();
    await expect(home).toHaveCSS('outline-style', 'solid');
    await page.getByRole('button', { name: 'Create your first assignment' }).click();
    await expect(page.getByRole('heading', { name: 'Create homework' })).toBeFocused();
    await verifyLayout(page);
    if (capture) {
      await page.screenshot({ path: info.outputPath(`after-create-${width}.png`), fullPage: true });
      await open(page, { url: baseline });
      await page.screenshot({ path: info.outputPath(`before-dashboard-${width}.png`), fullPage: true });
      await page.getByRole('button', { name: 'Create homework' }).click();
      await page.screenshot({ path: info.outputPath(`before-create-${width}.png`), fullPage: true });
    } else {
      await page.getByRole('button', { name: 'Assignments' }).click();
      await home.click();
      await expect(page.getByText('Hub home opened')).toBeVisible();
    }
  });
}

test('assignment filters, tracking, edit, add, cancel and archive', async ({ page }, info) => {
  await open(page, { populated: true });
  const board = page.locator('.hw-board');
  const titles = board.locator('article h3');
  await expect(titles).toHaveText(['Context practice', 'Vocabulary review']);
  await expect(board.locator('article').filter({ hasText: 'Vocabulary review' }).getByRole('progressbar')).toHaveAttribute('value', '1');
  await board.locator('[data-hw-class]').selectOption('c1');
  await expect(titles).toHaveText(['Vocabulary review']);
  await board.getByLabel('Search').fill('missing');
  await expect(board.getByText('No matching assignments')).toBeVisible();
  await board.getByRole('button', { name: 'Clear filters' }).click();
  await board.getByLabel('Status').selectOption('Overdue');
  await expect(titles).toHaveText(['Context practice']);
  await board.getByLabel('Status').selectOption('');
  await board.getByLabel('Sort').selectOption('new');
  await expect(titles).toHaveText(['Vocabulary review', 'Context practice']);
  await page.screenshot({ path: info.outputPath('after-populated.png'), fullPage: true });
  await board.getByRole('button', { name: 'View details for Vocabulary review' }).click();
  await expect(page.locator('.hw-detail-heading .hw-status')).toBeVisible();
  await expect(page.locator('#hw-manage-actions')).toBeHidden();
  await page.getByRole('button', { name: '1 not started' }).click();
  await expect(page.getByRole('rowheader', { name: 'Example Student' })).toBeVisible();
  await page.getByRole('button', { name: 'Assignment actions' }).click();
  await page.getByRole('button',{name:'Edit assignment',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Edit assignment'})).toBeVisible();
  await page.getByLabel('Title').fill('Updated title');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'Updated title' })).toBeVisible();
  await page.getByRole('button', { name: 'Assignment actions' }).click();
  await page.getByText('Add students', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Other Student' }).check();
  await page.getByRole('button', { name: 'Add selected students' }).click();
  await expect.poll(() => page.evaluate(() => window.homeworkCalls.filter(call => call.args?.p_action === 'add_recipients').length)).toBe(1);
  await page.getByRole('button', { name: 'Assignment actions' }).click();
  await page.getByText('Cancel assignment', { exact: true }).click();
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  await page.getByRole('button', { name: 'Assignment actions' }).click();
  await page.getByRole('button', { name: 'Close & archive assignment' }).click();
  await expect(page.getByRole('dialog')).toContainText('All existing student results');
  await page.getByRole('button', { name: 'Close & archive', exact: true }).click();
  await expect(page.getByText('Assignment closed and archived. Final results are available in History.')).toBeVisible();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View details for Updated title' })).toBeVisible();
  await page.getByRole('button', { name: 'View details for Updated title' }).click();
  await expect(page.locator('.hw-detail-heading .hw-status')).toHaveText('Archived');
  await page.getByRole('button', { name: 'Assignment actions' }).click();
  await expect(page.getByRole('button', { name: 'Delete assignment', exact:true })).toBeVisible();
});

test('close upcoming assignment, cancel confirmation, and preserve current/history separation', async ({ page }) => {
  await open(page, { populated: true });
  const row = page.locator('.hw-assignment-card').filter({hasText:'Vocabulary review'});
  await row.getByRole('button',{name:'Actions for Vocabulary review'}).click();
  await row.getByRole('button',{name:'Close & archive assignment'}).click();
  await expect(page.getByRole('dialog')).toContainText('Vocabulary review');
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  expect(await page.evaluate(() => window.homeworkCalls.filter(c=>c.args?.p_action==='archive').length)).toBe(0);
  await row.getByRole('button',{name:'Actions for Vocabulary review'}).click();
  await row.getByRole('button',{name:'Close & archive assignment'}).click();
  await page.getByRole('button',{name:'Close & archive',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Assignment closed and archived');
  await expect(page.getByRole('button',{name:'Active',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:'View details for Vocabulary review'})).toHaveCount(0);
  await expect(page.locator('[data-hw-filter] option[value="Archived"]')).toHaveCount(0);
  await page.getByRole('button',{name:'Active',exact:true}).click();
  await expect(page.getByRole('button',{name:'View details for Vocabulary review'})).toHaveCount(0);
  await page.getByRole('button',{name:'History',exact:true}).click();
  await expect(page.getByRole('button',{name:'View details for Vocabulary review'})).toBeVisible();
  await expect(page.locator('.hw-assignment-card').filter({hasText:'Vocabulary review'})).toContainText('Archived');
  expect(await page.evaluate(() => window.homeworkCalls.filter(c=>c.args?.p_action==='archive').length)).toBe(1);
});

for (const selected of [false, true]) {
  test(`create and preview homework for ${selected ? 'selected students' : 'the class'}`, async ({ page }, info) => {
    await open(page);
    await page.getByRole('button', { name: 'Create homework' }).click();
    await page.getByLabel('Title').fill('Context homework');
    await page.locator('input[name="class"][value="c1"]').check();
    if (selected) {
      await page.getByRole('radio', { name: 'Selected students' }).check();
      await page.getByRole('button',{name:'Choose students'}).click();
      await page.getByRole('checkbox', { name: 'Example Student' }).check();
      await page.getByRole('button',{name:'Done',exact:true}).click();
    } else {
      await expect(page.getByRole('radio', { name: 'Entire class' })).toBeChecked();
    }
    await page.locator('select[name="unit"]').selectOption('2');
    await expect(page.locator('select[name="pathway"]')).toHaveValue('context');
    const target = page.getByLabel('Missions to complete');
    await expect(target).toHaveValue('3');
    await target.fill('0');
    expect(await target.evaluate(input => input.validity.rangeUnderflow)).toBe(true);
    await target.fill('3');
    const deadline = new Date(Date.now() + 86400000 * 7).toISOString().slice(0, 10) + 'T18:00';
    await page.getByLabel('Deadline (China time)').fill(deadline);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const preview = page.getByRole('region', { name: 'Homework preview' });
    await expect(preview.getByText(`${selected ? 1 : 2} recipients · Example Class`)).toBeVisible();
    await expect(preview.getByText(/18:00.*China time/)).toBeVisible();
    const roster = preview.locator('details');
    await expect(roster).not.toHaveAttribute('open', '');
    await expect(roster.getByText('Example Student', { exact: true })).toBeHidden();
    await roster.locator('summary').click();
    await expect(roster.getByText('Example Student', { exact: true })).toBeVisible();
    await expect(roster.locator('li')).toHaveCount(selected ? 1 : 2);
    await roster.locator('summary').click();
    await verifyLayout(page);
    if (selected) await page.screenshot({ path: info.outputPath('after-preview.png'), fullPage: true });
    await preview.getByRole('button', { name: 'Discard', exact: true }).click();
    await page.getByRole('dialog',{name:'Discard unpublished homework?'}).getByRole('button',{name:'Cancel',exact:true}).click();
    await expect(preview).toBeVisible();
    await preview.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByLabel('Title')).toHaveValue('Context homework');
    await expect(target).toHaveValue('3');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await preview.getByRole('button', { name: 'Publish homework' }).click();
    await expect(page.getByRole('heading', { name: 'Context homework' })).toBeVisible();
    const [publish] = await page.evaluate(() => window.homeworkCalls.filter(call => call.name === 'homework_publish'));
    expect(publish.args.p_students).toEqual(selected ? ['s1'] : null);
    expect(publish.args.p_due).toBe(deadline.slice(0, 10) + 'T10:00:00.000Z');
  });
}

test('student can see progress and reach vocabulary practice', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 860 });
  await open(page, { populated: true, staff: false });
  await expect(page.getByRole('heading', { name: 'My Homework' })).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveAttribute('max', '3');
  await expect(page.getByRole('link', { name: 'Start homework' })).toHaveAttribute('href', './vocabulary.html?unit=1&pathway=meaning&homework=a1');
  await verifyLayout(page);
  await page.screenshot({ path: info.outputPath('after-student-390.png'), fullPage: true });
});

test('discard unpublished homework returns to assignments without publishing', async ({ page }) => {
  await open(page, { populated: true, staff: true });
  await page.getByRole('button', { name: 'Create homework' }).click();
  await page.getByLabel('Title').fill('Discard me');
  await page.locator('input[name="class"][value="c1"]').check();
  await page.getByLabel('Deadline (China time)').fill(new Date(Date.now() + 86400000 * 7).toISOString().slice(0, 10) + 'T18:00');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await page.getByRole('dialog',{name:'Discard unpublished homework?'}).getByRole('button',{name:'Discard homework'}).click();
  await expect(page.getByRole('heading', { name: /Assignments/, level: 2 })).toBeVisible();
  expect(await page.evaluate(() => window.homeworkCalls.filter(call => call.name === 'homework_publish').length)).toBe(0);
  await page.getByRole('button', { name: 'Create homework' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('');
});

test('teacher command dashboard shows scoped live data and filters without extra requests', async ({page}) => {
  await page.setViewportSize({width:390,height:860});
  await open(page,{populated:true});
  const metrics=page.getByRole('region',{name:'Current homework overview'});
  await expect(metrics).toContainText('1 of 4 student assignments');
  await page.locator('[data-hw-class]').selectOption('c1');
  await expect(metrics).toContainText('1 of 2 student assignments');
  await page.getByRole('button',{name:'View details for Vocabulary review'}).click();
  await expect(page.getByRole('region',{name:'Assignment completion'})).toContainText('50%');
  await expect(page.getByRole('heading',{name:'Needs attention'})).toBeVisible();
  await expect(page.locator('.hw-attention-names')).toContainText('Example Student');
  const before=await page.evaluate(()=>window.homeworkCalls.length);
  await page.getByRole('button',{name:'1 outstanding'}).click();
  await page.getByRole('searchbox',{name:'Search students'}).fill('missing');
  await expect(page.getByText('No students match this filter.')).toBeVisible();
  await page.getByRole('searchbox',{name:'Search students'}).fill('Example');
  await expect(page.getByRole('rowheader',{name:'Example Student'})).toBeVisible();
  expect(await page.evaluate(()=>window.homeworkCalls.length)).toBe(before);
  await verifyLayout(page);
});

test('homework cards use Usage Overview completion rings and current/history tabs', async ({page}) => {
  await page.setViewportSize({width:1440,height:900});
  await open(page,{populated:true});
  await expect(page.locator('.hw-assignment-grid .hw-ring')).toHaveCount(2);
  await expect(page.locator('.hw-assignment-card').filter({hasText:'Vocabulary review'}).locator('.hw-ring')).toContainText('50%');
  await page.getByRole('button',{name:'History',exact:true}).click();
  await expect(page.getByText('No matching assignments')).toBeVisible();
  await page.getByRole('button',{name:'Active',exact:true}).click();
  await expect(page.locator('.hw-assignment-grid article')).toHaveCount(2);
  await verifyLayout(page);
});

test('switching to shorter homework history preserves the visible tab position', async ({page}) => {
  await page.setViewportSize({width:390,height:700});
  await open(page,{populated:true});
  const tabs = page.locator('.hw-view-tabs');
  await tabs.evaluate(el => el.scrollIntoView({block:'start'}));
  const before = await tabs.evaluate(el => el.getBoundingClientRect().top);
  const scrollBefore = await page.evaluate(() => window.scrollY);
  expect(scrollBefore).toBeGreaterThan(0);
  await page.getByRole('button',{name:'History',exact:true}).click();
  await expect(page.getByText('No matching assignments')).toBeVisible();
  await expect.poll(async () => Math.abs(await tabs.evaluate(el => el.getBoundingClientRect().top) - before)).toBeLessThanOrEqual(2);
  await page.getByRole('button',{name:'Active',exact:true}).click();
  await expect(page.locator('.hw-assignment-grid article')).toHaveCount(2);
  await expect.poll(async () => Math.abs(await tabs.evaluate(el => el.getBoundingClientRect().top) - before)).toBeLessThanOrEqual(2);
});

test('duplicate is an unpublished draft requiring new class and deadline', async ({page}) => {
  await open(page,{populated:true});
  await page.getByRole('button',{name:'Actions for Vocabulary review'}).click();
  await expect(page.getByRole('button',{name:'Delete assignment',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Duplicate assignment',exact:true}).click();
  await expect(page.getByLabel('Title')).toHaveValue('Vocabulary review');
  await expect(page.getByLabel('Missions to complete')).toHaveValue('3');
  await expect(page.locator('input[name="class"]:checked')).toHaveCount(0);
  await expect(page.getByLabel('Deadline (China time)')).toHaveValue('');
  expect(await page.evaluate(()=>window.homeworkCalls.filter(c=>c.name==='homework_publish').length)).toBe(0);
});
test('closed assignment delete requires confirmation and refreshes the list', async ({page}) => {
  await open(page,{populated:true});
  await page.getByRole('button',{name:'View details for Vocabulary review'}).click();
  await page.getByRole('button',{name:'Assignment actions'}).click();
  await page.getByText('Cancel assignment',{exact:true}).click();
  await page.getByRole('button',{name:'Confirm cancellation'}).click();
  await page.getByRole('button',{name:'Assignment actions'}).click();
  await page.getByRole('button',{name:'Delete assignment',exact:true}).click();
  await page.getByRole('dialog',{name:'Permanently delete assignment?'}).getByRole('button',{name:'Cancel',exact:true}).click();
  expect(await page.evaluate(()=>window.homeworkCalls.filter(c=>c.name==='homework_delete').length)).toBe(0);
  await page.getByRole('button',{name:'Assignment actions'}).click();
  await page.getByRole('button',{name:'Delete assignment',exact:true}).click();
  await page.getByRole('dialog',{name:'Permanently delete assignment?'}).getByRole('button',{name:'Delete assignment',exact:true}).click();
  await expect(page.getByRole('button',{name:'View details for Vocabulary review'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'View details for Context practice'})).toBeVisible();
  expect(await page.evaluate(()=>window.homeworkCalls.filter(c=>c.name==='homework_delete').length)).toBe(1);
});

test('student notification inbox acknowledges once and opens homework',async({page})=>{
 await page.route(hub+'notification-test',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="homework.css"><main id="mount"><button data-student-notifications>Bell <span data-sn-count hidden></span></button><button data-action="homework-centre">My Homework</button></main>'}));
 await page.goto(hub+'notification-test');
 await page.evaluate(async()=>{
  const {startStudentNotifications}=await import('./src/homework/student-notifications.js');
  const root=document.querySelector('#mount');
  const event={key:'assigned:a1',kind:'assigned',title:'Transport practice',assignment_id:'a1',created_at:new Date().toISOString(),due_at:new Date(Date.now()+86400000).toISOString(),read_at:null};
  window.acks=[];
  root.querySelector('[data-action="homework-centre"]').onclick=()=>{root.dataset.opened='yes';};
  window.stopInbox=startStudentNotifications({root,isCurrent:()=>true,client:{rpc:async(name,args)=>{
    if(name==='student_notifications_ack'){window.acks.push(args.p_keys);event.read_at=new Date().toISOString();return {data:null};}
    return {data:[event]};
  }}});
 });
 await expect(page.getByRole('dialog')).toBeVisible();
 await expect(page.getByText('New homework assigned')).toBeVisible();
 await expect(page.locator('.sn-header-art')).toBeVisible();
 await expect.poll(()=>page.locator('.sn-illustration').evaluateAll(imgs=>imgs.every(i=>i.complete&&i.naturalWidth>0))).toBe(true);
 await page.getByRole('button',{name:'View homework'}).click();
 await expect(page.locator('#mount')).toHaveAttribute('data-opened','yes');
 await expect(page.getByRole('dialog')).toBeHidden();
 expect(await page.evaluate(()=>window.acks)).toEqual([['assigned:a1']]);
 await page.getByRole('button',{name:'Notifications',exact:true}).click();
 await expect(page.getByRole('button',{name:'Unread · 0'})).toBeVisible();
 await page.evaluate(()=>window.stopInbox());
});

for(const width of [390,768,1440]){
 test('learner homework polish fits '+width+'px',async({page},info)=>{
  await page.setViewportSize({width,height:900});
  await open(page,{populated:true,staff:false});
  await expect(page.getByRole('region',{name:'Your homework overview'})).toBeVisible();
  await expect(page.locator('.hw-learner-card')).toHaveCount(1);
  await expect(page.locator('.hw-learner-unit-art')).toBeVisible();
  await expect.poll(()=>page.locator('.hw-learner-hero-art,.hw-learner-unit-art,.hw-learner-history-art').evaluateAll(imgs=>imgs.length>=3&&imgs.every(i=>i.complete&&i.naturalWidth>0))).toBe(true);
  await expect(page.getByRole('link',{name:'Start homework',exact:true})).toBeVisible();
  const task=page.getByRole('region',{name:'Your task'});
  await expect(task).toBeVisible();
  await expect(task.locator('.hw-learner-task-unit')).toHaveText('Unit 1 — Identity');
  await expect(task.locator('.hw-learner-task-pathway')).toHaveText('Meaning');
  await expect(task.locator('.hw-learner-task-target')).toContainText('Complete 3 missions');
  await expect(page.locator('.hw-learner-progress')).toContainText('0/3 missions');
  await expect(page.locator('.hw-learner-deadline')).toContainText('China time');
  const card=page.locator('.hw-learner-card');
  const geometry=await card.evaluate(el=>{
    const t=el.querySelector('.hw-learner-task'),a=el.querySelector('.hw-learner-footer a'),title=el.querySelector('h3'),unit=t.querySelector('.hw-learner-task-unit');
    return {taskWidth:t.clientWidth,ctaWidth:a.clientWidth,cardWidth:el.clientWidth,ctaHeight:a.clientHeight,unitSize:parseFloat(getComputedStyle(unit).fontSize),titleSize:parseFloat(getComputedStyle(title).fontSize),taskBottom:t.getBoundingClientRect().bottom,deadlineTop:el.querySelector('.hw-learner-deadline').getBoundingClientRect().top};
  });
  expect(geometry.taskWidth).toBeGreaterThan(geometry.cardWidth*.8);
  expect(geometry.ctaWidth).toBeGreaterThan(geometry.cardWidth*.8);
  expect(geometry.ctaHeight).toBeGreaterThanOrEqual(44);
  expect(geometry.unitSize).toBeGreaterThan(geometry.titleSize);
  expect(geometry.taskBottom).toBeLessThanOrEqual(geometry.deadlineTop+1);
  await verifyLayout(page);
  await page.screenshot({path:info.outputPath('learner-polish-'+width+'.png'),fullPage:true});
 });
}

test('learner summary icons stay circular and history is collapsed',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 await open(page,{populated:true,staff:false});
 const icons=await page.locator('.hw-learner-summary .hw-metric-icon').evaluateAll(nodes=>nodes.map(n=>({w:n.getBoundingClientRect().width,h:n.getBoundingClientRect().height})));
 expect(icons.length).toBe(3);
 for(const i of icons)expect(Math.abs(i.w-i.h)).toBeLessThan(1);
 const history=page.locator('.hw-learner-history');
 await expect(history).not.toHaveAttribute('open','');
 await history.locator('summary').click();
 await expect(history).toHaveAttribute('open','');
 await verifyLayout(page);
});

test('compact notification panel centers close glyph and uses full-size completion art',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 await page.route(hub+'notification-compact-test',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="styles.css"><link rel="stylesheet" href="homework.css"><main id="mount"><button data-student-notifications>Bell <span data-sn-count hidden></span></button></main>'}));
 await page.goto(hub+'notification-compact-test');
 await page.evaluate(async()=>{
 const {startStudentNotifications}=await import('./src/homework/student-notifications.js');
 const now=new Date().toISOString();
 const events=['overdue','due','completed'].map((kind,i)=>({key:'k'+i,assignment_id:'a'+i,kind,title:'Unit '+i+' practice',created_at:now,due_at:kind==='completed'?null:now,read_at:kind==='completed'?now:null}));
 startStudentNotifications({root:document.querySelector('#mount'),isCurrent:()=>true,autoOpen:false,client:{rpc:async()=>({data:events})}});
 });
 await expect(page.locator('[data-sn-count]')).toHaveText('2');
 await page.locator('[data-student-notifications]').click();
 await expect(page.locator('.sn-item')).toHaveCount(3);
 await expect.poll(()=>page.locator('.sn-illustration').evaluateAll(imgs=>imgs.every(i=>i.complete&&i.naturalWidth>0))).toBe(true);
 const geometry=await page.evaluate(()=>{const b=document.querySelector('.sn-header [data-sn-close]').getBoundingClientRect(),s=document.querySelector('.sn-close-icon').getBoundingClientRect(),list=document.querySelector('.sn-list');return {x:Math.abs(b.x+b.width/2-s.x-s.width/2),y:Math.abs(b.y+b.height/2-s.y-s.height/2),scroll:list.scrollHeight-list.clientHeight,width:document.querySelector('.sn-dialog').getBoundingClientRect().width,art:[...document.querySelectorAll('.sn-glyph')].map(e=>e.getBoundingClientRect().height)}});
 expect(geometry.x).toBeLessThan(1);expect(geometry.y).toBeLessThan(1);expect(geometry.width).toBeLessThanOrEqual(620);expect(geometry.scroll).toBeLessThanOrEqual(2);expect(new Set(geometry.art).size).toBe(1);
 await expect(page.locator('.sn-item[data-kind="completed"] img')).toHaveAttribute('src','assets/homework/artwork-v3/completed.svg');
 await page.getByRole('button',{name:'Close notifications'}).click();
 await expect(page.getByRole('dialog')).toBeHidden();
});

for(const width of [320,390,1440]){
 test('notification rows use the full width and keep actions independent at '+width+'px',async({page},info)=>{
  await page.setViewportSize({width,height:900});
  const render=async(url)=>{
  await page.route(url+'notification-layout-test',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="styles.css"><link rel="stylesheet" href="homework.css"><main id="mount"><button data-student-notifications>Bell <span data-sn-count hidden></span></button><button data-action="homework-centre">My Homework</button></main>'}));
  await page.goto(url+'notification-layout-test');
  await page.evaluate(async()=>{
   const {startStudentNotifications}=await import('./src/homework/student-notifications.js');
   const root=document.querySelector('#mount');
   const created='2026-12-25T04:00:00Z';
   const events=[
    {key:'overdue:a1',kind:'overdue',title:'Unit 3 — Food review and vocabulary consolidation',assignment_id:'a1',created_at:created,due_at:'2026-12-27T05:48:00Z',read_at:null},
    {key:'assigned:a1',kind:'assigned',title:'Unit 3 — Food review and vocabulary consolidation',assignment_id:'a1',created_at:created,due_at:'2026-12-27T05:48:00Z',read_at:null},
    {key:'due:a2',kind:'due',title:'Unit 4 — Transport practice',assignment_id:'a2',created_at:created,due_at:'2026-12-29T00:00:00Z',read_at:null},
    {key:'completed:a3',kind:'completed',title:'Unit 2 — Digital life',assignment_id:'a3',created_at:created,due_at:null,read_at:created},
    {key:'merit:m1',kind:'merit',title:'Great vocabulary practice',assignment_id:null,created_at:created,due_at:null,read_at:null}
   ];
   window.acks=[];root.querySelector('[data-action="homework-centre"]').onclick=()=>{root.dataset.opened='yes';};
   startStudentNotifications({root,isCurrent:()=>true,autoOpen:false,client:{rpc:async(name,args)=>{
    if(name==='student_notifications_ack'){window.acks.push(args.p_keys);for(const e of events)if(args.p_keys.includes(e.key))e.read_at=new Date().toISOString();return {data:null};}
    return {data:events};
   }}});
  });
  await expect(page.locator('[data-sn-count]')).toHaveText('4');
  await page.locator('[data-student-notifications]').click();
  await expect(page.locator('.sn-item')).toHaveCount(4);
  await expect.poll(()=>page.locator('.sn-illustration').evaluateAll(imgs=>imgs.every(i=>i.complete&&i.naturalWidth>0))).toBe(true);
  };
  await render(baseline);
  await page.locator('.sn-dialog').screenshot({path:info.outputPath('notification-before-'+width+'.png')});
  await render(hub);
  const geometry=await page.locator('.sn-item').evaluateAll(rows=>rows.map(row=>{
    const r=row.getBoundingClientRect(),copy=row.querySelector('.sn-copy').getBoundingClientRect(),actions=row.querySelector('.sn-actions').getBoundingClientRect();
    return {overflow:row.scrollWidth-row.clientWidth,copyRight:copy.right,actionLeft:actions.left,copyBottom:copy.bottom,actionTop:actions.top,rightGap:r.right-actions.right,height:r.height};
  }));
  for(const g of geometry){expect(g.overflow).toBeLessThanOrEqual(1);if(width<=360)expect(g.copyBottom).toBeLessThanOrEqual(g.actionTop+1);else expect(g.copyRight).toBeLessThanOrEqual(g.actionLeft+1);expect(g.rightGap).toBeLessThanOrEqual(16);}
  if(width===1440)expect(Math.max(...geometry.map(g=>g.height))).toBeLessThan(125);
  await page.locator('.sn-dialog').screenshot({path:info.outputPath('notification-layout-'+width+'.png')});
  const overdue=page.locator('.sn-item[data-kind="overdue"]');
  await overdue.getByRole('button',{name:'Mark as read'}).click();
  await expect(overdue).toHaveAttribute('data-unread','false');
  await expect(page.locator('#mount')).not.toHaveAttribute('data-opened','yes');
  expect(await page.evaluate(()=>window.acks)).toEqual([['overdue:a1','assigned:a1']]);
  await page.getByRole('button',{name:'Unread · 2'}).click();
  await expect(page.locator('.sn-item')).toHaveCount(2);
  const due=page.locator('.sn-item[data-kind="due"]');
  const title=await due.locator('.sn-copy strong').boundingBox();
  await page.mouse.click(title.x+title.width/2,title.y+title.height/2);
  await expect(page.locator('#mount')).toHaveAttribute('data-opened','yes');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(await page.evaluate(()=>window.acks)).toEqual([['overdue:a1','assigned:a1'],['due:a2']]);
 });
}

test('publish to multiple classes independently',async({page})=>{await open(page);await page.getByRole('button',{name:'Create homework'}).click();await page.getByLabel('Title').fill('Shared homework');await page.getByRole('button',{name:'Select all',exact:true}).click();await expect(page.locator('input[name="class"]:checked')).toHaveCount(2);await page.getByRole('button',{name:'Clear selection'}).click();await expect(page.locator('input[name="class"]:checked')).toHaveCount(0);await page.getByRole('button',{name:'Select all',exact:true}).click();await page.getByRole('radio',{name:'Selected students'}).check();await page.getByRole('button',{name:'Choose students'}).click();await page.locator('[data-hw-class-roster="c1"] input[value="s1"]').check();await page.locator('[data-hw-class-roster="c2"] summary').click();await page.locator('[data-hw-class-roster="c2"] input[value="s2"]').check();await page.getByRole('button',{name:'Done',exact:true}).click();await page.getByLabel('Deadline (China time)').fill(new Date(Date.now()+86400000*7).toISOString().slice(0,10)+'T18:00');await page.getByRole('button',{name:'Preview',exact:true}).click();await page.getByRole('button',{name:'Publish to 2 classes'}).click();await expect(page.getByText('Homework published to 2 classes.')).toBeVisible();const calls=await page.evaluate(()=>window.homeworkCalls.filter(c=>c.name==='homework_publish').map(c=>c.args));expect(calls.map(c=>c.p_class)).toEqual(['c1','c2']);expect(calls.map(c=>c.p_students)).toEqual([['s1'],['s2']]);expect(new Set(calls.map(c=>c.p_request)).size).toBe(2);});

test('student picker stays compact, searches and preserves selections',async({page},info)=>{
  await open(page);await page.getByRole('button',{name:'Create homework'}).click();
  await page.locator('input[name="class"][value="c1"]').check();
  await page.getByRole('radio',{name:'Selected students'}).check();
  await page.getByRole('button',{name:'Choose students'}).click();
  const dialog=page.getByRole('dialog',{name:'Choose students'});
  await expect(dialog).toBeVisible();
  await dialog.getByRole('searchbox',{name:'Search students'}).fill('Example');
  await expect(dialog.getByRole('checkbox',{name:'Other Student'})).toBeHidden();
  await dialog.getByRole('checkbox',{name:'Example Student'}).check();
  await dialog.getByRole('button',{name:'Done',exact:true}).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-hw-student-count]')).toHaveText('1 student selected');
  await page.getByRole('button',{name:'Edit selection'}).click();
  await expect(dialog.getByRole('checkbox',{name:'Example Student'})).toBeChecked();
  await dialog.getByRole('button',{name:'Select all in this class'}).click();
  await expect(dialog.locator('[data-hw-picker-count]')).toHaveText('2 students selected');
  await dialog.getByRole('button',{name:'Clear this class'}).click();
  await expect(dialog.locator('[data-hw-picker-count]')).toHaveText('0 students selected');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-hw-student-count]')).toHaveText('0 students selected');
  await verifyLayout(page);
  await page.screenshot({path:info.outputPath('compact-recipient-composer.png'),fullPage:true});
});

for(const width of [390,768,1440]){
 test('student picker visual polish and keyboard focus '+width,async({page},info)=>{
  await page.setViewportSize({width,height:800});
  await open(page);
  await page.getByRole('button',{name:'Create homework'}).click();
  await page.locator('input[name="class"][value="c1"]').check();
  await page.getByRole('radio',{name:'Selected students'}).check();
  await page.getByRole('button',{name:'Choose students'}).click();
  const dialog=page.getByRole('dialog',{name:'Choose students'});
  const search=dialog.getByRole('searchbox',{name:'Search students'});
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS('outline-offset','1px');
  const close=dialog.getByRole('button',{name:'Close student picker'});
  const box=await close.boundingBox(),glyph=await close.locator('svg').boundingBox();
  expect(Math.abs((box.x+box.width/2)-(glyph.x+glyph.width/2))).toBeLessThan(2);
  expect(Math.abs((box.y+box.height/2)-(glyph.y+glyph.height/2))).toBeLessThan(2);
  const student=dialog.getByRole('checkbox',{name:'Example Student'});
  await student.check();
  await expect(dialog.locator('.hw-check').filter({has:page.getByRole('checkbox',{name:'Example Student',exact:true})})).toHaveCSS('background-color','rgb(226, 243, 237)');
  const bounds=await dialog.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x+bounds.width).toBeLessThanOrEqual(width+1);
  expect(bounds.y+bounds.height).toBeLessThanOrEqual(801);
  await page.screenshot({path:info.outputPath('student-picker-polish-'+width+'.png')});
  await dialog.getByRole('button',{name:'Done',exact:true}).click();
  await expect(page.locator('[data-hw-student-count]')).toHaveText('1 student selected');
 });
}

for(const width of [390,768,1024,1440,1920]){
 test('full-width audience removes wasted column with 16 real-shaped classes '+width,async({page},info)=>{
  await page.setViewportSize({width,height:1000});
  await open(page,{realisticClasses:true});
  await page.getByRole('button',{name:'Create homework'}).click();
  const form=page.locator('.hw-composer');
  const details=form.locator('[aria-labelledby="hw-assignment-details"]');
  const practice=form.locator('[aria-labelledby="hw-practice"]');
  const audience=form.locator('[aria-labelledby="hw-audience"]');
  const d=await details.boundingBox(),p=await practice.boundingBox(),a=await audience.boundingBox(),f=await form.boundingBox();
  expect(Math.abs(a.width-f.width)).toBeLessThan(3);
  expect(a.y).toBeGreaterThanOrEqual(Math.max(d.y+d.height,p.y+p.height)-1);
  expect(a.y-Math.max(d.y+d.height,p.y+p.height)).toBeLessThan(24);
  if(width>800){expect(Math.abs(d.y-p.y)).toBeLessThan(2);expect(Math.abs(d.height-p.height)).toBeLessThan(2);}
  else{expect(p.y).toBeGreaterThanOrEqual(d.y+d.height-1);}
  await expect(form.locator('input[name="class"]')).toHaveCount(16);
  const g9=await form.getByRole('region',{name:'Grade 9',exact:true}).boundingBox();
  const g10=await form.getByRole('region',{name:'Grade 10',exact:true}).boundingBox();
  const g11=await form.getByRole('region',{name:'Grade 11',exact:true}).boundingBox();
  if(width>800){expect(Math.abs(g9.y-g10.y)).toBeLessThan(2);expect(Math.abs(g9.y-g11.y)).toBeLessThan(2);expect(g9.x<g10.x&&g10.x<g11.x).toBe(true);}
  await expect(form.locator('.hw-class-groups')).toHaveCSS('overflow-y','visible');
  await form.getByRole('checkbox',{name:'Grade 9',exact:true}).check();
  await expect(form.locator('input[name="class"]:checked')).toHaveCount(6);
  await form.getByRole('button',{name:'Clear selection',exact:true}).click();
  await form.getByRole('checkbox',{name:'G11 ESL 3',exact:true}).check();
  await form.getByRole('radio',{name:'Selected students'}).check();
  await expect(form.getByRole('button',{name:'Choose students'})).toBeEnabled();
  await verifyLayout(page);
  await page.screenshot({path:info.outputPath('full-width-composer-'+width+'.png'),fullPage:true});
  await form.getByRole('button',{name:'Choose students'}).click();
  const dialog=page.getByRole('dialog',{name:'Choose students'});
  await dialog.getByRole('checkbox',{name:'Example Student'}).check();
  await dialog.getByRole('button',{name:'Done',exact:true}).click();
  await expect(form.locator('[data-hw-student-count]')).toHaveText('1 student selected');
  await expect(form.getByRole('checkbox',{name:'TEST CLASS',exact:true})).not.toBeChecked();
 });
}

for(const width of [390,768,1440]){
 test('student home homework card is prominent and count-aware '+width,async({page},info)=>{
  await page.setViewportSize({width,height:900});
  await page.route(hub+'home-card-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="styles.css"><link rel="stylesheet" href="homework.css"><main id="mount"></main>'}));
  await page.goto(hub+'home-card-test');
  await page.evaluate(async()=>{
   const {renderHome,updateHomeHomeworkCount}=await import('./src/views/home.js');
   const root=document.querySelector('#mount');
   const profile={display_name:'Example Student',role:'student',active:true,must_change_password:false};
   renderHome(root,profile,[],null,{autoOpenMerits:false});
   window.setHomeworkCount=count=>updateHomeHomeworkCount(root,count);
   root.addEventListener('click',e=>{if(e.target.closest('[data-action="homework-centre"]'))root.dataset.homeworkOpened='yes';});
   window.renderTeacher=()=>renderHome(root,{...profile,role:'teacher'},[],null,{autoOpenMerits:false});
  });
  const card=page.locator('.home-homework-card[data-action="homework-centre"]');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-homework-count]')).toBeHidden();
  await page.evaluate(()=>window.setHomeworkCount(1));
  await expect(card).toHaveAttribute('data-homework-state','outstanding');
  await expect(card).toContainText('HOMEWORK ASSIGNED');
  await expect(card).toContainText('1 outstanding');
  await expect(card).toContainText('Start homework');
  const b=await card.boundingBox(),tools=await page.locator('.study-tools').boundingBox();
  expect(b.width).toBeGreaterThanOrEqual(width*.65);
  expect(b.height).toBeGreaterThan(70);
  expect(b.y+b.height).toBeLessThanOrEqual(tools.y+1);
  await verifyLayout(page);
  await page.screenshot({path:info.outputPath('homework-home-card-'+width+'.png'),fullPage:true});
  await card.click();
  await expect(page.locator('#mount')).toHaveAttribute('data-homework-opened','yes');
  await page.evaluate(()=>window.setHomeworkCount(0));
  await expect(card).toHaveAttribute('data-homework-state','clear');
  await expect(card).toContainText('All caught up');
  await page.evaluate(()=>window.setHomeworkCount(-1));
  await expect(card).toHaveAttribute('data-homework-state','clear');
  await page.evaluate(()=>window.renderTeacher());
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Homework Centre',exact:true})).toBeVisible();
 });
}

test('assignment card edit opens a modal without navigating or moving cards',async({page})=>{
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:900});
  await open(page,{populated:true});
  const toggle=page.getByRole('button',{name:'Actions for Vocabulary review'});
  const card=page.locator('.hw-assignment-card').filter({hasText:'Vocabulary review'});
  const before=await card.boundingBox();
  await toggle.click();
  expect((await card.boundingBox()).height).toBe(before.height);
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await toggle.click();
  await page.getByRole('button',{name:'Edit assignment',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Edit assignment'});
  await expect(editor).toBeVisible();
  await expect(editor.getByLabel('Title')).toHaveValue('Vocabulary review');
  await expect(editor.getByText('ASSIGNED TASK')).toBeVisible();
  await editor.getByLabel('Title').fill('Unsaved');
  await editor.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(editor).toHaveCount(0);
  await expect(toggle).toBeFocused();
  expect(await page.evaluate(()=>window.homeworkCalls.filter(c=>c.args?.p_action==='edit').length)).toBe(0);
  await toggle.click();
  await page.getByRole('button',{name:'Edit assignment',exact:true}).click();
  await editor.getByLabel('Title').fill('Edited from card');
  await editor.getByRole('button',{name:'Save changes'}).click();
  await expect(page.getByRole('button',{name:'View details for Edited from card'})).toBeVisible();
  expect(await page.evaluate(()=>window.homeworkCalls.filter(c=>c.args?.p_action==='edit').length)).toBe(1);
  await verifyLayout(page);
 }
});

test('homework launches with assignment identity and displays accurate mastered warning',async({page})=>{
  await open(page,{populated:true,staff:false});
  const link=page.getByRole('link',{name:/Start homework/i});
  await expect(link).toHaveAttribute('href',/unit=1&pathway=meaning&homework=a1/);
  await open(page,{staff:true});
  await page.getByRole('button',{name:'Create your first assignment'}).click();
  await page.locator('input[name="class"][value="c1"]').check();
  const notice=page.locator('[data-hw-mastered-warning]');
  await expect(notice).toContainText('1 student has already mastered this pathway.');
  await expect(notice).toContainText('eligible for revision');
  await expect(notice).toContainText('1 recently mastered (within 14 days)');
  await page.getByRole('radio',{name:'Selected students'}).check();
  await page.getByRole('button',{name:'Choose students'}).click();
  await page.getByRole('dialog',{name:'Choose students'}).getByRole('checkbox',{name:'Example Student'}).check();
  await page.getByRole('dialog',{name:'Choose students'}).getByRole('button',{name:'Done',exact:true}).click();
  await expect(notice).toContainText('1 student has already mastered this pathway.');
});

test('exclude mastered students from the published recipient list',async({page})=>{
  await open(page);
  await page.getByRole('button',{name:'Create your first assignment'}).click();
  await page.getByLabel('Title').fill('Differentiated practice');
  await page.locator('input[name="class"][value="c1"]').check();
  await page.getByRole('button',{name:'Exclude mastered students (1)'}).click();
  await expect(page.getByRole('radio',{name:'Selected students'})).toBeChecked();
  await expect(page.locator('[data-hw-mastered-warning]')).toContainText('No selected students have already mastered');
  await page.getByLabel('Deadline (China time)').fill(new Date(Date.now()+86400000*7).toISOString().slice(0,10)+'T18:00');
  await page.getByRole('button',{name:'Preview',exact:true}).click();
  await page.getByRole('button',{name:'Publish homework',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.homeworkCalls.filter(c=>c.name==='homework_publish').map(c=>c.args.p_students))).toEqual([['s2']]);
});

test('assignment menus dismiss on outside pointer interaction without changing homework', async ({ page }) => {
  await open(page, { populated: true });
  const toggle = page.getByRole('button', { name: 'Actions for Vocabulary review' });
  const panel = toggle.locator('..').locator('.hw-card-menu-panel');
  await toggle.click();
  await expect(panel).toBeVisible();
  await page.locator('.hw-hero h1').dispatchEvent('pointerdown', { pointerType: 'mouse' });
  await expect(panel).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(panel).toBeVisible();
  await panel.dispatchEvent('pointerdown', { pointerType: 'touch' });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'View details' }).click();
  const detailToggle = page.getByRole('button', { name: 'Assignment actions' });
  const detailPanel = page.locator('#hw-manage-actions');
  await detailToggle.click();
  await expect(detailPanel).toBeVisible();
  await page.locator('.hw-hero h1').dispatchEvent('pointerdown', { pointerType: 'touch' });
  await expect(detailPanel).toBeHidden();
  await expect(detailToggle).toHaveAttribute('aria-expanded', 'false');
  await detailToggle.click();
  await detailToggle.press('Escape');
  await expect(detailPanel).toBeHidden();
  expect(await page.evaluate(() => window.homeworkCalls.filter(c => c.name === 'homework_manage').length)).toBe(0);
});

for (const width of [1440,390]) {
  test(`compact eligibility card at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:1000});
    await open(page,{populated:true,eligibilityExample:true});
    const card=page.locator('.hw-assignment-card').filter({hasText:'Unit 6 vocabulary practice'});
    await expect(card.locator('h3')).toHaveText('Unit 6 vocabulary practice');
    await expect(card.locator('.hw-card-date')).toHaveText('Wednesday 9 December');
    await expect(card.locator('.hw-recipient-count')).toContainText('15 students');
    await expect(card.locator('.hw-ring')).toContainText('53%');
    await expect(card).not.toContainText('originally assigned');
    await expect(card).not.toContainText('0 transferred');
    await expect(card).not.toContainText('0 in progress');
    await expect(card.locator('.hw-card-requirements')).toContainText('Unit 1 ·');
    await expect(card.locator('.hw-eligibility-note')).toHaveText('3 inactive students excluded ›');
    await verifyLayout(page);
    await card.locator('.hw-eligibility-note').click();
    await expect(page.locator('.hw-detail-summary')).toContainText('18 originally assigned');
    await expect(page.locator('.hw-detail-summary')).toContainText('3 inactive');
    await expect(page.locator('.hw-detail-summary')).not.toContainText('0 transferred');
  });
}

for (const width of [1440,768,390]) {
  test('confirmation system layout and keyboard focus at '+width, async ({page},info)=>{
    await page.setViewportSize({width,height:860});
    await open(page,{populated:true});
    const row=page.locator('.hw-assignment-card').filter({hasText:'Vocabulary review'});
    const trigger=row.getByRole('button',{name:'Actions for Vocabulary review'});
    await trigger.click();
    await row.getByRole('button',{name:'Close & archive assignment'}).click();
    const dialog=page.getByRole('dialog',{name:'Close & archive assignment?'});
    const cancel=dialog.getByRole('button',{name:'Cancel',exact:true});
    const confirm=dialog.getByRole('button',{name:'Close & archive',exact:true});
    await expect(cancel).toBeFocused();
    await expect(dialog.getByRole('region',{name:'Assignment summary'})).toContainText('Vocabulary review');
    await expect(dialog.getByRole('progressbar')).toHaveAttribute('max','2');
    await expect(dialog).toContainText('All existing student results');
    const bounds=await dialog.boundingBox();
    expect(bounds.width).toBeLessThanOrEqual(520);
    expect(Math.abs(bounds.x+bounds.width/2-width/2)).toBeLessThan(2);
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await expect(dialog).toHaveCSS('border-top-width','1px');
    await expect(dialog).toHaveCSS('border-top-left-radius',width<=480?'16px':'20px');
    await page.keyboard.press('Tab');await expect(confirm).toBeFocused();
    await page.keyboard.press('Tab');await expect(cancel).toBeFocused();
    await page.keyboard.press('Shift+Tab');await expect(confirm).toBeFocused();
    await page.screenshot({path:info.outputPath('archive-confirmation-'+width+'.png')});
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();await expect(trigger).toBeFocused();
    expect(await page.evaluate(()=>window.homeworkCalls.filter(c=>c.args?.p_action==='archive').length)).toBe(0);
  });
}

async function expectHomeworkContext(page, {classId='c1', query='Vocabulary review', status='Upcoming', sort='title', view='current', titles}={}) {
  await expect(page.locator('[data-hw-class]')).toHaveValue(classId);
  await expect(page.locator('[data-hw-search]')).toHaveValue(query);
  await expect(page.locator('[data-hw-filter]')).toHaveValue(status);
  await expect(page.locator('[data-hw-sort]')).toHaveValue(sort);
  await expect(page.locator('[data-hw-view="'+view+'"]')).toHaveAttribute('aria-pressed','true');
  if (titles) await expect(page.locator('.hw-board article h3')).toHaveText(titles);
}
async function selectHomeworkContext(page) {
  await page.locator('[data-hw-class]').selectOption('c1');
  await page.locator('[data-hw-search]').fill('Vocabulary review');
  await page.locator('[data-hw-filter]').selectOption('Upcoming');
  await page.locator('[data-hw-sort]').selectOption('title');
}
async function askArchive(page,title) {
  const card=page.locator('.hw-assignment-card').filter({has:page.getByRole('button',{name:'View details for '+title,exact:true})});
  await card.getByRole('button',{name:'Actions for '+title,exact:true}).click();
  await card.getByRole('button',{name:'Close & archive assignment'}).click();
}
async function archiveHomework(page,title) {
  await askArchive(page,title);
  await page.getByRole('button',{name:'Close & archive',exact:true}).click();
  await expect(page.getByText('Assignment closed and archived. Final results are available in History.')).toBeVisible();
  await expect(page.getByRole('button',{name:'View details for '+title,exact:true})).toHaveCount(0);
}
async function refreshHomework(page) {
  const before=await page.evaluate(()=>window.homeworkCalls.filter(c=>c.name==='homework_read'&&!c.args?.p_assignment).length);
  await page.getByRole('button',{name:'Refresh data'}).click();
  await expect.poll(()=>page.evaluate(()=>window.homeworkCalls.filter(c=>c.name==='homework_read'&&!c.args?.p_assignment).length)).toBe(before+1);
}
test('view state: successive archives preserve class, search, status and sort including final empty class', async ({page},info)=>{
  await page.setViewportSize({width:1440,height:900});
  await open(page,{populated:true,viewStateFixture:true,realisticClasses:true});
  await selectHomeworkContext(page);
  const titles=['Vocabulary review','Vocabulary review three','Vocabulary review two'];
  await expectHomeworkContext(page,{titles});
  await page.evaluate(()=>{window.originalClassControl=document.querySelector('[data-hw-class]');});
  await page.screenshot({path:info.outputPath('view-state-01-before.png'),fullPage:true});
  for (const [i,title] of titles.entries()) {
    await archiveHomework(page,title);
    await expectHomeworkContext(page,{titles:titles.slice(i+1)});
    expect(await page.evaluate(()=>window.originalClassControl===document.querySelector('[data-hw-class]'))).toBe(true);
    await expect(page.locator('[data-hw-class] option[value="c1"]')).toHaveCount(1);
    if(i===2) await expect(page.getByText('No matching assignments')).toBeVisible();
    await page.screenshot({path:info.outputPath(['view-state-02-after-first.png','view-state-03-after-second.png','view-state-04-final-empty.png'][i]),fullPage:true});
  }
  await page.locator('[data-hw-class]').selectOption('');
  await page.locator('[data-hw-search]').fill('');
  await page.locator('[data-hw-filter]').selectOption('');
  await expectHomeworkContext(page,{classId:'',query:'',status:'',titles:['Context practice']});
  await archiveHomework(page,'Context practice');
  await expectHomeworkContext(page,{classId:'',query:'',status:'',titles:[]});
});
test('view state: manual refresh, failed action, edit, cancel, History and detail return', async ({page})=>{
  await open(page,{populated:true,viewStateFixture:true});
  await selectHomeworkContext(page);
  const titles=['Vocabulary review','Vocabulary review three','Vocabulary review two'];
  await expectHomeworkContext(page,{titles});
  await refreshHomework(page);
  await expectHomeworkContext(page,{titles});
  await page.evaluate(()=>window.homeworkFixture.failNextRead());
  await refreshHomework(page);
  await expect(page.locator('.hw-error').filter({hasText:'The homework request could not be completed'})).toBeVisible();
  await expectHomeworkContext(page,{titles});
  await page.evaluate(()=>window.homeworkFixture.failNextAction());
  await askArchive(page,'Vocabulary review');
  await page.getByRole('button',{name:'Close & archive',exact:true}).click();
  await expect(page.getByRole('dialog')).toContainText('The homework request could not be completed');
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await expectHomeworkContext(page,{titles});
  await page.getByRole('button',{name:'View details for Vocabulary review',exact:true}).click();
  await page.getByRole('button',{name:'Assignment actions'}).click();
  await page.getByRole('button',{name:'Edit assignment',exact:true}).click();
  await page.getByLabel('Title').fill('Vocabulary review revised');
  await page.getByRole('button',{name:'Save changes'}).click();
  await expect(page.getByRole('heading',{name:'Vocabulary review revised',exact:true})).toBeVisible();
  await page.locator('[data-hw-list]').click();
  await expectHomeworkContext(page,{titles:['Vocabulary review revised',...titles.slice(1)]});
  await page.getByRole('button',{name:'View details for Vocabulary review revised',exact:true}).click();
  await page.getByRole('button',{name:'Assignment actions'}).click();
  await page.getByText('Cancel assignment',{exact:true}).click();
  await page.getByRole('button',{name:'Confirm cancellation'}).click();
  await expect(page.locator('.hw-detail-heading .hw-status')).toHaveText('Cancelled');
  await page.locator('[data-hw-list]').click();
  await expectHomeworkContext(page,{titles:titles.slice(1)});
  await page.getByRole('button',{name:'History',exact:true}).click();
  await page.locator('[data-hw-filter]').selectOption('Cancelled');
  await refreshHomework(page);
  await expectHomeworkContext(page,{view:'history',status:'Cancelled',titles:['Vocabulary review revised']});
  await page.getByRole('button',{name:'View details for Vocabulary review revised',exact:true}).click();
  await page.locator('[data-hw-list]').click();
  await expectHomeworkContext(page,{view:'history',status:'Cancelled',titles:['Vocabulary review revised']});
});
test('view state: publishing returns to previous context; a new teacher session starts with defaults', async ({page})=>{
  await open(page,{populated:true,viewStateFixture:true});
  await selectHomeworkContext(page);
  await page.getByRole('button',{name:'Create homework'}).click();
  await page.getByLabel('Title').fill('Vocabulary review published');
  await page.locator('input[name="class"][value="c1"]').check();
  await page.locator('select[name="unit"]').selectOption('2');
  await page.getByLabel('Deadline (China time)').fill(new Date(Date.now()+7*86400000).toISOString().slice(0,10)+'T18:00');
  await page.getByRole('button',{name:'Preview',exact:true}).click();
  await page.getByRole('region',{name:'Homework preview'}).getByRole('button',{name:'Publish homework'}).click();
  await expect(page.getByRole('heading',{name:'Vocabulary review published',exact:true})).toBeVisible();
  await page.locator('[data-hw-list]').click();
  await expectHomeworkContext(page,{titles:['Vocabulary review','Vocabulary review published','Vocabulary review three','Vocabulary review two']});
  await page.evaluate(()=>window.homeworkFixture.switchAccount());
  await expectHomeworkContext(page,{classId:'',query:'',status:'',sort:'due',titles:['Second teacher assignment']});
  await expect(page.locator('[data-hw-class] option[value="c2"]')).toHaveCount(0);
  await expect(page.locator('[data-hw-class] option[value="c3"]')).toHaveCount(1);
});
test('view state: returning from details restores practical list scroll position',async({page})=>{
  await page.setViewportSize({width:390,height:650});
  await open(page,{populated:true,viewStateFixture:true});
  await selectHomeworkContext(page);
  const last=page.getByRole('button',{name:'View details for Vocabulary review two',exact:true});
  await last.scrollIntoViewIfNeeded();
  const before=await page.evaluate(()=>window.scrollY);
  expect(before).toBeGreaterThan(0);
  await last.click();
  await expect(page.locator('.hw-detail-heading')).toBeVisible();
  await page.locator('[data-hw-list]').click();
  await expectHomeworkContext(page,{titles:['Vocabulary review','Vocabulary review three','Vocabulary review two']});
  await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThanOrEqual(before-10);
});
