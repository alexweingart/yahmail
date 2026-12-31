import {bindMailboxes} from './mailboxes.js';
import {bindChoices} from './choices.js';
import {beginLogin} from './vercel-login.js';
import { startAuthentication } from './webauthn.js';

for (const form of document.querySelectorAll('form')) {
  if (form.hasAttribute('data-multi')) bindMailboxes(form,beginLogin,startAuthentication);
  else bindChoices(form);
  form.onsubmit = async event => {
    event.preventDefault();
    const button = event.submitter;
    if (!button || button.disabled) return;
    const controls = form.querySelectorAll('fieldset,button');
    for (const control of controls) control.disabled = true;
    const request = form.elements.request.value;
    const controller = new AbortController();
    const alert = form.querySelector('[role=alert]');
    if (alert) alert.textContent = '';
    let popup;
    try {
      const useSession = button.dataset.login==='vercel' && form.dataset.session==='active';
      if (button.dataset.login==='vercel' && !useSession) popup=beginLogin(()=>controller.abort());
      const result = await fetch('/api/setup',{signal:controller.signal,method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'begin',request,useSession})});
      if (useSession && result.status===401) {
        if (form.hasAttribute('data-multi')) return location.reload();
        delete form.dataset.session;
        form.querySelector('[data-login-hint]').hidden=false;
        document.getElementById('account').hidden=true;
        throw new DOMException('Session expired','InvalidStateError');
      }
      if (!result.ok) throw Error();
      const {optionsJSON,token,challenge,consent,deployment} = await result.json();
      if (useSession && !consent) throw Error();
      const proof = useSession ? {consent} : popup ? await popup.login(challenge,undefined,deployment)
        : {response:await startAuthentication({optionsJSON})};
      if (!form.reportValidity() || form.elements.request.value!==request) throw Error();
      form.elements.owner.value = JSON.stringify({token,...proof});
      // Native submission includes the selected button's consent value.
      button.disabled = false;
      form.onsubmit = null;
      form.requestSubmit(button);
    } catch (error) {
      popup?.close();
      for (const control of controls) control.disabled = false;
      if (alert) alert.textContent = error.name === 'InvalidStateError'
        ? 'Your session expired. Click Allow again to sign in with Vercel.'
        : error.name === 'AbortError'
        ? 'Sign-in cancelled. You can change your choices or try again.'
        : 'Approval incomplete. Try again or restart Connect in your assistant.';
    }
  };
}
