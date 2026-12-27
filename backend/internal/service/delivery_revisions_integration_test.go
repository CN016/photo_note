package service

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/store"
	"github.com/photo-nini/backend/internal/tenant"
)

// deliveryFixturePhoto 用不同灰度生成可区分的 JPEG，无需访问真实用户相册。
func deliveryFixturePhoto(t *testing.T, value byte) *bytes.Reader {
	t.Helper()
	img := image.NewGray(image.Rect(0, 0, 48, 40))
	for i := range img.Pix {
		img.Pix[i] = value
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, nil); err != nil {
		t.Fatal(err)
	}
	return bytes.NewReader(out.Bytes())
}

// TestDeliveryRevisionFlowPostgres 运行发布、退回、重提、替换、再次发布和按批次签收全流程。
func TestDeliveryRevisionFlowPostgres(t *testing.T) {
	s, db := deliveryTestService(t)
	user := uuid.New()
	ctx := tenant.WithScope(context.Background(), tenant.Scope{OrgID: 203, UserID: user})
	enabled := true
	settings := DeliveryInput{Title: "返修", LimitMode: "max", SelectionLimit: 2, AllowDownload: true, AllowRevision: &enabled, AllowOriginal: true}
	task, err := s.Create(ctx, settings)
	if err != nil {
		t.Fatal(err)
	}
	id := task.BusinessID
	detail := func(public bool) DeliveryDetail {
		t.Helper()
		d, err := s.Get(ctx, id, public)
		if err != nil {
			t.Fatal(err)
		}
		return d
	}
	command := func(in DeliveryCommand) string {
		t.Helper()
		in.Version = detail(false).Task.Version
		token, err := s.Command(ctx, id, in)
		if err != nil {
			t.Fatal(in.Action, err)
		}
		return token
	}
	upload := func(kind, name string, v byte, opt DeliveryUploadOptions) uuid.UUID {
		t.Helper()
		round := detail(false).Task.CurrentRound
		photo, err := s.Upload(ctx, id, 0, &round, kind, name, "", deliveryFixturePhoto(t, v), opt)
		if err != nil {
			t.Fatal(err)
		}
		return photo
	}
	blocked := func(err error) {
		t.Helper()
		if !fault.Is(err, 409, "conflict") {
			t.Fatalf("应返回冲突，实际 %v", err)
		}
	}
	open := func(photo uuid.UUID, original, public, allowed bool) {
		t.Helper()
		r, _, _, _, err := s.OpenPhoto(ctx, id, photo, original, public)
		if r != nil {
			_ = r.Close()
		}
		if allowed && err != nil || !allowed && !fault.Is(err, 404, "not_found") {
			t.Fatalf("预览/下载权限错误，原件 %t、公开 %t、应允许 %t、实际 %v", original, public, allowed, err)
		}
	}
	uploadID := uuid.New()
	opt := DeliveryUploadOptions{UploadID: &uploadID}
	proof := upload("proof", "P.jpg", 10, opt)
	if upload("proof", "P.jpg", 10, opt) != proof || detail(false).Task.Version != 2 {
		t.Fatal("上传重试未幂等")
	}
	zero := 0
	_, err = s.Upload(ctx, id, 0, &zero, "proof", "P.jpg", "", deliveryFixturePhoto(t, 30), opt)
	blocked(err)
	command(DeliveryCommand{Action: "publish"})
	token := command(DeliveryCommand{Action: "share"})
	pub, pubID, err := s.Resolve(context.Background(), token, "")
	if err != nil || pubID != id {
		t.Fatal(err)
	}
	_, err = s.Command(ctx, id, DeliveryCommand{Action: "stage", Value: "cull", Version: detail(false).Task.Version})
	blocked(err)
	in := DeliverySelection{Round: 1, Version: 1, Ratings: map[string]int{proof.String(): 5}, Notes: map[string]string{"overall": strings.Repeat("光", 2000), proof.String(): "保留"}, Submit: true}
	if err = s.Select(pub, id, in); err != nil {
		t.Fatal(err)
	}
	command(DeliveryCommand{Action: "reopen"})
	if !strings.Contains(string(detail(true).Rounds[0].Notes), "保留") {
		t.Fatal("重开后客户备注丢失")
	}
	in.Round = 2
	if err = s.Select(pub, id, in); err != nil {
		t.Fatal(err)
	}
	command(DeliveryCommand{Action: "confirm"})
	old := upload("final", "P.jpg", 70, DeliveryUploadOptions{})
	second := upload("final", "gift.jpg", 80, DeliveryUploadOptions{})
	command(DeliveryCommand{Action: "publish_final"})
	open(old, false, true, true)
	open(old, true, true, false)
	open(old, true, false, true)
	open(proof, true, true, true)
	if _, err = s.CreateExport(pub, id, "final", true); !fault.Is(err, 404, "not_found") {
		t.Fatal("确认前不应允许客户创建精修 ZIP", err)
	}
	blocked(s.Receive(pub, id))
	req := DeliveryRevisionRequest{Batch: 1, Items: []DeliveryRevisionItem{{PhotoID: old, Note: "颜色"}, {PhotoID: proof, Note: "无效"}}}
	if err = s.RequestRevisions(pub, id, req); !fault.Is(err, 404, "not_found") || len(detail(false).Revisions) != 0 {
		t.Fatal("无效照片导致部分返修写入", err)
	}
	req.Items[1].PhotoID = second
	req.Items[1].Note = "构图"
	if err = s.RequestRevisions(pub, id, req); err != nil {
		t.Fatal(err)
	}
	if err = s.RequestRevisions(pub, id, req); err != nil || len(detail(true).Revisions) != 2 {
		t.Fatal("重复提交未幂等", err)
	}
	blocked(s.Receive(pub, id, 1))
	disabled := false
	settings.AllowRevision = &disabled
	for _, cmd := range []DeliveryCommand{{Action: "settings", Settings: &settings}, {Action: "status", Value: "completed"}, {Action: "reopen"}} {
		cmd.Version = detail(false).Task.Version
		_, err = s.Command(ctx, id, cmd)
		blocked(err)
	}
	lookup := func(photo uuid.UUID) uuid.UUID {
		t.Helper()
		for _, r := range detail(false).Revisions {
			if r.PhotoID == photo && r.Status == "pending" {
				return r.BusinessID
			}
		}
		t.Fatal("缺少待处理反馈")
		return uuid.Nil
	}
	secondRevision := lookup(second)
	command(DeliveryCommand{Action: "return_revision", RevisionID: &secondRevision, Value: "请补充要求"})
	if err = s.RequestRevisions(pub, id, req); err != nil {
		t.Fatal("客户重提", err)
	}
	secondRevision = lookup(second)
	command(DeliveryCommand{Action: "return_revision", RevisionID: &secondRevision, Value: "已保留原构图"})
	rev := lookup(old)
	replacement := upload("final", "new.jpg", 115, DeliveryUploadOptions{RevisionID: &rev})
	if len(detail(false).Photos) != 4 {
		t.Fatal("替换时覆盖了旧成片")
	}
	raw, marshalErr := json.Marshal(detail(true))
	if marshalErr != nil {
		t.Fatal(marshalErr)
	}
	if bytes.Contains(raw, []byte(replacement.String())) {
		t.Fatal("客户看到未发布替换稿")
	}
	open(old, false, true, true)
	open(replacement, false, true, false)
	blocked(s.Receive(pub, id, 1))
	command(DeliveryCommand{Action: "publish_final"})
	current := detail(true)
	resolved := false
	for _, r := range current.Revisions {
		if r.Status == "resolved" && r.PhotoID == old && r.ReplacementID != nil && *r.ReplacementID == replacement {
			resolved = true
		}
	}
	if current.Task.LatestBatch != 2 || len(current.Photos) != 3 || !resolved {
		t.Fatal("客户当前精修版本或返修状态错误")
	}
	open(old, false, true, false)
	open(old, true, false, true)
	open(replacement, false, true, true)
	open(replacement, true, true, false)
	blocked(s.Receive(pub, id, 1))
	blocked(s.RequestRevisions(pub, id, req))
	if err = s.Receive(pub, id, 2); err != nil {
		t.Fatal(err)
	}
	if err = s.Receive(pub, id, 2); err != nil {
		t.Fatal("收片重试未幂等", err)
	}
	open(replacement, true, true, true)
	if _, err = s.CreateExport(pub, id, "final", true, []string{old.String()}); !fault.Is(err, 404, "not_found") {
		t.Fatal("客户 ZIP 包含被替换精修", err)
	}
	job, err := s.CreateExport(pub, id, "final", true)
	if err != nil || job.Total != 2 {
		t.Fatal("成片清单错误", err)
	}
	var saved model.DeliveryExport
	if err = db.WithContext(ctx).Where("business_id=?", job.BusinessID).First(&saved).Error; err != nil || saved.OrgID != 203 {
		t.Fatal("导出作业归属错误", err)
	}
	repository := s.repository.(deliveryExportRepository)
	claimed, found, err := repository.ClaimDeliveryExport(context.Background())
	if err != nil || !found {
		t.Fatal(err)
	}
	if err = s.processExport(ctx, repository, claimed); err != nil {
		t.Fatal("私有导出", err)
	}
	archive, _, err := s.OpenExport(pub, id, job.BusinessID, true)
	if err != nil {
		t.Fatal(err)
	}
	archive.Close()
	upload("final", "gift2.jpg", 140, DeliveryUploadOptions{})
	command(DeliveryCommand{Action: "publish_final"})
	if detail(true).Task.ReceivedAt != nil {
		t.Fatal("发布新批次未重置收片")
	}
	open(replacement, true, true, false)
	blocked(s.Receive(pub, id, 2))
	_, _, err = s.OpenExport(pub, id, job.BusinessID, true)
	blocked(err)
}

