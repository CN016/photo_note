package httpapi

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/service"
)

// registerShootPlanRoutes 注册项目级拍摄策划读写、生成、重新匹配和问卷分享接口。
// 所有接口都从 Access Token 取得用户身份，项目 UUID 仅作为同一用户范围内的资源定位。
func registerShootPlanRoutes(routes *gin.RouterGroup, s *service.ProjectWorkflowService) {
	if s == nil {
		return
	}
	routes.GET("/projects/:business_id/shoot-plan", workflowHandler(true, http.StatusOK, func(ctx context.Context, user, id uuid.UUID, _ *gin.Context) (any, error) {
		return s.GetShootPlan(ctx, user, id)
	}))
	routes.PATCH("/projects/:business_id/shoot-plan", workflowHandler(true, http.StatusOK, func(ctx context.Context, user, id uuid.UUID, c *gin.Context) (any, error) {
		var input service.ShootPlanSaveInput
		if err := decodeJSON(c, &input); err != nil {
			return nil, err
		}
		return s.SaveShootPlan(ctx, user, id, input)
	}))
	routes.POST("/projects/:business_id/shoot-plan/generate", workflowHandler(true, http.StatusOK, func(ctx context.Context, user, id uuid.UUID, c *gin.Context) (any, error) {
		var input service.ShootPlanGenerateInput
		if err := decodeJSON(c, &input); err != nil {
			return nil, err
		}
		return s.GenerateShootPlan(ctx, user, id, input)
	}))
	routes.POST("/projects/:business_id/shoot-plan/references", workflowHandler(true, http.StatusOK, func(ctx context.Context, user, id uuid.UUID, c *gin.Context) (any, error) {
		var input service.ShootPlanMatchInput
		if err := decodeJSON(c, &input); err != nil {
			return nil, err
		}
		items, err := s.RefreshShootPlanReferences(ctx, user, id, input)
		return gin.H{"items": items}, err
	}))
	routes.POST("/projects/:business_id/shoot-plan/share", workflowHandler(true, http.StatusCreated, func(ctx context.Context, user, id uuid.UUID, c *gin.Context) (any, error) {
		var input service.ShootPlanShareInput
		if err := decodeJSON(c, &input); err != nil {
			return nil, err
		}
		return s.CreateShootPlanQuestionnaireShare(ctx, user, id, input)
	}))
	routes.DELETE("/projects/:business_id/shoot-plan/share", workflowHandler(true, http.StatusOK, func(ctx context.Context, user, id uuid.UUID, c *gin.Context) (any, error) {
		var input service.ShootPlanShareInput
		if err := decodeJSON(c, &input); err != nil {
			return nil, err
		}
		revision, err := s.RevokeShootPlanQuestionnaireShare(ctx, user, id, input)
		if err != nil {
			return nil, err
		}
		return gin.H{"enabled": false, "revision": revision}, nil
	}))
}

// publicShootPlanQuestionnaireHandler 无需登录读取客户问卷上下文；令牌无效统一返回 404。
func publicShootPlanQuestionnaireHandler(s *service.ProjectWorkflowService) gin.HandlerFunc {
	return func(c *gin.Context) {
		view, err := s.PublicShootPlanQuestionnaire(c.Request.Context(), c.Param("token"))
		if err != nil {
			writeError(c, err)
			return
		}
		writeData(c, http.StatusOK, view)
	}
}

// publicShootPlanQuestionnaireSubmitHandler 接收客户提交的问卷答案，并同步计算规则标签与参考图。
// 公开接口不返回策划正文或参考图内容，只返回提交后的问卷状态。
func publicShootPlanQuestionnaireSubmitHandler(s *service.ProjectWorkflowService) gin.HandlerFunc {
	return func(c *gin.Context) {
		var input service.ShootPlanQuestionnaire
		if err := decodeJSON(c, &input); err != nil {
			writeError(c, err)
			return
		}
		view, err := s.SubmitPublicShootPlanQuestionnaire(c.Request.Context(), c.Param("token"), input)
		if err != nil {
			writeError(c, err)
			return
		}
		writeData(c, http.StatusOK, view)
	}
}
