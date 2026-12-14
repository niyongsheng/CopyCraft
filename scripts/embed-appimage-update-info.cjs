'use strict';

/**
 * Embed AppImageUpdate metadata (the `.upd_info` ELF section) into the
 * AppImage runtime before electron-builder assembles the AppImage.
 *
 * electron-builder has no option for AppImage update information, so its
 * runtime ships with an empty `.upd_info` section and tools such as
 * AppImageUpdate / Gear Lever cannot update the AppImage. Patching the
 * *runtime* (rather than the finished AppImage) keeps the artifact
 * consistent with the blockmap and latest-linux.yml electron-builder hashes
 * while writing the final file.
 *
 * The matching `.zsync` file is generated in the release workflow, because
 * its download URL needs the release tag.
 *
 * Registered in electron-builder.yml as the `beforePack` hook.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getArtifactArchName } = require('builder-util');
const { getAppImageTools } = require('app-builder-lib/out/toolsets/linux');

const pkg = require('../package.json');

function parseGitHubRepo() {
  const url = pkg.repository && pkg.repository.url;
  const match = /github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/.exec(url || '');
  if (!match) {
    throw new Error(`package.json repository.url is not a GitHub URL: ${url}`);
  }
  return { owner: match[1], repo: match[2] };
}

/**
 * Build the `gh-releases-zsync|owner|repo|latest|filename` update
 * information string from the configured AppImage artifact name. `latest`
 * plus the wildcarded version keeps old AppImages updatable after a new
 * release is published.
 */
function buildUpdateInfo(packager, arch) {
  const template =
    (packager.config.appImage && packager.config.appImage.artifactName) ||
    (packager.config.linux && packager.config.linux.artifactName) ||
    packager.config.artifactName ||
    '${productName}-${version}-${arch}.${ext}';

  const archName = getArtifactArchName(arch, 'AppImage');
  const namePattern = packager.expandMacro(
    template.replace(/\$\{version\}/g, '*'),
    archName,
    { ext: 'AppImage' },
  );
  const { owner, repo } = parseGitHubRepo();
  return `gh-releases-zsync|${owner}|${repo}|latest|${namePattern}.zsync`;
}

/** Locate a section in a little-endian ELF64 file. */
function findElfSection(filePath, sectionName) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(64);
    if (fs.readSync(fd, header, 0, header.length, 0) !== header.length) {
      throw new Error(`cannot read ELF header: ${filePath}`);
    }
    if (header.toString('ascii', 0, 4) !== '\x7fELF') {
      throw new Error(`not an ELF file: ${filePath}`);
    }
    if (header[4] !== 2 || header[5] !== 1) {
      throw new Error(`expected little-endian ELF64 runtime: ${filePath}`);
    }

    const sectionTableOffset = Number(header.readBigUInt64LE(0x28));
    const sectionHeaderSize = header.readUInt16LE(0x3a);
    const sectionCount = header.readUInt16LE(0x3c);
    const stringTableIndex = header.readUInt16LE(0x3e);

    const readSection = (index) => {
      const buffer = Buffer.alloc(sectionHeaderSize);
      const position = sectionTableOffset + index * sectionHeaderSize;
      if (fs.readSync(fd, buffer, 0, buffer.length, position) !== buffer.length) {
        throw new Error(`cannot read ELF section header ${index}: ${filePath}`);
      }
      return buffer;
    };

    // ELF extended numbering stores the real count in section 0.
    const count = (() => {
      if (sectionCount !== 0) return sectionCount;
      return Number(readSection(0).readBigUInt64LE(0x20));
    })();

    const stringTable = readSection(stringTableIndex);
    const stringTableOffset = Number(stringTable.readBigUInt64LE(0x18));
    const stringTableSize = Number(stringTable.readBigUInt64LE(0x20));
    const names = Buffer.alloc(stringTableSize);
    if (fs.readSync(fd, names, 0, names.length, stringTableOffset) !== names.length) {
      throw new Error(`cannot read ELF section name table: ${filePath}`);
    }

    for (let index = 0; index < count; index += 1) {
      const section = readSection(index);
      const nameOffset = section.readUInt32LE(0);
      const nameEnd = names.indexOf(0, nameOffset);
      const name = names.toString('utf8', nameOffset, nameEnd === -1 ? undefined : nameEnd);
      if (name === sectionName) {
        return {
          offset: Number(section.readBigUInt64LE(0x18)),
          size: Number(section.readBigUInt64LE(0x20)),
        };
      }
    }
    throw new Error(`ELF section ${sectionName} not found: ${filePath}`);
  } finally {
    fs.closeSync(fd);
  }
}

