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
	{Value: "openai", Label: "OpenAI", Protocol: "openai", DefaultBaseURL: "https://api.openai.com/v1", Capabilities: []string{"text", "image", "audio", "video"}, Hint: "使用 OpenAI 兼容协议；连接 New API 时填写其中转地址的 /v1 根路径。", SupportsModelTest: true, RecommendedModels: []string{"gpt-5.4", "gpt-image-1.5", "gpt-4o-mini-tts", "sora-2"}, ModelOptions: []string{"gpt-5.4", "gpt-5.4-pro", "gpt-5.3-chat-latest", "gpt-5.2", "gpt-5.2-pro", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini", "gpt-image-1", "gpt-image-1-mini", "gpt-image-1.5", "chatgpt-image-latest", "gpt-4o-mini-tts", "tts-1", "tts-1-hd", "sora-2", "sora-2-pro", "doubao-seedance-1-0-pro-250528", "doubao-seedance-1-0-lite-t2v", "doubao-seedance-1-0-lite-i2v", "doubao-seedance-1-5-pro-251215", "doubao-seedance-2-0-260128", "doubao-seedance-2-0-fast-260128"}},
	{Value: "gemini", Label: "Gemini", Protocol: "gemini", DefaultBaseURL: "https://generativelanguage.googleapis.com/v1beta", Capabilities: []string{"text", "image"}, Hint: "使用 Gemini 原生 generateContent 协议。", SupportsModelTest: true, RecommendedModels: []string{"gemini-2.5-flash", "gemini-3.1-pro-preview", "gemini-3-pro-image-preview"}, ModelOptions: []string{"gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite", "gemini-3-flash-preview", "gemini-3-pro-preview", "gemini-3.1-pro-preview", "gemini-3.1-flash-lite-preview", "gemini-2.5-flash-image", "gemini-3-pro-image-preview", "gemini-3.1-flash-image-preview", "imagen-4.0-generate-001", "imagen-4.0-ultra-generate-001"}},
}

func findChannelType(value string) (channelTypeDefinition, bool) {
	for _, item := range channelTypeDefinitions {
		if item.Value == value {
			return item, true
		}
	}
	return channelTypeDefinition{}, false
}
