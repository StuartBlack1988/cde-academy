import { viewer } from "@/lib/http";
import { referralSources } from "@/lib/referrals";
import { ReferralPrompt } from "./referral-prompt";

/** Shows the one-time "How did you hear about us?" question to a signed-in person who hasn't answered it. */
export async function ReferralGate() {
  const user = await viewer();
  if (!user || user.referralAnswered) return null;
  const sources = await referralSources().catch(() => []);
  if (sources.length === 0) return null;
  return <ReferralPrompt sources={sources.map(({ id, label, asksDetail }) => ({ id, label, asksDetail }))} />;
}
