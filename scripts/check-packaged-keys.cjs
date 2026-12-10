#!/usr/bin/env node
'use strict';

/**
 * 发布前检查：确保安装包里的 app.asar 没有打包私钥。
 *
 * electron-builder.yml 已用负向 glob 排除 electron/license-private-key.cjs；
 * 这个脚本是最后一道保险，CI 在 electron-builder 之后运行。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', 'release');
const FORBIDDEN = [
  'electron/license-private-key.cjs',
  'electron/license-secret.cjs',
  'license-private-key.cjs',
  'license-secret.cjs',
];
/** asar 头部（文件清单）在文件开头；按 pickle 头声明的长度读取，失败时兜底。 */
const FALLBACK_SCAN_BYTES = 16 * 1024 * 1024;

function findAsars(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findAsars(full, out);
    } else if (entry.isFile() && entry.name === 'app.asar') {
      out.push(full);
    }
  }
  return out;
}

const asars = findAsars(ROOT);
if (asars.length === 0) {
  console.warn(`[check-packaged-keys] 未在 ${ROOT} 找到 app.asar，跳过检查。`);
  process.exit(0);
}

let failed = false;
for (const file of asars) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    // asar = 8 字节 pickle 尺寸头 + 头 JSON。第二段 u32 是 JSON 载荷长度。
    const sizeBuf = Buffer.alloc(8);
    fs.readSync(fd, sizeBuf, 0, 8, 0);
    const declared = sizeBuf.readUInt32LE(4);
    const headerLength = declared > 0 && declared < size ? declared + 8 : FALLBACK_SCAN_BYTES;
    const length = Math.min(size, headerLength);
    const header = Buffer.alloc(length);
    fs.readSync(fd, header, 0, length, 0);
    for (const name of FORBIDDEN) {
      if (header.includes(name)) {
        console.error(`[check-packaged-keys] ✗ ${file} 包含禁止打包的私钥文件：${name}`);
        failed = true;
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

if (failed) {
  console.error('[check-packaged-keys] 私钥可能已泄露到安装包，构建失败。');
  process.exit(1);
}

console.log(`[check-packaged-keys] ✓ 已检查 ${asars.length} 个 app.asar，未发现私钥文件。`);
