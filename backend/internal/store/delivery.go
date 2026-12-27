package store

import (
	"context"
	"database/sql"
	"reflect"
	"time"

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
	Task      model.DeliveryTask
	Photos    []model.DeliveryPhoto
	Rounds    []model.DeliveryRound
	Events    []model.DeliveryEvent
	Preloads  []model.DeliveryPreload
	Revisions []model.DeliveryRevision
}

// ListDeliveries 只查询当前会话创建者；设置上限避免无限读取历史任务。
func (s *PostgresStore) ListDeliveries(ctx context.Context, projectID *uuid.UUID) ([]model.DeliveryTask, error) {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return nil, err
	}
	items := []model.DeliveryTask{}
	q := s.db.WithContext(ctx).Where("user_id = ?", scope.UserID)
	if projectID != nil {
		q = q.Where("project_id = ?", *projectID)
	}
	err = q.Order("updated_at DESC").Limit(500).Find(&items).Error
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
	return persistenceError(s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if item.ProjectID != nil {
			// 同事务锁住有效策划，避免创建与软删除并发留下悬空关联。
			var project model.Project
			if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).Select("business_id").
				Where("user_id = ? AND business_id = ? AND deleted_at IS NULL", scope.UserID, *item.ProjectID).First(&project).Error; err != nil {
				return err
			}
		}
		return tx.Create(item).Error
	}))
}

// ResolveDelivery 是唯一允许令牌摘要跨空间定位的入口；调用者必须随后收窄上下文。
func (s *PostgresStore) ResolveDelivery(ctx context.Context, hash string) (model.DeliveryTask, error) {
	var item model.DeliveryTask
	err := s.db.WithContext(tenant.System(ctx)).Where("share_hash = ?", hash).First(&item).Error
	return item, persistenceError(err)
}

// deliveryGrant 只在已通过公开访问码验证的请求生命周期内保存原鉴权状态，不记录原始令牌或口令。
type deliveryGrant struct {
	task        uuid.UUID
	share, code string
}
type deliveryGrantKey struct{}

// WithDeliveryGrant 将可信分享限定到唯一任务，并用于检查鉴权后并发发生的撤销、重置和访问码变更。
func WithDeliveryGrant(ctx context.Context, t model.DeliveryTask) context.Context {
	g := deliveryGrant{task: t.BusinessID, code: t.AccessHash}
	if t.ShareHash != nil {
		g.share = *t.ShareHash
	}
	return context.WithValue(ctx, deliveryGrantKey{}, g)
}

// checkDeliveryGrant 在读写任务的同一快照复核分享状态，后台导出与已登录的管理端另按其原有权限检查。
func checkDeliveryGrant(ctx context.Context, t model.DeliveryTask) error {
	grant, public := ctx.Value(deliveryGrantKey{}).(deliveryGrant)
	if public && (t.BusinessID != grant.task || t.ShareHash == nil || *t.ShareHash != grant.share || t.AccessHash != grant.code ||
		t.Status != "active" && t.Status != "completed" || t.ExpiresAt != nil && !t.ExpiresAt.After(time.Now())) {
		return fault.NotFound()
	}
	return nil
}

// DeliveryExportTask 只读取本任务的权限与版本，不为每张待打包照片重复读取全部轮次、事件和图册。
func (s *PostgresStore) DeliveryExportTask(ctx context.Context, id uuid.UUID) (model.DeliveryTask, error) {
	var t model.DeliveryTask
	scope, err := tenant.Require(ctx)
	if err != nil {
		return t, err
	}
	err = s.db.WithContext(ctx).Where("user_id = ? AND business_id = ?", scope.UserID, id).First(&t).Error
	if err != nil {
		return t, persistenceError(err)
	}
	return t, checkDeliveryGrant(ctx, t)
}

