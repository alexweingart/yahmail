// Yahoo may present only 10,000 messages in the sequence-number view.
// Switch only a read connection. The write window depends on sequence numbers.
export async function prepareLargeFolder(client, config) {
  if (
    !['imap.mail.att.net', 'imap.mail.yahoo.com'].includes(config.host) ||
    client.mailbox ||
    !client.capabilities?.has('UIDONLY') ||
    !client.capabilities.has('ENABLE')
  )
    return;
  if (!config.allFolders) {
    const status = await client.status(config.folder, { messages: true });
    if (!(status?.messages > 10000)) return;
  }
  await client.run('ENABLE', ['UIDONLY', 'QRESYNC']);
  if (!client.enabled.has('UIDONLY')) throw Error('Full folder unavailable.');
  // ImapFlow 2.12.4 handles FETCH but does not yet dispatch RFC 9586
  // UIDFETCH. In this mode the leading number is the UID, not a sequence.
  const normal = client.normalizeUntaggedCommand.bind(client);
  client.normalizeUntaggedCommand = (command, attrs) => {
    const type = normal(command, attrs);
    if (type !== 'UIDFETCH') return type;
    const fields = attrs[1];
    if (!Array.isArray(fields) || !/^\d+$/.test(command)) throw Error();
    const index = fields.findIndex(
      (x, i) => i % 2 === 0 && x?.value?.toUpperCase?.() === 'UID',
    );
    if (index < 0)
      fields.push(
        { type: 'ATOM', value: 'UID' },
        { type: 'ATOM', value: String(command) },
      );
    else if (String(fields[index + 1]?.value) !== String(command))
      throw Error();
    return 'FETCH';
  };
}

function unpack(set, upper, limit) {
  const ids = new Set();
  for (const part of set ? set.split(',') : []) {
    if (!/^[1-9]\d{0,9}(:[1-9]\d{0,9})?$/.test(part)) throw Error();
    const [a, b = a] = part.split(':').map(Number);
    if (Math.max(a, b) > upper || Math.abs(a - b) >= limit) throw Error();
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
      ids.add(i);
      if (ids.size > limit) throw Error();
    }
  }
  return [...ids];
}
export async function searchLargeFolder(client, filter, upper) {
  const cap =
    Number(
      [...client.capabilities.keys()]
        .find((k) => k.startsWith('MESSAGELIMIT='))
        ?.split('=')[1],
    ) || 1000;
  const limit = Math.min(cap, 100);
  const high = Math.min(upper, (client.mailbox.uidNext || 4294967296) - 1);
  if (high < 1) return { matches: [] };
  if (
    client.capabilities.has('PARTIAL') &&
    client.capabilities.has('ESEARCH')
  ) {
    const page = await client.search(
      { ...filter, uid: '1:' + high },
      { uid: true, returnOptions: [{ partial: '-1:-' + limit }] },
    );
    if (typeof page?.partial?.messages === 'string') {
      const matches = unpack(page.partial.messages, high, limit);
      return {
        matches,
        more: matches.length === limit && Math.min(...matches) > 1,
      };
    }
  }
  // Even without ESEARCH, bound the entire UID range by MESSAGELIMIT.
  const low = Math.max(1, high - Math.min(cap, 1000) + 1);
  const matches = await client.search(
    { ...filter, uid: low + ':' + high },
    { uid: true },
  );
  if (!Array.isArray(matches) || matches.some((n) => n < low || n > high))
    throw Error();
  return { matches, boundary: low > 1 ? low : null };
}
