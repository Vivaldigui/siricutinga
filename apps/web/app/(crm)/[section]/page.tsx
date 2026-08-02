import { notFound } from "next/navigation";
import { CrmPage } from "../../../components/crm-page";

const sections = ["dashboard", "inbox", "contacts", "pipeline", "campaigns", "templates", "reports", "integrations", "users", "audit", "settings"];

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!sections.includes(section)) notFound();
  return <CrmPage section={section} />;
}
