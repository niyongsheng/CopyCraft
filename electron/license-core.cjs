'use strict';

/**
 * 离线激活的密码学原语：机器指纹、Ed25519 激活码、试用签名、Crockford32。
 *
 * 方案（v2）：
 * - 机器指纹 = Crockford32(SHA-256(machine_uid)) 截 25 字符。
 * - 激活码   = "C2" + Crockford32(Ed25519-sign(LIC_DOMAIN || 指纹))，共 105 字符。
 * - 私钥只存在于供应商签发机（或环境变量），客户端只内置公钥。
 *   因此即使安装包被解包，也无法伪造任意机器的激活码。
 * - 试用签名 = HMAC-SHA256(本机随机 trial key, 独立消息域)。trial key 首次启动时随机生成，
 *   不随安装包分发；它只用于防手改试用状态，不是授权密钥。
 *
 * 激活码使用 Crockford32：大小写不敏感，排除 I/L/O/U，粘贴时可带空格 / 换行 / 横线。
 */

const crypto = require('node:crypto');
const { t } = require('./i18n.cjs');

/** Crockford32 字母表（排除 I/L/O/U 防混淆；归一化时做容错映射）。 */
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 机器指纹规范串长度（无分隔；Crockford32 每字符 5 bit）。 */
const FINGERPRINT_CHARS = 25;

/** 激活码方案版本前缀。v1（25 字符 HMAC）已废弃。 */
const ACTIVATION_PREFIX = 'C2';
/** Ed25519 签名字节数。 */
const SIGNATURE_BYTES = 64;
/** 64 字节签名编码为 Crockford32 的字符数（512 / 5 向上取整）。 */
const SIGNATURE_CHARS = Math.ceil((SIGNATURE_BYTES * 8) / 5);
/** 完整激活码字符数（含版本前缀）。 */
const ACTIVATION_CHARS = ACTIVATION_PREFIX.length + SIGNATURE_CHARS;

/** 激活码签名消息域（v2 = Ed25519 方案版本号）。 */
const LIC_DOMAIN = Buffer.from('copycraft:lic:v2:', 'utf8');
/** 试用（次数 + 开始时间 + 指纹）签名消息域（v2 = 双限方案）。 */
const TRIAL_DOMAIN = Buffer.from('copycraft:trial:v2:', 'utf8');
/** 影子存储签名消息域（与上两者分离，防跨用途重放）。 */
const SHADOW_DOMAIN = Buffer.from('copycraft:trial-shadow:v2:', 'utf8');

class LicenseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LicenseError';
    this.code = code;
  }
}

/** 激活码签名消息：域前缀 || 指纹。 */
function activationMessage(fingerprint) {
  return Buffer.concat([LIC_DOMAIN, Buffer.from(String(fingerprint), 'utf8')]);
}

/** Crockford32 编码（大写、无填充）。 */
function crockford(bytes) {
  let bits = 0;
  let acc = 0n;
  let out = '';
  for (const byte of bytes) {
    acc = (acc << 8n) | BigInt(byte);
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD_ALPHABET[Number((acc >> BigInt(bits - 5)) & 31n)];
      bits -= 5;
    }
    acc &= (1n << BigInt(bits)) - 1n;
  }
  if (bits > 0) {
    out += CROCKFORD_ALPHABET[Number((acc << BigInt(5 - bits)) & 31n)];
  }
  return out;
}

/** Crockford32 解码；拒绝非规范尾部填充（防止同一签名有多种编码）。 */
function crockfordDecode(text) {
  let bits = 0;
  let acc = 0n;
  const out = [];
  for (const ch of text) {
    const index = CROCKFORD_ALPHABET.indexOf(ch);
    if (index < 0) throw new Error(t('license.illegalChar', { char: ch }));
    acc = (acc << 5n) | BigInt(index);
    bits += 5;
    while (bits >= 8) {
      out.push(Number((acc >> BigInt(bits - 8)) & 0xffn));
      bits -= 8;
      acc &= (1n << BigInt(bits)) - 1n;
    }
  }
  if (acc !== 0n) throw new Error('非规范的 Crockford32 填充');
  return Buffer.from(out);
}

