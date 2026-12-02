const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { resolve, join, basename } = require('node:path');
const asar = require('@electron/asar');
const root = resolve(__dirname, '..');
process.chdir(root);

async function hash(path) {
  const h = createHash('sha256');
  for await (const chunk of fs.createReadStream(path)) h.update(chunk);
  return h.digest('hex');
}

async function main() {
  const version = process.argv[2] || require('../package.json').version;
  if (!/^\d+\.\d+\.\d+$/u.test(version)) throw new Error('版本格式应为 X.Y.Z');
  const source = resolve(process.argv[3] || join('release', version, 'ZhiYeReader-win32-x64'));
  if (basename(source) !== 'ZhiYeReader-win32-x64') throw new Error('发布目录名不正确');
  const app = join(source, 'resources', 'app.asar');
  const packaged = JSON.parse(asar.extractFile(app, 'package.json').toString('utf8'));
  if (packaged.name !== 'zhiye-reader' || packaged.version !== version) throw new Error('发布包内版本号不符');
  for (const path of asar.listPackage(app)) {
    if (/\.(sqlite(?:[.-].*)?|db|bak)$/iu.test(path) || /(?:^|[\\/])\.env(?:\.|$)/u.test(path)) {
      throw new Error('发布包疑似包含用户数据或环境配置：' + path);
    }
  }
  const output = join(root, 'release', 'uploads', version);
  fs.mkdirSync(output, { recursive: true });
  const name = `ZhiYeReader-${version}-win32-x64.zip`;
  const archive = join(output, name);
  if (fs.existsSync(archive) || fs.existsSync(join(output, 'manifest.json'))) {
    throw new Error('输出已存在；为避免覆盖，请先检查 release/uploads/' + version);
  }
  if (process.platform !== 'win32') throw new Error('请在 Windows 上创建发布包');
  const quote = s => "'" + s.replaceAll("'", "''") + "'";
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$ErrorActionPreference='Stop'; Compress-Archive -LiteralPath ${quote(source)} -DestinationPath ${quote(archive)} -CompressionLevel Optimal`],
  { stdio: 'inherit' });
  const manifest = {
    version, platform: 'win32-x64', archive: name, bytes: fs.statSync(archive).size,
    sha256: await hash(archive), appAsarSha256: await hash(app),
    executableSha256: await hash(join(source, 'ZhiYeReader.exe')),
  };
  fs.writeFileSync(join(output, name + '.sha256'), `${manifest.sha256}  ${name}\n`);
  fs.writeFileSync(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify(manifest));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
