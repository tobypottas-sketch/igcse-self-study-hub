// Both frontend policy and server status must permit the retained route.
// Default remains false until school approval, signed receipt configuration and release acceptance.
export const WRITING_RETENTION_UI_ENABLED=false;
export function createWritingVersionController(client,{enabled=WRITING_RETENTION_UI_ENABLED,uuid=()=>crypto.randomUUID()}={}) {
 let assessed=null,pending=null,parent=null,last=null;
 const key=(app,task,response)=>JSON.stringify([app,task,response]);
 return {
  remember({appKey,task,response,receipt}){assessed=receipt?{key:key(appKey,task,response),receipt}:null;},
  clear(){assessed=null;pending=null;parent=null;last=null;},
  selectParent({id,appKey,task,response,taskId=null,taskVersion=null,assignmentId=null}){
   if(!enabled||typeof id!=='string'||!id||!task||!appKey)throw new Error('Invalid submitted version.');
   parent={taskKey:key(appKey,task,''),id};pending=null;
   last={exact:JSON.stringify([key(appKey,task,response),taskId,taskVersion,assignmentId]),id};
   return id;
  },
  async submit({appKey,task,response,taskId=null,taskVersion=null,assignmentId=null,sections=null,assessmentResponse=response,omitReceipt=false}){
   if(!enabled)throw new Error('Version retention is disabled.');
   const {data:allowed,error:statusError}=await client.rpc('writing_retention_status');
   if(statusError||allowed!==true)throw new Error('Version retention is not available.');
   const fingerprint=key(appKey,task,response);
   const exact=JSON.stringify([fingerprint,taskId,taskVersion,assignmentId]);
   if(last?.exact===exact)return last.id;
   const lineage=parent?.taskKey===key(appKey,task,'')?parent.id:null;
   const signature=JSON.stringify([fingerprint,taskId,taskVersion,assignmentId,lineage]);
   if(pending?.signature!==signature)pending={signature,id:uuid()};
   const receipt=!omitReceipt&&assessed?.key===key(appKey,task,assessmentResponse)?assessed.receipt:null;
   const {data,error}=await client.rpc('writing_submit_version',{p_request_id:pending.id,p_app:appKey,p_task:task,p_response:response,p_task_id:taskId,p_task_version:taskVersion,p_parent:lineage,p_assignment:assignmentId,p_receipt:receipt?.body??null,p_mac:receipt?.mac??null,p_sections:sections});
   if(error||typeof data!=='string')throw new Error('Not submitted. Your writing is still here. Try again.');
   parent={taskKey:key(appKey,task,''),id:data};last={exact,id:data};pending=null;return data;
  }
 };
}
