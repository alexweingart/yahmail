// Send only a random challenge and, on first use, the public install key.
// The guide derives the nonce from the browser-reported opener origin.
export function beginLogin(onCancel) {
  const guide='https://yahmail.vercel.app';
  const popup=window.open(guide+'/signin.html','_blank','popup,width=540,height=700');
  if (!popup) throw Error('Allow pop-ups for this site and try again.');
  let ready=false, params, resolve, reject, done=false;
  const cancelled = new DOMException('Sign-in cancelled. Try again when ready.', 'AbortError');
  const checkClosed = () => {
    try { if (popup.closed) finish(undefined,cancelled); }
    catch { /* Some cross-origin windows restrict access until redirect. */ }
  };
  const monitor=setInterval(checkClosed,300);
  window.addEventListener('focus',checkClosed);
  const timeout=setTimeout(()=>finish(),240000);
  function finish(data,error) {
    if (done) return;
    done=true;
    clearInterval(monitor);
    window.removeEventListener('focus',checkClosed);
    clearTimeout(timeout);
    window.removeEventListener('message',receive);
    try { popup.close(); } catch {}
    if (data?.idToken) resolve({idToken:data.idToken,signature:data.signature});
    else {
      onCancel?.();
      reject?.(error ?? Error('Sign-in incomplete. Use the same Vercel account and try again.'));
    }
  }
  function start() {
    if (ready && params) popup.postMessage(params,guide);
  }
  function receive(e) {
    if (e.source!==popup || e.origin!==guide) return;
    if (e.data?.type==='ready') {ready=true;start();}
    if (e.data?.type==='complete' && params) finish(e.data);
  }
  window.addEventListener('message',receive);
  return {
    close:()=>finish(),
    login:(challenge,install,deployment)=>new Promise((yes,no)=>{
      if (done) return no(cancelled);
      resolve=yes;reject=no;params={challenge,install,deployment};start();
    }),
  };
}
