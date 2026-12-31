"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";

export default function UsageRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/dashboard/settings?tab=billing");
  }, [router]);

  return (
    <DashboardLayout>
      <div className="py-24 flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin text-primary" />
        <span>Opening Credits &amp; Billing…</span>
      </div>
    </DashboardLayout>
  );
}
