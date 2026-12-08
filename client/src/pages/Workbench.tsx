import { useEffect,useRef,useState } from 'react';
import { Link,useLocation,useParams,useSearch } from 'wouter';
import { trpc } from '@/lib/trpc';
import { IPS,IP_IDS,type IpId } from '@shared/ipRules';
import { newId } from '@shared/id';
import { Button } from '@/components/ui/button';
import { IpSymbol } from '@/components/UploadDialog';
import { mediaUrl,uploadDirect,downloadCaption } from '@/lib/hub';
import { Upload,ImagePlus,Sparkles,Copy,Save,Download,ChevronDown,ChevronRight,ArrowRight,Check,Loader2,Film,Plus,FileText,RefreshCw,History,ShieldCheck,AlertCircle } from 'lucide-react';
import { toast } from 'sonner';

function rpcErrorCode(error:unknown){
 if(!error||typeof error!=='object')return undefined;
 const value=error as {data?:{code?:unknown};shape?:{data?:{code?:unknown}};code?:unknown};
 const code=value.data?.code??value.shape?.data?.code??value.code;
 return typeof code==='string'?code:undefined;
}
function canContinueRecognition(error:unknown){
 const code=rpcErrorCode(error);
 // Recognition is optional. Permission, missing-work and concurrency errors are not.
 return !code||['BAD_REQUEST','INTERNAL_SERVER_ERROR','TIMEOUT','BAD_GATEWAY','SERVICE_UNAVAILABLE','TOO_MANY_REQUESTS'].includes(code);
}
function technicalNotice(error:unknown,fallback:string){
 switch(rpcErrorCode(error)){
  case 'UNAUTHORIZED':return '登录状态已失效，请重新登录后重试。';
  case 'FORBIDDEN':return '你没有操作这份作品的权限。';
  case 'NOT_FOUND':return '作品不存在，或你没有查看权限。';
  case 'CONFLICT':return '作品正在处理或已更新，请刷新后再试，避免覆盖修改。';
  default:return fallback;
 }
}

