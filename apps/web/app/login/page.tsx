"use client";

import { ArrowRight, Eye, EyeOff, Leaf, LockKeyhole, Mail } from "lucide-react";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export default function LoginPage() {
  const router = useRouter();
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  async function forgotPassword() {
    const email = window.prompt("Informe o e-mail cadastrado:", "admin@sucupira.demo")?.trim();
    if (!email) return;
    setError(""); setInfo("");
    try {
      const response = await fetch(`${apiUrl}/api/auth/password/forgot`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspace: "sucupira-naturale", email }) });
      if (!response.ok) throw new Error();
      setInfo("Se a conta existir, você receberá as instruções de recuperação.");
    } catch { setError("Não foi possível solicitar a recuperação agora."); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setLoading(true); setError("");
    try {
      const response = await fetch(`${apiUrl}/api/auth/login`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspace: "sucupira-naturale", email: form.get("email"), password: form.get("password") }) });
      if (!response.ok) throw new Error(response.status === 401 ? "E-mail ou senha incorretos." : "Não foi possível entrar agora.");
      router.push("/dashboard"); router.refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível entrar agora."); }
    finally { setLoading(false); }
  }
  return (
    <main className="login-page">
      <section className="login-story">
        <div className="login-brand"><span><Leaf size={22} /></span><div><strong>Sucupira 60+</strong><small>CRM Omnichannel</small></div></div>
        <div className="story-copy"><span className="eyebrow light">Atendimento que acolhe</span><h1>Cada conversa,<br />mais perto de uma <em>boa experiência.</em></h1><p>Organize o atendimento, acompanhe oportunidades e cuide de cada cliente em um só lugar.</p></div>
        <div className="story-metric"><strong>94%</strong><span>das conversas respondidas<br />em menos de 5 minutos</span></div>
        <div className="botanical" aria-hidden="true"><i /><i /><i /><i /></div>
      </section>
      <section className="login-form-wrap">
        <form className="login-form" onSubmit={submit}>
          <span className="eyebrow">Área da equipe</span><h2>Bem-vindo de volta</h2><p>Entre com seus dados para acessar o CRM.</p>
          <label>E-mail<div className="input-wrap"><Mail size={18} /><input name="email" type="email" defaultValue="admin@sucupira.demo" autoComplete="email" required /></div></label>
          <label>Senha<div className="input-wrap"><LockKeyhole size={18} /><input name="password" type={showPassword ? "text" : "password"} defaultValue="SucupiraDemo!2026" autoComplete="current-password" required /><button type="button" aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"} onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
          <div className="form-row"><label className="check"><input type="checkbox" /> Manter conectado</label><button type="button" className="text-button" onClick={forgotPassword}>Esqueci minha senha</button></div>
          {error && <div className="form-error" role="alert">{error}</div>}
          {info && <div className="form-error" role="status">{info}</div>}
          <button className="login-submit" disabled={loading}>{loading ? "Entrando..." : "Entrar no CRM"}<ArrowRight size={18} /></button>
          <small className="security-note"><LockKeyhole size={13} /> Acesso protegido e monitorado</small>
        </form>
      </section>
    </main>
  );
}
