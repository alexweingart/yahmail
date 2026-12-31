export function bindChoices(form) {
  if (!form.dataset.choices) return;
  const ids = JSON.parse(form.dataset.choices);
  const {access,codes,financial,request} = form.elements;
  function update() {
    const write = access.value === 'write';
    request.value = ids[access.value + Number(codes.checked) + Number(financial.checked)] || '';
    for (const item of form.querySelectorAll('[data-actions]')) item.hidden = !write;
    const buttons = form.querySelectorAll('button');
    buttons[0].textContent = write ? 'Allow read and write' : 'Allow read-only access';
    for (const button of buttons) {
      button.disabled = !request.value;
      button.name = write ? 'allowChanges' : '';
      button.value = write ? 'yes' : '';
    }
  }
  form.addEventListener('change', update);
  window.addEventListener('pageshow', update);
  update();
}
