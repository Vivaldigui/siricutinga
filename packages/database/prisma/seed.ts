import argon2 from "argon2";
import {
  AutomationMode,
  CampaignStatus,
  ConversationStatus,
  MessageAuthorType,
  MessageDirection,
  MessageType,
  PrismaClient,
  Provider,
  RoleCode,
  TemplateStatus,
} from "@prisma/client";

if (process.env.NODE_ENV === "production") {
  throw new Error("O seed de demonstração é bloqueado em produção");
}

const prisma = new PrismaClient();

const ids = {
  workspace: "10000000-0000-4000-8000-000000000001",
  admin: "10000000-0000-4000-8000-000000000010",
  supervisor: "10000000-0000-4000-8000-000000000011",
  agent: "10000000-0000-4000-8000-000000000012",
  provider: "10000000-0000-4000-8000-000000000020",
  channel: "10000000-0000-4000-8000-000000000021",
  uazProvider: "10000000-0000-4000-8000-000000000022",
  uazChannel: "10000000-0000-4000-8000-000000000023",
  template: "10000000-0000-4000-8000-000000000030",
  campaign: "10000000-0000-4000-8000-000000000031",
} as const;

const rolePermissions: Record<RoleCode, string[]> = {
  ADMIN: ["*"],
  SUPERVISOR: [
    "contacts:view",
    "conversations:serve",
    "conversations:assign",
    "campaigns:create",
    "campaigns:approve",
    "campaigns:start",
    "campaigns:cancel",
    "dashboards:view",
    "exports:create",
    "audit:view",
  ],
  AGENT: ["contacts:view", "conversations:serve", "conversations:assume", "dashboards:view"],
  VIEWER: ["contacts:view", "dashboards:view"],
};

