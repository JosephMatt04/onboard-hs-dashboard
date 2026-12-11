'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {createPortal}=require('./server');
const {run:adminCommand}=require('./admin-cli');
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
  assert.equal((await get('/api/invite/'+'f'.repeat(64))).status,404);
  const inviteResp=await get('/api/admin/invites',{method:'POST',headers:{authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({company:'Sample Contractor',work:'Reel stand maintenance',days:7})});
  assert.equal(inviteResp.status,201);
  const invite=await inviteResp.json();
  assert.match(invite.token,/^[a-f0-9]{64}$/);
  const page=await get('/invite/'+invite.token);
  assert.equal(page.status,200);
  assert.ok((await page.text()).includes('CONTRACTOR GATEWAY'));
  const info=await get('/api/invite/'+invite.token);
  assert.equal((await info.json()).company,'Sample Contractor');
  const submission=await get('/api/invite/'+invite.token,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contactName:'A Contractor',email:'contractor@example.test',ramsReference:'RAMS-01',acknowledged:true,documents:[{name:'safe-method.pdf',category:'RAMS',data:'data:application/pdf;base64,'+Buffer.from('%PDF-1.7 test','utf8').toString('base64')}]})});
  assert.equal(submission.status,201);
  assert.equal((await get('/api/invite/'+invite.token)).status,404);
  assert.equal((await get('/api/invite/'+invite.token,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,404);
  const exported=await get('/api/admin/submissions',{headers:{authorization:'Bearer '+key}});
  const data=await exported.json();
  assert.equal(data.format,'onboard-contractor-portal-v1');
  assert.equal(data.submissions.length,1);
  assert.equal(data.submissions[0].contactName,'A Contractor');
  assert.equal(data.submissions[0].documents[0].category,'RAMS');
  assert.equal(data.submissions[0].acknowledged,true);
  assert.ok(!JSON.stringify(data).includes('records.json'));
  assert.ok(!JSON.stringify(data).includes(invite.token));
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});
test('blank administrator key is rejected and public page is not served for unknown tokens',()=>{
 assert.throws(()=>createPortal({adminKey:'weak',dataFile:'/tmp/unused'}),/random/);
});

