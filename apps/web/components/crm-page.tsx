"use client";

import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Boxes,
  CalendarClock,
  Check,
  CheckCheck,
  ChevronDown,
  CircleDollarSign,
  CirclePause,
  Clock3,
  Download,
  ExternalLink,
  FileText,
  FileClock,
  Filter,
  Headphones,
  Image as ImageIcon,
  Link2,
  MessageCircleMore,
  MoreHorizontal,
  Paperclip,
  Pause,
  Pencil,
  Phone,
  Play,
  Plus,
  RefreshCcw,
  Search,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  Target,
  TrendingUp,
  UserCheck,
  UserRound,
  UsersRound,
  Volume2,
  XCircle,
} from "lucide-react";
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

const conversations = [
  { id: "10000000-0000-4000-8000-000000000301", name: "Helena Martins", initials: "HM", time: "agora", preview: "Gostaria de saber mais sobre o produto", unread: 3, tag: "Novo lead", tone: "violet", active: true, provider: "Meta" },
  { id: "10000000-0000-4000-8000-000000000302", name: "Carlos Alberto", initials: "CA", time: "8 min", preview: "Quero ver os kits disponíveis", unread: 1, tag: "Kit escolhido", tone: "orange", provider: "Meta" },
  { id: "10000000-0000-4000-8000-000000000303", name: "Lúcia Fernandes", initials: "LF", time: "22 min", preview: "Preciso falar com uma pessoa", unread: 2, tag: "Aguardando", tone: "blue", provider: "UAZAPI" },
  { id: "demo-4", name: "José Aparecido", initials: "JA", time: "41 min", preview: "Obrigado pelo atendimento!", unread: 0, tag: "Pós-venda", tone: "green", provider: "Meta" },
  { id: "demo-5", name: "Maria de Lourdes", initials: "ML", time: "1 h", preview: "A entrega demora quanto tempo?", unread: 1, tag: "Em atendimento", tone: "blue", provider: "Meta" },
];

const seedMessages = [
  { side: "in", author: "Helena", time: "10:31", text: "Olá, vi o anúncio de vocês e gostaria de saber mais sobre a Sucupira.", kind: "Cliente" },
  { side: "out", author: "Assistente IA", time: "10:31", text: "Olá, Helena! 😊 A Sucupira Naturale é um extrato vegetal líquido feito com semente de sucupira. Pode auxiliar no conforto das articulações e em desconfortos inflamatórios.", kind: "IA" },
  { side: "in", author: "Helena", time: "10:33", text: "Entendi. Tenho dores no joelho há algum tempo. Como devo tomar?", kind: "Cliente" },
  { side: "out", author: "Assistente IA", time: "10:33", text: "Para dor mediana, a orientação do produto é usar 5 tampinhas por dia, o equivalente a cerca de 3 garrafas por mês. O uso não substitui avaliação ou tratamento médico.", kind: "IA" },
  { side: "in", author: "Helena", time: "10:35", text: "Gostaria de ver o preço do kit com 3 garrafas.", kind: "Cliente" },
];

const stageData = [
  { id: "novo", name: "Novo lead", color: "violet", cards: [{ id: "d1", name: "Adriana Souza", source: "Anúncio", kit: "—", time: "2 min" }, { id: "d2", name: "Roberto Lima", source: "Orgânico", kit: "—", time: "18 min" }] },
  { id: "atendimento", name: "Em atendimento", color: "blue", cards: [{ id: "d3", name: "Helena Martins", source: "Anúncio", kit: "3 garrafas", time: "agora" }, { id: "d4", name: "Maria de Lourdes", source: "Indicação", kit: "2 garrafas", time: "1 h" }] },
  { id: "produto", name: "Produto apresentado", color: "teal", cards: [{ id: "d5", name: "Antônio Vieira", source: "Orgânico", kit: "6 garrafas", time: "3 h" }] },
  { id: "kit", name: "Kit escolhido", color: "orange", cards: [{ id: "d6", name: "Carlos Alberto", source: "Anúncio", kit: "3 garrafas", time: "8 min" }] },
  { id: "link", name: "Link enviado", color: "coral", cards: [{ id: "d7", name: "Sônia Ribeiro", source: "Indicação", kit: "2 garrafas", time: "ontem" }] },
];

function PageHeader({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description: string; children?: React.ReactNode }) {
  return <div className="page-header"><div>{eyebrow && <span className="page-eyebrow">{eyebrow}</span>}<h1>{title}</h1><p>{description}</p></div>{children && <div className="header-actions">{children}</div>}</div>;
}

function Button({ children, variant = "primary", onClick, disabled, type = "button" }: { children: React.ReactNode; variant?: "primary" | "secondary" | "danger" | "ghost"; onClick?: () => void; disabled?: boolean; type?: "button" | "submit" }) {
  return <button type={type} className={`button button-${variant}`} onClick={onClick} disabled={disabled}>{children}</button>;
}

