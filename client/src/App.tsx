import { useState } from 'react';
import { Route,Switch,useLocation,useParams } from 'wouter';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import ErrorBoundary from '@/components/ErrorBoundary';
import DashboardLayout from '@/components/DashboardLayout';
import {IpSymbol} from '@/components/UploadDialog';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { useAuth } from '@/_core/hooks/useAuth';
import { startLogin } from '@/const';
import { trpc } from '@/lib/trpc';
import Home from '@/pages/Home';
import Workbench from '@/pages/Workbench';
import Login from '@/pages/Login';
import { Templates,Team } from '@/pages/WorkspacePages';
import { ArrowRight,ShieldCheck,Loader2,Upload,Link2 } from 'lucide-react';
import { IPS,IP_IDS } from '@shared/ipRules';
import { toast } from 'sonner';

function Gate({children}:{children:React.ReactNode}) {
 const {user,loading}=useAuth();
 const access=trpc.team.access.useQuery(undefined,{enabled:!!user,retry:false});
 const accept=trpc.team.accept.useMutation();
 const utils=trpc.useUtils();
 const [token,setToken]=useState('');
 if(loading||(user&&access.isLoading)||accept.isPending)return <div className="flex min-h-[75vh] items-center justify-center gap-2 text-xs text-muted-foreground"><Loader2 size={18} className="animate-spin"/>正在准备你的工作空间…</div>;
 if(!user)return <Welcome/>;
 if(access.isError)return <div className="page-wrap"><div className="panel p-10 text-sm text-muted-foreground">工作区暂未载入，请稍后重试。<Button className="ml-3" size="sm" onClick={()=>access.refetch()}>重新加载</Button></div></div>;
 if(!access.data?.member)return <div className="page-wrap"><div className="panel mx-auto mt-12 max-w-xl p-9"><ShieldCheck size={35} className="mb-5 text-[#89a47a]"/><h1 className="text-xl font-semibold">这个工作区采用邀请制。</h1><p className="my-4 text-xs leading-7 text-muted-foreground">你已登录，但尚未加入Ginkgo编导组。请向管理员获取邀请链接，或在下方粘贴邀请链接加入。未加入前无法查看或下载团队素材。</p><input className="field-input mb-3" placeholder="粘贴邀请链接或邀请码" value={token} onChange={e=>setToken(e.target.value)}/><Button size="sm" disabled={!token||accept.isPending} onClick={async()=>{try{const value=token.trim().split('/').pop()||'';await accept.mutateAsync({token:value});await utils.team.access.invalidate();toast.success('加入成功');}catch(e:any){toast.error(e.message);}}}>加入团队<ArrowRight size={13}/></Button></div></div>;
 return <>{children}</>;
}

function Welcome(){return <div className="simple-workbench p-5 sm:p-8"><h1 className="text-[25px] font-semibold tracking-tight">IP内容工作台</h1><p className="mt-2 text-[13px] text-muted-foreground">上传成片，自动出文案。创作者交作品，你统一看。</p><div className="mb-6 mt-6 grid max-w-3xl grid-cols-3 gap-3">{IP_IDS.map(id=><div key={id} className="ip-switch flex items-center justify-center gap-2 px-2 text-xs"><IpSymbol ip={id} size={24}/><span>{IPS[id].name}</span></div>)}</div><div className="grid items-start gap-5 xl:grid-cols-2"><section className="workbench-card p-6"><h2 className="mb-5 text-lg font-semibold">本期素材</h2><button onClick={()=>startLogin()} className="flex aspect-[4/3] w-full flex-col items-center justify-center rounded-md border border-dashed border-orange-200 bg-orange-50/40"><Upload size={32} className="mb-5 text-primary" strokeWidth={1.5}/><span className="text-sm font-medium">登录后上传视频</span><span className="mt-3 text-xs text-muted-foreground">主题、期数和封面都可选填</span></button><Button onClick={()=>startLogin()} className="mt-4 w-full">登录工作台<ArrowRight size={14}/></Button><p className="mt-4 text-[11px] leading-6 text-muted-foreground">使用管理员开通的团队账号登录。原片和文案仅对有权限的成员开放。</p></section><section className="workbench-card p-6"><h2 className="mb-5 text-lg font-semibold">文案与话题</h2><div className="rounded-md border bg-muted/30 px-5 py-8 text-sm leading-8 text-muted-foreground"><p>选择IP并上传视频后，系统会自动识别配音，按对应的文案规则生成标题、正文和话题。</p><p className="mt-6">生成后可直接编辑、一键复制。运营在作品库统一查看，原片随时按需下载。</p><p className="mt-6 text-xs">只需上传视频，识别少时也会生成基础文案，可直接编辑、复制和下载。本版不自动发布。</p></div></section></div></div>;}

