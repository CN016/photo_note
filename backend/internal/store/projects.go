package store

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/projectstatus"
	"github.com/photo-nini/backend/internal/tenant"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ListProjects 按用户范围分页检索项目；GIN gram 负责短词候选，strpos 再核对真实连续子串。
func (store *PostgresStore) ListProjects(ctx context.Context, userID uuid.UUID, query string, offset, pageSize int) ([]model.Project, int64, error) {
	items, total, _, err := store.ListProjectsFiltered(ctx, userID, query, "", offset, pageSize)
	return items, total, err
}

// FindProject 同时限定项目业务 UUID、所属用户和未删除状态。
func (store *PostgresStore) FindProject(ctx context.Context, userID, projectID uuid.UUID) (model.Project, error) {
	if err := projectUserBoundary(ctx, userID); err != nil {
		return model.Project{}, err
	}
	var item model.Project
	if err := store.db.WithContext(ctx).Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", userID, projectID).First(&item).Error; err != nil {
		return model.Project{}, persistenceError(err)
	}
	return item, nil
}

// CreateProject 在一个事务中保存文档并同步灵感图、封面和正文附件关系。
func (store *PostgresStore) CreateProject(ctx context.Context, item *model.Project, inspirations []uuid.UUID, attachments []model.ProjectAttachment) error {
	if err := projectUserBoundary(ctx, item.UserID); err != nil {
		return err
	}
	item.Status = projectstatus.Calculate(item.Document, item.ManualSummary)
	shot := projectstatus.CalculateShot(item.Document, item.ShotOverride)
	item.ShotStatus, item.ShotTotal, item.ShotDone = shot.Status, shot.Total, shot.Done
	return store.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		now := time.Now().UTC()
		item.CreatedAt, item.UpdatedAt = now, now
		if err := lockProjectInspirations(tx, item.UserID, inspirations); err != nil {
			return err
		}
		if err := tx.Create(item).Error; err != nil {
			return persistenceError(err)
		}
		if err := syncProjectInspirations(tx, item.UserID, item.BusinessID, inspirations, now); err != nil {
			return err
		}
		return syncProjectAttachments(tx, item.UserID, item.BusinessID, attachments, now)
	})
}

// UpdateProject 锁定当前修订并同时提交文档、索引文本及资源关联，避免自动保存交叉覆盖。
func (store *PostgresStore) UpdateProject(ctx context.Context, userID, projectID uuid.UUID, revision int64, updates map[string]any, inspirations []uuid.UUID, attachments []model.ProjectAttachment) (model.Project, error) {
	if err := projectUserBoundary(ctx, userID); err != nil {
		return model.Project{}, err
	}
	var updated model.Project
	err := store.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var current model.Project
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", userID, projectID).First(&current).Error; err != nil {
			return persistenceError(err)
		}
		if current.Revision != revision {
			return fault.Conflict("项目已在其他位置更新，请重新加载后继续编辑")
		}
		// 从已锁定版本读取未提交的总结；旧客户端只能修改其明确提供的字段。
		summary := current.ManualSummary
		if value, ok := updates["manual_summary"].(string); ok {
			summary = value
		}
		document := current.Document
		if value, ok := updates["document"].(model.JSONB); ok {
			document = value
		}
		updates["status"] = projectstatus.Calculate(document, summary)
		shot := projectstatus.CalculateShot(document, current.ShotOverride)
		updates["shot_status"], updates["shot_total"], updates["shot_done"] = shot.Status, shot.Total, shot.Done
		if err := lockProjectInspirations(tx, userID, inspirations); err != nil {
			return err
		}
		now := time.Now().UTC()
		updates["updated_at"], updates["revision"] = now, current.Revision+1
		if err := tx.Model(&model.Project{}).Where("user_id = ? AND business_id = ?", userID, projectID).Updates(updates).Error; err != nil {
			return persistenceError(err)
		}
		if err := syncProjectInspirations(tx, userID, projectID, inspirations, now); err != nil {
			return err
		}
		if err := syncProjectAttachments(tx, userID, projectID, attachments, now); err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", userID, projectID).First(&updated).Error; err != nil {
			return persistenceError(err)
		}
		return nil
	})
	return updated, err
}

