import { copyFile, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createKernel, directBackend, fetchDistro, nodeFs } from 'unkernel/node';

const output = resolve('public/guest');
const staging = await mkdtemp(join(tmpdir(), 'unkernel-guest-'));
try {
  const distro = await fetchDistro('alpine');
  const vm = await createKernel({ distro, net: directBackend() });
  try {
    await vm.mount('/packages', nodeFs(staging), { readOnly: false });
    const result = await vm.exec('apk', [
      'add', '--cache-dir', '/packages', '--cache-packages', 'openssh-client-default',
    ], { user: 'root', timeout: 60000 });
    if (result.exitCode !== 0) throw new Error(result.stderr || result.stdout);
  } finally {
    await vm.stop();
  }
  const packages = (await readdir(staging)).filter(name => name.endsWith('.apk')).sort();
  if (!packages.some(name => name.startsWith('openssh-client-default-'))) {
    throw new Error('Le téléchargement des paquets OpenSSH a échoué.');
  }
  await mkdir(output, { recursive: true });
  await Promise.all([
    copyFile(distro, join(output, 'alpine.erofs')),
    ...packages.map(name => copyFile(join(staging, name), join(output, name))),
  ]);
  await writeFile(join(output, 'packages.next'), JSON.stringify(packages));
  await rename(join(output, 'packages.next'), join(output, 'packages.json'));
  console.log(`Alpine, Unkernel et ${packages.length} paquets préparés.`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
