"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { PageSkeleton } from "@/components/Skeleton";

/** Shows its children only to signed-in customers; everyone else gets a sign-in prompt. */
export default function RequireSignIn({ children, message }: { children: React.ReactNode; message?: string }) {
  const { ready, signedIn } = useAuth();
  const path = usePathname();
  if (!ready) return <PageSkeleton />;
  if (!signedIn) {
    return (
      <div className="container section empty">
        <h1>Please sign in</h1>
        <p className="muted">{message ?? "Sign in with your mobile number to continue."}</p>
        <Link href={`/signin?next=${encodeURIComponent(path)}`} className="btn btn-primary">Sign in</Link>
      </div>
    );
  }
  return <>{children}</>;
}
