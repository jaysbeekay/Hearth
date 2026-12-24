import { RECOVERY_URL } from "@/lib/account";
import { inlineLinkClass } from "@/lib/ui";

/** #810 — what a member who forgot their password can do when no reset email can be sent. */
export function ForgotPasswordHelp() {
  return (
    <>
      Ask an admin. They can set a new one for you in Household settings, Members. If you are the admin,{" "}
      <a href={RECOVERY_URL} target="_blank" rel="noopener noreferrer" className={inlineLinkClass}>
        see how to reset it
      </a>
      .
    </>
  );
}