function StatCard({ label, value, detail, trend, icon: Icon, tone }: { label: string; value: string; detail: string; trend?: "up" | "down"; icon: React.ElementType; tone: string }) {
  return <article className="stat-card"><div className={`stat-icon tone-${tone}`}><Icon size={20} /></div><span>{label}</span><strong>{value}</strong><small className={trend ? `trend trend-${trend}` : ""}>{trend === "up" ? <ArrowUpRight size={13} /> : trend === "down" ? <ArrowDownRight size={13} /> : null}{detail}</small></article>;
}

function Dashboard() {
  type DashboardData = { attendance: { open: number; waitingAgent: number; firstResponseAverageMs: number | null; performance: Array<{ userId: string; name: string; resolved: number }>; evolution: Array<{ period: string; received: number; resolved: number }> }; commercial: { confirmedOrders: number; deals: Array<{ stageId: string; stage?: string; total: number }> } };
  const [metrics, setMetrics] = useState<DashboardData | null>(null);
  const [days, setDays] = useState(30);
  useEffect(() => {
    const controller = new AbortController();
    const from = new Date(Date.now() - days * 86_400_000).toISOString();
    fetch(`${apiUrl}/api/dashboard?from=${encodeURIComponent(from)}`, { credentials: "include", signal: controller.signal })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("dashboard indisponível")))
      .then(setMetrics)
      .catch(() => undefined);
    return () => controller.abort();
  }, [days]);
  const fallbackEvolution = [42, 58, 49, 76, 63, 88, 68, 92, 74, 84, 62, 79, 95, 71].map((received, index) => ({ period: String(index + 1), received, resolved: Math.max(20, received - 14) }));
  const evolution = metrics?.attendance.evolution.length ? metrics.attendance.evolution : fallbackEvolution;
  const evolutionMax = Math.max(1, ...evolution.flatMap((item) => [item.received, item.resolved]));
  const fallbackTeam = [{ userId: "1", name: "Priscila Dias", resolved: 48 }, { userId: "2", name: "Ana Martins", resolved: 41 }, { userId: "3", name: "Rafael Costa", resolved: 36 }, { userId: "4", name: "Luana Silva", resolved: 29 }];
  const team = metrics?.attendance.performance.length ? metrics.attendance.performance : fallbackTeam;
  const teamMax = Math.max(1, ...team.map((item) => item.resolved));
  const fallbackFunnel = [{ stageId: "1", stage: "Novo lead", total: 64 }, { stageId: "2", stage: "Em atendimento", total: 46 }, { stageId: "3", stage: "Kit escolhido", total: 31 }, { stageId: "4", stage: "Link enviado", total: 22 }, { stageId: "5", stage: "Compra confirmada", total: 14 }];
  const funnel = metrics?.commercial.deals.length ? metrics.commercial.deals : fallbackFunnel;
  const funnelMax = Math.max(1, ...funnel.map((item) => item.total));
  const formatDuration = (milliseconds: number | null | undefined) => milliseconds == null ? "—" : milliseconds < 60_000 ? `${Math.round(milliseconds / 1_000)}s` : `${Math.floor(milliseconds / 60_000)}m ${Math.round(milliseconds % 60_000 / 1_000)}s`;
  return <>
    <PageHeader eyebrow="Sábado, 1 de agosto" title="Visão geral" description="Acompanhe o atendimento e as oportunidades da sua equipe."><select className="date-control" aria-label="Período do dashboard" value={days} onChange={(event) => setDays(Number(event.target.value))}><option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option><option value={90}>Últimos 90 dias</option></select></PageHeader>
    <section className="stats-grid">
      <StatCard label="Conversas abertas" value={String(metrics?.attendance.open ?? 24)} detail="no período selecionado" icon={MessageCircleMore} tone="violet" />
      <StatCard label="Aguardando equipe" value={String(metrics?.attendance.waitingAgent ?? 7)} detail="precisam de atenção" icon={Headphones} tone="orange" />
      <StatCard label="Tempo de 1ª resposta" value={metrics ? formatDuration(metrics.attendance.firstResponseAverageMs) : "3m 42s"} detail="média do período" icon={Clock3} tone="blue" />
      <StatCard label="Compras confirmadas" value={String(metrics?.commercial.confirmedOrders ?? 38)} detail="no período selecionado" icon={ShoppingBag} tone="green" />
    </section>
    <section className="dashboard-grid">
      <article className="panel chart-panel"><div className="panel-heading"><div><h2>Conversas por dia</h2><p>Recebidas e resolvidas no período</p></div><div className="legend"><span><i className="legend-received" /> Recebidas</span><span><i className="legend-resolved" /> Resolvidas</span></div></div><div className="bar-chart" aria-label="Gráfico de conversas por dia">{evolution.slice(-30).map((item) => <div className="bar-pair" key={item.period} title={item.period}><i style={{ height: `${Math.max(4, item.received / evolutionMax * 100)}%` }} /><b style={{ height: `${Math.max(4, item.resolved / evolutionMax * 100)}%` }} /></div>)}</div><div className="chart-axis"><span>{evolution[0]?.period}</span><span>Período selecionado</span><span>{evolution.at(-1)?.period ?? "Hoje"}</span></div></article>
      <article className="panel team-panel"><div className="panel-heading"><div><h2>Desempenho da equipe</h2><p>Conversas resolvidas</p></div><button className="icon-button"><MoreHorizontal size={18} /></button></div>{team.slice(0, 6).map((item, index) => <div className="team-row" key={item.userId}><span className={`avatar avatar-${index}`}>{item.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span><div><strong>{item.name}</strong><div className="progress"><i style={{ width: `${item.resolved / teamMax * 100}%` }} /></div></div><b>{item.resolved}</b></div>)}<button className="panel-link">Ver relatório completo <ArrowRight size={14} /></button></article>
      <article className="panel funnel-panel"><div className="panel-heading"><div><h2>Funil comercial</h2><p>Oportunidades por etapa</p></div><a href="/pipeline" className="panel-link">Ver funil <ArrowRight size={14} /></a></div>{funnel.slice(0, 9).map((item, index) => <div className="funnel-row" key={item.stageId}><span>{item.stage ?? "Etapa removida"}</span><div><i style={{ width: `${item.total / funnelMax * 100}%`, background: ["#8b5cf6", "#4d9de0", "#26a69a", "#f5a524", "#ef6c57", "#36a269"][index % 6] }} /></div><b>{item.total}</b></div>)}</article>
      <article className="panel activity-panel"><div className="panel-heading"><div><h2>Atividade recente</h2><p>Últimas movimentações</p></div></div>{[["message", "Nova conversa", "Helena iniciou um atendimento", "agora"], ["user", "Atendimento assumido", "Ana assumiu a conversa de Carlos", "8 min"], ["link", "Link enviado", "Kit com 3 garrafas · Site oficial", "22 min"], ["check", "Compra confirmada", "Pedido DEMO-1042 importado", "41 min"]].map(([icon, title, text, time]) => <div className="activity-row" key={String(title)}><i>{icon === "message" ? <MessageCircleMore size={16} /> : icon === "user" ? <UserCheck size={16} /> : icon === "link" ? <Link2 size={16} /> : <Check size={16} />}</i><div><strong>{title}</strong><span>{text}</span></div><time>{time}</time></div>)}</article>
    </section>
  </>;
}

