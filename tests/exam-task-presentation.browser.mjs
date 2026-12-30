import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox']});
const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
const base='http://127.0.0.1:8765';
const profile={id:'11111111-1111-4111-8111-111111111111',role:'student',display_name:'Synthetic Learner',active:true,must_change_password:false};
await page.route('**/src/auth.js*',r=>r.fulfill({contentType:'text/javascript',body:'export async function getCurrentProfile(){return '+JSON.stringify(profile)+';}'}));
const stub='const profile='+JSON.stringify(profile)+'; const q={select(){return q},eq(){return q},single:async()=>({data:profile}),maybeSingle:async()=>({data:null}),insert:async()=>({data:null}),then(f){return Promise.resolve({data:[]}).then(f)}};export async function getSupabaseClient(){return {auth:{getUser:async()=>({data:{user:{id:profile.id}}}),getSession:async()=>({data:{session:{user:{id:profile.id},access_token:"synthetic"}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>q,rpc:async()=>({data:[]})}};';
await page.route('**/src/supabase.js*',r=>r.fulfill({contentType:'text/javascript',body:stub}));
await page.route('**/essay-writing.html',async r=>{const response=await r.fetch();await r.fulfill({response,body:(await response.text()).replace('https://tobypottas-sketch.github.io/igcse-essay-writing/','/essay-fixture/essay-app.html')});});
fs.mkdirSync('exam-task-evidence',{recursive:true});
async function capture(name,locator){await locator.waitFor({state:'visible',timeout:20000});await locator.scrollIntoViewIfNeeded();await page.waitForTimeout(300);const image=await page.screenshot({path:'exam-task-evidence/'+name+'.png'});const jpeg=await page.screenshot({type:'jpeg',quality:55});const b=jpeg.toString('base64');for(let i=0;i<b.length;i+=8000)console.log('TASK_VISUAL '+name+' '+i+' '+b.slice(i,i+8000));assert.ok(image.length>10000);}
try{
 await page.goto(base+'/email-writing-app.html');await page.locator('#examTaskSelect').selectOption({index:1});await page.locator('#examTaskLoadButton').click();await capture('01-email',page.locator('#taskDisplay .wa-exam-task'));
 await page.goto(base+'/review-writing.html');await capture('02-review',page.locator('#promptDisplay .wa-exam-task'));
 await page.goto(base+'/essay-writing.html');const frame=page.frameLocator('#practiceFrame');await frame.locator('#practiceSelect').selectOption({index:1});await frame.locator('#practiceLoadButton').click();await page.locator('#wrapperStatus').waitFor({state:'hidden'});await page.waitForTimeout(3500);await capture('03-essay',frame.locator('#taskQuestionDisplay .wa-exam-task'));
 await page.goto(base+'/tests/fixtures/writing-annotation-preview.html?mode=light');await capture('04-teacher',page.locator('.wa-exam-task').first());
}finally{await browser.close();}
