const PROVIDERS = {
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    endpoint: "https://api.deepseek.com/chat/completions",
    models: ["deepseek-chat", "deepseek-reasoner"]
  },
  openai: {
    id: "openai",
    label: "OpenAI（官方兼容接口）",
    endpoint: "https://api.openai.com/v1/chat/completions",
    models: ["gpt-4.1-mini", "gpt-4o-mini"]
  },
  siliconflow: {
    id: "siliconflow",
    label: "SiliconFlow（硅基流动）",
    endpoint: "https://api.siliconflow.cn/v1/chat/completions",
    models: ["deepseek-ai/DeepSeek-V3", "Qwen/Qwen2.5-72B-Instruct"]
  }
};

function publicProviders() {
  return Object.values(PROVIDERS).map(({ id, label, models }) => ({ id, label, models }));
}

function validateConnection(input) {
  const provider = PROVIDERS[input && input.provider];
  if (!provider) throw Object.assign(new Error("不支持的模型供应商"), { status: 400, code: "invalid_provider" });
  const apiKey = String(input.apiKey || "").trim();
  const model = String(input.model || "").trim();
  if (apiKey.length < 8 || apiKey.length > 512) throw Object.assign(new Error("API Key 格式无效"), { status: 400, code: "invalid_api_key" });
  if (!/^[A-Za-z0-9._:/-]{1,120}$/.test(model)) throw Object.assign(new Error("模型名称格式无效"), { status: 400, code: "invalid_model" });
  return { provider, apiKey, model };
}

async function callProvider({ provider, apiKey, model, messages, maxTokens, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetchImpl(provider.endpoint, {
      method: "POST",
      headers: {
        "authorization": `Bearer ${apiKey}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ model, messages, temperature: 0.9, max_tokens: maxTokens }),
      signal: controller.signal
    });
    if (!response.ok) {
      const error = new Error(response.status === 401 || response.status === 403 ? "API Key 无效或无权限" : `模型服务请求失败（${response.status}）`);
      error.status = 502;
      error.code = "provider_error";
      throw error;
    }
    const data = await response.json();
    const text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!text) throw Object.assign(new Error("模型服务未返回有效内容"), { status: 502, code: "empty_provider_response" });
    return { text: String(text).trim(), usage: data.usage || null };
  } catch (error) {
    if (error.name === "AbortError") throw Object.assign(new Error("模型服务响应超时"), { status: 504, code: "provider_timeout" });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { PROVIDERS, callProvider, publicProviders, validateConnection };
