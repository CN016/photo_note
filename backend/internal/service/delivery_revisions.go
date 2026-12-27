package service

import (
	"context"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/store"
)

// DeliveryRevisionView 明确暴露反馈业务 UUID 和时间，内部所属空间和创建者留在服务端。
type DeliveryRevisionView struct {
	model.DeliveryRevision
	BusinessID uuid.UUID `json:"business_id"`
	CreatedAt  time.Time `json:"created_at"`
}

// DeliveryRevisionRequest 包含客户实际查看的发布批次与逐张说明，必须整批校验通过。
type DeliveryRevisionRequest struct {
	Batch int                    `json:"batch"`
	Items []DeliveryRevisionItem `json:"items"`
}

// DeliveryRevisionItem 只接收已发布成片的业务编号，不允许指定替换文件或用户。
type DeliveryRevisionItem struct {
	PhotoID uuid.UUID `json:"photo_id"`
	Note    string    `json:"note"`
}

// currentFinals 保留所有未被新版替换的已发布精修，尚未发布的草稿不影响客户访问。
func currentFinals(photos []model.DeliveryPhoto) map[uuid.UUID]bool {
	current := map[uuid.UUID]bool{}
	for _, p := range photos {
		if p.Kind == "final" && p.PublishedBatch > 0 {
			current[p.BusinessID] = true
		}
	}
	for _, p := range photos {
		if p.PublishedBatch > 0 && p.PreviousID != nil {
			delete(current, *p.PreviousID)
		}
	}
	return current
}

// pendingRevisions 阻止在客户反馈仍有待办时关闭返修、切换轮次、收片或结束任务。
func pendingRevisions(b *store.DeliveryBundle) bool {
	for _, rev := range b.Revisions {
		if rev.Status == "pending" {
			return true
		}
	}
	return false
}

// appendRevisionEvent 仅写入安全事件分类，由仓库在同一事务内填充最终业务代次。
func appendRevisionEvent(b *store.DeliveryBundle, action string) {
	b.Events = append(b.Events, model.DeliveryEvent{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: b.Task.UserID, TaskID: b.Task.BusinessID, Action: action, Stage: b.Task.Stage})
}

// RequestRevisions 锁定任务后核对批次与成片身份。相同待办重试幂等，退回后允许客户重新提出。
func (s *DeliveryService) RequestRevisions(ctx context.Context, id uuid.UUID, in DeliveryRevisionRequest) error {
	if len(in.Items) == 0 || len(in.Items) > 10000 || in.Batch <= 0 {
		return fault.InvalidRequest("请选择本批成片并填写返修原因")
	}
	return s.repository.DeliveryTransaction(ctx, id, true, func(b *store.DeliveryBundle) error {
		t := &b.Task
		if !t.AllowRevision || t.Stage != "delivered" || t.Status != "active" || t.ReceivedAt != nil || t.LatestBatch != in.Batch {
			return fault.Conflict("当前无法提出返修，请刷新交付详情")
		}
		current := currentFinals(b.Photos)
		pending := map[uuid.UUID]string{}
		for _, rev := range b.Revisions {
			if rev.Status == "pending" {
				pending[rev.PhotoID] = rev.Note
			}
		}
		seen := map[uuid.UUID]bool{}
		count := 0
		for _, item := range in.Items {
			if !current[item.PhotoID] {
				return fault.NotFound()
			}
			if seen[item.PhotoID] {
				return fault.InvalidRequest("返修照片不能重复")
			}
			seen[item.PhotoID] = true
			note := strings.TrimSpace(item.Note)
			if note == "" || utf8.RuneCountInString(note) > 2000 {
				return fault.InvalidField("note", "请填写一至两千个字符的返修说明")
			}
			if prev, ok := pending[item.PhotoID]; ok {
				if prev != note {
					return fault.Conflict("该成片已有待处理反馈")
				}
				continue
			}
			b.Revisions = append(b.Revisions, model.DeliveryRevision{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: t.UserID, TaskID: id, PhotoID: item.PhotoID, Batch: in.Batch, Status: "pending", Note: note})
			count++
		}
		if count > 0 {
			t.Version++
			appendRevisionEvent(b, "revision_requested")
		}
		return nil
	})
}

// returnRevision 只允许退回尚未上传替换稿的请求。与上传同用任务行锁，避免草稿脱离原返修。
func returnRevision(b *store.DeliveryBundle, in DeliveryCommand) error {
	reply := strings.TrimSpace(in.Value)
	if in.RevisionID == nil || reply == "" || utf8.RuneCountInString(reply) > 2000 {
		return fault.InvalidRequest("请指定返修请求并填写一至两千个字符的退回原因")
	}
	if b.Task.Status != "active" || b.Task.Stage != "delivered" {
		return fault.Conflict("请先恢复交付")
	}
	for i := range b.Revisions {
		rev := &b.Revisions[i]
		if rev.BusinessID != *in.RevisionID {
			continue
		}
		if rev.Status != "pending" || rev.ReplacementID != nil {
			return fault.Conflict("返修已处理或已上传替换稿")
		}
		rev.Status = "returned"
		rev.Reply = reply
		return nil
	}
	return fault.NotFound()
}

// attachReplacement 从服务端返修记录继承原底片与旧成片关联，不按替换文件名猜测关系。
func attachReplacement(b *store.DeliveryBundle, p *model.DeliveryPhoto, revisionID uuid.UUID) error {
	if b.Task.Stage != "delivered" || !b.Task.AllowRevision {
		return fault.Conflict("当前不可上传返修")
	}
	for i := range b.Revisions {
		rev := &b.Revisions[i]
		if rev.BusinessID != revisionID {
			continue
		}
		if rev.Status != "pending" || rev.ReplacementID != nil {
			return fault.Conflict("该返修已处理或已有替换稿")
		}
		if !currentFinals(b.Photos)[rev.PhotoID] {
			return fault.Conflict("原成片已被替换")
		}
		for _, old := range b.Photos {
			if old.BusinessID == rev.PhotoID {
				p.PreviousID = &rev.PhotoID
				p.SourceID = old.SourceID
				rev.ReplacementID = &p.BusinessID
				return nil
			}
		}
	}
	return fault.NotFound()
}

// resolvePublishedRevisions 只完成本批次确实发布的新版本，剩余的返修请求继续阻止收片。
func resolvePublishedRevisions(b *store.DeliveryBundle) bool {
	published := map[uuid.UUID]uuid.UUID{}
	for _, p := range b.Photos {
		if p.Kind == "final" && p.PublishedBatch == b.Task.LatestBatch && p.PreviousID != nil {
			published[p.BusinessID] = *p.PreviousID
		}
	}
	changed := false
	for i := range b.Revisions {
		rev := &b.Revisions[i]
		if rev.Status == "pending" && rev.ReplacementID != nil && published[*rev.ReplacementID] == rev.PhotoID {
			rev.Status = "resolved"
			changed = true
		}
	}
	return changed
}