// TestDeliveryProjectIsolationPostgres 验证一对多、个人及两个组织、同组织其他用户和策划软删后的独立交付。
func TestDeliveryProjectIsolationPostgres(t *testing.T) {
	s, db := deliveryTestService(t)
	user := uuid.New()
	ctx := tenant.WithScope(context.Background(), tenant.Scope{OrgID: 311, UserID: user})
	project := model.Project{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: user, Title: "策划", CoverEmoji: "封面", Document: model.JSONB(`{}`)}
	if err := db.WithContext(ctx).Create(&project).Error; err != nil {
		t.Fatal(err)
	}
	in := DeliveryInput{Title: "关联任务", LimitMode: "unlimited", ProjectID: &project.BusinessID}
	first, err := s.Create(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Create(ctx, in); err != nil {
		t.Fatal(err)
	}
	if rows, err := s.List(ctx, in.ProjectID); err != nil || len(rows) != 2 {
		t.Fatal("策划关联数错误", err)
	}
	for _, scope := range []tenant.Scope{{OrgID: -1, UserID: user}, {OrgID: 312, UserID: user}, {OrgID: 311, UserID: uuid.New()}} {
		other := tenant.WithScope(context.Background(), scope)
		if _, err = s.Create(other, in); !fault.Is(err, 404, "not_found") {
			t.Fatal("跨域关联", err)
		}
		if _, err = s.List(other, in.ProjectID); !fault.Is(err, 404, "not_found") {
			t.Fatal("越权查询", err)
		}
		if _, err = s.Command(other, first.BusinessID, DeliveryCommand{Version: 1, Action: "status", Value: "paused"}); !fault.Is(err, 404, "not_found") {
			t.Fatal("越权操作", err)
		}
	}
	if _, err = s.List(context.Background(), in.ProjectID); !fault.Is(err, 401, "unauthorized") {
		t.Fatal("缺失上下文", err)
	}
	if d, err := s.Get(ctx, first.BusinessID, true); err != nil || d.Task.ProjectID != nil {
		t.Fatal("公开策划归属", err)
	}
	if err = s.repository.(*store.PostgresStore).DeleteProject(ctx, user, project.BusinessID); err != nil {
		t.Fatal(err)
	}
	if d, err := s.Get(ctx, first.BusinessID, false); err != nil || d.Task.ProjectID != nil {
		t.Fatal("删除策划后交付应独立保留", err)
	}
	if _, err = s.Create(ctx, in); !fault.Is(err, 404, "not_found") {
		t.Fatal("关联已删策划", err)
	}
}
