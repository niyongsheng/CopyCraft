#!/usr/bin/env node
'use strict';

/**
 * 供应商工具：生成 Ed25519 激活签名密钥对。
 *
 *   node scripts/gen-license-key.cjs           # 首次生成（已存在则拒绝）
 *   node scripts/gen-license-key.cjs --force   # 轮换密钥（旧激活码全部失效）
 *
 * 输出：
 * - electron/license-public-key.cjs   公钥，可公开提交，会打进客户端
 * - electron/license-private-key.cjs  私钥，已 gitignore，绝不提交、绝不进安装包
 *
 * 私钥不会打印到终端，只会写入上述本地文件。请立即备份到密码管理器。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUBLIC_PATH = path.join(ROOT, 'electron', 'license-public-key.cjs');
const PRIVATE_PATH = path.join(ROOT, 'electron', 'license-private-key.cjs');

const force = process.argv.includes('--force');

if (!force && (fs.existsSync(PUBLIC_PATH) || fs.existsSync(PRIVATE_PATH))) {
  console.error('密钥文件已存在。');
  console.error('轮换密钥会让所有旧激活码失效，确认请运行：node scripts/gen-license-key.cjs --force');
  process.exit(1);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const publicDer = publicKey.export({ format: 'der', type: 'spki' });
const privateDer = privateKey.export({ format: 'der', type: 'pkcs8' });
const publicB64 = publicDer.toString('base64');
const privateB64 = privateDer.toString('base64');
const keyId = crypto.createHash('sha256').update(publicDer).digest('hex').slice(0, 16);

const publicSource = `'use strict';

/**
 * Ed25519 激活码验证公钥（SPKI DER, base64）。
 * 公钥可以公开提交，也会随安装包分发；泄露它无法伪造激活码。
 * Key ID: ${keyId}
 */
module.exports = '${publicB64}';
`;

const privateSource = `'use strict';

/**
 * SECRET: Ed25519 激活码签发私钥（PKCS8 DER, base64）。
 * 绝不提交到仓库，绝不放进安装包。请备份到密码管理器。
 * electron-builder.yml 已排除本文件；scripts/check-packaged-keys.cjs 会做发布前检查。
 */
module.exports = '${privateB64}';
`;

fs.writeFileSync(PUBLIC_PATH, publicSource, { mode: 0o644 });
fs.writeFileSync(PRIVATE_PATH, privateSource, { mode: 0o600 });
try {
  fs.chmodSync(PRIVATE_PATH, 0o600);
} catch {
  /* Windows 上 chmod 语义有限，忽略 */
}

console.log('已生成 Ed25519 激活密钥对。');
console.log(`  Key ID: ${keyId}`);
console.log(`  公钥（可提交、随客户端分发）: ${path.relative(ROOT, PUBLIC_PATH)}`);
console.log(`  私钥（切勿提交、切勿打包）:   ${path.relative(ROOT, PRIVATE_PATH)}`);
console.log('');
console.log('下一步：');
console.log('  1. 立即把私钥备份到密码管理器，然后建议从仓库目录删除该文件。');
console.log('  2. 签发激活码：node scripts/gen-license.cjs <25 位机器指纹>');
console.log('     私钥不在本地时：COPYCRAFT_LICENSE_PRIVATE_KEY=<base64/PEM> node scripts/gen-license.cjs <指纹>');
console.log('  3. 提交 electron/license-public-key.cjs。发布构建不需要任何 CI secret。');
console.log('');
console.log(`已签发的旧版 25 位激活码将全部失效（Key ID 由 ${keyId} 开始生效）。`);
