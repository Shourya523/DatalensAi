"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import { authClient } from "@/src/components/landing/auth";
import { getUserConnections } from "@/src/actions/db";

const DEMO_ID = "demo-neon-db";

export default function SettingsIndexPage() {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();

  useEffect(() => {
    if (isPending) return;
    let cancelled = false;

    const resolveTarget = async () => {
      let storedId: string | null = null;
      try {
        storedId = localStorage.getItem("last_connection_id");
      } catch {
        // ignore storage errors
      }

      let targetId = storedId || DEMO_ID;

      if (session?.user?.id) {
        try {
          const res = await getUserConnections(session.user.id);
          if (res.success && res.data && res.data.length > 0) {
            const match = storedId ? res.data.find((c) => c.id === storedId) : null;
            targetId = match ? match.id : res.data[0].id;
            try {
              localStorage.setItem("last_connection_id", targetId);
            } catch {
              // ignore
            }
          } else if (storedId && storedId !== DEMO_ID) {
            targetId = DEMO_ID;
          }
        } catch {
          // keep fallback targetId
        }
      }

      if (!cancelled) {
        const search = typeof window !== "undefined" ? window.location.search : "";
        router.replace(`/dashboard/settings/${encodeURIComponent(targetId)}${search}`);
      }
    };

    resolveTarget();
    return () => {
      cancelled = true;
    };
  }, [router, session?.user?.id, isPending]);

  return (
    <DashboardLayout>
      <div className="py-24 flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin text-primary" />
        <span>Opening connection settings…</span>
      </div>
    </DashboardLayout>
  );
}
