import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

const url = 'https://hobu-lidar.s3.amazonaws.com/icechip-example.copc.laz';
const target = resolve(process.argv[2] || '.datasets/icechip-example.copc.laz');
const temporary = `${target}.partial`;
const expectedBytes = 191328214;
const expectedHash = '3a455e9b006bb1f1a93a49daf208bd2ac5190d3bcd58ea22622f0ca704fa2f5e';
async function verify(path) {
  if ((await stat(path)).size !== expectedBytes) throw new Error('Unexpected benchmark file size.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex') !== expectedHash) throw new Error('Benchmark checksum mismatch.');
}
if (await stat(target).then(() => true, () => false)) {
  await verify(target);
} else {
  await mkdir(dirname(target), { recursive: true });
  try {
    const response = await fetch(`${url}?pcsi=full`);
    if (response.status !== 200 || !response.body) throw new Error(`Download returned HTTP ${response.status}.`);
    await pipeline(response.body, createWriteStream(temporary));
    await verify(temporary);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}
console.log(target);
