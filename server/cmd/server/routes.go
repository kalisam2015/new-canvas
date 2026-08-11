package main

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

func (a *app) router() *gin.Engine {
	router := gin.New()
	router.Use(gin.Logger(), gin.Recovery())
	router.GET("/health", func(c *gin.Context) { c.Status(http.StatusNoContent) })

	router.GET("/api/setup", a.setupStatus)
	router.POST("/api/setup", a.setup)

	auth := router.Group("/api/auth")
	auth.POST("/register", a.register)
	auth.POST("/login", a.login)
	auth.GET("/settings", a.publicAuthSettings)
	auth.POST("/email-code", a.sendEmailVerificationCode)
	auth.POST("/logout", a.logout)
	auth.GET("/me", a.me)
	auth.PATCH("/profile", a.updateProfile)
	auth.PATCH("/password", a.changePassword)
	auth.GET("/preferences", a.getUserPreferences)
	auth.PATCH("/preferences", a.updateUserPreferences)

	billing := router.Group("/api/billing")
	billing.GET("/mode", a.billingMode)
	billing.GET("/summary", a.billingSummary)
	billing.GET("/ledger", a.listCreditLedger)
	billing.GET("/generation-orders", a.listGenerationOrders)
	billing.GET("/generation-orders/:id", a.getGenerationOrder)
	billing.GET("/generation-orders/:id/events", a.listGenerationEvents)
	billing.GET("/generation-ready", a.generationReady)
	billing.GET("/feature-access", a.featureAccess)
	billing.POST("/image-feature-orders", a.startImageFeatureOrder)
	billing.POST("/image-feature-orders/:id/complete", a.completeImageFeatureOrder)
	billing.GET("/recharge-packages", a.listRechargePackages)
	billing.POST("/recharge-orders", a.createRechargeOrder)
	billing.GET("/recharge-orders/:id", a.getRechargeOrder)

	router.GET("/api/payments/epay/notify", a.epayNotify)
	router.POST("/api/payments/epay/notify", a.epayNotify)
	router.GET("/api/payments/epay/return", a.epayReturn)

	generation := router.Group("/api/generations")
	generation.POST("/:capability/proxy", a.proxyGeneration)
	generation.GET("/:capability/proxy", a.proxyGeneration)
	generation.DELETE("/:capability/proxy", a.proxyGeneration)
	router.POST("/api/media/transcriptions", a.transcribeMedia)
	router.GET("/api/platform/models", a.platformModels)
	router.GET("/api/prompt-sources", a.listPromptSources)
	router.GET("/api/prompt-sources/:id/prompts", a.listPromptSourceItems)
	router.GET("/api/prompts", a.listPrompts)
	router.GET("/api/system-prompts", a.listSystemPromptTemplates)

	admin := router.Group("/api/admin")
	admin.GET("/users", a.listAdminUsers)
	admin.GET("/credit-ledger", a.listAdminCreditLedger)
	admin.GET("/generation-orders", a.listAdminGenerationOrders)
	admin.GET("/generation-orders/:id/events", a.listAdminGenerationEvents)
	admin.GET("/audit-logs", a.listAdminAuditLogs)
	admin.GET("/system-settings", a.getAdminSystemSettings)
	admin.PATCH("/system-settings", a.updateAdminSystemSettings)
	admin.PATCH("/users/:id", a.updateAdminUser)
	admin.GET("/image-feature-prices", a.listImageFeaturePricing)
	admin.POST("/image-feature-prices", a.createImageFeaturePricing)
	admin.PATCH("/image-feature-prices/:feature", a.updateImageFeaturePricing)
	admin.GET("/channels", a.listAdminChannels)
	admin.GET("/channel-types", a.listAdminChannelTypes)
	admin.POST("/channels", a.createAdminChannel)
	admin.PATCH("/channels/:id", a.updateAdminChannel)
	admin.POST("/channels/:id/test", a.testAdminChannel)
	admin.DELETE("/channels/:id", a.deleteAdminChannel)
	admin.GET("/prompt-sources", a.listAdminPromptSources)
	admin.POST("/prompt-sources", a.createAdminPromptSource)
	admin.PATCH("/prompt-sources/:id", a.updateAdminPromptSource)
	admin.DELETE("/prompt-sources/:id", a.deleteAdminPromptSource)
	admin.POST("/prompt-sources/:id/refresh", a.refreshAdminPromptSource)
	admin.POST("/prompt-source-refresh", a.refreshAllAdminPromptSources)
	admin.GET("/prompt-sources/:id/prompts", a.listAdminPromptSourceItems)
	admin.GET("/system-prompts", a.listAdminSystemPromptTemplates)
	admin.PATCH("/system-prompts/:key", a.updateAdminSystemPromptTemplate)

	return router
}
