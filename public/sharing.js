// Reuse the existing OAuth connection. The server identifies the exact grant
// and checks its current scope, version, expiry and revocation on save.
export async function shareMailbox({view,shell,send,back,account,added,startAuthentication}) {
  const mailbox = account.id;
  shell(0,added?'Share your new mailbox':'Assistant access',`
    <p><strong id="shared-email"></strong></p>
    <p class="sub" id="summary" role="status">Checking connections…</p>
    <form id="sharing" hidden>
      <div id="connections"></div>
      <p class="sub" id="effects"></p>
      <button type="submit" class="primary" disabled>Save access</button>
    </form>
    <p class="sub">Missing an assistant? Ask it to use YahMail once, then <button class="link" id="reload-access">refresh this list</button>.</p>
    <button id="back-home">${added?'Skip for now':'Back to mailboxes'}</button>`);
  const form=view.querySelector('#sharing');
  const summary=view.querySelector('#summary');
  const status=view.querySelector('[role=alert]');
  const submit=form.querySelector('[type=submit]');
  const refresh=view.querySelector('#reload-access');
  const exit=view.querySelector('#back-home');
  view.querySelector('#shared-email').textContent=account.email;
  exit.onclick=()=>back(false);
  refresh.onclick=()=>shareMailbox({view,shell,send,back,account,added,startAuthentication});
  let result;
  try { result=await send({action:'sharing',mailbox}); }
  catch (e) { summary.textContent=e.message; return; }
  if (!form.isConnected) return;
  if (!result.connections.length) {
    summary.textContent='No active ChatGPT or Claude connections found. You can return to Assistant access later.';
    return;
  }
  summary.textContent=added?'Choose which assistants can use this address. Access starts off for each connection.':
    'Choose access for this address. Your other mailboxes stay unchanged.';
  const controls=[];
  for (const connection of result.connections) {
    const row=document.createElement('fieldset');
    const title=connection.name==='chatgpt'?'ChatGPT':'Claude';
    row.className='connection';
    row.innerHTML='<legend></legend><div class="sub"></div>';
    row.querySelector('legend').textContent=title;
    row.querySelector('.sub').textContent='Connected '+new Date(connection.since*1000).toLocaleString();
    form.querySelector('#connections').append(row);
    if (connection.original) {
      row.querySelector('.sub').append(' · Approved during setup. Change this access in '+title+'.');
      continue;
    }
    const select=document.createElement('select');
    select.setAttribute('aria-label',title+' access');
    select.add(new Option('No access',''));
    select.add(new Option('Read only','read'));
    if (connection.write) select.add(new Option('Read and write','write'));
    const key=connection.key;
    select.value=!key?'':key.includes('write')?'write':'read';
    const filters=document.createElement('div');
    row.append(select,filters);
    const checks=['Limit to Inbox','Hide verification codes','Hide financial messages'].map((text,i)=>{
      const label=document.createElement('label');
      const check=document.createElement('input');
      check.type='checkbox';
      check.checked=[result.inboxOnly || !!key && !key.startsWith('all'),key.at(-2)==='1',key.endsWith('1')][i];
      check.disabled=i===0 && result.inboxOnly;
      label.append(check,text);
      filters.append(label);
      return check;
    });
    controls.push(()=>{
      filters.hidden=!select.value;
      const [inbox,codes,financial]=checks;
      const value=select.value && (inbox.checked?'':'all')+select.value+Number(codes.checked)+Number(financial.checked);
      if (value!==key) return {id:connection.id,version:connection.version,key:value};
    });
  }
  form.hidden=!controls.length;
  const changes=()=>controls.map(read=>read()).filter(Boolean);
  function update() {
    const pending=changes();
    submit.disabled=!pending.length;
    const writing=pending.some(c=>c.key.includes('write'));
    submit.textContent=writing?'Allow selected access':'Save access';
    form.querySelector('#effects').textContent=writing
      ? 'Read and write allows searching, reading, organizing, moving to Trash, saving drafts, replying and sending immediately. All folders are included unless you limit access to Inbox.'
      : pending.some(c=>c.key) ? 'Read only allows searching and reading mail. All folders are included unless you limit access to Inbox.' : '';
  }
  form.onchange=update;
  update();
  form.onsubmit=async event=>{
    event.preventDefault();
    const payload={mailbox,changes:changes()};
    if (!payload.changes.length || submit.disabled) return;
    const lock=value=>{
      for (const el of [submit,exit,refresh,...form.querySelectorAll('fieldset')]) el.disabled=value;
    };
    lock(true);
    status.textContent='';
    try {
      if (result.passkey) {
        const {token,optionsJSON}=await send({...payload,action:'confirmShare'});
        payload.proof={token,response:await startAuthentication({optionsJSON})};
      }
      await send({...payload,action:'share'});
      back(true);
    } catch(e) {
      status.textContent=e.message || 'Could not save changes. Refresh the list to check access.';
      lock(false);
    }
  };
}
