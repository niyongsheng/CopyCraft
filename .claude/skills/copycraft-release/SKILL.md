---
name: copycraft-release
description: 发布 CopyCraft 新版本：统一版本号、提交、推送 main 自动部署 Pages、手动触发桌面端打包并发布 GitHub Release、验证产物
---

# 发布新版本 — CopyCraft

当用户要求「发版 / 发布新版本 / release」时执行本流程。

## 发布模型

- 版本唯一来源是 `package.json` 的 `version`。Vite 通过 `__APP_VERSION__` 注入 Web，Electron 通过 `app.getVersion()` 读取，无需改源码。
- 推送 main → `.github/workflows/build.yml` 构建 Web 并自动部署 GitHub Pages（https://copycraft.looplooptech.com，CDN 缓存最多 10 分钟）。
- 桌面端不随 commit 构建。只有手动运行 `.github/workflows/release.yml` 并填写 tag，才会打包 macOS / Windows / Linux 并创建或更新 GitHub Release。
- 桌面端通过 `electron-updater` 检查、下载并安装更新，读取包内 `app-update.yml` 与 Release 里的 `latest.yml` / `latest-mac.yml` / `latest-linux.yml`。tag 必须与 `package.json` 版本一致，且不能是 prerelease，否则客户端看不到更新。
- macOS 为 ad-hoc 签名、未公证：`.pkg` 的 postinstall 会自动清除 `com.apple.quarantine`；`.dmg` 用户需手动执行 `xattr -dr com.apple.quarantine`（README 常见问题已有说明）。
- **macOS 自动更新的限制**：Squirrel.Mac 要求有效 Developer ID 签名并公证；当前 ad-hoc 构建可以检查/下载更新，但安装会被签名校验拒绝。Windows NSIS 自动更新不受此限制。Linux AppImage 支持自动更新；deb 安装通过系统包管理器更新。

## 0. 前置检查

```bash
git status --short          # 必须干净；有改动先确认是否属于本次发布
git branch --show-current   # 应为 main
git fetch origin && git status -sb   # 确认与 origin/main 同步
```

不要用 `git add .` 盲提交；版本提交只暂存版本文件。

## 1. 确定版本号

```bash
node -p "require('./package.json').version"
git tag --sort=-v:refname | head -5
gh release list --limit 5
```

- 默认在当前 `package.json` 版本上 patch +1。
- 若当前版本还没有对应的 tag / Release，也可以直接发布当前版本（先与用户确认）。
- 用户指定版本则按指定值。
- 记新版本为 `X.Y.Z`，tag 为 `vX.Y.Z`。

## 2. 更新版本号

| 文件 | 操作 |
|---|---|
| `package.json`、`package-lock.json` | `npm version X.Y.Z --no-git-tag-version` |
| `README.md` | 更新徽章 `badge/version-X.Y.Z` |

校验：

```bash
node -p "require('./package.json').version + ' / ' + require('./package-lock.json').version"
grep -n "badge/version" README.md
```

## 3. 本地校验

```bash
npm run test:license
npm run build:web
git diff --check
```

`build:web` 会执行 `tsc -b` 和 `vite build`。若本次发布包含代码改动，确保它们已在此之前单独提交并推送。

## 4. 提交并推送 main

```bash
git add package.json package-lock.json README.md
git commit -m "chore: bump version to vX.Y.Z"
git push origin main
```

这一步会触发 `build` 工作流：Web 构建 + 自动部署 Pages。

## 5. 触发桌面端打包与发布

```bash
gh workflow run release.yml --ref main -f tag=vX.Y.Z
# 预发布（客户端更新检查不会看到）：
# gh workflow run release.yml --ref main -f tag=vX.Y.Z -f prerelease=true
```

