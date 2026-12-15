import Link from "next/link";

/**
 * The two boxes a person must tick before an account is made for them: one for the Terms and one
 * for the Privacy notice. The browser won't submit the form without them, and the server checks
 * again (assertLegalTicked). Read with form.get("acceptedTerms") === "on", and the same for Privacy.
 */
export function LegalCheckboxes({ idPrefix = "legal" }: { idPrefix?: string }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="sr-only">Terms and Privacy</legend>
      <div className="flex items-start gap-2">
        <input id={`${idPrefix}-terms`} name="acceptedTerms" type="checkbox" required className="mt-1 h-4 w-4 shrink-0" />
        <label htmlFor={`${idPrefix}-terms`} className="m-0 font-normal">
          I have read and accept the{" "}
          <Link href="/terms" target="_blank" rel="noopener">
            Terms
            <span className="sr-only"> (opens in a new tab)</span>
          </Link>
          .
        </label>
      </div>
      <div className="flex items-start gap-2">
        <input id={`${idPrefix}-privacy`} name="acceptedPrivacy" type="checkbox" required className="mt-1 h-4 w-4 shrink-0" />
        <label htmlFor={`${idPrefix}-privacy`} className="m-0 font-normal">
          I have read and accept the{" "}
          <Link href="/privacy" target="_blank" rel="noopener">
            Privacy notice
            <span className="sr-only"> (opens in a new tab)</span>
          </Link>
          , including how my information is used, who it is shared with and that some of it is processed outside South Africa.
        </label>
      </div>
    </fieldset>
  );
}
