"use client";

import * as React from "react";
import { HelpCircle } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/src/components/ui/popover";
import { cn } from "@/src/lib/utils";

type Props = {
  title: string;
  what: string;
  when?: string;
  example?: string;
  side?: "top" | "right" | "bottom" | "left";
  className?: string;
};

/**
 * Concise contextual help popover (`?` icon) complementing page-level guided tours.
 */
export function ContextualHelp({
  title,
  what,
  when,
  example,
  side = "top",
  className,
}: Props) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          aria-label={`Help for ${title}`}
          className={cn(
            "inline-flex items-center justify-center rounded-full text-muted-foreground/70 hover:text-foreground hover:bg-secondary/70 p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring align-middle",
            className
          )}
        >
          <HelpCircle className="w-3.5 h-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent side={side} className="w-64 p-3 rounded-xl space-y-1.5 text-xs">
        <p className="font-semibold text-foreground">{title}</p>
        <p className="text-muted-foreground leading-relaxed">{what}</p>
        {when && (
          <p className="text-[11px] text-foreground/85 pt-0.5">
            <span className="font-medium text-muted-foreground">When to use: </span>
            {when}
          </p>
        )}
        {example && (
          <p className="rounded-md bg-secondary/60 border border-border/60 px-2 py-1.5 text-[11px] text-foreground/85 mt-1">
            {example}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
