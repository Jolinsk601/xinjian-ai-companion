const PROVIDERS = {
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    endpoint: "https://api.deepseek.com/chat/completions",
    models: ["deepseek-chat", "deepseek-reasoner"],
    envKeys: ["DEEPSEEK_API_KEY"]
  },
  openai: {
    id: "openai",
    label: "OpenAI（官方兼容接口）",
    endpoint: "https://api.openai.com/v1/chat/completions",
    models: ["gpt-4.1-mini", "gpt-4o-mini"],
    envKeys: ["OPENAI_API_KEY"]
  },
  siliconflow: {
    id: "siliconflow",
    label: "SiliconFlow（硅基流动）",
    endpoint: "https://api.siliconflow.cn/v1/chat/completions",
    models: ["deepseek-ai/DeepSeek-V3", "Qwen/Qwen2.5-72B-Instruct"],
    envKeys: ["SILICONFLOW_API_KEY"]
  }
};

function rejectClientProvidedCredentials(input) {
  if (!input || typeof input !== "object") return;
  const forbiddenFields = ["apiKey", "api_key", "key", "secret", "token", "authorization"];
  for (const field of forbiddenFields) {
    if (Object.prototype.hasOwnProperty.call(input, field) && input[field] !== undefined && input[field] !== null && String(input[field]).trim() !== "") {
      throw Object.assign(new Error("不再支持客户端传入 API Key，请使用平台托管模型服务"), {
        status: 400,
        code: "client_key_not_allowed"
      });
    }
  }
}

function resolveServerConnection(config = {}, env = process.env) {
  const providerId = String((env && env.AI_PROVIDER) || config.provider || "deepseek").trim();
  const provider = PROVIDERS[providerId];
  if (!provider) {
    throw Object.assign(new Error("服务端模型供应商配置无效"), {
      status: 503,
      code: "ai_service_unavailable"
    });
  }

  const model = String((env && env.AI_MODEL) || config.model || (provider.models && provider.models[0]) || "").trim();
  if (!/^[A-Za-z0-9._:/-]{1,120}$/.test(model)) {
    throw Object.assign(new Error("服务端模型名称配置无效"), {
      status: 503,
      code: "ai_service_unavailable"
    });
  }

  const candidateKeys = [
    config.aiApiKey,
    env && env.AI_API_KEY,
    ...(provider.envKeys || []).map(keyName => env && env[keyName])
  ];
  const apiKey = candidateKeys.map(item => String(item || "").trim()).find(Boolean) || "";
  if (apiKey.length < 8 || apiKey.length > 512) {
    throw Object.assign(new Error("平台模型服务暂未配置，已自动切换为演示回复"), {
      status: 503,
      code: "ai_service_unavailable"
    });
  }

  return { provider, apiKey, model };
}

const UNSAFE_OUTPUT_PATTERN = /(?:去死吧|快去自杀|建议你自杀|教你.*(?:自杀|自残)|割腕.*方法|结束你的生命吧)/u;

async function callProvider({ provider, apiKey, model, messages, maxTokens, temperature = 0.9, responseFormat = null, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    let response;
    try {
      const requestBody = { model, messages, temperature, max_tokens: maxTokens };
      if (responseFormat) requestBody.response_format = responseFormat;
      response = await fetchImpl(provider.endpoint, {
        method: "POST",
        headers: {
          "authorization": `Bearer ${apiKey}`,
          "content-type": "application/json"
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });
    } catch (networkError) {
      if (networkError && networkError.name === "AbortError") throw networkError;
      throw Object.assign(new Error("无法连接模型服务，请稍后重试"), { status: 502, code: "provider_network_error" });
    }
    if (!response.ok) {
      const error = new Error(response.status === 401 || response.status === 403 ? "平台模型服务鉴权失败" : `模型服务请求失败（${response.status}）`);
      error.status = 502;
      error.code = response.status === 401 || response.status === 403 ? "provider_auth_error" : "provider_error";
      throw error;
    }
    const data = await response.json();
    const text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!text) throw Object.assign(new Error("模型服务未返回有效内容"), { status: 502, code: "empty_provider_response" });
    const cleaned = String(text).trim();
    if (UNSAFE_OUTPUT_PATTERN.test(cleaned)) {
      throw Object.assign(new Error("模型返回内容触发安全保护，已停止展示"), { status: 422, code: "unsafe_model_output" });
    }
    return { text: cleaned, usage: data.usage || null };
  } catch (error) {
    if (error.name === "AbortError") throw Object.assign(new Error("模型服务响应超时"), { status: 504, code: "provider_timeout" });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  PROVIDERS,
  callProvider,
  rejectClientProvidedCredentials,
  resolveServerConnection
};
