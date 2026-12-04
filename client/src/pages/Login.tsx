import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Leaf, Loader2, LogIn, ShieldCheck } from "lucide-react";

function nextPath() {
  const params = new URLSearchParams(window.location.search);
  const next = params.get("next") || "/";
  // 只允许站内相对路径，避免开放重定向。
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export default function Login() {
  const { user, loading } = useAuth();
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const status = trpc.auth.status.useQuery(undefined, { retry: false });
  const login = trpc.auth.login.useMutation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!loading && user) navigate(nextPath(), { replace: true });
  }, [loading, user, navigate]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await login.mutateAsync({ email: email.trim(), password });
      await utils.auth.me.invalidate();
      navigate(nextPath(), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败，请稍后再试");
    }
  }

  return (
    <div className="page-wrap flex min-h-[100dvh] items-center justify-center px-4 py-10">
      <div className="panel w-full max-w-md p-7 sm:p-9">
        <div className="mb-6 flex items-center gap-2 text-[#4d774a]">
          <Leaf size={18} />
          <span className="brand-word text-lg">Ginkgo</span>
          <span className="text-[10px] tracking-[1.6px] text-muted-foreground">IP 内容工作台</span>
        </div>
        <h1 className="text-xl font-semibold">登录团队工作区</h1>
        <p className="mt-2 text-xs leading-6 text-muted-foreground">
          使用管理员为你开通的邮箱和密码登录。素材与文案仅对团队成员开放，不对外公开。
        </p>

        {status.data?.needsAdmin && (
          <div className="mt-5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-800">
            系统还没有管理员账号。请运维执行 <code className="font-mono">pnpm auth:init-admin</code> 初始化后再登录。
          </div>
        )}

        <form className="mt-6 space-y-3" onSubmit={submit}>
          <label className="block text-xs text-muted-foreground" htmlFor="login-email">
            邮箱
          </label>
          <input
            id="login-email"
            className="field-input"
            type="email"
            autoComplete="username"
            inputMode="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@company.com"
          />
          <label className="block text-xs text-muted-foreground" htmlFor="login-password">
            密码
          </label>
          <input
            id="login-password"
            className="field-input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="至少 8 位"
          />
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={login.isPending || !email || !password}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-md bg-[#4d774a] px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {login.isPending ? <Loader2 size={15} className="animate-spin" /> : <LogIn size={15} />}
            登录
          </button>
        </form>

        <div className="mt-6 flex items-start gap-2 border-t pt-5 text-[11px] leading-5 text-muted-foreground">
          <ShieldCheck size={13} className="mt-1 shrink-0 text-[#89a47a]" />
          <span>
            收到邀请链接？直接打开链接即可设置姓名、邮箱和密码加入团队。
            忘记密码请联系管理员重置，不会通过公开链接绕过登录。
          </span>
        </div>
      </div>
    </div>
  );
}
