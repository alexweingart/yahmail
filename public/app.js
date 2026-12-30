import { detectProvider } from './provider.js';
const $ = (s) => document.querySelector(s);
const view = $('#view'),
  panel = $('#panel'),
  session = $('#session');
const esc = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const btn = (label, act, style = '') =>
  `<button type="button" data-act="${act}" class="${style}">${label}</button>`;
let secret = '',
  state,
  preview = false,
  tab = 0,
  timeout,
  idle,
  busy = false;
const defaults = () => ({
  hideCodes: false,
  hideFinancial: false,
  blockedSenders: [],
});
const endpoint = location.origin + '/mcp';
const expires = (days) => new Date(Date.now() + days * 86400000).toISOString();
function toast(message) {
  clearTimeout(timeout);
  $('#notice').textContent = message;
  timeout = setTimeout(() => ($('#notice').textContent = ''), 4500);
}
async function request(data, path = '/api/admin') {
  const r = await fetch(path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + secret,
      'Content-Type': 'application/json',
    },
    body: data ? JSON.stringify(data) : undefined,
    cache: 'no-store',
    redirect: 'error',
  });
  if (!r.ok)
    throw Error(
      {
        401: 'Check the admin key and try again.',
        403: 'This origin is not allowed. Check PUBLIC_ORIGIN.',
        409: 'Settings changed elsewhere. Lock and reopen the dashboard.',
        503: 'Dashboard unavailable. Check the settings store and admin secret. Locally, run npm run dashboard.',
        400: 'Check names, email addresses, unique grants and credentials.',
      }[r.status] || 'Request failed.',
    );
  return r.json();
}
function resetIdle() {
  clearTimeout(idle);
  if (secret) idle = setTimeout(() => location.reload(), 600000);
}
for (const event of ['pointerdown', 'keydown'])
  document.addEventListener(event, resetIdle);
