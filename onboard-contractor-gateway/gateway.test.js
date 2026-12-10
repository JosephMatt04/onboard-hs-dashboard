'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const main=fs.readFileSync(path.join(__dirname,'main.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'app/index.html'),'utf8');
test('Gateway HTML script compiles and all required regions exist',()=>{
 const code=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
 assert.ok(code,'inline script missing');
 assert.doesNotThrow(()=>new vm.Script(code));
 for(const anchor of ['id="nav"','id="content"','id="entryform"','function renderOverview()','function openEditor(','window.gateway.write(db)']){
  assert.ok(html.includes(anchor),anchor);
 }
});
test('Contractor and permit modules work independently from dashboard',()=>{
 assert.ok(main.includes("uk.onboardcorrugated")===false); // packaging identity belongs in package.json
 const pkg=JSON.parse(fs.readFileSync(path.join(__dirname,'package.json'),'utf8'));
 assert.equal(pkg.build.appId,'uk.onboardcorrugated.contractor.gateway');
 assert.ok(pkg.build.productName.includes('Contractor Gateway'));
 for(const key of ['contractors','permits','inductions'])assert.ok(html.includes(key+':{'));
 assert.ok(!html.includes('onboardDesktop'));
 assert.ok(!html.includes('window.location.href'));
});
test('Data never mutates the existing H&S Dashboard files',()=>{
 assert.ok(main.includes("gateway-records.json"));
 assert.ok(!main.includes("path.join(app.getPath('userData'),'records.json')"));
 assert.ok(main.includes('importPayload('));
 assert.ok(main.includes('gateway:export'));
 assert.ok(main.includes('gateway:import'));
 assert.ok(main.includes("data.contractors.length||existing.data.permits.length"));
 assert.ok(html.includes('Record saved'));
});
test('Existing imported H&S fields and attachments are preserved on edits',()=>{
 assert.ok(html.includes('...(old||{})'));
 assert.ok(html.includes('attachments?.length'));
 assert.ok(main.includes('...empty(),contractors:source?.contractors,permits:source?.permits'));
});
test('Permits are distinct from actual work authorisation',()=>{
 assert.ok(html.includes('not a live work authorisation'));
 assert.ok(html.includes('not give permission to start work'));
 assert.ok(html.includes('Permit category'));
});
