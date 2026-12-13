import { DEFAULT_PRICING, type PricingConfig } from '@app/shared';
import type { Db } from '../db.ts';

export function getPricing(db: Db): PricingConfig {
  const row = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'pricing'");
  return row ? { ...DEFAULT_PRICING, ...JSON.parse(row.value) } : DEFAULT_PRICING;
}

export function setPricing(db: Db, pricing: PricingConfig): void {
  db.run(
    "INSERT INTO settings (key, value) VALUES ('pricing', $v) ON CONFLICT (key) DO UPDATE SET value = $v",
    { v: JSON.stringify(pricing) },
  );
}
