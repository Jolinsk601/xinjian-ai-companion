const fs = require("node:fs");
const path = require("node:path");
const { DATA_FILES, createBackup, sha256 } = require("./backup");

function writeAtomicSync(targetPath, buffer) {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(tmpPath, "w", 0o600);
  try {
    fs.writeFileSync(fd, buffer);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, targetPath);
}

function restoreBackup(options = {}) {
  const projectRoot = path.resolve(__dirname, "..", "..");
  const dataDir = path.resolve(options.dataDir || path.join(projectRoot, "server", "data"));
  const backupRoot = path.resolve(options.backupRoot || path.join(projectRoot, "backups"));
  const backupDir = path.resolve(String(options.backupDir || ""));

  if (!options.backupDir || !fs.existsSync(backupDir)) {
    throw Object.assign(new Error("指定的备份目录不存在"), { code: "backup_not_found" });
  }

  const manifestPath = path.join(backupDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw Object.assign(new Error("备份目录缺少 manifest.json"), { code: "invalid_backup_manifest" });
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const verifiedBuffers = [];

  for (const item of Array.isArray(manifest.files) ? manifest.files : []) {
    if (!DATA_FILES.includes(item.name)) {
      throw Object.assign(new Error(`未知备份文件：${item.name}`), { code: "invalid_backup_file" });
    }
    const filePath = path.join(backupDir, item.name);
    if (!fs.existsSync(filePath)) {
      throw Object.assign(new Error(`备份文件缺失：${item.name}`), { code: "missing_backup_file" });
    }
    const content = fs.readFileSync(filePath);
    if (sha256(content) !== item.sha256) {
      throw Object.assign(new Error(`备份文件校验失败：${item.name}`), { code: "backup_checksum_mismatch" });
    }
    verifiedBuffers.push({ name: item.name, content });
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const hasExistingData = DATA_FILES.some(name => fs.existsSync(path.join(dataDir, name)));
  let preRestoreDir = null;
  if (hasExistingData) {
    try {
      preRestoreDir = createBackup({ dataDir, backupRoot, prefix: "pre-restore" }).backupDir;
    } catch {
      /* 当前目录包含损坏文件时跳过预备份，直接恢复干净快照 */
    }
  }

  for (const { name, content } of verifiedBuffers) {
    writeAtomicSync(path.join(dataDir, name), content);
  }

  return {
    restoredFiles: verifiedBuffers.map(item => item.name),
    preRestoreDir
  };
}

if (require.main === module) {
  const targetArg = process.argv[2];
  if (!targetArg) {
    console.error("用法：npm run restore -- <备份目录路径>");
    process.exit(1);
  }
  const result = restoreBackup({ backupDir: targetArg });
  console.log(`恢复完成：共恢复 ${result.restoredFiles.length} 个文件（${result.restoredFiles.join(", ") || "空快照"}）`);
}

module.exports = { restoreBackup };
