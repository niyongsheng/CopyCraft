#!/usr/bin/env node
'use strict';

/**
 * 供应商工具：由机器指纹离线生成 Ed25519 签名激活码。
 *
 * 用法：
 *   node scripts/gen-license.cjs <机器指纹>
 *   node scripts/gen-license.cjs --local   # 打印本机指纹并生成激活码（自测）
 *
 * 私钥来源（按优先级）：
 *   COPYCRAFT_LICENSE_PRIVATE_KEY 环境变量（base64 PKCS8 DER 或 PEM）
 *   electron/license-private-key.cjs（本地文件，已 gitignore）
 *
 * 流程：客户在「设置 → 激活」复制机器指纹发来 → 本地运行本脚本 → 回发激活码。
 * 激活码仅对输入指纹对应的机器有效，客户端用内置公钥验证，不需要任何 CI secret。
 */

const path = require('node:path');

const core = require('../electron/license-core.cjs');

const PRIVATE_KEY_PATH = path.join(__dirname, '..', 'electron', 'license-private-key.cjs');

function usage() {
  console.error('用法: node scripts/gen-license.cjs <机器指纹>');
  console.error('      node scripts/gen-license.cjs --local');
  console.error('');
  console.error('如果还没生成密钥对，先运行: node scripts/gen-license-key.cjs');
  process.exit(1);
}

function loadPrivateKey() {
  const fromEnv = process.env.COPYCRAFT_LICENSE_PRIVATE_KEY?.trim();
  if (fromEnv) return core.privateKeyFrom(fromEnv);
  try {
    const value = require(PRIVATE_KEY_PATH);
    return core.privateKeyFrom(typeof value === 'string' ? value : value?.privateKey);
  } catch {
    throw new Error(
      `未找到私钥。请先运行 node scripts/gen-license-key.cjs，或设置 COPYCRAFT_LICENSE_PRIVATE_KEY（${path.relative(
        process.cwd(),
        PRIVATE_KEY_PATH,
      )}）`,
    );
  }
}

/** 自检：用客户端会使用的公钥验证刚生成的激活码。 */
function loadPublicKey() {
  try {
    const fromEnv = process.env.COPYCRAFT_LICENSE_PUBLIC_KEY?.trim();
    if (fromEnv) return core.publicKeyFrom(fromEnv);
    const mod = require('../electron/license-public-key.cjs');
    return core.publicKeyFrom(typeof mod === 'string' ? mod : mod?.publicKey);
  } catch {
    return null;
  }
}

function printFor(fingerprint) {
  const privateKey = loadPrivateKey();
  const code = core.activationCodeFor(fingerprint, privateKey);
  const publicKey = loadPublicKey();
  if (!publicKey) {
    console.warn('');
    console.warn('警告：未找到客户端公钥（electron/license-public-key.cjs），无法自检。');
    console.warn('请确认公钥文件已生成并提交，否则客户端会拒绝所有激活码。');
    console.warn('');
  }
  if (publicKey && !core.verifyActivationCode(publicKey, fingerprint, code)) {
    console.warn('');
    console.warn('警告：生成的激活码无法用当前公钥验证。');
    console.warn('私钥与客户端内置公钥不匹配。若使用开发密钥对，请同时设置 COPYCRAFT_LICENSE_PUBLIC_KEY。');
    console.warn('');
  }

  console.log(`指纹:   ${core.formatGrouped(fingerprint)}`);
  console.log('');
  console.log('激活码（整段复制；换行、空格、横线都不影响）：');
  console.log(core.formatGroupedLines(code));
  console.log('');
  console.log(`规范串（无分隔，可直接粘贴）: ${code}`);
  console.log('');
  console.log(`长度: ${code.length} 字符（C2 前缀 + ${core.SIGNATURE_CHARS} 字符 Ed25519 签名）`);
}

const arg = process.argv[2];
if (!arg) usage();

try {
  if (arg === '--local') {
    const { getMachineUid } = require('../electron/license.cjs');
    const fingerprint = core.fingerprintOf(getMachineUid());
    printFor(fingerprint);
  } else {
    const fingerprint = core.normalizeFingerprint(arg);
    printFor(fingerprint);
  }
} catch (error) {
  console.error(`生成失败：${error.message}`);
  process.exit(1);
}
