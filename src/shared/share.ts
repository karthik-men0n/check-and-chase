/** Player note for a shared score: one line, plain text, at most 140 characters. */
export const cleanNote = (raw: unknown): string => {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
};
