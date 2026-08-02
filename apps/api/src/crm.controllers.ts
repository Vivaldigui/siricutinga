import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { z } from "zod";
import { AuthGuard, CurrentUser, type AuthPrincipal, PermissionGuard, RequirePermission } from "./auth.js";
import { CrmService } from "./crm.service.js";
import { WebhookService } from "./webhooks.js";

const uuid = z.uuid();
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException({ message: "Dados inválidos", fields: result.error.flatten().fieldErrors });
  return result.data;
};
const consentSchema = z.object({ purpose: z.enum(["CUSTOMER_SERVICE", "MARKETING", "PROMOTIONS"]), status: z.enum(["PENDING", "GRANTED", "DENIED", "REVOKED"]), presentedText: z.string().max(4_000).optional(), receivedResponse: z.string().max(4_000).optional(), reason: z.string().max(500).optional(), source: z.string().max(80).optional() });
const campaignSchema = z.object({ channelId: uuid, providerAccountId: uuid, templateId: uuid, provider: z.literal("META_CLOUD_API").optional(), name: z.string().trim().min(2).max(160), objective: z.string().max(500).optional(), language: z.string().regex(/^[a-z]{2}_[A-Z]{2}$/).default("pt_BR"), parameters: z.array(z.unknown()).default([]), scheduledAt: z.iso.datetime().optional(), isTest: z.boolean().default(false), segmentName: z.string().max(160).optional(), segmentRules: z.union([z.array(z.unknown()), z.object({ combinator: z.enum(["AND", "OR"]).optional(), rules: z.array(z.unknown()).default([]) })]).default([]), sendWindowStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), sendWindowEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), timezone: z.string().max(80).optional(), batchSize: z.number().int().min(1).max(500).optional(), concurrency: z.number().int().min(1).max(20).optional() });

@ApiTags("Conversas")
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermission("conversations:serve")
@Controller("conversations")
export class ConversationsController {
  constructor(private readonly crm: CrmService) {}
  @Get() list(@CurrentUser() user: AuthPrincipal, @Query() query: Record<string, string>) { return this.crm.listConversations(user.workspaceId, query); }
  @Get(":id") details(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.conversationDetails(user.workspaceId, id, ["ADMIN", "SUPERVISOR"].includes(user.role)); }
  @Get(":id/attachments/:attachmentId") async attachment(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @Param("attachmentId") attachmentId: string, @Res() response: Response) { const file = await this.crm.downloadAttachment(user.workspaceId, id, attachmentId); response.header("Content-Disposition", `attachment; filename="${file.fileName}"`).type(file.mimeType).send(Buffer.from(file.bytes)); }
  @Post(":id/messages") send(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @Body() body: unknown) { return this.crm.sendText(user.workspaceId, user.sub, id, parse(z.object({ text: z.string().trim().min(1).max(4_096) }), body).text); }
  @Post(":id/media") @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 16_777_216, files: 1 } })) media(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @UploadedFile() file: Express.Multer.File, @Body() body: { caption?: string }) { return this.crm.sendMedia(user.workspaceId, user.sub, id, file, body.caption); }
  @Post(":id/assume") @RequirePermission("conversations:assume") assume(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @Body() body: unknown) { return this.crm.assume(user.workspaceId, user.sub, id, parse(z.object({ reason: z.string().max(500).optional() }), body).reason); }
  @Post(":id/transfer") @RequirePermission("conversations:assign") transfer(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @Body() body: unknown) { return this.crm.transfer(user.workspaceId, user.sub, id, parse(z.object({ userId: uuid }), body).userId); }
  @Post(":id/pause") pause(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.setAutomation(user.workspaceId, user.sub, id, "PAUSED"); }
  @Post(":id/resume") resume(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.setAutomation(user.workspaceId, user.sub, id, "ACTIVE"); }
  @Post(":id/resolve") resolve(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.setConversationStatus(user.workspaceId, user.sub, id, "resolve"); }
  @Post(":id/reopen") reopen(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.setConversationStatus(user.workspaceId, user.sub, id, "reopen"); }
  @Post(":id/unread") unread(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.setConversationStatus(user.workspaceId, user.sub, id, "unread"); }
  @Post(":id/notes") note(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @Body() body: unknown) { return this.crm.addNote(user.workspaceId, user.sub, id, parse(z.object({ body: z.string().trim().min(1).max(10_000) }), body).body); }
}

