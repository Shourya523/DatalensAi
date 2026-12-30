"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/src/components/landing/auth";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import { getUserConnections } from "../../../actions/db";
import { Loader2 } from "lucide-react";

export default function QualityRedirect() {
  const router = useRouter();
  const { data: session, isPending: authLoading } = authClient.useSession();
  const sessionUserId = session?.user?.id ?? null;
  useNavLoadingHold(true);

  useEffect(() => {
    if (authLoading) return;

    const performRedirect = async () => {
      const storedId = localStorage.getItem("last_connection_id");
      if (storedId) {
        router.replace(`/dashboard/quality/${encodeURIComponent(storedId)}`);
        return;
      }

      if (sessionUserId) {
        const res = await getUserConnections(sessionUserId);
        if (res.success && res.data && res.data.length > 0) {
          const firstConnId = res.data[0].id;
          router.replace(`/dashboard/quality/${encodeURIComponent(firstConnId)}`);
          return;
        }
      }

      router.replace("/dashboard/quality/demo-neon-db");
    };

    performRedirect();
  }, [sessionUserId, authLoading, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <Loader2 className="w-8 h-8 animate-spin text-primary" />
    </div>
  );
}