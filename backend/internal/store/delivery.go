package store

import (
	"context"
	"reflect"

	"github.com/google/uuid"
	"github.com/lib/pq"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/tenant"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// DeliveryBundle 是事务内工作集；任务行锁串行化发布、上传落库和客户提交，避免快照变化。
type DeliveryBundle struct {
	Task     model.DeliveryTask
	Photos   []model.DeliveryPhoto
	Rounds   []model.DeliveryRound
	Events   []model.DeliveryEvent
	Preloads []model.DeliveryPreload
}

// ListDeliveries 只查询当前会话创建者；设置上限避免无限读取历史任务。
func (s *PostgresStore) ListDeliveries(ctx context.Context) ([]model.DeliveryTask, error) {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return nil, err
	}
	items := []model.DeliveryTask{}
	err = s.db.WithContext(ctx).Where("user_id = ?", scope.UserID).Order("updated_at DESC").Limit(500).Find(&items).Error
	return items, persistenceError(err)
}

// CreateDelivery 仅接受与可信会话一致的创建者，组织由租户回调写入。
func (s *PostgresStore) CreateDelivery(ctx context.Context, item *model.DeliveryTask) error {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return err
	}
	if scope.UserID != item.UserID {
		return fault.NotFound()
	}
	return persistenceError(s.db.WithContext(ctx).Create(item).Error)
}

// ResolveDelivery 是唯一允许令牌摘要跨空间定位的入口；调用者必须随后收窄上下文。
func (s *PostgresStore) ResolveDelivery(ctx context.Context, hash string) (model.DeliveryTask, error) {
	var item model.DeliveryTask
	err := s.db.WithContext(tenant.System(ctx)).Where("share_hash = ?", hash).First(&item).Error
	return item, persistenceError(err)
}

