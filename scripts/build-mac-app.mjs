#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') {
  console.error('Commonplace.app can only be built on macOS.');
  process.exit(1);
}

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
const args = new Set(process.argv.slice(2));
const shouldInstall = args.has('--install');
const skipNextBuild = args.has('--skip-next-build');

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, {
    cwd: rootDir,
    stdio: 'inherit',
    ...options,
  });
  if (result.status !== 0) {
    console.error(`Command failed: ${cmd} ${cmdArgs.join(' ')}`);
    process.exit(result.status ?? 1);
  }
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

// 1. Ensure production Next.js build exists (unless explicitly skipped and already present)
const buildIdPath = join(rootDir, '.next', 'BUILD_ID');
if (!skipNextBuild || !existsSync(buildIdPath)) {
  console.log('Building Commonplace production bundle...');
  run('npm', ['run', 'build']);
  // Drop large webpack build cache (~500 MB) once the production output is built
  rmSync(join(rootDir, '.next', 'cache'), { recursive: true, force: true });
} else {
  console.log('Reusing existing .next production build.');
}

// 2. Prepare app bundle directories in dist/Commonplace.app
const distDir = join(rootDir, 'dist');
const appDir = join(distDir, 'Commonplace.app');
const contentsDir = join(appDir, 'Contents');
const macosDir = join(contentsDir, 'MacOS');
const resourcesDir = join(contentsDir, 'Resources');

rmSync(appDir, { recursive: true, force: true });
mkdirSync(macosDir, { recursive: true });
mkdirSync(resourcesDir, { recursive: true });

// 3. Compile native Swift WKWebView launcher
const swiftSource = join(rootDir, 'macos', 'CommonplaceApp.swift');
const binaryPath = join(macosDir, 'Commonplace');
console.log('Compiling native macOS wrapper...');
run('swiftc', [
  '-O',
  '-framework', 'AppKit',
  '-framework', 'WebKit',
  swiftSource,
  '-o', binaryPath,
]);

// 4. Generate AppIcon.icns (from assets/app-icon.png if provided, else built-in vector fallback)
const customIconCandidates = [
  join(rootDir, 'assets', 'app-icon.png'),
  join(rootDir, 'assets', 'app-icon.jpg'),
  join(rootDir, 'assets', 'app-icon.webp'),
];
const customIconPath = customIconCandidates.find(candidate => existsSync(candidate)) ?? null;
const workDir = mkdtempSync(join(tmpdir(), 'commonplace-icon-'));

try {
  const masterPng = join(workDir, 'icon-1024.png');
  const iconScript = join(rootDir, 'macos', 'render-icon.swift');
  if (customIconPath) {
    console.log(`Building macOS icon from ${customIconPath}...`);
    run('swift', [iconScript, masterPng, customIconPath]);
  } else {
    console.log('Building default macOS icon (drop a 1024x1024 PNG at assets/app-icon.png to customize)...');
    run('swift', [iconScript, masterPng]);
  }

  const iconsetDir = join(workDir, 'AppIcon.iconset');
  mkdirSync(iconsetDir, { recursive: true });

  const iconSpecs = [
    ['icon_16x16.png', 16],
    ['icon_16x16@2x.png', 32],
    ['icon_32x32.png', 32],
    ['icon_32x32@2x.png', 64],
    ['icon_128x128.png', 128],
    ['icon_128x128@2x.png', 256],
    ['icon_256x256.png', 256],
    ['icon_256x256@2x.png', 512],
    ['icon_512x512.png', 512],
    ['icon_512x512@2x.png', 1024],
  ];

  for (const [filename, px] of iconSpecs) {
    const out = join(iconsetDir, filename);
    if (px === 1024) {
      cpSync(masterPng, out);
    } else {
      run('sips', ['-z', String(px), String(px), masterPng, '--out', out], { stdio: 'pipe' });
    }
  }

  const icnsPath = join(resourcesDir, 'AppIcon.icns');
  run('iconutil', ['-c', 'icns', iconsetDir, '-o', icnsPath]);
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

// 5. Write Info.plist with absolute repo & Node paths so Spotlight/Dock launches always find Node
const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Commonplace</string>
  <key>CFBundleExecutable</key>
  <string>Commonplace</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>local.commonplace.desktop</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Commonplace</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${escapeXml(pkg.version)}</string>
  <key>CFBundleVersion</key>
  <string>${escapeXml(pkg.version)}</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.education</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
  <key>CommonplaceProjectDir</key>
  <string>${escapeXml(rootDir)}</string>
  <key>CommonplaceNodePath</key>
  <string>${escapeXml(process.execPath)}</string>
</dict>
</plist>
`;
writeFileSync(join(contentsDir, 'Info.plist'), infoPlist, 'utf8');

// 6. Ad-hoc sign so macOS LaunchServices accepts the local bundle smoothly
run('codesign', ['--force', '--deep', '--sign', '-', appDir]);
console.log(`Built ${appDir}`);

// 7. Optionally install into ~/Applications/Commonplace.app
if (shouldInstall) {
  const userAppsDir = join(homedir(), 'Applications');
  const targetApp = join(userAppsDir, 'Commonplace.app');
  mkdirSync(userAppsDir, { recursive: true });
  rmSync(targetApp, { recursive: true, force: true });
  cpSync(appDir, targetApp, { recursive: true });
  run('codesign', ['--force', '--deep', '--sign', '-', targetApp]);
  const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  if (existsSync(lsregister)) {
    spawnSync(lsregister, ['-f', targetApp], { stdio: 'ignore' });
  }
  rmSync(distDir, { recursive: true, force: true });
  console.log(`Installed ${targetApp}`);
}
