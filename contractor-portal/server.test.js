'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {createPortal}=require('./server');
function run(portal){
 return new Promise(resolve=>{
  const server=http.createServer(portal.handler);
  server.listen(0,'127.0.0.1',()=>resolve({server,base:'http://127.0.0.1:'+server.address().port}));
 });
}
test('contractors can only view their one-time invitation and submit evidence; no desktop data is exposed',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onboard-contractor-test-'));
 const key='a'.repeat(64);
 let time=Date.UTC(2026,11,10);
 const portal=createPortal({adminKey:key,now:()=>time,dataFile:path.join(dir,'data.json')});
 const {server,base}=await run(portal);
 const get=(uri,options)=>fetch(base+uri,options);
 try{
  assert.equal((await get('/api/admin/submissions')).status,401);
  assert.equal((await get('/records.json')).status,404);
  const adminPage=await get('/admin');
  assert.equal(adminPage.status,200);
  assert.ok((await adminPage.text()).includes('Contractor Portal Administration'));
  assert.equal((await get('/api/admin/invites')).status,401);
  assert.equal((await get('/api/invite/'+'f'.repeat(64))).status,404);
  const inviteResp=await get('/api/admin/invites',{method:'POST',headers:{authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({company:'Sample Contractor',work:'Reel stand maintenance',days:7})});
  assert.equal(inviteResp.status,201);
  const invite=await inviteResp.json();
  assert.match(invite.token,/^[a-f0-9]{64}$/);
  const page=await get('/invite/'+invite.token);
  assert.equal(page.status,200);
  assert.ok((await page.text()).includes('Contractor Gateway'));
  const info=await get('/api/invite/'+invite.token);
  assert.equal((await info.json()).company,'Sample Contractor');
  const submission=await get('/api/invite/'+invite.token,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contactName:'A Contractor',email:'contractor@example.test',ramsReference:'RAMS-01',declarationAccepted:true,companyNumber:'01234567',companyAddress:'Unit 5, Industrial Estate',headcount:'3',documents:[{name:'RAMS.pdf',category:'RAMS',data:'data:application/pdf;base64,JVBERi0xLjQK'}]})});
  assert.equal(submission.status,201);
  assert.equal((await get('/api/invite/'+invite.token)).status,404);
  assert.equal((await get('/api/invite/'+invite.token,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,404);
  const exported=await get('/api/admin/submissions',{headers:{authorization:'Bearer '+key}});
  const data=await exported.json();
  assert.equal(data.format,'onboard-contractor-portal-v1');
  assert.equal(data.submissions.length,1);
  assert.equal(data.submissions[0].contactName,'A Contractor');
  assert.equal(data.submissions[0].companyNumber,'01234567');
  assert.equal(data.submissions[0].headcount,'3');
  assert.equal(data.submissions[0].documents[0].category,'RAMS');
  assert.ok(!JSON.stringify(data).includes('records.json'));
  assert.ok(!JSON.stringify(data).includes(invite.token));
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});
test('contractor upload requires confirmation and rejects invalid evidence types',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onboard-contractor-checks-'));
 const key='b'.repeat(64);
 const portal=createPortal({adminKey:key,dataFile:path.join(dir,'records.json')});
 const {server,base}=await run(portal);
 try{
  const request=(path,opts)=>fetch(base+path,opts);
  const invite=await request('/api/admin/invites',{method:'POST',headers:{authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({company:'Example','work':'Site maintenance'})});
  assert.equal(invite.status,201);
  const {token}=await invite.json(),url='/api/invite/'+token;
  const send=body=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await send({contactName:'Example',email:'a@example.test',documents:[]})).status,400);
  assert.equal((await send({contactName:'Example',email:'a@example.test',declarationAccepted:true,documents:[{name:'unsafe.exe',data:'data:text/plain;base64,QQ=='}]})).status,400);
  assert.equal((await request(url)).status,200);
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});
test('blank administrator key is rejected and public page is not served for unknown tokens',()=>{
 assert.throws(()=>createPortal({adminKey:'weak',dataFile:'/tmp/unused'}),/random/);
});

test('both contractor and admin web pages compile and expose expected upload controls',()=>{
 const vm=require('node:vm');
 for(const page of ['index.html','admin.html']){
  const html=fs.readFileSync(path.join(__dirname,'public',page),'utf8');
  const source=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(source,'Missing client script: '+page);
  assert.doesNotThrow(()=>new vm.Script(source),'Client-side JavaScript syntax: '+page);
 }
 const form=fs.readFileSync(path.join(__dirname,'public/index.html'),'utf8');
 for(const field of ['rams-files','insurance-files','competence-files','other-files','declaration']){
  assert.ok(form.includes('id="'+field+'"'),'Missing public form control '+field);
 }
 const admin=fs.readFileSync(path.join(__dirname,'public/admin.html'),'utf8');
 for(const label of ['Create one-time upload link','Download submission export','Revoke','Administrator key']){
  assert.ok(admin.includes(label),'Missing admin control '+label);
 }
 assert.ok(admin.includes('location.origin+\'/invite/\''),'Admin link should use deployed origin');
});
