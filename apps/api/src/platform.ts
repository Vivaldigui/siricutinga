import {
  Controller,
  Get,
  Injectable,
  LoggerService,
  OnModuleDestroy,
  OnModuleInit,
  Res,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { WebSocketGateway, WebSocketServer } from "@nestjs/websockets";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@sucupira/database";
import type { Server, Socket } from "socket.io";
import type { Response } from "express";

@Injectable()
export class AppLogger implements LoggerService {
  private write(level: string, message: unknown, context?: string) {
    const safe = (JSON.stringify(message) ?? String(message))
      .replace(/(bearer|token|secret|password)[^,}]*/gi, "$1=***")
      .replace(/\+\d{8,15}/g, (phone) => `${"*".repeat(Math.max(0, phone.length - 5))}${phone.slice(-4)}`);
    process.stdout.write(`${JSON.stringify({ level, time: new Date().toISOString(), context, message: safe })}\n`);
  }
  log(message: unknown, context?: string) { this.write("info", message, context); }
  error(message: unknown, trace?: string, context?: string) { this.write("error", { message, trace }, context); }
  warn(message: unknown, context?: string) { this.write("warn", message, context); }
  debug(message: unknown, context?: string) { if (process.env.LOG_LEVEL === "debug") this.write("debug", message, context); }
  verbose(message: unknown, context?: string) { this.debug(message, context); }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() { await this.$connect(); }
  async onModuleDestroy() { await this.$disconnect(); }
}

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;
  constructor() {
    this.client = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
      maxRetriesPerRequest: null,
      lazyConnect: true,
      enableOfflineQueue: false,
    });
  }
  async ensureConnected() {
    if (this.client.status === "wait") await this.client.connect();
  }
  async onModuleDestroy() { if (this.client.status !== "end") await this.client.quit().catch(() => undefined); }
}

@Injectable()
export class QueueService implements OnModuleDestroy {
  readonly inbound: Queue;
  readonly campaigns: Queue;
  readonly integrations: Queue;
  readonly outbound: Queue;
  constructor() {
    const connection = { url: process.env.REDIS_URL ?? "redis://localhost:6379" };
    this.inbound = new Queue("inbound-events", { connection });
    this.campaigns = new Queue("campaign-transport", { connection });
    this.integrations = new Queue("integration-deliveries", { connection });
    this.outbound = new Queue("outbound-transport", { connection });
  }
  async onModuleDestroy() { await Promise.all([this.inbound.close(), this.campaigns.close(), this.integrations.close(), this.outbound.close()]); }
}

@Injectable()
export class MediaService {
  private readonly bucket = process.env.S3_BUCKET ?? "sucupira-media";
  private readonly internal: S3Client;
  private readonly external: S3Client;
  constructor() {
    const credentials = { accessKeyId: process.env.S3_ACCESS_KEY ?? "minio", secretAccessKey: process.env.S3_SECRET_KEY ?? "change-me-local-only" };
    const common = { region: process.env.S3_REGION ?? "us-east-1", forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false", credentials };
    this.internal = new S3Client({ ...common, endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9000" });
    this.external = new S3Client({ ...common, endpoint: process.env.S3_PUBLIC_ENDPOINT ?? process.env.S3_ENDPOINT ?? "http://localhost:9000" });
  }
  private async ensureBucket() {
    try { await this.internal.send(new HeadBucketCommand({ Bucket: this.bucket })); }
    catch { await this.internal.send(new CreateBucketCommand({ Bucket: this.bucket })); }
  }
  async health() {
    await this.ensureBucket();
    await this.internal.send(new HeadBucketCommand({ Bucket: this.bucket }));
    return "ok" as const;
  }
  async upload(workspaceId: string, file: Express.Multer.File) {
    const allowed = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf", "audio/ogg", "audio/mpeg", "audio/mp4", "video/mp4"]);
    const max = Number(process.env.UPLOAD_MAX_BYTES ?? 16_777_216);
    if (!allowed.has(file.mimetype)) throw new Error("Tipo de arquivo não permitido");
    if (file.size > max) throw new Error("Arquivo excede o limite configurado");
    const extension = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "video/mp4": "mp4" } as Record<string, string>)[file.mimetype] ?? "bin";
    const key = `${workspaceId}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${extension}`;
    await this.ensureBucket();
    await this.internal.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: file.buffer, ContentType: file.mimetype, ContentLength: file.size, Metadata: { originalName: Buffer.from(file.originalname, "utf8").toString("base64url").slice(0, 200) } }));
    const url = await getSignedUrl(this.external, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: 3_600 });
    return { key, url, mimeType: file.mimetype, size: file.size, fileName: file.originalname.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 120) };
  }
  async download(key: string) {
    const object = await this.internal.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!object.Body) throw new Error("Arquivo não encontrado no armazenamento");
    return { bytes: await object.Body.transformToByteArray(), mimeType: object.ContentType ?? "application/octet-stream" };
  }
}

@WebSocketGateway({ namespace: "/realtime", cors: { origin: process.env.ALLOWED_ORIGINS?.split(",") ?? ["http://localhost:3000"], credentials: true } })
export class RealtimeGateway {
  @WebSocketServer() server!: Server;
  constructor(private readonly jwt: JwtService) {}
  publish(workspaceId: string, event: string, payload: unknown) {
    this.server?.to(`workspace:${workspaceId}`).emit(event, payload);
  }
  async handleConnection(socket: Socket) {
    const cookie = String(socket.handshake.headers.cookie ?? "")
      .split(";")
      .map((part) => part.trim().split("="))
      .find(([name]) => name === "crm_access")?.slice(1).join("=");
    const token = String(socket.handshake.auth?.token ?? cookie ?? "");
    try {
      const principal = await this.jwt.verifyAsync<{ workspaceId: string; sub: string }>(token, { secret: process.env.JWT_ACCESS_SECRET });
      if (!principal.workspaceId || !principal.sub) throw new Error("Token sem escopo de workspace");
      socket.data.principal = principal;
      await socket.join(`workspace:${principal.workspaceId}`);
    } catch {
      socket.disconnect(true);
    }
  }
}

@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService, private readonly media: MediaService) {}

  @Get()
  async health(@Res({ passthrough: true }) response: Response) {
    const result = { status: "ok", postgres: "unknown", redis: "unknown", minio: "unknown", time: new Date().toISOString() };
    try { await this.prisma.$queryRaw`SELECT 1`; result.postgres = "ok"; } catch { result.postgres = "error"; result.status = "degraded"; }
    try { await this.redis.ensureConnected(); await this.redis.client.ping(); result.redis = "ok"; } catch { result.redis = "error"; result.status = "degraded"; }
    try { result.minio = await this.media.health(); } catch { result.minio = "error"; result.status = "degraded"; }
    if (result.status !== "ok") response.status(503);
    return result;
  }
}