// DeliveryTransaction 先校验租户和创建者，再锁住任务；回调只获得此任务的资产和轮次。
// 写入时仅更新已校验记录或插入新业务 UUID，不允许把其他任务的照片搬入当前任务。
func (s *PostgresStore) DeliveryTransaction(ctx context.Context, id uuid.UUID, write bool, action func(*DeliveryBundle) error) error {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return err
	}
	return persistenceError(s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var b DeliveryBundle
		q := tx.Where("user_id = ? AND business_id = ?", scope.UserID, id)
		if write {
			q = q.Clauses(clause.Locking{Strength: "UPDATE"})
		}
		if err := q.First(&b.Task).Error; err != nil {
			return persistenceError(err)
		}
		if err := tx.Where("user_id = ? AND task_id = ?", scope.UserID, id).Order("created_at, business_id").Find(&b.Photos).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND task_id = ?", scope.UserID, id).Order("number").Find(&b.Rounds).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND task_id = ?", scope.UserID, id).Order("created_at DESC").Limit(100).Find(&b.Events).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND task_id = ?", scope.UserID, id).Order("audience, round_number").Find(&b.Preloads).Error; err != nil {
			return err
		}
		// 保存值副本，只回写本次实际变化的记录，避免每次客户选片更新全部照片。
		originalPhotos := make(map[uuid.UUID]model.DeliveryPhoto, len(b.Photos))
		originalRounds := make(map[uuid.UUID]model.DeliveryRound, len(b.Rounds))
		originalPreloads := make(map[uuid.UUID]model.DeliveryPreload, len(b.Preloads))
		for _, p := range b.Photos {
			originalPhotos[p.BusinessID] = p
		}
		for _, r := range b.Rounds {
			originalRounds[r.BusinessID] = r
		}
		for _, p := range b.Preloads {
			originalPreloads[p.BusinessID] = p
		}
		if err := action(&b); err != nil {
			return err
		}
		if !write {
			return nil
		}
		// 使用显式字段更新，禁止 Save 对不存在记录执行隐式 upsert。
		if err := tx.Model(&model.DeliveryTask{}).Where("business_id = ? AND user_id = ?", id, scope.UserID).Updates(map[string]any{"title": b.Task.Title, "customer": b.Task.Customer, "description": b.Task.Description, "internal_note": b.Task.InternalNote, "stage": b.Task.Stage, "status": b.Task.Status, "version": b.Task.Version, "limit_mode": b.Task.LimitMode, "selection_limit": b.Task.SelectionLimit, "publish_min_rating": b.Task.PublishMinRating, "deadline": b.Task.Deadline, "expires_at": b.Task.ExpiresAt, "allow_original": b.Task.AllowOriginal, "allow_download": b.Task.AllowDownload, "share_hash": b.Task.ShareHash, "access_hash": b.Task.AccessHash, "current_round": b.Task.CurrentRound, "received_at": b.Task.ReceivedAt}).Error; err != nil {
			return err
		}
		for _, p := range b.Photos {
			if previous, ok := originalPhotos[p.BusinessID]; ok && reflect.DeepEqual(previous, p) {
				continue
			}
			if p.TaskID != id || p.UserID != scope.UserID {
				return fault.NotFound()
			}
			if p.ID == 0 {
				if err := tx.Create(&p).Error; err != nil {
					return err
				}
			} else if err := tx.Model(&model.DeliveryPhoto{}).Where("business_id = ? AND task_id = ? AND user_id = ?", p.BusinessID, id, scope.UserID).Updates(map[string]any{"rating": p.Rating, "group_name": p.GroupName, "source_id": p.SourceID, "published_batch": p.PublishedBatch}).Error; err != nil {
				return err
			}
		}
		for _, r := range b.Rounds {
			if previous, ok := originalRounds[r.BusinessID]; ok && reflect.DeepEqual(previous, r) {
				continue
			}
			if r.TaskID != id || r.UserID != scope.UserID {
				return fault.NotFound()
			}
			if r.ID == 0 {
				if err := tx.Create(&r).Error; err != nil {
					return err
				}
			} else if err := tx.Model(&model.DeliveryRound{}).Where("business_id = ? AND task_id = ? AND user_id = ?", r.BusinessID, id, scope.UserID).Updates(map[string]any{"version": r.Version, "status": r.Status, "selected_ids": r.SelectedIDs, "client_ratings": r.ClientRatings, "notes": r.Notes, "submitted_at": r.SubmittedAt}).Error; err != nil {
				return err
			}
		}
		for _, p := range b.Preloads {
			if previous, ok := originalPreloads[p.BusinessID]; ok && reflect.DeepEqual(previous, p) {
				continue
			}
			if p.TaskID != id || p.UserID != scope.UserID {
				return fault.NotFound()
			}
			if p.ID == 0 {
				if err := tx.Create(&p).Error; err != nil {
					return err
				}
			} else if err := tx.Model(&model.DeliveryPreload{}).Where("business_id = ? AND task_id = ? AND user_id = ?", p.BusinessID, id, scope.UserID).Updates(map[string]any{"version": p.Version, "wanted_ids": p.WantedIDs, "skipped_ids": p.SkippedIDs}).Error; err != nil {
				return err
			}
		}
		for _, e := range b.Events {
			if e.ID == 0 {
				if e.TaskID != id || e.UserID != scope.UserID {
					return fault.NotFound()
				}
				e.TaskVersion = b.Task.Version
				if err := tx.Create(&e).Error; err != nil {
					return err
				}
			}
		}
		return nil
	}))
}

// RateDeliveryPhotos 在任务行锁内批量更新底片星级；不递增任务版本，避免快速筛片让其他页面频繁冲突。
func (s *PostgresStore) RateDeliveryPhotos(ctx context.Context, id uuid.UUID, ids []uuid.UUID, rating int) (int, error) {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return 0, err
	}
	if len(ids) == 0 || len(ids) > 10000 {
		return 0, fault.InvalidRequest("请选择照片")
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task model.DeliveryTask
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id = ? AND business_id = ?", scope.UserID, id).First(&task).Error; err != nil {
			return persistenceError(err)
		}
		if task.Status != "active" {
			return fault.Conflict("任务当前不可标星")
		}
		seen := map[uuid.UUID]bool{}
		for _, v := range ids {
			if v == uuid.Nil || seen[v] {
				return fault.InvalidRequest("照片清单包含无效或重复项")
			}
			seen[v] = true
		}
		var photos []model.DeliveryPhoto
		if err := tx.Select("business_id", "kind").Where("user_id = ? AND task_id = ? AND business_id IN ?", scope.UserID, id, ids).Find(&photos).Error; err != nil {
			return persistenceError(err)
		}
		if len(photos) != len(ids) {
			return fault.NotFound()
		}
		for _, p := range photos {
			if p.Kind != "proof" {
				return fault.InvalidRequest("精修文件不能筛片")
			}
		}
		result := tx.Model(&model.DeliveryPhoto{}).Where("user_id = ? AND task_id = ? AND business_id IN ?", scope.UserID, id, ids).Update("rating", rating)
		if result.Error != nil {
			return persistenceError(result.Error)
		}
		if int(result.RowsAffected) != len(ids) {
			return fault.NotFound()
		}
		return nil
	})
	return len(ids), err
}

