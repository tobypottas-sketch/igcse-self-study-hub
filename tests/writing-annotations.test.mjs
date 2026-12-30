import test from 'node:test';
import assert from 'node:assert/strict';
import {annotationFor,validateAnnotations,MARKING_CODES,codePointOffset,utf16Offset} from '../src/writing/annotations.js';
const response='A😀 naïve, <script>\n\n第二段.';
test('Exact Unicode anchors and insertion offsets, no mutation',()=>{
 const a=annotationFor(response,1,2,'red');assert.equal(a.quote,'😀');assert.equal(utf16Offset(response,2),3);assert.equal(codePointOffset(response,3),2);
 const b=annotationFor(response,2,2);assert.equal(b.quote,'');assert.equal(validateAnnotations([a,b],response).length,2);
 assert.throws(()=>validateAnnotations([{...a,quote:'x'}],response));
 assert.throws(()=>validateAnnotations([{...a,end:99}],response));
 assert.throws(()=>validateAnnotations([a,{...a,id:crypto.randomUUID()}],response));
 assert.throws(()=>validateAnnotations([{...a,code:'SP'}],response));
 assert.throws(()=>validateAnnotations([{...a,color:'blue'}],response));
 assert.throws(()=>validateAnnotations([{...a,comment:'x'.repeat(241)}],response));
 assert.throws(()=>validateAnnotations([{...a,other:'bad'}],response));
 for(const code of Object.keys(MARKING_CODES))assert.equal(validateAnnotations([{...a,code}],response)[0].code,code);
 assert.equal(Object.keys(MARKING_CODES).length,10);assert.equal(validateAnnotations([{...a,comment:'<script>alert(1)</script>'}],response)[0].comment,'<script>alert(1)</script>');
});
