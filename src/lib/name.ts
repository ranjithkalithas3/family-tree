// Trim only the ends of a person name. Internal whitespace is meaningful and must be preserved.
export function normalizePersonName(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
