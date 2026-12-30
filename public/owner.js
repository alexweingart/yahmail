'use strict';
const el = (id) => document.getElementById(id);
const encode = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
async function signingKey(id, value) {
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open('yahmail-owner', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('keys');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject();
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('keys', value ? 'readwrite' : 'readonly');
      const store = tx.objectStore('keys');
      const r = value ? store.add(value, id) : store.get(id);
      tx.oncomplete = () => resolve(r.result);
      tx.onabort = () => reject();
    });
  } finally {
    db.close();
  }
}
function status(text) {
  el('status').textContent = text;
}
if (el('setup')) {
  const att = document.body.dataset.mode === 'att';
  if (document.body.dataset.access !== 'write') {
    el('full').hidden = true;
    el('limited').checked = true;
  }
  el('credential').textContent = att
    ? 'AT&T secure mail key'
    : 'Yahoo app password';
  el('provider').textContent = att ? 'Open AT&T Settings ↗' : 'Open Yahoo Account Security ↗';
  el('provider').href = att
    ? 'https://www.att.com/acctmgmt/myprofile/overview?flow=settings'
    : 'https://login.yahoo.com/account/security';
  el('guide').textContent = att
    ? 'In AT&T Settings, check your address under Email account. Select Add a secure mail key, name it YahMail and choose Create. Copy the key and return here.'
    : 'Check the address in Yahoo Account Security. If redirected to AT&T, open the Yahoo link in a private window and sign in with your Yahoo address. Choose External connections → Create app password. Name it YahMail and copy the password. If Yahoo does not offer one, stop here.';
  const choices = new URLSearchParams(location.hash.slice(1));
  if (choices.get('access') === 'read') el('limited').checked = true;
  for (const id of ['codes', 'financial'])
    if (choices.get(id) === '1') el(id).checked = true;
  function review() {
    const visible = [];
    if (!el('codes').checked) visible.push('verification codes');
    if (!el('financial').checked) visible.push('financial messages');
    el('privacyNote').textContent = visible.length
      ? 'Your assistant may receive ' + visible.join(' and ') + '.'
      : 'Both filters are on. Some sensitive messages can still get through.';
    el('consent').checked = false;
  }
  review();
  document
    .querySelectorAll('fieldset')
    .forEach((field) => (field.onchange = review));
  el('help').onclick = () => {
    el('instructions').hidden = !el('instructions').hidden;
    el('help').setAttribute(
      'aria-expanded',
      String(!el('instructions').hidden),
    );
  };
  el('save').disabled = false;
  el('save').onclick = async () => {
    const input = el('password');
    const password = input.value.replace(/ /g, '');
    if (!/^[A-Za-z0-9]{16}$/.test(password))
      return status(
        'Check that you copied the complete 16-character mail key.',
      );
    if (!el('consent').checked)
      return status(
        'Review your provider’s rules and confirm the access you chose.',
      );
    const privacy = {
      codes: el('codes').checked,
      financial: el('financial').checked,
    };
    const access = document.querySelector('[name=scope]:checked').value;
    input.value = '';
    el('save').disabled = true;
    document
      .querySelectorAll('fieldset')
      .forEach((field) => (field.disabled = true));
    status('Checking your Inbox securely…');
    try {
      if (!window.PublicKeyCredential?.parseCreationOptionsFromJSON)
        return status('Use a current Chrome, Safari, Edge or Firefox browser with passkeys enabled.');
      const options = await fetch('/api/setup',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'passkey'})});
      if (!options.ok) return status('Reopen the private setup file and try again.');
      status('Create a passkey to approve your assistants.');
      const registration = await navigator.credentials.create({
        publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(await options.json()),
      });
      status('Checking your Inbox securely…');
      const response = await fetch('/api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password,
          registration:registration.toJSON(),
          access,
          privacy,
          consent: true,
        }),
        redirect: 'error',
      });
      if (response.status !== 201) {
        return status(
          {
            403: 'Open the private setup file again. The session may have expired.',
            409: 'Already connected. Continue in your assistant.',
            422: 'Could not open the Inbox. Check the dedicated key and account, then retry in 30 seconds.',
            429: 'Wait 30 seconds before trying again.',
          }[response.status] ||
            'Could not save the connection. Check private storage and host settings.',
        );
      }
      el('setup').hidden = true;
      el('ready').hidden = false;
      el('verified').textContent =
        access === 'write'
          ? 'Read and write enabled.'
          : 'Read-only access enabled.';
      el('endpoint').textContent = location.origin + '/mcp';
      el('copy').onclick = async () => {
        try {
          await navigator.clipboard.writeText(el('endpoint').textContent);
          el('copy').textContent = 'Copied';
        } catch {
          status('Select and copy the server address above.');
        }
      };
      status('');
      window.scrollTo(0, 0);
    } catch {
      status(
        'Check your connection and use a current browser with site storage enabled. Avoid private browsing.',
      );
    } finally {
      el('save').disabled = false;
      document
        .querySelectorAll('fieldset')
        .forEach((field) => (field.disabled = false));
    }
  };
} else {
  for (const form of document.querySelectorAll('form[data-id]')) {
    const button = form.querySelector('button');
    button.disabled = false;
    form.onsubmit = async (event) => {
      event.preventDefault();
      document.querySelectorAll('button').forEach((b) => (b.disabled = true));
      try {
        const { id, name, key } = form.dataset;
        let signature;
        if (form.dataset.passkey) {
          const assertion = await navigator.credentials.get({
            publicKey:PublicKeyCredential.parseRequestOptionsFromJSON({
              challenge:id,rpId:location.hostname,userVerification:'required',
              allowCredentials:[{type:'public-key',id:form.dataset.passkey}],
            }),
          });
          signature = assertion.toJSON();
        } else {
        const privateKey = await signingKey(key);
        if (!privateKey)
          return status(
            'Use the browser profile where you set up YahMail. If you cleared its data, ask your host owner to restart setup.',
          );
        const message = new TextEncoder().encode(
          [location.origin, name, id].join('\n'),
        );
        signature = encode(
          await crypto.subtle.sign('Ed25519', privateKey, message),
        );
        }
        const response = await fetch('/api/oauth/approve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, name, signature }),
          redirect: 'error',
        });
        if (!response.ok) throw Error();
        form.submit();
      } catch {
        status('Approval failed. Restart the connection from your assistant.');
      }
    };
  }
}
