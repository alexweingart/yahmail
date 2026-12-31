import {shareMailbox} from './sharing.js';
import {beginLogin} from './vercel-login.js';
import { startRegistration, startAuthentication } from './webauthn.js';
import { detectProvider } from './provider.js';

export function install(view, info) {
  let viaVercel=false;
  let saved, adding=false;
  let signedIn = false, owner = '', email = '', timer;
  let steps = [1, 2, 3];
  const channel = info.passkey && window.BroadcastChannel ? new BroadcastChannel('yahmail.setup') : null;
  if (channel) channel.onmessage = e => {
    if (signedIn && e.data === 'logout') location.reload();
  };
  window.addEventListener('pageshow', e => {
    if (signedIn && e.persisted) location.reload();
  });
  const shell = (stage, title, content) => {
    const step = steps.indexOf(stage) + 1;
    view.innerHTML = `<section class="card setup">
      ${step ? `<div class="setup-track" aria-label="Step ${step} of ${steps.length}">${steps.map(n => `<span class="${n <= stage ? 'on':''}"></span>`).join('')}</div>
      <small>PRIVATE SETUP &nbsp; / &nbsp; ${step} OF ${steps.length}</small>` : ''}
      <h1>${title}</h1>${content}
      ${adding?'<button class="link" id="cancel-add">Cancel</button>':''}
      <p class="error" role="alert"></p>
      ${signedIn ? '<div class="signout"><span>Signed in on this browser</span><button type="button" class="link" id="signout">Sign out</button></div>' : ''}
    </section>`;
    if (adding) view.querySelector('#cancel-add').onclick=()=>home(saved);
    if (signedIn) view.querySelector('#signout').onclick = async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await send({action:'logout'});
        channel?.postMessage('logout');
        location.reload();
      } catch {
        button.disabled = false;
        error('Could not sign out. Check your connection and try again.');
      }
    };
    view.querySelector('input')?.focus();
  };
  const error = message => { view.querySelector('.error').textContent = message; };
  if (info.home || info.invalid) {
    shell(1, 'Open your production project', info.home
      ? '<p>Open the production domain listed in your Vercel dashboard to finish setup.</p><a id="home">Open production</a>'
      : '<p>Open the production domain in Vercel. For a new project, start from the YahMail guide and leave the installation settings unchanged. Keep this project separate from legacy installations.</p>');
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
  async function passkey() {
    view.innerHTML='<p role="status">Checking your project…</p><p class="error" role="alert"></p>';
    const returning=location.hash.startsWith('#resume=');
    const signature=returning ? location.hash.slice(8) : '';
    if (returning) history.replaceState(null,'',location.pathname);

    let begin;
    try { begin = await send({action:'begin'}); }
    catch (e) { return error(e.message); }
    const {optionsJSON,token,install} = begin;
    const proceed = state => {
      viaVercel = state.vercel;
      signedIn = true;
      timer = setTimeout(() => location.reload(),state.remaining);
      if (state.ready) {
        steps = [];
        return home(state);
      }
      address();
    };
    if (begin.remaining) {
      steps = [2, 3];
      return proceed(begin);
    }
    if (!install) steps = [2, 3];
    if (begin.vercel) {
      viaVercel=true;
      if (install && /^yahmail-[a-f0-9]{8}\.vercel\.app$/.test(location.hostname)) {
        const pending='yahmail.resume.'+install;
        try {
          const saved=sessionStorage.getItem(pending);
          sessionStorage.removeItem(pending);
          if (returning && saved && /^\d{13}\.[\w-]{86}$/.test(signature)) {
            const state = await send({action:'resume',signature,verifier:saved});
            steps = [2, 3];
            return proceed(state);
          }
          if (!returning && !saved) {
            const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)))
              .replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
            const verifier=encode(crypto.getRandomValues(new Uint8Array(32)));
            const challenge=encode(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
            sessionStorage.setItem(pending,verifier);
            const link=document.createElement('a');
            link.referrerPolicy='origin';
            link.href='https://yahmail.vercel.app/resume.html#'+install+'.'+challenge;
            window.addEventListener('pageshow',event=>{
              if (event.persisted) location.reload();
            },{once:true});
            link.click();
            return;
          }
        } catch { /* Storage unavailable or proof rejected. Require explicit login below. */ }
      }
      shell(1, install?'Confirm your installation':'Unlock YahMail',`
        <p>${install?'Check this production domain in Vercel. Use the same browser and account that started setup.':'Sign in with the Vercel account linked to this installation.'}</p>
        <form><button class="primary" type="submit">Sign in with Vercel</button></form>
        ${!install && optionsJSON?'<button id="fallback">Use backup passkey</button>':''}
        <p class="sub">Allow the sign-in pop-up. You’ll stay signed in on this browser for 24 hours.</p>`);
      submit(async()=>{
        const challenge=begin.challenge ?? optionsJSON.challenge;
        const proof=await beginLogin().login(challenge,install,begin.deployment);
        const state=await send({action:install?'enroll':'unlock',token,challenge,...proof});
        proceed(state);
      });
      const fallback=view.querySelector('#fallback');
      if (fallback) fallback.onclick=async()=>{
        try { proceed(await send({action:'unlock',token,response:await startAuthentication({optionsJSON})})); }
        catch {error('Could not verify the backup passkey. Reload to try again.');}
      };
      return;
    }
    if (!window.PublicKeyCredential) return error('Open this site in a browser that supports passkeys.');
    if (!install) {
      shell(1,'Unlock YahMail',`<p>Use the passkey saved for this project.</p>
        <form><button class="primary" type="submit">Use passkey</button></form>`);
      return submit(async () => {
        const response = await startAuthentication({optionsJSON});
        proceed(await send({action:'unlock',response,token}));
      });
    }
    shell(1,'Verify this installation',`<p>Check that this address matches the production domain in your Vercel dashboard.</p>
      <p>We’ll briefly open the YahMail guide to verify that this browser started the installation.</p>
      <form><button class="primary" type="submit">Verify browser</button></form>
      <p class="sub">Use the same browser profile you used to click Deploy. Allow pop-ups for this site.</p>`);
    submit(async () => {
      const challenge = optionsJSON.challenge;
      const signature = await verifyBrowser(install,challenge);
      shell(1,'Create your passkey',`<p>Use Touch ID, Windows Hello or your password manager. You’ll use this passkey to approve each assistant.</p>
        <p class="sub">Save it somewhere you can recover. Losing it means setting up a new project.</p>
        <form><button class="primary" type="submit">Create passkey</button></form>`);
      submit(async () => {
        const response = await startRegistration({optionsJSON});
        proceed(await send({action:'enroll',response,signature,challenge}));
      });
    });
  }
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
      if (state.ready) return home(state);
      timer = setTimeout(() => location.reload(), 600000);
      address();
    });
  }
  function address() {
    shell(2,adding?'Add a mailbox':'Which inbox do you use?',`
      <p>We’ll identify Yahoo or AT&amp;T on this device.</p>
      <form><label>Email address<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
      <button class="primary" type="submit">Continue</button></form>`);
    view.querySelector('input').value = email;
    submit(f => {
      email = f.email.trim();
      if (adding && saved.accounts.some(a=>a.email.toLowerCase()===email.toLowerCase()))
        return error('This mailbox is already on your list.');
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
    const url = att ? 'https://www.att.com/acctmgmt/myprofile/overview?flow=settings' : 'https://login.yahoo.com/account/security';
    shell(2,'Connect your inbox',`
      <p><strong id="email"></strong> <button id="edit" class="link">Edit</button></p>
      <form>
      <label>${label}<input type="password" required name="key" autocomplete="off" maxlength="128" placeholder="Type or paste the dedicated key"></label>
      <details open><summary>Help me get a key</summary>
      <p><a id="provider-settings" href="${url}" target="_blank" rel="noopener noreferrer">${att?'Open AT&amp;T Settings':'Open Yahoo Account Security'} ↗</a></p>
      ${att?'<p>If you sign in and don’t see <strong>Email account</strong>, return here and open the link again.</p><p>Under <strong>Email account</strong>, check your address and select <strong>Add a secure mail key</strong>. Name it YahMail and select Create.':'<p>Check your Yahoo address and select <strong>External connections → Create app password</strong>. Name it YahMail. If AT&amp;T opens, use a private window for the Yahoo link and sign in with your Yahoo address. If the option is missing, stop here.'} Copy the key and return here.</p></details>
      <button class="primary" type="submit">Connect inbox</button></form>`);
    view.querySelector('#email').textContent = email;
    view.querySelector('#edit').onclick = address;
    if (att) {
      const settings=view.querySelector('#provider-settings');
      settings.addEventListener('click',()=>{ settings.textContent='Reopen AT&T Settings ↗'; });
    }
    submit(async f => {
      view.querySelector('#edit').disabled = true;
      const cancel = view.querySelector('#cancel-add');
      if (cancel) cancel.disabled=true;
      try {
        const state = await send({action:adding?'add':'connect',email,key:f.key,yahoo:!att,permissions:'per-connection'});
        if (adding) {
          adding=false;
          saved=state;
          const account=state.accounts?.find(a=>a.email.toLowerCase()===email.toLowerCase());
          email='';
          if (account) return sharing(account,true);
          return home(state);
        }
        saved = {...state,accounts:state.accounts ?? [{email:state.email}]};
        ready(state.email,state.access);
      } finally { if (cancel) cancel.disabled=false; const edit = view.querySelector('#edit'); if (edit) edit.disabled = false; }
    });
  }
  function sharing(account,added=false) {
    return shareMailbox({view,shell,send,account,added,startAuthentication,
      back:changed=>home(saved,changed)});
  }
  function home(state,changed=false) {
    owner = email = '';
    adding=false;
    saved={...state,accounts:state.accounts ?? [{email:state.email}]};
    if (!signedIn) clearTimeout(timer);
    steps = [];
    const expandable = signedIn && state.access==='per-connection';
    shell(0,'Your mailboxes',`
      ${changed?'<p class="notice" role="status">Assistant access updated.</p>':''}
      <div class="mailbox-list"></div>
      ${expandable?'<button id="add-mailbox" class="link">＋ Add another mailbox</button>':''}
      <div class="connections"><h2>Assistants</h2>
      <p class="sub">${saved.accounts.length>1
        ?'Use Assistant access to share an added mailbox with an existing ChatGPT or Claude connection.'
        :'Connect ChatGPT, Claude or another MCP client. Manage existing connections in your assistant’s settings.'}</p>
      <button class="primary" id="assist">Connect an assistant</button></div>`);
    const list = view.querySelector('.mailbox-list');
    for (const account of saved.accounts) {
      const address=account.email;
      const row=document.createElement('div');
      row.className='mailbox';
      row.innerHTML=`<span class="mail-icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m3 6 9 7 9-7"/></svg></span>
        <div><strong></strong><div class="sub">${detectProvider(address)==='att'?'AT&amp;T Mail':'Yahoo Mail'}</div></div>`;
      row.querySelector('strong').textContent=address;
      if (expandable && account.id && account.id!=='primary') {
        const manage=document.createElement('button');
        manage.className='link manage-access';
        manage.textContent='Assistant access';
        manage.onclick=()=>sharing(account);
        row.lastElementChild.append(manage);
      }
      list.append(row);
    }
    if (expandable) view.querySelector('#add-mailbox').onclick=()=>{adding=true;address();};
    view.querySelector('#assist').onclick=()=>ready(saved.email,saved.access);
  }
  function ready(user,access) {
    const method = viaVercel ? 'Vercel account' : info.passkey ? 'passkey' : 'owner key';
    owner = '';
    if (!signedIn) clearTimeout(timer);
    shell(3,'Connect an assistant',`
      <p><strong id="email"></strong></p>
      <p class="sub">${saved.accounts.length>1?'Use this URL for a new connection. For existing connections, open Assistant access under Your mailboxes.':access==='per-connection'?'Choose access and privacy filters when you approve each assistant.':access==='write'?'Read and write':'Read only'}</p>
      <div class="row"><code id="url"></code><button id="copy">Copy URL</button></div>
      <div class="client-actions">
        <button class="primary" data-open="chatgpt" aria-controls="chatgpt-steps">Copy URL &amp; open ChatGPT ↗</button>
        <a class="primary" data-open="claude" aria-controls="claude-steps" target="_blank" rel="noopener noreferrer">Add to Claude ↗</a>
      </div>
      <div role="status" id="copy-status"></div>
      <div class="assistants">
        <details name="assistant" id="chatgpt-steps" open><summary>ChatGPT</summary>
          <ol>
            <li>In <a href="https://chatgpt.com/plugins" target="_blank" rel="noopener noreferrer">Plugins</a>, choose <strong>Add → Add custom MCP server</strong>.</li>
            <li>Name it <strong>YahMail</strong>, paste the server URL and keep <strong>OAuth</strong> selected.</li>
            <li>Review the notice, choose <strong>Create as a plugin</strong>.</li>
            <li>Open <strong>YahMail → Connect → Continue to YahMail</strong>. Review and approve on your private site.</li>
          </ol>
          <p class="sub">If YahMail doesn’t appear after you connect, try a new ChatGPT chat and select YahMail.</p>
        </details>
        <details name="assistant" id="claude-steps"><summary>Claude</summary>
          <ol>
            <li>Check the prefilled server URL in Claude and select <strong>Continue</strong>.</li>
            <li>Check the name <strong>YahMail</strong>. Choose <strong>OAuth</strong> and <strong>Automatic registration (DCR)</strong>, then select <strong>Add</strong>.</li>
            <li>If sign-in doesn’t open, select <strong>YahMail → Connect</strong>. Review and approve on your private site.</li>
          </ol>
          <p class="sub">If YahMail doesn’t appear in Claude Desktop after you connect, quit the app completely and reopen it.</p>
          <p class="sub">No form? Copy the URL above. In <a href="https://claude.ai/plugins/yours" target="_blank" rel="noopener noreferrer">Your plugins</a>, choose New → Add custom connector and paste it.</p>
        </details>
        <details name="assistant"><summary>Other MCP clients</summary>
          <textarea id="prompt" aria-label="Setup prompt" rows="1" readonly></textarea>
          <button class="primary" id="copy-prompt">Copy setup prompt</button>
        </details>
        <details id="connection-help"><summary>Having trouble connecting?</summary>
          <p class="sub">Check that the server URL matches the one above, including <code>/mcp</code>. Choose OAuth and leave the client ID and secret blank.</p>
          <p class="sub">Review permissions on your YahMail site. If prompted, confirm with your ${method}.</p>
          <p class="sub">Your assistant can renew access automatically. If access expires, reconnect from your assistant.</p>
          <p class="sub">Using another client? <a href="https://github.com/alexweingart/yahmail/blob/main/docs/clients.md" target="_blank" rel="noopener noreferrer">Check compatibility ↗</a></p>
        </details>
      </div>
      <button class="link" id="mailbox-home">Your mailboxes →</button>`);
    view.querySelector('#email').textContent = saved.accounts.length>1
      ? saved.accounts.length+' mailboxes · Choose which to share during approval' : user;
    const endpoint = location.origin + '/mcp';
    view.querySelector('#url').textContent = endpoint;
    const prompt = view.querySelector('#prompt');
    prompt.value = `Help me connect this client to my existing YahMail MCP server at ${endpoint} using Streamable HTTP, OAuth, dynamic client registration (DCR) and S256 PKCE. Check compatibility and the callback URL first. If you need the client name, ask me. Guide me through any steps you cannot perform. Let me review permissions and approve in my browser. Never request secrets or pairing lines in chat. Verify the connection by listing tools only, without accessing mail.`;
    const fitPrompt = () => {
      if (!prompt.clientWidth) return;
      prompt.style.height = 'auto';
      const border = prompt.offsetHeight - prompt.clientHeight;
      prompt.style.height = (prompt.scrollHeight + border) + 'px';
    };
    const promptPanel = prompt.closest('details');
    promptPanel.addEventListener('toggle', fitPrompt);
    const observer = new ResizeObserver(fitPrompt);
    observer.observe(promptPanel);
    view.querySelector('#mailbox-home').onclick = () => {
      observer.disconnect();
      home(saved);
    };
    const status = view.querySelector('#copy-status');
    async function copy(text, isPrompt=false) {
      try {
        await navigator.clipboard.writeText(text);
        status.textContent = isPrompt ? 'Setup prompt copied.' : 'Server URL copied.';
        return true;
      } catch {
        if (isPrompt) prompt.select();
        else window.getSelection()?.selectAllChildren(view.querySelector('#url'));
        status.textContent = isPrompt ? 'Copy the selected prompt manually.' : 'Copy the selected URL manually, then open the link in the instructions.';
        return false;
      }
    }
    view.querySelector('#copy').onclick = () => copy(endpoint);
    view.querySelector('#copy-prompt').onclick = () => copy(prompt.value,true);
    const claude = view.querySelector('[data-open="claude"]');
    const link = new URL('https://claude.ai/customize/connectors');
    link.search = new URLSearchParams({
      modal:'add-custom-connector', connectorName:'YahMail', connectorUrl:endpoint
    });
    claude.href = link.href;
    claude.onclick = () => {
      status.textContent = '';
      view.querySelector('#claude-steps').open = true;
    };
    view.querySelector('[data-open="chatgpt"]').onclick = async () => {
      const steps = view.querySelector('#chatgpt-steps');
      steps.open = true;
      if (await copy(endpoint)) steps.querySelector('a').click();
    };
  }
  if (info.passkey) return passkey();
  unlock();
}

function verifyBrowser(install,challenge) {
  const guide = 'https://yahmail.vercel.app';
  return new Promise((resolve,reject) => {
    const popup = window.open(guide+'/verify.html','_blank','popup,width=480,height=460');
    if (!popup) return reject(Error('Allow pop-ups for this project, then try again.'));
    const timeout = setTimeout(() => finish(),30000);
    function finish(signature) {
      clearTimeout(timeout);
      window.removeEventListener('message',receive);
      popup.close();
      if (signature) resolve(signature);
      else reject(Error('Open this site in the browser profile that started setup within the last 24 hours. If that browser data is gone, start a new deployment from the YahMail guide.'));
    }
    function receive(event) {
      if (event.origin !== guide || event.source !== popup) return;
      if (event.data?.type === 'ready') popup.postMessage({install,challenge},guide);
      if (event.data?.type === 'proof') finish(event.data.signature);
    }
    window.addEventListener('message',receive);
  });
}
