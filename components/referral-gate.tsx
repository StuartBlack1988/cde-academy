import { admin } from "@/lib/db";
import { viewer } from "@/lib/http";
import { pendingFeedback } from "@/lib/feedback";
import { referralSources } from "@/lib/referrals";
import { FeedbackPrompt } from "./feedback-prompt";
import { LegalPrompt } from "./legal-prompt";
import { ReferralPrompt } from "./referral-prompt";

/**
 * The prompts a signed-in person sees on top of a portal, one at a time: first acceptance of the
 * current Terms and Privacy notice if it's missing, then the one-time "How did you hear about us?",
 * then feedback on a course they completed (once per course).
 */
export async function ReferralGate() {
  const user = await viewer();
  if (!user) return null;
  if (!user.legalAccepted) {
    const { data } = await admin().from("profiles").select("terms_version, privacy_version").eq("id", user.id).maybeSingle();
    return <LegalPrompt updated={Boolean(data?.terms_version || data?.privacy_version)} />;
  }
  if (!user.referralAnswered) {
    const sources = await referralSources().catch(() => []);
    if (sources.length) return <ReferralPrompt sources={sources.map(({ id, label, asksDetail }) => ({ id, label, asksDetail }))} />;
  }
  const feedback = await pendingFeedback(user.id).catch(() => null);
  return feedback ? <FeedbackPrompt key={feedback.enrolmentId} enrolmentId={feedback.enrolmentId} courseTitle={feedback.courseTitle} /> : null;
}
