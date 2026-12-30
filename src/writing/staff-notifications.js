// Extend the existing staff notification dialog; no independent polling or new bell.
const when=v=>new Date(v).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'});
export async function loadWritingNotifications(dialog,client){
 if(!dialog?.isConnected||dialog.querySelector('[data-writing-notifications]'))return;
 const doc=dialog.ownerDocument,section=doc.createElement('section');section.dataset.writingNotifications='';const heading=doc.createElement('h3');heading.textContent='Writing updates';section.append(heading);
 const status=doc.createElement('p');status.textContent='Loading writing updates…';section.append(status);dialog.querySelector('.merit-dialog__actions')?.before(section);dialog.addEventListener('close',()=>section.remove(),{once:true});
 try{const {data:enabled}=await client.rpc('writing_retention_status');if(enabled!==true){section.remove();return;}
 const {data,error}=await client.rpc('writing_staff_notifications',{p_limit:100});if(error)throw Error();if(!dialog.isConnected)return;
 status.remove();const groups=new Map();
 for(const event of data??[]){const k=event.assignment_id?'assignment:'+event.assignment_id:'practice:'+event.student_id+':'+event.app_key;const g=groups.get(k)??[];g.push(event);groups.set(k,g);}
 if(!groups.size){status.textContent='No writing updates.';section.append(status);}
 for(const events of groups.values()){const details=doc.createElement('details'),summary=doc.createElement('summary'),first=events[0],unread=events.filter(e=>!e.read_at).length;summary.textContent=first.class_name+' · '+first.display_name+' · '+first.app_key.replaceAll('_',' ')+' · '+unread+' unread';details.append(summary);
 for(const event of events){const row=doc.createElement('p');row.textContent=when(event.created_at)+' · '+(event.read_at?'Read':'Unread')+' ';const open=doc.createElement('button');open.className='button';open.type='button';open.textContent='View submission';open.dataset.action='writing-activity';open.dataset.writingVersion=event.submission_id;row.append(open);details.append(row);}
 section.append(details);}
 }catch{status.textContent='Writing updates unavailable. Reopen to retry.';}
}
