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
	auth.POST("/logout", a.logout)
	auth.GET("/me", a.me)
	auth.PATCH("/profile", a.updateProfile)
	auth.PATCH("/password", a.changePassword)

	billing := router.Group("/api/billing")
	billing.GET("/mode", a.billingMode)
	billing.GET("/summary", a.billingSummary)
	billing.GET("/ledger", a.listCreditLedger)
	billing.GET("/generation-orders", a.listGenerationOrders)
	billing.GET("/generation-orders/:id/events", a.listGenerationEvents)
	billing.POST("/generation-access", a.generationAccess)

	generation := router.Group("/api/generations")
	generation.POST("/:capability/proxy", a.proxyGeneration)
	generation.GET("/:capability/proxy", a.proxyGeneration)
	generation.DELETE("/:capability/proxy", a.proxyGeneration)
	router.POST("/api/media/transcriptions", a.transcribeMedia)
	router.GET("/api/platform/models", a.platformModels)

	admin := router.Group("/api/admin")
	admin.GET("/users", a.listAdminUsers)
	admin.GET("/credit-ledger", a.listAdminCreditLedger)
	admin.GET("/generation-orders", a.listAdminGenerationOrders)
	admin.GET("/generation-orders/:id/events", a.listAdminGenerationEvents)
	admin.GET("/audit-logs", a.listAdminAuditLogs)
	admin.PATCH("/users/:id", a.updateAdminUser)
	admin.GET("/pricing-rules", a.listPricingRules)
	admin.POST("/pricing-rules", a.createPricingRule)
	admin.PATCH("/pricing-rules/:id", a.updatePricingRule)
	admin.DELETE("/pricing-rules/:id", a.deletePricingRule)
	admin.GET("/channels", a.listAdminChannels)
	admin.GET("/channel-types", a.listAdminChannelTypes)
	admin.POST("/channels", a.createAdminChannel)
	admin.PATCH("/channels/:id", a.updateAdminChannel)
	admin.POST("/channels/:id/test", a.testAdminChannel)
	admin.DELETE("/channels/:id", a.deleteAdminChannel)

	return router
}