- 不要先手动 `git tag` / `git push origin vX.Y.Z`：单独推送 tag 不会触发任何工作流。tag 由 `publish` job 在全部桌面构建成功后创建，指向本次运行的 commit。
- 不填 `tag` 只打包不发布，产物留在 Actions artifacts。
- 也可以在 GitHub 页面发布一个 Release 触发同一流程，但构建失败会留下一个没有资产的 Release；推荐用上面的 dispatch 方式。
- 发布构建**不需要任何授权密钥**：客户端只内置 Ed25519 公钥（`electron/license-public-key.cjs`，已提交）。私钥只用于本地签发激活码，绝不进入 CI 或安装包。

## 6. 监控 CI

```bash
gh run list --workflow build.yml --limit 1
gh run list --workflow release.yml --limit 1
gh run watch <run-id> --exit-status
```

Job 顺序：

- `build`：`Web (static)` → `Deploy Pages`
- `release`：`Web (static)` → `desktop / Desktop (macos-latest)`、`Desktop (ubuntu-latest)` 与 `Desktop (windows-latest)` → `Publish release assets`

`gh` 偶发网络 EOF，可用带重试的轮询：

```bash
for i in $(seq 1 60); do
  out=$(gh run view <run-id> --json status,conclusion -q '"\(.status) \(.conclusion // "")"' 2>/dev/null) || out=retry
  case "$out" in
    "completed success") echo "CI SUCCESS"; break;;
    "completed "*) echo "CI FAILED: $out"; break;;
  esac
  sleep 20
done
```

## 7. 验证发布

### Pages

```bash
gh run list --workflow build.yml --limit 1
curl -sI https://copycraft.looplooptech.com/ | grep -i last-modified
```

- 部署成功后再看 `last-modified`；CDN 有 `max-age=600`，可能延迟最多 10 分钟。
- 可对比线上 `index.html` 的资源 hash 与本地 `dist/index.html` 是否一致。

### GitHub Release

```bash
gh release view vX.Y.Z --json tagName,isDraft,isPrerelease,publishedAt,assets \
  -q '.tagName, .isDraft, .isPrerelease, .publishedAt, (.assets[].name)'
```

- `publish` job 会自动生成 Release 说明：`Download` 表格（macOS `.pkg` arm64/x64、Windows `.exe`、Linux `.AppImage` / `.deb`）+ `What's Changed`（feat/fix/perf 提交）+ `Full Changelog` 链接。
- 如需更新已有 Release 的说明：`gh release edit vX.Y.Z --notes-file <file>`。

预期资产（以 `X.Y.Z` 为例）：

- macOS：`CopyCraft-X.Y.Z-mac-arm64.dmg`、`CopyCraft-X.Y.Z-mac-x64.dmg`
- macOS：`CopyCraft-X.Y.Z-mac-arm64.pkg`、`CopyCraft-X.Y.Z-mac-x64.pkg`
- macOS：`CopyCraft-X.Y.Z-mac-arm64.zip`、`CopyCraft-X.Y.Z-mac-x64.zip`
- Windows：`CopyCraft-Setup-X.Y.Z-x64.exe`、`CopyCraft-Portable-X.Y.Z-x64.exe`
- Linux：`CopyCraft-X.Y.Z-x86_64.AppImage`、`CopyCraft-X.Y.Z-x86_64.AppImage.zsync`、`CopyCraft-X.Y.Z-linux-amd64.deb`
- 自动更新元数据：`latest.yml`（Windows）、`latest-mac.yml`（macOS）、`latest-linux.yml`（Linux）
- 如生成的 `*.blockmap` 文件

AppImage 内嵌 `gh-releases-zsync|niyongsheng|CopyCraft|latest|CopyCraft-*-x86_64.AppImage.zsync` 更新信息（由 `scripts/embed-appimage-update-info.cjs` 在打包前写入 runtime），因此 AppImageUpdate / Gear Lever 可以按 `latest` 自动更新；`.zsync` 由 `publish` job 生成并随 Release 上传。

确认更新元数据已上传：

```bash
gh release view vX.Y.Z --json assets -q '.assets[].name' | grep -E 'latest.*\.yml'
```

校验客户端更新检查能看到本次版本：