@ApiTags("Contatos")
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermission("contacts:view")
@Controller("contacts")
export class ContactsController {
  constructor(private readonly crm: CrmService) {}
  @Get() list(@CurrentUser() user: AuthPrincipal, @Query() query: Record<string, string>) { return this.crm.listContacts(user.workspaceId, query); }
  @Post(":id/consents") consents(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @Body() body: unknown) { return this.crm.updateConsent(user.workspaceId, user.sub, id, parse(consentSchema, body)); }
  @Get(":id/export") @RequirePermission("exports:create") export(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.exportContact(user.workspaceId, id); }
  @Delete(":id/personal-data") @RequirePermission("exports:create") anonymize(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.anonymizeContact(user.workspaceId, user.sub, id); }
}

@ApiTags("Funil")
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermission("contacts:view")
@Controller("pipeline")
export class PipelinesController {
  constructor(private readonly crm: CrmService) {}
  @Get("stages") stages(@CurrentUser() user: AuthPrincipal) { return this.crm.stages(user.workspaceId); }
  @Get("deals") deals(@CurrentUser() user: AuthPrincipal) { return this.crm.deals(user.workspaceId); }
  @Post("deals") createDeal(@CurrentUser() user: AuthPrincipal, @Body() body: unknown) { return this.crm.createDeal(user.workspaceId, user.sub, parse(z.object({ contactId: uuid, conversationId: uuid.optional(), stageId: uuid, title: z.string().trim().min(2).max(200), estimatedValue: z.number().nonnegative().optional() }), body)); }
  @Patch("deals/:id/stage") move(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @Body() body: unknown) { return this.crm.moveDeal(user.workspaceId, user.sub, id, parse(z.object({ stageId: uuid }), body).stageId); }
}

@ApiTags("Campanhas")
@UseGuards(AuthGuard, PermissionGuard)
@Controller("campaigns")
export class CampaignsController {
  constructor(private readonly crm: CrmService) {}
  @Get() @RequirePermission("dashboards:view") list(@CurrentUser() user: AuthPrincipal) { return this.crm.campaigns(user.workspaceId); }
  @Post() @RequirePermission("campaigns:create") create(@CurrentUser() user: AuthPrincipal, @Body() body: unknown) { return this.crm.createCampaign(user.workspaceId, user.sub, parse(campaignSchema, body)); }
  @Post(":id/preview") @RequirePermission("campaigns:create") preview(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.previewCampaign(user.workspaceId, id); }
  @Post(":id/approve") @RequirePermission("campaigns:approve") approve(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.approveCampaign(user.workspaceId, user.sub, id); }
  @Post(":id/start") @RequirePermission("campaigns:start") start(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.startCampaign(user.workspaceId, user.sub, id); }
  @Post(":id/pause") @RequirePermission("campaigns:start") pause(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.setCampaignStatus(user.workspaceId, id, "PAUSED"); }
  @Post(":id/resume") @RequirePermission("campaigns:start") resume(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.setCampaignStatus(user.workspaceId, id, "SCHEDULED"); }
  @Post(":id/cancel") @RequirePermission("campaigns:cancel") cancel(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.crm.setCampaignStatus(user.workspaceId, id, "CANCELLED"); }
  @Get(":id/recipients.csv") @RequirePermission("exports:create") async csv(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @Res() response: Response) {
    const rows = await this.crm.campaignRecipientReport(user.workspaceId, id);
    const fields = ["contactId", "name", "phoneE164", "status", "attempts", "providerMessageId", "errorCode", "errorMessage", "sentAt", "deliveredAt", "readAt", "repliedAt"] as const;
    const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = [fields.join(","), ...rows.map((row) => fields.map((field) => escape(row[field])).join(","))].join("\n");
    response.header("Content-Disposition", `attachment; filename=campanha-${id}-destinatarios.csv`).type("text/csv; charset=utf-8").send(`\uFEFF${csv}\n`);
  }
}

