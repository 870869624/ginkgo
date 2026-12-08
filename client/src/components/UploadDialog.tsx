import { useEffect,useRef,useState } from 'react';
import { useLocation } from 'wouter';
import { useAuth } from '@/_core/hooks/useAuth';
import { startLogin } from '@/const';
import { trpc } from '@/lib/trpc';
import { IPS,IP_IDS,type IpId } from '@shared/ipRules';
import { newId } from '@shared/id';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Upload,ImagePlus,Check,ChevronRight,Sparkles,FileText,Loader2,Film,ShieldCheck,Cat,Languages,BookOpen,X } from 'lucide-react';
import { toast } from 'sonner';
import { bytes,uploadDirect } from '@/lib/hub';
export function IpSymbol({ip,size=22}:{ip:string;size?:number}){return ip==='thirdstreet'?<Cat size={size} strokeWidth={1.5}/>:ip==='jinguo'?<Languages size={size} strokeWidth={1.5}/>:<BookOpen size={size} strokeWidth={1.5}/>;}
export default function UploadDialog(){
 const {user}=useAuth();const utils=trpc.useUtils();const [,navigate]=useLocation();
 const [open,setOpen]=useState(false),[ip,setIp]=useState<IpId>('thirdstreet'),[episode,setEpisode]=useState(''),[topic,setTopic]=useState(''),[scene,setScene]=useState<'life'|'car'>('life'),[platform,setPlatform]=useState<string>('Instagram');
 const [notes,setNotes]=useState(''),[video,setVideo]=useState<File|null>(null),[cover,setCover]=useState<File|null>(null),[vurl,setVurl]=useState(''),[curl,setCurl]=useState(''),[duration,setDuration]=useState<number|null>(null);
 const [busy,setBusy]=useState(''),[progress,setProgress]=useState(0);const working=useRef(false);
 const begin=trpc.assets.begin.useMutation(),complete=trpc.assets.complete.useMutation(),create=trpc.works.create.useMutation(),transcribe=trpc.ai.transcribe.useMutation(),generate=trpc.ai.generate.useMutation();
 useEffect(()=>{const handler=(e:Event)=>{if(!user){startLogin();return;}const selected=(e as CustomEvent).detail?.ip as IpId|undefined;if(selected&&IP_IDS.includes(selected)){setIp(selected);setPlatform(IPS[selected].platforms[0]);}setOpen(true);};window.addEventListener('ginkgo-upload',handler);return()=>window.removeEventListener('ginkgo-upload',handler);},[user]);
 useEffect(()=>{if(!video){setVurl('');return;}const u=URL.createObjectURL(video);setVurl(u);return()=>URL.revokeObjectURL(u);},[video]);
 useEffect(()=>{if(!cover){setCurl('');return;}const u=URL.createObjectURL(cover);setCurl(u);return()=>URL.revokeObjectURL(u);},[cover]);
 function selectFile(file:File|undefined,kind:'video'|'cover'){
  if(!file)return;const m=kind==='video'?500:15;if(file.size>m*1024*1024){toast.error((kind==='video'?'视频':'封面')+'不能超过'+m+'MB');return;}
  const types=kind==='video'?['video/mp4','video/quicktime','video/webm']:['image/jpeg','image/png','image/webp'];if(!types.includes(file.type)){toast.error('文件格式不支持，请按提示选择原始文件');return;}
  if(kind==='video'){setVideo(file);setDuration(null);}else setCover(file);
 }
 async function upload(file:File,kind:'video'|'cover'){
  setProgress(0);const start=await begin.mutateAsync({name:file.name,mime:file.type,size:file.size,kind});await uploadDirect(start.uploadUrl,file,setProgress);await complete.mutateAsync({id:start.id});return start.id;
 }
 async function submit(){
  if(working.current)return;
  if(!video||!topic.trim()){toast.error('请上传视频，并填写本期主题');return;}
  if(ip==='panda'&&(!episode||Number(episode)<1||!Number.isInteger(Number(episode)))){toast.error('请填写熊猫课堂本期期数');return;}
  working.current=true;let savedId='';
  try{
   setBusy('正在上传原视频');const videoId=await upload(video,'video');let coverId:string|null=null;
   if(cover){setBusy('正在上传封面');coverId=await upload(cover,'cover');}
   setBusy('正在保存作品');const result=await create.mutateAsync({id:newId(),ip,episode:episode?Number(episode):null,topic:topic.trim(),scene,platform:platform as any,notes,videoId,coverId,duration});savedId=result.id;
   await utils.works.list.invalidate();
   if(notes.trim().length<20){setBusy('正在识别视频配音');await transcribe.mutateAsync({id:savedId});}
   setBusy('正在匹配IP文案');const generated=await generate.mutateAsync({id:savedId,overwrite:false});
   await utils.works.list.invalidate();toast.success(generated.needsInfo?'作品已保存，请补充资料后继续':'素材已保存，文案已匹配');
   setOpen(false);setVideo(null);setCover(null);setTopic('');setEpisode('');setNotes('');navigate('/works/'+savedId);
  }catch(e:any){toast.error(e.message||'提交失败，请重试');if(savedId){await utils.works.list.invalidate();setOpen(false);navigate('/works/'+savedId);}}
  finally{working.current=false;setBusy('');setProgress(0);}
 }
 const rule=IPS[ip];
 return <Dialog open={open} onOpenChange={v=>{if(!busy)setOpen(v);}}><DialogContent className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-[1000px]"><div className="px-7 pb-5 pt-7"><DialogHeader><DialogTitle className="text-xl font-semibold">提交新作品<span className="ml-3 inline-flex rounded bg-[#eff5ef] px-2 py-1 align-middle text-[10px] font-normal text-primary">素材 · 文案 · 统一交付</span></DialogTitle><DialogDescription className="pt-1 text-xs">上传到工作台，不用再到群里反复传原视频。</DialogDescription></DialogHeader><div className="mt-6 flex items-center gap-3 text-[11px] text-[#9aa59d]"><span className="flex items-center gap-2 font-medium text-primary"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] text-white">1</span>素材上传</span><ChevronRight size={12}/><span>2　匹配文案</span><ChevronRight size={12}/><span>3　预览确认</span></div></div>
 <div className="grid border-t md:grid-cols-[1fr_285px]"><div className="space-y-5 p-6 md:p-7">
  <div><label className="field-label">所属 IP</label><div className="grid grid-cols-3 gap-2">{IP_IDS.map(id=><button key={id} disabled={!!busy} onClick={()=>{setIp(id);setPlatform(IPS[id].platforms[0]);}} className={`flex items-center gap-2 rounded-lg border px-2.5 py-3 text-[11px] ${ip===id?'border-[#92b19a] bg-[#f0f6ef] text-primary':'border-border text-[#8a968d]'}`}><IpSymbol ip={id} size={17}/><span>{IPS[id].short}{ip===id&&<Check size={11} className="ml-1 inline"/>}</span></button>)}</div></div>
  <div className="grid grid-cols-[100px_1fr] gap-3"><div><label className="field-label" htmlFor="episode">期数 {ip==='panda'?'*':'（选填）'}</label><input id="episode" className="field-input" type="number" min="1" max="9999" value={episode} onChange={e=>setEpisode(e.target.value)} placeholder="例如 9" disabled={!!busy}/></div><div><label className="field-label" htmlFor="topic">{ip==='panda'?'本期成语':'本期主题'} *</label><input id="topic" className="field-input" maxLength={240} value={topic} onChange={e=>setTopic(e.target.value)} placeholder={ip==='panda'?'与封面上的成语保持一致':'例如：厨房英语 / Don’t push your luck'} disabled={!!busy}/></div></div>
  <div className="grid grid-cols-2 gap-3"><div><label className="field-label" htmlFor="platform">目标平台</label><select id="platform" className="field-input" value={platform} onChange={e=>setPlatform(e.target.value)} disabled={!!busy}>{rule.platforms.map(p=><option key={p} value={p}>{p}</option>)}</select></div><div>{ip==='jinguo'&&<><label className="field-label" htmlFor="scene">教学场景</label><select id="scene" className="field-input" value={scene} onChange={e=>setScene(e.target.value as any)} disabled={!!busy}><option value="life">生活 / 厨房英语</option><option value="car">汽车英语 · 美女说车</option></select></>}</div></div>
  <div><label className="field-label">原视频 *</label><label className="upload-zone min-h-[144px]" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)selectFile(e.dataTransfer.files[0],'video');}}><input type="file" className="sr-only" accept="video/mp4,video/quicktime,video/webm" disabled={!!busy} onChange={e=>selectFile(e.target.files?.[0],'video')}/>{video?<div className="flex w-full items-center gap-4 px-5 py-3"><video src={vurl} preload="metadata" muted className="h-24 w-24 rounded-md bg-[#e7ece6] object-cover" onLoadedMetadata={e=>setDuration(Math.ceil(e.currentTarget.duration)||null)}/><div className="min-w-0 flex-1"><p className="truncate text-xs font-medium">{video.name}</p><p className="mt-2 text-[11px] text-muted-foreground">{bytes(video.size)} · 点击替换原视频</p></div><Check size={20} className="text-[#6a9776]"/></div>:<div className="py-6 text-center"><div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-[#e2eae0] bg-white text-[#75917a]"><Upload size={20} strokeWidth={1.5}/></div><p className="text-xs text-[#657a68]">拖拽视频到这里，或 <span className="font-medium text-primary">选择文件</span></p><p className="mt-2 text-[10px] text-[#a0ada2]">MP4 / MOV / WebM · 单个最大 500MB</p></div>}</label></div>
  <div className="grid gap-4 sm:grid-cols-[155px_1fr]"><div><label className="field-label">封面图（选填）</label><label className="upload-zone h-[111px]"><input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" disabled={!!busy} onChange={e=>selectFile(e.target.files?.[0],'cover')}/>{cover?<img src={curl} className="h-full w-full object-contain" alt="本期封面预览"/>:<div className="text-center text-[#91a294]"><ImagePlus size={22} className="mx-auto mb-2" strokeWidth={1.4}/><p className="text-[10px]">JPG / PNG / WebP</p></div>}</label></div><div><div className="flex justify-between"><label className="field-label" htmlFor="notes">字幕或剧情（选填）</label><label className="cursor-pointer text-[10px] text-primary"><FileText size={11} className="mr-1 inline"/>导入字幕<input type="file" accept=".srt,.vtt,.txt" className="sr-only" disabled={!!busy} onChange={async e=>{const f=e.target.files?.[0];if(!f)return;if(f.size>1024*1024){toast.error('字幕文件最大1MB');return;}setNotes((await f.text()).replace(/^\d+\s*$/gm,'').replace(/^.*-->.*$/gm,'').slice(0,30000));toast.success('字幕已导入');}}/></label></div><textarea id="notes" className="field-input h-[111px] resize-none text-[11px] leading-5" value={notes} maxLength={30000} onChange={e=>setNotes(e.target.value)} placeholder="有字幕优先使用；没有文字时尝试识别视频配音。无配音视频请写出完整剧情或教学点。" disabled={!!busy}/></div></div>
 </div><aside className="border-t bg-[#f7faf6] p-7 md:border-l md:border-t-0"><div className="mb-5 flex items-center gap-2 text-xs font-semibold text-[#607d5d]"><Sparkles size={15}/>已匹配文案规则</div><div className="rounded-lg border border-[#e0eadc] bg-white p-4"><div className={`mb-3 flex h-9 w-9 items-center justify-center rounded-lg tone-${rule.color}`}><IpSymbol ip={ip}/></div><h3 className="text-sm font-semibold">{rule.skill}</h3><p className="mb-3 mt-2 text-[10px] tracking-wide text-[#9aa69b]">SKILL V{rule.version}</p><p className="text-xs leading-6 text-[#859584]">{ip==='panda'?'问句钩子标题、三段故事正文、一个亲子开放问题和固定五标签。':ip==='jinguo'?'真实场景钩子、中英教学点、跟读提示与对应场景标签。':'匹配本期故事和英文短语，生成平台适配的标题、配文与标签。'}</p></div><div className="mt-7 space-y-5 text-[11px] leading-6 text-[#97a291]"><p className="flex gap-2"><ShieldCheck size={15} className="mt-1 shrink-0"/>原视频完整保存，不压缩、不自动下载。</p><p className="flex gap-2"><FileText size={15} className="mt-1 shrink-0"/>文案生成后可编辑，缺资料时会明确提醒。</p><p className="flex gap-2"><Check size={15} className="mt-1 shrink-0"/>确认只表示可交付，不会自动发布到任何平台。</p></div></aside></div>
 <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-white px-7 py-5"><div className="max-w-[440px] text-[10px] leading-5 text-[#9ca69c]">{busy?<><Loader2 size={12} className="mr-2 inline animate-spin"/>{busy}{busy.includes('上传')?` · ${progress}%`:''}，请保持窗口打开。</>:'上传后自动匹配一版文案 · 使用项目AI额度 · 确认后再交付'}</div><div className="flex gap-2"><Button variant="outline" size="sm" disabled={!!busy} onClick={()=>setOpen(false)}>取消</Button><Button size="sm" disabled={!!busy||!video||!topic.trim()} onClick={submit}>{busy?<Loader2 size={14} className="animate-spin"/>:<Sparkles size={14}/>}上传并匹配文案</Button></div></div>
 </DialogContent></Dialog>;
}
