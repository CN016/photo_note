package store

import (
	"context"
	"database/sql"

	"github.com/google/uuid"
	"github.com/lib/pq"
	"github.com/photo-nini/backend/internal/model"
	"gorm.io/gorm"
)

// projectListBase 构造当前用户、搜索词和软删除范围内的一致列表查询。
// 调用方在同一只读事务内依次做分类计数和分页，避免两次查询的可见数据不同。
func projectListBase(tx *gorm.DB, user uuid.UUID, query string) *gorm.DB {
	q := tx.Model(&model.Project{}).Where("user_id = ? AND deleted_at IS NULL", user)
	if query != "" {
		q = q.Where("search_grams @> ? AND strpos(search_text, ?) > 0", pq.StringArray(projectSearchGrams(query)), query)
	}
	return q
}

// projectListSelectColumns 只选择列表卡片、旧工作流状态和新拍摄完成态需要的列，不加载正文与人工总结。
const projectListSelectColumns = "business_id, title, cover_emoji, cover_image_key, cover_file_name, revision, created_at, updated_at, default_read_only, status, shot_override, shot_status, shot_total, shot_done, shoot_start_at, shoot_end_at, shoot_location, shoot_person, shoot_kind, shoot_content, shoot_location_lat, shoot_location_lng"

// ListProjectsFiltered 在一致只读快照内计算旧策划执行状态计数并分页，仅选择卡片所需小字段。
// 正文和人工总结不会在列表查询中被加载；组织及创建者边界由可信上下文共同限定。
func (store *PostgresStore) ListProjectsFiltered(ctx context.Context, user uuid.UUID, query, status string, offset, limit int) ([]model.Project, int64, model.ProjectStatusCounts, error) {
	if err := projectUserBoundary(ctx, user); err != nil {
		return nil, 0, model.ProjectStatusCounts{}, err
	}
	items := make([]model.Project, 0)
	counts := model.ProjectStatusCounts{}
	var total int64
	err := store.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		base := func() *gorm.DB { return projectListBase(tx, user, query) }
		var grouped []struct {
			Status string
			Count  int64
		}
		if err := base().Select("status, count(*) AS count").Group("status").Scan(&grouped).Error; err != nil {
			return persistenceError(err)
		}
		for _, row := range grouped {
			switch row.Status {
			case "unfinished":
				counts.Unfinished = row.Count
			case "executed":
				counts.Executed = row.Count
			case "completed":
				counts.Completed = row.Count
			}
			if status == "" || status == row.Status {
				total += row.Count
			}
		}
		q := base()
		if status != "" {
			q = q.Where("status = ?", status)
		}
		return persistenceError(q.Select(projectListSelectColumns).Order("updated_at DESC, business_id ASC").Offset(offset).Limit(limit).Find(&items).Error)
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return items, total, counts, err
}

// ListProjectsByShotFiltered 按拍摄完成三态计数和筛选；与旧策划执行状态查询并行保留，兼容旧客户端。
func (store *PostgresStore) ListProjectsByShotFiltered(ctx context.Context, user uuid.UUID, query, shotStatus string, offset, limit int) ([]model.Project, int64, model.ProjectShotStatusCounts, error) {
	if err := projectUserBoundary(ctx, user); err != nil {
		return nil, 0, model.ProjectShotStatusCounts{}, err
	}
	items := make([]model.Project, 0)
	counts := model.ProjectShotStatusCounts{}
	var total int64
	err := store.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		base := func() *gorm.DB { return projectListBase(tx, user, query) }
		var grouped []struct {
			ShotStatus string
			Count      int64
		}
		if err := base().Select("shot_status, count(*) AS count").Group("shot_status").Scan(&grouped).Error; err != nil {
			return persistenceError(err)
		}
		for _, row := range grouped {
			switch row.ShotStatus {
			case "in_progress":
				counts.InProgress = row.Count
			case "completed":
				counts.Completed = row.Count
			default:
				counts.Unfinished += row.Count
			}
			if shotStatus == "" || shotStatus == row.ShotStatus {
				total += row.Count
			}
		}
		q := base()
		if shotStatus != "" {
			q = q.Where("shot_status = ?", shotStatus)
		}
		return persistenceError(q.Select(projectListSelectColumns).Order("updated_at DESC, business_id ASC").Offset(offset).Limit(limit).Find(&items).Error)
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	return items, total, counts, err
}