function Join(){
 const {token}=useParams<{token:string}>();
 const {user,loading}=useAuth();
 const accept=trpc.team.accept.useMutation();
 const join=trpc.auth.join.useMutation();
 const utils=trpc.useUtils();
 const [,navigate]=useLocation();
 const [name,setName]=useState('');
 const [email,setEmail]=useState('');
 const [password,setPassword]=useState('');
 const [error,setError]=useState('');
 const valid=!!token&&/^[a-f0-9]{64}$/.test(token);

 async function submit(event:React.FormEvent){
  event.preventDefault();setError('');
  try{
   await join.mutateAsync({token:token!,name:name.trim(),email:email.trim(),password});
   await utils.auth.me.invalidate();
   await utils.team.access.invalidate();
   toast.success('欢迎加入Ginkgo团队');
   navigate('/');
  }catch(e:any){setError(e.message||'加入失败，请稍后再试');}
 }

 async function acceptInvite(){
  try{await accept.mutateAsync({token:token!});await utils.team.access.invalidate();navigate('/');toast.success('欢迎加入Ginkgo团队');}
  catch(e:any){setError(e.message);}
 }

 return <div className="page-wrap"><div className="panel mx-auto my-14 max-w-xl p-7 sm:p-9"><div className="mb-6 flex h-12 w-12 items-center justify-center rounded-xl bg-accent text-primary"><Link2 size={24}/></div><p className="mb-2 text-[10px] tracking-[1.8px] text-muted-foreground">YOU ARE INVITED</p><h1 className="text-2xl font-semibold">一起，把好内容做好。</h1><p className="mb-7 mt-4 text-xs leading-7 text-muted-foreground">你收到Ginkgo编导组的工作区邀请。加入后可上传自己的视频和封面，自动匹配所属IP的发布文案。邀请有效期7天，仅可使用一次。</p>
 {!valid&&<p className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">邀请链接不完整，请联系管理员重新获取。</p>}
 {user?(
  <>
   {error&&<p className="mb-3 text-xs text-red-600">{error}</p>}
   <Button className="w-full" disabled={!valid||accept.isPending} onClick={acceptInvite}>{accept.isPending?<Loader2 size={14} className="animate-spin"/>:<ShieldCheck size={14}/>} 加入Ginkgo团队</Button>
  </>
 ):(loading?
  <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 size={15} className="animate-spin"/>正在检查登录状态…</div>
  :<form className="space-y-3" onSubmit={submit}>
   <label className="block text-xs text-muted-foreground" htmlFor="join-name">姓名</label>
   <input id="join-name" className="field-input" required maxLength={60} value={name} onChange={e=>setName(e.target.value)} placeholder="怎么称呼你" />
   <label className="block text-xs text-muted-foreground" htmlFor="join-email">邮箱</label>
   <input id="join-email" className="field-input" type="email" inputMode="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@company.com" />
   <label className="block text-xs text-muted-foreground" htmlFor="join-password">设置密码</label>
   <input id="join-password" className="field-input" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} placeholder="至少 8 位，不能全是数字" />
   {error&&<p className="text-xs text-red-600">{error}</p>}
   <Button type="submit" className="mt-2 w-full" disabled={!valid||join.isPending}>{join.isPending?<Loader2 size={14} className="animate-spin"/>:<ShieldCheck size={14}/>} 设置账号并加入</Button>
   <p className="pt-1 text-[10px] leading-5 text-muted-foreground">提交后会用你的邮箱和密码登录。每位同事使用自己的账号，不共享密码。</p>
  </form>)}
 </div></div>;
}

function MainRoutes(){return <Gate><Switch><Route path="/"><Workbench/></Route><Route path="/library"><Home view="library"/></Route><Route path="/review"><Home view="review"/></Route><Route path="/templates"><Templates/></Route><Route path="/team"><Team/></Route><Route path="/works/:id"><Workbench/></Route><Route><div className="page-wrap">页面不存在，请使用左侧导航返回工作区。</div></Route></Switch></Gate>;}

export default function App(){return <ErrorBoundary><ThemeProvider defaultTheme="light"><TooltipProvider><Toaster position="top-center" richColors/><Switch><Route path="/login"><Login/></Route><Route path="/join/:token"><Join/></Route><Route><DashboardLayout><MainRoutes/></DashboardLayout></Route></Switch></TooltipProvider></ThemeProvider></ErrorBoundary>;}
