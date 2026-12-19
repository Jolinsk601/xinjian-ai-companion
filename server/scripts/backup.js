const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DATA_FILES = ["events.jsonl", "usage.json", "custom-chapters.json", "memories.json", "membership.json"];

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function validateFileContent(name, rawText) {
  if (name.endsWith(".json")) {
    JSON.parse(rawText);
    return;
  }
  if (name.endsWith(".jsonl")) {
    for (const line of rawText.split("\n")) {
      const trimmed = line.trim();
      if (trimmed) JSON.parse(trimmed);
    }
  }
}

function stampName(prefix = "backup") {
  const iso = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const rand = crypto.randomBytes(2).toString("hex");
  return `${prefix}-${iso}-${rand}`;
}

function createBackup(options = {}) {
  const projectRoot = path.resolve(__dirname, "..", "..");
  const dataDir = path.resolve(options.dataDir || path.join(projectRoot, "server", "data"));
  const backupRoot = path.resolve(options.backupRoot || path.join(projectRoot, "backups"));
  const keep = Number.isInteger(options.keep) && options.keep > 0 ? options.keep : 14;
  const prefix = options.prefix || "backup";

  fs.mkdirSync(backupRoot, { recursive: true });
  const backupDir = path.join(backupRoot, stampName(prefix));
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

  const files = [];
  for (const name of DATA_FILES) {
    const srcPath = path.join(dataDir, name);
    if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) continue;
    const content = fs.readFileSync(srcPath);
    validateFileContent(name, content.toString("utf8"));
    const dstPath = path.join(backupDir, name);
    fs.writeFileSync(dstPath, content, { mode: 0o600 });
    files.push({
      name,
      bytes: content.length,
      sha256: sha256(content)
    });
  }

  const manifest = {
    schemaVersion: 1,
    createdAt: Date.now(),
    createdIso: new Date().toISOString(),
    files
  };
  fs.writeFileSync(path.join(backupDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });

  if (prefix === "backup") {
    const existing = fs.readdirSync(backupRoot)
      .filter(entry => entry.startsWith("backup-"))
      .sort();
    if (existing.length > keep) {
      for (const oldEntry of existing.slice(0, existing.length - keep)) {
        fs.rmSync(path.join(backupRoot, oldEntry), { recursive: true, force: true });
      }
    }
  }

  return { backupDir, manifest };
}

if (require.main === module) {
  const keep = Number(process.env.KEEP_BACKUPS) || 14;
  const result = createBackup({ keep });
  console.log(`备份已完成：${result.backupDir}（共 ${result.manifest.files.length} 个数据文件）`);
}

module.exports = { DATA_FILES, createBackup, sha256 };
