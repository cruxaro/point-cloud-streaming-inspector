import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { name, version } = JSON.parse(await readFile(resolve(repo, 'package.json'), 'utf8'));
const folder = `${name}-v${version}`;
const staging = await mkdtemp(resolve(tmpdir(), 'pcsi-package-'));
const destination = resolve(repo, 'release');
const zip = resolve(destination, `${folder}.zip`);
const entries = ['dist', 'README.md', 'LICENSES', 'docs', 'scripts/serve.mjs'];
try {
  await readFile(resolve(repo, 'dist/index.html'));
  await mkdir(destination, { recursive: true });
  for (const item of entries) {
    const target = resolve(staging, folder, item);
    await mkdir(dirname(target), { recursive: true });
    await cp(resolve(repo, item), target, { recursive: true });
  }
  const packed = resolve(staging, `${folder}.zip`);
  const result = spawnSync('zip', ['-q', '-r', packed, folder], { cwd: staging, stdio: 'inherit' });
  if (result.error || result.status !== 0) throw result.error ?? new Error('Could not create the release archive.');
  await cp(packed, zip);
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(zip)) hash.update(bytes);
  await writeFile(`${zip}.sha256`, `${hash.digest('hex')}  ${folder}.zip\n`);
  console.log(zip);
} finally {
  await rm(staging, { recursive: true, force: true });
}