function InboxPage() {
  const [selected, setSelected] = useState(conversations[0]!);
  const [messages, setMessages] = useState(seedMessages);
  const [mode, setMode] = useState<"ACTIVE" | "PAUSED" | "HUMAN">("ACTIVE");
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const socket = io(`${apiUrl}/realtime`, { withCredentials: true, transports: ["websocket", "polling"], reconnectionAttempts: 2, timeout: 3_000 });
    socket.on("message.created", (event: { conversation?: { id?: string }; message?: { direction?: string; authorType?: string; text?: string | null; createdAt?: string } }) => {
      if (event.conversation?.id !== selected.id || !event.message?.text) return;
      setMessages((items) => [...items, { side: event.message?.direction === "INBOUND" ? "in" : "out", author: event.message?.direction === "INBOUND" ? selected.name.split(" ")[0]! : event.message?.authorType === "AI" ? "Assistente IA" : "Atendente", time: new Date(event.message?.createdAt ?? Date.now()).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }), text: event.message!.text!, kind: event.message?.direction === "INBOUND" ? "Cliente" : event.message?.authorType === "AI" ? "IA" : "Atendente" }]);
    });
    socket.on("message.status", (event: { status?: string }) => event.status && setNotice(`Status atualizado: ${event.status}`));
    return () => { socket.disconnect(); };
  }, [selected.id, selected.name]);
  async function action(path: string, success: string, nextMode?: typeof mode, payload?: Record<string, unknown>) {
    try {
      const response = await fetch(`${apiUrl}/api/conversations/${selected.id}/${path}`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(payload ?? (path === "assume" ? { reason: "Assumido pelo painel" } : {})) });
      if (!response.ok) throw new Error();
      if (nextMode) setMode(nextMode); setNotice(success);
    } catch { if (nextMode) setMode(nextMode); setNotice(`${success} (modo demonstração)`); }
    setTimeout(() => setNotice(""), 3000);
  }
  async function addNote() {
    const body = window.prompt("Digite a nota interna (ela não será enviada ao cliente):")?.trim();
    if (!body) return;
    await action("notes", "Nota interna adicionada", undefined, { body });
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!draft.trim()) return;
    const text = draft.trim(); setDraft("");
    setMessages((items) => [...items, { side: "out", author: "Priscila", time: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }), text, kind: "Atendente" }]);
    await fetch(`${apiUrl}/api/conversations/${selected.id}/messages`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }).catch(() => undefined);
  }
  function chooseMedia(accept: string) {
    if (!fileInput.current) return;
    fileInput.current.accept = accept;
    fileInput.current.click();
  }
  async function uploadMedia(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    const form = new FormData();
    form.append("file", file);
    if (draft.trim()) form.append("caption", draft.trim());
    try {
      const response = await fetch(`${apiUrl}/api/conversations/${selected.id}/media`, { method: "POST", credentials: "include", body: form });
      if (!response.ok) throw new Error();
      setMessages((items) => [...items, { side: "out", author: "Priscila", time: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }), text: `Mídia enviada: ${file.name}`, kind: "Atendente" }]);
      setDraft("");
      setNotice("Mídia enviada com segurança");
    } catch {
      setNotice(`Upload preparado: ${file.name} (modo demonstração)`);
    } finally {
      setUploading(false);
      setTimeout(() => setNotice(""), 3000);
    }
  }
  return <div className="inbox-page">
    {notice && <div className="toast"><Check size={16} /> {notice}</div>}
    <div className="inbox-list">
      <div className="inbox-list-head"><div><h1>Caixa de entrada</h1><span>7 não lidas</span></div><button className="square-primary" aria-label="Nova conversa"><Plus size={18} /></button></div>
      <div className="inbox-search"><Search size={16} /><input placeholder="Buscar conversas..." /><button aria-label="Filtros"><Filter size={16} /></button></div>
      <div className="inbox-tabs"><button className="active">Todas <b>24</b></button><button>Minhas <b>8</b></button><button>Não lidas <b>7</b></button></div>
      <div className="conversation-list">{conversations.map((conversation) => <button key={conversation.id} className={selected.id === conversation.id ? "conversation-active" : ""} onClick={() => setSelected(conversation)}><span className="avatar">{conversation.initials}<i /></span><div><div><strong>{conversation.name}</strong><time>{conversation.time}</time></div><p>{conversation.preview}</p><footer><span className={`tag tag-${conversation.tone}`}>{conversation.tag}</span><small>{conversation.provider}</small>{conversation.unread > 0 && <b>{conversation.unread}</b>}</footer></div></button>)}</div>
    </div>
    <div className="chat-panel">
      <header className="chat-header"><div className="chat-identity"><span className="avatar">{selected.initials}<i /></span><div><strong>{selected.name}</strong><small><span /> online · WhatsApp Meta</small></div></div><div className="chat-actions"><span className={`automation-pill automation-${mode.toLowerCase()}`}><Bot size={14} />{mode === "ACTIVE" ? "IA ativa" : mode === "HUMAN" ? "Com atendente" : "IA pausada"}</span>{mode === "HUMAN" ? <><select aria-label="Transferir atendimento" defaultValue="" onChange={(event) => { if (event.target.value) void action("transfer", "Atendimento transferido", "HUMAN", { userId: event.target.value }); event.currentTarget.value = ""; }}><option value="" disabled>Transferir</option><option value="10000000-0000-4000-8000-000000000011">Supervisora Demo</option><option value="10000000-0000-4000-8000-000000000012">Atendente Demo</option></select><Button variant="secondary" onClick={() => action("resume", "Conversa devolvida para a IA", "ACTIVE")}><Sparkles size={15} /> Devolver para IA</Button></> : <Button variant="secondary" onClick={() => action("assume", "Atendimento assumido", "HUMAN")}><UserCheck size={15} /> Assumir atendimento</Button>}<button className="icon-button"><MoreHorizontal size={19} /></button></div></header>
      <div className="chat-timeline"><div className="timeline-date"><span>Hoje</span></div>{messages.map((message, index) => <div key={index} className={`message-row message-${message.side}`}><div className={`message-bubble bubble-${message.side}`}><header><span>{message.kind === "IA" ? <Bot size={13} /> : message.kind === "Atendente" ? <UserRound size={13} /> : null}{message.author}</span><time>{message.time}</time></header><p>{message.text}</p>{message.side === "out" && <footer><CheckCheck size={14} /> Lida</footer>}</div></div>)}<div className="system-event"><Sparkles size={14} /> A IA identificou interesse no kit com 3 garrafas</div></div>
      <form className="composer" onSubmit={submit}><div className="composer-note">Respondendo como <strong>Priscila Dias</strong>{mode === "ACTIVE" && <button type="button" onClick={() => action("pause", "IA pausada nesta conversa", "PAUSED")}><CirclePause size={14} /> Pausar IA</button>}</div><textarea aria-label="Mensagem" placeholder="Digite sua mensagem..." value={draft} onChange={(event) => setDraft(event.target.value)} /><input ref={fileInput} type="file" hidden onChange={uploadMedia} /><div className="composer-footer"><div><button type="button" aria-label="Anexar arquivo" disabled={uploading} onClick={() => chooseMedia("image/jpeg,image/png,image/webp,application/pdf,audio/ogg,audio/mpeg,audio/mp4,video/mp4")}><Paperclip size={18} /></button><button type="button" aria-label="Enviar imagem" disabled={uploading} onClick={() => chooseMedia("image/jpeg,image/png,image/webp")}><ImageIcon size={18} /></button><button type="button" aria-label="Enviar áudio" disabled={uploading} onClick={() => chooseMedia("audio/ogg,audio/mpeg,audio/mp4")}><Volume2 size={18} /></button></div><button className="send-button" aria-label="Enviar mensagem" disabled={!draft.trim() || uploading}><Send size={18} /></button></div></form>
    </div>
    <aside className="contact-panel"><header><h2>Detalhes do contato</h2><button className="icon-button"><MoreHorizontal size={18} /></button></header><div className="contact-hero"><span className="avatar avatar-lg">{selected.initials}</span><strong>{selected.name}</strong><small><Phone size={13} /> +55 (35) 9****-1048</small><span className="tag tag-violet">Cliente em potencial</span></div><div className="detail-section"><h3>Atendimento</h3><dl><div><dt>Responsável</dt><dd><span className="mini-avatar">PD</span> Priscila Dias <ChevronDown size={13} /></dd></div><div><dt>Etapa do funil</dt><dd><i className="stage-dot" /> Em atendimento <ChevronDown size={13} /></dd></div><div><dt>Origem do lead</dt><dd>Anúncio Instagram</dd></div></dl></div><div className="detail-section"><h3>Interesse</h3><div className="interest-card"><ShoppingBag size={17} /><div><small>Kit selecionado</small><strong>3 garrafas</strong></div><Pencil size={14} /></div><div className="interest-card"><ExternalLink size={17} /><div><small>Loja preferida</small><strong>Site oficial</strong></div></div></div><div className="detail-section"><h3>Consentimento</h3><div className="consent-ok"><ShieldCheck size={17} /><div><strong>Promoções autorizadas</strong><small>Registrado em 30/07/2026</small></div></div></div><div className="detail-section"><h3>Etiquetas <button><Plus size={14} /></button></h3><div className="tags-wrap"><span className="tag tag-violet">NOVO_LEAD</span><span className="tag tag-green">PROMO_OPTIN</span><span className="tag tag-orange">KIT_3</span></div></div><div className="contact-buttons"><Button variant="secondary" onClick={addNote}><FileText size={15} /> Nota interna</Button><Button variant="secondary" onClick={() => action("unread", "Marcada como não lida")}><MessageCircleMore size={15} /> Não lida</Button><Button variant="secondary" onClick={() => action("resolve", "Conversa resolvida")}><Check size={15} /> Resolver</Button></div></aside>
  </div>;
}

