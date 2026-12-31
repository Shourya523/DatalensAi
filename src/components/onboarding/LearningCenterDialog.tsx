"use client";

import React, { useMemo, useState } from "react";
import { BookOpen, CheckCircle2, Clock, Play, RotateCcw, Sparkles } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { Button } from "@/src/components/ui/button";
import { TUTORIAL_REGISTRY } from "@/src/lib/onboarding/tutorial-registry";
import type {
  OnboardingStateDTO,
  TutorialDefinition,
  TutorialModule,
} from "@/src/lib/onboarding/types";
import { cn } from "@/src/lib/utils";

type FilterTab = "all" | "recommended" | "uncompleted" | "completed";

const MODULE_ORDER: TutorialModule[] = [
  "Platform Basics",
  "Workspace",
  "Intelligence",
  "Engineering",
  "Governance",
];

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentPageTutorial?: TutorialDefinition;
  state: OnboardingStateDTO;
  onStartTutorial: (tutorialId: string, opts?: { isReplay?: boolean }) => void;
  onToggleAutoStart: (enabled: boolean) => void;
};

export function LearningCenterDialog({
  open,
  onOpenChange,
  currentPageTutorial,
  state,
  onStartTutorial,
  onToggleAutoStart,
}: Props) {
  const [filter, setFilter] = useState<FilterTab>("all");

  const completedCount = useMemo(
    () =>
      TUTORIAL_REGISTRY.filter((t) => Boolean(state.pages[t.id]?.completed)).length,
    [state.pages]
  );

  const filtered = useMemo(() => {
    return TUTORIAL_REGISTRY.filter((t) => {
      const progress = state.pages[t.id];
      if (filter === "recommended") return Boolean(t.recommended);
      if (filter === "completed") return Boolean(progress?.completed);
      if (filter === "uncompleted") return !progress?.completed;
      return true;
    });
  }, [filter, state.pages]);

  const grouped = useMemo(() => {
    const map = new Map<TutorialModule, TutorialDefinition[]>();
    for (const m of MODULE_ORDER) map.set(m, []);
    for (const t of filtered) {
      map.set(t.module, [...(map.get(t.module) ?? []), t]);
    }
    return MODULE_ORDER.map((module) => ({
      module,
      items: map.get(module) ?? [],
    })).filter((g) => g.items.length > 0);
  }, [filtered]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader className="space-y-1.5">
          <DialogTitle className="flex items-center gap-2 text-base">
            <BookOpen className="w-4 h-4 text-primary" />
            Help &amp; Learning Center
          </DialogTitle>
          <DialogDescription className="text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              Interactive walkthroughs for every DataLens module ({completedCount}/
              {TUTORIAL_REGISTRY.length} completed).
            </span>
          </DialogDescription>
        </DialogHeader>

        {/* Current Page Replay Banner */}
        {currentPageTutorial && (
          <div className="rounded-xl border border-primary/30 bg-primary/[0.06] px-3.5 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-primary flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                Current Page
              </p>
              <p className="text-xs font-semibold text-foreground truncate">
                {currentPageTutorial.title}
              </p>
              <p className="text-[11px] text-muted-foreground truncate">
                {currentPageTutorial.description}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              className="h-7 px-3 text-[11px] gap-1.5 shrink-0 font-semibold"
              onClick={() => {
                onOpenChange(false);
                onStartTutorial(currentPageTutorial.id, {
                  isReplay: Boolean(state.pages[currentPageTutorial.id]?.completed),
                });
              }}
            >
              <RotateCcw className="w-3 h-3" />
              Replay Tutorial
            </Button>
          </div>
        )}

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div className="inline-flex items-center gap-1 rounded-lg bg-secondary/60 p-0.5 text-[11px]">
            {(
              [
                { k: "all", label: "All" },
                { k: "recommended", label: "Recommended" },
                { k: "uncompleted", label: "Uncompleted" },
                { k: "completed", label: "Completed" },
              ] as Array<{ k: FilterTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.k}
                type="button"
                onClick={() => setFilter(tab.k)}
                className={cn(
                  "px-2.5 py-1 rounded-md font-medium transition-colors",
                  filter === tab.k
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={state.autoStartEnabled}
              onChange={(e) => onToggleAutoStart(e.target.checked)}
              className="accent-primary"
            />
            <span>Auto-start on first visit</span>
          </label>
        </div>

        {/* Module-Grouped Tutorial List */}
        <div className="flex-1 overflow-y-auto pr-1 space-y-4 py-1">
          {grouped.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-8">
              No tutorials match this filter.
            </p>
          ) : (
            grouped.map((group) => (
              <div key={group.module} className="space-y-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-1">
                  {group.module}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {group.items.map((tut) => {
                    const prog = state.pages[tut.id];
                    const isCompleted = Boolean(prog?.completed);
                    const isSkipped = Boolean(prog?.skipped && !prog?.completed);
                    return (
                      <div
                        key={tut.id}
                        className="rounded-xl border border-border bg-card p-3 flex flex-col justify-between gap-2.5"
                      >
                        <div className="space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold text-foreground leading-snug">
                              {tut.title}
                            </p>
                            {isCompleted ? (
                              <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-primary/12 text-primary font-medium shrink-0">
                                <CheckCircle2 className="w-2.5 h-2.5" />
                                Done
                              </span>
                            ) : isSkipped ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-secondary text-muted-foreground shrink-0">
                                Skipped
                              </span>
                            ) : (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-secondary text-muted-foreground shrink-0">
                                New
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground leading-relaxed">
                            {tut.description}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50">
                          <span className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground tabular-nums">
                            <Clock className="w-3 h-3" />~{tut.estimatedMinutes} min ·{" "}
                            {tut.steps.length} steps
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant={isCompleted ? "outline" : "default"}
                            className="h-6 px-2.5 text-[10.5px] gap-1"
                            onClick={() => {
                              onOpenChange(false);
                              onStartTutorial(tut.id, { isReplay: isCompleted });
                            }}
                          >
                            {isCompleted ? (
                              <>
                                <RotateCcw className="w-2.5 h-2.5" />
                                Replay
                              </>
                            ) : (
                              <>
                                <Play className="w-2.5 h-2.5" />
                                Start
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
