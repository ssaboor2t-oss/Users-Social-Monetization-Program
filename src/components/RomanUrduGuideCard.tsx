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

export const RomanUrduGuideCard: React.FC<RomanUrduGuideCardProps> = ({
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
      className={`rounded-2xl border border-amber-500/25 bg-gradient-to-r from-amber-500/[0.07] via-[#131722] to-indigo-500/[0.06] shadow-sm transition-colors ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.03] rounded-2xl"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300 border border-amber-400/25">
            <BookOpen className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-amber-100 truncate">
              📖 Isay Kaise Use Karein? (Roman Urdu Guide)
            </p>
            <p className="text-xs text-slate-400 truncate">
              {subtitle ?? `${sectionTitle} — asaan qadam ba qadam rehnumai`}
            </p>
          </div>
        </div>
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-slate-300">
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>

      {open && (
        <div className="border-t border-white/[0.06] px-4 pb-4 pt-3 space-y-3">
          <ol className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {steps.map((step, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-black/25 p-3"
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-amber-400/20 text-[11px] font-bold text-amber-300 mt-0.5">
                  {idx + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white leading-snug">{step.title}</p>
                  <p className="mt-0.5 text-[11px] text-slate-300/90 leading-relaxed">
                    {step.detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          {tip && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.08] px-3 py-2 text-xs text-emerald-200">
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
};