// PurgeDeliveryPhotos 在任务行锁内校验一星、未发布、未关联精修后删除物理文件与照片记录；
// 任一文件清理失败都会回滚记录，保留可重试的照片条目。返回实际删除数量。
func (s *PostgresStore) PurgeDeliveryPhotos(ctx context.Context, id uuid.UUID, ids []uuid.UUID, maxRating int, remove func(string) error) (int, error) {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return 0, err
	}
	if maxRating < 1 || maxRating > 2 {
		return 0, fault.InvalidRequest("只能清理一星或二星底片")
	}
	if len(ids) == 0 || len(ids) > 10000 {
		return 0, fault.InvalidRequest("请选择要删除的照片")
	}
	seen := map[uuid.UUID]bool{}
	for _, v := range ids {
		if v == uuid.Nil || seen[v] {
			return 0, fault.InvalidRequest("照片清单包含无效或重复项")
		}
		seen[v] = true
	}
	deleted := 0
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task model.DeliveryTask
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id = ? AND business_id = ?", scope.UserID, id).First(&task).Error; err != nil {
			return persistenceError(err)
		}
		if task.Status != "active" {
			return fault.Conflict("任务当前不可清理照片")
		}
		var photos []model.DeliveryPhoto
		if err := tx.Where("user_id = ? AND task_id = ?", scope.UserID, id).Find(&photos).Error; err != nil {
			return err
		}
		var rounds []model.DeliveryRound
		if err := tx.Select("photo_ids").Where("user_id = ? AND task_id = ?", scope.UserID, id).Find(&rounds).Error; err != nil {
			return err
		}
		// 正在打包的作业仍会读取原文件，先拒绝删除，避免 worker 中途失败并留下半成品包。
		values := make([]string, 0, len(ids))
		for _, v := range ids {
			values = append(values, v.String())
		}
		var activeExports int64
		if err := tx.Model(&model.DeliveryExport{}).Where("user_id = ? AND task_id = ? AND status IN ? AND photo_ids && ?", scope.UserID, id, []string{"pending", "running"}, pq.Array(values)).Count(&activeExports).Error; err != nil {
			return err
		}
		if activeExports > 0 {
			return fault.Conflict("照片正在打包，请稍后再删除")
		}
		published := map[string]bool{}
		for _, r := range rounds {
			for _, v := range r.PhotoIDs {
				published[v] = true
			}
		}
		linked := map[uuid.UUID]bool{}
		for _, p := range photos {
			if p.Kind == "final" && p.SourceID != nil {
				linked[*p.SourceID] = true
			}
		}
		byID := map[uuid.UUID]model.DeliveryPhoto{}
		for _, p := range photos {
			byID[p.BusinessID] = p
		}
		for _, target := range ids {
			photo, ok := byID[target]
			if !ok {
				return fault.NotFound()
			}
			if photo.Kind != "proof" || photo.Rating < 1 || photo.Rating > maxRating {
				return fault.Conflict("只能清理低星级底片，最高星级不能删除")
			}
			if published[target.String()] {
				return fault.Conflict("照片已进入客户选片轮次，不能直接删除")
			}
			if linked[target] {
				return fault.Conflict("照片已关联精修，不能直接删除")
			}
			if err := remove(photo.OriginalKey); err != nil {
				return err
			}
			if err := remove(photo.PreviewKey); err != nil {
				return err
			}
			result := tx.Where("business_id = ? AND task_id = ? AND user_id = ?", target, id, scope.UserID).Delete(&model.DeliveryPhoto{})
			if result.Error != nil {
				return persistenceError(result.Error)
			}
			if result.RowsAffected != 1 {
				return fault.NotFound()
			}
			deleted++
		}
		task.Version++
		if err := tx.Model(&model.DeliveryTask{}).Where("business_id = ? AND user_id = ?", id, scope.UserID).Updates(map[string]any{"version": task.Version}).Error; err != nil {
			return persistenceError(err)
		}
		event := model.DeliveryEvent{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: scope.UserID, TaskID: id, Action: "purge", Stage: task.Stage, TaskVersion: task.Version}
		if err := tx.Create(&event).Error; err != nil {
			return persistenceError(err)
		}
		return nil
	})
	return deleted, err
}
