'use strict';
// Restricted desktop-to-portal bridge: admin credentials never enter the dashboard web page.
const {URL}=require('node:url');
const allowedDays=days=>Number.isInteger(Number(days))&&Number(days)>=1&&Number(days)<=30?Number(days):7;
function createContractorPortalClient({baseUrl=process.env.ONBOARD_CONTRACTOR_PORTAL_URL,adminKey=process.env.CONTRACTOR_PORTAL_ADMIN_KEY,request=globalThis.fetch}={}){
 let origin=null;
 try{
  const url=new URL(String(baseUrl||''));
  if(url.protocol==='https:'&&!url.username&&!url.password&&!url.pathname.replace(/\//g,'')&&!url.search&&!url.hash)origin=url.origin;
 }catch{}
 const configured=Boolean(origin&&typeof adminKey==='string'&&adminKey.length>=32);
 const status=()=>({configured,host:configured?origin:'',detail:configured?'Secure contractor portal connected. You can issue a one-time QR invitation.':'Contractor QR invitations require an IT-approved HTTPS portal and desktop administrator configuration. No invitation can be issued yet.'});
 async function api(endpoint,options={}){
  if(!configured)throw Error(status().detail);
  const response=await request(origin+endpoint,{...options,redirect:'manual',signal:AbortSignal.timeout(18000),headers:{'Authorization':'Bearer '+adminKey,'Content-Type':'application/json'}});
  if(!response||response.status>=300&&response.status<400)throw Error('Contractor portal redirect was blocked');
  const body=await response.text();
  if(body.length>22*1024*1024)throw Error('Portal response is too large');
  let data;try{data=JSON.parse(body)}catch{throw Error('Portal did not return JSON')}
  if(!response.ok)throw Error(String(data.error||'Portal request failed').slice(0,300));
  return data;
 }
 async function createInvite(company,work,days=7){
  const name=String(company||'').trim().slice(0,140),scope=String(work||'').trim().slice(0,500);
  if(!name||!scope)throw Error('Add the contractor company and work scope to its record first');
  const data=await api('/api/admin/invites',{method:'POST',body:JSON.stringify({company:name,work:scope,days:allowedDays(days)})});
  if(!/^[a-f0-9]{64}$/.test(data.token||''))throw Error('Invalid secure invitation returned from portal');
  if(!Number.isFinite(Date.parse(data.expiresAt)))throw Error('Portal invitation expiry is invalid');
  const link=origin+'/invite/'+data.token;
  return {ok:true,url:link,expiresAt:data.expiresAt,company:name,work:scope};
 }
 async function exportSubmissions(){
  const data=await api('/api/admin/submissions',{method:'GET'});
  if(data.format!=='onboard-contractor-portal-v1'||!Array.isArray(data.submissions))throw Error('Unrecognised contractor submissions');
  return data;
 }
 return {status,createInvite,exportSubmissions};
}
module.exports={createContractorPortalClient};
