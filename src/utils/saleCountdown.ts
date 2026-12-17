import { DiscountCode, SaleCountdownConfig } from '../types';

// Pakistan Standard Time is always UTC+05:00 (Pakistan does not observe DST)
export const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

export type SaleScheduleStatus =
  | 'disabled'
  | 'unconfigured'
  | 'invalid'
  | 'upcoming'
  | 'active'
  | 'expired';

export interface SaleCountdownEvaluation {
  status: SaleScheduleStatus;
  isActive: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  remainingMs: number;
  startMs: number | null;
  endMs: number | null;
}

const DATETIME_LOCAL_REGEX = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Converts a PKT datetime-local string ("YYYY-MM-DDTHH:mm") into an ISO-8601 UTC timestamp.
 * Completely independent of the user's or server's OS timezone.
 */
export function pktDateTimeInputToIso(pktLocal: string): string {
  const trimmed = (pktLocal || '').trim();
  if (!trimmed) return '';

  const match = DATETIME_LOCAL_REGEX.exec(trimmed);
  if (!match) return '';

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] || '0');

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return '';
  }

  // Construct exact UTC ms for the wall-clock values, then subtract +05:00 to get true UTC epoch
  const wallUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  const checkDate = new Date(wallUtcMs);
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return '';
  }

  return new Date(wallUtcMs - PKT_OFFSET_MS).toISOString();
}

/**
 * Converts an ISO-8601 timestamp into a PKT datetime-local string ("YYYY-MM-DDTHH:mm").
 */
export function isoToPktDateTimeInput(iso?: string | null): string {
  if (!iso || typeof iso !== 'string') return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';

  const pktDate = new Date(ms + PKT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');

  const y = pktDate.getUTCFullYear();
  const m = pad(pktDate.getUTCMonth() + 1);
  const d = pad(pktDate.getUTCDate());
  const hh = pad(pktDate.getUTCHours());
  const mm = pad(pktDate.getUTCMinutes());

  return `${y}-${m}-${d}T${hh}:${mm}`;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Formats an epoch timestamp (ms) in PKT (e.g. "16 Dec 2026, 06:30:12 AM PKT").
 */
export function formatPktDateTime(ms: number, includeSeconds = true): string {
  if (!Number.isFinite(ms)) return '';
  const pkt = new Date(ms + PKT_OFFSET_MS);
  const day = String(pkt.getUTCDate()).padStart(2, '0');
  const month = MONTHS_SHORT[pkt.getUTCMonth()];
  const year = pkt.getUTCFullYear();
  const rawHour = pkt.getUTCHours();
  const ampm = rawHour >= 12 ? 'PM' : 'AM';
  const hour12 = rawHour % 12 || 12;
  const min = String(pkt.getUTCMinutes()).padStart(2, '0');
  const sec = String(pkt.getUTCSeconds()).padStart(2, '0');

  return includeSeconds
    ? `${day} ${month} ${year}, ${String(hour12).padStart(2, '0')}:${min}:${sec} ${ampm} PKT`
    : `${day} ${month} ${year}, ${String(hour12).padStart(2, '0')}:${min} ${ampm} PKT`;
}

/**
 * Evaluates whether the sale countdown is genuinely active at `nowMs`.
 * Never auto-resets or auto-extends expired timestamps.
 */
export function evaluateSaleCountdown(
  config?: SaleCountdownConfig | null,
  nowMs: number = Date.now()
): SaleCountdownEvaluation {
  const empty: SaleCountdownEvaluation = {
    status: 'disabled',
    isActive: false,
    days: 0,
    hours: 0,
    minutes: 0,
    seconds: 0,
    remainingMs: 0,
    startMs: null,
    endMs: null
  };

  if (!config || config.enabled !== true) {
    return { ...empty, status: 'disabled' };
  }

  const cleanCode = (config.discountCode || '').trim();
  const pct = Number(config.discountPercentage);
  if (!cleanCode || !config.startAt || !config.endAt) {
    return { ...empty, status: 'unconfigured' };
  }

  const startMs = Date.parse(config.startAt);
  const endMs = Date.parse(config.endAt);

  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs ||
    !Number.isFinite(pct) ||
    pct <= 0 ||
    pct > 100
  ) {
    return {
      ...empty,
      status: 'invalid',
      startMs: Number.isFinite(startMs) ? startMs : null,
      endMs: Number.isFinite(endMs) ? endMs : null
    };
  }

  if (nowMs < startMs) {
    return {
      ...empty,
      status: 'upcoming',
      startMs,
      endMs
    };
  }

  if (nowMs >= endMs) {
    return {
      ...empty,
      status: 'expired',
      startMs,
      endMs
    };
  }

  const remainingMs = endMs - nowMs;
  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return {
    status: 'active',
    isActive: true,
    days,
    hours,
    minutes,
    seconds,
    remainingMs,
    startMs,
    endMs
  };
}

export function isDiscountRecordCurrentlyValid(
  discount: Partial<DiscountCode> & { active?: boolean },
  nowMs: number = Date.now()
): { valid: boolean; reason?: string } {
  if (discount.enabled === false || discount.active === false) {
    return { valid: false, reason: 'This promo code is currently inactive' };
  }

  if (discount.startsAt) {
    const startMs = Date.parse(discount.startsAt);
    if (Number.isFinite(startMs) && nowMs < startMs) {
      return { valid: false, reason: 'This sale has not started yet' };
    }
  }

  if (discount.endsAt) {
    const endMs = Date.parse(discount.endsAt);
    if (Number.isFinite(endMs) && nowMs >= endMs) {
      return { valid: false, reason: 'This promo code has expired' };
    }
  }

  return { valid: true };
}

export function validateDiscountAgainstStore(params: {
  code: string;
  subtotal: number;
  discounts?: Array<Partial<DiscountCode> & { active?: boolean }> | null;
  saleCountdown?: SaleCountdownConfig | null;
  nowMs?: number;
}): {
  valid: boolean;
  code?: string;
  percentage?: number;
  discountAmount?: number;
  error?: string;
} {
  const { code, subtotal, discounts, saleCountdown, nowMs = Date.now() } = params;
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) {
    return { valid: false, error: 'Please enter a discount code' };
  }

  const numSubtotal = Number(subtotal) || 0;

  // 1. If the entered code matches the Sale Countdown code, strictly enforce its real schedule & enabled toggle
  const saleCode = (saleCountdown?.discountCode || '').trim().toUpperCase();
  if (saleCountdown && saleCode && cleanCode === saleCode) {
    const evaluation = evaluateSaleCountdown(saleCountdown, nowMs);
    if (evaluation.isActive) {
      const percentage = Math.min(100, Math.max(1, Number(saleCountdown.discountPercentage) || 30));
      const discountAmount = Math.round((numSubtotal * percentage) / 100);
      return {
        valid: true,
        code: saleCode,
        percentage,
        discountAmount
      };
    }

    if (evaluation.status === 'upcoming') {
      return { valid: false, error: 'This sale has not started yet' };
    }
    if (evaluation.status === 'expired') {
      return { valid: false, error: 'This sale promo code has expired' };
    }
    return { valid: false, error: 'This promo code is currently inactive' };
  }

  // 2. Otherwise check standard discount codes (and respect any startsAt/endsAt/enabled flags on them)
  const list = Array.isArray(discounts) ? discounts : [];
  const matched = list.find(
    (d) => typeof d?.code === 'string' && d.code.trim().toUpperCase() === cleanCode
  );

  if (!matched) {
    return { valid: false, error: 'Invalid or expired discount code' };
  }

  const activeCheck = isDiscountRecordCurrentlyValid(matched, nowMs);
  if (!activeCheck.valid) {
    return { valid: false, error: activeCheck.reason || 'Invalid or expired discount code' };
  }

  const percentage = Math.min(100, Math.max(1, Number(matched.percentage) || 10));
  const discountAmount = Math.round((numSubtotal * percentage) / 100);

  return {
    valid: true,
    code: String(matched.code).trim().toUpperCase(),
    percentage,
    discountAmount
  };
}

