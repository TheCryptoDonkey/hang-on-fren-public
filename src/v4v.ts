// Optional self-confirmed support keeps the existing 24h entitlement. It is
// read by the garage only, so it never changes the clock, shield or turbo.
import { kv } from './kv.js';
const STORE_KEY = 'hangonfren:v4v:v1';
export function isBlessed(): boolean {
  try {
    const paidAt = JSON.parse(kv.getItem(STORE_KEY) ?? '{}').paidAt;
    const age = Date.now() - paidAt;
    return Number.isFinite(paidAt) && age >= 0 && age < 86_400_000;
  } catch { return false; }
}
export function thankPatron(): boolean {
  try {
    kv.setItem(STORE_KEY, JSON.stringify({paidAt: Date.now()}));
    return isBlessed();
  } catch { return false; }
}
