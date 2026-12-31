export function bindChoices(form) {
  if (!form.dataset.choices) return;
  // The initial OAuth page is public. Only a verified setup browser can
  // retrieve the address, and it is never part of an OAuth URL or scope.
  const vercel = form.querySelector('[data-login=vercel]');
  const hint = form.querySelector('[data-login-hint]');
  let checking = !!vercel;
  const account = document.getElementById('account');
  async function showAccount() {
    account.hidden = true;
    delete form.dataset.session;
    if (vercel) checking = true;
    try {
      const response = await fetch('/api/setup', {signal:AbortSignal.timeout(8000), method:'POST', redirect:'error',
        headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'displayEmail'})});
      if (!response.ok) return;
      const {email} = await response.json();
      if (typeof email !== 'string' || !email) return;
      account.textContent = email;
      account.hidden = false;
      if (vercel) form.dataset.session = 'active';
    } catch { /* Fall back to fresh sign-in. */ }
    finally {
      checking=false;
      if (vercel && hint) hint.hidden = !!form.dataset.session;
      update();
    }
  }
  window.addEventListener('pageshow', event => { if (event.persisted) showAccount(); });
  const ids = JSON.parse(form.dataset.choices);
  const {access,codes,financial,inbox,request} = form.elements;
  function update() {
    const write = access.value === 'write';
    const limited = !inbox || inbox.checked;
    const summary = form.querySelector('#folder-scope');
    if (summary) summary.textContent = form.dataset.client + (limited
      ? ' can access messages in your Inbox only.'
      : ' can access messages in all folders, including Sent, Drafts, Spam and Trash.');
    request.value = ids[(limited ? '' : 'all') + access.value + Number(codes.checked) + Number(financial.checked)] || '';
    for (const item of form.querySelectorAll('[data-actions]')) item.hidden = !write;
    const buttons = form.querySelectorAll('button');
    buttons[0].textContent = write ? 'Allow read and write' : 'Allow read-only access';
    for (const button of buttons) {
      button.disabled = checking || !request.value;
      button.name = write ? 'allowChanges' : '';
      button.value = write ? 'yes' : '';
    }
  }
  form.addEventListener('change', () => {
    const status = form.querySelector('#status');
    if (status) status.textContent = '';
    update();
  });
  window.addEventListener('pageshow', update);
  update();
  showAccount();
}
