import type { FareBreakdown, PricingConfig } from './types';

/** Starting numbers for Bangalore. Edit them from the admin dashboard. */
export const DEFAULT_PRICING: PricingConfig = {
  baseFarePaise: 349_00,
  baseMinutes: 120,
  extraPer15MinPaise: 35_00,
  nightSurchargePaise: 150_00,
  nightStartHour: 22,
  nightEndHour: 6,
  commissionPct: 20,
  minBookingHours: 2,
  maxBookingHours: 12,
  matchRadiusKm: 6,
  offerTimeoutSec: 60,
};

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MINUTE = 60_000;

export function istHour(ms: number): number {
  return new Date(ms + IST_OFFSET_MS).getUTCHours();
}

function isNightHour(cfg: PricingConfig, hour: number): boolean {
  if (cfg.nightStartHour === cfg.nightEndHour) return false;
  return cfg.nightStartHour > cfg.nightEndHour
    ? hour >= cfg.nightStartHour || hour < cfg.nightEndHour
    : hour >= cfg.nightStartHour && hour < cfg.nightEndHour;
}

export function overlapsNight(cfg: PricingConfig, startMs: number, endMs: number): boolean {
  for (let t = startMs; t < endMs; t += 5 * MINUTE) {
    if (isNightHour(cfg, istHour(t))) return true;
  }
  return false;
}

export function computeFare(cfg: PricingConfig, startMs: number, endMs: number): FareBreakdown {
  const durationMinutes = Math.max(0, Math.ceil((endMs - startMs) / MINUTE));
  const billedMinutes = Math.max(cfg.baseMinutes, Math.ceil(durationMinutes / 15) * 15);
  const extraMinutes = billedMinutes - cfg.baseMinutes;
  const extraFarePaise = (extraMinutes / 15) * cfg.extraPer15MinPaise;
  const nightSurchargePaise = overlapsNight(cfg, startMs, Math.max(endMs, startMs + MINUTE))
    ? cfg.nightSurchargePaise
    : 0;
  const totalPaise = cfg.baseFarePaise + extraFarePaise + nightSurchargePaise;
  const commissionPaise = Math.round((totalPaise * cfg.commissionPct) / 100);
  return {
    durationMinutes,
    billedMinutes,
    baseFarePaise: cfg.baseFarePaise,
    extraMinutes,
    extraFarePaise,
    nightSurchargePaise,
    totalPaise,
    commissionPaise,
    driverEarningPaise: totalPaise - commissionPaise,
  };
}

export function estimateFare(cfg: PricingConfig, startMs: number, hours: number): FareBreakdown {
  return computeFare(cfg, startMs, startMs + hours * 60 * MINUTE);
}

export function formatINR(paise: number): string {
  const digits = paise % 100 === 0 ? 0 : 2;
  return '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
