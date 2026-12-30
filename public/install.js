import { detectProvider } from './provider.js';

export function install(view, info) {
  let owner = '', email = '', timer;
  const shell = (step, title, content) => {
    view.innerHTML = `<section class="card setup">
      <div class="setup-track" aria-label="Step ${step} of 3">${[1,2,3].map(n => `<span class="${n <= step ? 'on':''}"></span>`).join('')}</div>
      <small>PRIVATE SETUP &nbsp; / &nbsp; ${step} OF 3</small>
      <h1>${title}</h1>${content}
      <p class="error" role="alert"></p>
    </section>`;
    view.querySelector('input')?.focus();
  };
  const error = message => { view.querySelector('.error').textContent = message; };
  if (info.home || info.invalid) {
    shell(1, 'Open your production project', info.home
      ? '<p>Open the production domain listed in your Vercel dashboard to finish setup.</p><a id="home">Open production</a>'
      : '<p>Check Production in Vercel. Set YAHMAIL_OWNER_KEY to a new random password of 32–128 printable characters without spaces, then redeploy. Keep this project separate from legacy installations.</p>');
    if (info.home) view.querySelector('#home').href = info.home;
    return;
  }
  const send = async (data) => {
    const response = await fetch('/api/setup', {method:'POST', redirect:'error',
      headers:{'Content-Type':'application/json'}, cache:'no-store',
      body:JSON.stringify({...data,owner})});
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Check your Vercel project settings.');
    return result;
  };
  const submit = fn => {
    const form = view.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('button[type=submit]');
      if (button.disabled) return;
      const text = button.textContent;
      button.disabled = true;
      button.textContent = 'Checking…';
      error('');
      try { await fn(Object.fromEntries(new FormData(form))); }
      catch (e) { error(e.message || 'Reopen this page to check setup.'); }
      finally { button.disabled = false; button.textContent = text; }
    };
  };
  function unlock() {
    owner = '';
    clearTimeout(timer);
    shell(1,'Unlock your YahMail project',`
      <p>This installation belongs to one mailbox. Check that the domain matches your Vercel project.</p>
      <form><label>Owner key<input name="owner" type="password" required autocomplete="current-password" maxlength="128"></label>
      <p class="sub">Use the random key saved as YAHMAIL_OWNER_KEY in Vercel. Keep it separate from your email password.</p>
      <button class="primary" type="submit">Continue</button></form>
      <details><summary>Where do I find my key?</summary><p>Check your password manager. Replacing this key in Vercel and redeploying starts a new installation and invalidates earlier connections.</p></details>`);
    submit(async f => {
      owner = f.owner;
      const state = await send({action:'check'});
      if (state.ready) return ready(state.email);
      timer = setTimeout(() => location.reload(), 600000);
      address();
    });
  }
  function address() {
    shell(2,'Which inbox do you use?',`
      <p>We’ll identify Yahoo or AT&amp;T on this device.</p>
      <form><label>Email address<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
      <button class="primary" type="submit">Continue</button></form>`);
    view.querySelector('input').value = email;
    submit(f => {
      email = f.email.trim();
      const provider = detectProvider(email);
      if (provider) return credential(provider);
      shell(2,'Is this a Yahoo address?',`<p>We couldn’t identify that domain. Continue only for a Yahoo mailbox. AT&amp;T setup currently supports @att.net only.</p>
        <button class="primary" id="yahoo">Yes, use Yahoo Mail</button> <button id="edit">Edit address</button>`);
      view.querySelector('#yahoo').onclick = () => credential('yahoo');
      view.querySelector('#edit').onclick = address;
    });
  }
  function credential(provider) {
    const att = provider === 'att';
    const label = att ? 'AT&amp;T secure mail key' : 'Yahoo app password';
    const url = att ? 'https://www.att.com/support/article/email-support/KM1240308/' : 'https://login.yahoo.com/account/security';
    shell(2,'Verify your inbox',`
      <p><strong id="email"></strong> <button id="edit" class="link">Edit</button></p>
      <a href="${url}" target="_blank" rel="noreferrer">Get a dedicated ${label} ↗</a>
      <form><label>${label}<input type="password" required name="key" autocomplete="off" maxlength="128"></label>
      <p class="sub">Never use your regular password. This credential can access more than the assistant. Your project will check INBOX and store the credential encrypted in your private Blob store.</p>
      <p class="sub">Assistant access is read-only. Sign-in code and financial filters are on. Selected mail can reach your assistant. <a href="https://github.com/alexweingart/yahmail/blob/browser-setup/docs/hosting.md#yahoo-developer-access" target="_blank" rel="noreferrer">Review provider restrictions</a> before connecting.</p>
      <button class="primary" type="submit">Verify and save</button></form>`);
    view.querySelector('#email').textContent = email;
    view.querySelector('#edit').onclick = address;
    submit(async f => {
      view.querySelector('#edit').disabled = true;
      try {
        const state = await send({action:'connect',email,key:f.key,yahoo:!att});
        ready(state.email);
      } finally { const edit = view.querySelector('#edit'); if (edit) edit.disabled = false; }
    });
  }
  function ready(user) {
    owner = '';
    clearTimeout(timer);
    shell(3,'Connect an assistant',`
      <p><strong id="email"></strong> · Read-only</p>
      <p>Your inbox is configured. Copy your private server address.</p>
      <div class="row"><code id="url"></code><button class="primary" id="copy">Copy URL</button></div>
      <details open><summary>ChatGPT</summary><ol><li>Open <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">Plugins ↗</a> → Add → Add custom MCP server.</li>
      <li>Name it YahMail. Paste the URL, choose OAuth and leave client credentials blank. Create the plugin, then choose Connect.</li>
      <li>Verify this domain on the approval page. Enter your owner key and approve read-only access.</li></ol></details>
      <details><summary>Claude</summary><ol><li>Open Claude → Customize → Connectors → Add custom connector.</li><li>Enter YahMail and paste the URL. Leave advanced client credentials blank. Select Connect and approve on this domain with your owner key.</li></ol></details>
      <p class="sub">Try “Find my most recent newsletter.” Access expires after 30 days. Reconnect using your saved owner key.</p>`);
    view.querySelector('#email').textContent = user;
    const endpoint = location.origin + '/mcp';
    view.querySelector('#url').textContent = endpoint;
    view.querySelector('#copy').onclick = async e => {
      try { await navigator.clipboard.writeText(endpoint); e.target.textContent = 'Copied'; }
      catch { error('Select the address above and copy it.'); }
    };
  }
  unlock();
}
