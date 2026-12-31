"use client";

import { ArrowRight, Compass, Database } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { Button } from "@/src/components/ui/button";

type Props = {
  open: boolean;
  onStartTour: () => void;
  onExplore: () => void;
};

export function WelcomeDialog({ open, onStartTour, onExplore }: Props) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onExplore(); }}>
      <DialogContent className="max-w-md rounded-2xl border-border bg-card p-6 gap-5">
        <DialogHeader className="space-y-3 text-left">
          <div className="w-10 h-10 rounded-xl bg-primary/12 border border-primary/25 flex items-center justify-center">
            <Database className="w-5 h-5 text-primary" />
          </div>
          <div className="space-y-1.5">
            <DialogTitle className="text-lg font-semibold tracking-tight">
              Welcome to DataLens AI
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed text-muted-foreground">
              Your intelligent workspace for understanding, exploring, and interacting with your
              databases.
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <Button
            type="button"
            onClick={onStartTour}
            className="flex-1 h-9 text-xs font-semibold gap-1.5"
          >
            Start Guided Tour
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={onExplore}
            className="flex-1 h-9 text-xs gap-1.5"
          >
            <Compass className="w-3.5 h-3.5" />
            Explore on My Own
          </Button>
        </div>

        <p className="text-[11px] text-muted-foreground/80 leading-snug">
          You can replay any page&apos;s interactive guide anytime from the{" "}
          <strong className="text-foreground font-medium">Learn</strong> button in the sidebar.
        </p>
      </DialogContent>
    </Dialog>
  );
}
