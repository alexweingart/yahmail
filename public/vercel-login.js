// Send only a random challenge and, on first use, the public install key.
// The guide derives the nonce from the browser-reported opener origin.
export function beginLogin() {
  const guide='https://yahmail.vercel.app';
  const popup=window.open(guide+'/signin.html','_blank','popup,width=540,height=700');
  if (!popup) throw Error('Allow pop-ups for this site and try again.');
  let ready=false, params, resolve, reject;
  const timeout=setTimeout(()=>finish(),240000);
  function finish(data) {
    clearTimeout(timeout);
    window.removeEventListener('message',receive);
    popup.close();
    if (data?.idToken) resolve({idToken:data.idToken,signature:data.signature});
    else reject?.(Error('Sign-in incomplete. Use the original browser for initial setup and the same Vercel account.'));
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
    login:(challenge,install)=>new Promise((yes,no)=>{
      resolve=yes;reject=no;params={challenge,install};start();
    }),
  };
}