// DeleteProject 软删除策划，保留正文资源关系，同时清除作品集对已删除策划的引用。
func (store *PostgresStore) DeleteProject(ctx context.Context, userID, projectID uuid.UUID) error {
	if err := projectUserBoundary(ctx, userID); err != nil {
		return err
	}
	return store.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&model.Project{}).Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", userID, projectID).Updates(map[string]any{"deleted_at": time.Now().UTC(), "updated_at": time.Now().UTC()})
		if result.Error != nil {
			return persistenceError(result.Error)
		}
		if result.RowsAffected == 0 {
			return fault.NotFound()
		}
		if err := tx.Where("user_id = ? AND project_id = ?", userID, projectID).Delete(&model.PortfolioProject{}).Error; err != nil {
			return persistenceError(err)
		}
		// 删除策划只解除交付关联，分享、原件和客户的选片记录仍属于同一位摄影师。
		if err := tx.Model(&model.DeliveryTask{}).Where("user_id = ? AND project_id = ?", userID, projectID).UpdateColumn("project_id", nil).Error; err != nil {
			return persistenceError(err)
		}
		return nil
	})
}

// FindProjectAttachment 将附件授权限定到项目拥有者、项目和附件业务 UUID 三个维度。
func (store *PostgresStore) FindProjectAttachment(ctx context.Context, userID, projectID uuid.UUID, storeKey string) (model.ProjectAttachment, error) {
	var project model.Project
	if err := store.db.WithContext(ctx).Select("business_id").Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", userID, projectID).First(&project).Error; err != nil {
		return model.ProjectAttachment{}, persistenceError(err)
	}
	var item model.ProjectAttachment
	if err := store.db.WithContext(ctx).Where("user_id = ? AND project_business_id = ? AND storekey = ?", userID, projectID, storeKey).First(&item).Error; err != nil {
		return model.ProjectAttachment{}, persistenceError(err)
	}
	return item, nil
}

// ValidateProjectInspirations 确认所有引用均属于当前用户；保存事务还会在修改关联前再次锁定校验。
func (store *PostgresStore) ValidateProjectInspirations(ctx context.Context, userID uuid.UUID, ids []uuid.UUID) error {
	if len(ids) == 0 {
		return nil
	}
	var count int64
	if err := store.db.WithContext(ctx).Model(&model.Inspiration{}).Where("user_id = ? AND business_id IN ?", userID, ids).Count(&count).Error; err != nil {
		return persistenceError(err)
	}
	if count != int64(len(ids)) {
		return fault.InvalidField("document", "项目引用的灵感图不存在或不属于当前账号")
	}
	return nil
}

// lockProjectInspirations 以共享键锁与灵感图删除事务串行化，防止并发保存留下失效引用。
func lockProjectInspirations(tx *gorm.DB, userID uuid.UUID, ids []uuid.UUID) error {
	if len(ids) == 0 {
		return nil
	}
	// 多个保存事务以相同顺序锁灵感图，避免相交引用集合按随机 map 次序造成死锁。
	orderedIDs := append([]uuid.UUID(nil), ids...)
	sort.Slice(orderedIDs, func(i, j int) bool { return orderedIDs[i].String() < orderedIDs[j].String() })
	var found []model.Inspiration
	if err := tx.Clauses(clause.Locking{Strength: "KEY SHARE"}).Select("business_id").Where("user_id = ? AND business_id IN ?", userID, orderedIDs).Order("business_id").Find(&found).Error; err != nil {
		return persistenceError(err)
	}
	if len(found) != len(orderedIDs) {
		return fault.InvalidField("document", "项目引用的灵感图不存在或不属于当前账号")
	}
	return nil
}

func syncProjectInspirations(tx *gorm.DB, userID, projectID uuid.UUID, ids []uuid.UUID, now time.Time) error {
	query := tx.Where("user_id = ? AND project_business_id = ?", userID, projectID)
	if len(ids) == 0 {
		if err := query.Delete(&model.ProjectInspirationUsage{}).Error; err != nil {
			return persistenceError(err)
		}
		return nil
	}
	if err := query.Where("inspiration_business_id NOT IN ?", ids).Delete(&model.ProjectInspirationUsage{}).Error; err != nil {
		return persistenceError(err)
	}
	for _, id := range ids {
		var count int64
		if err := tx.Model(&model.ProjectInspirationUsage{}).Where("user_id = ? AND project_business_id = ? AND inspiration_business_id = ?", userID, projectID, id).Count(&count).Error; err != nil {
			return persistenceError(err)
		}
		if count > 0 {
			continue
		}
		row := model.ProjectInspirationUsage{BaseModel: model.BaseModel{BusinessID: uuid.New(), CreatedAt: now, UpdatedAt: now}, UserID: userID, ProjectBusinessID: projectID, InspirationBusinessID: id}
		if err := tx.Create(&row).Error; err != nil {
			return persistenceError(err)
		}
	}
	return nil
}

