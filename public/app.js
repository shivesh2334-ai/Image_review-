'use strict';
const $=id=>document.getElementById(id);
const canvas=$('viewer'), ctx=canvas.getContext('2d');
let video, cancelLoad=()=>{};
let media=null,url='',name='',marks=[],review=null,placing=false,busy=false,frameSeconds=1/30, frameReady=false, seekQueue=Promise.resolve(), serial=0;
const message=s=>{$('status').textContent=s};
const clock=t=>Number(t).toFixed(2)+' s';
const current=()=>video&&media===video?video.currentTime:0;
let aiConfig;
let redactions=[], redacting=false, redactionStart=null;
function controls(){
 const moving=media===video&&frameReady&&!busy;
 for(const id of ['back','next','time']) $(id).disabled=!moving;
 for(const id of ['mark','snapshot']) $(id).disabled=!media||!frameReady||busy;
 $('analyse').disabled=!media||!frameReady||busy||!aiConfig?.endpointConfigured;
 $('redact').disabled=!frameReady||busy;
 $('undoRedaction').disabled=!redactions.length||busy;
 $('clearRedactions').disabled=!redactions.length||busy;
 for(const id of ['file','demo','modality','request','clinicalContext','sampling','consent','reviewAccess']) $(id).disabled=busy;
 document.querySelectorAll('[data-prompt]').forEach(button=>{button.disabled=busy});
}
function paintStudy(target,width,height){
 target.drawImage(media,0,0,width,height);
 target.fillStyle='#000';
 for(const {left,top,right,bottom} of redactions){
  const x=Math.max(0,Math.floor(left*width)-2);
  const y=Math.max(0,Math.floor(top*height)-2);
  const endX=Math.min(width,Math.ceil(right*width)+2);
  const endY=Math.min(height,Math.ceil(bottom*height)+2);
  target.fillRect(x,y,endX-x,endY-y);
 }
}
function draw(){
 ctx.fillStyle='#080d12';ctx.fillRect(0,0,canvas.width,canvas.height);
 if(!media||!frameReady){
  ctx.fillStyle='#b1c1cf';ctx.font='22px system-ui';ctx.fillText('Load a study to begin',30,65);return;
 }
 paintStudy(ctx,canvas.width,canvas.height);
 if(redactionStart){
  ctx.strokeStyle='#82dfdc';ctx.lineWidth=2;ctx.beginPath();
  ctx.arc(redactionStart.x*canvas.width,redactionStart.y*canvas.height,5,0,2*Math.PI);ctx.stroke();
 }
 for(const m of marks.filter(m=>Math.abs(m.time-current())<Math.max(frameSeconds/2,0.018))){
  const x=m.x*canvas.width,y=m.y*canvas.height;
  ctx.font='bold '+Math.max(13,canvas.width/48)+'px system-ui';
  const title=m.label+(m.source==='AI'?' · AI suggestion':'');
  const textWidth=ctx.measureText(title).width;
  const left=Math.max(0,Math.min(canvas.width-textWidth-10,x+13));
  const top=Math.max(0,y-26);
  const color=m.kind==='finding'?'#ffc56b':'#82dfdc';
  if(m.box){
   const bx=m.box.x0*canvas.width,by=m.box.y0*canvas.height;
   const bw=(m.box.x1-m.box.x0)*canvas.width,bh=(m.box.y1-m.box.y0)*canvas.height;
   if(bw>1&&bh>1){
    ctx.save();ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.setLineDash([5,4]);ctx.strokeRect(bx,by,bw,bh);ctx.restore();
   }
  }
  ctx.fillStyle='#09121bdc';ctx.fillRect(left,top,textWidth+10,23);
  ctx.strokeStyle=ctx.fillStyle=color;
  ctx.lineWidth=2;ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.stroke();
  ctx.fillText(title,left+5,top+17);
 }
 $('position').textContent=media===video?clock(current()):'Still image';
}
function list(){
 $('marks').replaceChildren();
 marks.forEach((m,i)=>{
  const li=document.createElement('li');li.className=m.kind==='finding'?'finding':'tag';
  const jump=document.createElement('button');jump.textContent=clock(m.time);
  jump.onclick=()=>{if(!busy)moveFrame(m.time)};
  const label=document.createTextNode(' '+m.label+' · '+m.source+' ');
  const edit=document.createElement('button');edit.textContent='Rename';
  edit.onclick=()=>{const value=prompt('Annotation label',m.label)?.trim();if(value){m.label=value.slice(0,120);list();draw()}};
  const remove=document.createElement('button');remove.textContent='Remove';remove.onclick=()=>{marks.splice(i,1);list();draw()};
  li.append(jump,label,edit,remove);$('marks').append(li);
 });
}
function reset(){
 redactions=[];
 stopRedaction();
 invalidateConsent();
 $('redactionCount').textContent='';
 $('reportSection').hidden=true;
 $('report').textContent='';
 serial++; if(url)URL.revokeObjectURL(url); url='';
 cancelLoad();
 if(video){video.removeAttribute('src');video.load();video=null;}
 media=null;frameReady=false;marks=[];review=null;placing=false;
 $('mark').setAttribute('aria-pressed','false');$('mark').textContent='Place marker';
 $('position').textContent='No study';$('time').value=0;$('time').max=0;list();controls();draw();
}
function size(w,h){const ratio=Math.min(1,1100/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio))}
function seek(t){
 const revision=serial;
 const task=seekQueue.catch(()=>{}).then(()=>new Promise((resolve,reject)=>{
  if(revision!==serial||!video||media!==video)return resolve();
  if(video.error||!Number.isFinite(video.duration))return reject(Error('The video can no longer be decoded.'));
  const source=video;
  const target=Math.max(0,Math.min(video.duration-0.001,t));
  if(!source.seeking&&source.readyState>=2&&Math.abs(target-source.currentTime)<0.0005){$('time').value=source.currentTime;draw();return resolve()}
  const tidy=()=>{
   clearTimeout(timeout);
   source.removeEventListener('seeked',done);
   source.removeEventListener('loadeddata',done);
   source.removeEventListener('error',failed);
  };
  const failed=()=>{tidy();reject(Error('Unable to decode the selected video frame.'))};
  const done=()=>{
   if(source.seeking||source.readyState<2)return;
   tidy();
   if(revision===serial){$('time').value=source.currentTime;draw()}
   resolve();
  };
  const timeout=setTimeout(()=>{tidy();reject(Error('Frame seek timed out.'))},3500);
  source.addEventListener('seeked',done);
  source.addEventListener('loadeddata',done);
  source.addEventListener('error',failed);
  try{source.currentTime=target;done()}catch{failed()}
 }));
 seekQueue=task;return task;
}
const videoTypes=new Map([
 ['mov','video/quicktime'],['qt','video/quicktime'],['mp4','video/mp4'],['m4v','video/mp4'],
 ['webm','video/webm'],['ogv','video/ogg'],['3gp','video/3gpp'],['3g2','video/3gpp2'],
 ['avi','video/x-msvideo'],['mkv','video/x-matroska'],['mpg','video/mpeg'],['mpeg','video/mpeg']
]);
const stillTypes=new Map([
 ['jpg','image/jpeg'],['jpeg','image/jpeg'],['jfif','image/jpeg'],['png','image/png'],
 ['webp','image/webp'],['bmp','image/bmp'],['gif','image/gif'],['avif','image/avif'],
 ['heic','image/heic'],['heif','image/heif'],['tif','image/tiff'],['tiff','image/tiff']
]);
const exportHint='Export a de-identified MP4 (H.264), JPEG or PNG from your imaging viewer.';
async function identifyMedia(file){
 const ext=file.name.toLowerCase().split('.').pop();
 const bytes=new Uint8Array(await file.slice(0,132).arrayBuffer());
 const ascii=(start,end)=>String.fromCharCode(...bytes.subarray(start,end));
 if(['dcm','dicom','ima'].includes(ext)||ascii(128,132)==='DICM'){
  throw Error('Native DICOM requires a DICOM viewer. '+exportHint);
 }
 if(['pdf','zip','nii','gz'].includes(ext)||ascii(0,5)==='%PDF-'||ascii(0,2)==='PK'){
  throw Error('This file is a document, archive or volume. '+exportHint);
 }
 const extensionType=videoTypes.get(ext)||stillTypes.get(ext);
 const atom=ascii(4,8),brand=ascii(8,12);
 let detected='';
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)detected='image/jpeg';
 else if(bytes[0]===137&&ascii(1,4)==='PNG')detected='image/png';
 else if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP')detected='image/webp';
 else if(ascii(0,4)==='RIFF'&&ascii(8,12)==='AVI ')detected='video/x-msvideo';
 else if(ascii(0,6)==='GIF87a'||ascii(0,6)==='GIF89a')detected='image/gif';
 else if(atom==='ftyp'){
  if(['avif','avis'].includes(brand))detected='image/avif';
  else if(['heic','heix','hevc','hevx','mif1','msf1'].includes(brand))detected='image/heic';
  else detected=brand==='qt  '?'video/quicktime':(extensionType?.startsWith('video/')?extensionType:'video/mp4');
 }else if(['moov','mdat','wide'].includes(atom))detected='video/quicktime';
 const type=detected||extensionType||file.type;
 if(!/^(video|image)\//.test(type)||type==='image/svg+xml'){
  throw Error('Unsupported imaging file format. '+exportHint);
 }
 const types=[type];
 if(type==='video/quicktime'||atom==='ftyp'&&type.startsWith('video/')){
  const alternative=type==='video/quicktime'?'video/mp4':'video/quicktime';
  types.push(alternative);
 }
 return types;
}
function loadMedia(file,type){
 return new Promise((resolve,reject)=>{
  const isVideo=type.startsWith('video/');
  const source=isVideo?document.createElement('video'):new Image();
  const objectUrl=URL.createObjectURL(file.type===type?file:file.slice(0,file.size,type));
  const loadFrame=$('loadVideoFrame');
  let timer,settled=false;
  const cleanup=()=>{
   settled=true;
   clearTimeout(timer);
   source.onloadeddata=source.onloadedmetadata=source.oncanplay=source.onplaying=source.onload=source.onerror=null;
   loadFrame.hidden=true;
   loadFrame.onclick=null;
   cancelLoad=()=>{};
  };
  const fail=(error)=>{
   if(settled)return;
   cleanup();
   URL.revokeObjectURL(objectUrl);
   if(isVideo){source.removeAttribute('src');source.load();}
   reject(error);
  };
  const ready=()=>{
   if(settled||isVideo&&source.readyState<2)return;
   if(isVideo&&(!source.videoWidth||!Number.isFinite(source.duration)||source.duration<=0)){
    return fail(Error('No seekable video track.'));
   }
   cleanup();
   if(isVideo)source.pause();
   resolve({source,objectUrl});
  };
  const waitForDecode=()=>{timer=setTimeout(()=>fail(Error('Media load timed out.')),12000)};
  waitForDecode();
  cancelLoad=()=>fail(Error('Media load canceled.'));
  source.onerror=()=>fail(Error('Media decoder rejected this file.'));
  if(isVideo){
   source.muted=true;source.playsInline=true;source.preload='auto';
   source.onloadeddata=source.oncanplay=source.onplaying=ready;
   source.onloadedmetadata=()=>{
    if(!source.videoWidth||!Number.isFinite(source.duration)||source.duration<=0){
     return fail(Error('No seekable video track.'));
    }
    ready();
    if(settled)return;
    clearTimeout(timer);
    loadFrame.hidden=false;
    $('frameNote').textContent='If the preview does not appear, select Load first frame.';
    loadFrame.onclick=()=>{
     if(settled)return;
     clearTimeout(timer);waitForDecode();
     source.play().then(ready,()=>fail(Error('The browser blocked video playback.')));
    };
   };
  }else source.onload=ready;
  source.src=objectUrl;
 });
}
$('file').onchange=async()=>{
 const file=$('file').files[0];
 $('file').value='';
 if(!file)return;
 reset();
 const revision=serial;
 message('Loading study…');
 $('frameNote').textContent='Opening '+file.name;
 try{
  if(!file.size)throw Error('This file is empty.');
  const types=await identifyMedia(file);
  for(const type of types){
   if(revision!==serial)return;
   let loaded;
   try{loaded=await loadMedia(file,type)}catch{continue}
   if(revision!==serial){URL.revokeObjectURL(loaded.objectUrl);return;}
   name=file.name;media=loaded.source;url=loaded.objectUrl;
   if(type.startsWith('video/')){
    video=media;frameSeconds=1/30;
    size(video.videoWidth,video.videoHeight);$('time').max=video.duration;
    $('frameNote').textContent='Video loaded. Frame buttons step by approximately 33 ms.';
   }else{
    size(media.naturalWidth,media.naturalHeight);
    $('frameNote').textContent='Still image loaded.';
   }
   frameReady=true;message('');controls();draw();return;
  }
  throw Error(types[0].startsWith('video/')
   ? 'This browser could not decode the video. Try another browser or export it as MP4 using H.264 video.'
   : 'This browser could not decode the image. Export it as JPEG or PNG.');
 }catch(error){
  if(revision!==serial)return;
  $('frameNote').textContent='Select another file to continue.';
  message(error.message);
 }
};
function invalidateConsent(){$('consent').checked=false;}
function stopRedaction(){
 redacting=false;redactionStart=null;
 $('redact').setAttribute('aria-pressed','false');
 $('redact').textContent='Cover identifier';
}
function updateRedactions(){
 invalidateConsent();
 $('redactionCount').textContent=redactions.length ? redactions.length+' redaction(s) applied to every frame.' : '';
 controls();draw();
}
function moveFrame(time){
 stopRedaction();invalidateConsent();draw();
 seek(time).catch(e=>message(e.message));
}
$('time').onchange=e=>moveFrame(Number(e.target.value));
$('back').onclick=()=>moveFrame(current()-frameSeconds);
$('next').onclick=()=>moveFrame(current()+frameSeconds);
for(const id of ['modality','request','clinicalContext','sampling'])$(id).addEventListener('input',invalidateConsent);
document.querySelectorAll('[data-prompt]').forEach(b=>b.onclick=()=>{
 $('request').value=b.dataset.prompt;invalidateConsent();$('request').focus();
});
$('redact').onclick=()=>{
 if(redacting){stopRedaction();message('');draw();return}
 if(placing)$('mark').click();
 redacting=true;
 $('redact').textContent='Cancel redaction';
 $('redact').setAttribute('aria-pressed','true');
 message('Tap one corner of the identifier, then tap the opposite corner.');
};
$('undoRedaction').onclick=()=>{
 redactions.pop();stopRedaction();updateRedactions();
};
$('clearRedactions').onclick=()=>{
 redactions=[];stopRedaction();updateRedactions();
};
$('mark').onclick=()=>{
 if(!placing&&!$('label').value.trim()){message('Enter a label before placing a marker.');$('label').focus();return}
 stopRedaction();draw();
 placing=!placing;$('mark').setAttribute('aria-pressed',String(placing));$('mark').textContent=placing?'Cancel marker':'Place marker';
 if(placing)message('Select a point on the image.');
};
canvas.onclick=e=>{
 if((!placing&&!redacting)||!media||busy)return;
 const r=canvas.getBoundingClientRect();
 const scale=Math.min(r.width/canvas.width,r.height/canvas.height);
 const w=canvas.width*scale,h=canvas.height*scale;
 const x=(e.clientX-r.left-(r.width-w)/2)/w,y=(e.clientY-r.top-(r.height-h)/2)/h;
 if(x<0||x>1||y<0||y>1)return;
 if(redacting){
  if(!redactionStart){
   redactionStart={x,y};message('Tap the opposite corner.');draw();return;
  }
  const left=Math.min(x,redactionStart.x),right=Math.max(x,redactionStart.x);
  const top=Math.min(y,redactionStart.y),bottom=Math.max(y,redactionStart.y);
  if((right-left)*canvas.width<3||(bottom-top)*canvas.height<3){
   message('Choose an opposite corner that covers the whole identifier.');return;
  }
  redactions.push({left,top,right,bottom});
  stopRedaction();updateRedactions();message('Identifier covered. Check all frames for other identifiers.');return;
 }
 const label=$('label').value.trim().slice(0,120);
 if(!label){message('Enter an annotation label.');return}
 marks.push({x,y,time:current(),label,kind:$('kind').value,source:'Manual'});
 $('mark').click();message('');list();draw();
};
function save(blob,name){const href=URL.createObjectURL(blob);const a=document.createElement('a');a.href=href;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(href),1000)}
function formatReport(){
 const model=review.model ? 'Model: '+review.model+'\n' : '';
 return 'Preliminary AI imaging report\n'+model+'Sample times: '+review.frameTimes.map(clock).join(', ')+'\n\n'+review.summary+'\n\nLimitations\n'+review.limitations;
}
$('downloadReport').onclick=()=>{
 if(review)save(new Blob([formatReport()],{type:'text/plain;charset=utf-8'}),'imaging-report.txt');
};
$('snapshot').onclick=()=>canvas.toBlob(b=>{if(b)save(b,'annotated-frame.png')});
$('export').onclick=()=>save(new Blob([JSON.stringify({study:name,modality:$('modality').value,request:$('request').value,review,annotations:marks},null,2)],{type:'application/json'}),'imaging-review.json');
$('analyse').onclick=async()=>{
 if(busy||!frameReady||!aiConfig?.endpointConfigured)return;
 if(redacting)return message('Finish or cancel the current redaction before AI review.');
 if(!$('consent').checked)return message('Confirm de-identification and approval before AI review.');
 const accessCode=$('reviewAccess').value.trim();
 if(aiConfig?.accessTokenRequired&&!accessCode)return message('Enter the AI review access code.');
 const request=$('request').value.trim();if(!request)return message('Enter a review request.');
 const modality=$('modality').value,context=$('clinicalContext').value.trim();
 const sweep=$('sampling').value==='sweep';
 busy=true;controls();const start=current();message('Preparing selected images…');
 try{
  const times=media===video&&sweep?Array.from({length:8},(_,i)=>video.duration*(i+.5)/8):[start];
  const frames=[];
  for(const t of times){
   await seek(t);
   const w=media===video?video.videoWidth:media.naturalWidth,h=media===video?video.videoHeight:media.naturalHeight;
   const copy=document.createElement('canvas'),ratio=Math.min(1,768/Math.max(w,h));
   copy.width=Math.max(1,Math.round(w*ratio));copy.height=Math.max(1,Math.round(h*ratio));
   paintStudy(copy.getContext('2d'),copy.width,copy.height);
   frames.push({time:current(),image:copy.toDataURL('image/jpeg',.78)});
  }
  message('Reviewing '+frames.length+' selected image(s)…');
  const response=await fetch('/api/review',{method:'POST',headers:{'Content-Type':'application/json',...(accessCode?{'X-Imaging-Review-Token':accessCode}:{})},body:JSON.stringify({request,context,modality,frames,consent:true})});
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw Error(result?.error||'Review failed (HTTP '+response.status+').');
  if(!result||typeof result.summary!=='string'||typeof result.limitations!=='string'||!Array.isArray(result.annotations))throw Error('The server returned an invalid review.');
  review={summary:result.summary,limitations:result.limitations,report:result.report,provider:result.provider??aiConfig?.provider,model:result.model??aiConfig?.model,frameTimes:frames.map(f=>f.time)};
  $('report').textContent=formatReport();
  $('reportSection').hidden=false;
  marks.push(...result.annotations.map(m=>({...m,time:frames[m.frame].time,source:'AI'})));
  list();message('Preliminary report ready.');
 }catch(e){message(e.message)}finally{
  try{await seek(start)}catch{} busy=false;controls();draw();
 }
};
$('demo').onclick=async()=>{
 reset(); $('modality').value='CT';name='Pulmonary embolism teaching schematic';
 const revision=serial;
 const im=new Image();media=im;
 im.onload=()=>{if(revision!==serial)return;size(im.naturalWidth,im.naturalHeight);frameReady=true;
  marks=[{x:.51,y:.40,time:0,label:'Main pulmonary artery',kind:'anatomy',source:'Teaching'},{x:.33,y:.53,time:0,label:'Right pulmonary artery filling defect',kind:'finding',source:'Teaching'}];
  $('frameNote').textContent='Illustrative schematic · patient right is image left.';
  $('request').value='Show the illustrated right pulmonary artery filling defect.';
  message('Teaching example: a dark filling defect interrupts the contrast-filled right pulmonary artery. Review the full CTPA series to confirm a suspected embolus.');list();controls();draw()
 };im.src='pe-case.svg';
};
fetch('/api/config').then(r=>r.ok?r.json():null).then(cfg=>{
 aiConfig=cfg;
 $('reviewAccessRow').hidden=!cfg?.endpointConfigured||!cfg.accessTokenRequired;
 $('modelNote').textContent=cfg?.endpointConfigured
  ? `AI review sends sampled images and your request to ${cfg.model}${cfg.provider==='claude'?' via Anthropic':''}. Manual review stays in your browser.`
  : 'AI review is unavailable until the model is configured. Manual review stays in your browser.';
}).catch(()=>{
 $('modelNote').textContent='AI configuration could not be loaded. Manual review stays in your browser.';
}).finally(controls);
controls();draw();
