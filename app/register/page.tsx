import { isSupabaseConfigured } from "@/lib/db";
import { referralSources } from "@/lib/referrals";
import { RegisterForm } from "./register-form";

export const metadata = { title: "Register" };

export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  const sources = isSupabaseConfigured() ? await referralSources().catch(() => []) : [];
  return <RegisterForm sources={sources.map(({ id, label, asksDetail }) => ({ id, label, asksDetail }))} />;
}
