package service

import (
	"context"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
)

// ProjectShotState 是拍摄完成操作返回的轻量结果，不返回完整项目文档。
// Revision 随每次完成状态变更递增，客户端用它阻止迟到请求覆盖新状态。
type ProjectShotState struct {
	Revision     int64  `json:"revision"`
	ShotOverride bool   `json:"shot_override"`
	ShotStatus   string `json:"shot_status"`
	ShotDone     int    `json:"shot_done"`
	ShotTotal    int    `json:"shot_total"`
}

// SetShotItemCompletion 在项目修订号匹配时切换单张脚本图片的实际完成标记。
// 路径由文档内容的 content 下标组成，必须指向图片节点；空文档、越界或被手动全部完成覆盖的项目仍返回有效状态。
func (service *ProjectService) SetShotItemCompletion(ctx context.Context, userID, projectID uuid.UUID, revision int64, path []int, completed bool) (ProjectShotState, error) {
	if revision < 1 {
		return ProjectShotState{}, fault.InvalidField("revision", "拍摄策划修订号无效")
	}
	if len(path) == 0 || len(path) > 64 {
		return ProjectShotState{}, fault.InvalidField("path", "图片位置无效")
	}
	for _, index := range path {
		if index < 0 {
			return ProjectShotState{}, fault.InvalidField("path", "图片位置无效")
		}
	}
	item, err := service.repository.SetProjectShotItemCompletion(ctx, userID, projectID, revision, path, completed)
	if err != nil {
		return ProjectShotState{}, err
	}
	return projectShotState(item), nil
}

// SetShotCompletion 设置或取消项目级“全部完成”勾选；取消后由实际照片完成数重新计算三态。
// 勾选只修改项目级标记，不批量改写正文中的单张实际完成标记，因而取消时可以恢复真实进度。
func (service *ProjectService) SetShotCompletion(ctx context.Context, userID, projectID uuid.UUID, revision int64, completed bool) (ProjectShotState, error) {
	if revision < 1 {
		return ProjectShotState{}, fault.InvalidField("revision", "拍摄策划修订号无效")
	}
	item, err := service.repository.SetProjectShotCompletion(ctx, userID, projectID, revision, completed)
	if err != nil {
		return ProjectShotState{}, err
	}
	return projectShotState(item), nil
}

// projectShotState 只暴露完成状态和修订号，避免完成切换请求下载或回传完整项目正文。
func projectShotState(item model.Project) ProjectShotState {
	return ProjectShotState{Revision: item.Revision, ShotOverride: item.ShotOverride, ShotStatus: item.ShotStatus, ShotDone: item.ShotDone, ShotTotal: item.ShotTotal}
}
