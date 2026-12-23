/**
 * Input validation & sanitization.
 * Persian text rules: ZWNJ (U+200C) and ZWJ (U+200D) are preserved —
 * they are essential Persian joining characters.
 */

// tag-like markup: <div, </p, <!, <?xml ...
const TAG_LIKE = /<\/?[a-z!?]/i;
// script vectors
const DANGEROUS = /(javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|on[a-z]+\s*=)/i;
// control chars, BOM, zero-width space, bidi override marks (keep ZWNJ/ZWJ)
const JUNK = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\u200E\u200F\uFEFF]/g;

function baseClean(raw, maxLen, { multiline, emptyError, longError }) {
  if (typeof raw !== 'string') return { ok: false, error: 'مقدار نامعتبر است.' };
  let v = raw.normalize('NFC').replace(JUNK, '').replace(/\r\n?/g, '\n');
  v = v.replace(/[ \t\u00A0]+/g, ' ');
  if (multiline) v = v.replace(/\n{3,}/g, '\n\n');
  else v = v.replace(/\n+/g, ' ');
  v = v.trim();
  if (!v) return { ok: false, error: emptyError };
  if ([...v].length > maxLen) return { ok: false, error: longError };
  if (TAG_LIKE.test(v) || DANGEROUS.test(v)) {
    return { ok: false, error: 'متن واردشده مجاز نیست. لطفاً بدون برچسب‌های HTML بنویس.' };
  }
  return { ok: true, value: v };
}

/** Message: 1–200 code points, may contain a few line breaks. */
export function sanitizeMessage(raw) {
  return baseClean(raw, 200, {
    multiline: true,
    emptyError: 'پیامت را بنویس؛ نمی‌تواند خالی باشد.',
    longError: 'پیام نباید بیشتر از ۲۰۰ حرف باشد.',
  });
}

/** Nickname: optional, 1–40 code points, single line. */
export function sanitizeNickname(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  return baseClean(raw, 40, {
    multiline: false,
    emptyError: 'لطفاً نامک را خالی بگذار یا معتبر بنویس.',
    longError: 'نامک نباید بیشتر از ۴۰ حرف باشد.',
  });
}

/** Free-text search query: strip junk, cap length. */
export function sanitizeQuery(raw) {
  if (typeof raw !== 'string') return '';
  let v = raw.normalize('NFC').replace(JUNK, '').trim();
  if ([...v].length > 80) v = [...v].slice(0, 80).join('');
  return v;
}

/** Escape LIKE wildcards (used with ESCAPE '\'). */
export function escapeLike(v) {
  return v.replace(/[\\%_]/g, (m) => '\\' + m);
}
