const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { resolve } = require('node:path');
process.chdir(resolve(__dirname, '..'));
const version = require('../package.json').version;
const tag = process.argv[2];
if (tag !== 'v' + version || !/^v\d+\.\d+\.\d+$/u.test(tag)) throw new Error('标签必须与 package.json 版本一致');
const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim();
if (git(['status', '--porcelain'])) throw new Error('工作区必须干净');
if (git(['cat-file', '-t', tag]) !== 'tag') throw new Error('发布必须使用 annotated tag');
execFileSync('git', ['merge-base', '--is-ancestor', git([ 'rev-parse', 'HEAD']), 'origin/main']);
if (git(['rev-parse', tag + '^{commit}']) !== git(['rev-parse', 'HEAD'])) throw new Error('请先切换到待发布标签');
const changelog = fs.readFileSync('CHANGELOG.md', 'utf8');
if (!changelog.split(/\r?\n/u).some(line => line.startsWith('## ' + version + '（') && !line.includes('未发布'))) {
  throw new Error('CHANGELOG 必须写明本次发布日期并移除“未发布”');
}
console.log('PASS 发布标签、版本、CHANGELOG 与 main 历史一致');
