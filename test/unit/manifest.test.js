// Checks that manifest.json points at files that exist, so a renamed file can't
// silently break the extension.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EXT = path.join(ROOT, 'extension');
const manifest = JSON.parse(readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// Width and height from a PNG file's header.
function pngSize(file) {
  const bytes = readFileSync(file);
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG', `${file} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('is a Manifest V3 extension with a module service worker', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.type, 'module');
  assert.ok(existsSync(path.join(EXT, manifest.background.service_worker)));
});

test('the popup exists', () => {
  assert.ok(existsSync(path.join(EXT, manifest.action.default_popup)));
});

test('every icon exists and has the size its key says', () => {
  for (const icons of [manifest.icons, manifest.action.default_icon]) {
    for (const [size, file] of Object.entries(icons)) {
      const { width, height } = pngSize(path.join(EXT, file));
      assert.equal(width, Number(size), file);
      assert.equal(height, Number(size), file);
    }
  }
});

test('asks only for the permissions it uses', () => {
  assert.deepEqual([...manifest.permissions].sort(), ['debugger', 'storage', 'webNavigation']);
  assert.equal(manifest.host_permissions, undefined);
});

test('package.json and manifest.json have the same version', () => {
  assert.equal(pkg.version, manifest.version);
});
