import type { Metadata } from "next";
import { Inter, Manrope } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope" });

export const metadata: Metadata = {
  title: { default: "Sucupira 60+ CRM", template: "%s | Sucupira 60+ CRM" },
  description: "Atendimento, automação, funil e campanhas de WhatsApp da Sucupira Naturale.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body className={`${inter.variable} ${manrope.variable}`}>{children}</body></html>;
}
