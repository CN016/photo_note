package service

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/filestore"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/security"
	"github.com/photo-nini/backend/internal/store"
	"github.com/photo-nini/backend/internal/tenant"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// deliveryTestService 只对显式独立测试库创建随机 schema，运行真实迁移，不连接项目运行数据库。
func deliveryTestService(t *testing.T) (*DeliveryService, *gorm.DB) {
	t.Helper()
	dsn := os.Getenv("PHOTO_NINI_TENANT_TEST_DSN")
	if dsn == "" {
		t.Skip("未配置独立 PostgreSQL 测试库，交付数据库验证跳过")
	}
	// 每个连接均指向专用 schema，避免并发上传新建连接时越过测试隔离。
	schema := "delivery_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if strings.HasPrefix(dsn, "postgres://") || strings.HasPrefix(dsn, "postgresql://") {
		u, err := url.Parse(dsn)
		if err != nil {
			t.Fatal("测试库地址格式无效")
		}
		q := u.Query()
		q.Set("search_path", schema)
		u.RawQuery = q.Encode()
		dsn = u.String()
	} else {
		dsn += " search_path=" + schema
	}
	db, err := gorm.Open(postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true}), &gorm.Config{DisableForeignKeyConstraintWhenMigrating: true, TranslateError: true, Logger: logger.Discard})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	// 并发上传与后台任务可以使用不同连接。
	sqlDB.SetMaxOpenConns(4)
	if err = db.Exec(`CREATE SCHEMA "` + schema + `"`).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Exec(`DROP SCHEMA "` + schema + `" CASCADE`).Error; _ = sqlDB.Close() })
	migrations, _ := filepath.Glob(filepath.Join("..", "..", "migrations", "*.sql"))
	for _, file := range migrations {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if err = db.Exec(string(raw)).Error; err != nil {
			t.Fatalf("迁移 %s: %v", filepath.Base(file), err)
		}
	}
	repository := store.NewPostgresStore(db)
	config := NewRuntimeConfigService(repository)
	raw, err := filestore.NewManager(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	files := NewFileService(raw, repository)
	passwords, err := security.NewPasswordManager()
	if err != nil {
		t.Fatal(err)
	}
	return NewDeliveryService(repository, files, config, passwords, 20000000), db
}

