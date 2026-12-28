const fs = require("node:fs");
const path = require("node:path");
const { sha256 } = require("../scripts/backup");

function removeClientFromBackup(root, clientId) {
  if (!fs.existsSync(root)) return;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const manifestPath = path.join(dir, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    for (const item of manifest.files || []) {
      const file = path.join(dir, path.basename(item.name));
      if (!fs.existsSync(file)) continue;
      let data;
      if (item.name === "events.jsonl") {
        data = fs.readFileSync(file, "utf8").split("\n").filter(Boolean)
          .map(line => JSON.parse(line)).filter(event => event.clientId !== clientId);
        data = data.map(event => JSON.stringify(event)).join("\n") + (data.length ? "\n" : "");
      } else if (["usage.json", "custom-chapters.json", "memories.json", "membership.json"].includes(item.name)) {
        data = JSON.parse(fs.readFileSync(file, "utf8"));
        if (data.byClient) delete data.byClient[clientId];
        if (data.chapterCompletions) delete data.chapterCompletions[clientId];
        if (data.story) delete data.story[clientId];
        if (data.legacyStory) delete data.legacyStory[clientId];
        if (data.betaWallets) delete data.betaWallets[clientId];
        if (data.dailyRequests) {
          data.deletedRequestTotals = data.deletedRequestTotals || {};
          for (const [day, bucket] of Object.entries(data.dailyRequests)) {
            const used = Number(bucket[clientId]) || 0;
            if (used > 0) data.deletedRequestTotals[day] = (Number(data.deletedRequestTotals[day]) || 0) + used;
            delete bucket[clientId];
          }
        }
        if (data.redeemedCodes) {
          for (const [code, claim] of Object.entries(data.redeemedCodes)) {
            if (claim.clientId === clientId) data.redeemedCodes[code] = { redeemedAt: claim.redeemedAt };
          }
        }
        data = `${JSON.stringify(data, null, 2)}\n`;
      } else continue;
      const buffer = Buffer.from(data, "utf8");
      const temp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temp, buffer, { mode: 0o600 });
      fs.renameSync(temp, file);
      item.bytes = buffer.length;
      item.sha256 = sha256(buffer);
    }
    const temp = `${manifestPath}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, manifestPath);
  }
}

module.exports = { removeClientFromBackup };
