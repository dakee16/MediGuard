"use client";

import { ReactNode, useEffect } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "../../lib/auth-context";

// No login page: anyone without a session is signed in to demo mode automatically.
export function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading, signInAsDemo } = useAuth();

  useEffect(() => {
    if (!loading && !user) signInAsDemo();
  }, [loading, user, signInAsDemo]);

  if (loading || !user) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="w-6 h-6 text-teal-600 animate-spin" />
      </div>
    );
  }

  return <>{children}</>;
}