/** HMAC-SHA256(key, domain || data) → Buffer。 */
function hmacDigest(key, domain, data) {
  if (!Buffer.isBuffer(key) || key.length < 16) {
    throw new Error('trial key 缺失或过短');
  }
  return crypto.createHmac('sha256', key).update(domain).update(data).digest();
}

/**
 * 「HMAC → Crockford32 → 取前 n 字节」的通用令牌构造。
 * 消息域由调用方传入，隔离试用签名 / 影子签名。
 */
function token(key, domain, data, n) {
  return crockford(hmacDigest(key, domain, data).subarray(0, n));
}

/** 常数时间比较（长度不同返回 false，不泄露内容）。 */
function constantTimeEq(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/** 机器指纹：SHA-256(machine_uid) → Crockford32 → 截 25 字符（高 125 bit）。 */
function fingerprintOf(rawUid) {
  const digest = crypto.createHash('sha256').update(String(rawUid), 'utf8').digest();
  return crockford(digest).slice(0, FINGERPRINT_CHARS);
}

/** 统一归一化：大写 → 去分隔符 → Crockford 容错映射（O→0、I/L→1、U→V）。 */
function normalizeCrockford(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error(t('license.empty'));
  }
  let out = '';
  for (const ch of raw.toUpperCase()) {
    if (/\s/.test(ch) || ch === '-') continue;
    const mapped = ch === 'O' ? '0' : ch === 'I' || ch === 'L' ? '1' : ch === 'U' ? 'V' : ch;
    if (!CROCKFORD_ALPHABET.includes(mapped)) {
      throw new Error(t('license.illegalChar', { char: ch }));
    }
    out += mapped;
  }
  return out;
}

/** 机器指纹规范化（25 字符）。 */
function normalizeFingerprint(raw) {
  const out = normalizeCrockford(raw);
  if (out.length !== FINGERPRINT_CHARS) {
    throw new Error(t('license.length', { count: FINGERPRINT_CHARS }));
  }
  return out;
}

/** 25 字符的旧版 v1 激活码（或误粘贴的指纹）。 */
function looksLikeLegacyCode(raw) {
  try {
    return normalizeCrockford(raw).length === FINGERPRINT_CHARS;
  } catch {
    return false;
  }
}

/**
 * 激活码规范化：C2 前缀 + 103 个 Crockford 字符，共 105 字符。
 * 25 字符输入按旧版激活码给出明确提示。
 */
function normalizeActivationCode(raw) {
  const out = normalizeCrockford(raw);
  if (out.length === FINGERPRINT_CHARS) {
    throw new Error(t('license.legacyCode'));
  }
  if (!out.startsWith(ACTIVATION_PREFIX) || out.length !== ACTIVATION_CHARS) {
    throw new Error(t('license.length', { count: ACTIVATION_CHARS }));
  }
  return out;
}

/** 签发激活码：Ed25519 私钥签名指纹。仅供应商脚本调用，绝不进入渲染层 / 客户端。 */
function activationCodeFor(fingerprint, privateKey) {
  const key = privateKeyFrom(privateKey);
  const normalized = normalizeFingerprint(fingerprint);
  const signature = crypto.sign(null, activationMessage(normalized), key);
  return ACTIVATION_PREFIX + crockford(signature);
}

/** 校验激活码：只使用公钥；格式错误抛异常，签名不匹配返回 false。 */
function verifyActivationCode(publicKey, fingerprint, rawCode) {
  if (!publicKey) return false;
  const code = normalizeActivationCode(rawCode);
  let signature;
  try {
    signature = crockfordDecode(code.slice(ACTIVATION_PREFIX.length));
  } catch {
    return false;
  }
  if (signature.length !== SIGNATURE_BYTES) return false;
  return crypto.verify(null, activationMessage(fingerprint), publicKeyFrom(publicKey), signature);
}

/** 试用签名：HMAC(trial key, TRIAL_DOMAIN || 指纹|次数|开始时间)。无开始时间签 "none"。 */
function signTrial(trialKey, fingerprint, used, startedAt) {
  const started = startedAt == null ? 'none' : String(startedAt);
  return token(trialKey, TRIAL_DOMAIN, Buffer.from(`${fingerprint}|${used}|${started}`, 'utf8'), 10);
}

