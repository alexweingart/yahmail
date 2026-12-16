import { spawnSync } from 'node:child_process';
import {
  existsSync,
  readFileSync,
  writeFileSync,
  lstatSync,
  mkdirSync,
  unlinkSync,
  chmodSync,
} from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../.secrets/', import.meta.url));
function restricted(path, isDir = false) {
  const st = lstatSync(path);
  if (
    !(isDir ? st.isDirectory() : st.isFile()) ||
    st.uid !== process.getuid() ||
    (st.mode & 0o077) !== 0
  )
    throw Error('Expected a private, user-owned YahMail directory or file.');
}
function helper(mode, id, input) {
  if (process.platform !== 'darwin' || process.env.VERCEL)
    throw Error('Local macOS only.');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  restricted(dir, true);
  const binary = join(dir, 'yahmail-keychain');
  const source = fileURLToPath(new URL('./keychain.swift', import.meta.url));
  if (
    !existsSync(binary) ||
    lstatSync(binary).mtimeMs < lstatSync(source).mtimeMs
  ) {
    const build = spawnSync('/usr/bin/swiftc', [source, '-o', binary], {
      stdio: 'inherit',
    });
    if (build.status !== 0)
      throw Error(
        'Install Apple command line tools before using the dashboard.',
      );
    chmodSync(binary, 0o700);
  }
  restricted(binary);
  const proc = spawnSync(binary, [mode, id], {
    input,
    stdio: ['pipe', 'pipe', 'inherit'],
    maxBuffer: 1024,
    timeout: mode === 'test-input' ? 900000 : 120000,
  });
  if (proc.status !== 0) throw Error('YahMail helper did not complete.');
  return proc.stdout;
}
export function migrate() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  restricted(dir, true);
  const legacy = join(dir, 'admin.key'),
    identifier = join(dir, 'keychain-id');
  const old = existsSync(legacy);
  if (old) restricted(legacy);
  if (!existsSync(identifier)) {
    if (!old && existsSync(join(dir, 'settings.enc')))
      throw Error('Restore the existing Keychain identifier before starting.');
    writeFileSync(identifier, randomBytes(16).toString('hex'), {
      flag: 'wx',
      mode: 0o600,
    });
  }
  restricted(identifier);
  const id = readFileSync(identifier, 'utf8');
  if (!/^[0-9a-f]{32}$/.test(id)) throw Error('Invalid Keychain identifier');
  const ready = join(dir, 'keychain-ready');
  if (old || !existsSync(ready)) {
    if (!old && existsSync(join(dir, 'settings.enc')))
      throw Error('Missing Keychain migration record.');
    const candidate = old
      ? Buffer.from(readFileSync(legacy, 'utf8').trim())
      : Buffer.from(randomBytes(32).toString('hex'));
    try {
      helper('init', id, candidate);
    } finally {
      candidate.fill(0);
    }
    if (!existsSync(ready))
      writeFileSync(ready, '1', { flag: 'wx', mode: 0o600 });
    if (old) unlinkSync(legacy);
  }
  return id;
}
export function unlock() {
  const key = helper('unlock', migrate());
  if (key.length !== 64) throw Error('Invalid Keychain item.');
  try {
    return key.toString();
  } finally {
    key.fill(0);
  }
}
export function promptForTestKey() {
  return helper('test-input', '0'.repeat(32));
}
