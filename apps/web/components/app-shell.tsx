"use client";

import {
  BarChart3,
  Bell,
  BookOpenCheck,
  Boxes,
  ChevronDown,
  CircleUserRound,
  ContactRound,
  FileClock,
  Inbox,
  LayoutDashboard,
  Megaphone,
  Menu,
  MessageSquareText,
  Search,
  Settings,
  SlidersHorizontal,
  UsersRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const navigation = [
  ["dashboard", "Dashboard", LayoutDashboard],
  ["inbox", "Caixa de entrada", Inbox],
  ["contacts", "Contatos", ContactRound],
  ["pipeline", "Funil", SlidersHorizontal],
  ["campaigns", "Campanhas", Megaphone],
  ["templates", "Templates", MessageSquareText],
  ["reports", "Relatórios", BarChart3],
  ["integrations", "Integrações", Boxes],
  ["users", "Usuários", UsersRound],
  ["audit", "Auditoria", FileClock],
  ["settings", "Configurações", Settings],
] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [operation, setOperation] = useState<{
    automationEngine: "N8N";
    inboundOwner: "N8N" | "CRM";
    outboundEnabled: boolean;
    campaignsEnabled: boolean;
    dryRun: boolean;
    canaryCount: number;
    webhookUazapiOwner: "N8N";
    latestN8nExecution?: { occurredAt?: string } | null;
    latestEventRegistered?: { occurredAt?: string } | null;
    latestSendRequested?: { createdAt?: string } | null;
    latestSendBlocked?: { createdAt?: string } | null;
  } | null>(null);
  useEffect(() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
    void fetch(`${apiUrl}/api/integrations/operational-mode`, { credentials: "include" })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("status indisponivel")))
      .then((value) => setOperation(value))
      .catch(() => setOperation(null));
  }, []);
  return (
    <div className="app-shell">
      {open && <button className="mobile-overlay" aria-label="Fechar menu" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? "sidebar-open" : ""}`} aria-label="Navegação principal">
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true"><span>SN</span></div>
          <div><strong>Sucupira 60+</strong><small>CRM Omnichannel</small></div>
          <button className="icon-button sidebar-close" aria-label="Fechar menu" onClick={() => setOpen(false)}><X size={18} /></button>
        </div>
        <nav>
          <span className="nav-label">Operação</span>
          {navigation.slice(0, 7).map(([slug, label, Icon]) => (
            <Link key={slug} href={`/${slug}`} className={pathname === `/${slug}` ? "nav-active" : ""} onClick={() => setOpen(false)}>
              <Icon size={18} /><span>{label}</span>{slug === "inbox" && <b className="nav-count">7</b>}
            </Link>
          ))}
          <span className="nav-label nav-label-spaced">Administração</span>
          {navigation.slice(7).map(([slug, label, Icon]) => (
            <Link key={slug} href={`/${slug}`} className={pathname === `/${slug}` ? "nav-active" : ""} onClick={() => setOpen(false)}><Icon size={18} /><span>{label}</span></Link>
          ))}
        </nav>
        <div className="sidebar-status">
          <div className="status-line"><i /><span>Motor: {operation?.automationEngine ?? "indisponível"}</span></div>
          <small>Inbound: {operation?.inboundOwner ?? "indisponível"} · Webhook UAZAPI: {operation?.webhookUazapiOwner ?? "indisponível"}</small>
          <small>Outbound: {operation?.outboundEnabled ? "LIBERADO" : "BLOQUEADO"} · Campanhas: {operation?.campaignsEnabled ? "LIBERADAS" : "BLOQUEADAS"}</small>
          <small>Dry run: {operation?.dryRun ? "ATIVO" : "INATIVO"} · Canário: {operation?.canaryCount ? "CONFIGURADO" : "NÃO CONFIGURADO"}</small>
          <small>Última execução n8n: {operation?.latestN8nExecution?.occurredAt ? new Date(operation.latestN8nExecution.occurredAt).toLocaleString("pt-BR") : "nenhuma"}</small>
          <small>Último evento: {operation?.latestEventRegistered?.occurredAt ? new Date(operation.latestEventRegistered.occurredAt).toLocaleString("pt-BR") : "nenhum"}</small>
          <small>Último envio solicitado: {operation?.latestSendRequested?.createdAt ? new Date(operation.latestSendRequested.createdAt).toLocaleString("pt-BR") : "nenhum"}</small>
          <small>Último envio bloqueado: {operation?.latestSendBlocked?.createdAt ? new Date(operation.latestSendBlocked.createdAt).toLocaleString("pt-BR") : "nenhum"}</small>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <button className="icon-button menu-button" aria-label="Abrir menu" onClick={() => setOpen(true)}><Menu size={21} /></button>
          <div className="global-search"><Search size={17} /><input aria-label="Busca global" placeholder="Buscar contato, telefone ou conversa..." /><kbd>⌘ K</kbd></div>
          <div className="top-actions">
            <button className="icon-button notification" aria-label="Notificações"><Bell size={19} /><i /></button>
            <button className="profile-button"><span className="avatar">PD</span><span><strong>Priscila Dias</strong><small>Administradora</small></span><ChevronDown size={15} /></button>
          </div>
        </header>
        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