/** 影子记录签名：独立消息域，同样绑定指纹、次数与开始时间。 */
function signShadow(trialKey, fingerprint, used, startedAt) {
  const started = startedAt == null ? 'none' : String(startedAt);
  return token(trialKey, SHADOW_DOMAIN, Buffer.from(`${fingerprint}|${used}|${started}`, 'utf8'), 10);
}

/** 校验密钥类型，避免误配 RSA / EC 密钥后静默失效。 */
function assertEd25519(key, label) {
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`${label}必须是 Ed25519 密钥`);
  }
  return key;
}

/** 把字符串（PEM / base64 DER）或 KeyObject 统一成公钥 KeyObject。 */
function publicKeyFrom(value) {
  if (!value) throw new Error('缺少 Ed25519 公钥');
  if (typeof value !== 'string') return assertEd25519(value, '公钥');
  const text = value.trim();
  const key = text.includes('BEGIN PUBLIC KEY')
    ? crypto.createPublicKey(text)
    : crypto.createPublicKey({ key: Buffer.from(text, 'base64'), format: 'der', type: 'spki' });
  return assertEd25519(key, '公钥');
}

/** 把字符串（PEM / base64 DER）或 KeyObject 统一成私钥 KeyObject。 */
function privateKeyFrom(value) {
  if (!value) throw new Error('缺少 Ed25519 私钥');
  if (typeof value !== 'string') return assertEd25519(value, '私钥');
  const text = value.trim();
  const key = text.includes('BEGIN PRIVATE KEY')
    ? crypto.createPrivateKey(text)
    : crypto.createPrivateKey({ key: Buffer.from(text, 'base64'), format: 'der', type: 'pkcs8' });
  return assertEd25519(key, '私钥');
}

/**
 * 加载客户端验证公钥：
 * 1. COPYCRAFT_LICENSE_PUBLIC_KEY（开发 / 自定义密钥对）
 * 2. electron/license-public-key.cjs（生产公钥，可公开提交）
 */
function loadPublicKey() {
  const fromEnv = process.env.COPYCRAFT_LICENSE_PUBLIC_KEY?.trim();
  if (fromEnv) return publicKeyFrom(fromEnv);
  const mod = require('./license-public-key.cjs');
  const value = typeof mod === 'string' ? mod : mod?.publicKey;
  return publicKeyFrom(value);
}

/** 展示格式：XXXXX-XXXXX-XXXXX-XXXXX-XXXXX（复制时仍用无分隔规范串）。 */
function formatGrouped(tokenText) {
  return tokenText.match(/.{1,5}/g)?.join('-') ?? tokenText;
}

/** 长激活码按每行若干组展示，便于邮件 / 聊天工具复制。 */
function formatGroupedLines(tokenText, groupsPerLine = 5) {
  const groups = tokenText.match(/.{1,5}/g) ?? [];
  const lines = [];
  for (let i = 0; i < groups.length; i += groupsPerLine) {
    lines.push(groups.slice(i, i + groupsPerLine).join('-'));
  }
  return lines.join('\n');
}

module.exports = {
  CROCKFORD_ALPHABET,
  FINGERPRINT_CHARS,
  ACTIVATION_PREFIX,
  SIGNATURE_BYTES,
  SIGNATURE_CHARS,
  ACTIVATION_CHARS,
  LIC_DOMAIN,
  TRIAL_DOMAIN,
  SHADOW_DOMAIN,
  LicenseError,
  activationMessage,
  hmacDigest,
  crockford,
  crockfordDecode,
  token,
  constantTimeEq,
  fingerprintOf,
  normalizeCrockford,
  normalizeFingerprint,
  looksLikeLegacyCode,
  normalizeActivationCode,
  activationCodeFor,
  verifyActivationCode,
  signTrial,
  signShadow,
  publicKeyFrom,
  privateKeyFrom,
  loadPublicKey,
  formatGrouped,
  formatGroupedLines,
};
