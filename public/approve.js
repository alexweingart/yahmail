import {bindChoices} from './choices.js';
import {beginLogin} from './vercel-login.js';
import { startAuthentication } from './webauthn.js';

for (const form of document.querySelectorAll('form')) {
  bindChoices(form);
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
      if (button.dataset.login==='vercel') popup=beginLogin(()=>controller.abort());
      const result = await fetch('/api/setup',{signal:controller.signal,method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'begin',request})});
      if (!result.ok) throw Error();
      const {optionsJSON,token,challenge} = await result.json();
      const proof = popup ? await popup.login(challenge) : {response:await startAuthentication({optionsJSON})};
      if (!form.reportValidity()) throw Error();
      form.elements.owner.value = JSON.stringify({token,...proof});
      // Native submission includes the selected button's consent value.
      button.disabled = false;
      form.onsubmit = null;
      form.requestSubmit(button);
    } catch (error) {
      popup?.close();
      for (const control of controls) control.disabled = false;
      if (alert) alert.textContent = error.name === 'AbortError'
        ? 'Sign-in cancelled. You can change your choices or try again.'
        : 'Approval incomplete. Try again or restart Connect in your assistant.';
    }
  };
}
