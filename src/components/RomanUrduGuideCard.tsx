import React, { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';

export interface RomanUrduGuideStep {
  title: string;
  detail: string;
}

interface RomanUrduGuideCardProps {
  sectionTitle: string;
  subtitle?: string;
  steps: RomanUrduGuideStep[];
  tip?: string;
  defaultOpen?: boolean;
  className?: string;
}

export const RomanUrduGuideCard: React.FC<RomanUrduGuideCardProps> = React.memo(({
  sectionTitle,
  subtitle,
  steps,
  tip,
  defaultOpen = false,
  className = '',
}) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div
      className={`rounded-xl border border-amber-500/25 bg-gradient-to-r from-amber-500/[0.07] via-[#131722] to-indigo-500/[0.06] shadow-sm transition-colors ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-white/[0.03] rounded-xl cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300 border border-amber-400/25">
            <BookOpen className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-amber-100 truncate leading-tight">
              📖 Kaise Use Karein? (Guide)
            </p>
            <p className="text-[10px] text-slate-400 truncate leading-tight">
              {subtitle ?? `${sectionTitle} — asaan rehnumai`}
            </p>
          </div>
        </div>
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-slate-300">
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </span>
      </button>

      {open && (
        <div className="border-t border-white/[0.06] px-2.5 pb-2.5 pt-2 space-y-2">
          <ol className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {steps.map((step, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-black/25 p-2"
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-amber-400/20 text-[10px] font-bold text-amber-300 mt-0.5">
                  {idx + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-white leading-snug">{step.title}</p>
                  <p className="mt-0.5 text-[10px] text-slate-300/90 leading-snug">
                    {step.detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          {tip && (
            <div className="flex items-start gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.08] px-2.5 py-1.5 text-[11px] leading-snug text-emerald-200">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-300 mt-0.5" />
              <span>
                <strong className="font-semibold text-emerald-100">Pro Tip:</strong> {tip}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
