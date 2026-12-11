'use strict';
// Admin-only command-line bridge for the existing Contractor Gateway.
// Run on the same machine as the protected portal service, never in a contractor browser.
const fs=require('node:fs');
const path=require('node:path');
async function run(args,env=process.env){
 const key=env.CONTRACTOR_PORTAL_ADMIN_KEY;
 if(!key||key.length<32)throw Error('CONTRACTOR_PORTAL_ADMIN_KEY is missing or too short');
 const local=new URL(env.CONTRACTOR_PORTAL_URL||'http://127.0.0.1:8787');
 if(!['localhost','127.0.0.1','::1','[::1]'].includes(local.hostname)||local.protocol!=='http:')
  throw Error('Admin connection must use the local loopback service, not a public URL');
 const operation=args[0];
 const publicUrl=env.CONTRACTOR_PORTAL_PUBLIC_URL;
 const request=async(endpoint,method='GET',payload)=>{
  const response=await fetch(new URL(endpoint,local),{
   method,headers:{'Authorization':'Bearer '+key,...(payload?{'Content-Type':'application/json'}:{})},
   ...(payload?{body:JSON.stringify(payload)}:{})
  });
  const body=await response.json();
  if(!response.ok)throw Error(body.error||'Portal returned HTTP '+response.status);
  return body;
 };
 if(operation==='invite'){
  const company=String(args[1]||'').trim(),work=String(args[2]||'').trim();
  if(!company||!work)throw Error('Usage: node admin-cli.js invite "Company" "Work scope" [days]');
  if(!publicUrl)throw Error('Set CONTRACTOR_PORTAL_PUBLIC_URL to the approved HTTPS portal address');
  const domain=new URL(publicUrl);
  if(domain.protocol!=='https:'||domain.username||domain.password||domain.search||domain.hash||domain.pathname!=='/'||!domain.hostname.includes('.'))throw Error('Public portal URL must be a complete approved HTTPS origin');
  const result=await request('/api/admin/invites','POST',{company,work,days:Number(args[3])||7});
  // Token is shown once; never include in shared logs or project files.
  return {message:'Copy this invitation privately to your H&S Contractor Gateway QR upload form.',url:domain.origin+'/invite/'+result.token,expiresAt:result.expiresAt};
 }
 if(operation==='export'){
  const output=path.resolve(args[1]||'contractor-submissions.json');
  const result=await request('/api/admin/submissions');
  const stats=fs.statSync(path.dirname(output));
  if(!stats.isDirectory())throw Error('Destination directory is not available');
  fs.writeFileSync(output,JSON.stringify(result,null,2),{mode:0o600,flag:'wx'});
  return {message:'Private contractor submissions saved. Import via Contractor Gateway → Import contractor submissions.',file:output,count:result.submissions.length};
 }
 if(operation==='revoke'){
  const id=String(args[1]||'').trim();
  if(!/^[a-f0-9-]{36}$/i.test(id))throw Error('Usage: node admin-cli.js revoke "invitation UUID"');
  return await request('/api/admin/revoke','POST',{id});
 }
 throw Error('Usage: node admin-cli.js invite "Company" "Work scope" [days] | export <output.json> | revoke <invitation UUID>');
}
if(require.main===module)run(process.argv.slice(2)).then(output=>{console.log(JSON.stringify(output,null,2))}).catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={run};
