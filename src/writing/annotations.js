// Coordinates are Unicode code-point offsets in the immutable original response,
// not HTML, DOM offsets or UTF-16 indices. Quote checking fails closed.
export const MARKING_CODES=Object.freeze({WW:'Wrong Word',Sp:'Spelling',T:'Tense',Gr:'Grammar',WM:'Word Missing',WO:'Word Order',P:'Punctuation',Cap:'Capitalisation','//':'New Paragraph','/':'New Sentence',UW:'Unnecessary word(s)'});
export const ANNOTATION_LIMIT=300;
export const COMMENT_LIMIT=240;
const chars=s=>Array.from(s);
export function codePointOffset(text,utf16){return chars(text.slice(0,utf16)).length;}
export function utf16Offset(text,offset){return chars(text).slice(0,offset).join('').length;}
export function overlaps(a,b){return a.start===a.end?b.start===b.end?a.start===b.start:b.start<a.start&&a.start<b.end:b.start===b.end?a.start<b.start&&b.start<a.end:a.start<b.end&&b.start<a.end;}
export function validateAnnotations(value,text){
 if(!Array.isArray(value)||value.length>ANNOTATION_LIMIT)throw Error('Too many annotations.');
 const points=chars(text),ids=new Set(),accepted=[];
 for(const a of value){
  if(!a||Object.keys(a).sort().join(',')!=='code,color,comment,end,id,quote,start'||typeof a.id!=='string'||!/^[0-9a-f-]{36}$/i.test(a.id)||ids.has(a.id)||!Number.isInteger(a.start)||!Number.isInteger(a.end)||a.start<0||a.end<a.start||a.end>points.length||a.quote!==points.slice(a.start,a.end).join('')||!['yellow','red'].includes(a.color)||!(a.code===null||Object.hasOwn(MARKING_CODES,a.code))||typeof a.comment!=='string'||chars(a.comment).length>COMMENT_LIMIT||(a.code==='UW'&&a.start===a.end))throw Error('Annotation does not match the original writing or is invalid.');
  ids.add(a.id);accepted.push({...a});
 }
 return accepted;
}
export function annotationFor(text,start,end,color='yellow'){
 return {id:crypto.randomUUID(),start,end,quote:chars(text).slice(start,end).join(''),color,code:null,comment:''};
}
const CSS=`
.wa-annotation-controls{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:0 0 4px;font:500 12px/1.4 system-ui;color:#45616e}
.wa-annotation-controls button,.wa-annotation-pop button{font:600 12px/1.2 system-ui;color:#103440;background:white;border:1px solid #dce6e8;border-radius:7px;padding:6px 9px;cursor:pointer}
.wa-annotation-controls button:first-child{width:138px;flex:0 0 138px;white-space:nowrap}
.wa-annotation-controls button:disabled,.wa-annotation-pop button:disabled{opacity:.45;cursor:default}
.wa-annotation-controls button:focus-visible,.wa-annotation-pop button:focus-visible,.wa-code-label:focus-visible{outline:3px solid #2e73d6;outline-offset:2px}
.wa-annotation-paper{position:relative;isolation:isolate;padding:10px 0 0;min-width:0}
.wa-annotation-text{position:relative;z-index:1;white-space:pre-wrap;overflow-wrap:anywhere;font:400 16px/2.65 system-ui;color:#103440;user-select:text;cursor:text}
.wa-annotation-layer{position:absolute;inset:0;pointer-events:none;z-index:0}
.wa-annotation-labels{position:absolute;inset:0;pointer-events:none;z-index:2}
.wa-annotation-highlight{position:absolute;border-radius:3px;background:#ffec9b;pointer-events:none}
.wa-annotation-highlight.red{background:#ffd6d2}
.wa-annotation-highlight.insertion{border-radius:1px;min-width:2px}
.wa-code-label{position:absolute;pointer-events:auto;color:#8b3d35;font:800 11px/11px system-ui;background:#fff9f5;border:0;padding:0 2px;border-radius:2px;white-space:nowrap;cursor:pointer;box-shadow:none;min-width:0}
.wa-comment-icon{display:inline-block;width:10px;height:10px;margin-left:3px;vertical-align:-1px;overflow:visible}
.wa-annotation-highlight.uw{background:transparent}
.wa-annotation-strike{position:absolute;height:1.5px;background:#c33232;pointer-events:none}
.wa-annotation-highlight.selected{outline:2px solid #087f83;outline-offset:1px}
.wa-comment-panel{margin:0 0 18px;white-space:normal}
.wa-comment-panel h3{margin:0 0 10px;font-size:1.12rem}
.wa-comment-list{display:grid;gap:8px;list-style:none;margin:0;padding:0}
.wa-comment-entry{width:100%;text-align:left;display:grid;gap:5px;padding:10px 12px;border:1px solid #dce6e8;border-radius:10px;background:#fff;color:#103440;cursor:pointer;font:inherit;overflow-wrap:anywhere}
.wa-comment-entry:hover,.wa-comment-entry[aria-current=true]{border-color:#087f83;background:#e8f6f4}
.wa-comment-entry:focus-visible{outline:3px solid #2e73d6;outline-offset:2px}
.wa-comment-code{font-size:.8rem;font-weight:750;color:#83550b}
.wa-comment-quote{font-size:.84rem;color:#45616e;font-style:italic;white-space:pre-wrap}
.wa-comment-body{font-size:.9rem;line-height:1.5;white-space:pre-wrap}
.wa-code-label.yellow{color:#83550b;background:#fff8df}
.wa-code-leader{position:absolute;width:1px;background:#8b3d35;opacity:.48;transform-origin:top left;pointer-events:none}
.wa-annotation-pop{position:fixed;z-index:20000;width:max-content;max-width:min(360px,calc(100vw - 16px));box-sizing:border-box;background:white;color:#103440;border:1px solid #dce6e8;border-radius:12px;box-shadow:0 8px 28px #153b4826;padding:9px;font:500 13px/1.45 system-ui}
.wa-annotation-pop[hidden],.wa-annotation-layer[hidden],.wa-annotation-labels[hidden]{display:none}
.wa-annotation-pop-row{display:flex;gap:5px;align-items:center;flex-wrap:wrap}
.wa-annotation-pop-row+.wa-annotation-pop-row{margin-top:7px}
.wa-annotation-pop button[aria-pressed=true]{border-color:#087f83;box-shadow:0 0 0 1px #087f83;background:#e8f6f4}
.wa-annotation-pop .wa-highlight-yellow{background:#ffec9b}
.wa-annotation-pop .wa-highlight-red{background:#ffd6d2}
.wa-annotation-pop .wa-remove{color:#8b3d35}
.wa-annotation-pop textarea{display:block;width:100%;box-sizing:border-box;margin:6px 0;border:1px solid #dce6e8;border-radius:8px;padding:8px;font:inherit;resize:vertical}
.wa-annotation-pop p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}
.wa-annotation-reference{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;margin:6px 0}
.wa-annotation-reference div{display:flex;gap:8px}.wa-annotation-reference dt{font-weight:800;min-width:24px}.wa-annotation-reference dd{margin:0}
.wa-released-grid{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);align-items:start;gap:22px}
.wa-released-assessment{position:relative;align-self:start;padding:18px;background:#fff;border:1px solid #dce6e8;border-radius:12px;color:#103440}
.wa-released-assessment h3{margin:0 0 12px;font-size:1.12rem}
.wa-released-assessment .wa-released-marks{padding:12px;border-radius:8px;background:#def3e8;color:#17603f;margin:0 0 16px}
.wa-released-assessment .wa-released-detail{margin:12px 0;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
.wa-released-assessment .wa-released-detail strong{display:block;font-size:.88rem;margin-bottom:3px}
.wa-released-assessment .wa-released-date{font-size:.82rem;color:#45616e;margin-top:14px}
@media(max-width:850px){.wa-released-grid{grid-template-columns:1fr}.wa-released-assessment{position:static}}

`;
function installStyle(doc){if(doc.getElementById('wa-annotation-style'))return;const style=doc.createElement('style');style.id='wa-annotation-style';style.textContent=CSS;doc.head.append(style);}
function button(doc,label,action,attrs={}){const b=doc.createElement('button');b.type='button';b.textContent=label;for(const [k,v] of Object.entries(attrs))b.setAttribute(k,v);b.addEventListener('click',action);return b;}
// All geometry is obtained from Range.getClientRects on ONE original text node.
// Overlay labels and highlights never participate in text layout.
export function mountWritingAnnotations(host,{text,annotations=[],editable=false,onChange=()=>{},commentHost=null}){
 const doc=host.ownerDocument,win=doc.defaultView;installStyle(doc);
 let current=validateAnnotations(annotations,text),undo=[],active=null,selection=null,hidden=false,editing=editable,disposed=false,commentOpen=false,selectedComment=null;
 const controls=doc.createElement('div');controls.className='wa-annotation-controls';
 const paper=doc.createElement('div');paper.className='wa-annotation-paper';
 const highlights=doc.createElement('div');highlights.className='wa-annotation-layer';highlights.setAttribute('aria-hidden','true');
 const original=doc.createElement('div');original.className='wa-annotation-text';original.tabIndex=0;const node=doc.createTextNode(text);original.append(node);
 const labels=doc.createElement('div');labels.className='wa-annotation-labels';
 paper.append(highlights,original,labels);
 const pop=doc.createElement('div');pop.className='wa-annotation-pop';pop.hidden=true;pop.setAttribute('role','dialog');pop.setAttribute('aria-label','Writing annotation');doc.body.append(pop);
 const show=button(doc,'Hide annotations',()=>{hidden=!hidden;show.textContent=hidden?'Show annotations':'Hide annotations';show.setAttribute('aria-pressed',String(hidden));highlights.hidden=labels.hidden=hidden;close();if(!hidden)draw();});
 const saveState=doc.createElement('span');saveState.setAttribute('role','status');
 const undoButton=button(doc,'Undo',()=>{if(!editing||!undo.length)return;current=undo.pop();onChange(get());close();draw();renderComments();});
 const selectButton=button(doc,'Annotate selection',()=>openSelection(),{'aria-label':'Annotate selection or insertion point'});
 const reference=button(doc,'Marking codes',()=>{close();pop.hidden=false;pop.replaceChildren();const title=doc.createElement('strong');title.textContent='Departmental marking codes';const list=doc.createElement('dl');list.className='wa-annotation-reference';for(const [code,meaning] of Object.entries(MARKING_CODES)){const row=doc.createElement('div'),dt=doc.createElement('dt'),dd=doc.createElement('dd');dt.textContent=code;dd.textContent=meaning;row.append(dt,dd);list.append(row);}pop.append(title,list,button(doc,'Close',close));position(reference.getBoundingClientRect());});
 controls.append(show,reference,undoButton,selectButton,saveState);host.replaceChildren(controls,paper);
 const get=()=>structuredClone(current);
 function updateCommentSelection(scroll=false){
  if(!commentHost)return;
  for(const entry of commentHost.querySelectorAll('[data-comment-id]')){
   const selected=entry.dataset.commentId===selectedComment;
   entry.setAttribute('aria-current',String(selected));
   if(selected&&scroll)entry.scrollIntoView({block:'nearest'});
  }
 }
 function showComment(a,{scroll=false}={}){
  if(!commentHost||!a.comment.trim())return false;
  selectedComment=a.id;close();draw();updateCommentSelection(scroll);return true;
 }
 function renderComments(){
  if(!commentHost)return;
  const comments=current.filter(a=>a.comment.trim()).sort((a,b)=>a.start-b.start||a.end-b.end||a.id.localeCompare(b.id));
  commentHost.replaceChildren();
  const heading=doc.createElement('h3');heading.textContent='Teacher comments ('+comments.length+')';commentHost.append(heading);
  if(!comments.length){const empty=doc.createElement('p');empty.textContent='No inline comments attached.';commentHost.append(empty);return;}
  const list=doc.createElement('ul');list.className='wa-comment-list';
  for(const a of comments){
   const li=doc.createElement('li');
   const entry=button(doc,'',()=>{
    if(hidden)show.click();
    selectedComment=a.id;close();draw();updateCommentSelection();
    labels.querySelector('[data-annotation-id="'+a.id+'"]')?.scrollIntoView({block:'center'});
   },{class:'wa-comment-entry','data-comment-id':a.id,'aria-current':'false'});
   for(const [className,value] of [['wa-comment-code',a.code?a.code+' — '+MARKING_CODES[a.code]:'Teacher highlight'],['wa-comment-quote',a.quote?'“'+a.quote+'”':'Insertion point'],['wa-comment-body',a.comment]]){
    const span=doc.createElement('span');span.className=className;span.textContent=value;entry.append(span);
   }
   li.append(entry);list.append(li);
  }
  commentHost.append(list);updateCommentSelection();
 }
 function activate(a){
  if(hidden)return;
  if(!editing&&showComment(a,{scroll:true}))return;
  active=a.id;selection=null;commentOpen=false;toolbar();
 }
 function addBubble(label){
  const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 12 12');svg.setAttribute('class','wa-comment-icon');svg.setAttribute('aria-hidden','true');
  const path=doc.createElementNS(svg.namespaceURI,'path');path.setAttribute('d','M2 1.5h8v6H6l-3 3v-3H2z');path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.4');path.setAttribute('stroke-linejoin','round');svg.append(path);label.append(svg);
 }
 const updateControls=()=>{undoButton.hidden=selectButton.hidden=!editing;undoButton.disabled=!undo.length;};
 function rects(a){
  const range=doc.createRange(),start=utf16Offset(text,a.start),end=utf16Offset(text,a.end);range.setStart(node,start);range.setEnd(node,end);
  const rs=[...range.getClientRects()].filter(r=>r.height>0);
  if(!rs.length&&start===end&&text.length){const before=start>0;range.setStart(node,before?start-1:start);range.setEnd(node,before?start:start+1);const r=range.getBoundingClientRect();if(r.height)rs.push({left:before?r.right:r.left,right:before?r.right:r.left,top:r.top,bottom:r.bottom,width:0,height:r.height});}
  return rs;
 }
 let hits=[];
 function draw(){
  if(disposed||!paper.isConnected)return;highlights.replaceChildren();labels.replaceChildren();hits=[];updateControls();
  const bounds=paper.getBoundingClientRect(),width=bounds.width,lines=[];if(hidden||width<=0)return;
  for(const a of current){
   const rs=rects(a);if(!rs.length)continue;
   for(const r of rs){const mark=doc.createElement('span');mark.className='wa-annotation-highlight '+a.color+(a.code==='UW'?' uw':'')+(a.start===a.end?' insertion':'')+(a.id===selectedComment?' selected':'');Object.assign(mark.style,{left:(r.left-bounds.left)+'px',top:(r.top-bounds.top)+'px',width:Math.max(2,r.width)+'px',height:r.height+'px'});highlights.append(mark);if(a.code==='UW'&&r.width>0){const strike=doc.createElement('span');strike.className='wa-annotation-strike';Object.assign(strike.style,{left:(r.left-bounds.left)+'px',top:(r.top-bounds.top+r.height*.53)+'px',width:r.width+'px'});labels.append(strike);}hits.push({a,r});}
   const r=rs[0],x=r.left-bounds.left,y=r.top-bounds.top;
   const label=button(doc,a.code??'·',()=>activate(a),{'aria-label':[a.code? a.code+' — '+MARKING_CODES[a.code]:'Highlighted text',a.comment?'Written teacher comment attached':''].filter(Boolean).join(', '),title:a.code?MARKING_CODES[a.code]:'Highlight',class:'wa-code-label '+a.color,'data-annotation-id':a.id});
   if(a.comment)addBubble(label);
   labels.append(label);
   let line=lines.find(l=>Math.abs(l.y-y)<2);if(!line){line={y,items:[]};lines.push(line);}
   line.items.push({label,x,w:Math.max(6,label.getBoundingClientRect().width),a});
  }
  // Ordinary markings use nearest free intervals in two fixed lanes. If
  // fragmentation or extreme density prevents placement, repack the entire
  // line in balanced lanes. Only the overlay labels may condense horizontally;
  // the exact code remains visible and the original writing never reflows.
  for(const line of lines){
   const items=line.items.sort((a,b)=>a.x-b.x||a.a.start-b.a.start);
   const lanes=[[],[]];
   let placements=[];
   for(const item of items){
    let best=null;
    for(let lane=0;lane<lanes.length;lane++){
     const occupied=lanes[lane].sort((a,b)=>a[0]-b[0]);let left=0;
     for(const [s,e] of [...occupied,[width,width]]){
      if(s-left>=item.w){const px=Math.max(left,Math.min(item.x,s-item.w)),cost=Math.abs(px-item.x)+lane*6;if(!best||cost<best.cost)best={px,lane,cost};}
      left=Math.max(left,e+2);
     }
    }
    if(!best){placements=[];break;}
    lanes[best.lane].push([best.px,best.px+item.w]);
    placements.push({item,px:best.px,lane:best.lane,scale:1});
   }
   if(placements.length!==items.length){
    const balanced=[[],[]],totals=[0,0];
    for(const item of items){const lane=totals[0]<=totals[1]?0:1;balanced[lane].push(item);totals[lane]+=item.w;}
    for(let lane=0;lane<2;lane++){
     const group=balanced[lane];if(!group.length)continue;
     const gap=Math.min(2,width/(Math.max(1,group.length)*5));
     const scale=Math.min(1,Math.max(0,(width-gap*(group.length-1))/totals[lane]));
     let right=0,remaining=totals[lane]*scale+gap*(group.length-1);
     for(const item of group){
      const w=item.w*scale;
      const px=Math.max(right,Math.min(item.x,width-remaining));
      placements.push({item,px,lane,scale});
      right=px+w+gap;remaining-=w+gap;
     }
    }
   }
   for(const {item,px,lane,scale} of placements){
    const top=line.y-12-lane*11;
    Object.assign(item.label.style,{left:px+'px',top:top+'px',transformOrigin:'top left',transform:scale<1?'scaleX('+scale+')':''});
    if(lane||Math.abs(px-item.x)>3){const leader=doc.createElement('span');leader.className='wa-code-leader';const dx=item.x-px,dy=line.y-(top+11);Object.assign(leader.style,{left:px+'px',top:(top+11)+'px',height:Math.hypot(dx,dy)+'px',transform:'rotate('+(-Math.atan2(dx,dy))+'rad)'});labels.prepend(leader);}
   }
  }
 }
 function position(r){if(!r)return;pop.style.left=Math.max(8,Math.min(r.left,win.innerWidth-pop.offsetWidth-8))+'px';let top=r.top-pop.offsetHeight-8;if(top<8)top=Math.min(win.innerHeight-pop.offsetHeight-8,r.bottom+8);pop.style.top=Math.max(8,top)+'px';}
 function close(){pop.hidden=true;active=null;selection=null;commentOpen=false;}
 function change(next){try{next=validateAnnotations(next,text);}catch(err){const p=doc.createElement('p');p.setAttribute('role','alert');p.textContent=err.message;pop.append(p);return false;}undo.push(get());if(undo.length>50)undo.shift();current=next;onChange(get());draw();renderComments();return true;}
 function apply(patch){if(!editing)return;let a=current.find(x=>x.id===active);if(!a){if(!selection)return;a=annotationFor(text,selection.start,selection.end,patch.color??'yellow');}
  const next={...a,...patch};if(change([...current.filter(x=>x.id!==a.id),next])){active=next.id;selection=null;win.getSelection()?.removeAllRanges();toolbar();}}
 function toolbar(){
  const a=current.find(x=>x.id===active),anchor=a??selection;if(!anchor)return;pop.replaceChildren();pop.hidden=false;
  if(editing){const row=doc.createElement('div');row.className='wa-annotation-pop-row';
   for(const color of ['yellow','red'])row.append(button(doc,color==='yellow'?'Yellow':'Red',()=>apply({color}),{class:'wa-highlight-'+color,'aria-pressed':String(a?.color===color)}));
   row.append(button(doc,'💬',()=>{commentOpen=!commentOpen;toolbar();},{'aria-label':'Annotation comment'}));
   if(a)row.append(button(doc,'Remove',()=>{change(current.filter(x=>x.id!==a.id));close();},{class:'wa-remove'}));
   row.append(button(doc,'×',close,{'aria-label':'Dismiss annotation toolbar'}));pop.append(row);
   const codes=doc.createElement('div');codes.className='wa-annotation-pop-row';
   for(const [code,meaning] of Object.entries(MARKING_CODES))codes.append(button(doc,code,()=>apply({code}),{title:meaning,'aria-label':code+' — '+meaning,'aria-pressed':String(a?.code===code)}));
   if(a?.code)codes.append(button(doc,'No code',()=>apply({code:null})));pop.append(codes);
   if(commentOpen){const area=doc.createElement('textarea');area.value=a?.comment??'';area.maxLength=COMMENT_LIMIT;area.rows=2;area.setAttribute('aria-label','Short teacher comment');pop.append(area,button(doc,'Save comment',()=>{commentOpen=false;apply({comment:area.value});}));if(a?.comment)pop.append(button(doc,'Remove comment',()=>{commentOpen=false;apply({comment:''});}));}
  }else{const title=doc.createElement('strong');title.textContent=a?.code? a.code+' — '+MARKING_CODES[a.code]:'Teacher highlight';pop.append(title);if(a?.comment){const p=doc.createElement('p');p.textContent=a.comment;pop.append(p);}pop.append(button(doc,'Close',close));}
  const r=rects(anchor)[0];position(r); 
 }
 function openSelection(){if(!editing||hidden)return;const s=win.getSelection();if(!s?.rangeCount)return;const r=s.getRangeAt(0);if(r.startContainer!==node||r.endContainer!==node)return;const start=codePointOffset(text,r.startOffset),end=codePointOffset(text,r.endOffset);selection={start,end};active=null;commentOpen=false;toolbar();}
 function pointerup(event){if(hidden)return;const s=win.getSelection();if(s&&!s.isCollapsed){openSelection();return;}const hit=current.flatMap(a=>rects(a).map(r=>({a,r}))).find(({r})=>event.clientX>=r.left-2&&event.clientX<=r.right+2&&event.clientY>=r.top&&event.clientY<=r.bottom);if(hit){const matching=hits.filter(({r})=>event.clientX>=r.left-2&&event.clientX<=r.right+2&&event.clientY>=r.top&&event.clientY<=r.bottom);const chosen=matching.find(({a})=>a.code==='UW')??matching.find(({a})=>a.comment)??hit;activate(chosen.a);}else close();}
 const abort=new AbortController(),signal=abort.signal;
 original.addEventListener('pointerup',pointerup,{signal});original.setAttribute('aria-label','Original writing. Use arrow keys to move a caret, Shift plus arrow keys to select, and Enter to annotate.');
 original.addEventListener('keydown',event=>{
  if(!editing||hidden)return;
  const s=win.getSelection();
  if(event.key==='Enter'){event.preventDefault();openSelection();return;}
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  const base=s?.anchorNode===node?codePointOffset(text,s.anchorOffset):0;
  const focus=s?.focusNode===node?codePointOffset(text,s.focusOffset):base;
  const next=event.key==='Home'?0:event.key==='End'?chars(text).length:Math.max(0,Math.min(chars(text).length,focus+(event.key==='ArrowLeft'?-1:1)));
  s.setBaseAndExtent(node,utf16Offset(text,event.shiftKey?base:next),node,utf16Offset(text,next));
  if(event.shiftKey)openSelection();else close();
 },{signal});
 pop.addEventListener('pointerdown',event=>{if(event.target.closest('button'))event.preventDefault();},{signal});
 controls.addEventListener('pointerdown',event=>{if(event.target===selectButton)event.preventDefault();},{signal});
 // A plain click on writing/whitespace dismisses the old popup. Pointerup
 // opens only a fresh non-collapsed selection or an existing annotation.
 // For an insertion point, position the caret and use Annotate selection or Enter.
 doc.addEventListener('pointerdown',event=>{if(!pop.contains(event.target)&&event.target!==selectButton)close();},{signal});
 doc.addEventListener('keydown',event=>{if(event.key==='Escape'&&!pop.hidden){const focused=pop.contains(doc.activeElement);close();if(focused)original.focus({preventScroll:true});}},{signal});
 const refresh=()=>{draw();if(!pop.hidden&&(active||selection))position(rects(current.find(a=>a.id===active)??selection)[0]);};
 win.addEventListener('resize',refresh,{signal});win.addEventListener('scroll',()=>{if(!pop.hidden){if(active||selection)position(rects(current.find(a=>a.id===active)??selection)[0]);else close();}},{capture:true,signal});
 const ro=new ResizeObserver(refresh);ro.observe(original);doc.fonts?.ready.then(refresh);doc.fonts?.addEventListener('loadingdone',refresh,{signal});
 const layoutObserver=new MutationObserver(refresh);
 for(let el=original;el;el=el.parentElement)layoutObserver.observe(el,{attributes:true,attributeFilter:['class','style']});
 const observer=new MutationObserver(()=>{if(!host.isConnected)dispose();});observer.observe(doc.body,{childList:true,subtree:true});
 function dispose(){disposed=true;abort.abort();ro.disconnect();layoutObserver.disconnect();observer.disconnect();pop.remove();}
 draw();renderComments();
 return {get,setStatus(value){saveState.textContent=value;},set(value){current=validateAnnotations(value,text);undo=[];draw();renderComments();},setEditable(value){editing=value;close();updateControls();},dispose};
}
