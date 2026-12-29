package store

import (
	"context"
	"errors"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/lib/pq"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/tenant"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// FindProjectShootPlan 先验证项目属于当前空间与用户，再读取唯一附属策划；不存在返回 nil 交由服务层生成空视图。
func (s *PostgresStore) FindProjectShootPlan(ctx context.Context, user, project uuid.UUID) (*model.ProjectShootPlan, error) {
	if err := s.requireActiveProject(ctx, user, project); err != nil {
		return nil, err
	}
	var item model.ProjectShootPlan
	err := s.db.WithContext(ctx).Where("user_id = ? AND project_id = ?", user, project).First(&item).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, persistenceError(err)
	}
	return &item, nil
}

// SaveProjectShootPlan 在锁定项目后创建或更新附属策划，并用修订号拒绝迟到写入。
// Revision 为 0 表示创建；其余情况必须与数据库当前修订号一致，成功保存后加一。
func (s *PostgresStore) SaveProjectShootPlan(ctx context.Context, user, project uuid.UUID, item model.ProjectShootPlan) (model.ProjectShootPlan, error) {
	if err := projectUserBoundary(ctx, user); err != nil {
		return model.ProjectShootPlan{}, err
	}
	var saved model.ProjectShootPlan
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var source model.Project
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("business_id").Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", user, project).First(&source).Error; err != nil {
			return persistenceError(err)
		}
		now := time.Now().UTC()
		if item.Revision == 0 {
			if item.BusinessID == uuid.Nil {
				item.BusinessID = uuid.New()
			}
			item.ProjectID = project
			item.UserID = user
			item.Revision = 1
			item.CreatedAt, item.UpdatedAt = now, now
			if len(item.Questionnaire) == 0 {
				item.Questionnaire = model.JSONB(`{}`)
			}
			if len(item.PlanContent) == 0 {
				item.PlanContent = model.JSONB(`{}`)
			}
			if len(item.Tags) == 0 {
				item.Tags = model.JSONB(`[]`)
			}
			if len(item.ReferenceImages) == 0 {
				item.ReferenceImages = model.JSONB(`[]`)
			}
			if item.QuestionnaireStatus == "" {
				item.QuestionnaireStatus = "pending"
			}
			saved = item
			return persistenceError(tx.Create(&saved).Error)
		}
		var existing model.ProjectShootPlan
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id = ? AND project_id = ?", user, project).First(&existing).Error; err != nil {
			return persistenceError(err)
		}
		if existing.Revision != item.Revision {
			return fault.Conflict("拍摄策划已更新，请重新加载")
		}
		updates := map[string]any{
			"generated_by":               item.GeneratedBy,
			"questionnaire":              item.Questionnaire,
			"questionnaire_status":       item.QuestionnaireStatus,
			"questionnaire_submitted_at": item.QuestionnaireSubmittedAt,
			"questionnaire_token_hash":   item.QuestionnaireTokenHash,
			"plan_content":               item.PlanContent,
			"tags":                       item.Tags,
			"reference_images":           item.ReferenceImages,
			"revision":                   existing.Revision + 1,
			"updated_at":                 now,
		}
		if err := tx.Model(&model.ProjectShootPlan{}).Where("orgid = ? AND user_id = ? AND business_id = ?", existing.OrgID, user, existing.BusinessID).Updates(updates).Error; err != nil {
			return persistenceError(err)
		}
		existing.GeneratedBy = item.GeneratedBy
		existing.Questionnaire = item.Questionnaire
		existing.QuestionnaireStatus = item.QuestionnaireStatus
		existing.QuestionnaireSubmittedAt = item.QuestionnaireSubmittedAt
		existing.QuestionnaireTokenHash = item.QuestionnaireTokenHash
		existing.PlanContent = item.PlanContent
		existing.Tags = item.Tags
		existing.ReferenceImages = item.ReferenceImages
		existing.Revision++
		existing.UpdatedAt = now
		saved = existing
		return nil
	})
	if err != nil {
		return model.ProjectShootPlan{}, err
	}
	return saved, nil
}

