package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/service"
)

// projectShotItemRequest 是脚本预览双击单张照片的业务输入；path 指向当前正文中的图片节点。
type projectShotItemRequest struct {
	Revision  int64 `json:"revision"`
	Path      []int `json:"path"`
	Completed *bool `json:"completed"`
}

// projectShotCompletionRequest 是项目卡片左下角手动全部完成的输入。
type projectShotCompletionRequest struct {
	Revision  int64 `json:"revision"`
	Completed *bool `json:"completed"`
}

// setProjectShotItemHandler 在修订号匹配时切换单张照片的实际完成标记并返回最新完成状态。
func setProjectShotItemHandler(projects *service.ProjectService) gin.HandlerFunc {
	return func(c *gin.Context) {
		claims, err := authContext(c)
		if err != nil {
			writeError(c, err)
			return
		}
		id, err := parseBusinessID(c)
		if err != nil {
			writeError(c, err)
			return
		}
		var input projectShotItemRequest
		if err := decodeJSON(c, &input); err != nil {
			writeError(c, err)
			return
		}
		if input.Completed == nil {
			writeError(c, fault.InvalidField("completed", "必须明确设置完成状态"))
			return
		}
		result, err := projects.SetShotItemCompletion(c.Request.Context(), claims.UserBusinessID, id, input.Revision, input.Path, *input.Completed)
		if err != nil {
			writeError(c, err)
			return
		}
		writeData(c, http.StatusOK, result)
	}
}

// setProjectShotCompletionHandler 设置或取消项目级全部完成勾选，返回按实际照片数重算后的三态。
func setProjectShotCompletionHandler(projects *service.ProjectService) gin.HandlerFunc {
	return func(c *gin.Context) {
		claims, err := authContext(c)
		if err != nil {
			writeError(c, err)
			return
		}
		id, err := parseBusinessID(c)
		if err != nil {
			writeError(c, err)
			return
		}
		var input projectShotCompletionRequest
		if err := decodeJSON(c, &input); err != nil {
			writeError(c, err)
			return
		}
		if input.Completed == nil {
			writeError(c, fault.InvalidField("completed", "必须明确设置完成状态"))
			return
		}
		result, err := projects.SetShotCompletion(c.Request.Context(), claims.UserBusinessID, id, input.Revision, *input.Completed)
		if err != nil {
			writeError(c, err)
			return
		}
		writeData(c, http.StatusOK, result)
	}
}
