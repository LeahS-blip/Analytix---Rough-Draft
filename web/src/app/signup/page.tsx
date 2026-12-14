import { currentUser } from "@/lib/auth";
import { googleEnabled } from "@/lib/google";
import { AuthForm } from "@/components/AuthForm";

export const metadata = { title: "Create account · KeepStat" };

// Always shows the form, even when signed in: that's how you switch or add accounts.
export default async function SignupPage() {
  const user = await currentUser();
  return <AuthForm mode="signup" google={googleEnabled()} signedInAs={user?.email} />;
}
