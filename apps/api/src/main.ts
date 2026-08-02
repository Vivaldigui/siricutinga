import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { loadEnv } from "@sucupira/config";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import helmet from "helmet";
import path from "node:path";
import { AppModule } from "./app.module.js";
import { AppLogger } from "./platform.js";

async function bootstrap() {
  dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });
  loadEnv();
  if (["LEGACY", "LEGACY_N8N"].includes(process.env.INBOUND_OWNER ?? "")) {
    process.stderr.write(`${JSON.stringify({ level: "warn", message: "INBOUND_OWNER=LEGACY está obsoleto. Use INBOUND_OWNER=N8N." })}\n`);
  }
  const app = await NestFactory.create(AppModule, { rawBody: true, bufferLogs: true });
  app.useLogger(app.get(AppLogger));
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(cookieParser());
  const origins = (process.env.ALLOWED_ORIGINS ?? "http://localhost:3000").split(",").map((value) => value.trim());
  app.enableCors({ origin: origins, credentials: true, methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  app.setGlobalPrefix("api", { exclude: ["health", "webhooks/meta", "webhooks/uazapi"] });

  const swagger = new DocumentBuilder()
    .setTitle("Sucupira 60+ CRM API")
    .setDescription("API central para atendimento, WhatsApp, n8n, funil e campanhas")
    .setVersion("1.0.0")
    .addBearerAuth()
    .addCookieAuth("crm_access")
    .build();
  SwaggerModule.setup("api/docs", app, SwaggerModule.createDocument(app, swagger));

  await app.listen(Number(process.env.PORT ?? 3001), "0.0.0.0");
}

void bootstrap();
