import { currentUser } from "@/lib/auth";
import { googleEnabled } from "@/lib/google";
import { AuthForm } from "@/components/AuthForm";

export const metadata = { title: "Sign in · KeepStat" };

// Always shows the form, even when signed in: that's how you switch accounts.
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await currentUser();
  return <AuthForm mode="login" google={googleEnabled()} error={(await searchParams).error} signedInAs={user?.email} />;
}