```bash
gh api repos/niyongsheng/CopyCraft/releases/latest --jq '.tag_name'
```

应输出 `vX.Y.Z`。若输出旧版本，检查是否误标为 prerelease 或 draft。

## 8. 失败处理

- **桌面构建失败**：`publish` 未执行，tag / Release 不会创建。修复后重跑失败 job：

  ```bash
  gh run rerun <run-id> --failed
  ```

  若需要改代码，从 main 修复后发布下一个 patch，不要动本次 tag。
- **Release 已创建后重跑**：`softprops/action-gh-release` 会覆盖同名资产。
- **Pages 部署失败**：`gh run view <run-id> --log-failed`；检查仓库 Pages Source 是否为「GitHub Actions」、工作流是否有 `pages: write` / `id-token: write` 权限。
- **Push 失败**：如实报告错误，不静默重试。
- 永远不要 `git push --force` tag，也不要删除后重推 tag。

## 9. 一次性准备

```bash
npm run license:keygen                  # 仅首次 / 轮换时；生成 Ed25519 密钥对
gh api repos/niyongsheng/CopyCraft/pages  # Source 应为 GitHub Actions，cname 为 copycraft.looplooptech.com
```

- `npm run license:keygen` 会写入：
  - `electron/license-public-key.cjs`：公钥，可提交、随客户端分发。
  - `electron/license-private-key.cjs`：私钥，已 gitignore，**绝不提交、绝不打包**；立即备份到密码管理器。
- 旧版 `COPYCRAFT_LICENSE_SECRET`（GitHub secret）已不再使用，可在确认无其他用途后删除。
- 轮换密钥使用 `npm run license:keygen -- --force`；所有旧激活码会立即失效。
- 发布前 CI 会运行 `scripts/check-packaged-keys.cjs`，确保私钥没有被打进 `app.asar`。

### 激活码签发（v2 Ed25519）

```bash
# 客户在「设置 → 激活」复制 25 位机器指纹发来
npm run license:gen -- 机器指纹

# 私钥不在本地文件时（推荐：从密码管理器取出后放环境变量）
COPYCRAFT_LICENSE_PRIVATE_KEY='base64-PKCS8-或-PEM' npm run license:gen -- 机器指纹
```

- 激活码为 105 字符（`C2` 前缀 + Ed25519 签名），客户整段粘贴即可；空格、换行、横线会被自动忽略。
- 私钥不匹配时脚本会警告：客户端内置的是生产公钥，若使用开发密钥对，需要同时设置 `COPYCRAFT_LICENSE_PUBLIC_KEY`。
- 旧的 25 位 HMAC 激活码已废弃，客户端会提示客户重新索取。

## 10. 快速清单

- [ ] 工作区干净，main 与 origin 同步
- [ ] `package.json`、`package-lock.json`、README 徽章版本一致
- [ ] `npm run test:license`、`npm run build:web` 通过
- [ ] 版本提交已推送 main
- [ ] `build` 工作流成功，Pages 已更新
- [ ] `release` 工作流手动触发并全绿
- [ ] Release 资产齐全，tag 与版本一致
- [ ] `npm run check:packaged-keys` 通过（CI 自动执行）
- [ ] `releases/latest` 返回 `vX.Y.Z`

## 11. macOS 签名与自动更新

- macOS 手动安装目前使用 ad-hoc 签名（`electron-builder.yml` 中 `mac.identity: "-"`）；**自动更新安装**需要 Developer ID 证书 + notarization。
- 若将来要消除 Gatekeeper 的「无法验证开发者」提示并启用 macOS 自动更新，需要配置 Developer ID 证书 + notarization，并相应修改 `electron-builder.yml` 与 CI secrets。
- 自动更新依赖 Release 中的 `latest.yml` / `latest-mac.yml` / `latest-linux.yml`；`release.yml` 的 artifact-path 使用 `release/latest*.yml`（避免把 `builder-debug.yml` 也上传）。
