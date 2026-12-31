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
    let popup;
    try {
      if (button.dataset.login==='vercel') popup=beginLogin();
      const result = await fetch('/api/setup',{method:'POST',redirect:'error',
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
    } catch {
      popup?.close();
      for (const control of controls) control.disabled = false;
      form.querySelector('[role=alert]').textContent = 'Approval incomplete. Try again or restart Connect in your assistant.';
    }
  };
}