// DeliveryPhotoForRead 在一个查询快照内校验图片所属任务、当前轮次及精修版本。
// 所有子查询都用外层空间、用户及任务约束，绝不按照片 UUID 单独授予公开访问。
func (s *PostgresStore) DeliveryPhotoForRead(ctx context.Context, id, photoID uuid.UUID, original, public bool) (model.DeliveryPhoto, error) {
	var p model.DeliveryPhoto
	scope, err := tenant.Require(ctx)
	if err != nil {
		return p, err
	}
	q := s.db.WithContext(ctx).Model(&model.DeliveryPhoto{}).
		Joins("JOIN delivery_tasks t ON t.orgid=delivery_photos.orgid AND t.user_id=delivery_photos.user_id AND t.business_id=delivery_photos.task_id").
		Where("delivery_photos.user_id=? AND delivery_photos.task_id=? AND delivery_photos.business_id=? AND NOT delivery_photos.purge_pending", scope.UserID, id, photoID)
	if public {
		q = q.Where("t.status IN ('active','completed') AND t.share_hash IS NOT NULL AND (t.expires_at IS NULL OR t.expires_at > CURRENT_TIMESTAMP)").
			Where(`((delivery_photos.kind='proof' AND EXISTS (
				SELECT 1 FROM delivery_rounds r WHERE r.orgid=t.orgid AND r.user_id=t.user_id AND r.task_id=t.business_id
				AND r.number=t.current_round AND delivery_photos.business_id=ANY(r.photo_ids)))
				OR (delivery_photos.kind='final' AND delivery_photos.published_batch>0 AND NOT EXISTS (
				SELECT 1 FROM delivery_photos next WHERE next.orgid=t.orgid AND next.user_id=t.user_id
				AND next.task_id=t.business_id AND next.previous_id=delivery_photos.business_id AND next.published_batch>0)))`)
		if original {
			q = q.Where(`((delivery_photos.kind='proof' AND t.allow_original)
				OR (delivery_photos.kind='final' AND t.allow_download AND (NOT t.allow_revision OR t.received_at IS NOT NULL)))`)
		}
	}
	// 投影鉴权信息仅在内存内复核，不将访问码哈希作为业务错误或 SQL 条件输出。
	var row struct {
		model.DeliveryPhoto
		ShareHash  *string
		AccessHash string
	}
	if err = q.Select("delivery_photos.*, t.share_hash, t.access_hash").Take(&row).Error; err != nil {
		return p, persistenceError(err)
	}
	if grant, ok := ctx.Value(deliveryGrantKey{}).(deliveryGrant); ok && (!public || grant.task != id || row.ShareHash == nil || *row.ShareHash != grant.share || row.AccessHash != grant.code) {
		return p, fault.NotFound()
	}
	return row.DeliveryPhoto, nil
}

