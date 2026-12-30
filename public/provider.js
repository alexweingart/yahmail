// Only match known domains. Never construct a mail server from user input.
export function detectProvider(address) {
  if (typeof address !== 'string') return null;
  const parts = address.trim().toLowerCase().split('@');
  if (parts.length !== 2 || !parts[0] || /\s/.test(parts[0])) return null;
  if (parts[1] === 'att.net') return 'att';
  if (['yahoo.com', 'ymail.com', 'rocketmail.com'].includes(parts[1]))
    return 'yahoo';
  return null;
}
