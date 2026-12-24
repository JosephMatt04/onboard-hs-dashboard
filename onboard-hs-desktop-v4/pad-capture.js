'use strict';
const {createHash,randomUUID}=require('node:crypto');
const SESSION_MS=90000;
const MAX_PIXELS=12000000;

// Read image data only; never read text, files or HTML from the clipboard.
// The existing image is fingerprinted at arm time and never returned.
function createPadCapture({clipboard,clock=Date.now,tokenFactory=randomUUID}){
 let session=null;
 function snapshot(){
  const image=clipboard.readImage();
  if(!image||image.isEmpty())return {hash:'empty',image:null};
  const {width,height}=image.getSize();
  if(!width||!height||width*height>MAX_PIXELS)return {hash:'oversize',image:null};
  const png=image.toPNG();
  if(!png.length||png.length>32*1024*1024)return {hash:'oversize',image:null};
  return {hash:createHash('sha256').update(png).digest('hex'),image};
 }
 function start(owner){
  session=null;
  try{
   const baseline=snapshot().hash;
   session={owner,token:tokenFactory(),baseline,expiresAt:clock()+SESSION_MS};
   return {ok:true,token:session.token,expiresAt:session.expiresAt};
  }catch{return {ok:false,error:'Windows clipboard is busy. Try starting the pad capture again.'}}
 }
 function poll(owner,token){
  if(!session||session.owner!==owner||session.token!==token)return {ok:false,done:true,error:'Capture session is no longer active.'};
  if(clock()>=session.expiresAt){session=null;return {ok:false,done:true,error:'No new signature received. Start capture again.'}}
  try{
   const next=snapshot();
   if(!next.image||next.hash===session.baseline)return {ok:true,pending:true};
   const {width,height}=next.image.getSize(),scale=Math.min(1,1200/width,400/height);
   const output=scale<1?next.image.resize({width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))}):next.image;
   const png=output.toPNG();
   if(!png.length||png.length>5*1024*1024)return {ok:true,pending:true};
   session=null;
   return {ok:true,image:'data:image/png;base64,'+png.toString('base64')};
  }catch{return {ok:true,pending:true}}
 }
 function cancel(owner,token){
  if(session&&session.owner===owner&&session.token===token)session=null;
  return {ok:true};
 }
 function cancelOwner(owner){if(session?.owner===owner)session=null}
 return {start,poll,cancel,cancelOwner};
}
module.exports={createPadCapture,SESSION_MS};
