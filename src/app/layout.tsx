import { Suspense } from "react";
import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import { Toaster } from "@/src/components/ui/sonner";
import { ThemeProvider } from "@/src/components/theme-provider";
import { TooltipProvider } from "@/src/components/ui/tooltip";
import { NavigationProgress } from "@/src/components/ui/navigation-progress";
import { OnboardingProvider } from "@/src/components/onboarding/OnboardingProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "Datalens AI",
  description: "Understand your data instantly.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased">
        <ThemeProvider>
          <TooltipProvider delayDuration={200} skipDelayDuration={100}>
            <OnboardingProvider>
              <Suspense fallback={null}>
                <NavigationProgress />
              </Suspense>
              {children}
              <Toaster />
              <Analytics />
            </OnboardingProvider>
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