function embedUpdateInfo(filePath, updateInfo) {
  const section = findElfSection(filePath, '.upd_info');
  const encoded = Buffer.from(updateInfo, 'utf8');
  if (encoded.length + 1 > section.size) {
    throw new Error(
      `update information (${encoded.length} bytes) does not fit into .upd_info ` +
        `(${section.size} bytes): ${updateInfo}`,
    );
  }

  const payload = Buffer.alloc(section.size); // NUL-padded, NUL-terminated
  encoded.copy(payload);

  const fd = fs.openSync(filePath, 'r+');
  try {
    fs.writeSync(fd, payload, 0, payload.length, section.offset);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  const check = Buffer.alloc(section.size);
  const checkFd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(checkFd, check, 0, check.length, section.offset);
  } finally {
    fs.closeSync(checkFd);
  }
  if (check.toString('utf8', 0, encoded.length) !== updateInfo) {
    throw new Error(`failed to verify .upd_info in ${filePath}`);
  }
}

async function beforePack(context) {
  if (context.electronPlatformName !== 'linux') {
    return;
  }

  const packager = context.packager;
  const toolsetVersion =
    (packager.config.toolsets && packager.config.toolsets.appimage) || '0.0.0';
  const tools = await getAppImageTools(toolsetVersion, context.arch);

  // Legacy FUSE2 toolset: <root>/<host>/mksquashfs, runtime at <root>/runtime-<arch>.
  // Static toolset (>= 1.0.0): mksquashfs at <root>/mksquashfs, runtime under <root>/runtimes.
  const isLegacyFuse2 = toolsetVersion === '0.0.0';
  const toolsetRoot = isLegacyFuse2
    ? path.dirname(path.dirname(tools.mksquashfs))
    : path.dirname(tools.mksquashfs);

  // Work on a private copy: the electron-builder toolset cache is shared
  // with other projects on this machine.
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'copycraft-appimage-tools-'));
  const patchedRoot = path.join(workDir, 'toolset');
  fs.cpSync(toolsetRoot, patchedRoot, { recursive: true });

  for (const executable of [tools.mksquashfs, tools.desktopFileValidate]) {
    const copy = path.join(patchedRoot, path.relative(toolsetRoot, executable));
    fs.chmodSync(copy, 0o755);
  }

  const runtimePath = path.join(patchedRoot, path.relative(toolsetRoot, tools.runtime));
  const updateInfo = buildUpdateInfo(packager, context.arch);
  embedUpdateInfo(runtimePath, updateInfo);

  process.env.APPIMAGE_TOOLS_PATH = patchedRoot;
  process.once('exit', () => {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // best effort — the OS temp directory is cleaned up eventually
    }
  });

  console.log(`[appimage] embedded update information: ${updateInfo}`);
}

module.exports = beforePack;
module.exports.buildUpdateInfo = buildUpdateInfo;
module.exports.embedUpdateInfo = embedUpdateInfo;
module.exports.findElfSection = findElfSection;

// CLI mode: print the embedded update information and fail if it is missing.
// Used by CI to verify an AppImage after electron-builder has produced it.
if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node scripts/embed-appimage-update-info.cjs <file.AppImage>');
    process.exit(2);
  }
  const section = findElfSection(file, '.upd_info');
  const buffer = Buffer.alloc(section.size);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buffer, 0, buffer.length, section.offset);
  } finally {
    fs.closeSync(fd);
  }
  const end = buffer.indexOf(0);
  const value = buffer.toString('utf8', 0, end === -1 ? buffer.length : end);
  console.log(value);
  process.exit(value.startsWith('gh-releases-zsync|') ? 0 : 1);
}
