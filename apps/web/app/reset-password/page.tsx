"use client";

import { ArrowRight, Leaf, LockKeyhole } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => setToken(new URLSearchParams(window.location.search).get("token") ?? ""), []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== form.get("confirmation")) { setError("As senhas não coincidem."); return; }
    setLoading(true); setError("");
    try {
      const response = await fetch(`${apiUrl}/api/auth/password/reset`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, password }) });
      if (!response.ok) throw new Error();
      setMessage("Senha alterada. Você já pode voltar ao login.");
    } catch { setError("O link é inválido, expirou ou a senha não atende aos requisitos."); }
    finally { setLoading(false); }
  }
  return <main className="login-page"><section className="login-story"><div className="login-brand"><span><Leaf size={22} /></span><div><strong>Sucupira 60+</strong><small>CRM Omnichannel</small></div></div><div className="story-copy"><span className="eyebrow light">Acesso seguro</span><h1>Crie uma nova<br /><em>senha de acesso.</em></h1><p>O link é de uso único e expira em uma hora.</p></div></section><section className="login-form-wrap"><form className="login-form" onSubmit={submit}><span className="eyebrow">Recuperação</span><h2>Nova senha</h2><p>Use pelo menos 12 caracteres.</p><label>Nova senha<div className="input-wrap"><LockKeyhole size={18} /><input name="password" type="password" minLength={12} autoComplete="new-password" required /></div></label><label>Confirmar senha<div className="input-wrap"><LockKeyhole size={18} /><input name="confirmation" type="password" minLength={12} autoComplete="new-password" required /></div></label>{error && <div className="form-error" role="alert">{error}</div>}{message && <div className="form-error" role="status">{message}</div>}<button className="login-submit" disabled={loading || !token}>{loading ? "Salvando..." : "Salvar nova senha"}<ArrowRight size={18} /></button><a className="text-button" href="/login">Voltar ao login</a></form></section></main>;
}
