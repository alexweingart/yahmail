import { startAuthentication } from './webauthn.js';

for (const form of document.querySelectorAll('form')) {
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    const request = form.elements.request.value;
    try {
      const result = await fetch('/api/setup',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'begin',request})});
      if (!result.ok) throw Error();
      const {optionsJSON,token} = await result.json();
      const response = await startAuthentication({optionsJSON});
      if (!form.reportValidity()) throw Error();
      form.elements.owner.value = JSON.stringify({token,response});
      form.submit();
    } catch {
      button.disabled = false;
      form.querySelector('[role=alert]').textContent = 'Passkey check incomplete. Try again or restart Connect in your assistant.';
    }
  };
}