// TestDeliveryLifecyclePostgres 验证真实文件、发布冻结、并发版本、选片锁定、退回历史及私有文件访问。
func TestDeliveryLifecyclePostgres(t *testing.T) {
	s, db := deliveryTestService(t)
	user := uuid.New()
	ctx := tenant.WithScope(context.Background(), tenant.Scope{OrgID: 101, UserID: user})
	in := DeliveryInput{Title: "交付测试", LimitMode: "exact", SelectionLimit: 1, AllowDownload: true}
	task, err := s.Create(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	id := task.BusinessID
	img := image.NewRGBA(image.Rect(0, 0, 120, 80))
	img.SetRGBA(40, 40, color.RGBA{200, 100, 80, 255})
	var src bytes.Buffer
	_ = jpeg.Encode(&src, img, &jpeg.Options{Quality: 95})
	p1, err := s.Upload(ctx, id, 1, nil, "proof", "A.JPG", "", bytes.NewReader(src.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	detail, _ := s.Get(ctx, id, false)
	if detail.Task.Version != 2 || detail.Photos[0].PreviewBytes > 1000000 {
		t.Fatal(detail)
	}
	for _, scope := range []tenant.Scope{{OrgID: -1, UserID: user}, {OrgID: 102, UserID: user}, {OrgID: 101, UserID: uuid.New()}} {
		if _, err = s.Get(tenant.WithScope(context.Background(), scope), id, false); !fault.Is(err, 404, "not_found") {
			t.Fatalf("串空间/用户: %v", err)
		}
	}
	if _, err = s.Get(context.Background(), id, false); !fault.Is(err, 401, "unauthorized") {
		t.Fatal("缺失范围未拒绝", err)
	}
	command := func(action string) {
		t.Helper()
		d, e := s.Get(ctx, id, false)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = s.Command(ctx, id, DeliveryCommand{Version: d.Task.Version, Action: action}); e != nil {
			t.Fatalf("%s: %v", action, e)
		}
	}
	// 未发布选片前不能生成客户链接，否则客户打开只有空页面。
	prePublish, err := s.Get(ctx, id, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Command(ctx, id, DeliveryCommand{Version: prePublish.Task.Version, Action: "share"}); !fault.Is(err, 409, "conflict") {
		t.Fatal("未发布选片时生成链接未被拒绝", err)
	}
	command("publish")
	afterPublish, err := s.Get(ctx, id, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Command(ctx, id, DeliveryCommand{Version: afterPublish.Task.Version, Action: "share"}); err != nil {
		t.Fatal("发布后生成链接失败", err)
	}
	detail, _ = s.Get(ctx, id, false)
	version := detail.Task.Version
	img.SetRGBA(0, 0, color.RGBA{255, 0, 0, 255})
	src.Reset()
	_ = jpeg.Encode(&src, img, nil)
	p2, err := s.Upload(ctx, id, version, nil, "proof", "B.JPG", "", bytes.NewReader(src.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	detail, _ = s.Get(ctx, id, false)
	share, err := s.Command(ctx, id, DeliveryCommand{Version: detail.Task.Version, Action: "share"})
	if err != nil {
		t.Fatal(err)
	}
	publicCtx, publicID, err := s.Resolve(context.Background(), share, "")
	if err != nil || publicID != id {
		t.Fatal(err)
	}
	public, err := s.Get(publicCtx, id, true)
	if err != nil || len(public.Photos) != 1 {
		t.Fatal("补传污染已发布清单", public, err)
	}
	if _, _, _, _, err = s.OpenPhoto(publicCtx, id, p2, false, true); !fault.Is(err, 404, "not_found") {
		t.Fatal("未发布照片可见", err)
	}
	if _, _, _, _, err = s.OpenPhoto(publicCtx, id, p1, true, true); !fault.Is(err, 404, "not_found") {
		t.Fatal("禁止原片下载失效", err)
	}
	selection := DeliverySelection{Round: 1, Version: 1, SelectedIDs: []string{p1.String()}, Notes: map[string]string{"overall": "测试备注"}}
	if err = s.Select(publicCtx, id, selection); err != nil {
		t.Fatal(err)
	}
	if err = s.Select(publicCtx, id, selection); !fault.Is(err, 409, "conflict") {
		t.Fatal("旧草稿版本可覆盖", err)
	}
	selection.Version = 2
	selection.Submit = true
	if err = s.Select(publicCtx, id, selection); err != nil {
		t.Fatal(err)
	}
	if err = s.Select(publicCtx, id, selection); err != nil {
		t.Fatal("提交未幂等", err)
	}
	changed := selection
	changed.Notes = map[string]string{"overall": "不同的备注"}
	if err = s.Select(publicCtx, id, changed); !fault.Is(err, 409, "conflict") {
		t.Fatal("不同备注被误报为已提交", err)
	}
	selection.Submit = false
	if err = s.Select(publicCtx, id, selection); !fault.Is(err, 409, "conflict") {
		t.Fatal("提交后可修改", err)
	}
	command("confirm")
	detail, _ = s.Get(ctx, id, false)
	final, err := s.Upload(ctx, id, detail.Task.Version, nil, "final", "A.jpg", "", bytes.NewReader(src.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	if _, _, _, _, err = s.OpenPhoto(publicCtx, id, final, false, true); !fault.Is(err, 404, "not_found") {
		t.Fatal("未发布精修可见", err)
	}
	command("publish_final")
	r, _, _, _, err := s.OpenPhoto(publicCtx, id, final, true, true)
	if err != nil {
		t.Fatal(err)
	}
	r.Close()
	// 原始选片导出为持久化作业；只允许管理端访问管理端作业。
	job, err := s.CreateExport(ctx, id, "proof", false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.CreateExport(ctx, id, "proof", false, []string{uuid.NewString()}); !fault.Is(err, 404, "not_found") {
		t.Fatal("导出子集可混入其他任务原片", err)
	}
	duplicate, err := s.CreateExport(ctx, id, "proof", false, []string{p1.String()})
	if err != nil || duplicate.BusinessID != job.BusinessID {
		t.Fatal("同清单作业未复用", duplicate, err)
	}
	repository := s.repository.(deliveryExportRepository)
	claimed, found, err := repository.ClaimDeliveryExport(context.Background())
	if err != nil || !found {
		t.Fatal(found, err)
	}
	if err = s.processExport(ctx, repository, claimed); err != nil {
		t.Fatal(err)
	}
	status, err := s.ExportStatus(ctx, id, job.BusinessID, false)
	if err != nil || status.Status != "completed" || status.Progress != 1 {
		t.Fatal(status, err)
	}
	if _, err = s.ExportStatus(publicCtx, id, job.BusinessID, true); !fault.Is(err, 404, "not_found") {
		t.Fatal("客户可读摄影师作业", err)
	}
	archive, _, err := s.OpenExport(ctx, id, job.BusinessID, false)
	if err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(archive)
	archive.Close()
	if err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil || len(z.File) != 1 || !strings.HasSuffix(z.File[0].Name, "/A.JPG") {
		t.Fatal("原片压缩包不完整", err)
	}
	// 通知发布采用相同业务代次，重复发布只保留一条站内消息。
	noticeRepo := s.repository.(interface {
		PendingDeliveryEvents(context.Context) ([]model.DeliveryEvent, error)
		PublishDeliveryNotification(context.Context, uuid.UUID) error
	})
	events, err := noticeRepo.PendingDeliveryEvents(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, event := range events {
		if err = noticeRepo.PublishDeliveryNotification(ctx, event.BusinessID); err != nil {
			t.Fatal(err)
		}
		if err = noticeRepo.PublishDeliveryNotification(ctx, event.BusinessID); err != nil {
			t.Fatal(err)
		}
	}
	var notices int64
	if err = db.WithContext(ctx).Model(&model.Notification{}).Where("user_id = ? AND resource_type = 'delivery'", user).Count(&notices).Error; err != nil || notices != 2 {
		t.Fatal("通知幂等或过期过滤错误", notices, err)
	}
	if err = s.Receive(publicCtx, id); err != nil {
		t.Fatal(err)
	}
	command("reopen")
	detail, _ = s.Get(ctx, id, false)
	if len(detail.Rounds) != 2 || detail.Rounds[0].Status != "superseded" || len(detail.Rounds[0].SelectedIDs) != 1 || len(detail.Rounds[1].PhotoIDs) != 2 {
		t.Fatal("重开历史错误", detail.Rounds)
	}
	if err = s.Select(publicCtx, id, selection); !fault.Is(err, 409, "conflict") {
		t.Fatal("旧轮次可回写", err)
	}
	command("revoke")
	if _, err = s.Get(publicCtx, id, true); !fault.Is(err, 404, "not_found") {
		t.Fatal("撤销后在途请求仍可读详情", err)
	}
	if _, _, _, _, err = s.OpenPhoto(publicCtx, id, p1, false, true); !fault.Is(err, 404, "not_found") {
		t.Fatal("撤销后在途请求仍可读图", err)
	}
	if _, _, err = s.Resolve(context.Background(), share, ""); !fault.Is(err, 404, "not_found") {
		t.Fatal("撤销失效", err)
	}
	// 直接检查迁移注释、无外键、业务 UUID 和物理原件完整性。
	var count int64
	if err = db.Raw("SELECT count(*) FROM information_schema.table_constraints WHERE table_schema = current_schema() AND constraint_type = 'FOREIGN KEY'").Scan(&count).Error; err != nil || count != 0 {
		t.Fatal(count, err)
	}
	encoded, _ := json.Marshal(detail)
	if strings.Contains(string(encoded), "original_key") || strings.Contains(string(encoded), "share_hash") || strings.Contains(string(encoded), "\"id\":") {
		t.Fatal("DTO 泄漏内部字段")
	}
}

// TestDeliveryRatingPreloadPurgePostgres 验证星级发布过滤、双方预下载版本、导出子集和一星物理删除边界。
func TestDeliveryRatingPreloadPurgePostgres(t *testing.T) {
	s, _ := deliveryTestService(t)
	user := uuid.New()
	ctx := tenant.WithScope(context.Background(), tenant.Scope{OrgID: 101, UserID: user})
	task, err := s.Create(ctx, DeliveryInput{Title: "星级与预下载", LimitMode: "unlimited", SelectionLimit: 0, PublishMinRating: 2, AllowOriginal: true})
	if err != nil {
		t.Fatal(err)
	}
	id := task.BusinessID
	makeJPEG := func(red, green uint8) []byte {
		img := image.NewRGBA(image.Rect(0, 0, 60, 40))
		img.SetRGBA(10, 10, color.RGBA{red, green, 40, 255})
		var buf bytes.Buffer
		_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 90})
		return buf.Bytes()
	}
	upload := func(name string, red, green uint8) uuid.UUID {
		detail, getErr := s.Get(ctx, id, false)
		if getErr != nil {
			t.Fatal(getErr)
		}
		photo, uploadErr := s.Upload(ctx, id, detail.Task.Version, nil, "proof", name, "", bytes.NewReader(makeJPEG(red, green)))
		if uploadErr != nil {
			t.Fatal(uploadErr)
		}
		return photo
	}
	a := upload("A.JPG", 200, 20)
	b := upload("B.JPG", 20, 200)
	c := upload("C.JPG", 120, 120)
	if _, err = s.Rate(ctx, id, []uuid.UUID{a}, 1); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Rate(ctx, id, []uuid.UUID{b}, 5); err != nil {
		t.Fatal(err)
	}
	detail, _ := s.Get(ctx, id, false)
	if len(detail.Photos) != 3 {
		t.Fatal("标星不应改变照片数量或任务版本", len(detail.Photos))
	}
	// 一星照片被发布规则排除，未评星 C 仍可发布。
	if _, err = s.Command(ctx, id, DeliveryCommand{Version: detail.Task.Version, Action: "publish"}); err != nil {
		t.Fatal(err)
	}
	detail, _ = s.Get(ctx, id, false)
	if detail.Task.CurrentRound != 1 || len(detail.Rounds) != 1 || len(detail.Rounds[0].PhotoIDs) != 2 {
		t.Fatal("星级发布清单错误", detail.Rounds)
	}
	// 客户预下载独立保存版本，旧版本不能覆盖新清单。
	publicCtx, publicID, err := s.Resolve(context.Background(), func() string {
		d, _ := s.Get(ctx, id, false)
		token, tokenErr := s.Command(ctx, id, DeliveryCommand{Version: d.Task.Version, Action: "share"})
		if tokenErr != nil {
			t.Fatal(tokenErr)
		}
		return token
	}(), "")
	if err != nil || publicID != id {
		t.Fatal(err)
	}
	// 客户星级：只有 5 星进入精修清单，4 星保存在轮次里供下载模块使用。
	if err = s.Select(publicCtx, id, DeliverySelection{Round: 1, Version: 1, Ratings: map[string]int{b.String(): 5, c.String(): 4}, Notes: map[string]string{}}); err != nil {
		t.Fatal(err)
	}
	selectedDetail, err := s.Get(publicCtx, id, true)
	if err != nil || len(selectedDetail.Rounds) != 1 || len(selectedDetail.Rounds[0].SelectedIDs) != 1 || selectedDetail.Rounds[0].SelectedIDs[0] != b.String() {
		t.Fatal("客户 5 星未派生精修清单", selectedDetail.Rounds, err)
	}
	ratingMap := map[string]int{}
	if json.Unmarshal(selectedDetail.Rounds[0].ClientRatings, &ratingMap) != nil || ratingMap[b.String()] != 5 || ratingMap[c.String()] != 4 {
		t.Fatal("客户星级未保存", string(selectedDetail.Rounds[0].ClientRatings))
	}
	version, err := s.SavePreload(publicCtx, id, "customer", DeliveryPreloadInput{Round: 1, Version: 0, WantedIDs: []string{b.String()}, SkippedIDs: []string{c.String()}})
	if err != nil || version != 1 {
		t.Fatal(version, err)
	}
	if _, err = s.SavePreload(publicCtx, id, "customer", DeliveryPreloadInput{Round: 1, Version: 0, WantedIDs: []string{c.String()}}); !fault.Is(err, 409, "conflict") {
		t.Fatal("旧预下载版本可覆盖", err)
	}
	if _, err = s.SavePreload(ctx, id, "owner", DeliveryPreloadInput{Version: 0, WantedIDs: []string{a.String()}}); err != nil {
		t.Fatal("摄影师预下载应允许未发布一星照片", err)
	}
	publicDetail, err := s.Get(publicCtx, id, true)
	if err != nil || len(publicDetail.Preloads) != 1 || len(publicDetail.Preloads[0].WantedIDs) != 1 || publicDetail.Preloads[0].WantedIDs[0] != b.String() {
		t.Fatal("客户预下载未保存", publicDetail.Preloads, err)
	}
	// 管理端可按任意底片子集导出，不再要求客户已提交选片。
	if _, err = s.CreateExport(ctx, id, "proof", false, []string{b.String()}); err != nil {
		t.Fatal("预下载子集导出失败", err)
	}
	// 整批不合格必须在任何文件被移除之前拒绝，包括排在第一位的原片及预览。
	if _, err = s.Purge(ctx, id, []uuid.UUID{a, b}, 1); !fault.Is(err, 409, "conflict") {
		t.Fatal("混合清单未拒绝", err)
	}
	for _, original := range []bool{false, true} {
		r, _, _, _, e := s.OpenPhoto(ctx, id, a, original, false)
		if e != nil {
			t.Fatal("无效整批请求不应删除文件", e)
		}
		r.Close()
	}
	if _, err = s.Purge(ctx, id, []uuid.UUID{a}, 1); err != nil {
		t.Fatal("一星未发布照片应可清理", err)
	}
	pending, err := s.repository.PendingDeliveryPurges(context.Background())
	if err != nil || len(pending) != 1 || pending[0].BusinessID != a {
		t.Fatal("待回收清单缺失", err)
	}
	if _, _, _, _, err = s.OpenPhoto(ctx, id, a, true, false); !fault.Is(err, 404, "not_found") {
		t.Fatal("待清理原片仍然可读", err)
	}
	// 后台第一次回收失败时保留标记行，后续恢复文件服务后重试完成。
	realBackend := s.files.backend
	s.files.backend = nil
	s.cleanPurges(context.Background())
	s.files.backend = realBackend
	if items, e := s.repository.PendingDeliveryPurges(context.Background()); e != nil || len(items) != 1 {
		t.Fatal("回收失败时丢失待重试记录", e)
	}
	s.cleanPurges(context.Background())
	if items, e := s.repository.PendingDeliveryPurges(context.Background()); e != nil || len(items) != 0 {
		t.Fatal("清理未完成", e)
	}
	for _, key := range []string{pending[0].OriginalKey, pending[0].PreviewKey} {
		if r, _, _, e := s.files.OpenContext(ctx, key); e == nil {
			r.Close()
			t.Fatal("清理后仍能读到物理文件")
		}
	}
	detail, _ = s.Get(ctx, id, false)
	if len(detail.Photos) != 2 {
		t.Fatal("清理后照片数量错误", len(detail.Photos))
	}
	if _, err = s.Purge(ctx, id, []uuid.UUID{b}, 1); !fault.Is(err, 409, "conflict") {
		t.Fatal("已发布照片被清理", err)
	}
	if _, err = s.Purge(ctx, id, []uuid.UUID{a}, 1); !fault.Is(err, 404, "not_found") {
		t.Fatal("已删除照片未隐藏", err)
	}
	other := tenant.WithScope(context.Background(), tenant.Scope{OrgID: 101, UserID: uuid.New()})
	if _, err = s.Rate(other, id, []uuid.UUID{c}, 3); !fault.Is(err, 404, "not_found") {
		t.Fatal("跨用户标星未拒绝", err)
	}
	if _, err = s.Rate(context.Background(), id, []uuid.UUID{c}, 3); !fault.Is(err, 401, "unauthorized") {
		t.Fatal("缺租户标星未拒绝", err)
	}
}

// TestDeliveryConcurrentUploadsPostgres 验证同一轮次并发上传不因版本递增互相冲突，发布后的迟到上传被轮次校验拒绝。
func TestDeliveryConcurrentUploadsPostgres(t *testing.T) {
	s, _ := deliveryTestService(t)
	ctx := tenant.WithScope(context.Background(), tenant.Scope{OrgID: 101, UserID: uuid.New()})
	task, err := s.Create(ctx, DeliveryInput{Title: "并发上传", LimitMode: "unlimited", SelectionLimit: 0})
	if err != nil {
		t.Fatal(err)
	}
	id := task.BusinessID
	round := 0
	const total = 8
	encode := func(red, green uint8) []byte {
		img := image.NewRGBA(image.Rect(0, 0, 80, 60))
		img.SetRGBA(10, 10, color.RGBA{red, green, 120, 255})
		var buf bytes.Buffer
		if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 88}); err != nil {
			t.Fatal(err)
		}
		return buf.Bytes()
	}
	errs := make(chan error, total)
	var wg sync.WaitGroup
	for i := 0; i < total; i++ {
		wg.Add(1)
		go func(index int) {
			defer wg.Done()
			_, uploadErr := s.Upload(ctx, id, 0, &round, "proof", fmt.Sprintf("C%02d.JPG", index), "并发", bytes.NewReader(encode(uint8(20+index*20), 80)))
			errs <- uploadErr
		}(i)
	}
	wg.Wait()
	close(errs)
	for uploadErr := range errs {
		if uploadErr != nil {
			t.Fatal(uploadErr)
		}
	}
	detail, err := s.Get(ctx, id, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Photos) != total {
		t.Fatalf("并发上传丢失照片: %d", len(detail.Photos))
	}
	if _, err = s.Command(ctx, id, DeliveryCommand{Version: detail.Task.Version, Action: "publish"}); err != nil {
		t.Fatal(err)
	}
	stale := 0
	if _, err = s.Upload(ctx, id, 0, &stale, "proof", "STALE.JPG", "", bytes.NewReader(encode(200, 30))); !fault.Is(err, 409, "conflict") {
		t.Fatalf("发布后的旧轮次上传未拒绝: %v", err)
	}
	detail, _ = s.Get(ctx, id, false)
	current := detail.Task.CurrentRound
	if _, err = s.Upload(ctx, id, 0, &current, "proof", "LATE.JPG", "", bytes.NewReader(encode(30, 200))); err != nil {
		t.Fatalf("当前轮次补传失败: %v", err)
	}
}

// TestDeliveryAccessCodeAndDeadlinePostgres 验证访问码仅存哈希、截止冻结以及旧管理版本拒绝。
func TestDeliveryAccessCodeAndDeadlinePostgres(t *testing.T) {
	s, _ := deliveryTestService(t)
	ctx := tenant.Personal(context.Background(), uuid.New())
	in := DeliveryInput{Title: "口令测试", LimitMode: "max", SelectionLimit: 1, AccessCode: "test-only-code"}
	task, err := s.Create(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	var src bytes.Buffer
	if err := jpeg.Encode(&src, image.NewRGBA(image.Rect(0, 0, 42, 42)), nil); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Upload(ctx, task.BusinessID, 1, nil, "proof", "A.jpg", "", &src); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Command(ctx, task.BusinessID, DeliveryCommand{Version: 2, Action: "publish"}); err != nil {
		t.Fatal(err)
	}
	share, err := s.Command(ctx, task.BusinessID, DeliveryCommand{Version: 3, Action: "share"})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.Resolve(context.Background(), share, "bad"); !fault.Is(err, 401, "unauthorized") {
		t.Fatal(err)
	}
	if _, _, err = s.Resolve(context.Background(), share, "test-only-code"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Command(ctx, task.BusinessID, DeliveryCommand{Version: 1, Action: "revoke"}); !fault.Is(err, 409, "conflict") {
		t.Fatal("旧版本命令未拒绝", err)
	}
	past := time.Now().Add(-time.Hour)
	in.ExpiresAt = &past
	if _, err = s.Command(ctx, task.BusinessID, DeliveryCommand{Version: 4, Action: "settings", Settings: &in}); err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.Resolve(context.Background(), share, "test-only-code"); !fault.Is(err, 404, "not_found") {
		t.Fatal("过期仍可访问", err)
	}
	var _ model.DeliveryTask
}
