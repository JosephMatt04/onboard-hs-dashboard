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
 // The uninvited registration route is public. These coarse process limits are
 // defence-in-depth, NOT a substitute for Railway/WAF abuse controls.
 const rateHits=new Map();
 let totalHits=[];
 function publicAllowed(req){
  const cutoff=now()-10*60*1000;
  totalHits=totalHits.filter(t=>t>cutoff);
  const address=String(req.socket.remoteAddress||'unknown');
  const key=sha(address);
  const hits=(rateHits.get(key)||[]).filter(t=>t>cutoff);
  if(totalHits.length>=120||hits.length>=30)return false;
  hits.push(now());totalHits.push(now());rateHits.set(key,hits);
  if(rateHits.size>10000)rateHits.clear();
  return true;
 }
 function parseSubmission(input,company,work,invitationId,source){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid submission details');
  const contactName=clean(input.contactName,140),email=clean(input.email,180),phone=clean(input.phone,70);
  if(!company||!work)throw Error('Company and planned work are required');
  if(!contactName||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Contact name and a valid email are required');
  if(input.acknowledged!==true)throw Error('Please confirm the declaration before submitting');
  const documents=Array.isArray(input.documents)?input.documents:[];
  if(documents.length>8)throw Error('Maximum eight documents');
  let totalFileBytes=0;
  const savedDocs=[];
  for(const doc of documents){
   if(!doc||typeof doc!=='object'||typeof doc.data!=='string')throw Error('Invalid document data');
   const name=clean(doc.name,120),category=clean(doc.category,30);
   if(!['RAMS','Insurance','Competence','Other'].includes(category))throw Error('Choose a document category');
   if(!/\.(pdf|png|jpg|jpeg)$/i.test(name)||!/^data:(application\/pdf|image\/(png|jpeg));base64,[A-Za-z0-9+/=]+$/.test(doc.data))throw Error('Only PDF, JPG and PNG documents accepted');
   const bytes=Buffer.from(doc.data.split(',')[1],'base64');
   if(!bytes.length||bytes.length>5*1024*1024)throw Error('Each document must be at most 5 MB');
   totalFileBytes+=bytes.length;
   if(totalFileBytes>8*1024*1024)throw Error('Combined documents must not exceed 8 MB');
   // Reject arbitrary payloads merely renamed with .pdf/.png/.jpg.
   const validPdf=/^%PDF-/.test(bytes.toString('ascii',0,5));
   const validPng=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
   const validJpeg=bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
   if(!((/\.pdf$/i.test(name)&&validPdf)||(/\.png$/i.test(name)&&validPng)||(/\.(jpe?g)$/i.test(name)&&validJpeg)))throw Error('Document content does not match its file type');
   savedDocs.push({name,category,data:doc.data,size:bytes.length});
  }
  return {id:crypto.randomUUID(),invitationId,source,company,work,contactName,email,phone,
   proposedDates:clean(input.proposedDates,160),ramsReference:clean(input.ramsReference,250),
   competence:clean(input.competence,2500),notes:clean(input.notes,2500),
   submittedAt:new Date(now()).toISOString(),acknowledged:true,documents:savedDocs};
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
   if(method==='GET'&&url.pathname==='/qr-generator.js'){
    const js=fs.readFileSync(path.join(__dirname,'public','qr-generator.js'),'utf8');
    res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});
    return res.end(js);
   }
   if(method==='GET'&&url.pathname==='/'){
    const html=fs.readFileSync(path.join(__dirname,'public','home.html'),'utf8');
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
    return res.end(html);
   }
   if(method==='GET'&&url.pathname==='/register'){
    const html=fs.readFileSync(path.join(__dirname,'public','index.html'),'utf8');
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
     'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
    return res.end(html);
   }
   if(url.pathname==='/api/register'){
    if(method!=='POST')return send(res,405,{error:'Method not allowed'});
    if(String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json')
     return send(res,415,{error:'JSON submissions only'});
    const origin=req.headers.origin;
    if(origin){let parsed;try{parsed=new URL(origin)}catch(e){return send(res,403,{error:'Invalid request origin'})}
     if(parsed.host!==req.headers.host)return send(res,403,{error:'Cross-site submissions are not allowed'});}
    if(!publicAllowed(req))return send(res,429,{error:'Too many submissions. Please try again later'},{'Retry-After':'600'});
    const input=await readBody(req);
    if(typeof input.website==='string'&&input.website.trim())return send(res,201,{ok:true,message:'Submission received. Onboard will review your details.'});
    const company=clean(input.company,140),work=clean(input.work,500);
    if(!company||!work)return send(res,400,{error:'Please enter your company and the work to be undertaken'});
    let submission;
    try{submission=parseSubmission(input,company,work,null,'self-registration')}
    catch(e){return send(res,400,{error:e.message})}
    db.submissions.push(submission);
    try{save()}catch(e){db.submissions.pop();throw e}
    return send(res,201,{ok:true,id:submission.id,message:'Registration received. Onboard will review your details and documents before any site access or work is authorised.'});
   }
   if(method==='GET'&&url.pathname==='/admin'){
    const html=fs.readFileSync(path.join(__dirname,'public','admin.html'),'utf8');
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"});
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
    // Work Wallet-style document review queue. Summaries intentionally omit base64 file contents.
   if(url.pathname==='/api/admin/overview'&&method==='GET'){
    const statuses=['Pending Review','Information Requested','Documents Checked','Rejected'];
    const submissions=db.submissions.map(item=>({
     id:item.id,company:item.company,contactName:item.contactName,email:item.email,
     work:item.work,proposedDates:item.proposedDates||'',submittedAt:item.submittedAt,
     status:statuses.includes(item.review?.status)?item.review.status:'Pending Review',
     reviewedAt:item.review?.reviewedAt||null,
     reviewedBy:item.review?.reviewedBy||'',
     documentCount:Array.isArray(item.documents)?item.documents.length:0,
     categories:Array.from(new Set((item.documents||[]).map(d=>d.category)))
    }));
    return send(res,200,{submissions,count:submissions.length,
     pending:submissions.filter(x=>x.status==='Pending Review').length,
     checked:submissions.filter(x=>x.status==='Documents Checked').length,
     actionRequired:submissions.filter(x=>x.status==='Information Requested').length,
     rejected:submissions.filter(x=>x.status==='Rejected').length});
   }
   const recordRoute=/^\\/api\\/admin\\/submission\\/([0-9a-f-]{36})$/.exec(url.pathname);
   if(recordRoute&&method==='GET'){
    const record=db.submissions.find(x=>x.id===recordRoute[1]);
    return record?send(res,200,{submission:record}):send(res,404,{error:'Submission not found'});
   }
   const reviewRoute=/^\\/api\\/admin\\/review\\/([0-9a-f-]{36})$/.exec(url.pathname);
   if(reviewRoute&&method==='POST'){
    const item=db.submissions.find(x=>x.id===reviewRoute[1]);
    if(!item)return send(res,404,{error:'Submission not found'});
    const input=await readBody(req);
    const allowed=['Pending Review','Information Requested','Documents Checked','Rejected'];
    if(!allowed.includes(input.status))return send(res,400,{error:'Invalid review status'});
    const reviewedBy=clean(input.reviewedBy,100);
    const note=clean(input.note,1000);
    if(!reviewedBy)return send(res,400,{error:'Enter the name of the Onboard reviewer'});
    if(['Information Requested','Rejected'].includes(input.status)&&!note)return send(res,400,{error:'Enter an explanation for this decision'});
    const previous=item.review;
    const history=Array.isArray(previous?.history)?previous.history.slice(-49):[];
    const reviewedAt=new Date(now()).toISOString();
    history.push({status:input.status,reviewedBy,note,reviewedAt});
    item.review={status:input.status,reviewedBy,note,reviewedAt,history};
    try{save()}catch(e){item.review=previous;throw e}
    return send(res,200,{ok:true,id:item.id,review:item.review,
     warning:'Document review is not permission to enter site or start work'});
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
     let submission;
     try{submission=parseSubmission(input,invite.company,invite.work,invite.id,'invitation')}
     catch(e){return send(res,400,{error:e.message})}
     if(!findInvite(match[1]))return send(res,409,{error:'Invitation already used'});
     db.submissions.push(submission);invite.usedAt=now();
     try{save()}catch(e){db.submissions.pop();invite.usedAt=null;throw e}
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