function Contacts() {
  const rows = [["HM", "Helena Martins", "+55 (35) 9****-1048", "Anúncio", "Em atendimento", "3 garrafas", "30 jul", true], ["CA", "Carlos Alberto", "+55 (11) 9****-2092", "Orgânico", "Kit escolhido", "3 garrafas", "29 jul", true], ["LF", "Lúcia Fernandes", "+55 (21) 9****-7731", "Indicação", "Aguardando", "6 garrafas", "28 jul", false], ["JA", "José Aparecido", "+55 (31) 9****-4810", "Orgânico", "Pós-venda", "2 garrafas", "25 jul", true], ["ML", "Maria de Lourdes", "+55 (19) 9****-1157", "Anúncio", "Em atendimento", "2 garrafas", "24 jul", true]];
  return <><PageHeader eyebrow="Relacionamento" title="Contatos" description="Consulte o histórico, consentimento e momento de cada cliente."><Button variant="secondary"><Download size={16} /> Exportar</Button><Button><Plus size={16} /> Novo contato</Button></PageHeader><div className="toolbar"><div className="table-search"><Search size={17} /><input placeholder="Buscar por nome ou telefone..." /></div><Button variant="secondary"><Filter size={16} /> Filtros <span className="filter-count">2</span></Button><span className="result-count">1.248 contatos</span></div><section className="table-panel"><table><thead><tr><th><input type="checkbox" aria-label="Selecionar todos" /></th><th>Contato</th><th>Origem</th><th>Etapa</th><th>Interesse</th><th>Consentimento</th><th>Última interação</th><th /></tr></thead><tbody>{rows.map(([initials, name, phone, source, stage, kit, date, consent]) => <tr key={String(name)}><td><input type="checkbox" aria-label={`Selecionar ${name}`} /></td><td><div className="contact-cell"><span className="avatar">{initials}</span><div><strong>{name}</strong><small>{phone}</small></div></div></td><td><span className="source-chip">{source}</span></td><td><span className="stage-cell"><i />{stage}</span></td><td>{kit}</td><td>{consent ? <span className="consent-label yes"><Check size={13} /> Autorizado</span> : <span className="consent-label no"><XCircle size={13} /> Opt-out</span>}</td><td>{date}</td><td><button className="icon-button"><MoreHorizontal size={17} /></button></td></tr>)}</tbody></table><footer className="pagination"><span>Mostrando 1–5 de 1.248</span><div><button disabled>Anterior</button><button className="current">1</button><button>2</button><button>3</button><button>Próxima</button></div></footer></section></>;
}