func syncProjectAttachments(tx *gorm.DB, userID, projectID uuid.UUID, items []model.ProjectAttachment, now time.Time) error {
	keys := make([]string, 0, len(items))
	byKey := make(map[string]model.ProjectAttachment, len(items))
	for _, item := range items {
		if previous, exists := byKey[item.StoreKey]; exists {
			if previous.AssetRole != item.AssetRole {
				previous.AssetRole = "both"
			}
			byKey[item.StoreKey] = previous
		} else {
			byKey[item.StoreKey] = item
			keys = append(keys, item.StoreKey)
		}
	}
	query := tx.Where("user_id = ? AND project_business_id = ?", userID, projectID)
	if len(keys) == 0 {
		if err := query.Delete(&model.ProjectAttachment{}).Error; err != nil {
			return persistenceError(err)
		}
		return nil
	}
	if err := query.Where("storekey NOT IN ?", keys).Delete(&model.ProjectAttachment{}).Error; err != nil {
		return persistenceError(err)
	}
	for _, key := range keys {
		item := byKey[key]
		item.ID, item.BusinessID, item.CreatedAt, item.UpdatedAt = 0, uuid.New(), now, now
		item.UserID, item.ProjectBusinessID = userID, projectID
		if err := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "orgid"}, {Name: "user_id"}, {Name: "project_business_id"}, {Name: "storekey"}}, DoUpdates: clause.Assignments(map[string]any{"file_name": item.FileName, "file_size": item.FileSize, "content_type": item.ContentType, "asset_role": item.AssetRole, "updated_at": now})}).Create(&item).Error; err != nil {
			return persistenceError(err)
		}
	}
	return nil
}

func projectSearchGrams(query string) []string {
	runes := []rune(strings.ToLower(query))
	set := map[string]struct{}{}
	for i, r := range runes {
		set[string(r)] = struct{}{}
		if i+1 < len(runes) {
			set[string(runes[i:i+2])] = struct{}{}
		}
	}
	grams := make([]string, 0, len(set))
	for gram := range set {
		grams = append(grams, gram)
	}
	return grams
}

// ListInspirationProjects 显式校验会话、图片和关联各表的空间及用户，不借用组织管理权限。
// EXISTS 避免同一策划多次引用造成分页重复，删除的策划不进入结果。
func (store *PostgresStore) ListInspirationProjects(ctx context.Context, userID, inspirationID uuid.UUID, offset, pageSize int) ([]model.Project, int64, error) {
	if err := projectUserBoundary(ctx, userID); err != nil {
		return nil, 0, err
	}
	scope, err := tenant.Require(ctx)
	if err != nil {
		return nil, 0, err
	}
	var image model.Inspiration
	if err := store.db.WithContext(ctx).Select("business_id").Where("orgid = ? AND user_id = ? AND business_id = ?", scope.OrgID, userID, inspirationID).First(&image).Error; err != nil {
		return nil, 0, persistenceError(err)
	}
	base := store.db.WithContext(ctx).Model(&model.Project{}).Where("projects.orgid = ? AND projects.user_id = ? AND projects.deleted_at IS NULL", scope.OrgID, userID).
		Where(`EXISTS (SELECT 1 FROM project_inspiration_usages u JOIN inspirations i ON i.business_id=u.inspiration_business_id AND i.orgid=u.orgid AND i.user_id=u.user_id WHERE u.project_business_id=projects.business_id AND u.orgid=? AND u.user_id=? AND i.orgid=? AND i.user_id=? AND i.business_id=?)`, scope.OrgID, userID, scope.OrgID, userID, inspirationID)
	var total int64
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, persistenceError(err)
	}
	items := make([]model.Project, 0)
	if err := base.Select("projects.business_id", "projects.title", "projects.updated_at").Order("projects.updated_at DESC, projects.business_id ASC").Offset(offset).Limit(pageSize).Find(&items).Error; err != nil {
		return nil, 0, persistenceError(err)
	}
	return items, total, nil
}