// DeliveryTransaction 先校验租户和创建者，再锁住任务；回调只获得此任务的资产和轮次。
// 写入时仅更新已校验记录或插入新业务 UUID，不允许把其他任务的照片搬入当前任务。
func (s *PostgresStore) DeliveryTransaction(ctx context.Context, id uuid.UUID, write bool, action func(*DeliveryBundle) error) error {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return err
	}
	opts := &sql.TxOptions{}
	if !write {
		// 列表与轮次需来自同一个快照，避免并发发布时客户读取到新文件和旧收片状态的组合。
		opts = &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead}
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
		if err := checkDeliveryGrant(ctx, b.Task); err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND task_id = ? AND NOT purge_pending", scope.UserID, id).Order("created_at, business_id").Find(&b.Photos).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ? AND task_id = ?", scope.UserID, id).Order("created_at, business_id").Find(&b.Revisions).Error; err != nil {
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
		// 只读详情不需要构造整份原始副本。
		if !write {
			return action(&b)
		}
		// 保存值副本，只回写本次实际变化的记录，避免每次客户选片更新全部照片。
		originalRevisions := make(map[uuid.UUID]model.DeliveryRevision, len(b.Revisions))
		for _, rev := range b.Revisions {
			originalRevisions[rev.BusinessID] = rev
		}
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
		// 使用显式字段更新，禁止 Save 对不存在记录执行隐式 upsert。
		if err := tx.Model(&model.DeliveryTask{}).Where("business_id = ? AND user_id = ?", id, scope.UserID).Updates(map[string]any{
			"title": b.Task.Title, "customer": b.Task.Customer, "description": b.Task.Description, "internal_note": b.Task.InternalNote,
			"stage": b.Task.Stage, "status": b.Task.Status, "version": b.Task.Version, "limit_mode": b.Task.LimitMode,
			"selection_limit": b.Task.SelectionLimit, "publish_min_rating": b.Task.PublishMinRating, "deadline": b.Task.Deadline, "expires_at": b.Task.ExpiresAt,
			"allow_original": b.Task.AllowOriginal, "allow_download": b.Task.AllowDownload, "share_hash": b.Task.ShareHash, "access_hash": b.Task.AccessHash,
			"current_round": b.Task.CurrentRound, "received_at": b.Task.ReceivedAt, "allow_revision": b.Task.AllowRevision, "latest_batch": b.Task.LatestBatch,
		}).Error; err != nil {
			return err
		}
		for _, rev := range b.Revisions {
			if previous, ok := originalRevisions[rev.BusinessID]; ok && reflect.DeepEqual(previous, rev) {
				continue
			}
			if rev.TaskID != id || rev.UserID != scope.UserID {
				return fault.NotFound()
			}
			if rev.ID == 0 {
				if err := tx.Create(&rev).Error; err != nil {
					return err
				}
				continue
			}
			res := tx.Model(&model.DeliveryRevision{}).Where("business_id = ? AND task_id = ? AND user_id = ?", rev.BusinessID, id, scope.UserID).
				Updates(map[string]any{"status": rev.Status, "reply": rev.Reply, "replacement_id": rev.ReplacementID})
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 1 {
				return fault.NotFound()
			}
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
	}, opts))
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
		if err := tx.Select("business_id", "kind").Where("user_id = ? AND task_id = ? AND business_id IN ? AND NOT purge_pending", scope.UserID, id, ids).Find(&photos).Error; err != nil {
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

// PurgeDeliveryPhotos 在同一任务锁下先完整校验，再统一标记已确认清理的底片。
// 严禁在事务内删除物理文件，否则最后一张校验失败会让前面原件随数据库回滚而丢失。
func (s *PostgresStore) PurgeDeliveryPhotos(ctx context.Context, id uuid.UUID, ids []uuid.UUID, maxRating int) (int, error) {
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
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var task model.DeliveryTask
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id = ? AND business_id = ?", scope.UserID, id).First(&task).Error; err != nil {
			return persistenceError(err)
		}
		if task.Status != "active" {
			return fault.Conflict("任务当前不可清理照片")
		}
		var photos []model.DeliveryPhoto
		if err := tx.Where("user_id = ? AND task_id = ? AND NOT purge_pending", scope.UserID, id).Find(&photos).Error; err != nil {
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
		}
		result := tx.Model(&model.DeliveryPhoto{}).Where("user_id = ? AND task_id = ? AND business_id IN ? AND NOT purge_pending", scope.UserID, id, ids).Update("purge_pending", true)
		if result.Error != nil {
			return result.Error
		}
		if int(result.RowsAffected) != len(ids) {
			return fault.Conflict("待清理照片已变化")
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
	if err != nil {
		return 0, persistenceError(err)
	}
	return len(ids), nil
}

// PendingDeliveryPurges 由后台任务扫描已提交的清理记录，按更新时间轮转，故障文件不阻塞其余清理。
func (s *PostgresStore) PendingDeliveryPurges(ctx context.Context) ([]model.DeliveryPhoto, error) {
	var items []model.DeliveryPhoto
	err := s.db.WithContext(tenant.System(ctx)).Where("purge_pending AND kind = 'proof'").Order("updated_at").Limit(50).Find(&items).Error
	return items, persistenceError(err)
}

// FinishDeliveryPurge 再次收窄到任务归属及同一底片。已清理文件删除标记行，失败延后到队尾重试。
func (s *PostgresStore) FinishDeliveryPurge(ctx context.Context, photo model.DeliveryPhoto, done bool) error {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return err
	}
	if scope.UserID != photo.UserID || scope.OrgID != photo.OrgID {
		return fault.NotFound()
	}
	q := s.db.WithContext(ctx).Model(&model.DeliveryPhoto{}).Where("user_id = ? AND task_id = ? AND business_id = ? AND purge_pending", scope.UserID, photo.TaskID, photo.BusinessID)
	if done {
		return persistenceError(q.Delete(&model.DeliveryPhoto{}).Error)
	}
	return persistenceError(q.UpdateColumn("updated_at", time.Now()).Error)
}
