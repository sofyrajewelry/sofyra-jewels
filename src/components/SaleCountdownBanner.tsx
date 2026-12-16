import React, { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { SiteSettings } from '../types';
import { evaluateSaleCountdown } from '../utils/saleCountdown';

interface SaleCountdownBannerProps {
  siteSettings?: SiteSettings | null;
}

export const SaleCountdownBanner: React.FC<SaleCountdownBannerProps> = ({ siteSettings }) => {
  const config = siteSettings?.saleCountdown;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    // Only run the 1-second tick when a sale countdown is enabled and has valid dates
    if (!config?.enabled || !config?.startAt || !config?.endAt) {
      return;
    }

    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => window.clearInterval(interval);
  }, [config?.enabled, config?.startAt, config?.endAt, config?.discountCode, config?.discountPercentage]);

  const evaluation = evaluateSaleCountdown(config, nowMs);

  // Strictly hide when disabled, unconfigured, upcoming, invalid, or expired
  if (!evaluation.isActive || !config) {
    return null;
  }

  const cleanCode = config.discountCode.trim().toUpperCase();
  const cleanTitle = (config.title || 'LIMITED TIME SALE').trim();
  const pad2 = (n: number) => String(n).padStart(2, '0');

  const handleCopyCode = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(cleanCode);
      } else {
        const tempInput = document.createElement('input');
        tempInput.value = cleanCode;
        document.body.appendChild(tempInput);
        tempInput.select();
        document.execCommand('copy');
        document.body.removeChild(tempInput);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section
      aria-label="Active sale countdown"
      className="w-full bg-white text-black border-b border-stone-200"
    >
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 sm:py-2.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 sm:justify-between">
        {/* Left: Refined monochrome title & discount offer */}
        <div className="flex items-center justify-center gap-2 text-center">
          <span className="text-[10px] sm:text-[11px] tracking-[0.2em] uppercase font-medium text-black">
            {cleanTitle}
          </span>
          <span className="text-stone-300 text-xs select-none" aria-hidden="true">
            |
          </span>
          <span className="text-[10px] sm:text-[11px] tracking-[0.16em] uppercase font-semibold text-black">
            {config.discountPercentage}% OFF
          </span>
        </div>

        {/* Center/Right: Live Days / Hours / Minutes / Seconds + Promo Code with Copy */}
        <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-5">
          {/* Countdown Timer */}
          <div className="flex items-center gap-1.5 sm:gap-2" aria-label="Time remaining">
            <div className="flex items-baseline gap-0.5 px-1.5 py-0.5 border border-stone-200 bg-[#FAF9F6]">
              <span className="font-mono text-[11px] sm:text-xs font-semibold tabular-nums text-black">
                {pad2(evaluation.days)}
              </span>
              <span className="text-[9px] uppercase tracking-wider text-stone-500">d</span>
            </div>
            <span className="text-stone-400 text-[10px]" aria-hidden="true">:</span>
            <div className="flex items-baseline gap-0.5 px-1.5 py-0.5 border border-stone-200 bg-[#FAF9F6]">
              <span className="font-mono text-[11px] sm:text-xs font-semibold tabular-nums text-black">
                {pad2(evaluation.hours)}
              </span>
              <span className="text-[9px] uppercase tracking-wider text-stone-500">h</span>
            </div>
            <span className="text-stone-400 text-[10px]" aria-hidden="true">:</span>
            <div className="flex items-baseline gap-0.5 px-1.5 py-0.5 border border-stone-200 bg-[#FAF9F6]">
              <span className="font-mono text-[11px] sm:text-xs font-semibold tabular-nums text-black">
                {pad2(evaluation.minutes)}
              </span>
              <span className="text-[9px] uppercase tracking-wider text-stone-500">m</span>
            </div>
            <span className="text-stone-400 text-[10px]" aria-hidden="true">:</span>
            <div className="flex items-baseline gap-0.5 px-1.5 py-0.5 border border-stone-200 bg-[#FAF9F6]">
              <span className="font-mono text-[11px] sm:text-xs font-semibold tabular-nums text-black">
                {pad2(evaluation.seconds)}
              </span>
              <span className="text-[9px] uppercase tracking-wider text-stone-500">s</span>
            </div>
          </div>

          {/* Code + Copy Button */}
          <div className="inline-flex items-center border border-black/20 bg-[#FAF9F6]">
            <span className="px-2 py-1 text-[10px] sm:text-[11px] font-mono font-semibold tracking-[0.14em] uppercase text-black">
              {cleanCode}
            </span>
            <button
              type="button"
              id="btn-copy-sale-code"
              onClick={handleCopyCode}
              aria-label={`Copy discount code ${cleanCode}`}
              className="px-2.5 py-1 bg-black text-white hover:bg-stone-800 transition-colors text-[9px] sm:text-[10px] tracking-[0.16em] uppercase font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