@ApiTags("Templates")
@UseGuards(AuthGuard, PermissionGuard)
@Controller("templates")
export class TemplatesController {
  constructor(private readonly crm: CrmService) {}
  @Get() @RequirePermission("dashboards:view") list(@CurrentUser() user: AuthPrincipal) { return this.crm.templates(user.workspaceId); }
  @Post("sync") @RequirePermission("integrations:manage") sync(@CurrentUser() user: AuthPrincipal, @Body() body: unknown) { return this.crm.syncTemplates(user.workspaceId, user.sub, parse(z.object({ providerAccountId: uuid }), body).providerAccountId); }
}

@ApiTags("Dashboard")
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermission("dashboards:view")
@Controller("dashboard")
export class DashboardController {
  constructor(private readonly crm: CrmService) {}
  @Get() metrics(@CurrentUser() user: AuthPrincipal, @Query() query: Record<string, string>) { return this.crm.dashboard(user.workspaceId, query); }
}

@ApiTags("Integrações")
@UseGuards(AuthGuard, PermissionGuard)
@Controller("integrations")
export class IntegrationsController {
  constructor(private readonly crm: CrmService, private readonly webhooks: WebhookService) {}
  @Get() @RequirePermission("integrations:manage") list(@CurrentUser() user: AuthPrincipal) { return this.crm.integrations(user.workspaceId); }
  @Get("operational-mode") @RequirePermission("integrations:manage") operationalMode(@CurrentUser() user: AuthPrincipal) { return this.crm.operationalMode(user.workspaceId); }
  @Get("users") @RequirePermission("conversations:assign") users(@CurrentUser() user: AuthPrincipal) { return this.crm.users(user.workspaceId); }
  @Get("webhooks") @RequirePermission("integrations:manage") webhookEvents(@CurrentUser() user: AuthPrincipal, @Query("state") state?: string) { return this.webhooks.list(user.workspaceId, state); }
  @Post("webhooks/:id/reprocess") @RequirePermission("integrations:manage") reprocess(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) { return this.webhooks.reprocess(user.workspaceId, id); }
}

@ApiTags("Usuários")
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermission("users:manage")
@Controller("users")
export class UsersController {
  constructor(private readonly crm: CrmService) {}
  @Get() list(@CurrentUser() user: AuthPrincipal) { return this.crm.users(user.workspaceId); }
  @Post() create(@CurrentUser() user: AuthPrincipal, @Body() body: unknown) { return this.crm.createUser(user.workspaceId, user.sub, parse(z.object({ name: z.string().trim().min(2).max(160), email: z.email(), password: z.string().min(12).max(200), role: z.enum(["ADMIN", "SUPERVISOR", "AGENT", "VIEWER"]) }), body)); }
  @Patch(":id") update(@CurrentUser() user: AuthPrincipal, @Param("id") id: string, @Body() body: unknown) { return this.crm.updateUser(user.workspaceId, user.sub, id, parse(z.object({ name: z.string().trim().min(2).max(160).optional(), active: z.boolean().optional(), role: z.enum(["ADMIN", "SUPERVISOR", "AGENT", "VIEWER"]).optional() }).refine((value) => Object.keys(value).length > 0, "Informe ao menos uma alteração"), body)); }
}

@ApiTags("Auditoria")
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermission("audit:view")
@Controller("audit")
export class AuditController {
  constructor(private readonly crm: CrmService) {}
  @Get() list(@CurrentUser() user: AuthPrincipal, @Query() query: Record<string, string>) { return this.crm.auditLogs(user.workspaceId, query); }
}
