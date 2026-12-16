// English heuristics only. They can miss unusual wording, obfuscation, images
// and other languages, and may also hide harmless messages. Search inspects
// envelopes only. Read checks both body alternatives and extracted file text, not pixels.
const codes = [
  /\b(?:otp|2fa|mfa|passcode|one time (?:password|pin|passcode|code)|password reset|reset your password|magic link)\b/,
  /\b(?:security|verification|authentication|authorization|login|log in|sign in|signin|access|confirmation|recovery|temporary|validation|two factor|two step|your) (?:code|pin|token|passcode)\b/,
  /\b(?:code|pin)(?: is)?[: ]+\d{4,10}\b|\b\d{4,10} is (?:your|the)\b/,
  /\b(?:do not|never|don.t) share (?:this|your) (?:code|pin|password)\b/,
];

const financial = [
  /\b(?:bank|banking|financial|payroll|paycheck|paystub|pay stub|mortgage|brokerage|overdraft|invoice|refund|transaction|dividend|withdrawal|deposit|wire transfer|funds transfer|payment|ach transfer)s?\b/,
  /\b(?:credit card|debit card|card ending|card number|account number|routing number|account balance|available balance|balance due|amount due|bill is due|tax (?:return|document|form)|w 2|1099)\b/,
  /\b(?:account|monthly|card|billing|electronic|credit|loan|your) statement\b|\bstatement is (?:ready|available)\b/,
  /\b(?:\d[ ]?){13,19}\b/,
];

export function sensitive(text, privacy = {}) {
  if (!text) return false;
  const normalized = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{Cf}/gu, '')
    .replace(/[\s_\p{Pd}]+/gu, ' ');
  return (
    (privacy.hideCodes === true &&
      codes.some((pattern) => pattern.test(normalized))) ||
    (privacy.hideFinancial === true &&
      financial.some((pattern) => pattern.test(normalized)))
  );
}

export function hiddenEnvelope(envelope, privacy = {}) {
  const blocked = new Set(
    (privacy.blockedSenders ?? []).map((s) => s.trim().toLowerCase()),
  );
  const senders = [...(envelope?.from ?? []), ...(envelope?.sender ?? [])];
  if (blocked.size && !senders.some((s) => s.address?.includes('@')))
    return true;
  return (
    sensitive(envelope?.subject, privacy) ||
    senders.some(({ address = '', name }) => {
      const value = address.trim().toLowerCase();
      return (
        blocked.has(value) ||
        blocked.has(value.slice(value.lastIndexOf('@'))) ||
        sensitive(name, privacy) ||
        sensitive(value, privacy)
      );
    })
  );
}

export function hiddenContent(parsed, privacy = {}) {
  return (
    hiddenEnvelope(
      {
        subject: parsed.subject,
        from: parsed.from?.value,
        sender: parsed.headers.get('sender')?.value,
      },
      privacy,
    ) || sensitive(parsed.text, privacy)
  );
}

// Keep stored booleans compatible with existing grants and dashboards.
export function privacyMode(value) {
  if (value === undefined || value === 'false' || value === 'off') return false;
  if (value === 'true' || value === 'block') return true;
  if (value === 'redact') return value;
  throw Error('Invalid privacy mode.');
}

export function redacting(p = {}) {
  return p.hideCodes === 'redact' || p.hideFinancial === 'redact';
}

const marker = '[redacted]';
export const redactionNotice = {
  privacyMode: 'redact',
  privacyNotice:
    'Text may be masked. Links, image access and original file bytes are withheld. Never reconstruct hidden values.',
};

// Apply before truncation or paging. Normalize hidden separators so a value
// split across markup or lines cannot be recovered by selecting another offset.
export function maskText(value, p) {
  if (!value || !redacting(p)) return value;
  let text = value
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/(?:https?:\/\/|www\.)[^\s<>]+/giu, '[link withheld]');
  if (p.hideFinancial === 'redact') {
    text = text
      .replace(
        /\b(balance(?: due)?|amount(?: due)?|paid|refund|payment|deposit|withdrawal)\b(?:\s+is\b)?[\s:=]+[-+]?\p{Nd}[\p{Nd},.]*/giu,
        (_, label) => label + ' ' + marker,
      )
      .replace(
        /(?:\p{Sc}|\b(?:USD|EUR|GBP|CAD|AUD|JPY|INR)\b)\s*(?:[-+]\s*)?\p{Nd}[\p{Nd},.]*/giu,
        marker,
      )
      .replace(
        /(?<![\p{Nd}.,])\p{Nd}+(?:[.,]\p{Nd}+)*[ \t]?(?:\p{Sc}|(?:USD|EUR|GBP|CAD|AUD|JPY|INR)\b)/giu,
        marker,
      );
  }
  if (p.hideCodes === 'redact') {
    text = text.replace(
      /\b(code|passcode|pin|otp|token)\b(?:\s+is\b)?[\s:=#-]+\p{Nd}(?:[\s\p{Pd}.,_]*\p{Nd}){2,}(?![\p{L}\p{Nd}])/giu,
      (_, label) => label + ' ' + marker,
    );
    // Mask the entire token even if a numeric run is just one part of it.
    text = text.replace(
      /\b((?:(?:verification|login|security|authentication|authorization|confirmation|access|recovery|temporary|validation|sign[ -]?in|one[ -]?time|your)\s+)?(?:code|pin|token|password|passcode|otp|2fa|mfa))\b(?:\s+is\b)?[\s:=#-]+([\p{L}\p{N}_-]+)/giu,
      (match, label, value) =>
        /^[\p{Nd}-]+$/u.test(value) ? match : label + ' ' + marker,
    );
    text = text.replace(/[a-z0-9]+/gi, (token) =>
      token.length >= 4 && /[0-9]/.test(token) && /[a-z]/i.test(token)
        ? marker
        : token,
    );
  }
  // Numeric codes, account numbers and ordinary IDs can look identical.
  return text.replace(/\p{Nd}(?:[\s\p{Pd}._,]*\p{Nd}){3,}/gu, (value) =>
    p.hideFinancial !== 'redact' && /^\d{1,3}[.,]\d{2}$/.test(value)
      ? value
      : marker,
  );
}