async function main() {
  const passwordHash = await argon2.hash("SucupiraDemo!2026", { type: argon2.argon2id });

  await prisma.workspace.upsert({
    where: { id: ids.workspace },
    update: {},
    create: { id: ids.workspace, name: "Sucupira Naturale", slug: "sucupira-naturale" },
  });

  const roles = new Map<RoleCode, string>();
  for (const [index, code] of Object.values(RoleCode).entries()) {
    const id = `10000000-0000-4000-8000-00000000010${index}`;
    const role = await prisma.role.upsert({
      where: { workspaceId_code: { workspaceId: ids.workspace, code } },
      update: { permissions: rolePermissions[code] },
      create: { id, workspaceId: ids.workspace, code, name: code, permissions: rolePermissions[code] },
    });
    roles.set(code, role.id);
  }

  const users = [
    { id: ids.admin, email: "admin@sucupira.demo", name: "Administradora Demo", role: RoleCode.ADMIN },
    { id: ids.supervisor, email: "supervisao@sucupira.demo", name: "Supervisora Demo", role: RoleCode.SUPERVISOR },
    { id: ids.agent, email: "atendimento@sucupira.demo", name: "Atendente Demo", role: RoleCode.AGENT },
  ];
  for (const user of users) {
    await prisma.user.upsert({
      where: { workspaceId_email: { workspaceId: ids.workspace, email: user.email } },
      update: { name: user.name, passwordHash },
      create: { id: user.id, workspaceId: ids.workspace, email: user.email, name: user.name, passwordHash },
    });
    await prisma.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: ids.workspace, userId: user.id } },
      update: { roleId: roles.get(user.role)! },
      create: { workspaceId: ids.workspace, userId: user.id, roleId: roles.get(user.role)! },
    });
  }

  await prisma.providerAccount.upsert({
    where: { id: ids.provider },
    update: { active: true },
    create: {
      id: ids.provider,
      workspaceId: ids.workspace,
      provider: Provider.META_CLOUD_API,
      name: "Conta Meta — demonstração (sem credencial)",
      externalId: "DEMO-WABA",
      encryptedCredentials: "demo:not-a-real-secret",
      active: true,
      metadata: { demo: true },
    },
  });
  await prisma.channel.upsert({
    where: { id: ids.channel },
    update: { active: true },
    create: {
      id: ids.channel,
      workspaceId: ids.workspace,
      provider: Provider.META_CLOUD_API,
      providerAccountId: ids.provider,
      externalId: "DEMO-PHONE-ID",
      displayName: "WhatsApp demonstração",
      phoneE164: "+999000000000",
      active: true,
      metadata: { demo: true },
    },
  });
  await prisma.providerAccount.upsert({
    where: { id: ids.uazProvider },
    update: { active: false },
    create: {
      id: ids.uazProvider,
      workspaceId: ids.workspace,
      provider: Provider.UAZAPI,
      name: "UAZAPI local — somente webhook fictício",
      externalId: "sucupira-local",
      encryptedCredentials: "demo:not-a-real-secret",
      active: false,
      metadata: { demo: true, outboundBlocked: true },
    },
  });
  await prisma.channel.upsert({
    where: { id: ids.uazChannel },
    update: { active: true },
    create: {
      id: ids.uazChannel,
      workspaceId: ids.workspace,
      provider: Provider.UAZAPI,
      providerAccountId: ids.uazProvider,
      externalId: "sucupira-local",
      displayName: "UAZAPI local de homologação",
      phoneE164: "+999000000099",
      active: true,
      metadata: { demo: true, outboundBlocked: true },
    },
  });

  const stages = [
    ["Novo lead", "#9B8AFB"],
    ["Em atendimento", "#4D9DE0"],
    ["Produto apresentado", "#26A69A"],
    ["Kit escolhido", "#F6C85F"],
    ["Link enviado", "#F28E2B"],
    ["Aguardando compra", "#E76F51"],
    ["Compra confirmada", "#2E7D32"],
    ["Pós-venda", "#6A994E"],
    ["Perdido", "#98A2B3"],
  ] as const;
  const stageIds: string[] = [];
  for (const [position, [name, color]] of stages.entries()) {
    const stage = await prisma.pipelineStage.upsert({
      where: { workspaceId_name: { workspaceId: ids.workspace, name } },
      update: { position, color },
      create: { workspaceId: ids.workspace, name, position, color, won: name === "Compra confirmada", lost: name === "Perdido" },
    });
    stageIds.push(stage.id);
  }

  const tagNames = ["NOVO_LEAD", "INTERESSE_COMPRA", "PROMO_OPTIN", "ATENDENTE"];
  for (const [index, name] of tagNames.entries()) {
    await prisma.tag.upsert({
      where: { workspaceId_name: { workspaceId: ids.workspace, name } },
      update: {},
      create: { workspaceId: ids.workspace, name, color: ["#8B5CF6", "#F59E0B", "#22C55E", "#0EA5E9"][index]! },
    });
  }

  const contacts = [
    ["10000000-0000-4000-8000-000000000201", "Helena Demo", "+999000000101", "Anúncio", "2 garrafas", "SITE OFICIAL"],
    ["10000000-0000-4000-8000-000000000202", "Carlos Demo", "+999000000102", "Indicação", "3 garrafas", "SHOPEE"],
    ["10000000-0000-4000-8000-000000000203", "Lúcia Demo", "+999000000103", "Orgânico", "6 garrafas", "MERCADO LIVRE"],
  ] as const;

  for (const [index, [id, name, phoneE164, source, interestKit, interestStore]] of contacts.entries()) {
    await prisma.contact.upsert({
      where: { id },
      update: {},
      create: {
        id,
        workspaceId: ids.workspace,
        name,
        phoneE164,
        phoneOriginal: phoneE164,
        source,
        interestKit,
        interestStore,
        firstInteractionAt: new Date(Date.now() - (index + 2) * 86_400_000),
        lastInteractionAt: new Date(Date.now() - index * 3_600_000),
        metadata: { demo: true },
      },
    });
    const conversationId = `10000000-0000-4000-8000-00000000030${index + 1}`;
    await prisma.conversation.upsert({
      where: { id: conversationId },
      update: {},
      create: {
        id: conversationId,
        workspaceId: ids.workspace,
        contactId: id,
        channelId: ids.channel,
        provider: Provider.META_CLOUD_API,
        providerAccountId: ids.provider,
        externalId: `DEMO-CHAT-${index + 1}`,
        status: index === 2 ? ConversationStatus.WAITING_AGENT : ConversationStatus.OPEN,
        automationMode: index === 2 ? AutomationMode.HUMAN : AutomationMode.ACTIVE,
        assignedUserId: index === 2 ? ids.agent : null,
        lastMessageAt: new Date(Date.now() - index * 3_600_000),
        unreadCount: index,
        metadata: { demo: true },
      },
    });
    await prisma.message.upsert({
      where: { providerAccountId_providerMessageId: { providerAccountId: ids.provider, providerMessageId: `DEMO-MSG-${index + 1}` } },
      update: {},
      create: {
        workspaceId: ids.workspace,
        conversationId,
        contactId: id,
        channelId: ids.channel,
        provider: Provider.META_CLOUD_API,
        providerAccountId: ids.provider,
        providerMessageId: `DEMO-MSG-${index + 1}`,
        direction: MessageDirection.INBOUND,
        authorType: MessageAuthorType.CUSTOMER,
        type: MessageType.TEXT,
        text: ["Gostaria de saber mais sobre o produto.", "Quero ver os kits disponíveis.", "Preciso falar com uma pessoa sobre meu pedido."][index],
        rawPayload: { demo: true },
      },
    });
    const dealId = `10000000-0000-4000-8000-00000000040${index + 1}`;
    await prisma.deal.upsert({
      where: { id: dealId },
      update: {},
      create: {
        id: dealId,
        workspaceId: ids.workspace,
        contactId: id,
        conversationId,
        stageId: stageIds[Math.min(index + 1, stageIds.length - 1)]!,
        assignedUserId: index === 2 ? ids.agent : null,
        title: `${name} — ${interestKit}`,
        productKit: interestKit,
        selectedStore: interestStore,
        metadata: { demo: true },
      },
    });
  }

  await prisma.messageTemplate.upsert({
    where: { id: ids.template },
    update: { status: TemplateStatus.APPROVED, metadata: { demo: true, locallyApprovedForHomologationOnly: true } },
    create: {
      id: ids.template,
      workspaceId: ids.workspace,
      provider: Provider.META_CLOUD_API,
      providerAccountId: ids.provider,
      externalId: "DEMO-TEMPLATE",
      name: "demo_promocao_sucupira",
      language: "pt_BR",
      category: "MARKETING",
      status: TemplateStatus.APPROVED,
      components: [{ type: "BODY", text: "Template de demonstração — não enviar." }],
      body: "Template de demonstração — não enviar.",
      metadata: { demo: true, locallyApprovedForHomologationOnly: true },
    },
  });
  await prisma.campaign.upsert({
    where: { id: ids.campaign },
    update: {},
    create: {
      id: ids.campaign,
      workspaceId: ids.workspace,
      channelId: ids.channel,
      providerAccountId: ids.provider,
      templateId: ids.template,
      name: "Campanha de demonstração — não enviar",
      objective: "Validar a interface sem disparo real",
      status: CampaignStatus.DRAFT,
      language: "pt_BR",
      isTest: true,
      metadata: { demo: true, realSendBlocked: true },
    },
  });

  console.info("Seed concluído. Login de desenvolvimento: admin@sucupira.demo / SucupiraDemo!2026");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