// FindPublicShootPlanQuestionnaire 只按令牌摘要查找公开问卷，并读取可见的最小项目字段。
// 查询先使用系统上下文定位归属，随后立即收窄到该记录的空间和用户，不把系统权限传给业务读取。
func (s *PostgresStore) FindPublicShootPlanQuestionnaire(ctx context.Context, tokenHash string) (model.ProjectShootPlan, model.Project, error) {
	if tokenHash == "" {
		return model.ProjectShootPlan{}, model.Project{}, fault.NotFound()
	}
	var plan model.ProjectShootPlan
	if err := s.db.WithContext(tenant.System(ctx)).Where("questionnaire_token_hash = ?", tokenHash).First(&plan).Error; err != nil {
		return model.ProjectShootPlan{}, model.Project{}, persistenceError(err)
	}
	scoped := tenant.WithScope(ctx, tenant.Scope{OrgID: plan.OrgID, UserID: plan.UserID})
	var project model.Project
	err := s.db.WithContext(scoped).Select("business_id", "title", "shoot_start_at", "shoot_end_at", "shoot_location", "shoot_person", "shoot_kind", "shoot_content", "shoot_location_lat", "shoot_location_lng").Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", plan.UserID, plan.ProjectID).First(&project).Error
	if err != nil {
		return model.ProjectShootPlan{}, model.Project{}, persistenceError(err)
	}
	return plan, project, nil
}

// SubmitPublicShootPlanQuestionnaire 用客户提交内容覆盖问卷，并同事务刷新问卷状态、规则标签和参考图。
// 修订号加一，使摄影师编辑页上的旧快照明确失效，避免迟到自动保存覆盖客户答案。
func (s *PostgresStore) SubmitPublicShootPlanQuestionnaire(ctx context.Context, planID uuid.UUID, questionnaire, tags, references model.JSONB, submittedAt time.Time) (model.ProjectShootPlan, error) {
	var saved model.ProjectShootPlan
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("business_id = ?", planID).First(&saved).Error; err != nil {
			return persistenceError(err)
		}
		now := time.Now().UTC()
		saved.Questionnaire = questionnaire
		saved.QuestionnaireStatus = "submitted"
		saved.QuestionnaireSubmittedAt = &submittedAt
		saved.Tags = tags
		saved.ReferenceImages = references
		saved.Revision++
		saved.UpdatedAt = now
		updates := map[string]any{
			"questionnaire":              questionnaire,
			"questionnaire_status":       "submitted",
			"questionnaire_submitted_at": submittedAt,
			"tags":                       tags,
			"reference_images":           references,
			"revision":                   saved.Revision,
			"updated_at":                 now,
		}
		return persistenceError(tx.Model(&model.ProjectShootPlan{}).Where("orgid = ? AND user_id = ? AND business_id = ?", saved.OrgID, saved.UserID, planID).Updates(updates).Error)
	})
	if err != nil {
		return model.ProjectShootPlan{}, err
	}
	return saved, nil
}

// EnsureUserTags 按名称复用或创建当前用户标签，返回顺序与输入一致。
// 同名标签并发创建由唯一索引兜底，最终重新查询保证返回真实业务 UUID。
func (s *PostgresStore) EnsureUserTags(ctx context.Context, user uuid.UUID, names []string) ([]model.Tag, error) {
	if err := projectUserBoundary(ctx, user); err != nil {
		return nil, err
	}
	if len(names) == 0 {
		return []model.Tag{}, nil
	}
	now := time.Now().UTC()
	rows := make([]model.Tag, 0, len(names))
	for _, name := range names {
		rows = append(rows, model.Tag{BaseModel: model.BaseModel{BusinessID: uuid.New(), CreatedAt: now, UpdatedAt: now}, UserID: user, Content: name})
	}
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "orgid"}, {Name: "user_id"}, {Name: "content"}},
			DoNothing: true,
		}).Create(&rows).Error; err != nil {
			return persistenceError(err)
		}
		var stored []model.Tag
		if err := tx.Where("user_id = ? AND content IN ?", user, names).Find(&stored).Error; err != nil {
			return persistenceError(err)
		}
		byName := make(map[string]model.Tag, len(stored))
		for _, tag := range stored {
			byName[tag.Content] = tag
		}
		result := make([]model.Tag, 0, len(names))
		for _, name := range names {
			tag, exists := byName[name]
			if !exists {
				return fault.Internal(errors.New("标签创建后未能按用户读取"))
			}
			result = append(result, tag)
		}
		rows = result
		return nil
	})
	if err != nil {
		return nil, err
	}
	return rows, nil
}

