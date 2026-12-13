import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { googleEnabled } from "@/lib/google";
import { AuthForm } from "@/components/AuthForm";

export const metadata = { title: "Sign in · KeepStat" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUser()) redirect("/app");
  return <AuthForm mode="login" google={googleEnabled()} error={(await searchParams).error} />;
}
