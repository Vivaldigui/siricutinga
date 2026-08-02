import { expect, test } from "@playwright/test";

test("login é acessível e responsivo", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Bem-vindo de volta" })).toBeVisible();
  await expect(page.getByLabel("E-mail")).toBeVisible();
  await expect(page.getByRole("button", { name: "Entrar no CRM" })).toBeEnabled();
});

test("navegação principal apresenta o CRM", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByText("Sucupira 60+", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Visão geral" })).toBeVisible();
});

test("recuperação de senha recebe token sem expô-lo na tela", async ({ page }) => {
  await page.goto("/reset-password?token=fixture-segura");
  await expect(page.getByRole("heading", { name: "Nova senha", exact: true })).toBeVisible();
  await expect(page.getByLabel("Nova senha")).toBeVisible();
  await expect(page.getByText("fixture-segura")).toHaveCount(0);
});
