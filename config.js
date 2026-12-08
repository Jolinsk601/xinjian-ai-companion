const RuntimeConfig = {
  values: {
    minReadSeconds: 45,
    minValidTurns: 3,
    freeDailyRequestLimit: 10,
    memberDailyRequestLimit: 80,
    freeMemorySlots: 5,
    memberMemorySlots: 25
  },

  async load() {
    try {
      const response = await fetch("/api/config", { cache: "no-store" });
      if (response.ok) this.values = Object.assign({}, this.values, await response.json());
    } catch (error) { /* 使用安全默认值 */ }
    return this.values;
  }
};
