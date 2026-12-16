import { trial } from './trial.js';
import { promptForTestKey } from './mac.js';

const user = process.argv[2];
if (!/^[^@\s]+@att\.net$/i.test(user ?? '') || process.argv.length !== 3) {
  console.error(
    'Provide only your @att.net address. Enter the secure mail key in the Mac dialog.',
  );
  process.exit(1);
}
let key;
try {
  key = promptForTestKey();
  const result = await trial(user, key.toString());
  console.log('YahMail Test folder check:', result);
} catch {
  console.error(
    'Private trial did not finish. Verify the dedicated key, account, and exact folder name. No fallback or automatic retry.',
  );
  process.exitCode = 1;
} finally {
  key?.fill(0);
}
