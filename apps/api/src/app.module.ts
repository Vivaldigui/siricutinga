import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AuthController, AuthGuard, AuthService, PermissionGuard } from "./auth.js";
import {
  CampaignsController,
  AuditController,
  ContactsController,
  ConversationsController,
  DashboardController,
  IntegrationsController,
  PipelinesController,
  TemplatesController,
  UsersController,
} from "./crm.controllers.js";
import { CrmService } from "./crm.service.js";
import { HealthController, AppLogger, MediaService, PrismaService, QueueService, RedisService, RealtimeGateway } from "./platform.js";
import { InternalN8nController, InternalWorkerController, N8nService, OrdersController, SignedRequestGuard } from "./integrations.js";
import { MetaCloudProvider, ProviderRegistry, UazapiProvider } from "./providers.js";
import { WebhookService, WebhooksController } from "./webhooks.js";
import { N8nPrimaryService } from "./n8n-primary.js";

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 600 }]),
    JwtModule.register({ global: true }),
  ],
  controllers: [
    HealthController,
    AuthController,
    WebhooksController,
    ConversationsController,
    ContactsController,
    PipelinesController,
    CampaignsController,
    TemplatesController,
    DashboardController,
    IntegrationsController,
    UsersController,
    AuditController,
    InternalN8nController,
    InternalWorkerController,
    OrdersController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    AppLogger,
    PrismaService,
    RedisService,
    QueueService,
    MediaService,
    RealtimeGateway,
    AuthService,
    AuthGuard,
    PermissionGuard,
    SignedRequestGuard,
    MetaCloudProvider,
    UazapiProvider,
    ProviderRegistry,
    WebhookService,
    CrmService,
    N8nService,
    N8nPrimaryService,
  ],
})
export class AppModule {}