export interface ActivePromotionDiscount {
  code: string;
  percentage: number;
}

export function getActivePromotionDiscount(params: {
  discounts?: Array<Partial<DiscountCode> & { active?: boolean }> | null;
  saleCountdown?: SaleCountdownConfig | null;
  nowMs?: number;
}): ActivePromotionDiscount | null {
  const { discounts, saleCountdown, nowMs = Date.now() } = params;

  const saleCode = (saleCountdown?.discountCode || '').trim().toUpperCase();
  if (saleCountdown && saleCode) {
    const evalSale = evaluateSaleCountdown(saleCountdown, nowMs);
    if (evalSale.isActive) {
      const percentage = Math.min(100, Math.max(1, Number(saleCountdown.discountPercentage) || 30));
      return {
        code: saleCode,
        percentage
      };
    }
  }

  const list = Array.isArray(discounts) ? discounts : [];
  const validDiscounts = list.filter((d) => {
    const code = typeof d?.code === 'string' ? d.code.trim().toUpperCase() : '';
    if (!code) return false;
    if (d.isSaleCountdown || (saleCode && code === saleCode)) {
      return false;
    }
    return isDiscountRecordCurrentlyValid(d, nowMs).valid;
  });

  if (validDiscounts.length === 0) {
    return null;
  }

  const best = [...validDiscounts].sort(
    (a, b) => (Number(b.percentage) || 0) - (Number(a.percentage) || 0)
  )[0];

  return {
    code: String(best.code).trim().toUpperCase(),
    percentage: Math.min(100, Math.max(1, Number(best.percentage) || 10))
  };
}

