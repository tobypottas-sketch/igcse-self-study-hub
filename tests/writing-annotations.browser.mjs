import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const dir=resolve(process.cwd());
const server=createServer(async(req,res)=>{try{const p=resolve(dir,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(dir+'/'))throw Error('path');res.setHeader('Content-Type',({'.js':'text/javascript','.html':'text/html','.css':'text/css'})[extname(p)]??'application/octet-stream');res.end(await readFile(p));}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+'/tests/fixtures/writing-annotation-preview.html';
let browser;
try{
 browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
 page.on('pageerror',e=>console.error('PAGE:',e.message));page.setDefaultTimeout(7000);
 await mkdir('annotation-evidence',{recursive:true});
 const shot=async s=>{await page.screenshot({path:'annotation-evidence/'+s+'.png'});const jpeg=(await page.screenshot({type:'jpeg',quality:55})).toString('base64');for(let i=0;i<jpeg.length;i+=8000)console.log('ANNOTATION_VISUAL '+s+' '+i+' '+jpeg.slice(i,i+8000));};
 const load=async mode=>{await page.goto(url+'?mode='+mode);await page.locator('.wa-annotation-text').waitFor();await page.waitForFunction(()=>window.fixture);};
 const select=async(start,end)=>{await page.evaluate(({start,end})=>{const node=document.querySelector('.wa-annotation-text').firstChild,s=getSelection(),r=new Range();r.setStart(node,start);r.setEnd(node,end);s.removeAllRanges();s.addRange(r);document.querySelector('.wa-annotation-text').dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));},{start,end});};
 const positions=()=>page.evaluate(()=>{const el=document.querySelector('.wa-annotation-text'),n=el.firstChild,r=new Range();return Array.from({length:n.length},(_,i)=>{r.setStart(n,i);r.setEnd(n,i+1);const b=r.getBoundingClientRect();return [b.x+scrollX,b.y+scrollY,b.width,b.height];});});
 const verify=async()=>{const stats=await page.evaluate(()=>{const el=document.querySelector('.wa-annotation-text'),n=el.firstChild,r=new Range();r.selectNodeContents(n);const writing=[...r.getClientRects()];if(document.querySelector('[data-unplaced]'))throw Error('Unplaced label');const labels=[...document.querySelectorAll('.wa-code-label')].map(e=>e.getBoundingClientRect());const intersects=(a,b)=>a.left<b.right-.5&&a.right>b.left+.5&&a.top<b.bottom-.5&&a.bottom>b.top+.5;return {count:labels.length,codeCollisions:labels.flatMap((a,i)=>labels.slice(i+1).filter(b=>intersects(a,b))).length,textCollisions:labels.filter(a=>writing.some(b=>intersects(a,b))).length,text:n.data};});assert.equal(stats.codeCollisions,0);assert.equal(stats.textCollisions,0);assert.equal(stats.text,await page.evaluate(()=>fixture.text));return stats;};
 await load('empty');await shot('01-before');const before=await positions();
 const start=await page.evaluate(()=>fixture.text.indexOf('want tell'));
 await page.locator('.wa-annotation-text').evaluate(el=>el.scrollIntoView({block:'start'}));
 const drag=await page.evaluate(({start,end})=>{const n=document.querySelector('.wa-annotation-text').firstChild,r=new Range();r.setStart(n,start);r.setEnd(n,end);const b=r.getBoundingClientRect();return {x:b.left+.2,y:b.top+b.height/2,end:b.right-.2};},{start,end:start+9});
 await page.mouse.move(drag.x,drag.y);await page.mouse.down();await page.mouse.move(drag.end,drag.y,{steps:12});await page.mouse.up();
 assert.equal(await page.evaluate(()=>getSelection().toString()),'want tell');await page.locator('.wa-annotation-pop').waitFor({state:'visible'});await shot('02-selection');
 await page.getByRole('button',{name:'Red',exact:true}).click();await shot('03-codes');
 await page.locator('.wa-annotation-pop').getByRole('button',{name:'WM — Word Missing'}).click();await page.getByRole('button',{name:'Annotation comment'}).click();await page.getByRole('textbox',{name:'Short teacher comment'}).fill('What word is missing?');await shot('04-comment-editor');await page.getByRole('button',{name:'Save comment'}).click();
 // A genuine click on ordinary writing must dismiss rather than reopen
 // a collapsed insertion popup. Applied colour, code and comment stay saved.
 const plain=await page.evaluate(()=>{const n=document.querySelector('.wa-annotation-text').firstChild,r=new Range(),i=n.data.indexOf('photography club');r.setStart(n,i);r.setEnd(n,i+1);const b=r.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2};});
 await page.mouse.click(plain.x,plain.y);await page.locator('.wa-annotation-pop').waitFor({state:'hidden'});
 await page.locator('.wa-code-label').click();await page.locator('.wa-annotation-pop').waitFor({state:'visible'});
 const blank=await page.locator('.wa-annotation-text').boundingBox();await page.mouse.click(blank.x+blank.width-5,plain.y);await page.locator('.wa-annotation-pop').waitFor({state:'hidden'});
 await page.locator('.wa-code-label').click();await page.locator('.wa-annotation-pop').waitFor({state:'visible'});
 await page.getByRole('heading',{name:'Teacher assessment',exact:true}).click();await page.locator('.wa-annotation-pop').waitFor({state:'hidden'});
 await page.getByText('Annotations saved. Private draft.').waitFor();assert.equal((await page.evaluate(()=>fixture.draft())).annotations[0].comment,'What word is missing?');await page.evaluate(()=>scrollTo(0,0));assert.deepEqual(await positions(),before);
 await page.reload();await page.locator('.wa-code-label').waitFor();await page.locator('.wa-code-label').click();await page.locator('.wa-annotation-pop').getByRole('button',{name:'Gr — Grammar'}).click();await page.getByRole('button',{name:'No code'}).click();await page.getByRole('button',{name:'Annotation comment'}).click();await page.getByRole('button',{name:'Remove comment'}).click();await page.getByRole('button',{name:'Remove',exact:true}).click();await page.getByRole('button',{name:'Undo',exact:true}).click();await page.getByText('Annotations saved. Private draft.').waitFor();
 // Exercise all ten codes, exact character and punctuation anchors, and a failed save.
 const codes=['WW','Sp','T','Gr','WM','WO','P','Cap','//','/'];
 const meanings=['Wrong Word','Spelling','Tense','Grammar','Word Missing','Word Order','Punctuation','Capitalisation','New Paragraph','New Sentence'];
 for(let i=0;i<codes.length;i++){
   const pos=await page.evaluate(i=>fixture.text.indexOf('On saturday')+i,i);
   await select(pos,pos+1);await page.getByRole('button',{name:'Yellow',exact:true}).click();
   await page.locator('.wa-annotation-pop').getByRole('button',{name:codes[i]+' — '+meanings[i],exact:true}).click();
   await page.getByRole('button',{name:'Dismiss annotation toolbar'}).click();
 }
 await page.getByText('Annotations saved. Private draft.').waitFor();
 assert.equal((await page.evaluate(()=>fixture.draft())).annotations.filter(a=>a.code).length,10);
 // Selection over a paragraph break and an insertion anchor.
 const [a,b]=await page.evaluate(()=>[fixture.text.indexOf('likes it too.'),fixture.text.indexOf('On saturday')]);
 await select(a,b);await page.getByRole('button',{name:'Red',exact:true}).click();await page.getByRole('button',{name:'Dismiss annotation toolbar'}).click();
 await page.getByText('Annotations saved. Private draft.').waitFor();
 assert.ok((await page.evaluate(()=>fixture.draft())).annotations.some(a=>a.quote.includes('\n\n')));
 await page.evaluate(()=>window.failSave=true);
 const pos=await page.evaluate(()=>fixture.text.indexOf('Last week'));
 await select(pos,pos);await page.getByRole('button',{name:'Annotate selection or insertion point'}).click();await page.getByRole('button',{name:'Red',exact:true}).click();await page.locator('.wa-annotation-pop').getByRole('button',{name:'WM — Word Missing',exact:true}).click();await page.getByRole('button',{name:'Dismiss annotation toolbar'}).click();
 await page.getByText('Annotations not saved. Use Save draft to retry.').waitFor();
 await page.evaluate(()=>window.failSave=false);await page.getByRole('button',{name:'Save draft',exact:true}).click();await page.getByText('Annotations saved. Private draft.').waitFor();
 assert.ok((await page.evaluate(()=>fixture.draft())).annotations.some(a=>a.start===a.end&&a.code==='WM'));
 
 // UW, overlapping feedback, server-confirmed return and unchanged student text.
 await page.evaluate(()=>sessionStorage.clear());
 await load('empty');
 const uwStart=await page.evaluate(()=>fixture.text.indexOf('returned back')+'returned '.length);
 await select(uwStart,uwStart+4);
 await page.locator('.wa-annotation-pop').getByRole('button',{name:'UW — Unnecessary word(s)'}).click();
 await page.getByRole('button',{name:'Annotation comment'}).click();
 await page.getByRole('textbox',{name:'Short teacher comment'}).fill('Returned already means went back.');
 await page.getByRole('button',{name:'Save comment'}).click();
 await page.getByRole('button',{name:'Dismiss annotation toolbar'}).click();
 await select(uwStart-9,uwStart+4);
 await page.locator('.wa-annotation-pop').getByRole('button',{name:'WW — Wrong Word'}).click();
 await page.getByRole('button',{name:'Annotation comment'}).click();
 await page.getByRole('textbox',{name:'Short teacher comment'}).fill('Choose a precise expression.');
 await page.getByRole('button',{name:'Save comment'}).click();
 await page.getByRole('button',{name:'Dismiss annotation toolbar'}).click();
 await page.getByText('Annotations saved. Private draft.').waitFor();
 assert.equal(await page.locator('.wa-annotation-strike').count(),1);
 const original=await page.locator('.wa-annotation-text').textContent();
 await page.locator('input[name=content][value="5"]').check();
 await page.locator('input[name=language][value="7"]').check();
 await page.locator('textarea[name=strengths]').fill('Clear description.');
 await page.locator('textarea[name=priorities]').fill('Avoid unnecessary words.');
 await page.locator('textarea[name=nextSteps]').fill('Read your writing aloud.');
 await page.getByRole('button',{name:'Save draft'}).click();
 await page.getByText('Draft saved. Not yet visible to the student.').waitFor();
 await page.reload();await page.getByText('Draft',{exact:true}).waitFor();
 assert.equal(await page.locator('.wa-annotation-strike').count(),1);
 await page.evaluate(()=>window.failSave=true);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Return marked work'}).click();
 await page.getByText('Returning…',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Returning…'}).isDisabled(),true);
 await page.getByText('Could not confirm return.',{exact:false}).waitFor();
 assert.equal((await page.evaluate(()=>fixture.draft())).released,false);
 await page.evaluate(()=>window.failSave=false);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Return marked work'}).click();
 await page.getByText('Returning…',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Returning…'}).evaluate(el=>el.click());
 await page.locator('.wa-returned').waitFor();
 assert.equal(await page.evaluate(()=>window.returnCalls),2);
 assert.equal(await page.locator('.wa-returned time').getAttribute('datetime'),'2027-01-02T02:00:00Z');
 await page.reload();await page.locator('.wa-returned').waitFor();assert.equal(await page.locator('.wa-annotation-text').textContent(),original);
 await page.screenshot({path:'annotation-evidence/teacher-returned-1440.png'});
 await load('returned-student');
 assert.equal(await page.getByRole('heading',{name:'Teacher comments (2)'}).count(),1);
 assert.equal(await page.locator('.wa-annotation-text').textContent(),original);
 assert.equal(await page.locator('.wa-annotation-strike').count(),1);
 await page.getByRole('button',{name:/UW — Unnecessary word/}).first().click();
 assert.equal(await page.locator('.wa-comment-entry[aria-current=true]').count(),1);
 await page.locator('.wa-comment-entry').first().click();
 assert.ok(await page.locator('.wa-annotation-highlight.selected').count());
 assert.equal(await page.locator('.wa-comment-body').count(),2);
 await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'annotation-evidence/student-returned-1440.png'});
 await page.setViewportSize({width:720,height:900});await verify();await page.setViewportSize({width:1440,height:900});
 await load('light');await page.locator('.wa-annotation-text').evaluate(el=>el.scrollIntoView({block:'start'}));await shot('05-light');await verify();
 await load('dense');await page.locator('.wa-code-label').nth(28).waitFor();assert.equal((await verify()).count,29);await page.locator('.wa-annotation-text').evaluate(el=>el.scrollIntoView({block:'start'}));await shot('06-dense');
 await load('adjacent');await page.locator('.wa-code-label').nth(37).waitFor();assert.equal((await verify()).count,38);await page.locator('.wa-annotation-text').evaluate(el=>el.scrollIntoView({block:'start'}));await shot('07-multiline-adjacent');
 await load('dense');await page.locator('.wa-code-label').nth(28).waitFor();await page.locator('.wa-annotation-text').evaluate(el=>el.scrollIntoView({block:'start'}));
 await page.locator('.wa-code-label').filter({hasText:'WM'}).filter({has:page.locator('.wa-comment-icon')}).click();await shot('08-insertion');await page.getByRole('button',{name:'Dismiss annotation toolbar'}).click();
 const shown=await positions();await page.getByRole('button',{name:'Hide annotations'}).click();assert.deepEqual(await positions(),shown);await page.locator('.wa-annotation-text').evaluate(el=>el.scrollIntoView({block:'start'}));await shot('12-hidden');await page.getByRole('button',{name:'Show annotations'}).click();await verify();
 for(const width of [1100,850,720]){await page.setViewportSize({width,height:900});await page.waitForTimeout(100);await verify();const p=await positions();await page.getByRole('button',{name:'Hide annotations'}).click();assert.deepEqual(await positions(),p);await page.getByRole('button',{name:'Show annotations'}).click();await shot('responsive-'+width);}
 await page.setViewportSize({width:1440,height:900});
 await page.locator('.wa-annotation-text').evaluate(el=>el.style.fontFamily='Georgia, serif');await page.waitForTimeout(100);await verify();
 await page.locator('.wa-annotation-text').evaluate(el=>el.style.fontFamily='system-ui');await page.waitForTimeout(100);await verify();
 // Over 180 single-character and insertion-point annotations: no substituted
 // markers, omitted controls, overlapping code boxes or reflow, even at narrow widths.
 await load('crowded');await page.locator('.wa-code-label').nth(179).waitFor();
 for(const width of [1440,1100,720]){
   await page.setViewportSize({width,height:900});await page.waitForTimeout(120);
   assert.equal((await verify()).count,180);
   assert.ok((await page.locator('.wa-code-label').allTextContents()).every(v=>v==='Cap'));assert.equal(await page.locator('.wa-code-label .wa-comment-icon').count(),180);
   const p=await positions();await page.getByRole('button',{name:'Hide annotations'}).click();assert.deepEqual(await positions(),p);
   await page.getByRole('button',{name:'Show annotations'}).click();assert.equal((await verify()).count,180);
 }
 await page.setViewportSize({width:1440,height:900});
 await load('student');await verify();await page.locator('.wa-annotation-text').evaluate(el=>el.scrollIntoView({block:'start'}));await shot('09-student');await page.locator('.wa-code-label').filter({hasText:'WW'}).filter({has:page.locator('.wa-comment-icon')}).last().click();assert.equal(await page.locator('.wa-comment-entry[aria-current=true]').count(),1);await shot('10-student-comment');
 await page.locator('.wa-annotation-text').click({position:{x:5,y:5}});await page.locator('.wa-annotation-pop').waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Marking codes',exact:true}).click();await shot('11-reference');
 console.log('PASS: Chrome actual shared workspace/feedback renderer, selection, save/reopen, code/comment edit/removal, undo, dense geometry, text integrity, responsive geometry and student read-only display.');
}finally{await browser?.close();server.close();}