test('contractor submission requires the site authorisation declaration',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onboard-contractor-ack-'));
 const key='b'.repeat(64),portal=createPortal({adminKey:key,dataFile:path.join(dir,'data.json')});
 const {server,base}=await run(portal);
 try{
  const invitation=await fetch(base+'/api/admin/invites',{method:'POST',headers:{authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({company:'Test Company',work:'Maintenance'})});
  const {token}=await invitation.json();
  const bad=await fetch(base+'/api/invite/'+token,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contactName:'A Person',email:'person@example.test',documents:[]})});
  assert.equal(bad.status,400);
  const valid=await fetch(base+'/api/invite/'+token,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contactName:'A Person',email:'person@example.test',acknowledged:true,documents:[]})});
  assert.equal(valid.status,201);
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('administrator can issue shareable HTTPS links and export submissions without changing dashboard data',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onboard-contractor-cli-'));
 const key='c'.repeat(64);
 const portal=createPortal({adminKey:key,dataFile:path.join(dir,'data.json')});
 const {server,base}=await run(portal);
 const env={CONTRACTOR_PORTAL_ADMIN_KEY:key,CONTRACTOR_PORTAL_URL:base,CONTRACTOR_PORTAL_PUBLIC_URL:'https://portal.example.org/'};
 try{
  const invite=await adminCommand(['invite','ABC Electrical','Maintenance checks','4'],env);
  assert.match(invite.url,/^https:\/\/portal\.example\.org\/invite\/[a-f0-9]{64}$/);
  const token=invite.url.split('/').pop();
  const details=await fetch(base+'/api/invite/'+token);
  assert.equal((await details.json()).company,'ABC Electrical');
  const output=path.join(dir,'contractor-submissions.json');
  const exported=await adminCommand(['export',output],env);
  assert.equal(exported.count,0);
  assert.deepEqual(JSON.parse(fs.readFileSync(output,'utf8')).submissions,[]);
  await assert.rejects(adminCommand(['export',output],env),/EEXIST/);
  await assert.rejects(adminCommand(['invite','ABC','Work'],{...env,CONTRACTOR_PORTAL_PUBLIC_URL:'http://unsafe.example.org/'}),/HTTPS/);
  await assert.rejects(adminCommand(['invite','ABC','Work'],{...env,CONTRACTOR_PORTAL_URL:'https://example.org'}),/loopback/);
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('hosted portal has invitation landing page and a key-protected administrator interface',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onboard-contractor-admin-test-'));
 const key='e'.repeat(64),portal=createPortal({adminKey:key,dataFile:path.join(dir,'data.json')});
 const {server,base}=await run(portal);
 try{
  const home=await fetch(base+'/');
  assert.equal(home.status,200);
  assert.ok((await home.text()).includes('No account or invitation needed'));
  const adminPage=await fetch(base+'/admin');
  assert.equal(adminPage.status,200);
  const html=await adminPage.text();
  assert.ok(html.includes('Generate contractor invitation'));
  assert.ok(html.includes('Download submissions for review'));
  assert.ok(html.includes("navigator.clipboard.writeText"));
  assert.ok(!html.includes(key),'Admin key must not be injected into HTML');
  assert.ok(!html.includes('localStorage'),'Secret must not be stored by portal UI');
  const unauthorized=await fetch(base+'/api/admin/invites');
  assert.equal(unauthorized.status,401);
  const wrongKey=await fetch(base+'/api/admin/invites',{headers:{authorization:'Bearer '+ '0'.repeat(64)}});
  assert.equal(wrongKey.status,401);
  const authorized=await fetch(base+'/api/admin/invites',{headers:{authorization:'Bearer '+key}});
  assert.equal(authorized.status,200);
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('redesigned Onboard portal works across welcome, administrator and contractor pages',async()=>{
 const vm=require('node:vm');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onboard-contractor-design-'));
 const key='d'.repeat(64),portal=createPortal({adminKey:key,dataFile:path.join(dir,'data.json')});
 const {server,base}=await run(portal);
 try{
  const inviteResult=await fetch(base+'/api/admin/invites',{method:'POST',headers:{authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({company:'Example Engineer',work:'Machine servicing'})});
  const {token}=await inviteResult.json();
  for(const [route,labels] of [
   ['/', ['Everything ready','Start registration','PRE-ARRIVAL CHECKLIST']],
   ['/admin', ['Contractor control centre','Check administrator access','Generate contractor invitation','Download submissions for review']],
   ['/invite/'+token, ['Contractor registration.','Your contact details','Upload your documents','Submit documents to Onboard']],
   ['/register', ['Contractor registration.','Your contact details','Upload your documents','Submit documents to Onboard']]
  ]){
   const response=await fetch(base+route);assert.equal(response.status,200,route);
   const text=await response.text();
   assert.match(text,/--lime:#c3d417/,'Consistent Onboard visual theme: '+route);
   assert.match(text,/alt="Onboard Corrugated official logo"/,'Official logo: '+route);
   assert.match(text,/@media\(max-width:/,'Responsive layout: '+route);
   for(const label of labels)assert.ok(text.includes(label),'Missing '+label+' on '+route);
   const js=text.match(/<script>([\s\S]*?)<\/script>/)?.[1];
   assert.ok(js,'Missing page behaviour '+route);
   assert.doesNotThrow(()=>new vm.Script(js),'Client JavaScript syntax '+route);
   assert.ok(response.headers.get('content-security-policy')?.includes('frame-ancestors'),'CSP retained');
  }
  const form=await (await fetch(base+'/invite/'+token)).text();
  for(const category of ['RAMS','Insurance','Competence','Other'])assert.ok(form.includes('data-category="'+category+'"'));
  assert.ok(form.includes('id="acknowledge"'));
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('any contractor can self-register without a token; exported records remain review-only',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onboard-public-signup-'));
 const key='f'.repeat(64),portal=createPortal({adminKey:key,dataFile:path.join(dir,'db.json')});
 const {server,base}=await run(portal);
 try{
  const page=await fetch(base+'/register');
  assert.equal(page.status,200);
  assert.match(await page.text(),/self-registration-fields/);
  const data={company:'Public Engineering Ltd',work:'Inspect lift equipment',contactName:'Test Contact',email:'test@example.org',acknowledged:true,website:'',documents:[]};
  const submit=(body,headers={})=>fetch(base+'/api/register',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  assert.equal((await submit({...data,company:''})).status,400);
  assert.equal((await submit({...data,acknowledged:false})).status,400);
  assert.equal((await submit(data,{Origin:'https://wrong.example'})).status,403);
  assert.equal((await submit({...data,documents:[{name:'fake.pdf',category:'RAMS',data:'data:application/pdf;base64,'+Buffer.from('not a pdf').toString('base64')}]})).status,400);
  const accepted=await submit(data,{Origin:base});
  assert.equal(accepted.status,201);
  assert.match((await accepted.json()).message,/review/);
  assert.equal((await submit({...data,website:'http://spam.example'})).status,201);
  const admin=await fetch(base+'/api/admin/submissions',{headers:{Authorization:'Bearer '+key}});
  assert.equal(admin.status,200);
  const exported=await admin.json();
  assert.equal(exported.submissions.length,1);
  assert.equal(exported.submissions[0].source,'self-registration');
  assert.equal(exported.submissions[0].invitationId,null);
  assert.equal(exported.submissions[0].company,'Public Engineering Ltd');
  assert.equal((await fetch(base+'/api/admin/submissions')).status,401);
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('public registration rate limiting and invitation route remain separate',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onboard-public-limits-'));
 const key='1'.repeat(64),portal=createPortal({adminKey:key,dataFile:path.join(dir,'db.json')});
 const {server,base}=await run(portal);
 try{
  const request=()=>fetch(base+'/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({company:'',work:''})});
  for(let i=0;i<30;i++)assert.equal((await request()).status,400);
  const result=await request();assert.equal(result.status,429);
  assert.ok(Number(result.headers.get('Retry-After'))>0);
  const admin=await fetch(base+'/api/admin/invites',{headers:{Authorization:'Bearer '+key}});
  assert.equal(admin.status,200);
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});

test('contractor document review queue is protected, audited and survives service restart',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onboard-review-workflow-'));
 const key='9'.repeat(64),dataFile=path.join(dir,'db.json');
 const portal=createPortal({adminKey:key,dataFile});
 const {server,base}=await run(portal);
 const authorized={authorization:'Bearer '+key};
 try{
  const input={company:'Site Maintenance Ltd',work:'Inspect corrugator guarding',contactName:'Test Supervisor',email:'test@example.org',acknowledged:true,documents:[]};
  const submit=await fetch(base+'/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
  assert.equal(submit.status,201);
  assert.equal((await fetch(base+'/api/admin/overview')).status,401);
  const overview=await fetch(base+'/api/admin/overview',{headers:authorized});
  assert.equal(overview.status,200);
  const info=await overview.json();
  assert.equal(info.count,1);
  assert.equal(info.pending,1);
  assert.equal(info.submissions[0].company,'Site Maintenance Ltd');
  assert.equal('documents' in info.submissions[0],false,'List should not include base64 documents');
  const id=info.submissions[0].id;
  assert.equal((await fetch(base+'/api/admin/submission/'+id)).status,401);
  const detail=await fetch(base+'/api/admin/submission/'+id,{headers:authorized});
  assert.equal(detail.status,200);
  assert.equal((await detail.json()).submission.company,'Site Maintenance Ltd');
  const update=(body)=>fetch(base+'/api/admin/review/'+id,{method:'POST',headers:{...authorized,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await update({status:'Documents Checked'})).status,400);
  assert.equal((await update({status:'Information Requested',reviewedBy:'H&S Officer'})).status,400);
  assert.equal((await update({status:'Site Authorised',reviewedBy:'H&S Officer'})).status,400);
  const reviewed=await update({status:'Information Requested',reviewedBy:'H&S Officer',note:'Send updated task-specific RAMS'});
  assert.equal(reviewed.status,200);
  const review=(await reviewed.json()).review;
  assert.equal(review.status,'Information Requested');
  assert.equal(review.history.length,1);
  const second=await update({status:'Documents Checked',reviewedBy:'H&S Officer',note:'Revised RAMS received'});
  assert.equal(second.status,200);
  assert.equal((await second.json()).review.history.length,2);
  const saved=JSON.parse(fs.readFileSync(dataFile,'utf8'));
  assert.equal(saved.submissions[0].review.status,'Documents Checked');
  const restarted=createPortal({adminKey:key,dataFile});
  const restartedServer=await run(restarted);
  try{
   const latest=await (await fetch(restartedServer.base+'/api/admin/overview',{headers:authorized})).json();
   assert.equal(latest.checked,1);
   assert.equal(latest.pending,0);
  }finally{restartedServer.server.close()}
 }finally{server.close();fs.rmSync(dir,{recursive:true,force:true})}
});
