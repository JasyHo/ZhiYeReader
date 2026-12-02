const { packager } = require('@electron/packager');
const { resolve } = require('node:path');
const { version } = require('../package.json');

packager({
  dir: resolve(__dirname,'..'), name: 'ZhiYeReader', platform: 'win32', arch: 'x64',
  electronVersion: require('electron/package.json').version, out: resolve(__dirname,'..','release',version),
  electronZipDir: process.env.ZHIYE_ELECTRON_ZIP_DIR || undefined,
  overwrite: process.argv.includes('--overwrite'),
  asar: true, prune: true, ignore: [/^\/release/u,/^\/tests/u,/^\/test-results/u,/^\/src/u,/^\/scripts/u,/^\/docs/u,/^\/book-sources/u,/^\/\.git/u,/^\/\.local-tools/u,/^\/\.env(?:\.|$)/u],
  win32metadata: { FileDescription: '纸页桌面阅读器', ProductName: '纸页阅读器' }
}).then(paths=>console.log(paths.join('\n'))).catch(error=>{console.error(error);process.exitCode=1;});
