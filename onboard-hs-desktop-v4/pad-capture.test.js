'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createPadCapture,SESSION_MS}=require('./pad-capture');
function fixture(){
 let now=0,current=null,reads=0,token=0,fail=false;
 function image(value,width=400,height=150){
  return {isEmpty:()=>value===null,getSize:()=>({width,height}),toPNG:()=>Buffer.from(value||''),resize(opts){return image(value,opts.width,opts.height)}};
 }
 const capture=createPadCapture({clipboard:{readImage(){reads++;if(fail)throw Error('busy');return current||image(null)}},clock:()=>now,tokenFactory:()=>String(++token)});
 return {capture,set:(value,w,h)=>{current=image(value,w,h)},advance:ms=>{now+=ms},reads:()=>reads,fail:v=>{fail=v}};
}
test('explicit capture session only returns a new image, never the clipboard image already present',()=>{
 const f=fixture();f.set('old signature');const s=f.capture.start(10);assert.equal(s.ok,true);
 assert.deepEqual(f.capture.poll(10,s.token),{ok:true,pending:true});
 f.set('new signature');const result=f.capture.poll(10,s.token);
 assert.equal(result.image,'data:image/png;base64,'+Buffer.from('new signature').toString('base64'));
 const before=f.reads();assert.equal(f.capture.poll(10,s.token).done,true);assert.equal(f.reads(),before);
});
test('cancel, wrong owner, wrong token and timeout stop clipboard reads',()=>{
 const f=fixture(),s=f.capture.start(10),reads=f.reads();
 assert.equal(f.capture.poll(11,s.token).done,true);
 assert.equal(f.capture.poll(10,'wrong').done,true);assert.equal(f.reads(),reads);
 f.capture.cancel(10,s.token);assert.equal(f.capture.poll(10,s.token).done,true);assert.equal(f.reads(),reads);
 const t=f.capture.start(10);f.advance(SESSION_MS);
 assert.equal(f.capture.poll(10,t.token).done,true);
 const u=f.capture.start(10);f.capture.cancelOwner(10);assert.equal(f.capture.poll(10,u.token).done,true);
});
test('new signing session rejects last capture and oversized clipboard images',()=>{
 const f=fixture(),s=f.capture.start(1);f.set('first');assert.ok(f.capture.poll(1,s.token).image);
 const t=f.capture.start(1);assert.equal(f.capture.poll(1,t.token).pending,true);
 f.set('too large',20000,20000);assert.equal(f.capture.poll(1,t.token).pending,true);
 f.set('second',2000,800);assert.ok(f.capture.poll(1,t.token).image);
});
test('clipboard errors are handled and retried without leaving invalid sessions',()=>{
 const f=fixture();f.fail(true);assert.equal(f.capture.start(1).ok,false);
 f.fail(false);const s=f.capture.start(1);f.fail(true);assert.equal(f.capture.poll(1,s.token).pending,true);
 f.fail(false);f.set('fresh');assert.ok(f.capture.poll(1,s.token).image);
});
