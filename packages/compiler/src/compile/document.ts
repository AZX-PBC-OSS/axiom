/** A member every stage reads from the validated document, without asserting its shape. */
export function listAt(record: Record<string, unknown>, key: string): readonly unknown[] {
  const value = record[key];
  if (!Array.isArray(value)) return [];
  const list: readonly unknown[] = value;
  return list;
}

export function textAt(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}
