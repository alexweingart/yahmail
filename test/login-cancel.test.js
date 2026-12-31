import test from 'node:test';
import assert from 'node:assert/strict';
import {beginLogin} from '../public/vercel-login.js';

test('closing a popup releases pending login and ignores stale completions',async t=>{
  const popup={closed:false,close(){this.closed=true;}};
  const browser=Object.assign(new EventTarget(),{open:()=>popup});
  globalThis.window=browser;
  t.after(()=>{delete globalThis.window;});
  let cancelled=0;
  const login=beginLogin(()=>cancelled++);
  const result=login.login('fixture');
  popup.closed=true;
  browser.dispatchEvent(new Event('focus'));
  await assert.rejects(result,{name:'AbortError'});
  login.close();
  assert.equal(cancelled,1);
  const early=beginLogin();
  browser.dispatchEvent(new Event('focus'));
  await assert.rejects(early.login('fixture'),{name:'AbortError'});
});
