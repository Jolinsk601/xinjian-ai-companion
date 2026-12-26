const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function createStorage(options = {}) {
  const dataDir = path.resolve(options.dataDir || path.join(__dirname, "..", "data"));
  const maxEvents = Number.isInteger(options.maxEvents) && options.maxEvents > 0 ? options.maxEvents : 20000;
  const maxEventBytes = Number.isInteger(options.maxEventBytes) && options.maxEventBytes > 0 ? options.maxEventBytes : 5 * 1024 * 1024;
  const maxLineBytes = Number.isInteger(options.maxLineBytes) && options.maxLineBytes > 0 ? options.maxLineBytes : 4096;

  fs.mkdirSync(dataDir, { recursive: true });

  let writeQueue = Promise.resolve();
  let tempSeq = 0;

  function resolveFile(name) {
    const safeName = path.basename(String(name));
    return path.join(dataDir, safeName);
  }

  function enqueue(operation) {
    const next = writeQueue.then(operation, operation);
    writeQueue = next.catch(() => {});
    return next;
  }

  async function writeAtomicRaw(filePath, content) {
    tempSeq += 1;
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${tempSeq}.tmp`;
    const handle = await fsp.open(tmpPath, "w", 0o600);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fsp.rename(tmpPath, filePath);
  }

  function quarantineCorruptSync(filePath) {
    try {
      const corruptPath = `${filePath}.corrupt.${Date.now()}`;
      fs.renameSync(filePath, corruptPath);
    } catch {
      /* 忽略隔离失败，继续走备份或默认恢复 */
    }
  }

  function readJsonSync(name, fallback = {}) {
    const filePath = resolveFile(name);
    const bakPath = `${filePath}.bak`;

    if (fs.existsSync(filePath)) {
      try {
        return JSON.parse(fs.readFileSync(filePath, "utf8"));
      } catch {
        quarantineCorruptSync(filePath);
      }
    }

    if (fs.existsSync(bakPath)) {
      try {
        const recovered = JSON.parse(fs.readFileSync(bakPath, "utf8"));
        fs.copyFileSync(bakPath, filePath);
        return recovered;
      } catch {
        quarantineCorruptSync(bakPath);
      }
    }

    return clone(fallback);
  }

  function writeJsonAtomic(name, data) {
    const filePath = resolveFile(name);
    const bakPath = `${filePath}.bak`;
    const serialized = `${JSON.stringify(data, null, 2)}\n`;

    return enqueue(async () => {
      if (fs.existsSync(filePath)) {
        try {
          JSON.parse(await fsp.readFile(filePath, "utf8"));
          await writeAtomicRaw(bakPath, await fsp.readFile(filePath, "utf8"));
        } catch {
          /* 当前文件已损坏时不覆盖有效 .bak */
        }
      }
      await writeAtomicRaw(filePath, serialized);
    });
  }

  // 仅用于启动阶段的一次性数据迁移（此时异步写队列尚未开始工作）。
  function writeJsonSync(name, data) {
    const filePath = resolveFile(name);
    const bakPath = `${filePath}.bak`;
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    if (fs.existsSync(filePath)) {
      try {
        JSON.parse(fs.readFileSync(filePath, "utf8"));
        fs.copyFileSync(filePath, bakPath);
      } catch {
        /* 当前文件已损坏时不覆盖有效 .bak */
      }
    }
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${tempSeq += 1}.sync.tmp`;
    const fd = fs.openSync(tmpPath, "w", 0o600);
    try {
      fs.writeFileSync(fd, serialized, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, filePath);
  }

  function parseJsonlContent(raw) {
    const records = [];
    for (const line of String(raw || "").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        records.push(JSON.parse(trimmed));
      } catch {
        /* 跳过异常断电可能遗留的半行损坏记录 */
      }
    }
    return records;
  }

  function readJsonlSync(name) {
    const filePath = resolveFile(name);
    const bakPath = `${filePath}.bak`;
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = parseJsonlContent(raw);
      if (parsed.length > 0 || !raw.trim()) return parsed;
      quarantineCorruptSync(filePath);
    }
    if (fs.existsSync(bakPath)) {
      const recovered = parseJsonlContent(fs.readFileSync(bakPath, "utf8"));
      if (recovered.length > 0) {
        fs.copyFileSync(bakPath, filePath);
        return recovered;
      }
    }
    return [];
  }

  function trimLinesToCapacity(lines) {
    const recent = lines.slice(-maxEvents);
    const kept = [];
    let totalBytes = 0;
    for (let index = recent.length - 1; index >= 0; index -= 1) {
      const lineBytes = Buffer.byteLength(recent[index], "utf8") + 1;
      if (totalBytes + lineBytes > maxEventBytes && kept.length > 0) break;
      kept.push(recent[index]);
      totalBytes += lineBytes;
    }
    return kept.reverse();
  }

  function appendJsonl(name, record) {
    const filePath = resolveFile(name);
    const bakPath = `${filePath}.bak`;
    const line = JSON.stringify(record);
    const lineBytes = Buffer.byteLength(line, "utf8");
    if (lineBytes > maxLineBytes) {
      return Promise.reject(Object.assign(new Error("单条事件超出容量限制"), { status: 413, code: "event_too_large" }));
    }

    return enqueue(async () => {
      await fsp.appendFile(filePath, `${line}\n`, { encoding: "utf8", mode: 0o600 });
      const stat = await fsp.stat(filePath);
      const raw = await fsp.readFile(filePath, "utf8");
      const validLines = raw
        .split("\n")
        .map(item => item.trim())
        .filter(item => {
          if (!item) return false;
          try { JSON.parse(item); return true; } catch { return false; }
        });

      if (validLines.length > maxEvents || stat.size > maxEventBytes) {
        const trimmed = trimLinesToCapacity(validLines);
        const payload = trimmed.length ? `${trimmed.join("\n")}\n` : "";
        await writeAtomicRaw(bakPath, payload);
        await writeAtomicRaw(filePath, payload);
      }
    });
  }

  function replaceJsonAndBackup(name, data) {
    const filePath = resolveFile(name);
    const payload = `${JSON.stringify(data, null, 2)}\n`;
    return enqueue(async () => {
      await writeAtomicRaw(filePath, payload);
      await writeAtomicRaw(`${filePath}.bak`, payload);
    });
  }

  function filterJsonlAndBackup(name, predicate) {
    const filePath = resolveFile(name);
    return enqueue(async () => {
      let raw = fs.existsSync(filePath) ? await fsp.readFile(filePath, "utf8") : "";
      if (!fs.existsSync(filePath) || (raw.trim() && !parseJsonlContent(raw).length)) {
        const backupPath = `${filePath}.bak`;
        if (fs.existsSync(backupPath)) raw = await fsp.readFile(backupPath, "utf8");
      }
      const records = parseJsonlContent(raw).filter(predicate);
      const payload = records.map(item => JSON.stringify(item)).join("\n") + (records.length ? "\n" : "");
      await writeAtomicRaw(filePath, payload);
      await writeAtomicRaw(`${filePath}.bak`, payload);
    });
  }

  function replaceJsonlAndBackup(name, records) {
    const filePath = resolveFile(name);
    const payload = records.map(item => JSON.stringify(item)).join("\n") + (records.length ? "\n" : "");
    return enqueue(async () => {
      await writeAtomicRaw(filePath, payload);
      await writeAtomicRaw(`${filePath}.bak`, payload);
    });
  }

  function flush() {
    return writeQueue;
  }

  return {
    dataDir,
    maxEvents,
    maxEventBytes,
    maxLineBytes,
    resolveFile,
    readJsonSync,
    writeJsonAtomic,
    writeJsonSync,
    readJsonlSync,
    appendJsonl,
    replaceJsonAndBackup,
    replaceJsonlAndBackup,
    filterJsonlAndBackup,
    flush
  };
}

module.exports = { createStorage };
