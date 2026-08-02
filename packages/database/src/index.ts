import { PrismaClient } from "@prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var __sucupiraPrisma: PrismaClient | undefined;
}

export const prisma = globalThis.__sucupiraPrisma ?? new PrismaClient({
  log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
});

if (process.env.NODE_ENV !== "production") globalThis.__sucupiraPrisma = prisma;

export * from "@prisma/client";