// MatchInspirationsByTags 按标签名称统计命中数并稳定排序；没有命中时按人数接近度兜底。
// 使用显式 orgid/user_id 限定联表，避免原始 SQL 绕过租户回调读取其他空间数据。
func (s *PostgresStore) MatchInspirationsByTags(ctx context.Context, user uuid.UUID, names []string, peopleCount, limit int) ([]model.InspirationMatch, error) {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return nil, err
	}
	if tenant.IsSystem(ctx) {
		return nil, fault.Unauthorized()
	}
	if limit < 1 || limit > 30 {
		limit = 8
	}
	if len(names) > 0 {
		type matchRow struct {
			BusinessID  uuid.UUID
			ImageKey    string
			FileName    string
			FileHash    *string
			PeopleCount *int
			TagContent  string
		}
		var rows []matchRow
		// 每个命中标签一行，便于在 Go 内聚合并按命中数排序；外层 LIMIT 限制最坏情况下的扫描结果。
		err := s.db.WithContext(ctx).Raw(`
SELECT i.business_id, i.image_key, i.file_name, i.file_hash, i.people_count, t.content AS tag_content
FROM inspirations i
JOIN tags t ON t.business_id = ANY(i.tag_ids) AND t.orgid = i.orgid AND t.user_id = i.user_id
WHERE i.orgid = ? AND i.user_id = ? AND t.content = ANY(?)
ORDER BY i.created_at DESC, i.business_id, t.content
LIMIT 400`, scope.OrgID, user, pq.Array(names)).Scan(&rows).Error
		if err != nil {
			return nil, persistenceError(err)
		}
		byID := make(map[uuid.UUID]*model.InspirationMatch)
		order := make([]uuid.UUID, 0)
		for _, row := range rows {
			item, exists := byID[row.BusinessID]
			if !exists {
				item = &model.InspirationMatch{BusinessID: row.BusinessID, ImageKey: row.ImageKey, FileName: row.FileName, FileHash: row.FileHash, PeopleCount: row.PeopleCount}
				byID[row.BusinessID] = item
				order = append(order, row.BusinessID)
			}
			if row.TagContent != "" {
				item.MatchedTags = append(item.MatchedTags, row.TagContent)
			}
		}
		result := make([]model.InspirationMatch, 0, len(order))
		for _, id := range order {
			result = append(result, *byID[id])
		}
		sort.SliceStable(result, func(i, j int) bool { return len(result[i].MatchedTags) > len(result[j].MatchedTags) })
		if len(result) > limit {
			result = result[:limit]
		}
		if len(result) > 0 {
			return result, nil
		}
	}
	if peopleCount < 1 || peopleCount > 30 {
		return []model.InspirationMatch{}, nil
	}
	// 标签没有命中时，人数相同的历史参考仍能帮助摄影师确定构图和互动方式。
	result := make([]model.InspirationMatch, 0, limit)
	err = s.db.WithContext(ctx).Model(&model.Inspiration{}).
		Select("business_id", "image_key", "file_name", "file_hash", "people_count").
		Where("orgid = ? AND user_id = ? AND people_count = ?", scope.OrgID, user, peopleCount).
		Order("created_at DESC, business_id DESC").Limit(limit).Find(&result).Error
	return result, persistenceError(err)
}

// FindInspirationPreviews 只返回当前用户仍存在的灵感图预览信息，供策划参考图展示。
// 已删除或不属于当前用户的图片不会出现在结果中，由服务层从参考图列表移除。
func (s *PostgresStore) FindInspirationPreviews(ctx context.Context, user uuid.UUID, ids []uuid.UUID) ([]model.InspirationPreview, error) {
	if err := projectUserBoundary(ctx, user); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return []model.InspirationPreview{}, nil
	}
	items := make([]model.InspirationPreview, 0, len(ids))
	err := s.db.WithContext(ctx).Model(&model.Inspiration{}).
		Select("business_id", "image_key", "file_name", "file_hash").
		Where("user_id = ? AND business_id IN ?", user, ids).Find(&items).Error
	return items, persistenceError(err)
}
