import React, { useEffect, useState } from 'react';
import { Calendar, Check, Clock, Loader2, Percent, Tag } from 'lucide-react';
import { DiscountCode, SaleCountdownConfig, SiteSettings } from '../../types';
import { storageService } from '../../services/storageService';
import {
  evaluateSaleCountdown,
  formatPktDateTime,
  isoToPktDateTimeInput,
  pktDateTimeInputToIso
} from '../../utils/saleCountdown';

interface SaleCountdownManagerProps {
  siteSettings: SiteSettings;
  discounts: DiscountCode[];
  onSiteSettingsUpdated: (settings: SiteSettings) => void;
  onDiscountsUpdated: (discounts: DiscountCode[]) => void;
}

const DEFAULT_CONFIG: SaleCountdownConfig = {
  enabled: false,
  title: 'LIMITED TIME SALE',
  discountCode: 'SOFYRA30',
  discountPercentage: 30,
  startAt: '',
  endAt: ''
};

export const SaleCountdownManager: React.FC<SaleCountdownManagerProps> = ({
  siteSettings,
  discounts,
  onSiteSettingsUpdated,
  onDiscountsUpdated
}) => {
  const initialConfig = siteSettings.saleCountdown || DEFAULT_CONFIG;

  const [enabled, setEnabled] = useState<boolean>(Boolean(initialConfig.enabled));
  const [title, setTitle] = useState<string>(initialConfig.title || DEFAULT_CONFIG.title);
  const [discountCode, setDiscountCode] = useState<string>(
    (initialConfig.discountCode || DEFAULT_CONFIG.discountCode).toUpperCase()
  );
  const [discountPercentage, setDiscountPercentage] = useState<number>(
    Number(initialConfig.discountPercentage) || DEFAULT_CONFIG.discountPercentage
  );
  const [startPkt, setStartPkt] = useState<string>(() => isoToPktDateTimeInput(initialConfig.startAt));
  const [endPkt, setEndPkt] = useState<string>(() => isoToPktDateTimeInput(initialConfig.endAt));

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const cfg = siteSettings.saleCountdown || DEFAULT_CONFIG;
    setEnabled(Boolean(cfg.enabled));
    setTitle(cfg.title || DEFAULT_CONFIG.title);
    setDiscountCode((cfg.discountCode || DEFAULT_CONFIG.discountCode).toUpperCase());
    setDiscountPercentage(Number(cfg.discountPercentage) || DEFAULT_CONFIG.discountPercentage);
    setStartPkt(isoToPktDateTimeInput(cfg.startAt));
    setEndPkt(isoToPktDateTimeInput(cfg.endAt));
  }, [siteSettings.saleCountdown]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const previewConfig: SaleCountdownConfig = {
    enabled,
    title: title.trim() || DEFAULT_CONFIG.title,
    discountCode: discountCode.trim().toUpperCase(),
    discountPercentage: Number(discountPercentage) || 0,
    startAt: pktDateTimeInputToIso(startPkt),
    endAt: pktDateTimeInputToIso(endPkt)
  };

  const evaluation = evaluateSaleCountdown(previewConfig, nowMs);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const cleanTitle = title.trim() || 'LIMITED TIME SALE';
    const cleanCode = discountCode.trim().toUpperCase();
    const pct = Number(discountPercentage);

    if (!cleanCode) {
      setErrorMsg('Please enter a discount code (for example, SOFYRA30).');
      return;
    }

    if (!Number.isFinite(pct) || pct < 1 || pct > 100) {
      setErrorMsg('Discount percentage must be between 1 and 100.');
      return;
    }

    const startIso = pktDateTimeInputToIso(startPkt);
    const endIso = pktDateTimeInputToIso(endPkt);

    if (enabled && (!startIso || !endIso)) {
      setErrorMsg('Please select both a valid Start Date & Time and End Date & Time in PKT.');
      return;
    }

    if ((startPkt.trim() || endPkt.trim()) && (!startIso || !endIso)) {
      setErrorMsg('Please enter both valid Start and End dates in PKT, or leave both empty.');
      return;
    }

    if (startIso && endIso && Date.parse(endIso) <= Date.parse(startIso)) {
      setErrorMsg('Sale End Date & Time must be strictly after the Start Date & Time.');
      return;
    }

    const nextConfig: SaleCountdownConfig = {
      enabled,
      title: cleanTitle,
      discountCode: cleanCode,
      discountPercentage: Math.round(pct),
      startAt: startIso,
      endAt: endIso
    };

    setIsSaving(true);
    try {
      const latestSettings = storageService.getSiteSettings();
      const updatedSettings: SiteSettings = {
        ...latestSettings,
        saleCountdown: nextConfig
      };

      const savedSettings = await storageService.saveSiteSettings(updatedSettings);
      onSiteSettingsUpdated(savedSettings);

      // Synchronize the sale promo code with the Discounts catalog
      const currentDiscounts = Array.isArray(discounts) && discounts.length > 0
        ? [...discounts]
        : storageService.getDiscounts();

      const syncedEntry: DiscountCode = {
        id: `disc-sale-${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
        code: cleanCode,
        percentage: nextConfig.discountPercentage,
        enabled: nextConfig.enabled,
        active: nextConfig.enabled,
        description: `${cleanTitle} (${nextConfig.discountPercentage}% off)`,
        startsAt: nextConfig.startAt || undefined,
        endsAt: nextConfig.endAt || undefined,
        isSaleCountdown: true
      };

      const filteredDiscounts = currentDiscounts.filter(
        (d) => !d.isSaleCountdown && d.code.trim().toUpperCase() !== cleanCode
      );
      const nextDiscounts = [...filteredDiscounts, syncedEntry];

      const savedDiscounts = await storageService.saveAllDiscounts(nextDiscounts);
      onDiscountsUpdated(savedDiscounts);

      setSuccessMsg(
        nextConfig.enabled
          ? `Sale countdown saved for ${cleanCode} (${nextConfig.discountPercentage}% OFF, PKT schedule).`
          : `Sale countdown disabled and saved. Code ${cleanCode} is inactive.`
      );
      window.setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save Sale Countdown settings.');
    } finally {
      setIsSaving(false);
    }
  };

  const renderStatusBadge = () => {
    switch (evaluation.status) {
      case 'active':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] uppercase tracking-wider font-semibold bg-emerald-50 text-emerald-800 border border-emerald-300">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
            Active Now ({evaluation.days}d {String(evaluation.hours).padStart(2, '0')}h {String(evaluation.minutes).padStart(2, '0')}m {String(evaluation.seconds).padStart(2, '0')}s left)
          </span>
        );
      case 'upcoming':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] uppercase tracking-wider font-semibold bg-amber-50 text-amber-800 border border-amber-300">
            Scheduled (Starts {evaluation.startMs ? formatPktDateTime(evaluation.startMs, false) : ''})
          </span>
        );
      case 'expired':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] uppercase tracking-wider font-semibold bg-stone-100 text-stone-700 border border-stone-300">
            Expired (Ended {evaluation.endMs ? formatPktDateTime(evaluation.endMs, false) : ''})
          </span>
        );
      case 'invalid':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] uppercase tracking-wider font-semibold bg-rose-50 text-rose-700 border border-rose-300">
            Invalid Schedule (Check Dates)
          </span>
        );
      case 'unconfigured':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] uppercase tracking-wider font-semibold bg-stone-100 text-stone-600 border border-stone-300">
            Dates Required
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] uppercase tracking-wider font-semibold bg-stone-100 text-stone-600 border border-stone-300">
            Disabled
          </span>
        );
    }
  };

  return (
    <form onSubmit={handleSave} className="bg-white border border-stone-200 p-6 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between pb-4 border-b border-stone-200 gap-3">
        <div>
          <span className="text-[10px] tracking-[0.3em] uppercase text-stone-400 block font-medium">
            Storefront Promotions • Pakistan Standard Time (PKT)
          </span>
          <h3 className="font-editorial text-2xl uppercase tracking-wider text-black mt-0.5">
            Genuine Sale Countdown
          </h3>
          <p className="text-xs text-stone-500 font-light mt-1 max-w-2xl">
            Schedule a real-time sale banner and checkout promo code using Pakistan Standard Time (UTC+05:00). The countdown automatically displays only during the scheduled window and hides immediately when expired.
          </p>
        </div>

        <div className="flex items-center gap-3 self-start">
          <button
            type="button"
            id="btn-toggle-sale-countdown"
            onClick={() => setEnabled((prev) => !prev)}
            className={`px-3.5 py-2 text-[11px] uppercase tracking-wider font-semibold border transition-colors cursor-pointer ${
              enabled
                ? 'bg-black text-white border-black'
                : 'bg-stone-100 text-stone-600 border-stone-300 hover:bg-stone-200'
            }`}
          >
            {enabled ? 'Countdown Enabled' : 'Countdown Disabled'}
          </button>
        </div>
      </div>

      {/* Live Status & PKT Reference Clock */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 bg-[#FAF9F6] border border-stone-200 text-xs">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-stone-500">
            Status:
          </span>
          {renderStatusBadge()}
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-stone-600 font-mono">
          <Clock className="w-3.5 h-3.5 text-stone-500" />
          <span>Current PKT: {formatPktDateTime(nowMs)}</span>
        </div>
      </div>

      {/* Configuration Fields */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label
            htmlFor="sale-countdown-title"
            className="block text-[10px] uppercase tracking-wider font-semibold text-stone-600 mb-1.5"
          >
            Sale Title
          </label>
          <input
            id="sale-countdown-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. EID EDIT SALE"
            maxLength={60}
            className="w-full px-3 py-2 text-xs bg-white border border-stone-300 text-black focus:outline-none focus:border-black"
          />
        </div>

        <div>
          <label
            htmlFor="sale-countdown-code"
            className="block text-[10px] uppercase tracking-wider font-semibold text-stone-600 mb-1.5"
          >
            Discount Code
          </label>
          <div className="relative">
            <Tag className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="sale-countdown-code"
              type="text"
              value={discountCode}
              onChange={(e) => setDiscountCode(e.target.value.toUpperCase().replace(/\s+/g, ''))}
              placeholder="SOFYRA30"
              maxLength={32}
              className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-stone-300 text-black uppercase font-mono tracking-wider focus:outline-none focus:border-black"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="sale-countdown-percent"
            className="block text-[10px] uppercase tracking-wider font-semibold text-stone-600 mb-1.5"
          >
            Discount Percentage (%)
          </label>
          <div className="relative">
            <Percent className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="sale-countdown-percent"
              type="number"
              min={1}
              max={100}
              value={discountPercentage}
              onChange={(e) => setDiscountPercentage(Number(e.target.value))}
              className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-stone-300 text-black focus:outline-none focus:border-black"
            />
          </div>
        </div>
      </div>

      {/* PKT Start & End Date/Time Pickers */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor="sale-countdown-start"
            className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider font-semibold text-stone-600 mb-1.5"
          >
            <Calendar className="w-3.5 h-3.5 text-stone-500" />
            <span>Sale Start Date & Time (PKT)</span>
          </label>
          <input
            id="sale-countdown-start"
            type="datetime-local"
            value={startPkt}
            onChange={(e) => setStartPkt(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-white border border-stone-300 text-black focus:outline-none focus:border-black"
          />
          {previewConfig.startAt && (
            <p className="text-[11px] text-stone-500 mt-1">
              Starts: {formatPktDateTime(Date.parse(previewConfig.startAt), false)}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="sale-countdown-end"
            className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider font-semibold text-stone-600 mb-1.5"
          >
            <Calendar className="w-3.5 h-3.5 text-stone-500" />
            <span>Sale End Date & Time (PKT)</span>
          </label>
          <input
            id="sale-countdown-end"
            type="datetime-local"
            value={endPkt}
            onChange={(e) => setEndPkt(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-white border border-stone-300 text-black focus:outline-none focus:border-black"
          />
          {previewConfig.endAt && (
            <p className="text-[11px] text-stone-500 mt-1">
              Ends: {formatPktDateTime(Date.parse(previewConfig.endAt), false)}
            </p>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {successMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-100">
        <p className="text-[11px] text-stone-500">
          All times are interpreted strictly in Pakistan Standard Time (PKT, UTC+05:00). Checkout enforces these exact start and end dates.
        </p>
        <button
          type="submit"
          id="btn-save-sale-countdown"
          disabled={isSaving}
          className="px-5 py-2.5 bg-black text-white hover:bg-stone-800 text-xs uppercase tracking-wider font-semibold cursor-pointer transition-colors disabled:opacity-50 inline-flex items-center gap-2"
        >
          {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          <span>{isSaving ? 'Saving...' : 'Save Sale Countdown'}</span>
        </button>
      </div>
    </form>
  );
};