function login() {
  view.innerHTML = `<section class="welcome card"><div class="intro">
  <svg viewBox="0 0 240 165" aria-hidden="true"><ellipse cx="118" cy="147" rx="85" ry="8" fill="#d6cdf6"/><g transform="rotate(-9 115 80)"><rect x="33" y="30" width="161" height="104" rx="13" fill="#6743cb"/><path d="M34 43l71 54q9 7 18 0l70-54" fill="#a894f4" stroke="#ded4ff" stroke-width="4"/><path d="M38 129l55-43m96 43l-55-43" stroke="#b9a4ff" stroke-width="3"/></g><path d="M177 67l38 13v21q0 30-38 48-38-18-38-48V80z" stroke="#eae5fc" stroke-width="5" fill="#26594d"/><path d="M160 105l12 12 22-25" fill="none" stroke="#d4ffea" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M26 10v24M14 22h24m166-9v14m-7-7h14" stroke="#6743cb" stroke-width="3" stroke-linecap="round"/></svg>
  <h1>Choose what each assistant can do.</h1><p>Connect Yahoo Mail or AT&amp;T Mail, choose a folder and set privacy rules for each inbox.</p></div>
  <form class="login"><h2>Mailbox dashboard</h2><p>Use the admin key for this installation.</p>
  <label>Admin key<input required type="password" name="key" autocomplete="off" placeholder="Enter your admin key"></label>
  <div class="sub">Find “Weingart Labs • YahMail MCP” in Keychain Access. Other local systems use <code>.secrets/admin.key</code>. On Vercel, use <code>ADMIN_SECRET</code>.</div>
  <div class="error" role="alert"></div><div class="actions"><button class="primary">Unlock dashboard</button>${btn('Explore with sample data', 'preview', 'link')}</div></form></section>`;
  $('.login').onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const form = e.currentTarget;
    secret = form.elements.key.value.trim();
    form.elements.key.value = '';
    try {
      state = await request();
      resetIdle();
      render();
    } catch (err) {
      secret = '';
      form.querySelector('.error').textContent = err.message;
    } finally {
      busy = false;
    }
  };
}
function demo() {
  preview = true;
  state = {
    version: 0,
    authMode: 'keys',
    mailboxes: [
      {
        id: 'home',
        label: 'Personal',
        provider: 'yahoo',
        user: 'alex@example.invalid',
        folder: 'INBOX',
        privacy: defaults(),
      },
      {
        id: 'other',
        label: 'Family',
        provider: 'att',
        user: 'family@example.invalid',
        folder: 'Travel',
        privacy: { ...defaults(), blockedSenders: ['@bank.example'] },
      },
    ],
    clients: [
      {
        id: 'a',
        name: 'Claude',
        mailboxId: 'home',
        read: true,
        modes: { ...standard },
        expires: expires(30),
      },
      {
        id: 'b',
        name: 'Codex',
        mailboxId: 'other',
        read: false,
        expires: expires(14),
      },
    ],
  };
  render();
}
const boxName = (b) => esc(b.label);
function render() {
  session.innerHTML = `<span class="pill">${preview ? 'Sample data' : 'Owner'}</span>${btn(preview ? 'Exit demo' : 'Lock', 'exit', 'link')}`;
  const { mailboxes: boxes, clients } = state;
  const rows =
    tab === 1
      ? clients.map(
          (c, i) =>
            `<div class="row"><div class="icon client">${esc(c.name[0])}</div><div class="grow"><h3>${esc(c.name)}</h3><p class="sub">${boxName(boxes.find((b) => b.id === c.mailboxId))} · ${!c.expires ? 'No grant expiry' : (Date.parse(c.expires) <= Date.now() ? 'Expired ' : 'Expires ') + new Date(c.expires).toLocaleDateString()}</p></div><small>${summary(c)}</small>${btn('Edit', 'grant:' + i)}${btn('Revoke', 'revoke:' + i, 'link danger')}</div>`,
        )
      : boxes.map(
          (b, i) =>
            `<div class="row"><div class="icon ${b.provider === 'att' ? 'att' : ''}">${b.provider === 'att' ? '@' : 'Y!'}</div><div class="grow"><h3>${boxName(b)}</h3><p class="sub">${esc(b.user)} · ${esc(b.folder)}</p></div>${tab === 2 ? `<span class="tag">Codes ${modeLabel(b.privacy.hideCodes)}</span><span class="tag">Finance ${modeLabel(b.privacy.hideFinancial)}</span><span class="tag">${b.privacy.blockedSenders.length} blocked</span>${btn('Edit filters', 'rules:' + i)}` : `<span class="tag">${clients.filter((c) => c.mailboxId === b.id).length} grant${clients.filter((c) => c.mailboxId === b.id).length === 1 ? '' : 's'}</span>${btn('Grant access', 'addgrant:' + i)}${btn('Manage', 'manage:' + i, 'link')}`}</div>`,
        );
  view.innerHTML = `<div class="top"><div><h1>Mailbox access</h1><p>One folder per mailbox. One grant per assistant connection.</p></div>${tab === 1 && boxes.length ? btn('+ New grant', 'addgrant:0', 'primary') : btn('+ Add mailbox', 'add', 'primary')}</div>
  ${preview ? '<div class="note">Demo mode · Changes stay in this tab. Use fictional addresses only.</div>' : ''}
  <nav class="tabs">${['Mailboxes <b>' + boxes.length + '</b>', 'Assistant access <b>' + clients.length + '</b>', 'Privacy filters'].map((v, i) => btn(v, 'tab:' + i, tab === i ? 'current' : '')).join('')}</nav>
  <section class="card">${rows.join('') || `<div class="empty"><h2>${boxes.length ? 'No access granted' : 'Start with one mailbox'}</h2><p>${boxes.length ? 'Choose which actions an assistant can take.' : 'Only you can add accounts. Assistants start with no access.'}</p>${boxes.length ? btn('Create grant', 'addgrant:0') : btn('Set up mailbox', 'add')}</div>`}</section>
  <p class="sub endpoint">${['Saved settings do not verify sign-in. Test each connection before using it with private mail.', 'Use separate grants for different mailboxes. Revocation blocks new requests.', 'Filters apply to every assistant using that mailbox. English phrase matching may miss sensitive messages or hide ordinary mail.'][tab]}</p>
  ${preview ? '' : `<div class="row card endpoint"><div class="grow"><h3>MCP endpoint</h3><code>${esc(endpoint)}</code></div>${btn('Copy URL', 'copy')}</div>` }`;
}
function modal(title, body, submit, action, extra = '') {
  panel.innerHTML = `<form><div class="top"><h2 id="title">${title}</h2>${btn('Close', 'close', 'link')}</div>${body}<div role="alert" class="error"></div><div class="actions">${extra}<button class="primary">${submit}</button></div></form>`;
  if (!panel.open) panel.showModal();
  const form = panel.querySelector('form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const submitButton = form.querySelector('.primary');
    submitButton.disabled = true;
    try {
      await action(Object.fromEntries(new FormData(form)));
    } catch (err) {
      form.querySelector('.error').textContent = err.message;
    } finally {
      busy = false;
      submitButton.disabled = false;
    }
  };
}
panel.oncancel = (e) => {
  if (busy) e.preventDefault();
};
panel.onclose = () => panel.replaceChildren();
async function save(next, message) {
  if (preview) {
    state = next;
  } else state = await request(next);
  render();
  if (message) {
    panel.close();
    toast(message);
  }
}
function wizard(user = '') {
  modal(
    '1 / 3 · Email address',
    `<label>Email address<input required type="email" name="user" autocomplete="email" value="${esc(user)}" placeholder="name@att.net"></label>
    <p class="sub">We’ll check the domain on this device to find your mail service.${preview ? ' Use a fictional address for this demo.' : ''}</p>`,
    'Continue',
    (f) => {
      const address = f.user.trim();
      const provider = detectProvider(address);
      if (provider) return mailboxDetails(address, provider);
      modal(
        'Check your mail service',
        `<p>We couldn’t identify the provider for <strong>${esc(address)}</strong>.</p>
        <p>Continue only if this is a Yahoo Mail address. AT&amp;T setup currently supports @att.net addresses only.</p>`,
        'Use Yahoo Mail',
        () => mailboxDetails(address, 'yahoo'),
        btn('Edit address', 'add', 'link'),
      );
      panel.querySelector('[data-act="add"]').onclick = (event) => {
        event.stopPropagation();
        wizard(address);
      };
    },
  );
}
function mailboxDetails(user, provider) {
  const att = provider === 'att';
  modal(
    '2 / 3 · Mailbox details',
    `<p>${att ? 'AT&amp;T Mail' : 'Yahoo Mail'} · ${esc(user)}</p><label>Mailbox label<input name="label" required placeholder="Personal" maxlength="60"></label><label>Folder<input name="folder" value="INBOX" required></label>
 ${preview ? `<p>In live setup, you’ll need ${att ? 'an AT&amp;T secure mail key' : 'a Yahoo app password'}. This demo skips credentials.</p>` : `<p><a href="${att ? 'https://www.att.com/support/article/email-support/KM1240308/' : 'https://login.yahoo.com/account/security'}" target="_blank" rel="noreferrer">Create a dedicated ${att ? 'secure mail key' : 'app password'} ↗</a></p><label>${att ? 'AT&amp;T secure mail key' : 'Yahoo app password'}<input name="password" type="password" autocomplete="new-password" required></label><div class="sub">Never use your primary password. This credential may grant more access than the assistant tools.</div>`}`,
    'Choose filters',
    (f) => {
      if (!f.label.trim() || !f.folder.trim())
        throw Error('Enter a label and folder.');
      rules(
        { ...f, user, id: crypto.randomUUID(), provider, privacy: defaults() },
        true,
      );
    },
    btn('Edit address', 'add', 'link'),
  );
  panel.querySelector('[data-act="add"]').onclick = (event) => {
    event.stopPropagation();
    wizard(user);
  };
}
function modeLabel(value) {
  return value === true ? 'Block' : value === 'redact' ? 'Redact' : 'Off';
}
function filterMode(name, title, value) {
  return `<label class="perm">${title}<select name="${name}">${['Off', 'Redact', 'Block'].map((label) => `<option value="${label.toLowerCase()}" ${label === modeLabel(value) ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
}
function saveMode(value) {
  if (!['redact', 'block', 'off'].includes(value))
    throw Error('Choose a privacy mode.');
  return value === 'redact' ? value : value === 'block';
}
function rules(b, fresh = false) {
  const p = b.privacy;
  modal(
    fresh ? '3 / 3 · Optional filters' : 'Privacy filters',
    `<p>${boxName(b)} · ${esc(b.folder)}</p>
 <p>Off shares the original text. Redact masks likely sensitive values. Block hides matching messages.</p>
 ${filterMode('codes', 'Sign-in codes', p.hideCodes)}
 ${filterMode('fin', 'Financial details', p.hideFinancial)}
 <p class="sub">Redact is experimental. It can miss secrets or mask ordinary numbers. For all mail, it hides links, images, thread headers and original files. Extracted attachment text is still available.</p>
 <label>Trusted image hosts (INBOX only)<textarea name="imageHosts" rows="2" placeholder="images.example.org">${esc((p.imageHosts || []).join(', '))}</textarea></label>
 <p class="sub">Leave empty to block external images. An assistant can request a picture from an exact host you list here. Loading it may notify the sender. Separate hosts with commas.</p>
 <label>Blocked senders or domains<textarea name="blocked" rows="3" placeholder="alerts@example.com, @bank.example">${esc(p.blockedSenders.join(', '))}</textarea></label>
 <p class="sub">Separate exact addresses or @domains with commas. Subdomains need their own entry. Search checks headers. Reads also check text. English filters can miss matches.</p>`,
    fresh ? 'Save mailbox' : 'Save filters',
    async (f) => {
      const blockedSenders = [
        ...new Set(
          f.blocked
            .split(/[,\n]/)
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
        ),
      ];
      if (blockedSenders.some((x) => !/^([^@\s]*)@[^@\s]+$/.test(x)))
        throw Error('Use an address or @domain for each entry.');
      const updated = {
        ...b,
        privacy: {
          imageHosts: [
            ...new Set(
              f.imageHosts
                .split(/[,\n]/)
                .map((h) => h.trim().toLowerCase())
                .filter(Boolean),
            ),
          ],
          blockedSenders,
          hideCodes: saveMode(f.codes),
          hideFinancial: saveMode(f.fin),
        },
      };
      const boxes = fresh
        ? [...state.mailboxes, updated]
        : state.mailboxes.map((m) => (m.id === b.id ? updated : m));
      await save(
        { ...state, mailboxes: boxes },
        fresh
          ? 'Mailbox saved. Grant access when ready.'
          : 'Privacy filters saved.',
      );
    },
  );
}

const labels = {
  search: 'Search',
  read: 'Read messages',
  mark: 'Mark read or unread',
  archive: 'Archive',
  move: 'Move to folder',
  draft: 'Save drafts',
  send: 'Send email',
  reply: 'Reply',
  trash: 'Move to Trash',
};
const standard = {
  search: 'allow',
  read: 'allow',
  mark: 'allow',
  archive: 'allow',
  move: 'allow',
  draft: 'allow',
  send: 'allow',
  reply: 'allow',
  trash: 'allow',
};
const choices = { off: 'Off', allow: 'Enabled' };
function policy(c) {
  if (!c) return standard;
  return c.modes ?? { search: 'allow', read: c.read ? 'allow' : 'off' };
}
function summary(c) {
  const modes = policy(c);
  const enabled = Object.keys(labels).filter(
    (a) => modes[a] && modes[a] !== 'off',
  );
  if (!enabled.length) return 'Disabled';
  if (enabled.length === 1 && enabled.includes('search')) return 'Search only';
  if (enabled.every((a) => ['search', 'read'].includes(a))) return 'Read-only';
  return enabled.length + ' actions';
}
function controls(c) {
  const modes = policy(c);
  return `<h3>Action permissions</h3><p class="sub">Your assistant controls confirmation. Enabled actions can run immediately, including send, reply and Trash. Turn an action off to block it.</p>
 <div class="presets">${btn('Defaults', 'preset:standard')}${btn('Read only', 'preset:readonly')}</div>
 ${Object.entries(labels)
   .map(
     ([a, label]) =>
       `<label class="perm">${label}<select name="${a}">${Object.entries(
         choices,
       )
         .map(
           ([key, title]) =>
             `<option value="${key}" ${key === (modes[a] || 'off') ? 'selected' : ''}>${title}</option>`,
         )
         .join('')}</select></label>`,
   )
   .join('')}
 <p class="sub">Trash is temporary. Yahoo deletes trashed mail after 7 days. AT&amp;T recovery is not guaranteed.</p>`;
}
function grant(i, c) {
  const oauth = state.authMode === 'oauth';
  modal(
    c ? 'Edit assistant access' : 'Grant assistant access',
    `<p>${oauth ? 'Use the registered OAuth client ID.' : 'Each new grant gets its own key.'}</p>
 <label>Assistant name<input name="name" title="Letters, numbers, hyphens and underscores only" maxlength="40" pattern="[a-zA-Z0-9_\\-]+" required value="${esc(c?.name)}" placeholder="Claude-personal"></label>
 ${oauth && !c ? '<label>OAuth client ID<input name="id" required></label>' : ''}
 <label>Mailbox<select name="box" ${c ? 'disabled' : ''}>${state.mailboxes.map((m, j) => `<option value="${esc(m.id)}" ${(c ? c.mailboxId === m.id : i === j) ? 'selected' : ''}>${boxName(m)} · ${esc(m.folder)}</option>`).join('')}</select></label>
 ${controls(c)}
 <label>Grant duration<select name="days">${c ? '<option value="">Keep existing expiry</option>' : ''}<option value="1">1 day</option><option value="7">7 days</option><option value="30" ${c ? '' : 'selected'}>30 days</option><option value="90">90 days</option></select></label>`,
    c ? 'Save changes' : 'Create grant',
    async (f) => {
      if (state.clients.some((x) => x.name === f.name && x.id !== c?.id))
        throw Error('Choose a unique assistant name.');
      const next = {
        id: c?.id || f.id || crypto.randomUUID(),
        name: f.name,
        mailboxId: c?.mailboxId || f.box,
        read: f.read !== 'off',
        modes: Object.fromEntries(
          Object.keys(labels).map((action) => [action, f[action]]),
        ),
        expires: f.days ? expires(Number(f.days)) : c.expires,
      };
      if (!c && !oauth && !preview)
        next.token = Array.from(
          crypto.getRandomValues(new Uint8Array(32)),
          (n) => n.toString(16).padStart(2, '0'),
        ).join('');
      const clients = c
        ? state.clients.map((x) => (x.id === c.id ? next : x))
        : [...state.clients, next];
      tab = 1;
      await save({ ...state, clients }, next.token ? '' : 'Access saved.');
      if (next.token)
        modal(
          'Save your assistant key',
          `<p>Shown once. Store it in the assistant’s secure bearer-token settings. Never paste it into chat.</p><div class="note"><code>${next.token}</code></div><p>Endpoint</p><code>${esc(endpoint)}</code>`,
          'Done',
          () => panel.close(),
        );
    },
  );
}
function manage(b, i) {
  modal(
    'Manage mailbox',
    `<p>${esc(b.user)} · ${esc(b.folder)}</p><label>Label<input required name="label" value="${boxName(b)}"></label>${preview ? '' : '<label>Replace app credential<input autocomplete="new-password" type="password" name="password" placeholder="Leave blank to keep current key"></label>'}<p>To change the account or folder, remove this mailbox and create a new one with fresh grants.</p>`,
    'Save',
    (f) =>
      save(
        {
          ...state,
          mailboxes: state.mailboxes.map((m) => (m === b ? { ...m, ...f } : m)),
        },
        'Mailbox saved.',
      ),
    btn('Remove', 'remove:' + i, 'danger'),
  );
}
document.addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act || busy) return;
  const [kind, index] = act.split(':'),
    i = Number(index),
    b = state?.mailboxes?.[i],
    c = state?.clients?.[i];
  switch (kind) {
    case 'exit':
      if (location.hash === '#demo') history.replaceState(null, '', location.pathname);
      location.reload();
      break;
    case 'preview':
      demo();
      break;
    case 'close':
      panel.close();
      break;
    case 'tab':
      tab = i;
      render();
      break;
    case 'preset':
      for (const action of Object.keys(labels)) {
        const value =
          index === 'readonly'
            ? ['search', 'read'].includes(action)
              ? 'allow'
              : 'off'
            : index === 'standard'
              ? standard[action]
              : index;
        panel.querySelector('select[name="' + action + '"]').value = value;
      }
      break;
    case 'add':
      wizard();
      break;
    case 'rules':
      rules(b);
      break;
    case 'manage':
      manage(b, i);
      break;
    case 'grant':
      grant(i, c);
      break;
    case 'addgrant':
      grant(i);
      break;
    case 'copy':
      try {
        await navigator.clipboard.writeText(endpoint);
        toast('Endpoint copied.');
      } catch {
        toast('Select the endpoint and copy it manually.');
      }
      break;
    case 'revoke':
      modal(
        'Revoke access?',
        `<p>${esc(c.name)} will lose access on its next request. Previously retrieved mail may remain with the assistant.</p>`,
        'Revoke access',
        () =>
          save(
            { ...state, clients: state.clients.filter((x) => x !== c) },
            'Access revoked.',
          ),
      );
      break;
    case 'remove':
      modal(
        'Remove mailbox?',
        `<p>Delete ${boxName(b)} and its grants from this installation. Your emails stay at the provider. Revoke the app credential there separately.</p>`,
        'Remove mailbox',
        () =>
          save(
            {
              ...state,
              mailboxes: state.mailboxes.filter((x) => x !== b),
              clients: state.clients.filter((x) => x.mailboxId !== b.id),
            },
            'Mailbox removed.',
          ),
      );
      break;
  }
});
async function start() {
  if (location.hash === '#demo') {
    preview = true;
    state = { version: 0, authMode: 'keys', mailboxes: [], clients: [] };
    render();
    wizard();
    return;
  }
  try {
    const response = await fetch('/api/admin', {
      cache: 'no-store',
      redirect: 'error',
    });
    const info = await response.json();
    if (info.authMode === 'browser') {
      const { install } = await import('./install.js');
      return install(view, info);
    }
    if (response.ok && info.authMode === 'paired') {
      view.innerHTML =
        '<h1>Mailbox permissions</h1><section class="card empty"><h2>Manage confirmations in your assistant</h2><p>Open YahMail in ChatGPT app settings or Claude connector permissions. Enabled actions can run immediately, including send, reply and Trash.</p><p>For a confirmation every time, choose Always ask.</p></section>';
      return;
    }
  } catch {}
  login();
}
start();
