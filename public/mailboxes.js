// Mailbox addresses are fetched only after sign-in and rendered as plain text.
// Only opaque IDs and permission options go into the authorization form.
export async function bindMailboxes(form,beginLogin,startAuthentication) {
  const identify = document.getElementById('identify');
  const signIn = document.getElementById('identify-button');
  const fallback = document.getElementById('identify-passkey');
  const vercel = form.querySelector('[data-login=vercel]');
  const buttons = form.querySelectorAll('button');
  const options = JSON.parse(form.dataset.choices);
  const list = form.querySelector('#mailbox-list');
  const supportsWrite = Object.keys(options).some(key=>key.includes('write'));
  const field = form.elements.request;
  const send = async body => {
    const response = await fetch('/api/setup',{method:'POST',redirect:'error',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if (!response.ok) throw Error();
    return response.json();
  };
  let revision = 0;
  async function update() {
    const version = ++revision;
    for (const button of buttons) button.disabled = true;
    field.value = '';
    const selections = [];
    let write = false;
    for (const card of list.children) {
      const mode = card.querySelector('select').value;
      const filters = card.querySelector('.privacy');
      filters.hidden = !mode;
      if (!mode) continue;
      write ||= mode==='write';
      const [inbox,codes,financial] = filters.querySelectorAll('input');
      const key = (inbox.checked?'':'all')+mode+Number(codes.checked)+Number(financial.checked);
      if (!Object.hasOwn(options,key)) return;
      selections.push([card.dataset.id,key]);
    }
    for (const item of form.querySelectorAll('[data-actions]')) item.hidden = !write;
    buttons[0].textContent = write ? 'Allow selected access' : 'Allow read-only access';
    form.elements.mailboxes.value = JSON.stringify(selections);
    const status = form.querySelector('#status');
    status.textContent = '';
    if (!selections.length) {
      buttons[0].textContent = 'Select a mailbox to continue';
      return;
    }
    if (form.elements.mailboxes.value.length > 3200) {
      status.textContent = 'Too many mailboxes for one approval. Select fewer and try again.';
      return;
    }
    const proof = selections.map(([id,key])=>[id,options[key]]);
    const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(proof)));
    if (revision!==version) return;
    field.value = btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    for (const button of buttons) {
      button.name = write ? 'allowChanges' : '';
      button.value = write ? 'yes' : '';
      button.disabled = false;
    }
  }
  function show(accounts) {
    if (!accounts?.length) throw Error();
    list.replaceChildren();
    const keys = Object.keys(options);
    const forced = [!keys.some(k=>k.startsWith('all')), !keys.some(k=>k.at(-2)==='0'), !keys.some(k=>k.endsWith('0'))];
    for (const {id,email} of accounts) {
      const card = document.createElement('fieldset');
      card.className = 'mail-grant';
      card.dataset.id = id;
      card.innerHTML = `<strong></strong><select>
        <option value="">No access</option>
        <option value="read">Read only</option>
        ${supportsWrite?'<option value="write">Read and write</option>':''}
        </select><div class="privacy" hidden></div>`;
      card.querySelector('strong').textContent = email;
      const select = card.querySelector('select');
      select.setAttribute('aria-label','Access for '+email);
      if (id==='primary') select.value = supportsWrite ? 'write' : 'read';
      const filters = card.querySelector('.privacy');
      for (const [i,label] of ['Limit to Inbox','Hide verification codes','Hide financial messages'].entries()) {
        const row = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.disabled = input.checked = forced[i];
        row.append(input,label);
        filters.append(row);
      }
      list.append(card);
    }
    if (vercel) {
      form.dataset.session='active';
      form.querySelector('[data-login-hint]').hidden=true;
    }
    identify.hidden=true;
    form.hidden=false;
    update();
  }
  async function unlock(useVercel) {
    signIn.disabled=true;
    if (fallback) fallback.disabled=true;
    let popup;
    try {
      if (useVercel) popup=beginLogin();
      const {challenge,token,optionsJSON,deployment,remaining,accounts}=await send({action:'begin'});
      if (remaining) return show(accounts);
      const proof=popup ? await popup.login(challenge,undefined,deployment)
        : {response:await startAuthentication({optionsJSON})};
      show((await send({action:'unlock',token,challenge,...proof})).accounts);
    } catch {
      identify.querySelector('[role=alert]').textContent='Sign-in incomplete. Please try again.';
    } finally {
      popup?.close();
      signIn.disabled=false;
      if (fallback) fallback.disabled=false;
    }
  }
  signIn.onclick=()=>unlock(!!vercel);
  if (fallback) fallback.onclick=()=>unlock(false);
  form.addEventListener('change',update);
  window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
  try { show((await send({action:'displayEmail'})).accounts); }
  catch { identify.hidden=false; }
}
