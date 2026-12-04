import { useAuth } from "@/_core/hooks/useAuth";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  LayoutDashboard,
  FolderOpen,
  CheckCheck,
  BookOpen,
  Users,
  Leaf,
  ChevronDown,
  HelpCircle,
  LogOut,
  ChevronRight,
  KeyRound,
} from "lucide-react";
import { type CSSProperties, useState } from "react";
import { useLocation } from "wouter";

const menus = [
  { path: "/", label: "IP内容工作台", icon: LayoutDashboard },
  { path: "/library", label: "作品库", icon: FolderOpen },
  { path: "/review", label: "待确认", icon: CheckCheck },
  { path: "/templates", label: "Skill规则", icon: BookOpen },
  { path: "/team", label: "团队成员", icon: Users },
];

export function openUpload(ip?: string) {
  if (window.location.pathname !== "/") {
    window.location.assign(ip ? `/?ip=${encodeURIComponent(ip)}` : "/");
    return;
  }
  window.dispatchEvent(new CustomEvent("ginkgo-upload", { detail: { ip } }));
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider style={{ "--sidebar-width": "220px" } as CSSProperties}>
      <Shell>{children}</Shell>
    </SidebarProvider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const [location, navigate] = useLocation();
  const { state, toggleSidebar, isMobile, setOpenMobile } = useSidebar();
  const collapsed = !isMobile && state === "collapsed";
  const [help, setHelp] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const changePassword = trpc.auth.changePassword.useMutation();

  async function submitPassword(event: React.FormEvent) {
    event.preventDefault();
    setPasswordError("");
    if (newPassword !== confirmPassword) {
      setPasswordError("两次输入的新密码不一致");
      return;
    }
    try {
      await changePassword.mutateAsync({ currentPassword, newPassword });
      toast.success("密码已更新");
      setPasswordOpen(false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : "修改失败，请稍后再试");
    }
  }
  const current = menus.find(menu => menu.path === location)?.label
    ?? (location.startsWith("/works/") ? "作品详情" : "内容工作台");

  function goTo(path: string) {
    navigate(path);
    if (isMobile) setOpenMobile(false);
  }

  return (
    <>
      <Sidebar collapsible="icon" className="border-r border-sidebar-border">
        <SidebarHeader className={collapsed ? "h-[76px] items-center justify-center px-2" : "h-[76px] justify-center px-5"}>
          <div className="flex items-center gap-2.5">
            <button
              onClick={collapsed ? toggleSidebar : () => goTo("/")}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground focus-visible:outline-2 focus-visible:outline-ring"
              aria-label={collapsed ? "展开导航" : "Ginkgo AI 首页"}
            >
              <Leaf size={20} strokeWidth={1.8} />
            </button>
            {!collapsed && <div className="brand-word text-[22px] leading-none text-foreground">Ginkgo <span className="text-primary">AI</span></div>}
          </div>
        </SidebarHeader>

        <SidebarContent className={collapsed ? "px-2 pt-3" : "px-3 pt-3"}>
          <SidebarMenu className="gap-1.5" aria-label="工作台导航">
            {menus.map(menu => (
              <SidebarMenuItem key={menu.path}>
                <SidebarMenuButton
                  isActive={location === menu.path}
                  aria-current={location === menu.path ? "page" : undefined}
                  tooltip={menu.label}
                  onClick={() => goTo(menu.path)}
                  className="h-10 rounded-lg px-3 font-normal data-[active=true]:font-medium"
                >
                  <menu.icon size={17} strokeWidth={1.7} />
                  <span className="text-[13px]">{menu.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarContent>

        <SidebarFooter className={collapsed ? "gap-3 px-2 pb-4" : "gap-4 px-4 pb-4"}>
          {!collapsed && (
            <p className="px-1 text-[11px] leading-5 text-muted-foreground">
              原片按需下载<br />右键另存为或点击下载
            </p>
          )}
          <div className="h-px bg-border" />
          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex w-full items-center gap-2.5 rounded-lg py-1 text-left focus-visible:outline-2 focus-visible:outline-ring" aria-label="账号菜单">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">
                    {user.name?.slice(0, 1).toUpperCase() || "G"}
                  </div>
                  {!collapsed && (
                    <>
                      <div className="flex-1">
                        <p className="max-w-[120px] truncate text-xs font-medium text-foreground">{user.name || "团队成员"}</p>
                        <p className="mt-1 text-[10px] text-muted-foreground">{user.role === "admin" ? "工作区管理员" : "内容创作者"}</p>
                      </div>
                      <ChevronDown size={12} />
                    </>
                  )}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setHelp(true)}><HelpCircle size={14} />使用说明</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setPasswordOpen(true)}><KeyRound size={14} />修改密码</DropdownMenuItem>
                <DropdownMenuItem onClick={() => logout()}><LogOut size={14} />退出登录</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button size="sm" onClick={() => startLogin()} className="w-full" disabled={loading}>
              {loading ? "加载中…" : collapsed ? "登录" : "登录工作台"}
            </Button>
          )}
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="bg-background">
        <header className="flex h-[60px] shrink-0 items-center justify-between border-b border-border bg-white px-4 md:px-8">
          <div className="flex items-center gap-3">
            <SidebarTrigger className="text-muted-foreground" />
            <span className="hidden text-xs text-muted-foreground sm:inline">工作空间</span>
            <ChevronRight size={12} className="hidden text-muted-foreground/60 sm:block" />
            <span className="text-xs text-foreground">{current}</span>
          </div>
          <button onClick={() => setHelp(true)} className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
            <HelpCircle size={14} />
            <span className="hidden sm:inline">使用说明</span>
          </button>
        </header>
        <main className="flex-1">{children}</main>
        <footer className="flex justify-between gap-4 px-4 pb-5 pt-3 text-[10px] text-muted-foreground md:px-8">
          <span>Ginkgo AI</span><span>极简工作台</span>
        </footer>
      </SidebarInset>

      <Dialog open={passwordOpen} onOpenChange={setPasswordOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>修改登录密码</DialogTitle></DialogHeader>
          <form className="space-y-3 py-3" onSubmit={submitPassword}>
            <label className="block text-xs text-muted-foreground" htmlFor="current-password">当前密码</label>
            <input id="current-password" className="field-input" type="password" autoComplete="current-password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} />
            <label className="block text-xs text-muted-foreground" htmlFor="new-password">新密码</label>
            <input id="new-password" className="field-input" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={newPassword} onChange={event => setNewPassword(event.target.value)} />
            <label className="block text-xs text-muted-foreground" htmlFor="confirm-password">再输一次新密码</label>
            <input id="confirm-password" className="field-input" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} />
            {passwordError && <p className="text-xs text-red-600">{passwordError}</p>}
            <button type="submit" disabled={changePassword.isPending} className="mt-1 w-full rounded-md bg-[#4d774a] px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">
              {changePassword.isPending ? "保存中…" : "保存新密码"}
            </button>
            <p className="text-[10px] leading-5 text-muted-foreground">修改后其他设备上的旧登录会自动失效，需要重新登录。</p>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent>
          <DialogHeader><DialogTitle>上传视频，复制文案</DialogTitle></DialogHeader>
          <div className="space-y-5 py-3 text-sm leading-7 text-muted-foreground">
            <p><b className="font-medium text-foreground">01 选择IP，上传视频</b><br />先选择对应IP，再上传成片。不必先填写期数、主题或封面。</p>
            <p><b className="font-medium text-foreground">02 自动识别，生成文案和话题</b><br />系统识别视频配音，按该IP的Skill规则生成文案和话题。只有视频静音或配音不清楚时，才需要补充字幕或剧情；不会凭文件名猜测内容。</p>
            <p><b className="font-medium text-foreground">03 一键复制，按需下载</b><br />确认或编辑文案后即可一键复制。运营可在作品库集中查看和下载；原片可在播放器中右键另存为，或点击下载按钮。本工作台不生成视频或图片，也不自动发布。</p>
            <p className="border-t border-border pt-3 text-xs">团队采用邀请制。管理员查看全队作品，创作者仅访问自己的作品；素材不会公开。</p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
