const Validation = {
  normalize(text) {
    return String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
  },

  isValidTurn(text, previousTexts = []) {
    const normalized = this.normalize(text);
    if (normalized.length < 4) return false;
    if (!/[\p{L}\p{N}]/u.test(normalized)) return false;
    return !previousTexts.some(previous => this.normalize(previous) === normalized);
  },

  goalMet(chapter, texts) {
    if (!chapter || !chapter.goal || !chapter.goal.keywords) return false;
    const joined = texts.map(text => this.normalize(text)).join(" ");
    return chapter.goal.keywords.some(keyword => joined.includes(this.normalize(keyword)));
  }
};
