'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createContractorPortalClient}=require('./contractor-portal-client');
test('QR invitations refuse unconfigured or insecure contractor portals',async()=>{
 for(const baseUrl of ['http://example.com','file:///C:/fake','https://example.com/subpath','https://user:pass@example.com']){
  const c=createContractorPortalClient({baseUrl,adminKey:'a'.repeat(64)});
  assert.equal(c.status().configured,false);
  await assert.rejects(c.createInvite('Onboard contractor','Maintenance'),/HTTPS portal|configuration/);
 }
 assert.equal(createContractorPortalClient({baseUrl:'https://portal.example.com',adminKey:'short'}).status().configured,false);
});
test('generates one-time URL only when portal authenticates invitation',async()=>{
 const calls=[];
 const c=createContractorPortalClient({baseUrl:'https://portal.example.com/',adminKey:'a'.repeat(64),
  request:async(url,options)=>{
   calls.push({url,options});
   return {ok:true,status:201,text:async()=>JSON.stringify({token:'f'.repeat(64),expiresAt:'2026-12-17T12:00:00Z'})};
  }
 });
 assert.equal(c.status().configured,true);
 const result=await c.createInvite('Electrical contractor','Isolate corrugator',7);
 assert.equal(result.url,'https://portal.example.com/invite/'+'f'.repeat(64));
 assert.equal(calls[0].url,'https://portal.example.com/api/admin/invites');
 assert.equal(calls[0].options.headers.Authorization,'Bearer '+'a'.repeat(64));
 assert.equal(JSON.parse(calls[0].options.body).company,'Electrical contractor');
 assert.ok(!JSON.stringify(c.status()).includes('a'.repeat(64)));
 assert.equal(calls[0].options.redirect,'manual');
});
test('ignores redirects and invalid tokens; never issues a guessed QR',async()=>{
 const key='a'.repeat(64);
 for(const response of [{status:302,ok:false,text:async()=>''},{status:201,ok:true,text:async()=>JSON.stringify({token:'invalid',expiresAt:'2026-12-17T12:00:00Z'})}]){
  const c=createContractorPortalClient({baseUrl:'https://portal.example.com',adminKey:key,request:async()=>response});
  await assert.rejects(c.createInvite('Company','Task'));
 }
});
test('fetches portal submissions only for manual approval in existing dashboard',async()=>{
 const key='a'.repeat(64);
 const c=createContractorPortalClient({baseUrl:'https://portal.example.com',adminKey:key,
  request:async()=>({ok:true,status:200,text:async()=>JSON.stringify({format:'onboard-contractor-portal-v1',submissions:[{id:'a'}]})})});
 const data=await c.exportSubmissions();
 assert.equal(data.submissions.length,1);
 assert.equal(data.format,'onboard-contractor-portal-v1');
});