async function videoPoster(file:File):Promise<{poster:File|null;duration:number|null}>{
 return new Promise(resolve=>{
  const v=document.createElement('video'),url=URL.createObjectURL(file);let settled=false;
  function finish(poster:File|null){if(settled)return;settled=true;clearTimeout(timer);const duration=Number.isFinite(v.duration)&&v.duration>0&&v.duration<=86400?Math.ceil(v.duration):null;v.removeAttribute('src');v.load();URL.revokeObjectURL(url);resolve({poster,duration});}
  const timer=setTimeout(()=>finish(null),4500);
  v.preload='auto';v.muted=true;v.playsInline=true;
  v.onloadeddata=()=>{try{const c=document.createElement('canvas');c.width=Math.min(v.videoWidth,960);c.height=Math.round(v.videoHeight*c.width/v.videoWidth);if(!c.width||!c.height){finish(null);return;}c.getContext('2d')!.drawImage(v,0,0,c.width,c.height);c.toBlob(blob=>finish(blob?new File([blob],'视频预览首帧.jpg',{type:'image/jpeg'}):null),'image/jpeg',.85);}catch{finish(null);}};
  v.onerror=()=>finish(null);v.src=url;
 });
}
export default function Workbench(){
 const params=useParams<{id?:string}>(),search=useSearch();const [,navigate]=useLocation();
 const initial=new URLSearchParams(search).get('ip');const [ip,setIp]=useState<IpId>(IP_IDS.includes(initial as IpId)?initial as IpId:'panda');
 const [workId,setWorkId]=useState(params.id||'');const idRef=useRef(params.id||'');
 const q=trpc.works.get.useQuery({id:workId},{enabled:!!workId,retry:false});const access=trpc.team.access.useQuery();const list=trpc.works.list.useQuery(undefined,{retry:false});const utils=trpc.useUtils();
 const [platform,setPlatform]=useState<string>(ip==='thirdstreet'?'Instagram':'抖音'),[topic,setTopic]=useState(''),[episode,setEpisode]=useState(''),[notes,setNotes]=useState('');
 const [title,setTitle]=useState(''),[body,setBody]=useState(''),[tags,setTags]=useState(''),[busy,setBusy]=useState(''),[progress,setProgress]=useState(0),[stage,setStage]=useState(0),[copied,setCopied]=useState(false);
 const [dirty,setDirty]=useState(false),[infoDirty,setInfoDirty]=useState(false),[extra,setExtra]=useState(false),[history,setHistory]=useState(false),[notice,setNotice]=useState('');
 const dirtyRef=useRef(false),working=useRef(false);const videoInput=useRef<HTMLInputElement>(null),coverInput=useRef<HTMLInputElement>(null);const [localVideo,setLocalVideo]=useState(''),[localCover,setLocalCover]=useState('');const pendingCover=useRef<File|null>(null);
 const begin=trpc.assets.begin.useMutation(),complete=trpc.assets.complete.useMutation(),create=trpc.works.create.useMutation(),info=trpc.works.info.useMutation(),transcribe=trpc.ai.transcribe.useMutation(),identify=trpc.ai.identify.useMutation(),generate=trpc.ai.generate.useMutation(),save=trpc.works.save.useMutation(),attach=trpc.works.attachCover.useMutation(),approve=trpc.works.approve.useMutation();
 const w=q.data;const rule=IPS[ip];
 function edit(){dirtyRef.current=true;setDirty(true);setCopied(false);}
 function editInfo(){dirtyRef.current=true;setInfoDirty(true);setCopied(false);}
 useEffect(()=>{const next=params.id||'';if(idRef.current===next)return;idRef.current=next;setWorkId(next);setTitle('');setBody('');setTags('');setTopic('');setEpisode('');setNotes('');setLocalVideo('');setLocalCover('');setNotice('');setDirty(false);setInfoDirty(false);dirtyRef.current=false;setCopied(false);setStage(0);setExtra(false);setHistory(false);pendingCover.current=null;const requested=new URLSearchParams(search).get('ip');if(IP_IDS.includes(requested as IpId)){setIp(requested as IpId);setPlatform(IPS[requested as IpId].platforms[0]);}},[params.id,search]);
 useEffect(()=>{if(!w||busy)return;if(!dirty){setTitle(w.title);setBody(w.body);setTags(w.tags.map(t=>'#'+t).join(' '));}if(!infoDirty){setIp(w.ip as IpId);setPlatform(w.platform);setTopic(w.topic==='待识别作品'?'':w.topic);setEpisode(w.episode?String(w.episode):'');setNotes(w.notes);}setStage(w.body?3:1);},[w?.id,w?.revision,w?.updatedAt,busy]);
 useEffect(()=>{const fn=(e:BeforeUnloadEvent)=>{if(dirtyRef.current||working.current)e.preventDefault();};window.addEventListener('beforeunload',fn);return()=>window.removeEventListener('beforeunload',fn);},[]);
 useEffect(()=>()=>{if(localVideo)URL.revokeObjectURL(localVideo);},[localVideo]);
 useEffect(()=>()=>{if(localCover)URL.revokeObjectURL(localCover);},[localCover]);
 useEffect(()=>{const fn=(event:Event)=>{if(working.current)return;const choice=(event as CustomEvent).detail?.ip;if(choice&&IP_IDS.includes(choice))changeIp(choice);else videoInput.current?.click();};window.addEventListener('ginkgo-upload',fn);return()=>window.removeEventListener('ginkgo-upload',fn);},[workId,dirty,infoDirty,ip]);
 function changeIp(next:IpId){if(working.current)return;if((dirty||infoDirty)&&!window.confirm('切换IP将打开一份新作品，是否放弃尚未保存的修改？'))return;if(workId){navigate('/?ip='+next);return;}setIp(next);setPlatform(IPS[next].platforms[0]);setTopic('');setEpisode('');setNotice('');}
 async function upload(file:File,kind:'video'|'cover'){
  const a=await begin.mutateAsync({name:file.name,mime:file.type,size:file.size,kind});await uploadDirect(a.uploadUrl,file,setProgress);await complete.mutateAsync({id:a.id});return a.id;
 }
 async function refresh(id:string){await utils.works.get.invalidate({id});await utils.works.list.invalidate();}
 async function readResult(id:string){const current=await utils.works.get.fetch({id});setTitle(current.title);setBody(current.body);setTags(current.tags.map(t=>'#'+t).join(' '));setTopic(current.topic==='待识别作品'?'':current.topic);setEpisode(current.episode?String(current.episode):'');setNotes(current.notes);setIp(current.ip as IpId);setPlatform(current.platform);return current;}
 async function pipeline(id:string,overwrite=false){
  setNotice('');let current=await utils.works.get.fetch({id});
  if(current.body&&!overwrite){await readResult(id);setStage(3);return;}
  const revision=current.revision;
  if((current.notes+' '+(current.transcript||'')).trim().length<20){
   setStage(2);setBusy('正在识别视频配音');
   try{await transcribe.mutateAsync({id});}catch(error){if(!canContinueRecognition(error))throw error;console.warn('配音识别暂未完成，继续生成可编辑文案。');}
   current=await utils.works.get.fetch({id});
  }
  if((!current.topic||current.topic==='待识别作品')&&(current.notes+' '+(current.transcript||'')).trim()){
   setStage(2);setBusy('正在识别主题与教学点');
   try{await identify.mutateAsync({id});}catch(error){if(!canContinueRecognition(error))throw error;console.warn('主题识别暂未完成，继续生成可编辑文案，未知期数保持省略。');}
  }
  // The backend always validates access, processing locks and the original revision.
  setStage(3);setBusy('正在生成文案与话题');await generate.mutateAsync({id,overwrite,revision});
  await refresh(id);const latest=await readResult(id);
  if(!latest.body.trim()){setNotice('文案暂未生成，请重试。');return;}
  setStage(3);toast.success('文案和话题已生成，可以编辑、复制或下载');
 }
 async function selectVideo(file:File|undefined){
  if(!file||working.current)return;
  if(!['video/mp4','video/quicktime','video/webm'].includes(file.type)){toast.error('请选择MP4、MOV或WebM原视频');return;}if(file.size>500*1024*1024||!file.size){toast.error('视频不能为空，最大500MB');return;}
  if((dirty||infoDirty)&&workId&&!window.confirm('新视频会另存为一份作品，当前未保存修改将放弃。继续吗？'))return;
  working.current=true;setBusy('正在上传视频');setStage(1);setProgress(0);setNotice('');setTitle('');setBody('');setTags('');setDirty(false);setInfoDirty(false);dirtyRef.current=false;setCopied(false);setLocalVideo(URL.createObjectURL(file));setLocalCover('');let saved='';
  const newTopic=workId?'':topic,newEpisode=workId?'':episode,newNotes=workId?'':notes;
  try{
   const preview=await videoPoster(file);const videoId=await upload(file,'video');const cover=pendingCover.current||preview.poster;let coverId:string|null=null;
   if(cover){setBusy('正在保存视频预览');setLocalCover(URL.createObjectURL(cover));coverId=await upload(cover,'cover');}
   setBusy('正在保存作品');const candidate=newId();await create.mutateAsync({id:candidate,ip,episode:newEpisode?Number(newEpisode):null,topic:newTopic.trim()||'待识别作品',scene:'life',platform:platform as any,notes:newNotes,videoId,coverId,duration:preview.duration});saved=candidate;idRef.current=saved;setWorkId(saved);pendingCover.current=null;await utils.works.list.invalidate();
   await pipeline(saved);
  }catch(e:any){if(saved){setNotice(technicalNotice(e,'操作暂未完成，视频已保存，请重试。'));await refresh(saved).catch(()=>{});}else{setNotice(technicalNotice(e,'上传未完成，请重试。'));toast.error(e.message||'上传未完成，请重试');}}
  finally{working.current=false;setBusy('');setProgress(0);if(saved)navigate('/works/'+saved);}
 }
 async function persist(id:string){
  const current=await utils.works.get.fetch({id});
  if(infoDirty)await info.mutateAsync({id,topic,episode:episode?Number(episode):null,platform:platform as any,notes});
  if(dirty)await save.mutateAsync({id,revision:current.revision,title,body,tags:tags.split(/[\s,，]+/).filter(Boolean)});
  setDirty(false);setInfoDirty(false);dirtyRef.current=false;await refresh(id);
 }
 async function store(){const id=idRef.current;if(!id||working.current)return;working.current=true;setBusy('正在保存');try{await persist(id);toast.success('已保存');}catch(e:any){toast.error(e.message);}finally{working.current=false;setBusy('');}}
 async function regenerate(nextPlatform?:string){const id=idRef.current;if(!id||working.current)return;working.current=true;setBusy('正在准备文案');setNotice('');setCopied(false);try{await persist(id);if(nextPlatform){await info.mutateAsync({id,topic:topic||'待识别作品',episode:episode?Number(episode):null,platform:nextPlatform as any,notes});setPlatform(nextPlatform);}await pipeline(id,true);}catch(e:any){setNotice(technicalNotice(e,'操作暂未完成，素材和已有文案均已保留，请重试。'));await refresh(id).catch(()=>{});}finally{working.current=false;setBusy('');}}
 async function copy(){const id=idRef.current;if(!body||working.current)return;try{if(id&&(dirty||infoDirty))await persist(id);await navigator.clipboard.writeText([title,body,tags.split(/[\s,，]+/).filter(Boolean).map(t=>'#'+t.replace(/^#+/,'')).join(' ')].filter(Boolean).join('\n\n'));setCopied(true);setStage(4);toast.success('标题、正文和话题已复制，去发布平台直接粘贴即可');}catch{toast.error('复制失败，请选中文字手动复制');}}
 async function selectCover(file:File|undefined){if(!file||working.current)return;if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>15*1024*1024){toast.error('封面支持JPG、PNG、WebP，最大15MB');return;}setLocalCover(URL.createObjectURL(file));if(!workId){pendingCover.current=file;return;}working.current=true;setBusy('正在上传封面');try{const assetId=await upload(file,'cover');await attach.mutateAsync({id:workId,assetId});await refresh(workId);toast.success('封面已保存');}catch(e:any){toast.error(e.message);}finally{working.current=false;setBusy('');}}
 if(params.id&&q.isLoading)return <div className="flex min-h-[65vh] items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 size={18} className="animate-spin"/>正在打开视频与文案…</div>;
 if(params.id&&q.isError)return <div className="page-wrap"><Link href="/library">返回作品库</Link><p className="mt-8 text-sm text-muted-foreground">作品不存在，或你没有查看权限。</p></div>;
 const src=localVideo||(w?.videoId?mediaUrl(w.videoId):'');const poster=localCover||(w?.coverId?mediaUrl(w.coverId):'');
 const basicCaption=!!body&&!!w?.summary?.trim().startsWith('基础文案');
 return <div className="simple-workbench p-5 sm:p-7 lg:p-8">
  <div className="mb-5 flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-[25px] font-semibold tracking-tight">IP内容工作台</h1><p className="mt-2 text-[13px] text-muted-foreground">上传成片，自动出文案。创作者交作品，你统一看。</p></div>{workId&&<Button variant="outline" size="sm" onClick={()=>navigate('/')} disabled={!!busy}><Plus size={14}/>新建作品</Button>}</div>
  <div className="mb-6 grid max-w-3xl grid-cols-3 gap-2 sm:gap-3">{IP_IDS.map(id=><button key={id} aria-pressed={ip===id} disabled={!!busy} onClick={()=>changeIp(id)} className={`ip-switch flex min-h-[58px] items-center justify-center gap-2 rounded-md border px-2 text-[11px] font-medium sm:gap-3 sm:text-sm ${ip===id?'border-primary bg-primary/5 text-primary':'border-border bg-white text-[#5d6268]'}`}><IpSymbol ip={id} size={25}/><span>{IPS[id].name}</span></button>)}</div>
  <div className="workbench-progress mb-6 flex items-center justify-center gap-1.5 px-2 py-4 text-[10px] text-[#8c9096] sm:gap-5 sm:text-[13px]">{['上传视频','识别内容','生成文案','复制使用'].map((label,index)=><div key={label} className="contents"><div className={`flex flex-col items-center gap-1 whitespace-nowrap sm:flex-row sm:gap-2 ${stage>=index+1?'font-medium text-primary':''}`}><span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full sm:h-8 sm:w-8 ${stage>=index+1?'bg-primary text-white':'bg-[#f1f1f1] text-[#979a9e]'}`}>{stage>index+1?<Check size={14}/>:index+1}</span><span>{label}</span></div>{index<3&&<ArrowRight size={19} className="mx-0.5 h-3 w-3 shrink-0 text-[#d0d1d3] sm:mx-3 sm:h-[19px] sm:w-[19px]"/>}</div>)}</div>
  {busy&&<div role="status" className="mb-4 flex items-center gap-2 rounded-md border border-orange-100 bg-orange-50 px-4 py-3 text-xs text-[#b65a20]"><Loader2 size={14} className="shrink-0 animate-spin"/>{busy}{busy.includes('上传')?` · ${progress}%`:''}<span className="ml-auto hidden text-[10px] sm:inline">原片完整保存，请保持页面打开</span></div>}
  <div className="grid items-start gap-5 xl:grid-cols-[1.02fr_1fr]">
   <section className="workbench-card rounded-lg border bg-white p-5 sm:p-6"><div className="mb-5 flex items-center justify-between"><h2 className="text-lg font-semibold">本期素材</h2><span className="text-[10px] text-muted-foreground">{w?'已保存到作品库':'只需上传视频，其余选填'}</span></div>
    <input ref={videoInput} id="workbench-video" type="file" accept="video/mp4,video/quicktime,video/webm" className="sr-only" disabled={!!busy} onChange={e=>{selectVideo(e.target.files?.[0]);e.currentTarget.value='';}}/>
    <input ref={coverInput} id="workbench-cover" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={!!busy} onChange={e=>{selectCover(e.target.files?.[0]);e.currentTarget.value='';}}/>
    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_135px] 2xl:grid-cols-[minmax(0,1fr)_165px]"><div><p className="mb-2 text-xs text-[#6e7379]">视频素材</p>{src?<div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-md bg-[#24272a]"><video src={src} controls preload="metadata" poster={poster||undefined} className="h-full max-h-[330px] w-full object-contain"/><span className="pointer-events-none absolute left-2 top-2 rounded bg-black/45 px-2 py-1 text-[10px] text-white">视频预览</span></div>:<button disabled={!!busy} onClick={()=>videoInput.current?.click()} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();selectVideo(e.dataTransfer.files?.[0]);}} className="flex aspect-[4/3] w-full flex-col items-center justify-center rounded-md border border-dashed border-[#e4b89a] bg-[#fffaf6] px-3 text-center"><div className="mb-3 rounded-xl bg-white p-3 text-primary shadow-sm"><Upload size={28} strokeWidth={1.6}/></div><span className="text-sm font-medium text-[#44484c]">拖拽视频，或点击上传</span><span className="mt-2 text-[11px] text-[#9b8e83]">上传后自动识别并生成文案</span><span className="mt-4 text-[9px] text-[#aaa29c]">MP4 / MOV / WebM · 最大500MB</span></button>}<Button disabled={!!busy} className="mt-2.5 h-9 w-full text-[11px]" variant="outline" onClick={()=>videoInput.current?.click()}><Upload size={13}/>{src?'上传另一条视频':'选择视频'}</Button></div>
     <div><p className="mb-2 text-xs text-[#6e7379]">封面<span className="ml-1 text-[9px] text-muted-foreground">选填</span></p><button disabled={!!busy} onClick={()=>coverInput.current?.click()} className="flex aspect-[4/3] w-full flex-col items-center justify-center overflow-hidden rounded-md border bg-[#fafafa] sm:aspect-auto sm:h-[calc(100%-49px)] sm:max-h-[330px]">{poster?<img src={poster} className="h-full max-h-[330px] w-full object-contain" alt="视频首帧或上传封面"/>:<><ImagePlus size={27} className="text-[#b3b5b7]" strokeWidth={1.3}/><span className="mt-3 px-2 text-center text-[10px] leading-5 text-[#a5a8ab]">未传封面时<br/>自动截取视频首帧</span></>}</button><Button variant="outline" disabled={!!busy} size="sm" className="mt-2.5 h-9 w-full text-[11px]" onClick={()=>coverInput.current?.click()}><ImagePlus size={13}/>{poster?'替换封面':'上传封面'}</Button></div></div>
    {w&&<div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px]"><a className="inline-flex items-center gap-1 text-primary" href={mediaUrl(w.videoId,true)}><Download size={12}/>下载原视频</a>{w.coverId&&<a className="inline-flex items-center gap-1 text-[#777d83]" href={mediaUrl(w.coverId,true)}><Download size={12}/>下载封面</a>}<span className="text-[9px] text-muted-foreground">也可在视频上右键「另存为」</span></div>}
    {workId&&<p className="mt-3 text-[9px] text-[#a0a4a8]">上传另一条视频会另存新作品，不覆盖当前原片。</p>}
    <div className="mt-5 border-t pt-4"><button onClick={()=>setExtra(!extra)} aria-expanded={extra} className="flex w-full items-center justify-between text-xs text-[#73797f]">备注 / 主题 / 期数（选填）<ChevronDown size={14} className={extra?'rotate-180':''}/></button>{extra&&<div className="mt-4 space-y-3"><div className="grid grid-cols-[1fr_95px] gap-3"><div><label className="field-label" htmlFor="workbench-topic">{ip==='panda'?'本期成语':'本期主题'} · 选填，可修改</label><input id="workbench-topic" className="field-input text-xs" value={topic} maxLength={240} placeholder="选填，可用于细化文案" disabled={!!busy} onChange={e=>{setTopic(e.target.value);editInfo();}}/></div><div><label className="field-label" htmlFor="workbench-episode">期数 · 选填</label><input id="workbench-episode" type="number" min="1" max="9999" className="field-input text-xs" value={episode} placeholder="如 8" disabled={!!busy} onChange={e=>{setEpisode(e.target.value);editInfo();}}/></div></div><div className="flex items-center justify-between"><label className="field-label !mb-0" htmlFor="workbench-notes">备注（选填）</label><label className="cursor-pointer text-[10px] text-primary"><FileText size={11} className="mr-1 inline"/>导入字幕<input className="sr-only" type="file" accept=".srt,.vtt,.txt" disabled={!!busy} onChange={async e=>{const f=e.target.files?.[0];if(!f)return;if(f.size>1024*1024){toast.error('字幕最大1MB');return;}setNotes((await f.text()).replace(/^\d+\s*$/gm,'').replace(/^.*-->.*$/gm,'').slice(0,30000));editInfo();}}/></label></div><textarea id="workbench-notes" className="field-input min-h-[115px] text-xs leading-6" value={notes} maxLength={30000} disabled={!!busy} onChange={e=>{setNotes(e.target.value);editInfo();}} placeholder="可填写字幕、关键词或偏好，也可以留空直接生成文案。"/>{w?.transcript&&<details className="text-[10px] leading-6 text-muted-foreground"><summary className="cursor-pointer">查看自动识别的配音</summary><p className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap rounded bg-muted p-3">{w.transcript}</p></details>}</div>}</div>
   </section>
   <section className="workbench-card rounded-lg border bg-white p-5 sm:p-6"><div className="mb-5 flex flex-wrap items-center gap-3"><h2 className="text-lg font-semibold">文案与话题</h2><span className="rounded bg-[#eef6ef] px-2 py-1 text-[10px] text-[#5b8166]">已匹配：{rule.skill}</span>{basicCaption&&<span className="rounded bg-muted px-2 py-1 text-[10px] text-muted-foreground">基础文案 · 可直接编辑、复制</span>}</div>
    <div className="mb-4 flex flex-wrap gap-2">{rule.platforms.map(p=><button key={p} disabled={!!busy} onClick={()=>{if(p===platform)return;if(workId)regenerate(p);else setPlatform(p);}} className={`rounded-md border px-5 py-2 text-xs ${platform===p?'border-primary text-primary':'border-border text-[#7f858a]'}`}>{p}</button>)}</div>
    {notice&&<div role="alert" className="mb-4 flex gap-2 rounded-md border bg-muted/50 p-3 text-[11px] leading-6 text-muted-foreground"><AlertCircle size={14} className="mt-1 shrink-0"/><div>{notice}{workId&&<button disabled={!!busy} onClick={()=>regenerate()} className="ml-2 inline-flex items-center gap-1 font-medium underline disabled:opacity-50"><RefreshCw size={11}/>重试</button>}</div></div>}
    <div className="caption-editor rounded-md border bg-[#fcfcfc] p-4 sm:p-5"><label htmlFor="caption-title" className="mb-2 block text-[10px] text-[#a0a4a8]">标题</label><input id="caption-title" className="w-full border-0 bg-transparent text-[19px] font-semibold leading-8 outline-none placeholder:text-[#bcc0c3] sm:text-xl" value={title} maxLength={1000} disabled={!!busy||!workId} onChange={e=>{setTitle(e.target.value);edit();}} placeholder="上传视频后，标题会出现在这里"/><div className="my-4 h-px bg-border"/><label htmlFor="caption-body" className="mb-2 block text-[10px] text-[#a0a4a8]">正文</label><textarea id="caption-body" className="min-h-[185px] w-full resize-y border-0 bg-transparent text-[13px] leading-7 outline-none placeholder:text-[#aeb3b7]" value={body} maxLength={20000} disabled={!!busy||!workId} onChange={e=>{setBody(e.target.value);edit();}} placeholder={"系统按本IP的风格生成可编辑文案。\n\n识别到的内容用于细化；未识别清楚也可生成基础文案。生成后可以直接修改、复制、下载。"}/><div className="my-3 h-px bg-border"/><label htmlFor="caption-tags" className="mb-2 block text-[10px] text-[#a0a4a8]">话题标签</label><textarea id="caption-tags" className="min-h-[50px] w-full resize-y border-0 bg-transparent text-xs leading-6 text-primary outline-none placeholder:text-[#b2b6ba]" value={tags} disabled={!!busy||!workId} onChange={e=>{setTags(e.target.value);edit();}} placeholder="#话题将与文案一起生成"/></div>
    <div className="my-4 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#9a9fa4]"><span>{dirty||infoDirty?'有未保存修改':w?.revision?'文案已保存 · 第'+w.revision+'版':workId?'视频已保存':'等你上传第一条视频'}</span><Link href="/templates" className="inline-flex items-center gap-1 text-[#8a9095]">查看匹配规则<ChevronRight size={11}/></Link></div>
    <div className="grid gap-2 sm:grid-cols-[1.35fr_1fr_1fr]"><Button className="h-11 text-xs" disabled={!body||!!busy} onClick={copy}>{copied?<Check size={14}/>:<Copy size={14}/>} {copied?'已复制，直接粘贴':'一键复制文案与话题'}</Button><Button variant="outline" className="h-11 text-xs" disabled={!workId||!!busy} onClick={()=>regenerate()}><Sparkles size={14}/>{body?'重新生成':'生成文案'}</Button><Button variant="outline" className="h-11 text-xs" disabled={!workId||!!busy||(!dirty&&!infoDirty)} onClick={store}><Save size={14}/>保存修改</Button></div>
    {workId&&<div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[10px] text-[#91979d]"><button onClick={()=>setHistory(!history)} className="inline-flex items-center gap-1"><History size={11}/>版本记录</button>{body&&<button onClick={()=>downloadCaption(title,body,tags.split(/\s+/).filter(Boolean).map(t=>t.replace(/^#+/,'')))} className="inline-flex items-center gap-1"><Download size={11}/>下载文案</button>}{access.data?.isAdmin&&body&&<button disabled={!!busy||dirty||infoDirty||w?.status==='approved'} className="ml-auto inline-flex items-center gap-1 text-primary disabled:opacity-50" onClick={async()=>{try{await approve.mutateAsync({id:workId,revision:w!.revision});await refresh(workId);toast.success('已标记确认，不会自动发布');}catch(e:any){toast.error(e.message);}}}><ShieldCheck size={12}/>{w?.status==='approved'?'已确认':'标记已确认'}</button>}</div>}
    {history&&w&&<div className="mt-4 max-h-52 space-y-2 overflow-auto border-t pt-3">{w.history.length?w.history.map(v=><div key={v.id} className="flex items-center gap-3 rounded border px-3 py-2 text-[10px]"><span>第{v.revision}版 · {v.source==='ai'?'自动生成':'人工修改'}</span><span className="flex-1 truncate text-muted-foreground">{v.title}</span><button className="text-primary" onClick={()=>{if(dirty&&!window.confirm('用历史版本替换当前未保存修改？'))return;setTitle(v.title);setBody(v.body);setTags(v.tags.map(t=>'#'+t).join(' '));edit();setHistory(false);}}>载入</button></div>):<p className="text-xs text-muted-foreground">生成或保存后，版本会保留在这里。</p>}</div>}
    <p className="mt-4 text-[10px] leading-5 text-[#b1b5b9]">识别到的内容用于细化文案，未识别清楚也可生成基础文案并直接编辑、复制、下载。不自动发布。</p>
   </section>
  </div>
  <section className="mt-7"><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">{access.data?.isAdmin?'团队最新作品':'我的最新作品'}</h2><Link href="/library" className="text-[11px] text-muted-foreground">查看作品库 →</Link></div>{list.isError?<button className="text-xs text-muted-foreground" onClick={()=>list.refetch()}>作品暂未载入，点击重试</button>:list.data?.length?<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{list.data.slice(0,4).map(item=><Link key={item.id} href={'/works/'+item.id} className="flex items-center gap-3 rounded-md border bg-white p-3">{item.coverId?<img src={mediaUrl(item.coverId)} className="h-12 w-14 rounded object-cover" alt="作品预览"/>:<div className="flex h-12 w-14 shrink-0 items-center justify-center rounded bg-muted"><Film size={20} className="text-muted-foreground"/></div>}<div className="min-w-0"><p className="truncate text-xs font-medium">{item.title||item.topic}</p><p className="mt-1.5 truncate text-[10px] text-muted-foreground">{IPS[item.ip as IpId]?.name} · {item.creator||'创作者'}</p></div></Link>)}</div>:<div className="rounded-md border border-dashed px-5 py-6 text-center text-xs text-[#a2a7ac]">创作者上传的视频，会自动汇集到这里。</div>}</section>
 </div>;
}
