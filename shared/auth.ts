export const MANUAL_CODE_DIGITS = 4;
export const MANUAL_CODE_PATTERN = /^\d{4}$/;

export function isManualCode(value: string): boolean {
  return MANUAL_CODE_PATTERN.test(value);
}
