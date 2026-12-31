"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { computeTooltipPosition, type RectLike } from "@/src/lib/onboarding/positioning";
import type { TutorialDefinition } from "@/src/lib/onboarding/types";
import { Button } from "@/src/components/ui/button";
import { cn } from "@/src/lib/utils";

type Props = {
  tutorial: TutorialDefinition;
  stepIndex: number;
  isReplay: boolean;
  autoStartEnabled: boolean;
  onNext: () => void;
  onPrev: () => void;
  onSkip: () => void;
  onFinish: () => void;
  onToggleAutoStart: (enabled: boolean) => void;
};

const SPOTLIGHT_PAD = 8;

function isElementVisible(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function GuidedTourOverlay({
  tutorial,
  stepIndex,
  isReplay,
  autoStartEnabled,
  onNext,
  onPrev,
  onSkip,
  onFinish,
  onToggleAutoStart,
}: Props) {
  const step = tutorial.steps[stepIndex];
  const totalSteps = tutorial.steps.length;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex >= totalSteps - 1;

  const tooltipRef = useRef<HTMLDivElement>(null);
  const [targetRect, setTargetRect] = useState<RectLike | null>(null);
  const [tooltipSize, setTooltipSize] = useState({ width: 344, height: 220 });
  const [viewport, setViewport] = useState({ width: 1280, height: 720 });
  const [targetMissing, setTargetMissing] = useState(false);

  const measureTarget = useCallback(() => {
    setViewport({ width: window.innerWidth, height: window.innerHeight });

    if (!step?.targetSelector) {
      setTargetRect(null);
      setTargetMissing(false);
      return;
    }

    const el = document.querySelector<HTMLElement>(step.targetSelector);
    if (!el || !isElementVisible(el)) {
      setTargetRect(null);
      setTargetMissing(true);
      return;
    }

    const r = el.getBoundingClientRect();
    setTargetMissing(false);
    setTargetRect({
      top: r.top,
      left: r.left,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    });
  }, [step?.targetSelector]);

  // Auto-scroll target into view and wait briefly for async elements to mount
  useEffect(() => {
    if (!step) return;

    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const locate = () => {
      if (cancelled) return;
      if (!step.targetSelector) {
        setTargetRect(null);
        setTargetMissing(false);
        return;
      }

      const el = document.querySelector<HTMLElement>(step.targetSelector);
      if (el && isElementVisible(el)) {
        const r = el.getBoundingClientRect();
        const inView = r.top >= 12 && r.bottom <= window.innerHeight - 12;
        if (!inView) {
          el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
        }
        measureTarget();
        // Re-measure after smooth scroll settles
        timer = setTimeout(measureTarget, 260);
        return;
      }

      attempts++;
      if (attempts < 6) {
        timer = setTimeout(locate, 140);
      } else {
        setTargetRect(null);
        setTargetMissing(true);
        // Auto-skip missing targets only if step doesn't opt for centered fallback
        if (!step.fallbackToCenter) {
          if (isLast) onFinish();
          else onNext();
        }
      }
    };

    locate();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [step, stepIndex, isLast, measureTarget, onFinish, onNext]);

  // Keep spotlight pinned on resize / scroll
  useEffect(() => {
    const onResize = () => measureTarget();
    const onScroll = () => measureTarget();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [measureTarget]);

  // Measure actual tooltip dimensions so edge clamping never clips
  useLayoutEffect(() => {
    const node = tooltipRef.current;
    if (!node) return;
    const r = node.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      setTooltipSize((prev) =>
        Math.abs(prev.width - r.width) > 2 || Math.abs(prev.height - r.height) > 2
          ? { width: r.width, height: r.height }
          : prev
      );
    }
  }, [stepIndex, targetRect]);

  // Keyboard accessibility: Escape, ArrowLeft, ArrowRight
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (inInput && e.key !== "Escape") return;

      if (e.key === "Escape") {
        e.preventDefault();
        onSkip();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (isLast) onFinish();
        else onNext();
      } else if (e.key === "ArrowLeft" && !isFirst) {
        e.preventDefault();
        onPrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFirst, isLast, onNext, onPrev, onSkip, onFinish]);

  if (!step) return null;

  const coords = computeTooltipPosition({
    targetRect,
    tooltipWidth: tooltipSize.width,
    tooltipHeight: tooltipSize.height,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    preferred: targetMissing ? "center" : step.placement ?? "bottom",
  });

  const cutout = targetRect
    ? {
        x: Math.max(0, targetRect.left - SPOTLIGHT_PAD),
        y: Math.max(0, targetRect.top - SPOTLIGHT_PAD),
        w: Math.min(viewport.width, targetRect.width + SPOTLIGHT_PAD * 2),
        h: Math.min(viewport.height, targetRect.height + SPOTLIGHT_PAD * 2),
      }
    : null;

  const pct = Math.round(((stepIndex + 1) / totalSteps) * 100);

  return (
    <div
      className="fixed inset-0 z-[120]"
      role="dialog"
      aria-modal="false"
      aria-label={`${tutorial.title} — Step ${stepIndex + 1} of ${totalSteps}`}
    >
      {/* Translucent scrim with SVG spotlight cutout */}
      <svg
        className={cn(
          "fixed inset-0 w-full h-full",
          step.allowInteract ? "pointer-events-none" : "pointer-events-auto"
        )}
        onClick={() => {
          if (!step.allowInteract) onSkip();
        }}
        width={viewport.width}
        height={viewport.height}
      >
        <defs>
          <mask id="datalens-tour-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {cutout && (
              <rect
                x={cutout.x}
                y={cutout.y}
                width={cutout.w}
                height={cutout.h}
                rx="12"
                fill="black"
                className="transition-all duration-200 ease-out"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(0, 0, 0, 0.52)"
          mask="url(#datalens-tour-mask)"
        />
      </svg>

      {/* Subtle emerald focus ring around highlighted element */}
      {cutout && (
        <div
          className="pointer-events-none fixed rounded-[12px] border-2 border-primary/80 shadow-[0_0_0_4px_hsl(var(--primary)/0.18)] transition-all duration-200 ease-out"
          style={{
            top: cutout.y,
            left: cutout.x,
            width: cutout.w,
            height: cutout.h,
          }}
        />
      )}

      {/* Floating Tooltip Card */}
      <div
        ref={tooltipRef}
        className="fixed z-[121] w-[min(344px,calc(100vw-28px))] rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl p-4 space-y-3 transition-all duration-200 ease-out"
        style={{
          top: coords.top,
          left: coords.left,
        }}
      >
        {/* Top Row */}
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <p className="text-[10.5px] font-medium text-muted-foreground tabular-nums">
              {tutorial.title} · Step {stepIndex + 1} of {totalSteps}
              {isReplay ? " (Replay)" : ""}
            </p>
            <h3 className="text-sm font-semibold tracking-tight text-foreground leading-snug">
              {step.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onSkip}
            aria-label="Close tutorial"
            className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-2 text-xs leading-relaxed text-muted-foreground">
          <p className="text-foreground/90">{step.description}</p>
          {step.example && (
            <p className="rounded-lg border border-border/70 bg-secondary/50 px-2.5 py-2 text-[11px] text-foreground/85">
              {step.example}
            </p>
          )}
        </div>

        {/* Progress Bar */}
        <div className="h-1 w-full rounded-full bg-secondary overflow-hidden">
          <div
            className="h-full rounded-full bg-primary transition-all duration-200 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Navigation Controls */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            onClick={onSkip}
            className="text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          >
            Skip tutorial
          </button>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onPrev}
                className="h-7 px-2.5 text-[11px] gap-1"
              >
                <ArrowLeft className="w-3 h-3" />
                Back
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={isLast ? onFinish : onNext}
              className="h-7 px-3 text-[11px] gap-1 font-semibold"
              autoFocus
            >
              {isLast ? (
                <>
                  <Check className="w-3 h-3" />
                  Finish Tutorial
                </>
              ) : (
                <>
                  Next
                  <ArrowRight className="w-3 h-3" />
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Global opt-out */}
        {!isReplay && (
          <label className="flex items-center gap-1.5 pt-2 border-t border-border/60 text-[10.5px] text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={!autoStartEnabled}
              onChange={(e) => onToggleAutoStart(!e.target.checked)}
              className="accent-primary rounded"
            />
            <span>Don&apos;t show page tutorials automatically</span>
          </label>
        )}
      </div>
    </div>
  );
}
