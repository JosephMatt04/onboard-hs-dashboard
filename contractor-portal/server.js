'use strict';
// An optional remotely hosted companion to the existing Onboard H&S Dashboard.
// Never exposes the desktop's records.json or private registers.
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');

const MAX_BYTES=12*1024*1024;
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const clean=(value,max=300)=>String(value??'').trim().slice(0,max);
const isValidDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value));
function createPortal({adminKey=process.env.CONTRACTOR_PORTAL_ADMIN_KEY,dataFile=process.env.CONTRACTOR_PORTAL_DATA||path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH||process.cwd(),'contractor-portal-data.json'),now=()=>Date.now()}={}){
 if(!adminKey||String(adminKey).length<32)throw Error('Set a random CONTRACTOR_PORTAL_ADMIN_KEY (at least 32 characters) before starting');
 let db={invites:[],submissions:[]};
 try{db=JSON.parse(fs.readFileSync(dataFile,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
 if(!Array.isArray(db.invites)||!Array.isArray(db.submissions))throw Error('Invalid contractor portal storage');
 function save(){
  fs.mkdirSync(path.dirname(dataFile),{recursive:true});
  const temp=dataFile+'.tmp';
  try{fs.writeFileSync(temp,JSON.stringify(db),{mode:0o600});fs.renameSync(temp,dataFile)}
  finally{if(fs.existsSync(temp))fs.unlinkSync(temp)}
 }
 function send(res,status,body,headers={}){
  const json=JSON.stringify(body);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",...headers});res.end(json);
 }
 function authorized(req){
  const supplied=req.headers.authorization||'';
  const expected='Bearer '+adminKey;
  const a=Buffer.from(supplied),b=Buffer.from(expected);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
 }
 function findInvite(token){
  if(!/^[a-f0-9]{64}$/.test(token||''))return null;
  const hashed=sha(token);
  return db.invites.find(x=>x.tokenHash===hashed&&x.expiresAt>now()&&!x.revokedAt&&!x.usedAt)||null;
 }
 function readBody(req){
  return new Promise((resolve,reject)=>{
   let total=0,parts=[];
   req.on('data',chunk=>{total+=chunk.length;if(total>MAX_BYTES){reject(Error('Submission exceeds 12 MB'));req.destroy();return}parts.push(chunk)});
   req.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')))}catch(e){reject(Error('Invalid JSON'))}});
   req.on('error',reject);
  });
 }
 async function handler(req,res){
  try{
   const url=new URL(req.url,'http://localhost');
   const method=req.method;
   if(url.pathname==='/health'&&method==='GET')return send(res,200,{ok:true});
   if(method==='GET'&&url.pathname==='/'){
    const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Onboard Contractor Portal</title></head><body style="font:16px Segoe UI,Arial,sans-serif;background:#15231b;color:#eef8e9;max-width:680px;margin:10vh auto;padding:30px"><h1>Onboard Corrugated — Contractor Portal</h1><p>Welcome to our contractor document submission portal. For privacy and security, please use the individual invitation link issued by your Onboard site contact.</p><p>If your invitation has expired, contact your Onboard representative to request another.</p><hr style="border:1px solid #3a5a40"><p><a style="color:#b9e571" href="/admin">Onboard administrator access</a></p></body></html>';
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"});
    return res.end(html);
   }
   if(method==='GET'&&url.pathname==='/admin'){
    const html=fs.readFileSync(path.join(__dirname,'public','admin.html'),'utf8');
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"});
    return res.end(html);
   }
   if(method==='GET'&&/^\/invite\/[a-f0-9]{64}$/.test(url.pathname)){
    const token=url.pathname.split('/')[2];
    if(!findInvite(token))return send(res,404,{error:'Invitation expired or invalid'});
    const page=fs.readFileSync(path.join(__dirname,'public','index.html'),'utf8');
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
     'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
    return res.end(page);
   }
   // Admin functions are never exposed by public invite tokens.
   if(url.pathname.startsWith('/api/admin/')){
    if(!authorized(req))return send(res,401,{error:'Admin authorisation required'});
    if(url.pathname==='/api/admin/invites'&&method==='POST'){
     const input=await readBody(req);
     const company=clean(input.company,140),work=clean(input.work,500);
     if(!company||!work)return send(res,400,{error:'Company and work scope are required'});
     const days=Math.max(1,Math.min(30,Number(input.days)||7));
     const token=crypto.randomBytes(32).toString('hex');
     const id=crypto.randomUUID();
     db.invites.push({id,tokenHash:sha(token),company,work,createdAt:now(),expiresAt:now()+days*86400000,usedAt:null,revokedAt:null});
     save();
     return send(res,201,{id,token,expiresAt:new Date(now()+days*86400000).toISOString(),note:'Copy this token securely now. It will not be shown again.'});
    }
    if(url.pathname==='/api/admin/submissions'&&method==='GET')
     return send(res,200,{format:'onboard-contractor-portal-v1',exportedAt:new Date(now()).toISOString(),submissions:db.submissions});
    if(url.pathname==='/api/admin/invites'&&method==='GET')
     return send(res,200,{invites:db.invites.map(({tokenHash,...rest})=>rest)});
    if(url.pathname==='/api/admin/revoke'&&method==='POST'){
     const input=await readBody(req);
     const invite=db.invites.find(x=>x.id===input.id);
     if(!invite)return send(res,404,{error:'Invitation not found'});
     invite.revokedAt=now();save();return send(res,200,{ok:true});
    }
    return send(res,404,{error:'Not found'});
   }
   const match=/^\/api\/invite\/([a-f0-9]{64})$/.exec(url.pathname);
   if(match){
    const invite=findInvite(match[1]);
    if(!invite)return send(res,404,{error:'Link expired, used or invalid. Ask Onboard for a new invitation.'});
    if(method==='GET')return send(res,200,{company:invite.company,work:invite.work,expiresAt:new Date(invite.expiresAt).toISOString()});
    if(method==='POST'){
     const input=await readBody(req);
     const company=invite.company;
     const contactName=clean(input.contactName,140),email=clean(input.email,180),phone=clean(input.phone,70);
     if(!contactName||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return send(res,400,{error:'Contact name and valid email are required'});
     if(input.acknowledged!==true)return send(res,400,{error:'Please confirm the accuracy and site-authorisation acknowledgement before submitting'});
     const documents=Array.isArray(input.documents)?input.documents:[];
     if(documents.length>8)return send(res,400,{error:'Maximum eight documents'});
     let totalFileBytes=0;const savedDocs=[];
     for(const d of documents){
      const name=clean(d.name,120),category=clean(d.category,30);
      if(!['RAMS','Insurance','Competence','Other'].includes(category))return send(res,400,{error:'Choose a document category'});
      if(!/\.(pdf|png|jpg|jpeg)$/i.test(name)||!/^data:(application\/pdf|image\/(png|jpeg));base64,[A-Za-z0-9+/=]+$/.test(d.data||''))return send(res,400,{error:'Only PDF, JPG and PNG documents accepted'});
      const bytes=Buffer.from(d.data.split(',')[1],'base64');
      if(!bytes.length||bytes.length>5*1024*1024)return send(res,400,{error:'Each document must be at most 5 MB'});
      totalFileBytes+=bytes.length;if(totalFileBytes>8*1024*1024)return send(res,400,{error:'Combined documents must not exceed 8 MB'});
      savedDocs.push({name,category,data:d.data,size:bytes.length});
     }
     // Re-check and mark one-time use before returning success. In a single Node worker,
     // the synchronous save prevents two handlers from accepting the same token.
     if(!findInvite(match[1]))return send(res,409,{error:'Invitation already used'});
     const submission={id:crypto.randomUUID(),invitationId:invite.id,company,work:invite.work,contactName,email,phone,
       proposedDates:clean(input.proposedDates,160),ramsReference:clean(input.ramsReference,250),
       competence:clean(input.competence,2500),notes:clean(input.notes,2500),
       submittedAt:new Date(now()).toISOString(),acknowledged:true,documents:savedDocs};
     db.submissions.push(submission);invite.usedAt=now();save();
     return send(res,201,{ok:true,id:submission.id,message:'Submission received. Onboard will review documents before any site access or work is authorised.'});
    }
    return send(res,405,{error:'Method not allowed'});
   }
   return send(res,404,{error:'Not found'});
  }catch(e){return send(res,400,{error:e.message||'Request failed'})}
 }
 return {handler,findInvite};
}
if(require.main===module){
 const portal=createPortal();
 http.createServer(portal.handler).listen(Number(process.env.PORT||8787),process.env.RAILWAY_ENVIRONMENT?'0.0.0.0':'127.0.0.1',()=>console.log('Contractor portal is accepting requests; require HTTPS and administrator protections before public use'));
}
module.exports={createPortal};
