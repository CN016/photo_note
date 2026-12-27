package store

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/projectstatus"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// SetProjectShotCompletion 在项目修订号匹配时设置项目级全部完成勾选，并按正文实际完成数重算三态。
// 该操作不改写正文内单张照片的实际完成标记，因此取消勾选时会恢复真实的逐张完成情况。
func (store *PostgresStore) SetProjectShotCompletion(ctx context.Context, userID, projectID uuid.UUID, revision int64, completed bool) (model.Project, error) {
	if err := projectUserBoundary(ctx, userID); err != nil {
		return model.Project{}, err
	}
	var updated model.Project
	err := store.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current, err := lockProjectForShot(tx, userID, projectID, revision)
		if err != nil {
			return err
		}
		shot := projectstatus.CalculateShot(current.Document, completed)
		updates := map[string]any{
			"shot_override": completed, "shot_status": shot.Status, "shot_total": shot.Total, "shot_done": shot.Done,
			"revision": current.Revision + 1,
		}
		// 完成状态不是正文编辑，使用 UpdateColumns 跳过 GORM 自动写入 updated_at，保持项目列表按编辑时间排序稳定。
		if err := tx.Model(&model.Project{}).Where("user_id = ? AND business_id = ?", userID, projectID).UpdateColumns(updates).Error; err != nil {
			return persistenceError(err)
		}
		if err := tx.Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", userID, projectID).First(&updated).Error; err != nil {
			return persistenceError(err)
		}
		return nil
	})
	return updated, err
}

// SetProjectShotItemCompletion 设置单个脚本图片节点的 shotCompleted 属性，并同步列表使用的统计列。
// 传入路径与前端脚本提取路径一致；越界、非图片节点和缺失引用都不能修改项目。
func (store *PostgresStore) SetProjectShotItemCompletion(ctx context.Context, userID, projectID uuid.UUID, revision int64, path []int, completed bool) (model.Project, error) {
	if err := projectUserBoundary(ctx, userID); err != nil {
		return model.Project{}, err
	}
	var updated model.Project
	err := store.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current, err := lockProjectForShot(tx, userID, projectID, revision)
		if err != nil {
			return err
		}
		// 若项目曾手动勾选全部完成，单张切换时先把覆盖态落成实际完成标记，再切换目标照片并清除覆盖。
		// 这样从已完成取消某一张会得到进行中，而不是因为实际标记全为空而瞬间变成未完成。
		override := current.ShotOverride
		document, err := setShotCompletedAtPath(current.Document, path, completed, override)
		if err != nil {
			return err
		}
		if override {
			override = false
		}
		shot := projectstatus.CalculateShot(document, override)
		updates := map[string]any{
			"document": model.JSONB(document), "shot_override": override, "shot_status": shot.Status, "shot_total": shot.Total, "shot_done": shot.Done,
			"revision": current.Revision + 1,
		}
		// 与项目级勾选一致，逐张完成切换不修改 updated_at，只递增 revision 保护并发写入。
		if err := tx.Model(&model.Project{}).Where("user_id = ? AND business_id = ?", userID, projectID).UpdateColumns(updates).Error; err != nil {
			return persistenceError(err)
		}
		if err := tx.Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", userID, projectID).First(&updated).Error; err != nil {
			return persistenceError(err)
		}
		return nil
	})
	return updated, err
}

// lockProjectForShot 用项目归属、软删除和修订号共同保护完成状态写入。
func lockProjectForShot(tx *gorm.DB, userID, projectID uuid.UUID, revision int64) (model.Project, error) {
	var current model.Project
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", userID, projectID).First(&current).Error; err != nil {
		return model.Project{}, persistenceError(err)
	}
	if current.Revision != revision {
		return model.Project{}, fault.Conflict("项目已在其他位置更新，请重新加载后继续")
	}
	return current, nil
}

// setShotCompletedAtPath 按 ProseMirror 的 content 下标路径修改图片节点的 shotCompleted。
// materialize 为真时先把全部图片写成已完成，用于从项目级手动完成切换到逐张完成。
// 只允许脚本可浏览的图片节点，避免完成标记写入段落、文本、PDF 或其他附件。
func setShotCompletedAtPath(document []byte, path []int, completed bool, materialize bool) ([]byte, error) {
	decoder := json.NewDecoder(bytes.NewReader(document))
	decoder.UseNumber()
	var root any
	if err := decoder.Decode(&root); err != nil {
		return nil, fault.InvalidField("document", "项目正文无法解析")
	}
	if materialize {
		markAllShotImagesCompleted(root)
	}
	current, ok := root.(map[string]any)
	if !ok {
		return nil, fault.InvalidField("document", "项目正文结构无效")
	}
	for _, index := range path {
		content, ok := current["content"].([]any)
		if !ok || index < 0 || index >= len(content) {
			return nil, fault.InvalidField("path", "图片位置无效")
		}
		next, ok := content[index].(map[string]any)
		if !ok {
			return nil, fault.InvalidField("path", "图片位置无效")
		}
		current = next
	}
	nodeType, _ := current["type"].(string)
	attrs, _ := current["attrs"].(map[string]any)
	if attrs == nil {
		attrs = map[string]any{}
	}
	switch nodeType {
	case "inspirationImage":
		source, _ := attrs["src"].(string)
		if !strings.HasPrefix(source, "inspiration://") || len(source) == len("inspiration://") {
			return nil, fault.InvalidField("path", "图片位置无效")
		}
	case "projectAttachment":
		contentType, _ := attrs["contentType"].(string)
		storeKey, _ := attrs["storekey"].(string)
		if !strings.HasPrefix(contentType, "image/") || storeKey == "" {
			return nil, fault.InvalidField("path", "附件不是可完成图片")
		}
	default:
		return nil, fault.InvalidField("path", "目标节点不是图片")
	}
	attrs["shotCompleted"] = completed
	current["attrs"] = attrs
	encoded, err := json.Marshal(root)
	if err != nil {
		return nil, fault.Unavailable(err)
	}
	return encoded, nil
}

// markAllShotImagesCompleted 只把脚本可浏览的图片节点写成已完成，保留 PDF、Office 等其它附件原样。
func markAllShotImagesCompleted(value any) {
	node, ok := value.(map[string]any)
	if !ok {
		return
	}
	kind, _ := node["type"].(string)
	attrs, _ := node["attrs"].(map[string]any)
	if attrs == nil {
		attrs = map[string]any{}
	}
	isImage := false
	switch kind {
	case "inspirationImage":
		source, _ := attrs["src"].(string)
		isImage = strings.HasPrefix(source, "inspiration://") && len(source) > len("inspiration://")
	case "projectAttachment":
		contentType, _ := attrs["contentType"].(string)
		storeKey, _ := attrs["storekey"].(string)
		isImage = strings.HasPrefix(contentType, "image/") && storeKey != ""
	}
	if isImage {
		attrs["shotCompleted"] = true
		node["attrs"] = attrs
	}
	if children, ok := node["content"].([]any); ok {
		for _, child := range children {
			markAllShotImagesCompleted(child)
		}
	}
}
