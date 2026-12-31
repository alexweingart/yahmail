import { choices } from './connection.js';
import { writeScopes } from './paired-actions.js';
import { clientTitles, clientNotice } from './clients.js';
import { permissionRows, sendPairingPage } from './pairing-page.js';

export function approvalPage(res, env, {name, scope, id}, redirect) {
  const ids = Object.fromEntries(Object.entries(choices(env,id,scope)).map(([key,c]) => [key,c.request]));
  const write = scope.split(' ').filter(s => writeScopes.includes(s));
  const read = scope.split(' ').filter(s => !writeScopes.includes(s));
  const guided = !!env.ownerPasskey;
  const title = clientTitles.get(name);
  const filter = (key,text,locked) => `<label><input type="checkbox" name="${key}" ${locked === 'block' ? 'checked disabled' : ''}>${text}</label>`;
  const method = env.vercelLogin ? 'your linked Vercel account' : guided || env.passkey ? 'your passkey' : 'your owner key';
  const multi = !!env.accounts;
  return sendPairingPage(res, `Connect ${title} to YahMail`, `
    ${clientNotice(name,redirect)}
    <div class="context" id="account" hidden></div>
    ${multi ? `<div id="identify" hidden>
      <p>Sign in to choose which mailboxes to share with ${title}.</p>
      <button type="button" id="identify-button">Sign in with ${method}</button>
      ${env.vercelLogin && env.hasPasskey ? '<button type="button" id="identify-passkey">Use backup passkey</button>' : ''}
      <p role="alert"></p></div>` : ''}
    <form ${multi?'data-multi hidden':''} data-client="${title}" method="post" action="/api/oauth/finish" data-choices='${JSON.stringify(ids)}'
      ${guided ? `data-passkey="${env.ownerPasskey.id}" data-name="${name}" data-id="${id}"` : ''}>
      <input type="hidden" name="request">
      ${multi ? `<input type="hidden" name="mailboxes">
      <p>Select the mailboxes ${title} can use. Each choice applies to all folders unless you limit it to Inbox.</p>
      <div id="mailbox-list"></div>` : `<fieldset class="access"><legend>Mail access</legend>
        ${write.length ? '<label><input type="radio" name="access" value="write" checked>Read and write</label>' : ''}
        <label><input type="radio" name="access" value="read" ${write.length ? '' : 'checked'}>Read only</label>
      </fieldset>`}
      <section aria-label="Permissions">${permissionRows(read.join(' '))}<div data-actions>${permissionRows(write.join(' '))}</div></section>
      ${multi ? '' : `<fieldset class="privacy"><legend>Privacy filters</legend>
        ${filter('inbox','Limit to Inbox',env.HIDE_NON_INBOX)}
        ${filter('codes','Hide verification codes',env.HIDE_CODES)}
        ${filter('financial','Hide financial messages',env.HIDE_FINANCIAL)}
      </fieldset>`}
      <p><span id="folder-scope"></span> Only approve a request you started. ${write.length ? '<strong data-actions>Actions can run immediately.</strong>' : ''}</p>
      ${guided ? '' : env.passkey ? '<input type="hidden" name="owner">' : '<label>YahMail owner key<input name="owner" type="password" autocomplete="current-password" maxlength="128" required></label>'}
      <p id="status" role="alert"></p>
      <button type="submit" data-login="${env.vercelLogin ? 'vercel' : 'passkey'}" disabled>Allow access</button>
      ${env.vercelLogin && env.hasPasskey ? '<button type="submit" data-login="passkey" disabled>Use backup passkey</button>' : ''}
      <footer><span data-login-hint>Confirm with ${method}. </span>Access renews automatically and expires after 30 days without a refresh.<br>Close this tab to cancel.</footer>
    </form>
    <script type="module" src="/${guided ? 'owner' : 'approve'}.js?v=7"></script>
    <noscript>Enable JavaScript to choose permissions.</noscript>`,200,redirect);
}
