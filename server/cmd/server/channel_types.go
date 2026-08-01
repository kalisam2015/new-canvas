package main

type channelTypeDefinition struct {
	Value             string   `json:"value"`
	Label             string   `json:"label"`
	Protocol          string   `json:"protocol"`
	DefaultBaseURL    string   `json:"defaultBaseUrl"`
	Capabilities      []string `json:"capabilities"`
	Hint              string   `json:"hint"`
	SupportsModelTest bool     `json:"supportsModelTest"`
	RecommendedModels []string `json:"recommendedModels"`
	ModelOptions      []string `json:"modelOptions"`
}

var channelTypeDefinitions = []channelTypeDefinition{
	{Value: "openai", Label: "OpenAI", Protocol: "openai", DefaultBaseURL: "https://api.openai.com/v1", Capabilities: []string{"text", "video-analysis", "image", "audio", "video"}, Hint: "使用 OpenAI 兼容协议；连接 New API 时填写其中转地址的 /v1 根路径。支持视频输入的多模态模型可单独勾选视频理解。", SupportsModelTest: true, RecommendedModels: []string{"gpt-5.4", "gpt-image-1.5", "gpt-4o-mini-tts", "sora-2"}, ModelOptions: []string{"gpt-5.4", "gpt-5.4-pro", "gpt-5.3-chat-latest", "gpt-5.2", "gpt-5.2-pro", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini", "gpt-image-1", "gpt-image-1-mini", "gpt-image-1.5", "chatgpt-image-latest", "gpt-4o-mini-tts", "tts-1", "tts-1-hd", "sora-2", "sora-2-pro", "doubao-seedance-1-0-pro-250528", "doubao-seedance-1-0-lite-t2v", "doubao-seedance-1-0-lite-i2v", "doubao-seedance-1-5-pro-251215", "doubao-seedance-2-0-260128", "doubao-seedance-2-0-fast-260128"}},
	{Value: "gemini", Label: "Gemini", Protocol: "gemini", DefaultBaseURL: "https://generativelanguage.googleapis.com/v1beta", Capabilities: []string{"text", "image"}, Hint: "使用 Gemini 原生 generateContent 协议。", SupportsModelTest: true, RecommendedModels: []string{"gemini-2.5-flash", "gemini-3.1-pro-preview", "gemini-3-pro-image-preview"}, ModelOptions: []string{"gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite", "gemini-3-flash-preview", "gemini-3-pro-preview", "gemini-3.1-pro-preview", "gemini-3.1-flash-lite-preview", "gemini-2.5-flash-image", "gemini-3-pro-image-preview", "gemini-3.1-flash-image-preview", "imagen-4.0-generate-001", "imagen-4.0-ultra-generate-001"}},
	{Value: "seedance", Label: "Seedance", Protocol: "seedance", DefaultBaseURL: "https://ark.cn-beijing.volces.com/api/v3", Capabilities: []string{"video"}, Hint: "使用 Seedance 原生异步视频协议；填写对应服务的 api/v3 地址。", SupportsModelTest: false, RecommendedModels: []string{"doubao-seedance-2-0-260128", "doubao-seedance-2-0-fast-260128"}, ModelOptions: []string{"doubao-seedance-1-0-pro-250528", "doubao-seedance-1-0-lite-t2v", "doubao-seedance-1-0-lite-i2v", "doubao-seedance-1-5-pro-251215", "doubao-seedance-2-0-260128", "doubao-seedance-2-0-fast-260128"}},
	{Value: "ark", Label: "火山方舟", Protocol: "ark", DefaultBaseURL: "https://ark.cn-beijing.volces.com/api/v3", Capabilities: []string{"image", "video"}, Hint: "使用火山方舟原生生图与 Seedance 异步视频协议；填写官方 api/v3 地址。", SupportsModelTest: false, RecommendedModels: []string{"doubao-seedance-2-0-260128", "doubao-seedance-2-0-fast-260128"}, ModelOptions: []string{"doubao-seedance-1-0-pro-250528", "doubao-seedance-1-0-lite-t2v", "doubao-seedance-1-0-lite-i2v", "doubao-seedance-1-5-pro-251215", "doubao-seedance-2-0-260128", "doubao-seedance-2-0-fast-260128"}},
	{Value: "deepgram", Label: "Deepgram", Protocol: "deepgram", DefaultBaseURL: "https://api.deepgram.com/v1", Capabilities: []string{"transcription"}, Hint: "用于语音转写和逐字时间点识别；请求会在后端完成，密钥不会发送到浏览器。", SupportsModelTest: false, RecommendedModels: []string{"nova-3"}, ModelOptions: []string{"nova-3", "nova-2"}},
}

func findChannelType(value string) (channelTypeDefinition, bool) {
	for _, item := range channelTypeDefinitions {
		if item.Value == value {
			return item, true
		}
	}
	return channelTypeDefinition{}, false
}
