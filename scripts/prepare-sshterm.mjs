import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const version = 'v0.15.0';
const commit = '0eee197137d1c1440d44aa97b2cbe9c7f516b2d6';
const checksum = '412792568ee9f21d266a4b462b1ace7f2c1cc195dcfca902ad871440b1ffd57e';
const patch = fileURLToPath(new URL('./sshterm.patch', import.meta.url));
const output = resolve('src/generated');
const notices = resolve('public/sshterm');
const staging = await mkdtemp(join(tmpdir(), 'sshterm-source-'));

try {
  const archive = join(staging, 'source.tar.gz');
  execFileSync('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '2',
    '--output', archive, `https://codeload.github.com/c2FmZQ/sshterm/tar.gz/${commit}`], { stdio: 'inherit' });
  const hash = createHash('sha256').update(await readFile(archive)).digest('hex');
  if (hash !== checksum) throw new Error('L’archive SSH Term ne correspond pas à la version épinglée.');

  execFileSync('tar', ['-xzf', archive, '-C', staging]);
  const source = join(staging, `sshterm-${commit}`);
  execFileSync('git', ['apply', patch], { cwd: source, stdio: 'inherit' });
  await copyFile(fileURLToPath(new URL('./sshterm-session.go', import.meta.url)),
    join(source, 'go', 'internal', 'app', 'bastion.go'));
  await copyFile(fileURLToPath(new URL('./sshterm-workshop.go', import.meta.url)),
    join(source, 'go', 'internal', 'app', 'bastion_workshop.go'));

  const options = { cwd: join(source, 'go'), env: { ...process.env, GOTOOLCHAIN: 'go1.27.5' } };
  const goRoot = execFileSync('go', ['env', 'GOROOT'], { ...options, encoding: 'utf8' }).trim();
  execFileSync('go', ['build', '-trimpath', '-ldflags', `-s -w -X main.Version=${version}`, '-o', join(staging, 'ssh.wasm'), '.'], {
    ...options,
    env: { ...options.env, GOOS: 'js', GOARCH: 'wasm', CGO_ENABLED: '0' },
    stdio: 'inherit',
  });

  await Promise.all([mkdir(output, { recursive: true }), mkdir(notices, { recursive: true })]);
  const runtime = await readFile(join(goRoot, 'lib', 'wasm', 'wasm_exec.js'));
  await Promise.all([
    copyFile(join(staging, 'ssh.wasm'), join(output, 'ssh.wasm')),
    writeFile(join(output, 'wasm_exec.next'), runtime),
    copyFile(join(source, 'LICENSE'), join(notices, 'LICENSE.txt')),
  ]);
  await rename(join(output, 'wasm_exec.next'), join(output, 'wasm_exec.js'));
  console.log(`SSH Term ${version} compilé pour le navigateur.`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