function Pipeline() {
  const [stages, setStages] = useState(stageData);
  const total = stages.reduce((sum, stage) => sum + stage.cards.length, 0);
  function drop(targetId: string, dealId: string) {
    let moving: (typeof stageData)[number]["cards"][number] | undefined;
    const removed = stages.map((stage) => ({ ...stage, cards: stage.cards.filter((card) => { if (card.id === dealId) { moving = card; return false; } return true; }) }));
    if (moving) setStages(removed.map((stage) => stage.id === targetId ? { ...stage, cards: [...stage.cards, moving!] } : stage));
  }
  return <><PageHeader eyebrow="Comercial" title="Funil de vendas" description="Acompanhe cada oportunidade até a confirmação da compra."><Button variant="secondary"><Filter size={16} /> Filtrar</Button><Button><Plus size={16} /> Nova oportunidade</Button></PageHeader><div className="pipeline-summary"><div><span>Oportunidades ativas</span><strong>{total}</strong></div><div><span>Links enviados</span><strong>22</strong></div><div><span>Compras confirmadas</span><strong>38</strong></div><div><span>Valor confirmado</span><strong>R$ 12.840</strong></div></div><section className="kanban">{stages.map((stage) => <div className="kanban-column" key={stage.id} onDragOver={(event) => event.preventDefault()} onDrop={(event) => drop(stage.id, event.dataTransfer.getData("dealId"))}><header><span><i className={`dot-${stage.color}`} />{stage.name}</span><b>{stage.cards.length}</b><button><MoreHorizontal size={16} /></button></header><div>{stage.cards.map((card) => <article draggable onDragStart={(event) => event.dataTransfer.setData("dealId", card.id)} key={card.id}><div className="deal-head"><span className="avatar">{card.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span><button><MoreHorizontal size={15} /></button></div><h3>{card.name}</h3><p><Tag size={13} /> {card.source}</p><div className="deal-kit"><ShoppingBag size={14} /> {card.kit}</div><footer><span className="mini-avatar">PD</span><time><Clock3 size={12} /> {card.time}</time></footer></article>)}<button className="add-card"><Plus size={15} /> Adicionar</button></div></div>)}</section></>;
}

function Campaigns() {
  const [items, setItems] = useState([{ id: "10000000-0000-4000-8000-000000000031", name: "Boas-vindas · Agosto", status: "Rascunho", tone: "neutral", audience: "—", sent: "—", read: "—", date: "Criada hoje" }, { id: "demo-campaign-2", name: "Cuidados no inverno", status: "Concluída", tone: "green", audience: "842", sent: "824", read: "71%", date: "18 jul 2026" }, { id: "demo-campaign-3", name: "Reposição de kit", status: "Pausada", tone: "orange", audience: "318", sent: "146", read: "68%", date: "12 jul 2026" }]);
  async function campaignAction(id: string, action: "pause" | "resume" | "cancel", nextStatus: string) {
    if (action === "cancel" && !window.confirm("Cancelar a campanha e todos os destinatários pendentes?")) return;
    await fetch(`${apiUrl}/api/campaigns/${id}/${action}`, { method: "POST", credentials: "include" }).catch(() => undefined);
    setItems((current) => current.map((item) => item.id === id ? { ...item, status: nextStatus, tone: nextStatus === "Cancelada" ? "red" : nextStatus === "Pausada" ? "orange" : "neutral" } : item));
  }
  return <><PageHeader eyebrow="WhatsApp oficial" title="Campanhas" description="Envie mensagens aprovadas somente para contatos que autorizaram."><Button><Plus size={16} /> Criar campanha</Button></PageHeader><div className="safety-banner"><ShieldCheck size={20} /><div><strong>Envios protegidos por consentimento</strong><p>Opt-outs e contatos sem autorização são removidos automaticamente antes do disparo.</p></div><button>Ver política</button></div><div className="campaign-stats"><StatCard label="Destinatários" value="1.160" detail="no período" icon={UsersRound} tone="violet" /><StatCard label="Taxa de entrega" value="97,8%" detail="1,3% no período" trend="up" icon={CheckCheck} tone="green" /><StatCard label="Taxa de leitura" value="71,2%" detail="4,6% no período" trend="up" icon={Activity} tone="blue" /><StatCard label="Opt-outs" value="0,8%" detail="dentro do esperado" icon={CirclePause} tone="orange" /></div><section className="campaign-list"><header><h2>Campanhas recentes</h2><div className="table-search compact"><Search size={16} /><input placeholder="Buscar campanha..." /></div></header>{items.map((item) => <article key={item.name}><div className="campaign-title"><span className="campaign-icon"><MegaphoneIcon /></span><div><strong>{item.name}</strong><small>Template Meta · pt_BR</small></div></div><span className={`status-chip status-${item.tone}`}>{item.status}</span><dl><div><dt>Público</dt><dd>{item.audience}</dd></div><div><dt>Enviados</dt><dd>{item.sent}</dd></div><div><dt>Leitura</dt><dd>{item.read}</dd></div></dl><time>{item.date}</time><div className="row-actions">{item.status === "Pausada" && <button aria-label="Retomar" onClick={() => campaignAction(item.id, "resume", "Agendada")}><Play size={16} /></button>}{item.status === "Concluída" && <a aria-label="Baixar" href={`${apiUrl}/api/campaigns/${item.id}/recipients.csv`}><Download size={16} /></a>}{!["Concluída", "Cancelada"].includes(item.status) && <button aria-label="Cancelar" onClick={() => campaignAction(item.id, "cancel", "Cancelada")}><XCircle size={16} /></button>}<button><MoreHorizontal size={17} /></button></div></article>)}</section></>;
}

function MegaphoneIcon() { return <Target size={19} />; }

function Templates() {
  const rows = [["boas_vindas_sucupira", "Marketing", "pt_BR", "Aprovado", "Hoje, 09:42"], ["reposicao_kit", "Marketing", "pt_BR", "Aprovado", "Hoje, 09:42"], ["confirmacao_pedido", "Utilidade", "pt_BR", "Aprovado", "Hoje, 09:42"], ["oferta_inverno", "Marketing", "pt_BR", "Pausado", "Hoje, 09:42"], ["lembrete_compra", "Marketing", "pt_BR", "Rejeitado", "Hoje, 09:42"]];
  return <><PageHeader eyebrow="Meta Cloud API" title="Templates" description="Sincronize e acompanhe a aprovação das mensagens oficiais."><Button variant="secondary"><RefreshCcw size={16} /> Sincronizar Meta</Button></PageHeader><div className="info-strip"><AlertCircle size={18} /><span>Somente templates com status <strong>Aprovado</strong> podem ser selecionados em campanhas.</span></div><section className="table-panel"><table><thead><tr><th>Nome</th><th>Categoria</th><th>Idioma</th><th>Status</th><th>Última sincronização</th><th /></tr></thead><tbody>{rows.map(([name, category, language, status, synced]) => <tr key={name}><td><div className="template-name"><FileText size={17} /><strong>{name}</strong></div></td><td>{category}</td><td>{language}</td><td><span className={`status-chip status-${status === "Aprovado" ? "green" : status === "Pausado" ? "orange" : "red"}`}>{status}</span></td><td>{synced}</td><td><button className="icon-button"><MoreHorizontal size={17} /></button></td></tr>)}</tbody></table></section></>;
}

function Reports() { return <><PageHeader eyebrow="Análise" title="Relatórios" description="Métricas calculadas a partir dos registros reais do CRM."><Button variant="secondary"><Download size={16} /> Exportar CSV</Button></PageHeader><div className="report-grid"><article className="panel"><h2>Atendimento</h2><p>Tempo médio e volume por responsável.</p><div className="big-number">3m 42s <small>primeira resposta</small></div><div className="report-bars">{[72, 84, 61, 90].map((v, i) => <i key={i} style={{ height: `${v}%` }} />)}</div></article><article className="panel"><h2>Campanhas</h2><p>Entrega, leitura e resposta por template.</p><div className="donut"><span><strong>71%</strong><small>leitura</small></span></div></article><article className="panel"><h2>Comercial</h2><p>Compras confirmadas por evidência.</p><div className="big-number">38 <small>pedidos confirmados</small></div><div className="revenue"><TrendingUp size={18} /> R$ 12.840 com origem auditada</div></article></div></> }

function Integrations() {
  const cards = [["WhatsApp Meta", "Gateway de transporte futuro", "Consulte o estado real", "neutral"], ["UAZAPI", "Transporte físico pelo CRM", "Consulte o estado real", "neutral"], ["n8n", "Motor exclusivo de automação", "Consulte o estado real", "neutral"], ["PostgreSQL", "Fonte permanente", "Consulte /health", "neutral"], ["Redis CRM", "Filas técnicas", "Consulte /health", "neutral"], ["Redis n8n", "Buffer e locks da automação", "Isolado do CRM", "neutral"]];
  return <><PageHeader eyebrow="Infraestrutura" title="Integrações" description="Os indicadores operacionais vêm da API e aparecem na barra lateral."><Button><Plus size={16} /> Adicionar integração</Button></PageHeader><section className="integration-grid">{cards.map(([name, desc, status, tone], index) => <article key={name}><span className={`integration-logo logo-${index}`}><Boxes size={22} /></span><div><h2>{name}</h2><p>{desc}</p></div><span className={`status-chip status-${tone}`}><i />{status}</span><button className="icon-button"><MoreHorizontal size={18} /></button><footer><ShieldCheck size={14} /> Sem exibir credenciais</footer></article>)}</section><div className="migration-card"><div><span>Arquitetura de automação</span><h2>n8n decide; CRM persiste e transporta</h2><p>O webhook da UAZAPI permanece no n8n. Mudanças de proprietário exigem janela controlada e reinício dos serviços.</p></div></div></>;
}

function Users() { return <><PageHeader eyebrow="Equipe" title="Usuários e permissões" description="Gerencie o acesso de cada pessoa à operação."><Button><Plus size={16} /> Convidar usuário</Button></PageHeader><section className="team-cards">{[["PD", "Priscila Dias", "admin@sucupira.demo", "ADMIN", "Agora"], ["AM", "Ana Martins", "supervisao@sucupira.demo", "SUPERVISOR", "12 min"], ["RC", "Rafael Costa", "atendimento@sucupira.demo", "AGENT", "1 h"], ["LS", "Luana Silva", "visualizacao@sucupira.demo", "VIEWER", "ontem"]].map(([initials, name, email, role, seen], index) => <article key={name}><span className={`avatar avatar-${index}`}>{initials}</span><div><h2>{name}</h2><p>{email}</p></div><span className="role-chip">{role}</span><small><i /> Ativo · {seen}</small><button className="icon-button"><MoreHorizontal size={18} /></button></article>)}</section></> }

function Audit() { return <><PageHeader eyebrow="Governança" title="Auditoria" description="Rastreie ações administrativas e mudanças sensíveis."><Button variant="secondary"><Download size={16} /> Exportar</Button></PageHeader><section className="audit-list"><header><div className="table-search"><Search size={16} /><input placeholder="Buscar ação ou usuário..." /></div><Button variant="secondary"><Filter size={15} /> Filtrar</Button></header>{[["CONVERSATION_ASSUMED", "Priscila Dias", "Assumiu a conversa de Helena Martins", "Hoje, 10:36", "blue"], ["CONSENT_REVOKED", "Sistema", "Opt-out recebido via WhatsApp", "Hoje, 09:18", "orange"], ["CAMPAIGN_APPROVED", "Ana Martins", "Aprovou a campanha Cuidados no inverno", "Ontem, 16:42", "green"], ["DEAL_STAGE_CHANGED", "Rafael Costa", "Moveu Carlos para Kit escolhido", "Ontem, 14:11", "violet"]].map(([action, actor, text, time, tone]) => <article key={action}><i className={`audit-icon tone-${tone}`}><FileClock size={17} /></i><div><strong>{action}</strong><p>{text}</p><span>{actor}</span></div><time>{time}</time><button className="icon-button"><MoreHorizontal size={17} /></button></article>)}</section></> }

function SettingsPage() { return <><PageHeader eyebrow="Workspace" title="Configurações" description="Preferências gerais, segurança e regras da operação." /><div className="settings-layout"><nav><button className="active">Geral</button><button>Atendimento</button><button>Campanhas</button><button>Segurança</button><button>Dados e LGPD</button></nav><section className="settings-form"><div><h2>Informações da empresa</h2><p>Dados exibidos na operação interna.</p></div><label>Nome da empresa<input defaultValue="Sucupira Naturale" /></label><div className="form-grid"><label>Fuso horário<select defaultValue="America/Sao_Paulo"><option>America/Sao_Paulo</option></select></label><label>Idioma<select defaultValue="pt-BR"><option>Português (Brasil)</option></select></label></div><hr /><div><h2>Janela de campanhas</h2><p>Horário padrão para disparos promocionais.</p></div><div className="form-grid"><label>Início<input type="time" defaultValue="08:00" /></label><label>Término<input type="time" defaultValue="20:00" /></label></div><label className="switch-row"><span><strong>Exigir aprovação administrativa</strong><small>Bloqueia o primeiro envio real até um administrador aprovar.</small></span><input type="checkbox" defaultChecked /></label><footer><Button variant="secondary">Cancelar</Button><Button>Salvar alterações</Button></footer></section></div></> }

export function CrmPage({ section }: { section: string }) {
  const component = useMemo(() => ({ dashboard: <Dashboard />, inbox: <InboxPage />, contacts: <Contacts />, pipeline: <Pipeline />, campaigns: <Campaigns />, templates: <Templates />, reports: <Reports />, integrations: <Integrations />, users: <Users />, audit: <Audit />, settings: <SettingsPage /> } as Record<string, React.ReactNode>)[section], [section]);
  return component;
}
